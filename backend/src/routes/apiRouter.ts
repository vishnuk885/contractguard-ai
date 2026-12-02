import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import express, { Response } from 'express';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import { z } from 'zod';
import {
  ClarificationAnswerInputSchema,
  ContractCategoryEnum,
  DisagreementResolutionInputSchema,
  LoginInputSchema,
  RegisterInputSchema,
  ReviewDecisionInputSchema,
  RoutingPolicyEnum,
} from '../../../shared/schemas.ts';
import {
  AIWorkflowRecord,
  AnalysisStreamEvent,
  AnalysisStreamEventType,
  ContractAnalysisRecord,
  ContractCategory,
  DocumentRecord,
  ExecutionType,
  ProviderId,
  RiskCategory,
  RiskSeverity,
  RoutingPolicy,
  SelectionMode,
} from '../../../shared/types.ts';
import {
  buildClauseAwareChunks,
  computeSha256,
  DocumentProcessingError,
  extractDocumentText,
  paginateTextByLength,
  validateFileSignature,
} from '../analysis/DocumentProcessor.ts';
import { computeDeterministicRiskScore } from '../analysis/RiskScorer.ts';
import { aiGateway } from '../ai/gateway/AIGateway.ts';
import { AnalysisStreamBus } from '../ai/orchestration/AnalysisStreamBus.ts';
import { ContractOrchestrator } from '../ai/orchestration/ContractOrchestrator.ts';
import { PromptRegistry } from '../ai/prompts/PromptRegistry.ts';
import { ModelRegistry } from '../ai/registry/ModelRegistry.ts';
import {
  FIXED_ROUTING_MODELS,
  INDEPENDENT_VERIFICATION_MODEL,
  ModelRouter,
  ROUTING_POLICY_VERSION,
  getMutualFallbackTarget,
} from '../ai/routing/ModelRouter.ts';
import { PreRoutingEngine } from '../ai/routing/PreRoutingEngine.ts';
import { VerificationEngine } from '../ai/verification/VerificationEngine.ts';
import { BusinessRuleEngine } from '../business-rules/BusinessRuleEngine.ts';
import { env, getProviderConfigStatus } from '../config/env.ts';
import { db } from '../db/store.ts';
import {
  AuthenticatedRequest,
  clearAuthCookie,
  requireAuth,
  setAuthCookie,
  signAuthToken,
  toUserDTO,
} from '../security/authMiddleware.ts';
import { recordAuditLog } from '../services/auditService.ts';
import { EvaluationRunner } from '../services/EvaluationRunner.ts';
import { ReportGenerator, ReportType } from '../services/ReportGenerator.ts';
import { logger } from '../utils/logger.ts';

export const apiRouter = express.Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Please try again shortly.' },
});

const analysisLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Analysis rate limit reached. Please wait a moment.' },
});

// Ensure upload directory exists
if (!fs.existsSync(env.UPLOAD_DIR_ABS)) {
  fs.mkdirSync(env.UPLOAD_DIR_ABS, { recursive: true });
}

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      if (!fs.existsSync(env.UPLOAD_DIR_ABS)) {
        fs.mkdirSync(env.UPLOAD_DIR_ABS, { recursive: true });
      }
      cb(null, env.UPLOAD_DIR_ABS);
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase().replace(/[^.a-z0-9]/g, '');
      cb(null, `${crypto.randomUUID()}${ext}`);
    },
  }),
  limits: {
    fileSize: env.UPLOAD_MAX_SIZE_MB * 1024 * 1024,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!['.pdf', '.docx', '.txt'].includes(ext)) {
      return cb(new Error('Only .pdf, .docx, and .txt files are allowed.'));
    }
    cb(null, true);
  },
});

// ==================== HEALTH & READINESS ====================
apiRouter.get('/health', async (_req, res) => {
  const dbStatus = db.getDatabaseStatus();
  const providers = getProviderConfigStatus();
  res.json({
    status: 'ok',
    service: 'ContractGuardAI',
    timestamp: new Date().toISOString(),
    database: dbStatus,
    providers,
  });
});

apiRouter.get('/ready', async (_req, res) => {
  const dbStatus = db.getDatabaseStatus();
  res.json({
    ready: true,
    databaseMode: dbStatus.mode,
    mongodbStatus: dbStatus.mongodbStatus,
    configuredProviders: Object.entries(getProviderConfigStatus())
      .filter(([, v]) => v)
      .map(([k]) => k),
  });
});

// ==================== AUTHENTICATION ====================

apiRouter.post('/auth/register', authLimiter, async (req, res) => {
  const parsed = RegisterInputSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten().fieldErrors });
  }

  const email = parsed.data.email.toLowerCase();
  const existing = await db.findOne('users', (u) => u.email === email);
  if (existing) {
    return res.status(409).json({ error: 'An account with this email already exists' });
  }

  const passwordHash = await bcrypt.hash(parsed.data.password, 10);
  // Public registration strictly creates USER role only
  const user = await db.insert('users', {
    name: parsed.data.name,
    email,
    passwordHash,
    role: 'USER',
    themePreference: 'system',
    notificationsEnabled: true,
    defaultRoutingPolicy: env.DEFAULT_ROUTING_POLICY,
    defaultAiMode: env.DEFAULT_AI_MODE,
    monthlyBudgetUsd: env.DEFAULT_MONTHLY_AI_BUDGET,
  });

  const token = signAuthToken(user);
  setAuthCookie(req, res, token);
  await recordAuditLog({
    actor: toUserDTO(user),
    action: 'USER_REGISTERED',
    resourceType: 'User',
    resourceId: user.id,
    status: 'SUCCESS',
    details: `Public registration created USER ${user.email}`,
    ipAddress: req.ip,
  });

  res.status(201).json({ user: toUserDTO(user), token });
});

apiRouter.post('/auth/login', authLimiter, async (req, res) => {
  const parsed = LoginInputSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Valid email and password are required' });
  }

  const email = parsed.data.email.toLowerCase();
  const user = await db.findOne('users', (u) => u.email === email);
  if (!user) {
    await recordAuditLog({
      action: 'AUTH_LOGIN_FAILED',
      resourceType: 'User',
      status: 'DENIED',
      details: `Failed login attempt for ${email}`,
      ipAddress: req.ip,
    });
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  const valid = await bcrypt.compare(parsed.data.password, user.passwordHash);
  if (!valid) {
    await recordAuditLog({
      actor: toUserDTO(user),
      action: 'AUTH_LOGIN_FAILED',
      resourceType: 'User',
      resourceId: user.id,
      status: 'DENIED',
      details: 'Invalid password',
      ipAddress: req.ip,
    });
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  const token = signAuthToken(user);
  setAuthCookie(req, res, token);
  await recordAuditLog({
    actor: toUserDTO(user),
    action: 'AUTH_LOGIN_SUCCESS',
    resourceType: 'User',
    resourceId: user.id,
    status: 'SUCCESS',
    details: `User ${user.email} signed in`,
    ipAddress: req.ip,
  });

  res.json({ user: toUserDTO(user), token });
});

apiRouter.post('/auth/logout', (req: AuthenticatedRequest, res) => {
  clearAuthCookie(req, res);
  res.json({ ok: true });
});

apiRouter.post('/auth/forgot-password', authLimiter, async (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  if (!email) {
    return res.status(400).json({ error: 'Email is required' });
  }
  await recordAuditLog({
    actor: null,
    action: 'PASSWORD_RESET_REQUESTED',
    resourceType: 'User',
    status: 'SUCCESS',
    details: `Password reset inquiry logged for ${email}.`,
    ipAddress: req.ip,
  });
  res.json({
    message: 'If an account exists for that email, your password reset request has been logged.',
  });
});

apiRouter.get('/auth/me', requireAuth, async (req: AuthenticatedRequest, res) => {
  const stored = await db.findById('users', req.user!.id);
  const token = stored ? signAuthToken(stored) : undefined;
  res.json({ user: req.user, token });
});

// ==================== USERS ====================
apiRouter.get('/users/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  if (req.user!.id !== req.params.id) {
    return res.status(403).json({ error: 'Access denied' });
  }
  const target = await db.findById('users', req.params.id);
  if (!target) return res.status(404).json({ error: 'User not found' });
  res.json({ user: toUserDTO(target) });
});

apiRouter.patch('/users/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  if (req.user!.id !== req.params.id) {
    return res.status(403).json({ error: 'Access denied' });
  }

  const target = await db.findById('users', req.params.id);
  if (!target) return res.status(404).json({ error: 'User not found' });

  const patchSchema = z.object({
    name: z.string().trim().min(2).max(80).optional(),
    themePreference: z.enum(['light', 'dark', 'system']).optional(),
    notificationsEnabled: z.boolean().optional(),
    defaultRoutingPolicy: RoutingPolicyEnum.optional(),
    defaultAiMode: z.enum(['auto', 'manual']).optional(),
    monthlyBudgetUsd: z.number().min(0).max(100000).optional(),
    currentPassword: z.string().optional(),
    newPassword: z.string().min(8).max(128).optional(),
  });

  const parsed = patchSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid user update payload', details: parsed.error.flatten() });
  }

  const updates: Record<string, unknown> = {};
  if (parsed.data.name) updates.name = parsed.data.name;
  if (parsed.data.themePreference) updates.themePreference = parsed.data.themePreference;
  if (typeof parsed.data.notificationsEnabled === 'boolean') {
    updates.notificationsEnabled = parsed.data.notificationsEnabled;
  }
  if (parsed.data.defaultRoutingPolicy) updates.defaultRoutingPolicy = parsed.data.defaultRoutingPolicy;
  if (parsed.data.defaultAiMode) updates.defaultAiMode = parsed.data.defaultAiMode;

  if (parsed.data.monthlyBudgetUsd !== undefined) {
    updates.monthlyBudgetUsd = parsed.data.monthlyBudgetUsd;
  }

  if (parsed.data.newPassword) {
    if (!parsed.data.currentPassword) {
      return res.status(400).json({ error: 'Current password is required to set a new password' });
    }
    const ok = await bcrypt.compare(parsed.data.currentPassword, target.passwordHash);
    if (!ok) {
      return res.status(400).json({ error: 'Current password is incorrect' });
    }
    updates.passwordHash = await bcrypt.hash(parsed.data.newPassword, 10);
  }

  const updated = await db.updateById('users', target.id, updates);
  await recordAuditLog({
    actor: req.user!,
    action: 'USER_UPDATED',
    resourceType: 'User',
    resourceId: target.id,
    status: 'SUCCESS',
    details: `Updated user fields: ${Object.keys(updates).join(', ')}`,
    ipAddress: req.ip,
  });

  res.json({ user: toUserDTO(updated!) });
});

