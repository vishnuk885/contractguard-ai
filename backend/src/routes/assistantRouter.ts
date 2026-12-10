import express from 'express';
import { z } from 'zod';
import { isSupportedLanguageCode } from '../../../shared/languages.ts';
import { SupportedLanguageCode } from '../../../shared/types.ts';
import { db } from '../db/store.ts';
import {
  AuthenticatedRequest,
  requireAuth,
  requirePermission,
} from '../security/authMiddleware.ts';
import { recordAuditLog } from '../services/auditService.ts';
import { assertCanUseAssistant } from '../services/entitlementService.ts';
import {
  generateAssistantResponse,
  indexContractForRag,
} from '../services/ragAssistantService.ts';

export const assistantRouter = express.Router();

// ==================== RAG INDEXING ====================

assistantRouter.post(
  '/assistant/rag/index/:contractId',
  requireAuth,
  requirePermission('assistant:chat'),
  async (req: AuthenticatedRequest, res) => {
    const doc = await db.findById('documents', req.params.contractId);
    if (!doc) return res.status(404).json({ error: 'Contract not found' });

    // Strict user-level RAG isolation: users can only index & query their own contracts in Assistant
    if (doc.ownerId !== req.user!.id) {
      return res.status(403).json({
        errorCode: 'ACCESS_DENIED',
        error: 'Assistant RAG indexing is strictly isolated to contracts you own.',
      });
    }

    const chunks = await indexContractForRag(doc);
    res.json({
      contractId: doc.id,
      documentVersion: doc.currentVersion || 1,
      indexedChunkCount: chunks.length,
      embeddingModel: chunks[0]?.embeddingModel || 'multilingual-ngram-cosine-v1',
      embeddingDims: chunks[0]?.embeddingDims || 0,
    });
  }
);

// ==================== CONVERSATIONS CRUD ====================

assistantRouter.get('/assistant/conversations', requireAuth, async (req: AuthenticatedRequest, res) => {
  const contractIdFilter = typeof req.query.contractId === 'string' ? req.query.contractId : null;
  const list = await db.findAll('conversations', (c) => {
    if (c.userId !== req.user!.id) return false;
    if (!contractIdFilter) return true;
    return c.contractId === contractIdFilter || (Array.isArray(c.contractIds) && c.contractIds.includes(contractIdFilter));
  });
  const sorted = [...list].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.lastMessageAt.localeCompare(a.lastMessageAt);
  });
  res.json({ conversations: sorted });
});

assistantRouter.post(
  '/assistant/conversations',
  requireAuth,
  requirePermission('assistant:chat'),
  async (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      contractId: z.string().nullable().optional(),
      contractIds: z.array(z.string().min(1)).max(25).optional(),
      title: z.string().trim().min(1).max(160).optional(),
      responseLanguage: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid conversation creation payload' });
    }

    const combinedIds = Array.from(
      new Set(
        [
          ...(parsed.data.contractIds || []),
          ...(parsed.data.contractId ? [parsed.data.contractId] : []),
        ].filter(Boolean)
      )
    );

    const ownedDocs = [];
    for (const cid of combinedIds) {
      const doc = await db.findById('documents', cid);
      if (!doc) return res.status(404).json({ error: 'Referenced contract not found' });
      if (doc.ownerId !== req.user!.id) {
        return res.status(403).json({
          errorCode: 'ACCESS_DENIED',
          error: 'Assistant conversations can only reference contracts you own.',
        });
      }
      ownedDocs.push(doc);
    }

    if (ownedDocs.length > 1) {
      const multiEntitlement = await assertCanUseAssistant(req.user!, { multiContract: true });
      if (!multiEntitlement.allowed) {
        return res.status(multiEntitlement.status || 402).json({
          errorCode: multiEntitlement.errorCode,
          error: multiEntitlement.error,
          upgradeRequired: true,
          entitlements: multiEntitlement.entitlements,
        });
      }
    }

    for (const doc of ownedDocs) {
      await indexContractForRag(doc);
    }

    const primaryContractId = ownedDocs.length === 1 ? ownedDocs[0].id : null;
    const contractName =
      ownedDocs.length === 1
        ? ownedDocs[0].originalName
        : ownedDocs.length > 1
          ? `${ownedDocs.length} Selected Contracts`
          : null;

    const respLang =
      parsed.data.responseLanguage &&
      (parsed.data.responseLanguage === 'auto' || isSupportedLanguageCode(parsed.data.responseLanguage))
        ? (parsed.data.responseLanguage as 'auto' | SupportedLanguageCode)
        : req.user!.assistantResponseLanguage || 'auto';

    const conv = await db.insert('conversations', {
      userId: req.user!.id,
      organizationId: req.user!.organizationId || 'org-default',
      contractId: primaryContractId,
      contractIds: ownedDocs.map((d) => d.id),
      contractName,
      title:
        parsed.data.title ||
        (ownedDocs.length === 1
          ? `Review: ${ownedDocs[0].originalName}`
          : ownedDocs.length > 1
            ? `Multi-Contract Review (${ownedDocs.length})`
            : 'Contract Portfolio Session'),
      responseLanguage: respLang,
      pinned: false,
      messageCount: 0,
      lastMessageAt: new Date().toISOString(),
    });

    res.status(201).json({ conversation: conv });
  }
);

