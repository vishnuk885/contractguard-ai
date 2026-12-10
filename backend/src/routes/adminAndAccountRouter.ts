import bcrypt from 'bcryptjs';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import { isSupportedLanguageCode } from '../../../shared/languages.ts';
import {
  CANONICAL_ROLES,
  CanonicalUserRole,
  ROLE_DISPLAY_NAMES,
  ROLE_PERMISSIONS,
  hasPermission,
  isGlobalAdmin,
  isOrganizationAdmin,
  toCanonicalRole,
} from '../../../shared/rbac.ts';
import {
  ContractCompareSchema,
  ContractTagsSchema,
} from '../../../shared/schemas.ts';
import { BusinessRuleEngine } from '../business-rules/BusinessRuleEngine.ts';
import { env } from '../config/env.ts';
import { db } from '../db/store.ts';
import {
  AuthenticatedRequest,
  requireAuth,
  requirePermission,
  toUserDTO,
} from '../security/authMiddleware.ts';
import { recordAuditLog } from '../services/auditService.ts';
import { compareContractsOrVersions } from '../services/contractComparisonService.ts';
import { runNlpAnalysisAndPersist } from '../services/nlpBridgeService.ts';
import { semanticSearchContractChunks } from '../services/ragAssistantService.ts';
import { queryUsageAnalytics } from '../services/usageAnalyticsService.ts';

export const adminAndAccountRouter = express.Router();

const RoleInputEnum = z.enum([
  'STANDARD_USER',
  'LEGAL_REVIEWER',
  'ORGANIZATION_ADMIN',
  'SUPER_ADMIN',
  'ORG_ADMIN',
  'ADMIN',
  'MANAGER_REVIEWER',
  'ANALYST',
  'READ_ONLY_REVIEWER',
  'USER',
]);

// ==================== CONTRACTS ALIAS, ASSIGN, TAGS, ARCHIVE, COMPARE & VERSIONING ====================

adminAndAccountRouter.get('/contracts', requireAuth, async (req: AuthenticatedRequest, res) => {
  const includeArchived = req.query.includeArchived === 'true';
  const scopeRaw = typeof req.query.scope === 'string' ? req.query.scope.trim().toLowerCase() : 'all';
  const myOrg = req.user!.organizationId || 'org-default';
  const canonical = toCanonicalRole(req.user!.role);

  const [allDocs, allAnalyses, allNlps] = await Promise.all([
    db.findAll('documents'),
    db.findAll('analyses'),
    db.findAll('nlpAnalyses'),
  ]);

  const analysesByDoc = new Map<string, typeof allAnalyses>();
  for (const a of allAnalyses) {
    const arr = analysesByDoc.get(a.documentId) || [];
    arr.push(a);
    analysesByDoc.set(a.documentId, arr);
  }

  const docs = allDocs.filter((d) => {
    if (!includeArchived && d.status === 'ARCHIVED') return false;
    if ((d.organizationId || 'org-default') !== myOrg && d.ownerId !== req.user!.id) return false;
    const docAnalyses = analysesByDoc.get(d.id) || [];
    const access = BusinessRuleEngine.canAccessDocument(req.user!, d, docAnalyses);
    if (!access.allowed) return false;

    if (scopeRaw === 'own') {
      return d.ownerId === req.user!.id;
    }
    if (scopeRaw === 'assigned') {
      return BusinessRuleEngine.isUserAssignedToDocument(req.user!.id, d, docAnalyses);
    }
    if (scopeRaw === 'organization') {
      return isOrganizationAdmin(req.user!.role);
    }
    return true;
  });

  const nlpByDoc = new Map(allNlps.map((n) => [n.contractId, n]));
  const enriched = docs.map(({ extractedText: _t, pages: _p, ...rest }) => {
    const docAnalyses = analysesByDoc.get(rest.id) || [];
    const latestAnalysis = docAnalyses[0];
    const latestNlp = nlpByDoc.get(rest.id);
    return {
      ...rest,
      tags: rest.tags || [],
      assignedReviewerIds: rest.assignedReviewerIds || [],
      isAssignedToCurrentUser: BusinessRuleEngine.isUserAssignedToDocument(req.user!.id, rest as any, docAnalyses),
      archivedAt: rest.archivedAt || null,
      primaryLanguage: rest.primaryLanguage || latestNlp?.languageDetection.primaryLanguage || 'en',
      overallQualityScore: latestNlp?.overallQualityScore ?? null,
      riskScore: latestAnalysis?.riskScoring.verifiedRiskScore ?? null,
      riskBand: latestAnalysis?.riskScoring.riskBand ?? null,
      latestAnalysisId: latestAnalysis?.id ?? null,
    };
  });

  res.json({ contracts: enriched });
});