// ==================== DOCUMENTS ====================
apiRouter.post('/documents/upload', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  upload.single('file')(req, res, async (uploadErr) => {
    if (uploadErr) {
      return res.status(400).json({ error: uploadErr.message || 'File upload failed' });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'No contract file provided' });
    }

    const filePath = req.file.path;
    try {
      const extRaw = path.extname(req.file.originalname).toLowerCase().slice(1);
      if (extRaw !== 'pdf' && extRaw !== 'docx' && extRaw !== 'txt') {
        fs.unlinkSync(filePath);
        return res.status(400).json({ error: 'Unsupported file extension. Only PDF, DOCX, and TXT are supported.' });
      }

      const buffer = fs.readFileSync(filePath);
      const sigCheck = validateFileSignature(buffer, extRaw);
      if (!sigCheck.valid) {
        fs.unlinkSync(filePath);
        await recordAuditLog({
          actor: req.user!,
          action: 'DOCUMENT_UPLOAD_REJECTED',
          resourceType: 'Document',
          status: 'DENIED',
          details: `Invalid file signature for ${req.file.originalname}: ${sigCheck.reason}`,
          ipAddress: req.ip,
        });
        return res.status(400).json({ error: sigCheck.reason });
      }

      const catCheck = ContractCategoryEnum.safeParse(req.body?.category || 'Other');
      const category = catCheck.success ? catCheck.data : 'Other';

      const sha256 = computeSha256(buffer);
      const { text, pages } = await extractDocumentText(filePath, extRaw);
      if (!text || text.trim().length < 20) {
        fs.unlinkSync(filePath);
        return res.status(400).json({
          error: 'Could not extract sufficient readable text from the uploaded file. Ensure PDF/DOCX is not an empty scan.',
        });
      }

      const chunks = buildClauseAwareChunks(text, pages);
      const wordCount = text.split(/\s+/).filter(Boolean).length;

      const docRecord = await db.insert('documents', {
        ownerId: req.user!.id,
        ownerName: req.user!.name,
        originalName: path.basename(req.file.originalname),
        storedName: req.file.filename,
        mimeType: req.file.mimetype,
        extension: extRaw,
        inputType: 'upload',
        sizeBytes: req.file.size,
        sha256,
        category,
        extractedText: text,
        pageCount: pages.length,
        pages,
        chunks,
        wordCount,
        status: 'UPLOADED',
      });

      await recordAuditLog({
        actor: req.user!,
        action: 'DOCUMENT_UPLOADED',
        resourceType: 'Document',
        resourceId: docRecord.id,
        status: 'SUCCESS',
        details: `Uploaded ${docRecord.originalName} (${docRecord.sizeBytes} bytes, ${docRecord.pageCount} pages, ${docRecord.chunks.length} chunks)`,
        ipAddress: req.ip,
      });

      return res.status(201).json({ document: docRecord });
    } catch (err) {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      const errMsg = err instanceof Error ? err.message : 'unknown';
      logger.error('Document extraction error', { error: errMsg });
      if (err instanceof DocumentProcessingError) {
        return res.status(err.statusCode).json({ error: err.message });
      }
      return res.status(500).json({
        error: `Failed to process uploaded contract document: ${errMsg}`,
      });
    }
  });
});

async function createDocumentFromRawText(params: {
  req: AuthenticatedRequest;
  text: string;
  title?: string;
  category?: ContractCategory;
}): Promise<{ document?: DocumentRecord; status?: number; error?: string }> {
  const normalizedText = params.text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .trim();

  if (normalizedText.length < 20) {
    return {
      status: 400,
      error: 'Contract text must contain at least 20 characters.',
    };
  }

  if (!fs.existsSync(env.UPLOAD_DIR_ABS)) {
    fs.mkdirSync(env.UPLOAD_DIR_ABS, { recursive: true });
  }

  const rawTitle = (params.title || '').replace(/[/\\:*?"<>|]+/g, ' ').trim();
  const baseName = rawTitle || `Contract_Text_${new Date().toISOString().slice(0, 10)}`;
  const originalName = baseName.toLowerCase().endsWith('.txt') ? baseName : `${baseName}.txt`;
  const storedName = `${crypto.randomUUID()}.txt`;
  const destPath = path.resolve(env.UPLOAD_DIR_ABS, storedName);
  if (!destPath.startsWith(env.UPLOAD_DIR_ABS + path.sep)) {
    return { status: 400, error: 'Invalid document storage path' };
  }

  const buffer = Buffer.from(normalizedText, 'utf-8');
  fs.writeFileSync(destPath, buffer);

  const category = params.category || 'Other';
  const sha256 = computeSha256(buffer);
  const pages = paginateTextByLength(normalizedText, 2800);
  const chunks = buildClauseAwareChunks(normalizedText, pages);
  const wordCount = normalizedText.split(/\s+/).filter(Boolean).length;

  const docRecord = await db.insert('documents', {
    ownerId: params.req.user!.id,
    ownerName: params.req.user!.name,
    originalName,
    storedName,
    mimeType: 'text/plain',
    extension: 'txt',
    inputType: 'text',
    sizeBytes: buffer.byteLength,
    sha256,
    category,
    extractedText: normalizedText,
    pageCount: pages.length,
    pages,
    chunks,
    wordCount,
    status: 'UPLOADED',
  });

  await recordAuditLog({
    actor: params.req.user!,
    action: 'DOCUMENT_TEXT_SUBMITTED',
    resourceType: 'Document',
    resourceId: docRecord.id,
    status: 'SUCCESS',
    details: `Submitted text input ${docRecord.originalName} (${docRecord.sizeBytes} bytes, ${docRecord.pageCount} pages, ${docRecord.chunks.length} chunks)`,
    ipAddress: params.req.ip,
  });

  return { document: docRecord };
}

apiRouter.post('/documents/text', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const schema = z.object({
    title: z.string().trim().max(120).optional(),
    text: z.string().max(2_000_000),
    category: ContractCategoryEnum.optional(),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid text contract payload', details: parsed.error.flatten() });
  }

  try {
    const result = await createDocumentFromRawText({
      req,
      text: parsed.data.text,
      title: parsed.data.title,
      category: parsed.data.category,
    });
    if (result.error || !result.document) {
      return res.status(result.status || 400).json({ error: result.error || 'Failed to process contract text' });
    }
    return res.status(201).json({ document: result.document });
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'unknown';
    logger.error('Text document submission error', { error: errMsg });
    return res.status(500).json({ error: `Failed to process contract text: ${errMsg}` });
  }
});

apiRouter.get('/documents', requireAuth, async (req: AuthenticatedRequest, res) => {
  const docs = await db.findAll('documents', (d) =>
    req.user!.role === 'LEGAL_REVIEWER' ? true : d.ownerId === req.user!.id
  );
  // Strip heavy extractedText from list payload for fast responses
  const summaries = docs.map(({ extractedText: _t, pages: _p, ...rest }) => rest);
  res.json({ documents: summaries });
});

apiRouter.get('/documents/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  const doc = await db.findById('documents', req.params.id);
  if (!doc) return res.status(404).json({ error: 'Document not found' });

  const access = BusinessRuleEngine.canAccessDocument(req.user!, doc);
  if (!access.allowed) return res.status(403).json({ error: access.reason });

  res.json({ document: doc });
});

apiRouter.get('/documents/:id/download', requireAuth, async (req: AuthenticatedRequest, res) => {
  const doc = await db.findById('documents', req.params.id);
  if (!doc) return res.status(404).json({ error: 'Document not found' });

  const access = BusinessRuleEngine.canAccessDocument(req.user!, doc);
  if (!access.allowed) return res.status(403).json({ error: access.reason });

  const resolvedPath = path.resolve(env.UPLOAD_DIR_ABS, doc.storedName);
  if (!resolvedPath.startsWith(env.UPLOAD_DIR_ABS + path.sep) || !fs.existsSync(resolvedPath)) {
    return res.status(404).json({ error: 'Stored document file not found' });
  }

  res.download(resolvedPath, doc.originalName);
});

apiRouter.delete('/documents/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  const doc = await db.findById('documents', req.params.id);
  if (!doc) return res.status(404).json({ error: 'Document not found' });

  const confirmed = req.body?.confirmed === true || req.query.confirmed === 'true';
  const decision = BusinessRuleEngine.canDeleteDocument(req.user!, doc, confirmed);
  if (!decision.allowed) {
    return res.status(decision.requiresHumanConfirmation ? 409 : 403).json({
      error: decision.reason,
      code: decision.code,
      requiresHumanConfirmation: decision.requiresHumanConfirmation,
    });
  }

  const resolvedPath = path.resolve(env.UPLOAD_DIR_ABS, doc.storedName);
  if (resolvedPath.startsWith(env.UPLOAD_DIR_ABS + path.sep) && fs.existsSync(resolvedPath)) {
    fs.unlinkSync(resolvedPath);
  }

  await db.deleteById('documents', doc.id);
  await recordAuditLog({
    actor: req.user!,
    action: 'DOCUMENT_DELETED',
    resourceType: 'Document',
    resourceId: doc.id,
    status: 'SUCCESS',
    details: `Deleted document ${doc.originalName}`,
    ipAddress: req.ip,
  });

  res.json({ ok: true });
});

// ==================== ANALYSIS ====================
const AnalysisRequestSchema = z
  .object({
    documentId: z.string().min(1).optional(),
    text: z.string().max(2_000_000).optional(),
    rawText: z.string().max(2_000_000).optional(),
    title: z.string().trim().max(120).optional(),
    category: ContractCategoryEnum.optional(),
    routingPolicy: RoutingPolicyEnum.optional(),
    routingMode: z.enum(['AUTO', 'MANUAL', 'auto', 'manual']).optional(),
    selectionMode: z.enum(['auto', 'manual']).optional(),
    manualPrimary: z
      .object({
        provider: z.enum(['gemini', 'groq', 'openrouter', 'ollama']),
        model: z.string().min(1).optional(),
      })
      .optional(),
    manualVerifier: z
      .object({
        provider: z.enum(['gemini', 'groq', 'openrouter', 'ollama']),
        model: z.string().min(1),
      })
      .optional(),
    manualOverrideConfirmed: z.boolean().optional(),
    executionPattern: z.enum(['sequential', 'parallel', 'conditional', 'combined']).optional(),
    skipClarification: z.boolean().optional(),
    async: z.boolean().optional(),
    budgetAuthorized: z.boolean().optional(),
    allowFallback: z.boolean().optional(),
    idempotencyKey: z.string().max(128).optional(),
    stream: z.boolean().optional(),
    streamTokens: z.boolean().optional(),
  })
  .refine((data) => Boolean(data.documentId || data.text || data.rawText), {
    message: 'Provide either documentId or contract text',
  });

function resolveEffectiveSelectionMode(
  parsedData: { routingMode?: string; selectionMode?: SelectionMode },
  userDefault: SelectionMode,
  sysDefault: SelectionMode
): SelectionMode {
  if (parsedData.routingMode) {
    return parsedData.routingMode.toUpperCase() === 'MANUAL' ? 'manual' : 'auto';
  }
  return parsedData.selectionMode || userDefault || sysDefault;
}