assistantRouter.get('/assistant/conversations/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  const conv = await db.findById('conversations', req.params.id);
  if (!conv) return res.status(404).json({ error: 'Conversation not found' });
  if (conv.userId !== req.user!.id) {
    return res.status(403).json({ error: 'Access denied' });
  }

  const messages = (
    await db.findAll('chatMessages', (m) => m.conversationId === conv.id)
  ).sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  res.json({ conversation: conv, messages });
});

assistantRouter.patch('/assistant/conversations/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  const conv = await db.findById('conversations', req.params.id);
  if (!conv) return res.status(404).json({ error: 'Conversation not found' });
  if (conv.userId !== req.user!.id) return res.status(403).json({ error: 'Access denied' });

  const schema = z.object({
    title: z.string().trim().min(1).max(160).optional(),
    pinned: z.boolean().optional(),
    responseLanguage: z.string().optional(),
    contractIds: z.array(z.string().trim().min(1)).max(20).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid conversation update' });

  const patch: Record<string, unknown> = {};
  if (parsed.data.title) patch.title = parsed.data.title;
  if (typeof parsed.data.pinned === 'boolean') patch.pinned = parsed.data.pinned;
  if (
    parsed.data.responseLanguage &&
    (parsed.data.responseLanguage === 'auto' || isSupportedLanguageCode(parsed.data.responseLanguage))
  ) {
    patch.responseLanguage = parsed.data.responseLanguage;
  }
  if (Array.isArray(parsed.data.contractIds)) {
    const requestedSet = new Set(parsed.data.contractIds);
    const ownedDocs = await db.findAll(
      'documents',
      (d) => d.ownerId === req.user!.id && requestedSet.has(d.id)
    );
    const nextIds = ownedDocs.map((d) => d.id);
    patch.contractIds = nextIds;
    patch.contractId = nextIds.length === 1 ? nextIds[0] : null;
    patch.contractName =
      ownedDocs.length === 1
        ? ownedDocs[0].originalName
        : ownedDocs.length > 1
          ? `${ownedDocs.length} Contracts`
          : null;
    if (
      !parsed.data.title &&
      (conv.title === 'Contract Portfolio Session' ||
        conv.title.startsWith('Review: ') ||
        conv.title.startsWith('Multi-Contract Review'))
    ) {
      patch.title =
        ownedDocs.length === 1
          ? `Review: ${ownedDocs[0].originalName}`
          : ownedDocs.length > 1
            ? `Multi-Contract Review (${ownedDocs.length})`
            : 'Contract Portfolio Session';
    }
  }

  const updated = await db.updateById('conversations', conv.id, patch);
  res.json({ conversation: updated });
});

assistantRouter.delete('/assistant/conversations/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  const conv = await db.findById('conversations', req.params.id);
  if (!conv) return res.status(404).json({ errorCode: 'CONVERSATION_NOT_FOUND', error: 'Conversation not found' });
  if (conv.userId !== req.user!.id) return res.status(403).json({ errorCode: 'ACCESS_DENIED', error: 'Access denied' });

  const msgs = await db.findAll('chatMessages', (m) => m.conversationId === conv.id);
  for (const m of msgs) {
    await db.deleteById('chatMessages', m.id);
  }
  await db.deleteById('conversations', conv.id);
  res.json({ ok: true });
});