adminAndAccountRouter.get('/contracts/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  const doc = await db.findById('documents', req.params.id);
  if (!doc) return res.status(404).json({ errorCode: 'CONTRACT_NOT_FOUND', error: 'Contract not found' });
  const analyses = await db.findAll('analyses', (a) => a.documentId === doc.id);
  const access = BusinessRuleEngine.canAccessDocument(req.user!, doc, analyses);
  if (!access.allowed) return res.status(403).json({ errorCode: 'ACCESS_DENIED', error: access.reason });

  const [versions, nlp, translations, reviews, disagreements, allAuditLogs, usageSummary] =
    await Promise.all([
      db.findAll('contractVersions', (v) => v.contractId === doc.id),
      db.findOne('nlpAnalyses', (n) => n.contractId === doc.id),
      db.findAll('translations', (t) => t.contractId === doc.id),
      db.findAll('reviews', (r) => r.documentId === doc.id),
      db.findAll('disagreements', (d) => d.documentId === doc.id),
      db.findAll('auditLogs'),
      queryUsageAnalytics({
        user: req.user!,
        scope: 'contract',
        contractId: doc.id,
        includeEvaluations: false,
        limit: 50,
      }).catch(() => null),
    ]);

  const sortedVersions = [...versions].sort((a, b) => b.versionNumber - a.versionNumber);
  const analysisIds = new Set(analyses.map((a) => a.id));
  const auditLogs = allAuditLogs
    .filter((l) => l.resourceId === doc.id || (l.resourceId && analysisIds.has(l.resourceId)))
    .slice(0, 60);

  res.json({
    contract: doc,
    versions: sortedVersions,
    nlpAnalysis: nlp,
    analyses,
    translations,
    reviews,
    disagreements,
    auditLogs,
    usageSummary,
  });
});

adminAndAccountRouter.post('/contracts/:id/assign-reviewer', requireAuth, async (req: AuthenticatedRequest, res) => {
  const doc = await db.findById('documents', req.params.id);
  if (!doc) return res.status(404).json({ errorCode: 'CONTRACT_NOT_FOUND', error: 'Contract not found' });
  const analyses = await db.findAll('analyses', (a) => a.documentId === doc.id);
  const access = BusinessRuleEngine.canAccessDocument(req.user!, doc, analyses);
  if (!access.allowed) return res.status(403).json({ errorCode: 'ACCESS_DENIED', error: access.reason });

  const canAssign = hasPermission(req.user!.role, 'reviews.assign') || doc.ownerId === req.user!.id;
  if (!canAssign) {
    return res.status(403).json({ errorCode: 'PERMISSION_DENIED', error: 'Your role cannot assign reviewers.' });
  }

  const schema = z.object({
    reviewerId: z.string().min(1),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ errorCode: 'VALIDATION_FAILED', error: 'Provide a valid reviewerId.' });
  }

  const targetReviewer = await db.findById('users', parsed.data.reviewerId);
  if (!targetReviewer) {
    return res.status(404).json({ errorCode: 'REVIEWER_NOT_FOUND', error: 'Target reviewer not found.' });
  }

  const docOrg = doc.organizationId || 'org-default';
  if ((targetReviewer.organizationId || 'org-default') !== docOrg) {
    return res.status(403).json({ errorCode: 'ORG_BOUNDARY_DENIED', error: 'Assigned reviewer must belong to the same organization.' });
  }
  if (!hasPermission(targetReviewer.role, 'reviews.approve')) {
    return res.status(403).json({ errorCode: 'INVALID_REVIEWER_ROLE', error: 'Assigned user must hold Legal Reviewer or Organization Admin authority.' });
  }
  if (targetReviewer.id === doc.ownerId) {
    return res.status(403).json({ errorCode: 'SELF_ASSIGNMENT_PROHIBITED', error: 'Separation of duties: the contract owner cannot be assigned as reviewer.' });
  }

  const nextIds = Array.from(new Set([...(doc.assignedReviewerIds || []), targetReviewer.id]));
  const updatedDoc = await db.updateById('documents', doc.id, { assignedReviewerIds: nextIds });

  await recordAuditLog({
    actor: req.user!,
    action: 'CONTRACT_REVIEWER_ASSIGNED',
    resourceType: 'Document',
    resourceId: doc.id,
    status: 'SUCCESS',
    details: `Assigned reviewer ${targetReviewer.name} (${toCanonicalRole(targetReviewer.role)}) to contract ${doc.originalName}`,
    ipAddress: req.ip,
  });

  return res.json({ contract: updatedDoc, assignedReviewer: toUserDTO(targetReviewer) });
});