function normalizeManualPrimary(manualPrimary?: {
  provider: ProviderId;
  model?: string;
}): { error?: { status: number; code: string; message: string }; value?: { provider: ProviderId; model: string } } {
  if (!manualPrimary) return {};
  if (manualPrimary.provider === 'openrouter') {
    return {
      error: {
        status: 400,
        code: 'INVALID_PRIMARY_MODEL',
        message:
          'OpenRouter is reserved exclusively for independent verification and cannot be selected as a primary analysis model.',
      },
    };
  }
  const defaultModel =
    manualPrimary.provider === 'groq'
      ? FIXED_ROUTING_MODELS.LOW.model
      : manualPrimary.provider === 'gemini'
        ? FIXED_ROUTING_MODELS.HIGH.model
        : env.OLLAMA_MODEL;
  return {
    value: {
      provider: manualPrimary.provider,
      model: manualPrimary.model || defaultModel,
    },
  };
}

async function resolveAnalysisDocument(
  req: AuthenticatedRequest,
  parsedData: z.infer<typeof AnalysisRequestSchema>
): Promise<{ document?: DocumentRecord; status?: number; error?: string }> {
  if (parsedData.documentId) {
    const doc = await db.findById('documents', parsedData.documentId);
    if (!doc) return { status: 404, error: 'Document not found' };
    const access = BusinessRuleEngine.canAccessDocument(req.user!, doc);
    if (!access.allowed) return { status: 403, error: access.reason };
    return { document: doc };
  }

  const rawText = parsedData.text ?? parsedData.rawText ?? '';
  return createDocumentFromRawText({
    req,
    text: rawText,
    title: parsedData.title,
    category: parsedData.category,
  });
}

const TERMINAL_STREAM_EVENT_TYPES = new Set<AnalysisStreamEventType>([
  'completed',
  'clarification_required',
  'budget_required',
  'error',
]);

function setupSseHeaders(res: Response): void {
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
}

function writeSseEvent(res: Response, eventName: string, data: unknown): void {
  if (res.writableEnded || res.destroyed) return;
  res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
}

function buildTerminalStreamEvent(
  analysis: ContractAnalysisRecord,
  workflow: AIWorkflowRecord | null
): AnalysisStreamEvent {
  const type: AnalysisStreamEventType =
    analysis.status === 'AWAITING_CLARIFICATION'
      ? 'clarification_required'
      : analysis.status === 'AWAITING_BUDGET_AUTHORIZATION'
        ? 'budget_required'
        : analysis.status === 'FAILED'
          ? 'error'
          : 'completed';

  return {
    eventId: crypto.randomUUID(),
    sequence: 1,
    type,
    analysisId: analysis.id,
    workflowId: analysis.workflowId,
    timestamp: new Date().toISOString(),
    clarificationRequest: analysis.clarificationRequest ?? workflow?.clarificationRequest ?? null,
    analysis,
    workflow: workflow ?? undefined,
    error: analysis.status === 'FAILED' ? analysis.errorMessage || 'Analysis failed' : undefined,
  };
}

async function handleAnalysisStreamRequest(
  req: AuthenticatedRequest,
  res: Response,
  parsedData: z.infer<typeof AnalysisRequestSchema>
) {
  const idem = BusinessRuleEngine.checkIdempotency(parsedData.idempotencyKey);
  if (idem.duplicate && idem.existingResourceId) {
    const existing = await db.findById('analyses', idem.existingResourceId);
    if (existing) {
      const wf = await db.findById('workflows', existing.workflowId);
      setupSseHeaders(res);
      const terminalEvent = buildTerminalStreamEvent(existing, wf ?? null);
      writeSseEvent(res, terminalEvent.type, terminalEvent);
      res.end();
      return;
    }
  }

  const manualCheck = normalizeManualPrimary(parsedData.manualPrimary);
  if (manualCheck.error) {
    return res.status(manualCheck.error.status).json({
      errorCode: manualCheck.error.code,
      error: manualCheck.error.message,
    });
  }

  const resolvedDoc = await resolveAnalysisDocument(req, parsedData);
  if (!resolvedDoc.document) {
    return res.status(resolvedDoc.status || 400).json({ error: resolvedDoc.error || 'Document resolution failed' });
  }
  const doc = resolvedDoc.document;

  setupSseHeaders(res);

  const controller = new AbortController();
  let closed = false;
  let sentTerminal = false;

  const heartbeat = setInterval(() => {
    if (!closed && !res.writableEnded && !res.destroyed) {
      res.write(': keepalive\n\n');
    }
  }, 15000);
  heartbeat.unref?.();

  res.on('close', () => {
    clearInterval(heartbeat);
    if (!res.writableEnded && !res.writableFinished) {
      closed = true;
      controller.abort();
    } else {
      closed = true;
    }
  });

  const sys = db.getSystemConfig();
  const effectiveMode = resolveEffectiveSelectionMode(
    parsedData,
    req.user!.defaultAiMode,
    sys.defaultAiMode
  );

  try {
    const result = await ContractOrchestrator.runAnalysis({
      user: req.user!,
      document: doc,
      routingPolicy: parsedData.routingPolicy || req.user!.defaultRoutingPolicy || sys.defaultRoutingPolicy,
      selectionMode: effectiveMode,
      executionPattern: parsedData.executionPattern as ExecutionType | undefined,
      manualPrimary: manualCheck.value,
      manualVerifier: parsedData.manualVerifier,
      budgetAuthorized: parsedData.budgetAuthorized,
      allowFallback: parsedData.allowFallback,
      skipClarification: parsedData.skipClarification,
      async: false,
      streamTokens: parsedData.streamTokens !== false,
      idempotencyKey: parsedData.idempotencyKey,
      ipAddress: req.ip,
      signal: controller.signal,
      onStreamEvent: (event) => {
        if (closed || res.writableEnded) return;
        if (TERMINAL_STREAM_EVENT_TYPES.has(event.type)) {
          sentTerminal = true;
        }
        writeSseEvent(res, event.type, event);
      },
    });

    if (!closed && !sentTerminal) {
      const terminalEvent = buildTerminalStreamEvent(result.analysis, result.workflow);
      writeSseEvent(res, terminalEvent.type, terminalEvent);
    }
  } catch (err) {
    if (!closed && !res.writableEnded) {
      const message = err instanceof Error ? err.message : 'Analysis stream failed';
      writeSseEvent(res, 'error', {
        eventId: crypto.randomUUID(),
        sequence: 0,
        type: 'error',
        analysisId: '',
        workflowId: '',
        timestamp: new Date().toISOString(),
        error: message,
      });
    }
  } finally {
    clearInterval(heartbeat);
    if (!res.writableEnded && !res.destroyed) {
      res.end();
    }
  }
}

apiRouter.post('/analysis/preview', requireAuth, async (req: AuthenticatedRequest, res) => {
  const previewSchema = z.object({
    documentId: z.string().min(1).optional(),
    text: z.string().max(2_000_000).optional(),
    category: ContractCategoryEnum.optional(),
    routingMode: z.enum(['AUTO', 'MANUAL', 'auto', 'manual']).optional(),
    selectionMode: z.enum(['auto', 'manual']).optional(),
    manualPrimary: z
      .object({
        provider: z.enum(['gemini', 'groq', 'openrouter', 'ollama']),
        model: z.string().min(1).optional(),
      })
      .optional(),
  });
  const parsed = previewSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid preview request' });
  }

  let extractedText = parsed.data.text?.trim() || '';
  let category: ContractCategory = parsed.data.category || 'Other';

  if (parsed.data.documentId) {
    const doc = await db.findById('documents', parsed.data.documentId);
    if (!doc) return res.status(404).json({ error: 'Document not found' });
    const access = BusinessRuleEngine.canAccessDocument(req.user!, doc);
    if (!access.allowed) return res.status(403).json({ error: access.reason });
    extractedText = doc.extractedText;
    category = parsed.data.category || doc.category;
  }

  if (!extractedText || extractedText.length < 20) {
    return res.status(400).json({ error: 'Provide at least 20 characters of contract text or a documentId.' });
  }

  const manualCheck = normalizeManualPrimary(parsed.data.manualPrimary);
  if (manualCheck.error) {
    return res.status(manualCheck.error.status).json({
      errorCode: manualCheck.error.code,
      error: manualCheck.error.message,
    });
  }

  const sys = db.getSystemConfig();
  const mode = resolveEffectiveSelectionMode(parsed.data, req.user!.defaultAiMode, sys.defaultAiMode);
  const configuredMap = aiGateway.getConfiguredMap();
  const [routingHealth, modelOverrides, preRouting] = await Promise.all([
    aiGateway.getRoutingHealthMap(),
    aiGateway.getResolvedDefaultModels(),
    PreRoutingEngine.analyzeContract(extractedText, category),
  ]);
  const models = await ModelRegistry.listModels(configuredMap, routingHealth, modelOverrides);
  const selection = ModelRouter.selectModelsForLevel({
    models,
    routingLevel: preRouting.routingLevel,
    complexityScore: preRouting.complexityBreakdown.complexityScore,
    selectionExplanation: preRouting.selectionExplanation,
    estimatedInputTokens: preRouting.tokens.estimatedInputTokens,
    expectedOutputTokens: preRouting.tokens.expectedOutputTokens,
    totalRequiredTokens: preRouting.tokens.totalRequiredTokens,
    mode,
    fallbackEnabled: Boolean(sys.fallbackEnabled),
    manualPrimary: manualCheck.value,
  });

  res.json({
    preRouting,
    routing: {
      routingMode: selection.routingMode,
      complexityScore: selection.complexityScore,
      complexityLevel: selection.complexityLevel,
      recommendedProvider: selection.recommendedProvider,
      recommendedModel: selection.recommendedModel,
      selectedPrimaryProvider: selection.selectedPrimaryProvider,
      selectedPrimaryModel: selection.selectedPrimaryModel,
      userSelectedProvider: selection.userSelectedProvider,
      userSelectedModel: selection.userSelectedModel,
      fallbackProvider: selection.fallbackProvider,
      fallbackModel: selection.fallbackModel,
      verifierProvider: selection.verifier?.provider ?? 'openrouter',
      verifierModel:
        selection.verifier?.modelId ??
        modelOverrides.openrouter ??
        INDEPENDENT_VERIFICATION_MODEL.model,
      verifierConfigured: configuredMap.openrouter,
      manualOverrideWarning: selection.manualOverrideWarning,
      selectionReason: selection.selectionReason,
      configurationError: selection.configurationError ?? null,
      errorCode: selection.errorCode ?? null,
    },
  });
});

apiRouter.post('/analysis/stream', requireAuth, analysisLimiter, async (req: AuthenticatedRequest, res) => {
  const parsed = AnalysisRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid analysis request', details: parsed.error.flatten() });
  }
  const manualCheck = normalizeManualPrimary(parsed.data.manualPrimary);
  if (manualCheck.error) {
    return res.status(manualCheck.error.status).json({
      errorCode: manualCheck.error.code,
      error: manualCheck.error.message,
    });
  }
  await handleAnalysisStreamRequest(req, res, parsed.data);
});