assistantRouter.delete(
  '/assistant/conversations/:id/messages',
  requireAuth,
  async (req: AuthenticatedRequest, res) => {
    const conv = await db.findById('conversations', req.params.id);
    if (!conv) return res.status(404).json({ errorCode: 'CONVERSATION_NOT_FOUND', error: 'Conversation not found' });
    if (conv.userId !== req.user!.id) return res.status(403).json({ errorCode: 'ACCESS_DENIED', error: 'Access denied' });

    const msgs = await db.findAll('chatMessages', (m) => m.conversationId === conv.id);
    for (const m of msgs) {
      await db.deleteById('chatMessages', m.id);
    }
    const updated = await db.updateById('conversations', conv.id, { messageCount: 0 });
    res.json({ ok: true, clearedCount: msgs.length, conversation: updated });
  }
);

// ==================== CHAT / Q&A (SYNC & STREAMING SSE) ====================

assistantRouter.post(
  '/assistant/conversations/:id/messages',
  requireAuth,
  requirePermission('assistant:chat'),
  async (req: AuthenticatedRequest, res) => {
    const conv = await db.findById('conversations', req.params.id);
    if (!conv) return res.status(404).json({ error: 'Conversation not found' });
    if (conv.userId !== req.user!.id) return res.status(403).json({ error: 'Access denied' });

    const schema = z.object({
      content: z.string().trim().min(1).max(6000),
      responseLanguage: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Message content is required' });

    const assistantEntitlement = await assertCanUseAssistant(req.user!, {
      multiContract: Array.isArray(conv.contractIds) && conv.contractIds.length > 1,
    });
    if (!assistantEntitlement.allowed) {
      return res.status(assistantEntitlement.status || 402).json({
        errorCode: assistantEntitlement.errorCode,
        error: assistantEntitlement.error,
        upgradeRequired: true,
        entitlements: assistantEntitlement.entitlements,
      });
    }

    // Strict user-level isolation: only user's own uploaded contracts are eligible in Assistant RAG
    const docs = await db.findAll('documents', (d) => d.ownerId === req.user!.id);

    const respOverride =
      parsed.data.responseLanguage &&
      (parsed.data.responseLanguage === 'auto' || isSupportedLanguageCode(parsed.data.responseLanguage))
        ? (parsed.data.responseLanguage as 'auto' | SupportedLanguageCode)
        : undefined;

    const assistantMessage = await generateAssistantResponse({
      conversation: conv,
      userId: req.user!.id,
      userPrompt: parsed.data.content,
      responseLanguageOverride: respOverride,
      userPreferredLanguage: req.user!.assistantResponseLanguage || 'auto',
      accessibleContractIds: docs.map((d) => d.id),
    });

    await recordAuditLog({
      actor: req.user!,
      action: 'ASSISTANT_MESSAGE_SENT',
      resourceType: 'Conversation',
      resourceId: conv.id,
      status: 'SUCCESS',
      details: `ContractGuard AI Assistant answered query in ${assistantMessage.responseLanguage} (${assistantMessage.citations.length} verified citations)`,
      ipAddress: req.ip,
    });

    res.status(201).json({ message: assistantMessage });
  }
);

assistantRouter.post(
  '/assistant/conversations/:id/stream',
  requireAuth,
  requirePermission('assistant:chat'),
  async (req: AuthenticatedRequest, res) => {
    const conv = await db.findById('conversations', req.params.id);
    if (!conv) return res.status(404).json({ errorCode: 'CONVERSATION_NOT_FOUND', error: 'Conversation not found' });
    if (conv.userId !== req.user!.id) return res.status(403).json({ errorCode: 'ACCESS_DENIED', error: 'Access denied' });

    const schema = z.object({
      content: z.string().trim().min(1).max(6000),
      responseLanguage: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ errorCode: 'MESSAGE_CONTENT_REQUIRED', error: 'Message content is required' });
    }

    const assistantEntitlement = await assertCanUseAssistant(req.user!, {
      multiContract: Array.isArray(conv.contractIds) && conv.contractIds.length > 1,
    });
    if (!assistantEntitlement.allowed) {
      return res.status(assistantEntitlement.status || 402).json({
        errorCode: assistantEntitlement.errorCode,
        error: assistantEntitlement.error,
        upgradeRequired: true,
        entitlements: assistantEntitlement.entitlements,
      });
    }

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const controller = new AbortController();
    let closed = false;
    res.on('close', () => {
      if (!res.writableEnded && !res.writableFinished) {
        closed = true;
        controller.abort();
      } else {
        closed = true;
      }
    });

    try {
      // Strict user-level isolation: only user's own uploaded contracts are eligible in Assistant RAG
      const docs = await db.findAll('documents', (d) => d.ownerId === req.user!.id);
      const respOverride =
        parsed.data.responseLanguage &&
        (parsed.data.responseLanguage === 'auto' || isSupportedLanguageCode(parsed.data.responseLanguage))
          ? (parsed.data.responseLanguage as 'auto' | SupportedLanguageCode)
          : undefined;

      const assistantMessage = await generateAssistantResponse({
        conversation: conv,
        userId: req.user!.id,
        userPrompt: parsed.data.content,
        responseLanguageOverride: respOverride,
        userPreferredLanguage: req.user!.assistantResponseLanguage || 'auto',
        accessibleContractIds: docs.map((d) => d.id),
        signal: controller.signal,
        onToken: (delta) => {
          if (!closed && !res.writableEnded) {
            res.write(`event: delta\ndata: ${JSON.stringify({ delta })}\n\n`);
          }
        },
      });

      if (!closed && !res.writableEnded) {
        res.write(`event: completed\ndata: ${JSON.stringify({ message: assistantMessage })}\n\n`);
        res.end();
      }
    } catch (err) {
      if (!closed && !res.writableEnded) {
        res.write(
          `event: error\ndata: ${JSON.stringify({
            errorCode: 'ASSISTANT_STREAM_FAILED',
            error: err instanceof Error ? err.message : 'Assistant streaming failed',
          })}\n\n`
        );
        res.end();
      }
    }
  }
);

assistantRouter.post(
  '/assistant/conversations/:id/messages/:messageId/feedback',
  requireAuth,
  async (req: AuthenticatedRequest, res) => {
    const msg = await db.findById('chatMessages', req.params.messageId);
    if (!msg || msg.conversationId !== req.params.id) {
      return res.status(404).json({ error: 'Message not found' });
    }
    if (msg.userId !== req.user!.id) return res.status(403).json({ error: 'Access denied' });

    const schema = z.object({
      feedback: z.enum(['HELPFUL', 'NOT_HELPFUL']),
      note: z.string().trim().max(500).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid feedback payload' });

    const updated = await db.updateById('chatMessages', msg.id, {
      feedback: parsed.data.feedback,
      feedbackNote: parsed.data.note || null,
    });
    res.json({ message: updated });
  }
);

assistantRouter.get('/assistant/conversations/:id/export', requireAuth, async (req: AuthenticatedRequest, res) => {
  const conv = await db.findById('conversations', req.params.id);
  if (!conv) return res.status(404).json({ error: 'Conversation not found' });
  if (conv.userId !== req.user!.id) return res.status(403).json({ error: 'Access denied' });

  const messages = (
    await db.findAll('chatMessages', (m) => m.conversationId === conv.id)
  ).sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  const format = String(req.query.format || 'markdown').toLowerCase();
  if (format === 'json') {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="assistant-${conv.id.slice(0, 8)}.json"`);
    return res.send(JSON.stringify({ conversation: conv, messages }, null, 2));
  }

  const md = [
    `# ContractGuard AI Assistant — ${conv.title}`,
    `Contract: ${conv.contractName || 'Portfolio Scope'}`,
    `Exported: ${new Date().toISOString()}`,
    '',
    ...messages.flatMap((m) => [
      `## ${m.role === 'user' ? 'User' : 'ContractGuard AI Assistant'} (${m.createdAt})`,
      m.content,
      m.citations.length > 0
        ? '\n**Citations:**\n' +
          m.citations
            .map((c) => `- [${c.contractName} · ${c.clauseRef}, p.${c.pageNumber ?? 1}]: "${c.quote}"`)
            .join('\n')
        : '',
      '',
    ]),
  ].join('\n');

  res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="assistant-${conv.id.slice(0, 8)}.md"`);
  return res.send(md);
});