adminAndAccountRouter.get('/contracts/:id/versions', requireAuth, async (req: AuthenticatedRequest, res) => {
  const doc = await db.findById('documents', req.params.id);
  if (!doc) return res.status(404).json({ errorCode: 'CONTRACT_NOT_FOUND', error: 'Contract not found' });
  const analyses = await db.findAll('analyses', (a) => a.documentId === doc.id);
  const access = BusinessRuleEngine.canAccessDocument(req.user!, doc, analyses);
  if (!access.allowed) return res.status(403).json({ errorCode: 'ACCESS_DENIED', error: access.reason });

  const versions = (await db.findAll('contractVersions', (v) => v.contractId === doc.id)).sort(
    (a, b) => b.versionNumber - a.versionNumber
  );
  res.json({ versions });
});

adminAndAccountRouter.patch('/contracts/:id/tags', requireAuth, async (req: AuthenticatedRequest, res) => {
  const doc = await db.findById('documents', req.params.id);
  if (!doc) return res.status(404).json({ errorCode: 'CONTRACT_NOT_FOUND', error: 'Contract not found' });
  const analyses = await db.findAll('analyses', (a) => a.documentId === doc.id);
  const access = BusinessRuleEngine.canAccessDocument(req.user!, doc, analyses);
  if (!access.allowed) return res.status(403).json({ errorCode: 'ACCESS_DENIED', error: access.reason });

  if (!hasPermission(req.user!.role, 'contracts.edit_own') && !isOrganizationAdmin(req.user!.role)) {
    return res.status(403).json({ errorCode: 'PERMISSION_DENIED', error: 'Your role cannot modify contract tags.' });
  }

  const parsed = ContractTagsSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ errorCode: 'VALIDATION_FAILED', error: 'Provide an array of up to 20 tags (1-40 chars).' });
  }

  const normalizedTags = Array.from(
    new Set(parsed.data.tags.map((t) => t.trim()).filter(Boolean))
  );
  const updated = await db.updateById('documents', doc.id, { tags: normalizedTags });

  await recordAuditLog({
    actor: req.user!,
    action: 'CONTRACT_TAGS_UPDATED',
    resourceType: 'Document',
    resourceId: doc.id,
    status: 'SUCCESS',
    details: `Updated tags on ${doc.originalName}: ${normalizedTags.join(', ') || '(cleared)'}`,
    ipAddress: req.ip,
  });

  res.json({ contract: updated });
});

adminAndAccountRouter.post('/contracts/:id/archive', requireAuth, async (req: AuthenticatedRequest, res) => {
  const doc = await db.findById('documents', req.params.id);
  if (!doc) return res.status(404).json({ errorCode: 'CONTRACT_NOT_FOUND', error: 'Contract not found' });
  const access = BusinessRuleEngine.canAccessDocument(req.user!, doc);
  if (!access.allowed) return res.status(403).json({ errorCode: 'ACCESS_DENIED', error: access.reason });

  if (doc.ownerId !== req.user!.id && !isOrganizationAdmin(req.user!.role)) {
    return res.status(403).json({ errorCode: 'PERMISSION_DENIED', error: 'Only contract owner or organization administrator can archive contracts.' });
  }

  const now = new Date().toISOString();
  const updated = await db.updateById('documents', doc.id, {
    status: 'ARCHIVED',
    archivedAt: now,
  });

  await recordAuditLog({
    actor: req.user!,
    action: 'CONTRACT_ARCHIVED',
    resourceType: 'Document',
    resourceId: doc.id,
    status: 'SUCCESS',
    details: `Archived contract ${doc.originalName}`,
    ipAddress: req.ip,
  });

  res.json({ contract: updated });
});