apiRouter.post('/analysis', requireAuth, analysisLimiter, async (req: AuthenticatedRequest, res) => {
  const parsed = AnalysisRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid analysis request', details: parsed.error.flatten() });
  }

  const manualCheck = normalizeManualPrimary(parsed.data.manualPrimary);
  if (manualCheck.error) {
    return res.status(manualCheck.error.status).json({
      errorCode: manualCheck.error.code,
      error: manualCheck.error.message,
    });
  }

  if (parsed.data.stream === true) {
    await handleAnalysisStreamRequest(req, res, parsed.data);
    return;
  }

  const idem = BusinessRuleEngine.checkIdempotency(parsed.data.idempotencyKey);
  if (idem.duplicate && idem.existingResourceId) {
    const existing = await db.findById('analyses', idem.existingResourceId);
    if (existing) {
      const wf = await db.findById('workflows', existing.workflowId);
      return res.status(200).json({ analysis: existing, workflow: wf, deduplicated: true });
    }
  }

  const resolvedDoc = await resolveAnalysisDocument(req, parsed.data);
  if (!resolvedDoc.document) {
    return res.status(resolvedDoc.status || 400).json({ error: resolvedDoc.error || 'Document resolution failed' });
  }
  const doc = resolvedDoc.document;

  const sys = db.getSystemConfig();
  const effectiveMode = resolveEffectiveSelectionMode(
    parsed.data,
    req.user!.defaultAiMode,
    sys.defaultAiMode
  );
  const result = await ContractOrchestrator.runAnalysis({
    user: req.user!,
    document: doc,
    routingPolicy: parsed.data.routingPolicy || req.user!.defaultRoutingPolicy || sys.defaultRoutingPolicy,
    selectionMode: effectiveMode,
    executionPattern: parsed.data.executionPattern as ExecutionType | undefined,
    manualPrimary: manualCheck.value,
    manualVerifier: parsed.data.manualVerifier,
    budgetAuthorized: parsed.data.budgetAuthorized,
    allowFallback: parsed.data.allowFallback,
    skipClarification: parsed.data.skipClarification,
    async: parsed.data.async,
    streamTokens: parsed.data.streamTokens,
    idempotencyKey: parsed.data.idempotencyKey,
    ipAddress: req.ip,
  });

  if (result.analysis.status === 'FAILED' && result.analysis.errorCode === 'AI_ANALYSIS_UNAVAILABLE') {
    return res.status(503).json({
      errorCode: 'AI_ANALYSIS_UNAVAILABLE',
      error: result.analysis.errorMessage,
      ...result,
    });
  }

  const statusCode =
    result.analysis.status === 'AWAITING_BUDGET_AUTHORIZATION'
      ? 402
      : result.analysis.status === 'AWAITING_CLARIFICATION'
        ? 200
        : 201;
  res.status(statusCode).json(result);
});

apiRouter.get('/analysis', requireAuth, async (req: AuthenticatedRequest, res) => {
  const analyses = await db.findAll('analyses', (a) =>
    req.user!.role === 'LEGAL_REVIEWER' ? true : a.ownerId === req.user!.id
  );
  const docs = await db.findAll('documents');
  const docMap = new Map(docs.map((d) => [d.id, d.originalName]));

  res.json({
    analyses: analyses.map((a) => ({
      ...a,
      documentName: docMap.get(a.documentId) || 'Contract Document',
    })),
  });
});

apiRouter.get('/analysis/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  const analysis = await db.findById('analyses', req.params.id);
  if (!analysis) return res.status(404).json({ error: 'Analysis not found' });

  if (req.user!.role !== 'LEGAL_REVIEWER' && analysis.ownerId !== req.user!.id) {
    return res.status(403).json({ error: 'Access denied' });
  }

  const doc = await db.findById('documents', analysis.documentId);
  const workflow = await db.findById('workflows', analysis.workflowId);
  const verification = await db.findOne('verifications', (v) => v.analysisId === analysis.id);

  res.json({ analysis, document: doc, workflow, verification });
});

apiRouter.post('/analysis/:id/retry', requireAuth, analysisLimiter, async (req: AuthenticatedRequest, res) => {
  const previous = await db.findById('analyses', req.params.id);
  if (!previous) return res.status(404).json({ error: 'Analysis not found' });

  const doc = await db.findById('documents', previous.documentId);
  if (!doc) return res.status(404).json({ error: 'Associated document not found' });

  const access = BusinessRuleEngine.canAccessDocument(req.user!, doc);
  if (!access.allowed) return res.status(403).json({ error: access.reason });

  const configured = aiGateway.getConfiguredMap();
  const manualPrimary =
    previous.selectionMode === 'manual' &&
    previous.primaryProvider &&
    previous.primaryModel &&
    configured[previous.primaryProvider]
      ? { provider: previous.primaryProvider, model: previous.primaryModel }
      : undefined;

  const result = await ContractOrchestrator.runAnalysis({
    user: req.user!,
    document: doc,
    routingPolicy: previous.routingPolicy,
    selectionMode: manualPrimary ? 'manual' : 'auto',
    manualPrimary,
    budgetAuthorized: req.body?.budgetAuthorized === true,
    allowFallback:
      typeof req.body?.allowFallback === 'boolean' ? req.body.allowFallback : undefined,
    ipAddress: req.ip,
  });

  if (result.analysis.status === 'FAILED' && result.analysis.errorCode === 'AI_ANALYSIS_UNAVAILABLE') {
    return res.status(503).json({
      errorCode: 'AI_ANALYSIS_UNAVAILABLE',
      error: result.analysis.errorMessage,
      ...result,
    });
  }

  const statusCode = result.analysis.status === 'AWAITING_BUDGET_AUTHORIZATION' ? 402 : 201;
  res.status(statusCode).json(result);
});

apiRouter.get('/analysis/:id/workflow', requireAuth, async (req: AuthenticatedRequest, res) => {
  const analysis = await db.findById('analyses', req.params.id);
  if (!analysis) return res.status(404).json({ error: 'Analysis not found' });

  if (req.user!.role !== 'LEGAL_REVIEWER' && analysis.ownerId !== req.user!.id) {
    return res.status(403).json({ error: 'Access denied' });
  }

  const workflow = await db.findById('workflows', analysis.workflowId);
  res.json({
    workflow,
    analysisStatus: analysis.status,
    clarificationRequest: analysis.clarificationRequest ?? workflow?.clarificationRequest ?? null,
  });
});

apiRouter.get('/analysis/:id/stream', requireAuth, async (req: AuthenticatedRequest, res) => {
  const analysis = await db.findById('analyses', req.params.id);
  if (!analysis) return res.status(404).json({ error: 'Analysis not found' });

  if (req.user!.role !== 'LEGAL_REVIEWER' && analysis.ownerId !== req.user!.id) {
    return res.status(403).json({ error: 'Access denied' });
  }

  setupSseHeaders(res);

  let closed = false;
  let sawTerminal = false;
  let unsubscribe = () => {};
  let fallbackPoll: ReturnType<typeof setInterval> | null = null;

  const cleanup = () => {
    closed = true;
    clearInterval(heartbeat);
    if (fallbackPoll) {
      clearInterval(fallbackPoll);
      fallbackPoll = null;
    }
    unsubscribe();
  };

  const heartbeat = setInterval(() => {
    if (!closed && !res.writableEnded && !res.destroyed) {
      res.write(': keepalive\n\n');
    }
  }, 15000);
  heartbeat.unref?.();

  res.on('close', () => {
    cleanup();
  });

  const emitAndMaybeClose = (event: AnalysisStreamEvent) => {
    if (closed || res.writableEnded) return;
    writeSseEvent(res, event.type, event);
    if (TERMINAL_STREAM_EVENT_TYPES.has(event.type)) {
      sawTerminal = true;
      cleanup();
      if (!res.writableEnded && !res.destroyed) {
        res.end();
      }
    }
  };

  const sub = AnalysisStreamBus.subscribe(analysis.id, emitAndMaybeClose, { replay: true });
  unsubscribe = sub.unsubscribe;

  if (sawTerminal) {
    return;
  }

  if (analysis.status !== 'RUNNING') {
    const workflow = await db.findById('workflows', analysis.workflowId);
    if (!sub.hasChannel) {
      writeSseEvent(res, 'workflow_started', {
        eventId: crypto.randomUUID(),
        sequence: 0,
        type: 'workflow_started',
        analysisId: analysis.id,
        workflowId: analysis.workflowId,
        timestamp: new Date().toISOString(),
        analysis,
        workflow: workflow ?? undefined,
      });
    }
    const terminalEvent = buildTerminalStreamEvent(analysis, workflow ?? null);
    emitAndMaybeClose(terminalEvent);
    return;
  }

  if (sub.isClosed) {
    const [latestAnalysis, latestWorkflow] = await Promise.all([
      db.findById('analyses', analysis.id),
      db.findById('workflows', analysis.workflowId),
    ]);
    if (latestAnalysis) {
      emitAndMaybeClose(buildTerminalStreamEvent(latestAnalysis, latestWorkflow ?? null));
    } else {
      cleanup();
      res.end();
    }
    return;
  }

  if (!sub.hasChannel) {
    const workflow = await db.findById('workflows', analysis.workflowId);
    writeSseEvent(res, 'workflow_started', {
      eventId: crypto.randomUUID(),
      sequence: 0,
      type: 'workflow_started',
      analysisId: analysis.id,
      workflowId: analysis.workflowId,
      timestamp: new Date().toISOString(),
      analysis,
      workflow: workflow ?? undefined,
    });

    fallbackPoll = setInterval(() => {
      void (async () => {
        if (closed || res.writableEnded) return;
        const [latestAnalysis, latestWorkflow] = await Promise.all([
          db.findById('analyses', analysis.id),
          db.findById('workflows', analysis.workflowId),
        ]);
        if (!latestAnalysis) {
          cleanup();
          res.end();
          return;
        }
        if (latestAnalysis.status !== 'RUNNING') {
          emitAndMaybeClose(buildTerminalStreamEvent(latestAnalysis, latestWorkflow ?? null));
        }
      })();
    }, 1000);
    fallbackPoll.unref?.();
  }
});

apiRouter.post('/analysis/:id/clarify', requireAuth, analysisLimiter, async (req: AuthenticatedRequest, res) => {
  const analysis = await db.findById('analyses', req.params.id);
  if (!analysis) return res.status(404).json({ error: 'Analysis not found' });

  if (req.user!.role !== 'LEGAL_REVIEWER' && analysis.ownerId !== req.user!.id) {
    return res.status(403).json({ error: 'Access denied' });
  }

  if (analysis.status !== 'AWAITING_CLARIFICATION') {
    return res.status(409).json({
      error: `Analysis is not awaiting clarification (current status: ${analysis.status}).`,
    });
  }

  const parsed = ClarificationAnswerInputSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid clarification response payload', details: parsed.error.flatten() });
  }

  const result = await ContractOrchestrator.resumeAfterClarification({
    user: req.user!,
    analysisId: analysis.id,
    answers: parsed.data.answers,
    proceedAnyway: parsed.data.proceedAnyway,
    ipAddress: req.ip,
  });

  res.json(result);
});

apiRouter.post('/analysis/:id/clarify/stream', requireAuth, analysisLimiter, async (req: AuthenticatedRequest, res) => {
  const analysis = await db.findById('analyses', req.params.id);
  if (!analysis) return res.status(404).json({ error: 'Analysis not found' });

  if (req.user!.role !== 'LEGAL_REVIEWER' && analysis.ownerId !== req.user!.id) {
    return res.status(403).json({ error: 'Access denied' });
  }

  if (analysis.status !== 'AWAITING_CLARIFICATION') {
    return res.status(409).json({
      error: `Analysis is not awaiting clarification (current status: ${analysis.status}).`,
    });
  }

  const parsed = ClarificationAnswerInputSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid clarification response payload', details: parsed.error.flatten() });
  }

  setupSseHeaders(res);

  const controller = new AbortController();
  let closed = false;
  let sentTerminal = false;

  const heartbeat = setInterval(() => {
    if (!closed && !res.writableEnded && !res.destroyed) {
      res.write(': keepalive\n\n');
    }
  }, 15000);
  heartbeat.unref?.();

  res.on('close', () => {
    clearInterval(heartbeat);
    if (!res.writableEnded && !res.writableFinished) {
      closed = true;
      controller.abort();
    } else {
      closed = true;
    }
  });

  try {
    const result = await ContractOrchestrator.resumeAfterClarification({
      user: req.user!,
      analysisId: analysis.id,
      answers: parsed.data.answers,
      proceedAnyway: parsed.data.proceedAnyway,
      ipAddress: req.ip,
      streamTokens: req.body?.streamTokens !== false,
      signal: controller.signal,
      onStreamEvent: (event) => {
        if (closed || res.writableEnded) return;
        if (TERMINAL_STREAM_EVENT_TYPES.has(event.type)) {
          sentTerminal = true;
        }
        writeSseEvent(res, event.type, event);
      },
    });

    if (!closed && !sentTerminal) {
      const terminalEvent = buildTerminalStreamEvent(result.analysis, result.workflow);
      writeSseEvent(res, terminalEvent.type, terminalEvent);
    }
  } catch (err) {
    if (!closed && !res.writableEnded) {
      const message = err instanceof Error ? err.message : 'Clarification resume stream failed';
      writeSseEvent(res, 'error', {
        eventId: crypto.randomUUID(),
        sequence: 0,
        type: 'error',
        analysisId: analysis.id,
        workflowId: analysis.workflowId,
        timestamp: new Date().toISOString(),
        error: message,
      });
    }
  } finally {
    clearInterval(heartbeat);
    if (!res.writableEnded && !res.destroyed) {
      res.end();
    }
  }
});

// ==================== AI MODELS & ROUTING ====================
apiRouter.get('/models', requireAuth, async (req: AuthenticatedRequest, res) => {
  const [routingHealth, modelOverrides, executions, comparisons] = await Promise.all([
    aiGateway.getRoutingHealthMap(),
    aiGateway.getResolvedDefaultModels(),
    db.findAll('executions'),
    db.findAll('modelComparisons', (c) => c.userId === req.user!.id),
  ]);
  const models = await ModelRegistry.listModels(
    aiGateway.getConfiguredMap(),
    routingHealth,
    modelOverrides
  );
  res.json({
    models,
    recentExecutions: executions.slice(0, 25),
    recentComparisons: comparisons.slice(0, 10),
  });
});

apiRouter.get('/models/health', requireAuth, async (_req, res) => {
  const [health, modelOverrides] = await Promise.all([
    aiGateway.checkAllProvidersHealth(),
    aiGateway.getResolvedDefaultModels(),
  ]);
  const healthMap = Object.fromEntries(health.map((h) => [h.provider, h.status])) as Record<
    ProviderId,
    'READY' | 'NOT_CONFIGURED' | 'UNREACHABLE' | 'ERROR'
  >;
  const models = await ModelRegistry.listModels(
    aiGateway.getConfiguredMap(),
    healthMap,
    modelOverrides
  );
  res.json({ providers: health, models });
});

apiRouter.post('/models/compare', requireAuth, async (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    clauseText: z.string().trim().min(20).max(8000),
    targets: z
      .array(
        z.object({
          provider: z.enum(['gemini', 'groq', 'openrouter', 'ollama']),
          model: z.string().min(1),
        })
      )
      .min(1)
      .max(4),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Provide clauseText (20-8000 chars) and 1-4 target models.' });
  }

  const prompt = PromptRegistry.getPrompt('model_comparison');
  const wrapped = PromptRegistry.wrapUntrustedContract(
    parsed.data.clauseText,
    'Analyze this clause and return concise JSON: { "riskLevel": "HIGH|MEDIUM|LOW", "summary": "...", "keyIssue": "..." }.'
  );

  const results = await Promise.all(
    parsed.data.targets.map(async (t) => {
      const start = Date.now();
      try {
        const resp = await aiGateway.execute({
          userId: req.user!.id,
          provider: t.provider,
          model: t.model,
          systemInstruction: prompt.systemTemplate,
          userContent: wrapped,
          operation: 'model_comparison',
          role: 'COMPARE',
          jsonMode: true,
          allowFallback: false,
        });
        const def = ModelRegistry.findModelDef(resp.provider, resp.model);
        return {
          provider: resp.provider,
          model: resp.model,
          status: 'SUCCESS',
          latencyMs: resp.latencyMs,
          output: resp.text,
          error: null,
          inputTokens: resp.inputTokens,
          outputTokens: resp.outputTokens,
          estimatedCostUsd: def
            ? ModelRegistry.estimateCostUsd(def, resp.inputTokens, resp.outputTokens)
            : null,
        };
      } catch (err) {
        return {
          provider: t.provider,
          model: t.model,
          status: 'FAILED',
          latencyMs: Date.now() - start,
          output: null,
          error: err instanceof Error ? err.message : 'Execution failed',
          inputTokens: null,
          outputTokens: null,
          estimatedCostUsd: null,
        };
      }
    })
  );

  const comparison = await db.insert('modelComparisons', {
    userId: req.user!.id,
    promptExcerpt: parsed.data.clauseText.slice(0, 200),
    results,
  });

  res.status(201).json({ comparison });
});

apiRouter.get('/routing', requireAuth, async (req: AuthenticatedRequest, res) => {
  const sys = db.getSystemConfig();
  const resolvedModels = await aiGateway.getResolvedDefaultModels();
  const configuredMap = aiGateway.getConfiguredMap();
  const recentDecisions = (
    await db.findAll('routingDecisions', (d) =>
      req.user!.role === 'LEGAL_REVIEWER' ? true : d.userId === req.user!.id
    )
  ).slice(0, 20);

  res.json({
    systemPolicy: sys.defaultRoutingPolicy,
    systemMode: sys.defaultAiMode,
    defaultRoutingMode: sys.defaultAiMode === 'manual' ? 'MANUAL' : 'AUTO',
    fallbackEnabled: sys.fallbackEnabled,
    userPolicy: req.user!.defaultRoutingPolicy,
    userMode: req.user!.defaultAiMode,
    routingPolicyVersion: ROUTING_POLICY_VERSION,
    complexityThresholds: {
      lowMax: env.COMPLEXITY_LOW_MAX,
      highMin: env.COMPLEXITY_LOW_MAX + 1,
    },
    fixedRouting: (['LOW', 'HIGH'] as const).map((level) => {
      const spec = FIXED_ROUTING_MODELS[level];
      const fallback = getMutualFallbackTarget(spec.provider);
      return {
        level,
        provider: spec.provider,
        modelId: resolvedModels[spec.provider] || spec.model,
        configured: configuredMap[spec.provider],
        scoreRange:
          level === 'LOW'
            ? `0–${env.COMPLEXITY_LOW_MAX}`
            : `${env.COMPLEXITY_LOW_MAX + 1}–100`,
        fallbackProvider: fallback.provider,
        fallbackModel: resolvedModels[fallback.provider] || fallback.model,
      };
    }),
    verificationModel: {
      role: 'VERIFIER',
      provider: INDEPENDENT_VERIFICATION_MODEL.provider,
      modelId: resolvedModels.openrouter || INDEPENDENT_VERIFICATION_MODEL.model,
      configured: configuredMap.openrouter,
      label: INDEPENDENT_VERIFICATION_MODEL.label,
    },
    recentDecisions,
  });
});

apiRouter.put('/routing', requireAuth, async (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    routingPolicy: RoutingPolicyEnum,
    selectionMode: z.enum(['auto', 'manual']),
    fallbackEnabled: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid routing preferences' });
  }

  await db.updateById('users', req.user!.id, {
    defaultRoutingPolicy: parsed.data.routingPolicy as RoutingPolicy,
    defaultAiMode: parsed.data.selectionMode as SelectionMode,
  });

  if (typeof parsed.data.fallbackEnabled === 'boolean') {
    db.updateSystemConfig({
      defaultRoutingPolicy: parsed.data.routingPolicy as RoutingPolicy,
      defaultAiMode: parsed.data.selectionMode as SelectionMode,
      fallbackEnabled: parsed.data.fallbackEnabled,
      fallbackConfiguredByUser: true,
    });
  }

  res.json({ ok: true, routingPolicy: parsed.data.routingPolicy, selectionMode: parsed.data.selectionMode });
});