adminAndAccountRouter.post('/contracts/:id/restore', requireAuth, async (req: AuthenticatedRequest, res) => {
  const doc = await db.findById('documents', req.params.id);
  if (!doc) return res.status(404).json({ errorCode: 'CONTRACT_NOT_FOUND', error: 'Contract not found' });
  const access = BusinessRuleEngine.canAccessDocument(req.user!, doc);
  if (!access.allowed) return res.status(403).json({ errorCode: 'ACCESS_DENIED', error: access.reason });

  if (doc.ownerId !== req.user!.id && !isOrganizationAdmin(req.user!.role)) {
    return res.status(403).json({ errorCode: 'PERMISSION_DENIED', error: 'Only contract owner or organization administrator can restore contracts.' });
  }

  const existingAnalyses = await db.findAll('analyses', (a) => a.documentId === doc.id && (a.status === 'COMPLETED' || a.status === 'PARTIAL'));
  const restoredStatus = existingAnalyses.length > 0 ? 'ANALYZED' : 'UPLOADED';
  const updated = await db.updateById('documents', doc.id, {
    status: restoredStatus,
    archivedAt: null,
  });

  await recordAuditLog({
    actor: req.user!,
    action: 'CONTRACT_RESTORED',
    resourceType: 'Document',
    resourceId: doc.id,
    status: 'SUCCESS',
    details: `Restored contract ${doc.originalName} to status ${restoredStatus}`,
    ipAddress: req.ip,
  });

  res.json({ contract: updated });
});

adminAndAccountRouter.post('/contracts/compare', requireAuth, async (req: AuthenticatedRequest, res) => {
  const parsed = ContractCompareSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ errorCode: 'VALIDATION_FAILED', error: 'Provide valid contractIdA and contractIdB.' });
  }

  const [docA, docB, allAnalyses] = await Promise.all([
    db.findById('documents', parsed.data.contractIdA),
    db.findById('documents', parsed.data.contractIdB),
    db.findAll('analyses'),
  ]);
  if (!docA || !docB) {
    return res.status(404).json({ errorCode: 'CONTRACT_NOT_FOUND', error: 'One or both contracts could not be found.' });
  }

  const accessA = BusinessRuleEngine.canAccessDocument(req.user!, docA, allAnalyses);
  const accessB = BusinessRuleEngine.canAccessDocument(req.user!, docB, allAnalyses);
  if (!accessA.allowed || !accessB.allowed) {
    return res.status(403).json({ errorCode: 'ACCESS_DENIED', error: 'You do not have access to compare one or both contracts.' });
  }

  const comparison = await compareContractsOrVersions({
    docA,
    docB,
    versionA: parsed.data.versionA,
    versionB: parsed.data.versionB,
  });

  await recordAuditLog({
    actor: req.user!,
    action: 'CONTRACTS_COMPARED',
    resourceType: 'Document',
    resourceId: docA.id,
    status: 'SUCCESS',
    details: `Compared ${docA.originalName} (v${comparison.left.versionNumber}) with ${docB.originalName} (v${comparison.right.versionNumber})`,
    ipAddress: req.ip,
  });

  res.json({ comparison });
});