// ==================== VERIFICATION & REVIEW ====================
async function executeVerificationRerun(req: AuthenticatedRequest, analysisId: string) {
  const analysis = await db.findById('analyses', analysisId);
  if (!analysis) {
    return { status: 404 as const, body: { error: 'Analysis not found' } };
  }

  if (req.user!.role !== 'LEGAL_REVIEWER' && analysis.ownerId !== req.user!.id) {
    return { status: 403 as const, body: { error: 'Access denied' } };
  }

  if (analysis.status === 'FAILED') {
    return {
      status: 409 as const,
      body: {
        error: 'Cannot run independent verification on a FAILED primary analysis. Re-run primary analysis first.',
      },
    };
  }

  const doc = await db.findById('documents', analysis.documentId);
  if (!doc) {
    return { status: 404 as const, body: { error: 'Associated document not found' } };
  }

  const configuredMap = aiGateway.getConfiguredMap();
  const [routingHealth, modelOverrides, priorVerifications] = await Promise.all([
    aiGateway.getRoutingHealthMap(),
    aiGateway.getResolvedDefaultModels(),
    db.findAll('verifications', (v) => v.analysisId === analysis.id),
  ]);
  const models = await ModelRegistry.listModels(configuredMap, routingHealth, modelOverrides);

  const primaryProvider: ProviderId = analysis.primaryProvider || 'gemini';
  const primaryModel =
    analysis.primaryModel ||
    models.find((m) => m.provider === primaryProvider)?.modelId ||
    'gemini-4-hydrogen';

  const routing = ModelRouter.selectModels({
    models,
    policy: analysis.routingPolicy,
    mode: 'auto',
    estimatedInputTokens: doc.chunks.reduce((sum, c) => sum + c.tokenEstimate, 0),
  });

  const verifierCandidate =
    models.find(
      (m) =>
        m.provider === 'openrouter' &&
        m.configured &&
        m.availability !== 'UNREACHABLE' &&
        m.availability !== 'ERROR' &&
        m.provider !== primaryProvider
    ) || null;

  const adjudicatorCandidate =
    models.find(
      (m) =>
        m.configured &&
        m.availability !== 'UNREACHABLE' &&
        m.availability !== 'ERROR' &&
        m.provider !== primaryProvider &&
        (!verifierCandidate || m.provider !== verifierCandidate.provider)
    ) ||
    verifierCandidate ||
    null;

  const existingById = new Map(analysis.findings.map((f) => [f.findingId, f]));
  const baseFindings = analysis.findings
    .filter((f) => !(typeof f.findingId === 'string' && f.findingId.startsWith('V-')))
    .map((f) => ({
      ...f,
      primaryProvider: f.primaryProvider || primaryProvider,
      primaryModel: f.primaryModel || primaryModel,
    }));

  const { updatedFindings, verificationRecord, disagreements } =
    await VerificationEngine.verifyFindings({
      userId: req.user!.id,
      analysisId: analysis.id,
      documentId: doc.id,
      workflowId: analysis.workflowId,
      fullText: doc.extractedText,
      pages: doc.pages,
      findings: baseFindings,
      primaryProvider,
      primaryModel,
      verifierProvider: verifierCandidate?.provider ?? null,
      verifierModel: verifierCandidate?.modelId ?? null,
      adjudicatorProvider: adjudicatorCandidate?.provider ?? null,
      adjudicatorModel: adjudicatorCandidate?.modelId ?? null,
    });

  const mergedFindings = updatedFindings.map((f) => {
    const prev = existingById.get(f.findingId);
    if (
      prev &&
      (prev.reviewStatus === 'APPROVED' ||
        prev.reviewStatus === 'REJECTED' ||
        prev.reviewStatus === 'SEVERITY_MODIFIED' ||
        prev.reviewStatus === 'OVERRIDDEN')
    ) {
      return {
        ...f,
        severity: prev.severity,
        reviewStatus: prev.reviewStatus,
        reviewedBy: prev.reviewedBy,
        reviewNotes: prev.reviewNotes,
        includedInVerifiedScore:
          prev.reviewStatus !== 'REJECTED' && (f.evidenceVerified || prev.reviewStatus === 'OVERRIDDEN'),
      };
    }
    return f;
  });

  for (const oldVer of priorVerifications) {
    if (oldVer.id !== verificationRecord.id) {
      await db.deleteById('verifications', oldVer.id);
    }
  }

  const riskScoring = computeDeterministicRiskScore(mergedFindings);
  const updatedAnalysis = await db.updateById('analyses', analysis.id, {
    findings: mergedFindings,
    riskScoring,
    verifierProvider: verificationRecord.verifierProvider,
    verifierModel: verificationRecord.verifierModel,
    adjudicatorProvider: verificationRecord.adjudicatorProvider,
    adjudicatorModel: verificationRecord.adjudicatorModel,
    independentVerificationAvailable: verificationRecord.independentVerificationAvailable,
    verificationNotice: verificationRecord.notice,
  });

  await recordAuditLog({
    actor: req.user!,
    action: 'VERIFICATION_RERUN',
    resourceType: 'ContractAnalysis',
    resourceId: analysis.id,
    status: verificationRecord.independentVerificationAvailable ? 'SUCCESS' : 'FAILED',
    details: verificationRecord.notice,
    ipAddress: req.ip,
  });

  const executions = await db.findAll('executions', (e) => e.analysisId === analysis.id);
  const configuredCloudProviders = (['gemini', 'groq', 'openrouter'] as const).filter(
    (p) => configuredMap[p]
  ).length;

  return {
    status: 200 as const,
    body: {
      verification: verificationRecord,
      analysis: updatedAnalysis,
      executions,
      disagreements,
      configuredCloudProviders,
    },
  };
}

apiRouter.post('/verification/run', requireAuth, analysisLimiter, async (req: AuthenticatedRequest, res) => {
  const analysisId = typeof req.body?.analysisId === 'string' ? req.body.analysisId.trim() : '';
  if (!analysisId) {
    return res.status(400).json({ error: 'analysisId is required' });
  }
  const outcome = await executeVerificationRerun(req, analysisId);
  return res.status(outcome.status).json(outcome.body);
});

apiRouter.get('/verification/finding/:findingId', requireAuth, async (req: AuthenticatedRequest, res) => {
  const analysisId = typeof req.query.analysisId === 'string' ? req.query.analysisId : undefined;
  const disagreement = analysisId
    ? await db.findOne(
        'disagreements',
        (d) => d.findingId === req.params.findingId && d.analysisId === analysisId
      )
    : await db.findOne('disagreements', (d) => d.findingId === req.params.findingId);

  const analysis = analysisId
    ? await db.findById('analyses', analysisId)
    : disagreement
      ? await db.findById('analyses', disagreement.analysisId)
      : await db.findOne('analyses', (a) => a.findings.some((f) => f.findingId === req.params.findingId));

  if (!analysis) return res.status(404).json({ error: 'Finding or analysis not found' });
  if (req.user!.role !== 'LEGAL_REVIEWER' && analysis.ownerId !== req.user!.id) {
    return res.status(403).json({ error: 'Access denied' });
  }

  const finding = analysis.findings.find((f) => f.findingId === req.params.findingId) || null;
  const verification = await db.findOne('verifications', (v) => v.analysisId === analysis.id);
  res.json({ finding, disagreement, analysis, verification });
});

apiRouter.post('/verification/:findingId/recheck', requireAuth, analysisLimiter, async (req: AuthenticatedRequest, res) => {
  const analysisId = typeof req.body?.analysisId === 'string' ? req.body.analysisId : undefined;
  try {
    const result = await VerificationEngine.recheckFindingWithThirdModel({
      user: req.user!,
      findingId: req.params.findingId,
      analysisId,
      ipAddress: req.ip,
    });
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Third-model recheck failed';
    res.status(msg.includes('not found') ? 404 : 400).json({ error: msg });
  }
});

apiRouter.post('/verification/:findingId/resolve', requireAuth, async (req: AuthenticatedRequest, res) => {
  const parsed = DisagreementResolutionInputSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid disagreement resolution payload', details: parsed.error.flatten() });
  }

  try {
    const result = await VerificationEngine.resolveDisagreement({
      user: req.user!,
      findingId: req.params.findingId,
      analysisId: parsed.data.analysisId,
      action: parsed.data.action,
      finalSeverity: parsed.data.finalSeverity,
      finalExplanation: parsed.data.finalExplanation,
      finalRecommendation: parsed.data.finalRecommendation,
      notes: parsed.data.notes,
      humanConfirmed: parsed.data.humanConfirmed,
      ipAddress: req.ip,
    });
    res.json(result);
  } catch (err: any) {
    const status = typeof err?.statusCode === 'number' ? err.statusCode : 400;
    res.status(status).json({
      error: err?.message || 'Disagreement resolution failed',
      code: err?.code,
      requiresHumanConfirmation: err?.requiresHumanConfirmation,
    });
  }
});

apiRouter.get('/verification/:analysisId/disagreements', requireAuth, async (req: AuthenticatedRequest, res) => {
  const analysis = await db.findById('analyses', req.params.analysisId);
  if (!analysis) return res.status(404).json({ error: 'Analysis not found' });

  if (req.user!.role !== 'LEGAL_REVIEWER' && analysis.ownerId !== req.user!.id) {
    return res.status(403).json({ error: 'Access denied' });
  }

  const disagreements = await db.findAll('disagreements', (d) => d.analysisId === analysis.id);
  res.json({ disagreements });
});

apiRouter.post('/verification/:analysisId/rerun', requireAuth, analysisLimiter, async (req: AuthenticatedRequest, res) => {
  const outcome = await executeVerificationRerun(req, req.params.analysisId);
  return res.status(outcome.status).json(outcome.body);
});

apiRouter.get('/verification/:analysisId', requireAuth, async (req: AuthenticatedRequest, res) => {
  const analysis = await db.findById('analyses', req.params.analysisId);
  if (!analysis) return res.status(404).json({ error: 'Analysis not found' });

  if (req.user!.role !== 'LEGAL_REVIEWER' && analysis.ownerId !== req.user!.id) {
    return res.status(403).json({ error: 'Access denied' });
  }

  const [verification, executions, disagreements] = await Promise.all([
    db.findOne('verifications', (v) => v.analysisId === analysis.id),
    db.findAll('executions', (e) => e.analysisId === analysis.id),
    db.findAll('disagreements', (d) => d.analysisId === analysis.id),
  ]);
  const configured = aiGateway.getConfiguredMap();
  const configuredCloudProviders = (['gemini', 'groq', 'openrouter'] as const).filter(
    (p) => configured[p]
  ).length;

  res.json({ verification, analysis, executions, disagreements, configuredCloudProviders });
});

apiRouter.get('/review', requireAuth, async (req: AuthenticatedRequest, res) => {
  const analyses = await db.findAll('analyses', (a) =>
    req.user!.role === 'LEGAL_REVIEWER' ? true : a.ownerId === req.user!.id
  );
  const [docs, reviews, disagreements] = await Promise.all([
    db.findAll('documents'),
    db.findAll('reviews'),
    db.findAll('disagreements'),
  ]);
  const docMap = new Map(docs.map((d) => [d.id, d.originalName]));
  const disagreementMap = new Map(
    disagreements.map((d) => [`${d.analysisId}::${d.findingId}`, d])
  );

  const queue: Array<Record<string, unknown>> = [];
  for (const a of analyses) {
    for (const f of a.findings) {
      if (
        f.reviewStatus !== 'NONE' ||
        f.verificationStatus === 'DISAGREEMENT' ||
        f.verificationStatus === 'EVIDENCE_MISMATCH' ||
        f.verificationStatus === 'UNSUPPORTED' ||
        f.severity === 'CRITICAL'
      ) {
        const priority =
          f.reviewPriority ||
          (f.severity === 'CRITICAL' || f.verificationStatus === 'DISAGREEMENT'
            ? 'CRITICAL'
            : f.severity === 'HIGH' || f.verificationStatus === 'EVIDENCE_MISMATCH' || !f.evidenceVerified
              ? 'HIGH'
              : 'MEDIUM');
        queue.push({
          analysisId: a.id,
          documentId: a.documentId,
          documentName: docMap.get(a.documentId) || 'Document',
          documentOwnerId: a.ownerId,
          priority,
          assignedReviewer: f.assignedReviewer || 'Legal Review Queue',
          disagreement: disagreementMap.get(`${a.id}::${f.findingId}`) || null,
          finding: f,
        });
      }
    }
  }

  res.json({ queue, history: reviews });
});

apiRouter.post('/review/:findingId/decision', requireAuth, async (req: AuthenticatedRequest, res) => {
  const parsed = ReviewDecisionInputSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid review decision payload', details: parsed.error.flatten() });
  }

  const analysis = await db.findById('analyses', parsed.data.analysisId);
  if (!analysis) return res.status(404).json({ error: 'Analysis not found' });

  const findingIndex = analysis.findings.findIndex((f) => f.findingId === req.params.findingId);
  if (findingIndex === -1) return res.status(404).json({ error: 'Finding not found in analysis' });

  const finding = analysis.findings[findingIndex];
  const ruleDecision = BusinessRuleEngine.canReviewFinding({
    reviewer: req.user!,
    analysis,
    finding,
    decision: parsed.data.decision,
    humanConfirmed: parsed.data.humanConfirmed,
  });

  if (!ruleDecision.allowed) {
    await recordAuditLog({
      actor: req.user!,
      action: 'REVIEW_DECISION_DENIED',
      resourceType: 'RiskFinding',
      resourceId: finding.findingId,
      status: 'DENIED',
      details: `${ruleDecision.code}: ${ruleDecision.reason}`,
      ipAddress: req.ip,
    });
    return res.status(ruleDecision.requiresHumanConfirmation ? 409 : 403).json({
      error: ruleDecision.reason,
      code: ruleDecision.code,
      requiresHumanConfirmation: ruleDecision.requiresHumanConfirmation,
    });
  }

  const reviewRecord = await db.insert('reviews', {
    analysisId: analysis.id,
    findingId: finding.findingId,
    documentId: analysis.documentId,
    documentOwnerId: analysis.ownerId,
    reviewerId: req.user!.id,
    reviewerName: req.user!.name,
    decision: parsed.data.decision,
    previousSeverity: finding.severity,
    newSeverity: parsed.data.newSeverity,
    comment: parsed.data.comment,
    justification: parsed.data.justification,
    humanConfirmed: parsed.data.humanConfirmed,
  });

  const updatedFindings = [...analysis.findings];
  const mappedReviewStatus =
    parsed.data.decision === 'APPROVED'
      ? 'APPROVED'
      : parsed.data.decision === 'REJECTED'
        ? 'REJECTED'
        : parsed.data.decision === 'SEVERITY_MODIFIED'
          ? 'SEVERITY_MODIFIED'
          : parsed.data.decision === 'OVERRIDDEN'
            ? 'OVERRIDDEN'
            : 'PENDING_REVIEW';

  updatedFindings[findingIndex] = {
    ...finding,
    severity: parsed.data.newSeverity,
    reviewStatus: mappedReviewStatus,
    reviewedBy: req.user!.name,
    reviewNotes: `${parsed.data.comment} — ${parsed.data.justification}`,
    includedInVerifiedScore: mappedReviewStatus !== 'REJECTED' && (finding.evidenceVerified || mappedReviewStatus === 'OVERRIDDEN'),
  };

  const updatedScore = computeDeterministicRiskScore(updatedFindings);
  const updatedAnalysis = await db.updateById('analyses', analysis.id, {
    findings: updatedFindings,
    riskScoring: updatedScore,
  });

  await recordAuditLog({
    actor: req.user!,
    action: 'REVIEW_DECISION_RECORDED',
    resourceType: 'RiskFinding',
    resourceId: finding.findingId,
    status: 'SUCCESS',
    details: `${parsed.data.decision} (${finding.severity} -> ${parsed.data.newSeverity}) on analysis ${analysis.id}`,
    ipAddress: req.ip,
  });

  res.status(201).json({ review: reviewRecord, analysis: updatedAnalysis });
});

// ==================== REPORTS ====================
apiRouter.get('/reports', requireAuth, async (req: AuthenticatedRequest, res) => {
  const reports = await db.findAll('reports', (r) =>
    req.user!.role === 'LEGAL_REVIEWER' ? true : r.ownerId === req.user!.id
  );
  res.json({ reports });
});

apiRouter.post('/reports', requireAuth, async (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    analysisId: z.string().min(1),
    reportType: z.enum([
      'EXECUTIVE_SUMMARY',
      'CONTRACT_ANALYSIS',
      'RISK_REGISTER',
      'CLAUSE_ANALYSIS',
      'OBLIGATION_REPORT',
      'MULTI_MODEL_VERIFICATION',
      'AI_EXECUTION_REPORT',
    ]),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid report request' });
  }

  const analysis = await db.findById('analyses', parsed.data.analysisId);
  if (!analysis) return res.status(404).json({ error: 'Analysis not found' });

  if (req.user!.role !== 'LEGAL_REVIEWER' && analysis.ownerId !== req.user!.id) {
    return res.status(403).json({ error: 'Access denied' });
  }

  const doc = await db.findById('documents', analysis.documentId);
  if (!doc) return res.status(404).json({ error: 'Document not found' });

  const verification = await db.findOne('verifications', (v) => v.analysisId === analysis.id);
  const reviews = await db.findAll('reviews', (r) => r.analysisId === analysis.id);
  const executions = await db.findAll('executions', (e) => e.analysisId === analysis.id);

  const built = await ReportGenerator.buildReportPayload({
    analysis,
    document: doc,
    verification,
    reviews,
    executions,
    reportType: parsed.data.reportType as ReportType,
  });

  const report = await db.insert('reports', {
    analysisId: analysis.id,
    documentId: doc.id,
    ownerId: req.user!.id,
    reportType: parsed.data.reportType,
    title: built.title,
    payload: built.payload,
  });

  await recordAuditLog({
    actor: req.user!,
    action: 'REPORT_GENERATED',
    resourceType: 'Report',
    resourceId: report.id,
    status: 'SUCCESS',
    details: `Generated ${report.reportType} for ${doc.originalName}`,
    ipAddress: req.ip,
  });

  res.status(201).json({ report });
});

apiRouter.get('/reports/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  const report = await db.findById('reports', req.params.id);
  if (!report) return res.status(404).json({ error: 'Report not found' });

  if (req.user!.role !== 'LEGAL_REVIEWER' && report.ownerId !== req.user!.id) {
    return res.status(403).json({ error: 'Access denied' });
  }
  res.json({ report });
});

apiRouter.get('/reports/:id/download', requireAuth, async (req: AuthenticatedRequest, res) => {
  const report = await db.findById('reports', req.params.id);
  if (!report) return res.status(404).json({ error: 'Report not found' });

  if (req.user!.role !== 'LEGAL_REVIEWER' && report.ownerId !== req.user!.id) {
    return res.status(403).json({ error: 'Access denied' });
  }

  const format = String(req.query.format || 'json').toLowerCase();
  const safeBase = report.title.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 60);

  if (format === 'json') {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="${safeBase}.json"`);
    return res.send(JSON.stringify(report.payload, null, 2));
  }

  if (format === 'csv') {
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="${safeBase}.csv"`);
    return res.send(ReportGenerator.toCsv(report));
  }

  if (format === 'pdf') {
    const pdfBuf = await ReportGenerator.toPdfBuffer(report);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${safeBase}.pdf"`);
    return res.send(pdfBuf);
  }

  if (format === 'docx') {
    const docxBuf = await ReportGenerator.toDocxBuffer(report);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${safeBase}.docx"`);
    return res.send(docxBuf);
  }

  return res.status(400).json({ error: 'Supported export formats: pdf, docx, csv, json' });
});

// ==================== DASHBOARD & USAGE ====================
function resolveRangeCutoff(rawRange: unknown): { range: '30d' | '90d' | 'all'; cutoffIso: string | null } {
  const r = String(rawRange || 'all').toLowerCase();
  if (r === '30d') {
    return { range: '30d', cutoffIso: new Date(Date.now() - 30 * 86400 * 1000).toISOString() };
  }
  if (r === '90d') {
    return { range: '90d', cutoffIso: new Date(Date.now() - 90 * 86400 * 1000).toISOString() };
  }
  return { range: 'all', cutoffIso: null };
}