adminAndAccountRouter.patch('/contracts/:id/language', requireAuth, async (req: AuthenticatedRequest, res) => {
  const doc = await db.findById('documents', req.params.id);
  if (!doc) return res.status(404).json({ errorCode: 'CONTRACT_NOT_FOUND', error: 'Contract not found' });
  const analyses = await db.findAll('analyses', (a) => a.documentId === doc.id);
  const access = BusinessRuleEngine.canAccessDocument(req.user!, doc, analyses);
  if (!access.allowed) return res.status(403).json({ errorCode: 'ACCESS_DENIED', error: access.reason });

  if (!hasPermission(req.user!.role, 'nlp:analyze') && !isOrganizationAdmin(req.user!.role) && doc.ownerId !== req.user!.id) {
    return res.status(403).json({
      errorCode: 'PERMISSION_DENIED',
      error: 'Your role cannot override contract analysis language.',
    });
  }

  const schema = z.object({
    primaryLanguage: z.string().trim().min(2).max(12),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success || !isSupportedLanguageCode(parsed.data.primaryLanguage)) {
    return res.status(400).json({
      errorCode: 'VALIDATION_FAILED',
      error: 'Provide a valid 15-locale primaryLanguage code.',
    });
  }

  const nlpAnalysis = await runNlpAnalysisAndPersist({
    contractId: doc.id,
    ownerId: doc.ownerId,
    organizationId: doc.organizationId,
    text: doc.extractedText,
    title: doc.originalName,
    documentType: doc.category,
    analysisLanguage: parsed.data.primaryLanguage,
    forcePrimaryLanguage: true,
  });

  const updatedDoc = await db.findById('documents', doc.id);

  await recordAuditLog({
    actor: req.user!,
    action: 'CONTRACT_LANGUAGE_OVERRIDDEN',
    resourceType: 'Document',
    resourceId: doc.id,
    status: 'SUCCESS',
    details: `Overrode primary language on ${doc.originalName} from ${doc.primaryLanguage} to ${parsed.data.primaryLanguage}`,
    ipAddress: req.ip,
  });

  return res.json({ contract: updatedDoc, nlpAnalysis });
});

adminAndAccountRouter.post('/contracts/:id/semantic-search', requireAuth, async (req: AuthenticatedRequest, res) => {
  const doc = await db.findById('documents', req.params.id);
  if (!doc) return res.status(404).json({ errorCode: 'CONTRACT_NOT_FOUND', error: 'Contract not found' });
  const analyses = await db.findAll('analyses', (a) => a.documentId === doc.id);
  const access = BusinessRuleEngine.canAccessDocument(req.user!, doc, analyses);
  if (!access.allowed) return res.status(403).json({ errorCode: 'ACCESS_DENIED', error: access.reason });

  const schema = z.object({
    query: z.string().trim().min(1).max(400),
    topK: z.number().int().min(1).max(20).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      errorCode: 'VALIDATION_FAILED',
      error: 'Provide a non-empty semantic search query (1-400 characters).',
    });
  }

  const matches = await semanticSearchContractChunks({
    query: parsed.data.query,
    doc,
    topK: parsed.data.topK ?? 8,
  });

  return res.json({
    contractId: doc.id,
    query: parsed.data.query,
    matches,
  });
});

// ==================== SESSIONS, LOGIN HISTORY & PRIVACY ====================

adminAndAccountRouter.get('/auth/sessions', requireAuth, async (req: AuthenticatedRequest, res) => {
  const sessions = await db.findAll('userSessions', (s) => s.userId === req.user!.id);
  res.json({
    sessions: sessions.map((s) => ({
      ...s,
      isCurrent: s.id === req.sessionId,
    })),
  });
});

adminAndAccountRouter.delete('/auth/sessions/:sessionId', requireAuth, async (req: AuthenticatedRequest, res) => {
  const sess = await db.findById('userSessions', req.params.sessionId);
  if (!sess || sess.userId !== req.user!.id) {
    return res.status(404).json({ errorCode: 'SESSION_NOT_FOUND', error: 'Session not found' });
  }
  await db.updateById('userSessions', sess.id, { revoked: true });
  res.json({ ok: true });
});

adminAndAccountRouter.get('/auth/login-history', requireAuth, async (req: AuthenticatedRequest, res) => {
  const history = await db.findAll(
    'loginHistory',
    (h) => h.userId === req.user!.id || h.email === req.user!.email
  );
  res.json({ loginHistory: history.slice(0, 50) });
});

adminAndAccountRouter.get('/notifications', requireAuth, async (req: AuthenticatedRequest, res) => {
  const items = await db.findAll('notifications', (n) => n.userId === req.user!.id);
  res.json({ notifications: items.slice(0, 50) });
});

adminAndAccountRouter.patch('/notifications/:id/read', requireAuth, async (req: AuthenticatedRequest, res) => {
  const item = await db.findById('notifications', req.params.id);
  if (!item || item.userId !== req.user!.id) {
    return res.status(404).json({ errorCode: 'NOTIFICATION_NOT_FOUND', error: 'Notification not found' });
  }
  const updated = await db.updateById('notifications', item.id, { read: true });
  res.json({ notification: updated });
});

adminAndAccountRouter.get('/settings/export-data', requireAuth, async (req: AuthenticatedRequest, res) => {
  const uid = req.user!.id;
  const [docs, analyses, nlps, conversations, messages, reports] = await Promise.all([
    db.findAll('documents', (d) => d.ownerId === uid),
    db.findAll('analyses', (a) => a.ownerId === uid),
    db.findAll('nlpAnalyses', (n) => n.ownerId === uid),
    db.findAll('conversations', (c) => c.userId === uid),
    db.findAll('chatMessages', (m) => m.userId === uid),
    db.findAll('reports', (r) => r.ownerId === uid),
  ]);

  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename="contractguard-user-export-${uid.slice(0, 8)}.json"`);
  res.send(
    JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        user: req.user,
        documentsCount: docs.length,
        documents: docs,
        analyses,
        nlpAnalyses: nlps,
        conversations,
        chatMessages: messages,
        reports,
      },
      null,
      2
    )
  );
});

adminAndAccountRouter.delete('/settings/account', requireAuth, async (req: AuthenticatedRequest, res) => {
  if (req.body?.confirmed !== true) {
    return res.status(409).json({
      errorCode: 'CONFIRMATION_REQUIRED',
      error: 'Explicit confirmation required to delete your account.',
      requiresHumanConfirmation: true,
    });
  }

  const uid = req.user!.id;
  const docs = await db.findAll('documents', (d) => d.ownerId === uid);
  for (const doc of docs) {
    const resolvedPath = path.resolve(env.UPLOAD_DIR_ABS, doc.storedName);
    if (resolvedPath.startsWith(env.UPLOAD_DIR_ABS + path.sep) && fs.existsSync(resolvedPath)) {
      fs.unlinkSync(resolvedPath);
    }
    await db.deleteById('documents', doc.id);
  }
  await db.deleteById('users', uid);
  res.json({ ok: true });
});

// ==================== ADMIN & 3-ROLE RBAC CONSOLE ====================

adminAndAccountRouter.get('/admin/roles', requireAuth, (_req, res) => {
  const roles = (CANONICAL_ROLES as CanonicalUserRole[]).map((roleKey) => ({
    role: roleKey,
    displayName: ROLE_DISPLAY_NAMES[roleKey],
    permissions: ROLE_PERMISSIONS[roleKey],
  }));
  res.json({ roles });
});

adminAndAccountRouter.get(
  '/admin/users',
  requireAuth,
  requirePermission('members.view'),
  async (req: AuthenticatedRequest, res) => {
    const isGlobal = isGlobalAdmin(req.user!.role);
    const myOrg = req.user!.organizationId || 'org-default';
    const users = await db.findAll('users', (u) => isGlobal || (u.organizationId || 'org-default') === myOrg);
    res.json({ users: users.map((u) => toUserDTO(u)) });
  }
);

adminAndAccountRouter.post(
  '/admin/users',
  requireAuth,
  requirePermission('members.invite'),
  async (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      name: z.string().trim().min(2).max(80),
      email: z.string().trim().email().max(160),
      password: z.string().min(8).max(128),
      role: RoleInputEnum,
      organizationId: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ errorCode: 'VALIDATION_FAILED', error: 'Invalid admin user creation payload', details: parsed.error.flatten() });
    }

    const myOrg = req.user!.organizationId || 'org-default';
    if (parsed.data.organizationId && parsed.data.organizationId !== myOrg) {
      return res.status(403).json({
        errorCode: 'ORG_BOUNDARY_DENIED',
        error: 'Organization Administrators can only provision members within their own organization.',
      });
    }

    const email = parsed.data.email.toLowerCase();
    const existing = await db.findOne('users', (u) => u.email === email);
    if (existing) {
      return res.status(409).json({ errorCode: 'EMAIL_EXISTS', error: 'Email is already registered' });
    }

    const canonicalRole = toCanonicalRole(parsed.data.role);
    const passwordHash = await bcrypt.hash(parsed.data.password, 10);

    const created = await db.insert('users', {
      name: parsed.data.name,
      email,
      passwordHash,
      role: canonicalRole,
      organizationId: myOrg,
      organizationName: req.user!.organizationName || 'ContractGuard Enterprise',
      status: 'ACTIVE',
      themePreference: 'system',
      uiLanguage: 'en',
      contractAnalysisLanguage: 'auto',
      assistantResponseLanguage: 'auto',
      notificationsEnabled: true,
      defaultRoutingPolicy: env.DEFAULT_ROUTING_POLICY,
      defaultAiMode: env.DEFAULT_AI_MODE,
      monthlyBudgetUsd: env.DEFAULT_MONTHLY_AI_BUDGET,
      emailVerified: true,
    });

    await recordAuditLog({
      actor: req.user!,
      action: 'ADMIN_USER_CREATED',
      resourceType: 'User',
      resourceId: created.id,
      status: 'SUCCESS',
      details: `Provisioned member ${created.email} with role ${canonicalRole} in org ${myOrg}`,
      ipAddress: req.ip,
    });

    res.status(201).json({ user: toUserDTO(created) });
  }
);

adminAndAccountRouter.patch(
  '/admin/users/:id/role',
  requireAuth,
  requirePermission('roles.assign'),
  async (req: AuthenticatedRequest, res) => {
    const target = await db.findById('users', req.params.id);
    if (!target) return res.status(404).json({ errorCode: 'USER_NOT_FOUND', error: 'User not found' });

    const isGlobal = isGlobalAdmin(req.user!.role);
    const myOrg = req.user!.organizationId || 'org-default';
    if (!isGlobal && (target.organizationId || 'org-default') !== myOrg) {
      return res.status(403).json({ errorCode: 'ORG_BOUNDARY_DENIED', error: 'Cannot modify users outside your organization' });
    }

    const schema = z.object({ role: RoleInputEnum });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ errorCode: 'VALIDATION_FAILED', error: 'Invalid role' });

    const canonicalRole = toCanonicalRole(parsed.data.role);
    if (canonicalRole === 'SUPER_ADMIN' && !isGlobal) {
      return res.status(403).json({
        errorCode: 'PRIVILEGE_ESCALATION_DENIED',
        error: 'Only super administrators can assign the SUPER_ADMIN role.',
      });
    }

    const updated = await db.updateById('users', target.id, { role: canonicalRole });
    await recordAuditLog({
      actor: req.user!,
      action: 'ADMIN_ROLE_UPDATED',
      resourceType: 'User',
      resourceId: target.id,
      status: 'SUCCESS',
      details: `Changed ${target.email} role from ${toCanonicalRole(target.role)} to ${canonicalRole}`,
      ipAddress: req.ip,
    });

    res.json({ user: toUserDTO(updated!) });
  }
);

adminAndAccountRouter.patch(
  '/admin/users/:id/status',
  requireAuth,
  requirePermission('members.deactivate'),
  async (req: AuthenticatedRequest, res) => {
    const target = await db.findById('users', req.params.id);
    if (!target) return res.status(404).json({ errorCode: 'USER_NOT_FOUND', error: 'User not found' });
    const myOrg = req.user!.organizationId || 'org-default';
    if ((target.organizationId || 'org-default') !== myOrg) {
      return res.status(403).json({ errorCode: 'ORG_BOUNDARY_DENIED', error: 'Cannot modify users outside your organization' });
    }
    if (target.id === req.user!.id) {
      return res.status(400).json({ errorCode: 'SELF_SUSPEND_DENIED', error: 'Administrators cannot suspend their own active account' });
    }
    const schema = z.object({ status: z.enum(['ACTIVE', 'SUSPENDED']) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ errorCode: 'VALIDATION_FAILED', error: 'Invalid status' });

    const updated = await db.updateById('users', target.id, { status: parsed.data.status });
    await recordAuditLog({
      actor: req.user!,
      action: 'ADMIN_USER_STATUS_UPDATED',
      resourceType: 'User',
      resourceId: target.id,
      status: 'SUCCESS',
      details: `Updated status of ${target.email} to ${parsed.data.status}`,
      ipAddress: req.ip,
    });
    res.json({ user: toUserDTO(updated!) });
  }
);

adminAndAccountRouter.get('/admin/organizations', requireAuth, async (req: AuthenticatedRequest, res) => {
  const myOrg = req.user!.organizationId || 'org-default';
  const orgs = await db.findAll('organizations', (o) => o.id === myOrg);
  res.json({ organizations: orgs });
});

adminAndAccountRouter.get(
  '/admin/organization',
  requireAuth,
  requirePermission('settings.manage_organization'),
  async (req: AuthenticatedRequest, res) => {
    const myOrg = req.user!.organizationId || 'org-default';
    let org = await db.findById('organizations', myOrg);
    if (!org) {
      org = await db.insert('organizations', {
        id: myOrg,
        name: req.user!.organizationName || 'ContractGuard Enterprise',
        slug: myOrg,
        plan: 'ENTERPRISE',
        defaultLanguage: 'en',
        retentionDays: 365,
      });
    }
    res.json({ organization: org });
  }
);

adminAndAccountRouter.patch(
  '/admin/organization',
  requireAuth,
  requirePermission('settings.manage_organization'),
  async (req: AuthenticatedRequest, res) => {
    const myOrg = req.user!.organizationId || 'org-default';
    const schema = z.object({
      name: z.string().trim().min(2).max(120).optional(),
      defaultLanguage: z.string().trim().min(2).max(10).optional(),
      retentionDays: z.number().int().min(30).max(3650).optional(),
      plan: z.enum(['FREE', 'TEAM', 'ENTERPRISE']).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ errorCode: 'VALIDATION_FAILED', error: 'Invalid organization settings payload' });
    }
    if (parsed.data.defaultLanguage && !isSupportedLanguageCode(parsed.data.defaultLanguage)) {
      return res.status(400).json({ errorCode: 'VALIDATION_FAILED', error: 'Unsupported defaultLanguage' });
    }

    let org = await db.findById('organizations', myOrg);
    if (!org) {
      org = await db.insert('organizations', {
        id: myOrg,
        name: parsed.data.name || req.user!.organizationName || 'ContractGuard Enterprise',
        slug: myOrg,
        plan: parsed.data.plan || 'ENTERPRISE',
        defaultLanguage: (parsed.data.defaultLanguage as any) || 'en',
        retentionDays: parsed.data.retentionDays ?? 365,
      });
    } else {
      org = (await db.updateById('organizations', myOrg, {
        ...(parsed.data.name ? { name: parsed.data.name } : {}),
        ...(parsed.data.defaultLanguage ? { defaultLanguage: parsed.data.defaultLanguage as any } : {}),
        ...(parsed.data.retentionDays !== undefined ? { retentionDays: parsed.data.retentionDays } : {}),
        ...(parsed.data.plan ? { plan: parsed.data.plan } : {}),
      }))!;
    }

    if (parsed.data.name) {
      const orgUsers = await db.findAll('users', (u) => (u.organizationId || 'org-default') === myOrg);
      await Promise.all(
        orgUsers.map((u) => db.updateById('users', u.id, { organizationName: parsed.data.name }))
      );
    }

    await recordAuditLog({
      actor: req.user!,
      action: 'ORGANIZATION_SETTINGS_UPDATED',
      resourceType: 'Organization',
      resourceId: myOrg,
      status: 'SUCCESS',
      details: `Updated organization settings (${Object.keys(parsed.data).join(', ')})`,
      ipAddress: req.ip,
    });

    res.json({ organization: org });
  }
);

adminAndAccountRouter.post(
  '/admin/organizations',
  requireAuth,
  requirePermission('settings.manage_organization'),
  async (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      name: z.string().trim().min(2).max(100),
      plan: z.enum(['FREE', 'TEAM', 'ENTERPRISE']).optional(),
      defaultLanguage: z.string().min(2).max(5).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ errorCode: 'VALIDATION_FAILED', error: 'Invalid organization payload' });

    const myOrg = req.user!.organizationId || 'org-default';
    const existing = await db.findById('organizations', myOrg);
    const org = existing
      ? await db.updateById('organizations', myOrg, {
          name: parsed.data.name,
          ...(parsed.data.plan ? { plan: parsed.data.plan } : {}),
          ...(parsed.data.defaultLanguage ? { defaultLanguage: parsed.data.defaultLanguage as any } : {}),
        })
      : await db.insert('organizations', {
          id: myOrg,
          name: parsed.data.name,
          slug: myOrg,
          plan: parsed.data.plan || 'ENTERPRISE',
          defaultLanguage: (parsed.data.defaultLanguage as any) || 'en',
          retentionDays: 365,
        });
    res.status(201).json({ organization: org });
  }
);

adminAndAccountRouter.get(
  '/admin/audit-logs',
  requireAuth,
  requirePermission('audit:read_org'),
  async (req: AuthenticatedRequest, res) => {
    const [logs, users] = await Promise.all([db.findAll('auditLogs'), db.findAll('users')]);
    const actorOrgById = new Map(users.map((u) => [u.id, u.organizationId || 'org-default']));
    const myOrg = req.user!.organizationId || 'org-default';
    const scoped = logs.filter((l) => {
      if (!l.actorId) return false;
      return actorOrgById.get(l.actorId) === myOrg;
    });
    res.json({ logs: scoped.slice(0, 250) });
  }
);