apiRouter.get('/dashboard', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const isPrivileged = req.user!.role === 'LEGAL_REVIEWER';
    const { range, cutoffIso } = resolveRangeCutoff(req.query.range);
    const inRange = (createdAt: string) => (!cutoffIso ? true : createdAt >= cutoffIso);

    const [allDocs, allAnalyses, allUsage, allExecutions] = await Promise.all([
      db.findAll('documents', (d) => (isPrivileged ? true : d.ownerId === req.user!.id)),
      db.findAll('analyses', (a) => (isPrivileged ? true : a.ownerId === req.user!.id)),
      db.findAll('usage', (u) => (isPrivileged ? true : u.userId === req.user!.id)),
      db.findAll('executions'),
    ]);

    const docs = allDocs.filter((d) => inRange(d.createdAt));
    const analyses = allAnalyses.filter((a) => inRange(a.createdAt));
    const usage = allUsage.filter((u) => inRange(u.createdAt));
    // Exclude Evaluation Lab test probe executions from dashboard activity stream
    const executions = allExecutions.filter(
      (e) =>
        inRange(e.createdAt) &&
        !e.isEvaluation &&
        e.role !== 'EVAL' &&
        !(typeof e.operation === 'string' && e.operation.startsWith('eval_'))
    );
    const docMap = new Map(allDocs.map((d) => [d.id, d.originalName]));

    const completedAnalyses = analyses.filter((a) => a.status === 'COMPLETED' || a.status === 'PARTIAL');
    const highRisk = completedAnalyses.filter(
      (a) => a.riskScoring.riskBand === 'HIGH' || a.riskScoring.riskBand === 'CRITICAL'
    ).length;
    const mediumRisk = completedAnalyses.filter((a) => a.riskScoring.riskBand === 'MEDIUM').length;
    const lowRisk = completedAnalyses.filter((a) => a.riskScoring.riskBand === 'LOW').length;

    let pendingReviews = 0;
    let verifiedFindings = 0;
    let totalFindingsCount = 0;
    const categoryBreakdown: Record<RiskCategory, number> = {
      'Legal Risk': 0,
      'Financial Risk': 0,
      'Operational Risk': 0,
      'Compliance Risk': 0,
      'Privacy Risk': 0,
      'Contractual Risk': 0,
    };
    const severityCounts: Record<RiskSeverity, number> = {
      CRITICAL: 0,
      HIGH: 0,
      MEDIUM: 0,
      LOW: 0,
      INFORMATIONAL: 0,
    };

    for (const a of completedAnalyses) {
      for (const f of a.findings) {
        totalFindingsCount += 1;
        if (f.reviewStatus === 'PENDING_REVIEW') pendingReviews += 1;
        if (
          f.verificationStatus === 'FULL_AGREEMENT' ||
          f.verificationStatus === 'PARTIAL_AGREEMENT' ||
          f.reviewStatus === 'APPROVED'
        ) {
          verifiedFindings += 1;
        }
        categoryBreakdown[f.category] = (categoryBreakdown[f.category] ?? 0) + 1;
        severityCounts[f.severity] = (severityCounts[f.severity] ?? 0) + 1;
      }
    }

    const monthBuckets = new Map<string, { month: string; analyses: number; highRisk: number }>();
    for (const a of analyses) {
      const month = a.createdAt.slice(0, 7);
      const cur = monthBuckets.get(month) || { month, analyses: 0, highRisk: 0 };
      cur.analyses += 1;
      if (a.riskScoring.riskBand === 'HIGH' || a.riskScoring.riskBand === 'CRITICAL') {
        cur.highRisk += 1;
      }
      monthBuckets.set(month, cur);
    }

    const totalTokens = usage.reduce((sum, u) => sum + (u.totalTokens ?? 0), 0);
    const totalCostUsd = Number(
      usage.reduce((sum, u) => sum + (u.reportedCostUsd ?? u.estimatedCostUsd ?? 0), 0).toFixed(6)
    );

    const providerConfig = getProviderConfigStatus();

    res.json({
      range,
      metrics: {
        totalUploadedContracts: docs.length,
        totalContractsAnalyzed: completedAnalyses.length,
        highRiskContracts: highRisk,
        mediumRiskContracts: mediumRisk,
        lowRiskContracts: lowRisk,
        pendingReviews,
        verifiedFindings,
        totalFindingsCount,
        totalTokens,
        totalCostUsd,
      },
      riskDistribution: [
        { band: 'Critical / High', count: highRisk },
        { band: 'Medium', count: mediumRisk },
        { band: 'Low', count: lowRisk },
      ],
      categoryDistribution: Object.entries(categoryBreakdown).map(([category, count]) => ({
        category,
        count,
      })),
      severityDistribution: Object.entries(severityCounts).map(([severity, count]) => ({
        severity,
        count,
      })),
      monthlyTrends: Array.from(monthBuckets.values()).sort((a, b) => a.month.localeCompare(b.month)),
      recentContracts: docs.slice(0, 8).map((d) => {
        const latestAnalysis = analyses.find((a) => a.documentId === d.id);
        return {
          documentId: d.id,
          fileName: d.originalName,
          category: d.category,
          status: d.status,
          pageCount: d.pageCount,
          createdAt: d.createdAt,
          analysisId: latestAnalysis?.id ?? null,
          riskScore: latestAnalysis?.riskScoring.verifiedRiskScore ?? null,
          riskBand: latestAnalysis?.riskScoring.riskBand ?? null,
        };
      }),
      recentActivity: executions.slice(0, 10).map((e) => ({
        id: e.id,
        provider: e.provider,
        model: e.model,
        operation: e.operation || 'execution',
        status: e.status,
        latencyMs: e.latencyMs,
        createdAt: e.createdAt,
      })),
      providerHealth: Object.entries(providerConfig).map(([provider, configured]) => ({
        provider,
        configured,
        status: configured ? 'CONFIGURED' : 'NOT_CONFIGURED',
      })),
      analysisSummaries: analyses.slice(0, 8).map((a: ContractAnalysisRecord) => ({
        id: a.id,
        documentName: docMap.get(a.documentId) || 'Contract',
        status: a.status,
        verifiedRiskScore: a.riskScoring.verifiedRiskScore,
        riskBand: a.riskScoring.riskBand,
        createdAt: a.createdAt,
      })),
    });
  } catch (err) {
    next(err);
  }
});

apiRouter.get('/usage', requireAuth, async (req: AuthenticatedRequest, res) => {
  const { range, cutoffIso } = resolveRangeCutoff(req.query.range);
  const allRecords = await db.findAll('usage', (u) => u.userId === req.user!.id);
  const records = cutoffIso ? allRecords.filter((u) => u.createdAt >= cutoffIso) : allRecords;

  const totals = records.reduce(
    (acc, r) => {
      if (r.inputTokens !== null) acc.inputTokens += r.inputTokens;
      if (r.outputTokens !== null) acc.outputTokens += r.outputTokens;
      if (r.totalTokens !== null) acc.totalTokens += r.totalTokens;
      else acc.unknownTokenCalls += 1;
      acc.estimatedTokens += r.estimatedTokens;
      acc.estimatedCostUsd += r.estimatedCostUsd ?? 0;
      acc.reportedCostUsd += r.reportedCostUsd ?? 0;
      return acc;
    },
    {
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      estimatedTokens: 0,
      unknownTokenCalls: 0,
      estimatedCostUsd: 0,
      reportedCostUsd: 0,
    }
  );

  const byProvider: Record<string, { provider: string; calls: number; totalTokens: number; costUsd: number }> = {};
  const byModel: Record<string, { model: string; provider: string; calls: number; totalTokens: number; costUsd: number }> = {};

  for (const r of records) {
    const p = byProvider[r.provider] || { provider: r.provider, calls: 0, totalTokens: 0, costUsd: 0 };
    p.calls += 1;
    p.totalTokens += r.totalTokens ?? 0;
    p.costUsd += r.reportedCostUsd ?? r.estimatedCostUsd ?? 0;
    byProvider[r.provider] = p;

    const mKey = `${r.provider}:${r.model}`;
    const m = byModel[mKey] || { model: r.model, provider: r.provider, calls: 0, totalTokens: 0, costUsd: 0 };
    m.calls += 1;
    m.totalTokens += r.totalTokens ?? 0;
    m.costUsd += r.reportedCostUsd ?? r.estimatedCostUsd ?? 0;
    byModel[mKey] = m;
  }

  const analysisCount = new Set(records.map((r) => r.analysisId).filter(Boolean)).size;

  res.json({
    range,
    totals: {
      ...totals,
      estimatedCostUsd: Number(totals.estimatedCostUsd.toFixed(6)),
      reportedCostUsd: Number(totals.reportedCostUsd.toFixed(6)),
      costPerAnalysisUsd:
        analysisCount > 0 ? Number((totals.reportedCostUsd / analysisCount).toFixed(6)) : 0,
    },
    byProvider: Object.values(byProvider),
    byModel: Object.values(byModel),
    records: records.slice(0, 100),
  });
});

apiRouter.get('/usage/budget', requireAuth, async (req: AuthenticatedRequest, res) => {
  const budget = await BusinessRuleEngine.checkMonthlyBudget({
    user: req.user!,
    estimatedCostUsd: 0,
  });
  res.json(budget);
});

// ==================== EVALUATION LAB ====================
apiRouter.get('/evaluation', requireAuth, async (_req, res) => {
  const runs = await db.findAll('evaluationRuns');
  res.json({ runs });
});

apiRouter.post('/evaluation/run', requireAuth, async (req: AuthenticatedRequest, res) => {
  const scenarioNumbers = Array.isArray(req.body?.scenarioNumbers)
    ? req.body.scenarioNumbers.filter((n: unknown) => typeof n === 'number')
    : undefined;

  const run = await EvaluationRunner.runAll(req.user!, scenarioNumbers);
  await recordAuditLog({
    actor: req.user!,
    action: 'EVALUATION_RUN_EXECUTED',
    resourceType: 'EvaluationRun',
    resourceId: run.id,
    status: 'SUCCESS',
    details: `Executed ${run.summary.total} scenarios: PASS=${run.summary.passed}, FAIL=${run.summary.failed}, NOT_RUN=${run.summary.notRun}`,
    ipAddress: req.ip,
  });
  res.status(201).json({ run });
});

apiRouter.get('/evaluation/:id', requireAuth, async (req, res) => {
  const run = await db.findById('evaluationRuns', req.params.id);
  if (!run) return res.status(404).json({ error: 'Evaluation run not found' });
  res.json({ run });
});

// ==================== AUDIT & SETTINGS ====================
apiRouter.get('/audit', requireAuth, async (req: AuthenticatedRequest, res) => {
  const actionFilter = typeof req.query.action === 'string' ? req.query.action.trim() : '';
  const isReviewer = req.user!.role === 'LEGAL_REVIEWER';
  const logs = await db.findAll('auditLogs', (l) => {
    const visible = isReviewer || l.actorId === req.user!.id || l.actorRole === 'SYSTEM';
    if (!visible) return false;
    return actionFilter ? l.action.toLowerCase().includes(actionFilter.toLowerCase()) : true;
  });
  res.json({ logs: logs.slice(0, 200) });
});

apiRouter.get('/settings', requireAuth, async (req: AuthenticatedRequest, res) => {
  const sys = db.getSystemConfig();
  res.json({
    user: req.user,
    systemConfig: sys,
    providerConfig: getProviderConfigStatus(),
    databaseStatus: db.getDatabaseStatus(),
    promptRegistryCount: PromptRegistry.listAll().length,
  });
});

apiRouter.put('/settings', requireAuth, async (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    name: z.string().trim().min(2).max(80).optional(),
    themePreference: z.enum(['light', 'dark', 'system']).optional(),
    notificationsEnabled: z.boolean().optional(),
    defaultRoutingPolicy: RoutingPolicyEnum.optional(),
    defaultAiMode: z.enum(['auto', 'manual']).optional(),
    monthlyBudgetUsd: z.number().min(0).max(100000).optional(),
    systemMonthlyBudgetUsd: z.number().min(0).max(100000).optional(),
    fallbackEnabled: z.boolean().optional(),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid settings payload' });
  }

  const userUpdates: Record<string, unknown> = {};
  if (parsed.data.name) userUpdates.name = parsed.data.name;
  if (parsed.data.themePreference) userUpdates.themePreference = parsed.data.themePreference;
  if (typeof parsed.data.notificationsEnabled === 'boolean') {
    userUpdates.notificationsEnabled = parsed.data.notificationsEnabled;
  }
  if (parsed.data.defaultRoutingPolicy) userUpdates.defaultRoutingPolicy = parsed.data.defaultRoutingPolicy;
  if (parsed.data.defaultAiMode) userUpdates.defaultAiMode = parsed.data.defaultAiMode;
  if (parsed.data.monthlyBudgetUsd !== undefined) userUpdates.monthlyBudgetUsd = parsed.data.monthlyBudgetUsd;

  const updatedUser = await db.updateById('users', req.user!.id, userUpdates);

  const sysPatch: Record<string, unknown> = {};
  if (parsed.data.systemMonthlyBudgetUsd !== undefined) {
    sysPatch.monthlyBudgetUsd = parsed.data.systemMonthlyBudgetUsd;
  }
  if (typeof parsed.data.fallbackEnabled === 'boolean') {
    sysPatch.fallbackEnabled = parsed.data.fallbackEnabled;
    sysPatch.fallbackConfiguredByUser = true;
  }
  if (parsed.data.defaultRoutingPolicy) {
    sysPatch.defaultRoutingPolicy = parsed.data.defaultRoutingPolicy;
  }
  if (parsed.data.defaultAiMode) {
    sysPatch.defaultAiMode = parsed.data.defaultAiMode;
  }
  if (Object.keys(sysPatch).length > 0) {
    db.updateSystemConfig(sysPatch);
  }

  res.json({
    user: toUserDTO(updatedUser!),
    systemConfig: db.getSystemConfig(),
  });
});
