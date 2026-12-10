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
  PricingUpdateInputSchema,
  RegisterInputSchema,
  ResendVerificationInputSchema,
  ResetPasswordInputSchema,
  ReviewAssignInputSchema,
  ReviewDecisionInputSchema,
  RoutingPolicyEnum,
  VerifyEmailInputSchema,
} from '../../../shared/schemas.ts';
import { isSupportedLanguageCode } from '../../../shared/languages.ts';
import {
  AIWorkflowRecord,
  AnalysisStreamEvent,
  AnalysisStreamEventType,
  ContractAnalysisRecord,
  ContractCategory,
  DocumentRecord,
  ExecutionType,
  isModelRoutableStatus,
  ProviderHealthStatus,
  ProviderId,
  RiskCategory,
  RiskSeverity,
  RoutingPolicy,
  SelectionMode,
  SupportedLanguageCode,
} from '../../../shared/types.ts';
import {
  buildClauseAwareChunks,
  computeSha256,
  detectDocumentCategory,
  detectPlaceholdersAndCompleteness,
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
  ModelRouter,
  ROUTING_POLICY_VERSION,
  getMutualFallbackTarget,
} from '../ai/routing/ModelRouter.ts';
import { normalizeGeminiModelId } from '../ai/providers/GeminiProvider.ts';
import { normalizeGroqModelId } from '../ai/providers/GroqProvider.ts';
import {
  getActiveGeminiModel,
  getActiveGroqModel,
  getActiveOllamaModel,
  getFixedRoutingModels,
  getIndependentVerificationModel,
  setRuntimePricingEntry,
} from '../ai/usage/pricingConfig.ts';
import { PreRoutingEngine } from '../ai/routing/PreRoutingEngine.ts';
import { VerificationEngine } from '../ai/verification/VerificationEngine.ts';
import { BusinessRuleEngine } from '../business-rules/BusinessRuleEngine.ts';
import { env, getProviderConfigStatus, getRegistrationPolicy } from '../config/env.ts';
import { db } from '../db/store.ts';
import {
  hasPermission,
  isGlobalAdmin,
  isOrgWideReader,
  matchesPortalRole,
  toCanonicalRole,
  toThreeAppRole,
} from '../../../shared/rbac.ts';
import {
  AuthenticatedRequest,
  canViewOrganizationResource,
  clearAuthCookie,
  requireAuth,
  requirePermission,
  setAuthCookie,
  signAuthToken,
  toUserDTO,
} from '../security/authMiddleware.ts';
import { recordAuditLog } from '../services/auditService.ts';
import {
  assertCanRunAnalysis,
  assertCanUploadDocument,
  assertFeatureAllowed,
} from '../services/entitlementService.ts';
import { EvaluationRunner } from '../services/EvaluationRunner.ts';
import { detectLanguageDeterministic } from '../services/nlpBridgeService.ts';
import { indexContractForRag } from '../services/ragAssistantService.ts';
import { ReportGenerator, ReportType } from '../services/ReportGenerator.ts';
import { compareContractsOrVersions } from '../services/contractComparisonService.ts';
import {
  formatUsageCsv,
  queryUsageAnalytics,
  UsageAccessError,
  UsageScope,
} from '../services/usageAnalyticsService.ts';
import { logger } from '../utils/logger.ts';
import { adminAndAccountRouter } from './adminAndAccountRouter.ts';
import { assistantRouter } from './assistantRouter.ts';
import { billingRouter } from './billingRouter.ts';
import { nlpLanguageRouter } from './nlpLanguageRouter.ts';

export const apiRouter = express.Router();
apiRouter.use(nlpLanguageRouter);
apiRouter.use(assistantRouter);
apiRouter.use(adminAndAccountRouter);
apiRouter.use(billingRouter);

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

const passwordResetTokens = new Map<
  string,
  { userId: string; email: string; expiresAt: number }
>();

const emailVerificationTokens = new Map<
  string,
  { userId: string; email: string; expiresAt: number }
>();

async function canAccessAnalysisResource(
  user: AuthenticatedRequest['user'],
  analysis: ContractAnalysisRecord
): Promise<boolean> {
  if (!user) return false;
  if (analysis.organizationId) {
    return canViewOrganizationResource(user, analysis);
  }
  const doc = await db.findById('documents', analysis.documentId);
  return canViewOrganizationResource(user, {
    ownerId: analysis.ownerId,
    organizationId: doc?.organizationId || 'org-default',
  });
}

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
    if (!['.pdf', '.docx', '.doc', '.txt'].includes(ext)) {
      return cb(new Error('Only .pdf, .docx, .doc, and .txt files are allowed.'));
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
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
    database: dbStatus,
    providers,
  });
});

apiRouter.get('/health/live', (_req, res) => {
  res.status(200).json({
    status: 'ok',
    live: true,
    service: 'ContractGuardAI',
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

apiRouter.get('/health/ready', (_req, res) => {
  const dbStatus = db.getDatabaseStatus();
  const providers = getProviderConfigStatus();
  const configuredProviders = Object.entries(providers)
    .filter(([, v]) => v)
    .map(([k]) => k);
  const mongoDisconnectedInMongoMode =
    dbStatus.mode === 'mongodb' && dbStatus.mongodbStatus !== 'CONNECTED';

  if (mongoDisconnectedInMongoMode) {
    return res.status(503).json({
      ready: false,
      status: 'not_ready',
      databaseMode: dbStatus.mode,
      mongodbStatus: dbStatus.mongodbStatus,
      configuredProviders,
      timestamp: new Date().toISOString(),
    });
  }

  return res.status(200).json({
    ready: true,
    status: 'ready',
    databaseMode: dbStatus.mode,
    mongodbStatus: dbStatus.mongodbStatus,
    configuredProviders,
    timestamp: new Date().toISOString(),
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

function timingSafeSecretEquals(expected: string, candidate?: string | null): boolean {
  if (!expected || !candidate) return false;
  const a = crypto.createHash('sha256').update(expected, 'utf8').digest();
  const b = crypto.createHash('sha256').update(candidate.trim(), 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

apiRouter.get('/auth/registration-policy', (_req, res) => {
  res.json(getRegistrationPolicy());
});

apiRouter.post('/auth/register', authLimiter, async (req, res) => {
  const rawRoleInput = typeof req.body?.role === 'string' ? req.body.role.trim().toUpperCase() : '';
  if (rawRoleInput === 'SUPER_ADMIN') {
    return res.status(403).json({
      errorCode: 'PRIVILEGE_ESCALATION_DENIED',
      error: 'SUPER_ADMIN accounts cannot be created via self-registration.',
    });
  }

  const parsed = RegisterInputSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ errorCode: 'VALIDATION_FAILED', error: 'Validation failed', details: parsed.error.flatten().fieldErrors });
  }

  const requestedRole = String(parsed.data.role || 'STANDARD_USER').trim().toUpperCase();
  const storedRole: 'USER' | 'LEGAL_REVIEWER' | 'ORG_ADMIN' =
    requestedRole === 'ORGANIZATION_ADMIN' || requestedRole === 'ORG_ADMIN'
      ? 'ORG_ADMIN'
      : requestedRole === 'LEGAL_REVIEWER' || requestedRole === 'MANAGER_REVIEWER'
        ? 'LEGAL_REVIEWER'
        : 'USER';

  const adminRegCode = process.env.ADMIN_REGISTRATION_CODE?.trim() || '';
  const reviewerRegCode = process.env.REVIEWER_REGISTRATION_CODE?.trim() || '';

  if (storedRole === 'ORG_ADMIN' && adminRegCode && !timingSafeSecretEquals(adminRegCode, parsed.data.accessCode)) {
    return res.status(403).json({
      errorCode: 'INVALID_REGISTRATION_CODE',
      error: 'A valid Organization Admin authorization code is required to register an Admin account.',
    });
  }
  if (storedRole === 'LEGAL_REVIEWER' && reviewerRegCode && !timingSafeSecretEquals(reviewerRegCode, parsed.data.accessCode)) {
    return res.status(403).json({
      errorCode: 'INVALID_REGISTRATION_CODE',
      error: 'A valid Legal Reviewer authorization code is required to register a Reviewer account.',
    });
  }

  const email = parsed.data.email.toLowerCase();
  const existing = await db.findOne('users', (u) => u.email === email);
  if (existing) {
    return res.status(409).json({ errorCode: 'EMAIL_EXISTS', error: 'An account with this email already exists' });
  }

  const requestedUiLanguage =
    parsed.data.uiLanguage && isSupportedLanguageCode(parsed.data.uiLanguage)
      ? (parsed.data.uiLanguage as SupportedLanguageCode)
      : 'en';

  const rawVerifyToken = crypto.randomBytes(24).toString('hex');
  const verifyTokenHash = computeSha256(Buffer.from(rawVerifyToken, 'utf8'));
  const sentAt = new Date().toISOString();

  const passwordHash = await bcrypt.hash(parsed.data.password, 10);
  const user = await db.insert('users', {
    name: parsed.data.name,
    email,
    passwordHash,
    role: storedRole,
    organizationId: 'org-default',
    organizationName: parsed.data.organizationName || 'ContractGuard Enterprise',
    status: 'ACTIVE',
    themePreference: 'system',
    uiLanguage: requestedUiLanguage,
    contractAnalysisLanguage: 'auto',
    assistantResponseLanguage: 'auto',
    appearanceDensity: 'comfortable',
    fontSize: 'md',
    accentColor: 'teal',
    sidebarCollapsed: false,
    aiDetailLevel: 'standard',
    analysisDepth: 'balanced',
    autoVerification: true,
    retentionDays: 365,
    notificationsEnabled: true,
    defaultRoutingPolicy: env.DEFAULT_ROUTING_POLICY,
    defaultAiMode: env.DEFAULT_AI_MODE,
    monthlyBudgetUsd: env.DEFAULT_MONTHLY_AI_BUDGET,
    emailVerified: false,
    emailVerificationSentAt: sentAt,
    emailVerificationTokenHash: verifyTokenHash,
    emailVerificationExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
  });

  emailVerificationTokens.set(verifyTokenHash, {
    userId: user.id,
    email: user.email,
    expiresAt: Date.now() + 24 * 60 * 60 * 1000,
  });

  const session = await db.insert('userSessions', {
    userId: user.id,
    userAgent: String(req.headers['user-agent'] || 'Web Client').slice(0, 180),
    ipAddress: String(req.ip || ''),
    lastActiveAt: new Date().toISOString(),
    revoked: false,
  });

  await db.insert('loginHistory', {
    userId: user.id,
    email: user.email,
    status: 'SUCCESS',
    ipAddress: String(req.ip || ''),
    userAgent: String(req.headers['user-agent'] || 'Web Client').slice(0, 180),
    reason: 'Account registered',
  });

  const token = signAuthToken(user, session.id);
  setAuthCookie(req, res, token);
  await recordAuditLog({
    actor: toUserDTO(user),
    action: 'USER_REGISTERED',
    resourceType: 'User',
    resourceId: user.id,
    status: 'SUCCESS',
    details: `Registration created ${storedRole} account for ${user.email}`,
    ipAddress: req.ip,
  });

  const testVerificationToken =
    process.env.NODE_ENV === 'test' || process.env.VITEST === 'true' ? rawVerifyToken : undefined;

  res.status(201).json({
    user: toUserDTO(user),
    token,
    ...(testVerificationToken ? { testVerificationToken } : {}),
  });
});

apiRouter.post('/auth/login', authLimiter, async (req, res) => {
  const parsed = LoginInputSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ errorCode: 'INVALID_CREDENTIALS_INPUT', error: 'Valid email and password are required' });
  }

  const email = parsed.data.email.toLowerCase();
  const user = await db.findOne('users', (u) => u.email === email);
  if (!user) {
    await db.insert('loginHistory', {
      userId: null,
      email,
      status: 'FAILED',
      ipAddress: String(req.ip || ''),
      userAgent: String(req.headers['user-agent'] || '').slice(0, 180),
      reason: 'Account not found',
    });
    await recordAuditLog({
      action: 'AUTH_LOGIN_FAILED',
      resourceType: 'User',
      status: 'DENIED',
      details: `Failed login attempt for ${email}`,
      ipAddress: req.ip,
    });
    return res.status(401).json({ errorCode: 'INVALID_CREDENTIALS', error: 'Invalid email or password' });
  }

  if (user.status === 'SUSPENDED') {
    return res.status(403).json({ errorCode: 'ACCOUNT_SUSPENDED', error: 'Account has been suspended by an administrator.' });
  }

  const valid = await bcrypt.compare(parsed.data.password, user.passwordHash);
  if (!valid) {
    await db.insert('loginHistory', {
      userId: user.id,
      email,
      status: 'FAILED',
      ipAddress: String(req.ip || ''),
      userAgent: String(req.headers['user-agent'] || '').slice(0, 180),
      reason: 'Invalid password',
    });
    await recordAuditLog({
      actor: toUserDTO(user),
      action: 'AUTH_LOGIN_FAILED',
      resourceType: 'User',
      resourceId: user.id,
      status: 'DENIED',
      details: 'Invalid password',
      ipAddress: req.ip,
    });
    return res.status(401).json({ errorCode: 'INVALID_CREDENTIALS', error: 'Invalid email or password' });
  }

  const expectedRole = typeof req.body?.expectedRole === 'string' ? req.body.expectedRole.trim() : undefined;
  if (expectedRole && !matchesPortalRole(user.role, expectedRole)) {
    const portalRole = toThreeAppRole(expectedRole);
    const assignedRole = toThreeAppRole(user.role);
    await db.insert('loginHistory', {
      userId: user.id,
      email: user.email,
      status: 'FAILED',
      ipAddress: String(req.ip || ''),
      userAgent: String(req.headers['user-agent'] || '').slice(0, 180),
      reason: `Role mismatch: Portal=${portalRole}, Assigned=${assignedRole}`,
    });
    await recordAuditLog({
      actor: toUserDTO(user),
      action: 'AUTH_LOGIN_FAILED',
      resourceType: 'User',
      resourceId: user.id,
      status: 'DENIED',
      details: `Role mismatch attempted at ${portalRole} portal with account role ${assignedRole}`,
      ipAddress: req.ip,
    });
    return res.status(403).json({
      errorCode: 'ROLE_MISMATCH',
      error: `Access denied. This login portal is strictly reserved for ${portalRole.replace('_', ' ')} accounts. Your account is registered as ${assignedRole.replace('_', ' ')}.`,
      expectedRole: portalRole,
      assignedRole,
    });
  }

  const session = await db.insert('userSessions', {
    userId: user.id,
    userAgent: String(req.headers['user-agent'] || 'Web Client').slice(0, 180),
    ipAddress: String(req.ip || ''),
    lastActiveAt: new Date().toISOString(),
    revoked: false,
  });

  await db.insert('loginHistory', {
    userId: user.id,
    email: user.email,
    status: 'SUCCESS',
    ipAddress: String(req.ip || ''),
    userAgent: String(req.headers['user-agent'] || 'Web Client').slice(0, 180),
    reason: 'Authenticated sign-in',
  });

  const token = signAuthToken(user, session.id);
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
    return res.status(400).json({ errorCode: 'VALIDATION_FAILED', error: 'Email is required' });
  }

  const user = await db.findOne('users', (u) => u.email === email);
  let testResetToken: string | undefined;
  if (user && user.status !== 'SUSPENDED') {
    const rawToken = crypto.randomBytes(24).toString('hex');
    const tokenHash = computeSha256(Buffer.from(rawToken, 'utf8'));
    passwordResetTokens.set(tokenHash, {
      userId: user.id,
      email: user.email,
      expiresAt: Date.now() + 15 * 60 * 1000,
    });
    if (process.env.NODE_ENV === 'test' || process.env.VITEST === 'true') {
      testResetToken = rawToken;
    }
  }

  await recordAuditLog({
    actor: user ? toUserDTO(user) : null,
    action: 'PASSWORD_RESET_REQUESTED',
    resourceType: 'User',
    resourceId: user?.id,
    status: 'SUCCESS',
    details: `Password reset inquiry logged for ${email}.`,
    ipAddress: req.ip,
  });

  res.json({
    ok: true,
    messageCode: 'PASSWORD_RESET_REQUESTED',
    message: 'If an account exists for that email, your password reset request has been logged.',
    ...(testResetToken ? { testResetToken } : {}),
  });
});

apiRouter.post('/auth/reset-password', authLimiter, async (req, res) => {
  const parsed = ResetPasswordInputSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      errorCode: 'VALIDATION_FAILED',
      error: 'Valid email, reset token, and new password (min 8 chars) are required.',
      details: parsed.error.flatten().fieldErrors,
    });
  }

  const normalizedEmail = parsed.data.email.trim().toLowerCase();
  const tokenHash = computeSha256(Buffer.from(parsed.data.resetToken.trim(), 'utf8'));
  const entry = passwordResetTokens.get(tokenHash);
  if (!entry || entry.email !== normalizedEmail || entry.expiresAt < Date.now()) {
    passwordResetTokens.delete(tokenHash);
    return res.status(400).json({
      errorCode: 'INVALID_OR_EXPIRED_RESET_TOKEN',
      error: 'Password reset token is invalid or has expired.',
    });
  }

  const user = await db.findById('users', entry.userId);
  if (!user || user.status === 'SUSPENDED') {
    passwordResetTokens.delete(tokenHash);
    return res.status(400).json({
      errorCode: 'INVALID_OR_EXPIRED_RESET_TOKEN',
      error: 'Account unavailable for password reset.',
    });
  }

  const passwordHash = await bcrypt.hash(parsed.data.newPassword, 10);
  await db.updateById('users', user.id, { passwordHash });
  passwordResetTokens.delete(tokenHash);

  const sessions = await db.findAll('userSessions', (s) => s.userId === user.id && !s.revoked);
  await Promise.all(sessions.map((s) => db.updateById('userSessions', s.id, { revoked: true })));

  await recordAuditLog({
    actor: toUserDTO(user),
    action: 'PASSWORD_RESET_COMPLETED',
    resourceType: 'User',
    resourceId: user.id,
    status: 'SUCCESS',
    details: `Password reset completed for ${user.email}`,
    ipAddress: req.ip,
  });

  res.json({
    ok: true,
    messageCode: 'PASSWORD_RESET_COMPLETED',
    message: 'Password updated successfully. You may now sign in with your new password.',
  });
});

apiRouter.get('/auth/me', requireAuth, async (req: AuthenticatedRequest, res) => {
  const stored = await db.findById('users', req.user!.id);
  const token = stored ? signAuthToken(stored) : undefined;
  res.json({ user: req.user, token });
});

apiRouter.post('/auth/resend-verification', authLimiter, async (req: AuthenticatedRequest, res) => {
  const parsed = ResendVerificationInputSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ errorCode: 'VALIDATION_FAILED', error: 'Invalid verification request' });
  }

  let targetEmail = parsed.data.email?.trim().toLowerCase() || '';
  if (!targetEmail) {
    // Allow logged-in users calling without email in body if cookie/bearer header is present
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer ')) {
      try {
        const jwtLib = await import('jsonwebtoken');
        const decoded = jwtLib.default.verify(authHeader.slice(7).trim(), env.JWT_SECRET) as { sub: string };
        const found = await db.findById('users', decoded.sub);
        if (found) targetEmail = found.email;
      } catch {
        // ignore invalid token here
      }
    }
  }

  if (!targetEmail) {
    return res.status(400).json({ errorCode: 'VALIDATION_FAILED', error: 'Email address is required.' });
  }

  const user = await db.findOne('users', (u) => u.email === targetEmail);
  let testVerificationToken: string | undefined;

  if (user && user.status !== 'SUSPENDED') {
    const rawToken = crypto.randomBytes(24).toString('hex');
    const tokenHash = computeSha256(Buffer.from(rawToken, 'utf8'));
    const expiresAt = Date.now() + 24 * 60 * 60 * 1000;
    emailVerificationTokens.set(tokenHash, {
      userId: user.id,
      email: user.email,
      expiresAt,
    });
    await db.updateById('users', user.id, {
      emailVerificationSentAt: new Date().toISOString(),
      emailVerificationTokenHash: tokenHash,
      emailVerificationExpiresAt: new Date(expiresAt).toISOString(),
    });
    if (process.env.NODE_ENV === 'test' || process.env.VITEST === 'true') {
      testVerificationToken = rawToken;
    }

    await recordAuditLog({
      actor: toUserDTO(user),
      action: 'EMAIL_VERIFICATION_SENT',
      resourceType: 'User',
      resourceId: user.id,
      status: 'SUCCESS',
      details: `Issued email verification token for ${user.email}`,
      ipAddress: req.ip,
    });
  }

  res.json({
    ok: true,
    messageCode: 'VERIFICATION_SENT',
    message: 'If the account exists, a verification link has been issued.',
    ...(testVerificationToken ? { testVerificationToken } : {}),
  });
});

apiRouter.post('/auth/verify-email', authLimiter, async (req, res) => {
  const parsed = VerifyEmailInputSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ errorCode: 'VALIDATION_FAILED', error: 'Valid verification token is required.' });
  }

  const tokenHash = computeSha256(Buffer.from(parsed.data.token.trim(), 'utf8'));
  const memEntry = emailVerificationTokens.get(tokenHash);
  const normalizedEmail = parsed.data.email?.trim().toLowerCase();

  let user = memEntry ? await db.findById('users', memEntry.userId) : null;
  if (!user) {
    user = await db.findOne(
      'users',
      (u) =>
        u.emailVerificationTokenHash === tokenHash &&
        (!normalizedEmail || u.email === normalizedEmail)
    );
  }

  const expiresMs = memEntry?.expiresAt ?? (user?.emailVerificationExpiresAt ? new Date(user.emailVerificationExpiresAt).getTime() : 0);
  if (!user || (normalizedEmail && user.email !== normalizedEmail) || (expiresMs && expiresMs < Date.now())) {
    emailVerificationTokens.delete(tokenHash);
    return res.status(400).json({
      errorCode: 'INVALID_OR_EXPIRED_VERIFICATION_TOKEN',
      error: 'Email verification token is invalid or has expired.',
    });
  }

  const updated = await db.updateById('users', user.id, {
    emailVerified: true,
    emailVerificationTokenHash: null,
    emailVerificationExpiresAt: null,
  });
  emailVerificationTokens.delete(tokenHash);

  await recordAuditLog({
    actor: toUserDTO(updated!),
    action: 'EMAIL_VERIFIED',
    resourceType: 'User',
    resourceId: user.id,
    status: 'SUCCESS',
    details: `Email verified for ${user.email}`,
    ipAddress: req.ip,
  });

  res.json({
    ok: true,
    user: toUserDTO(updated!),
    messageCode: 'EMAIL_VERIFIED',
    message: 'Email address verified successfully.',
  });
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
    uiLanguage: z.string().min(2).max(10).optional(),
    contractAnalysisLanguage: z.string().min(2).max(10).optional(),
    assistantResponseLanguage: z.string().min(2).max(10).optional(),
    appearanceDensity: z.enum(['comfortable', 'compact']).optional(),
    fontSize: z.enum(['sm', 'md', 'lg']).optional(),
    accentColor: z.enum(['teal', 'navy', 'emerald', 'indigo']).optional(),
    sidebarCollapsed: z.boolean().optional(),
    aiDetailLevel: z.enum(['concise', 'standard', 'comprehensive']).optional(),
    analysisDepth: z.enum(['fast', 'balanced', 'deep']).optional(),
    autoVerification: z.boolean().optional(),
    retentionDays: z.number().int().min(7).max(3650).optional(),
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
  if (parsed.data.uiLanguage && isSupportedLanguageCode(parsed.data.uiLanguage)) {
    updates.uiLanguage = parsed.data.uiLanguage;
  }
  if (
    parsed.data.contractAnalysisLanguage &&
    (parsed.data.contractAnalysisLanguage === 'auto' || isSupportedLanguageCode(parsed.data.contractAnalysisLanguage))
  ) {
    updates.contractAnalysisLanguage = parsed.data.contractAnalysisLanguage;
  }
  if (
    parsed.data.assistantResponseLanguage &&
    (parsed.data.assistantResponseLanguage === 'auto' || isSupportedLanguageCode(parsed.data.assistantResponseLanguage))
  ) {
    updates.assistantResponseLanguage = parsed.data.assistantResponseLanguage;
  }
  if (parsed.data.appearanceDensity) updates.appearanceDensity = parsed.data.appearanceDensity;
  if (parsed.data.fontSize) updates.fontSize = parsed.data.fontSize;
  if (parsed.data.accentColor) updates.accentColor = parsed.data.accentColor;
  if (typeof parsed.data.sidebarCollapsed === 'boolean') updates.sidebarCollapsed = parsed.data.sidebarCollapsed;
  if (parsed.data.aiDetailLevel) updates.aiDetailLevel = parsed.data.aiDetailLevel;
  if (parsed.data.analysisDepth) updates.analysisDepth = parsed.data.analysisDepth;
  if (typeof parsed.data.autoVerification === 'boolean') updates.autoVerification = parsed.data.autoVerification;
  if (parsed.data.retentionDays !== undefined) updates.retentionDays = parsed.data.retentionDays;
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
      return res.status(400).json({ errorCode: 'CURRENT_PASSWORD_REQUIRED', error: 'Current password is required to set a new password' });
    }
    const ok = await bcrypt.compare(parsed.data.currentPassword, target.passwordHash);
    if (!ok) {
      return res.status(400).json({ errorCode: 'CURRENT_PASSWORD_INCORRECT', error: 'Current password is incorrect' });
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
const uploadDocumentHandler = (req: AuthenticatedRequest, res: Response) => {
  upload.single('file')(req, res, async (uploadErr) => {
    if (uploadErr) {
      return res.status(400).json({ error: uploadErr.message || 'File upload failed' });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'No contract file provided' });
    }

    const filePath = req.file.path;
    try {
      const uploadEntitlement = await assertCanUploadDocument(req.user!, req.file.size);
      if (!uploadEntitlement.allowed) {
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
        return res.status(uploadEntitlement.status || 402).json({
          errorCode: uploadEntitlement.errorCode,
          error: uploadEntitlement.error,
          upgradeRequired: true,
          entitlements: uploadEntitlement.entitlements,
        });
      }

      const extRaw = path.extname(req.file.originalname).toLowerCase().slice(1);
      if (extRaw !== 'pdf' && extRaw !== 'docx' && extRaw !== 'doc' && extRaw !== 'txt') {
        fs.unlinkSync(filePath);
        return res.status(400).json({ error: 'Unsupported file extension. Only PDF, DOCX, DOC, and TXT are supported.' });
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

      const sha256 = computeSha256(buffer);
      const duplicateDoc = await db.findOne(
        'documents',
        (d) => d.sha256 === sha256 && canViewOrganizationResource(req.user!, d)
      );

      const { text, pages } = await extractDocumentText(filePath, extRaw);
      if (!text || text.trim().length < 8) {
        fs.unlinkSync(filePath);
        return res.status(400).json({
          error: 'Could not extract sufficient readable text from the uploaded file. Ensure PDF/DOCX is not empty or an unscanned image.',
        });
      }

      const rawCategoryInput = typeof req.body?.category === 'string' ? req.body.category.trim() : '';
      const catCheck = ContractCategoryEnum.safeParse(rawCategoryInput);
      const detectedType = detectDocumentCategory(text, req.file.originalname);
      const category =
        catCheck.success && rawCategoryInput !== 'Other'
          ? catCheck.data
          : detectedType.detectedCategory;

      const chunks = buildClauseAwareChunks(text, pages);
      const wordCount = text.split(/\s+/).filter(Boolean).length;
      const langDet = detectLanguageDeterministic(text);

      const docRecord = await db.insert('documents', {
        ownerId: req.user!.id,
        ownerName: req.user!.name,
        organizationId: req.user!.organizationId || 'org-default',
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
        primaryLanguage: langDet.primaryLanguage as any,
        languageConfidence: langDet.confidence,
        languageDistribution: langDet.secondaryLanguages,
        isMixedLanguage: langDet.isMixedLanguage,
        ocrUsed: false,
        currentVersion: 1,
        duplicateOfDocumentId: duplicateDoc?.id || null,
        status: 'UPLOADED',
      });

      await db.insert('contractVersions', {
        contractId: docRecord.id,
        ownerId: req.user!.id,
        versionNumber: 1,
        sha256,
        originalName: docRecord.originalName,
        wordCount,
        pageCount: pages.length,
        changeNote: 'Initial uploaded contract version',
        extractedText: text,
      });

      await indexContractForRag(docRecord).catch(() => {});

      await recordAuditLog({
        actor: req.user!,
        action: 'DOCUMENT_UPLOADED',
        resourceType: 'Document',
        resourceId: docRecord.id,
        status: 'SUCCESS',
        details: `Uploaded ${docRecord.originalName} (${docRecord.sizeBytes} bytes, ${docRecord.pageCount} pages, lang ${langDet.primaryLanguage})`,
        ipAddress: req.ip,
      });

      return res.status(201).json({
        document: docRecord,
        duplicateDetected: Boolean(duplicateDoc),
        duplicateOfDocumentId: duplicateDoc?.id || null,
      });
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
};

apiRouter.post('/documents/upload', requireAuth, requirePermission('contracts:upload'), uploadDocumentHandler);
apiRouter.post('/contracts/upload', requireAuth, requirePermission('contracts:upload'), uploadDocumentHandler);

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
      error: 'Contract text must contain at least 20 readable characters.',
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

  const detectedType = detectDocumentCategory(normalizedText, originalName);
  const category =
    params.category && params.category !== 'Other'
      ? params.category
      : detectedType.detectedCategory;
  const sha256 = computeSha256(buffer);
  const pages = paginateTextByLength(normalizedText, 2800);
  const chunks = buildClauseAwareChunks(normalizedText, pages);
  const wordCount = normalizedText.split(/\s+/).filter(Boolean).length;
  const langDet = detectLanguageDeterministic(normalizedText);

  const docRecord = await db.insert('documents', {
    ownerId: params.req.user!.id,
    ownerName: params.req.user!.name,
    organizationId: params.req.user!.organizationId || 'org-default',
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
    primaryLanguage: langDet.primaryLanguage as any,
    languageConfidence: langDet.confidence,
    languageDistribution: langDet.secondaryLanguages,
    isMixedLanguage: langDet.isMixedLanguage,
    ocrUsed: false,
    currentVersion: 1,
    duplicateOfDocumentId: null,
    status: 'UPLOADED',
  });

  await db.insert('contractVersions', {
    contractId: docRecord.id,
    ownerId: params.req.user!.id,
    versionNumber: 1,
    sha256,
    originalName: docRecord.originalName,
    wordCount,
    pageCount: pages.length,
    changeNote: 'Initial text submission',
    extractedText: normalizedText,
  });

  await indexContractForRag(docRecord).catch(() => {});

  await recordAuditLog({
    actor: params.req.user!,
    action: 'DOCUMENT_TEXT_SUBMITTED',
    resourceType: 'Document',
    resourceId: docRecord.id,
    status: 'SUCCESS',
    details: `Submitted text input ${docRecord.originalName} (${docRecord.sizeBytes} bytes, lang ${langDet.primaryLanguage})`,
    ipAddress: params.req.ip,
  });

  return { document: docRecord };
}

const submitDocumentTextHandler = async (req: AuthenticatedRequest, res: Response) => {
  const schema = z.object({
    title: z.string().trim().max(120).optional(),
    text: z.string().max(2_000_000),
    category: ContractCategoryEnum.optional(),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid text contract payload', details: parsed.error.flatten() });
  }

  const uploadEntitlement = await assertCanUploadDocument(
    req.user!,
    Buffer.byteLength(parsed.data.text, 'utf8')
  );
  if (!uploadEntitlement.allowed) {
    return res.status(uploadEntitlement.status || 402).json({
      errorCode: uploadEntitlement.errorCode,
      error: uploadEntitlement.error,
      upgradeRequired: true,
      entitlements: uploadEntitlement.entitlements,
    });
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
};

apiRouter.post('/documents/text', requireAuth, requirePermission('contracts:upload'), submitDocumentTextHandler);
apiRouter.post('/contracts/text', requireAuth, requirePermission('contracts:upload'), submitDocumentTextHandler);

apiRouter.get('/documents', requireAuth, async (req: AuthenticatedRequest, res) => {
  const docs = await db.findAll('documents', (d) => canViewOrganizationResource(req.user!, d));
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
    analysisOutputLanguage: z
      .string()
      .refine((v) => v === 'auto' || isSupportedLanguageCode(v), {
        message: 'Unsupported analysisOutputLanguage code',
      })
      .optional(),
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
      ? getActiveGroqModel()
      : manualPrimary.provider === 'gemini'
        ? getActiveGeminiModel()
        : getActiveOllamaModel();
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
      analysisOutputLanguage: parsedData.analysisOutputLanguage as 'auto' | SupportedLanguageCode | undefined,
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

  const detectedType = detectDocumentCategory(extractedText);
  if (category === 'Other') {
    category = detectedType.detectedCategory;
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
  const completenessReport = detectPlaceholdersAndCompleteness(
    extractedText,
    category,
    preRouting.crossClauseConflicts.length
  );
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

  const verifierSpec = getIndependentVerificationModel();

  res.json({
    preRouting,
    documentTypeDetected: detectedType,
    completenessReport,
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
        verifierSpec.model,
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
  const analysisEntitlement = await assertCanRunAnalysis(req.user!);
  if (!analysisEntitlement.allowed) {
    return res.status(analysisEntitlement.status || 402).json({
      errorCode: analysisEntitlement.errorCode,
      error: analysisEntitlement.error,
      upgradeRequired: true,
      entitlements: analysisEntitlement.entitlements,
    });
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

  const analysisEntitlement = await assertCanRunAnalysis(req.user!);
  if (!analysisEntitlement.allowed) {
    return res.status(analysisEntitlement.status || 402).json({
      errorCode: analysisEntitlement.errorCode,
      error: analysisEntitlement.error,
      upgradeRequired: true,
      entitlements: analysisEntitlement.entitlements,
    });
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
    analysisOutputLanguage: parsed.data.analysisOutputLanguage as 'auto' | SupportedLanguageCode | undefined,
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
  const [analyses, docs] = await Promise.all([db.findAll('analyses'), db.findAll('documents')]);
  const docNameMap = new Map(docs.map((d) => [d.id, d.originalName]));
  const docOrgMap = new Map(docs.map((d) => [d.id, d.organizationId || 'org-default']));

  const visible = analyses.filter((a) =>
    canViewOrganizationResource(req.user!, {
      ownerId: a.ownerId,
      organizationId: a.organizationId || docOrgMap.get(a.documentId) || 'org-default',
    })
  );

  res.json({
    analyses: visible.map((a) => ({
      ...a,
      documentName: docNameMap.get(a.documentId) || 'Contract Document',
    })),
  });
});

apiRouter.get('/analysis/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  const analysis = await db.findById('analyses', req.params.id);
  if (!analysis) return res.status(404).json({ error: 'Analysis not found' });

  if (!(await canAccessAnalysisResource(req.user!, analysis))) {
    return res.status(403).json({ errorCode: 'ORG_BOUNDARY_DENIED', error: 'Access denied' });
  }

  const doc = await db.findById('documents', analysis.documentId);
  const workflow = await db.findById('workflows', analysis.workflowId);
  const verification = await db.findOne('verifications', (v) => v.analysisId === analysis.id);

  res.json({ analysis, document: doc, workflow, verification });
});

apiRouter.post('/analysis/:id/retry', requireAuth, analysisLimiter, async (req: AuthenticatedRequest, res) => {
  const analysisEntitlement = await assertCanRunAnalysis(req.user!);
  if (!analysisEntitlement.allowed) {
    return res.status(analysisEntitlement.status || 402).json({
      errorCode: analysisEntitlement.errorCode,
      error: analysisEntitlement.error,
      upgradeRequired: true,
      entitlements: analysisEntitlement.entitlements,
    });
  }

  const previous = await db.findById('analyses', req.params.id);
  if (!previous) return res.status(404).json({ error: 'Analysis not found' });

  const doc = await db.findById('documents', previous.documentId);
  if (!doc) return res.status(404).json({ error: 'Associated document not found' });

  const access = BusinessRuleEngine.canAccessDocument(req.user!, doc);
  if (!access.allowed) return res.status(403).json({ error: access.reason });

  const configured = aiGateway.getConfiguredMap();
  const normalizedPreviousModel =
    previous.primaryProvider === 'groq'
      ? normalizeGroqModelId(previous.primaryModel)
      : previous.primaryProvider === 'gemini'
        ? normalizeGeminiModelId(previous.primaryModel)
        : previous.primaryModel;

  const manualPrimary =
    previous.selectionMode === 'manual' &&
    previous.primaryProvider &&
    normalizedPreviousModel &&
    configured[previous.primaryProvider]
      ? { provider: previous.primaryProvider, model: normalizedPreviousModel }
      : undefined;

  const result = await ContractOrchestrator.runAnalysis({
    user: req.user!,
    document: doc,
    routingPolicy: previous.routingPolicy,
    selectionMode: manualPrimary ? 'manual' : 'auto',
    manualPrimary,
    analysisOutputLanguage: previous.analysisOutputLanguage,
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

  if (!(await canAccessAnalysisResource(req.user!, analysis))) {
    return res.status(403).json({ errorCode: 'ORG_BOUNDARY_DENIED', error: 'Access denied' });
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

  if (!(await canAccessAnalysisResource(req.user!, analysis))) {
    return res.status(403).json({ errorCode: 'ORG_BOUNDARY_DENIED', error: 'Access denied' });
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

  if (!(await canAccessAnalysisResource(req.user!, analysis))) {
    return res.status(403).json({ errorCode: 'ORG_BOUNDARY_DENIED', error: 'Access denied' });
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

  if (!(await canAccessAnalysisResource(req.user!, analysis))) {
    return res.status(403).json({ errorCode: 'ORG_BOUNDARY_DENIED', error: 'Access denied' });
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
apiRouter.get('/models', requireAuth, requirePermission('models:read'), async (req: AuthenticatedRequest, res) => {
  const [routingHealth, modelOverrides, rawExecutions, comparisons, allAnalyses, allDocs] = await Promise.all([
    aiGateway.getRoutingHealthMap(),
    aiGateway.getResolvedDefaultModels(),
    db.findAll('executions'),
    db.findAll('modelComparisons', (c) => c.userId === req.user!.id),
    db.findAll('analyses'),
    db.findAll('documents'),
  ]);
  const docOrgById = new Map(allDocs.map((d) => [d.id, d.organizationId || 'org-default']));
  const accessibleAnalysisIds = new Set(
    allAnalyses
      .filter((a) =>
        canViewOrganizationResource(req.user!, {
          ownerId: a.ownerId,
          organizationId: a.organizationId || docOrgById.get(a.documentId) || 'org-default',
        })
      )
      .map((a) => a.id)
  );
  const executions = rawExecutions.filter((e) =>
    isGlobalAdmin(req.user!.role) ? true : Boolean(e.analysisId && accessibleAnalysisIds.has(e.analysisId))
  );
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

apiRouter.get('/models/health', requireAuth, requirePermission('models:read'), async (_req, res) => {
  const [health, modelOverrides] = await Promise.all([
    aiGateway.checkAllProvidersHealth(),
    aiGateway.getResolvedDefaultModels(),
  ]);
  const healthMap = Object.fromEntries(health.map((h) => [h.provider, h.status])) as Partial<
    Record<ProviderId, ProviderHealthStatus>
  >;
  const models = await ModelRegistry.listModels(
    aiGateway.getConfiguredMap(),
    healthMap,
    modelOverrides
  );
  res.json({ providers: health, models });
});

apiRouter.put(
  '/models/pricing',
  requireAuth,
  requirePermission('models:manage'),
  async (req: AuthenticatedRequest, res) => {
    const parsed = PricingUpdateInputSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ errorCode: 'VALIDATION_FAILED', error: 'Invalid pricing payload', details: parsed.error.flatten() });
    }

    const { provider, modelId, inputCostPer1MTokensUsd, outputCostPer1MTokensUsd, notes } = parsed.data;
    const isOllama = provider === 'ollama';
    const existing = await db.findOne(
      'pricingConfigs',
      (p) => p.provider === provider && p.modelId === modelId
    );
    const pricingKnown =
      isOllama || (inputCostPer1MTokensUsd !== null && outputCostPer1MTokensUsd !== null);

    const payload = {
      provider,
      modelId,
      displayName: existing?.displayName || modelId,
      routingLevel: existing?.routingLevel ?? null,
      pricingKnown,
      inputCostPer1MTokensUsd: isOllama ? 0 : inputCostPer1MTokensUsd,
      outputCostPer1MTokensUsd: isOllama ? 0 : outputCostPer1MTokensUsd,
      notes: notes || (isOllama ? 'Local inference ($0)' : existing?.notes || 'Admin override'),
      updatedBy: req.user!.id,
      updatedAt: new Date().toISOString(),
    };

    const saved = existing
      ? await db.updateById('pricingConfigs', existing.id, payload)
      : await db.insert('pricingConfigs', payload);

    if (saved) setRuntimePricingEntry(saved);

    await recordAuditLog({
      actor: req.user!,
      action: 'MODEL_PRICING_UPDATED',
      resourceType: 'PricingModelConfig',
      resourceId: saved?.id,
      status: 'SUCCESS',
      details: `Updated pricing for ${provider}:${modelId}`,
      ipAddress: req.ip,
    });

    res.json({ pricing: saved });
  }
);

apiRouter.post('/models/compare', requireAuth, requirePermission('models:read'), async (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    clauseText: z.string().trim().min(20).max(8000),
    contractId: z.string().trim().min(1).optional().nullable(),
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

  let resolvedContractId: string | null = parsed.data.contractId ?? null;
  if (resolvedContractId) {
    const doc = await db.findById('documents', resolvedContractId);
    if (!doc) {
      return res.status(404).json({ errorCode: 'CONTRACT_NOT_FOUND', error: 'Referenced contract not found.' });
    }
    const access = BusinessRuleEngine.canAccessDocument(req.user!, doc);
    if (!access.allowed) {
      return res.status(403).json({ errorCode: 'ACCESS_DENIED', error: access.reason });
    }
  }

  const cmpEntitlement = await assertFeatureAllowed(req.user!, 'model_comparison');
  if (!cmpEntitlement.allowed) {
    return res.status(cmpEntitlement.status || 402).json({
      errorCode: cmpEntitlement.errorCode,
      error: cmpEntitlement.error,
      upgradeRequired: true,
      entitlements: cmpEntitlement.entitlements,
    });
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
          organizationId: req.user!.organizationId || 'org-default',
          contractId: resolvedContractId,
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
  const [resolvedModels, users, allDecisions] = await Promise.all([
    aiGateway.getResolvedDefaultModels(),
    db.findAll('users'),
    db.findAll('routingDecisions'),
  ]);
  const configuredMap = aiGateway.getConfiguredMap();
  const userOrgById = new Map(users.map((u) => [u.id, u.organizationId || 'org-default']));
  const myOrg = req.user!.organizationId || 'org-default';
  const recentDecisions = allDecisions
    .filter((d) => {
      if (isGlobalAdmin(req.user!.role)) return true;
      if (isOrgWideReader(req.user!.role)) return userOrgById.get(d.userId) === myOrg;
      return d.userId === req.user!.id;
    })
    .slice(0, 20);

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
      const spec = getFixedRoutingModels()[level];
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
    verificationModel: (() => {
      const verifierSpec = getIndependentVerificationModel();
      return {
        role: 'VERIFIER',
        provider: verifierSpec.provider,
        modelId: resolvedModels.openrouter || verifierSpec.model,
        configured: configuredMap.openrouter,
        label: verifierSpec.label,
      };
    })(),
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
    return res.status(400).json({ errorCode: 'VALIDATION_FAILED', error: 'Invalid routing preferences' });
  }

  const canManageSystem =
    hasPermission(req.user!.role, 'admin:system') ||
    toCanonicalRole(req.user!.role) === 'ORG_ADMIN';
  const currentSys = db.getSystemConfig();
  if (
    typeof parsed.data.fallbackEnabled === 'boolean' &&
    parsed.data.fallbackEnabled !== currentSys.fallbackEnabled &&
    !canManageSystem
  ) {
    return res.status(403).json({
      errorCode: 'PERMISSION_DENIED',
      error: 'Only administrators can modify system-wide fallback policy.',
    });
  }

  await db.updateById('users', req.user!.id, {
    defaultRoutingPolicy: parsed.data.routingPolicy as RoutingPolicy,
    defaultAiMode: parsed.data.selectionMode as SelectionMode,
  });

  if (canManageSystem && typeof parsed.data.fallbackEnabled === 'boolean') {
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

  if (!(await canAccessAnalysisResource(req.user!, analysis))) {
    return { status: 403 as const, body: { errorCode: 'ORG_BOUNDARY_DENIED', error: 'Access denied' } };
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
    getActiveGeminiModel();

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
        isModelRoutableStatus(m.availability) &&
        m.provider !== primaryProvider
    ) || null;

  const adjudicatorCandidate =
    models.find(
      (m) =>
        m.configured &&
        isModelRoutableStatus(m.availability) &&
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
  if (!(await canAccessAnalysisResource(req.user!, analysis))) {
    return res.status(403).json({ errorCode: 'ORG_BOUNDARY_DENIED', error: 'Access denied' });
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
  } catch (err: any) {
    const msg = err instanceof Error ? err.message : 'Third-model recheck failed';
    const status =
      typeof err?.statusCode === 'number'
        ? err.statusCode
        : msg.toLowerCase().includes('not found')
          ? 404
          : 400;
    res.status(status).json({ error: msg, code: err?.code });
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

  if (!(await canAccessAnalysisResource(req.user!, analysis))) {
    return res.status(403).json({ errorCode: 'ORG_BOUNDARY_DENIED', error: 'Access denied' });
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

  if (!(await canAccessAnalysisResource(req.user!, analysis))) {
    return res.status(403).json({ errorCode: 'ORG_BOUNDARY_DENIED', error: 'Access denied' });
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

apiRouter.get('/review', requireAuth, requirePermission('reviews:read'), async (req: AuthenticatedRequest, res) => {
  const [allAnalyses, docs, reviews, disagreements, users] = await Promise.all([
    db.findAll('analyses'),
    db.findAll('documents'),
    db.findAll('reviews'),
    db.findAll('disagreements'),
    db.findAll('users'),
  ]);
  const docNameMap = new Map(docs.map((d) => [d.id, d.originalName]));
  const docOrgMap = new Map(docs.map((d) => [d.id, d.organizationId || 'org-default']));

  const analyses = allAnalyses.filter(
    (a) =>
      canViewOrganizationResource(req.user!, {
        ownerId: a.ownerId,
        organizationId: a.organizationId || docOrgMap.get(a.documentId) || 'org-default',
      }) || a.findings.some((f) => f.assignedReviewerId === req.user!.id)
  );
  const visibleAnalysisIds = new Set(analyses.map((a) => a.id));

  const disagreementMap = new Map(
    disagreements.map((d) => [`${d.analysisId}::${d.findingId}`, d])
  );

  const userOrg = req.user!.organizationId || 'org-default';
  const eligibleReviewers = users
    .filter(
      (u) =>
        u.status === 'ACTIVE' &&
        hasPermission(u.role, 'reviews:decide') &&
        (isGlobalAdmin(req.user!.role) || (u.organizationId || 'org-default') === userOrg)
    )
    .map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      canonicalRole: toCanonicalRole(u.role),
    }));

  const queue: Array<Record<string, unknown>> = [];
  const statusCounts: Record<string, number> = {
    total: 0,
    PENDING_REVIEW: 0,
    ASSIGNED: 0,
    REQUIRES_EVIDENCE: 0,
    ESCALATED: 0,
    RESOLVED: 0,
    DISAGREEMENT: 0,
  };

  for (const a of analyses) {
    const analysisOrg = a.organizationId || docOrgMap.get(a.documentId) || 'org-default';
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

        statusCounts.total += 1;
        if (f.verificationStatus === 'DISAGREEMENT') statusCounts.DISAGREEMENT += 1;
        if (
          f.reviewStatus === 'APPROVED' ||
          f.reviewStatus === 'REJECTED' ||
          f.reviewStatus === 'MODIFIED' ||
          f.reviewStatus === 'SEVERITY_MODIFIED' ||
          f.reviewStatus === 'OVERRIDDEN'
        ) {
          statusCounts.RESOLVED += 1;
        } else if (f.reviewStatus === 'ASSIGNED' || f.reviewStatus === 'IN_REVIEW') {
          statusCounts.ASSIGNED += 1;
        } else if (f.reviewStatus === 'REQUIRES_EVIDENCE') {
          statusCounts.REQUIRES_EVIDENCE += 1;
        } else if (f.reviewStatus === 'ESCALATED') {
          statusCounts.ESCALATED += 1;
        } else {
          statusCounts.PENDING_REVIEW += 1;
        }

        queue.push({
          analysisId: a.id,
          documentId: a.documentId,
          documentName: docNameMap.get(a.documentId) || 'Document',
          documentOwnerId: a.ownerId,
          organizationId: analysisOrg,
          priority,
          assignedReviewerId: f.assignedReviewerId ?? null,
          assignedReviewer: f.assignedReviewer || 'Legal Review Queue',
          disagreement: disagreementMap.get(`${a.id}::${f.findingId}`) || null,
          finding: f,
        });
      }
    }
  }

  const scopedHistory = reviews.filter((r) => visibleAnalysisIds.has(r.analysisId));
  res.json({ queue, history: scopedHistory, eligibleReviewers, summary: statusCounts });
});

apiRouter.get('/review/reviewers', requireAuth, requirePermission('reviews:read'), async (req: AuthenticatedRequest, res) => {
  const excludeOwnerId = typeof req.query.excludeOwnerId === 'string' ? req.query.excludeOwnerId.trim() : '';
  const users = await db.findAll('users');
  const myOrg = req.user!.organizationId || 'org-default';
  const reviewers = users
    .filter(
      (u) =>
        u.status === 'ACTIVE' &&
        hasPermission(u.role, 'reviews:decide') &&
        (isGlobalAdmin(req.user!.role) || (u.organizationId || 'org-default') === myOrg) &&
        (!excludeOwnerId || u.id !== excludeOwnerId)
    )
    .map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      canonicalRole: toCanonicalRole(u.role),
    }));
  res.json({ reviewers });
});

apiRouter.post('/review/:findingId/assign', requireAuth, async (req: AuthenticatedRequest, res) => {
  const parsed = ReviewAssignInputSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ errorCode: 'VALIDATION_FAILED', error: 'Invalid reviewer assignment payload', details: parsed.error.flatten() });
  }

  const analysis = await db.findById('analyses', parsed.data.analysisId);
  if (!analysis) return res.status(404).json({ errorCode: 'ANALYSIS_NOT_FOUND', error: 'Analysis not found' });

  const doc = await db.findById('documents', analysis.documentId);
  const docOrg = analysis.organizationId || doc?.organizationId || 'org-default';
  if (!canViewOrganizationResource(req.user!, { ownerId: analysis.ownerId, organizationId: docOrg })) {
    return res.status(403).json({ errorCode: 'ORG_BOUNDARY_DENIED', error: 'Access denied outside organization boundary.' });
  }

  const findingIndex = analysis.findings.findIndex((f) => f.findingId === req.params.findingId);
  if (findingIndex === -1) return res.status(404).json({ errorCode: 'FINDING_NOT_FOUND', error: 'Finding not found in analysis' });

  const targetReviewer = await db.findById('users', parsed.data.reviewerId);
  if (!targetReviewer) {
    return res.status(404).json({ errorCode: 'REVIEWER_NOT_FOUND', error: 'Target reviewer not found' });
  }

  const assignRule = BusinessRuleEngine.canAssignReviewer({
    actor: req.user!,
    targetReviewer: toUserDTO(targetReviewer),
    analysis,
    documentOrganizationId: docOrg,
  });
  if (!assignRule.allowed) {
    await recordAuditLog({
      actor: req.user!,
      action: 'REVIEW_ASSIGNMENT_DENIED',
      resourceType: 'RiskFinding',
      resourceId: req.params.findingId,
      status: 'DENIED',
      details: `${assignRule.code}: ${assignRule.reason}`,
      ipAddress: req.ip,
    });
    return res.status(403).json({ errorCode: assignRule.code, code: assignRule.code, error: assignRule.reason });
  }

  const finding = analysis.findings[findingIndex];
  const nextStatus =
    finding.reviewStatus === 'NONE' || finding.reviewStatus === 'PENDING_REVIEW' || finding.reviewStatus === 'ASSIGNED'
      ? 'ASSIGNED'
      : finding.reviewStatus;

  const updatedFindings = [...analysis.findings];
  updatedFindings[findingIndex] = {
    ...finding,
    assignedReviewerId: targetReviewer.id,
    assignedReviewer: targetReviewer.name,
    reviewStatus: nextStatus,
  };

  const updatedAnalysis = await db.updateById('analyses', analysis.id, {
    findings: updatedFindings,
  });

  await recordAuditLog({
    actor: req.user!,
    action: 'REVIEW_ASSIGNED',
    resourceType: 'RiskFinding',
    resourceId: finding.findingId,
    status: 'SUCCESS',
    details: `Assigned finding ${finding.findingId} to ${targetReviewer.name} (${toCanonicalRole(targetReviewer.role)})`,
    ipAddress: req.ip,
  });

  res.status(200).json({
    ok: true,
    assignedReviewer: toUserDTO(targetReviewer),
    analysis: updatedAnalysis,
  });
});

apiRouter.post('/review/:findingId/decision', requireAuth, async (req: AuthenticatedRequest, res) => {
  const parsed = ReviewDecisionInputSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ errorCode: 'VALIDATION_FAILED', error: 'Invalid review decision payload', details: parsed.error.flatten() });
  }

  const analysis = await db.findById('analyses', parsed.data.analysisId);
  if (!analysis) return res.status(404).json({ errorCode: 'ANALYSIS_NOT_FOUND', error: 'Analysis not found' });

  const doc = await db.findById('documents', analysis.documentId);
  const documentOrganizationId = analysis.organizationId || doc?.organizationId || 'org-default';
  if (
    !canViewOrganizationResource(req.user!, {
      ownerId: analysis.ownerId,
      organizationId: documentOrganizationId,
    })
  ) {
    return res.status(403).json({ errorCode: 'ORG_BOUNDARY_DENIED', error: 'Access denied outside organization boundary.' });
  }

  const findingIndex = analysis.findings.findIndex((f) => f.findingId === req.params.findingId);
  if (findingIndex === -1) return res.status(404).json({ errorCode: 'FINDING_NOT_FOUND', error: 'Finding not found in analysis' });

  const finding = analysis.findings[findingIndex];
  const ruleDecision = BusinessRuleEngine.canReviewFinding({
    reviewer: req.user!,
    analysis,
    finding,
    documentOrganizationId,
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
      errorCode: ruleDecision.code,
      code: ruleDecision.code,
      requiresHumanConfirmation: ruleDecision.requiresHumanConfirmation,
    });
  }

  const mappedReviewStatus =
    parsed.data.decision === 'APPROVED'
      ? 'APPROVED'
      : parsed.data.decision === 'REJECTED'
        ? 'REJECTED'
        : parsed.data.decision === 'MODIFIED'
          ? 'MODIFIED'
          : parsed.data.decision === 'SEVERITY_MODIFIED'
            ? 'SEVERITY_MODIFIED'
            : parsed.data.decision === 'OVERRIDDEN'
              ? 'OVERRIDDEN'
              : parsed.data.decision === 'ESCALATED'
                ? 'ESCALATED'
                : 'REQUIRES_EVIDENCE';

  const targetSeverity = parsed.data.newSeverity ?? finding.severity;
  const hasContentEdit = Boolean(parsed.data.updatedExplanation || parsed.data.updatedRecommendation || parsed.data.escalateToReviewerId);
  if (
    finding.reviewStatus === mappedReviewStatus &&
    finding.severity === targetSeverity &&
    !hasContentEdit
  ) {
    return res.status(409).json({
      errorCode: 'DUPLICATE_REVIEW_DECISION',
      code: 'DUPLICATE_REVIEW_DECISION',
      error: 'This identical review decision has already been recorded for this finding.',
    });
  }

  let nextAssignedReviewerId = finding.assignedReviewerId ?? null;
  let nextAssignedReviewer = finding.assignedReviewer;
  if (parsed.data.decision === 'ESCALATED' && parsed.data.escalateToReviewerId) {
    const targetReviewer = await db.findById('users', parsed.data.escalateToReviewerId);
    if (!targetReviewer) {
      return res.status(404).json({ errorCode: 'REVIEWER_NOT_FOUND', error: 'Escalation target reviewer not found' });
    }
    const assignRule = BusinessRuleEngine.canAssignReviewer({
      actor: req.user!,
      targetReviewer: toUserDTO(targetReviewer),
      analysis,
      documentOrganizationId,
    });
    if (!assignRule.allowed) {
      return res.status(403).json({ errorCode: assignRule.code, code: assignRule.code, error: assignRule.reason });
    }
    nextAssignedReviewerId = targetReviewer.id;
    nextAssignedReviewer = targetReviewer.name;
  }

  const reviewRecord = await db.insert('reviews', {
    analysisId: analysis.id,
    findingId: finding.findingId,
    documentId: analysis.documentId,
    documentOwnerId: analysis.ownerId,
    reviewerId: req.user!.id,
    reviewerName: req.user!.name,
    reviewerRole: toCanonicalRole(req.user!.role),
    decision: parsed.data.decision,
    previousStatus: finding.reviewStatus,
    newStatus: mappedReviewStatus,
    previousSeverity: finding.severity,
    newSeverity: targetSeverity,
    assignedReviewerId: nextAssignedReviewerId,
    comment: parsed.data.comment,
    justification: parsed.data.justification,
    humanConfirmed: parsed.data.humanConfirmed,
  });

  const updatedFindings = [...analysis.findings];
  const nextPriority =
    parsed.data.decision === 'ESCALATED'
      ? finding.severity === 'CRITICAL'
        ? 'CRITICAL'
        : 'HIGH'
      : finding.reviewPriority;

  const isTerminalIncludedStatus =
    mappedReviewStatus === 'APPROVED' ||
    mappedReviewStatus === 'MODIFIED' ||
    mappedReviewStatus === 'SEVERITY_MODIFIED' ||
    mappedReviewStatus === 'OVERRIDDEN';

  updatedFindings[findingIndex] = {
    ...finding,
    severity: targetSeverity,
    explanation: parsed.data.updatedExplanation || finding.explanation,
    recommendation: parsed.data.updatedRecommendation || finding.recommendation,
    reviewStatus: mappedReviewStatus,
    reviewPriority: nextPriority,
    assignedReviewerId: nextAssignedReviewerId,
    assignedReviewer: nextAssignedReviewer,
    reviewedBy: req.user!.name,
    reviewNotes: `${parsed.data.comment} — ${parsed.data.justification}`,
    includedInVerifiedScore:
      mappedReviewStatus === 'REJECTED'
        ? false
        : isTerminalIncludedStatus
          ? finding.evidenceVerified ||
            mappedReviewStatus === 'OVERRIDDEN' ||
            mappedReviewStatus === 'MODIFIED'
          : finding.includedInVerifiedScore,
  };

  const updatedScore = computeDeterministicRiskScore(updatedFindings);
  const updatedAnalysis = await db.updateById('analyses', analysis.id, {
    findings: updatedFindings,
    riskScoring: updatedScore,
  });

  const matchingDisagreement = await db.findOne(
    'disagreements',
    (d) => d.analysisId === analysis.id && d.findingId === finding.findingId
  );
  if (
    matchingDisagreement &&
    (mappedReviewStatus === 'APPROVED' ||
      mappedReviewStatus === 'REJECTED' ||
      mappedReviewStatus === 'MODIFIED' ||
      mappedReviewStatus === 'SEVERITY_MODIFIED' ||
      mappedReviewStatus === 'OVERRIDDEN')
  ) {
    await db.updateById('disagreements', matchingDisagreement.id, {
      resolutionStatus:
        mappedReviewStatus === 'APPROVED'
          ? 'APPROVED_PRIMARY'
          : mappedReviewStatus === 'REJECTED'
            ? 'UNRESOLVED'
            : 'MODIFIED',
      finalSeverity: targetSeverity,
      finalExplanation:
        parsed.data.updatedExplanation || matchingDisagreement.finalExplanation || finding.explanation,
      finalRecommendation:
        parsed.data.updatedRecommendation ||
        matchingDisagreement.finalRecommendation ||
        finding.recommendation,
      resolvedBy: req.user!.name,
      resolutionNotes: `${parsed.data.comment} — ${parsed.data.justification}`,
      resolvedAt: new Date().toISOString(),
    });
  }

  await recordAuditLog({
    actor: req.user!,
    action: 'REVIEW_DECISION_RECORDED',
    resourceType: 'RiskFinding',
    resourceId: finding.findingId,
    status: 'SUCCESS',
    details: `${parsed.data.decision} (${finding.reviewStatus} -> ${mappedReviewStatus}, ${finding.severity} -> ${targetSeverity}) on analysis ${analysis.id}`,
    ipAddress: req.ip,
  });

  res.status(201).json({ review: reviewRecord, analysis: updatedAnalysis });
});

// ==================== REPORTS ====================
apiRouter.get('/reports', requireAuth, async (req: AuthenticatedRequest, res) => {
  const [allReports, docs, users] = await Promise.all([
    db.findAll('reports'),
    db.findAll('documents'),
    db.findAll('users'),
  ]);
  const docOrgMap = new Map(docs.map((d) => [d.id, d.organizationId || 'org-default']));
  const userOrgMap = new Map(users.map((u) => [u.id, u.organizationId || 'org-default']));
  const reports = allReports.filter((r) =>
    canViewOrganizationResource(req.user!, {
      ownerId: r.ownerId,
      organizationId:
        (r.documentId && docOrgMap.get(r.documentId)) ||
        userOrgMap.get(r.ownerId) ||
        'org-default',
    })
  );
  res.json({ reports });
});

apiRouter.post('/reports', requireAuth, requirePermission('reports:export'), async (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    analysisId: z.string().min(1).optional(),
    contractId: z.string().min(1).optional(),
    contractIdA: z.string().min(1).optional(),
    contractIdB: z.string().min(1).optional(),
    versionA: z.number().int().positive().optional(),
    versionB: z.number().int().positive().optional(),
    scope: z.enum(['organization', 'user', 'contract', 'workspace']).optional(),
    range: z.enum(['7d', '30d', '90d', 'all', 'custom']).optional(),
    reportType: z.enum([
      'EXECUTIVE_SUMMARY',
      'CONTRACT_ANALYSIS',
      'RISK_REGISTER',
      'CLAUSE_ANALYSIS',
      'OBLIGATION_REPORT',
      'MULTI_MODEL_VERIFICATION',
      'AI_EXECUTION_REPORT',
      'REVIEW_DECISION_REPORT',
      'CONTRACT_COMPARISON_REPORT',
      'USAGE_COST_REPORT',
    ]),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid report request' });
  }

  const reportEntitlement = await assertFeatureAllowed(req.user!, 'report_export');
  if (!reportEntitlement.allowed) {
    return res.status(reportEntitlement.status || 402).json({
      errorCode: reportEntitlement.errorCode,
      error: reportEntitlement.error,
      upgradeRequired: true,
      entitlements: reportEntitlement.entitlements,
    });
  }

  const rType = parsed.data.reportType as ReportType;

  if (rType === 'CONTRACT_COMPARISON_REPORT') {
    const idA = parsed.data.contractIdA || parsed.data.contractId;
    const idB = parsed.data.contractIdB || idA;
    if (!idA || !idB) {
      return res.status(400).json({ error: 'contractIdA and contractIdB are required for comparison reports.' });
    }
    const [docA, docB] = await Promise.all([db.findById('documents', idA), db.findById('documents', idB)]);
    if (!docA || !docB) return res.status(404).json({ error: 'Contract not found' });
    if (
      !BusinessRuleEngine.canAccessDocument(req.user!, docA).allowed ||
      !BusinessRuleEngine.canAccessDocument(req.user!, docB).allowed
    ) {
      return res.status(403).json({ errorCode: 'ORG_BOUNDARY_DENIED', error: 'Access denied' });
    }
    const comparison = await compareContractsOrVersions({
      docA,
      docB,
      versionA: parsed.data.versionA,
      versionB: parsed.data.versionB,
    });
    const built = await ReportGenerator.buildReportPayload({
      document: docA,
      comparison,
      reportType: rType,
    });
    const report = await db.insert('reports', {
      analysisId: comparison.left.analysisId,
      documentId: docA.id,
      ownerId: req.user!.id,
      reportType: rType,
      title: built.title,
      payload: built.payload,
    });
    await recordAuditLog({
      actor: req.user!,
      action: 'REPORT_GENERATED',
      resourceType: 'Report',
      resourceId: report.id,
      status: 'SUCCESS',
      details: `Generated ${report.reportType}: ${report.title}`,
      ipAddress: req.ip,
    });
    return res.status(201).json({ report });
  }

  if (rType === 'USAGE_COST_REPORT') {
    let targetDoc: DocumentRecord | null = null;
    if (parsed.data.contractId) {
      targetDoc = await db.findById('documents', parsed.data.contractId);
      if (!targetDoc) return res.status(404).json({ error: 'Contract not found' });
      const access = BusinessRuleEngine.canAccessDocument(req.user!, targetDoc);
      if (!access.allowed) return res.status(403).json({ errorCode: access.code, error: access.reason });
    }
    try {
      const usageAnalytics = await queryUsageAnalytics({
        user: req.user!,
        scope: targetDoc ? 'contract' : parsed.data.scope,
        contractId: targetDoc?.id ?? null,
        range: parsed.data.range || 'all',
        limit: 200,
      });
      const built = await ReportGenerator.buildReportPayload({
        document: targetDoc,
        usageAnalytics,
        reportType: rType,
      });
      const report = await db.insert('reports', {
        analysisId: null,
        documentId: targetDoc?.id ?? null,
        ownerId: req.user!.id,
        reportType: rType,
        title: built.title,
        payload: built.payload,
      });
      await recordAuditLog({
        actor: req.user!,
        action: 'REPORT_GENERATED',
        resourceType: 'Report',
        resourceId: report.id,
        status: 'SUCCESS',
        details: `Generated ${report.reportType}: ${report.title}`,
        ipAddress: req.ip,
      });
      return res.status(201).json({ report });
    } catch (err) {
      if (err instanceof UsageAccessError) {
        return res.status(err.statusCode).json({ errorCode: err.errorCode, error: err.message });
      }
      throw err;
    }
  }

  if (!parsed.data.analysisId) {
    return res.status(400).json({ error: 'analysisId is required for this report type.' });
  }

  const analysis = await db.findById('analyses', parsed.data.analysisId);
  if (!analysis) return res.status(404).json({ error: 'Analysis not found' });

  if (!(await canAccessAnalysisResource(req.user!, analysis))) {
    return res.status(403).json({ errorCode: 'ORG_BOUNDARY_DENIED', error: 'Access denied' });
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
    reportType: rType,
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

  const [doc, owner] = await Promise.all([
    report.documentId ? db.findById('documents', report.documentId) : Promise.resolve(null),
    db.findById('users', report.ownerId),
  ]);
  if (
    !canViewOrganizationResource(req.user!, {
      ownerId: report.ownerId,
      organizationId: doc?.organizationId || owner?.organizationId || 'org-default',
    })
  ) {
    return res.status(403).json({ errorCode: 'ORG_BOUNDARY_DENIED', error: 'Access denied' });
  }
  res.json({ report });
});

apiRouter.get('/reports/:id/download', requireAuth, async (req: AuthenticatedRequest, res) => {
  const report = await db.findById('reports', req.params.id);
  if (!report) return res.status(404).json({ error: 'Report not found' });

  const [doc, owner] = await Promise.all([
    report.documentId ? db.findById('documents', report.documentId) : Promise.resolve(null),
    db.findById('users', report.ownerId),
  ]);
  if (
    !canViewOrganizationResource(req.user!, {
      ownerId: report.ownerId,
      organizationId: doc?.organizationId || owner?.organizationId || 'org-default',
    })
  ) {
    return res.status(403).json({ errorCode: 'ORG_BOUNDARY_DENIED', error: 'Access denied' });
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
    const isPrivileged = isOrgWideReader(req.user!.role);
    const { range, cutoffIso } = resolveRangeCutoff(req.query.range);
    const inRange = (createdAt: string) => (!cutoffIso ? true : createdAt >= cutoffIso);

    const [rawDocs, rawAnalyses, rawUsage, rawExecutions, rawNlps, allConversations, users] =
      await Promise.all([
        db.findAll('documents'),
        db.findAll('analyses'),
        db.findAll('usage'),
        db.findAll('executions'),
        db.findAll('nlpAnalyses'),
        db.findAll('conversations', (c) => c.userId === req.user!.id),
        db.findAll('users'),
      ]);

    const myOrg = req.user!.organizationId || 'org-default';
    const userOrgById = new Map(users.map((u) => [u.id, u.organizationId || 'org-default']));
    const docOrgById = new Map(rawDocs.map((d) => [d.id, d.organizationId || 'org-default']));

    const allDocs = rawDocs.filter((d) => canViewOrganizationResource(req.user!, d));
    const allAnalyses = rawAnalyses.filter((a) =>
      canViewOrganizationResource(req.user!, {
        ownerId: a.ownerId,
        organizationId: a.organizationId || docOrgById.get(a.documentId) || 'org-default',
      })
    );
    const allUsage = rawUsage.filter((u) => {
      if (isGlobalAdmin(req.user!.role)) return true;
      if (isPrivileged) return userOrgById.get(u.userId) === myOrg;
      return u.userId === req.user!.id;
    });
    const accessibleAnalysisIds = new Set(allAnalyses.map((a) => a.id));
    const allExecutions = rawExecutions.filter((e) => {
      if (isGlobalAdmin(req.user!.role)) return true;
      return Boolean(e.analysisId && accessibleAnalysisIds.has(e.analysisId));
    });
    const allNlps = rawNlps.filter((n) =>
      canViewOrganizationResource(req.user!, {
        ownerId: n.ownerId,
        organizationId: n.organizationId || docOrgById.get(n.contractId) || 'org-default',
      })
    );

    const docs = allDocs.filter((d) => inRange(d.createdAt));
    const analyses = allAnalyses.filter((a) => inRange(a.createdAt));
    const usage = allUsage.filter((u) => inRange(u.createdAt));
    const nlps = allNlps.filter((n) => inRange(n.createdAt));

    const executions = allExecutions.filter(
      (e) =>
        inRange(e.createdAt) &&
        !e.isEvaluation &&
        e.role !== 'EVAL' &&
        !(typeof e.operation === 'string' && e.operation.startsWith('eval_'))
    );
    const docMap = new Map(allDocs.map((d) => [d.id, d.originalName]));
    const nlpByDoc = new Map(allNlps.map((n) => [n.contractId, n]));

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

    // Real Language & NLP Intelligence Metrics
    const langCounts = new Map<string, number>();
    for (const d of docs) {
      const code = d.primaryLanguage || nlpByDoc.get(d.id)?.languageDetection.primaryLanguage || 'en';
      langCounts.set(code, (langCounts.get(code) || 0) + 1);
    }
    const languageDistribution = Array.from(langCounts.entries()).map(([code, count]) => ({
      code,
      count,
    }));

    const spellingTotal = nlps.reduce((s, n) => s + n.spellingIssues.length, 0);
    const grammarTotal = nlps.reduce((s, n) => s + n.grammarIssues.length, 0);
    const entityTotal = nlps.reduce((s, n) => s + n.entities.length, 0);
    const clausesTotal = nlps.reduce((s, n) => s + n.clauses.length, 0);
    const semanticContradictions = nlps.reduce((s, n) => s + (n.semantic?.contradictions?.length || 0), 0);
    const readabilityAvg =
      nlps.length > 0
        ? Math.round(nlps.reduce((s, n) => s + (n.readability?.score || 0), 0) / nlps.length)
        : 0;
    const contractsWithLanguageIssues = nlps.filter(
      (n) => n.spellingIssues.length > 0 || n.grammarIssues.length > 0
    ).length;

    const awaitingAnalysis = docs.filter(
      (d) => !completedAnalyses.some((a) => a.documentId === d.id) && !nlpByDoc.has(d.id)
    ).length;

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
        awaitingAnalysis,
        highRiskContracts: highRisk,
        mediumRiskContracts: mediumRisk,
        lowRiskContracts: lowRisk,
        pendingReviews,
        verifiedFindings,
        totalFindingsCount,
        contractsWithLanguageIssues,
        contractsRequiringReview: completedAnalyses.filter((a) => a.humanReviewRecommended).length,
        recentAssistantCount: allConversations.length,
        totalTokens,
        totalCostUsd,
      },
      nlpIntelligence: {
        analyzedNlpCount: nlps.length,
        spellingTotal,
        grammarTotal,
        readabilityAvg,
        entityTotal,
        clausesTotal,
        semanticContradictions,
      },
      languageDistribution,
      recentConversations: allConversations.slice(0, 5),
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
      recentContracts: docs.slice(0, 10).map((d) => {
        const latestAnalysis = analyses.find((a) => a.documentId === d.id);
        const latestNlp = nlpByDoc.get(d.id);
        return {
          documentId: d.id,
          fileName: d.originalName,
          category: d.category,
          status: d.status,
          pageCount: d.pageCount,
          wordCount: d.wordCount,
          primaryLanguage: d.primaryLanguage || latestNlp?.languageDetection.primaryLanguage || 'en',
          overallQualityScore: latestNlp?.overallQualityScore ?? null,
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
      providerHealth: await (async () => {
        const routingHealth = await aiGateway.getRoutingHealthMap({ skipOllamaProbe: true });
        return Object.entries(providerConfig).map(([provider, configured]) => ({
          provider,
          configured,
          status:
            routingHealth[provider as keyof typeof routingHealth] ||
            (configured ? 'CONFIGURED' : 'NOT_CONFIGURED'),
        }));
      })(),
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

function parseUsageQuery(req: AuthenticatedRequest) {
  const q = req.query;
  const scopeRaw = typeof q.scope === 'string' ? q.scope.trim() : undefined;
  const scope =
    scopeRaw && ['organization', 'user', 'contract', 'workspace'].includes(scopeRaw)
      ? (scopeRaw as UsageScope)
      : undefined;
  const rangeRaw = typeof q.range === 'string' ? q.range.trim().toLowerCase() : 'all';
  const range = (
    ['7d', '30d', '90d', 'all', 'custom'].includes(rangeRaw) ? rangeRaw : 'all'
  ) as '7d' | '30d' | '90d' | 'all' | 'custom';

  return {
    user: req.user!,
    scope,
    contractId: typeof q.contractId === 'string' && q.contractId.trim() ? q.contractId.trim() : null,
    range,
    from: typeof q.from === 'string' ? q.from : undefined,
    to: typeof q.to === 'string' ? q.to : undefined,
    provider: (typeof q.provider === 'string' && q.provider.trim() ? q.provider.trim() : 'all') as any,
    model: typeof q.model === 'string' && q.model.trim() ? q.model.trim() : 'all',
    usageCategory: (typeof q.usageCategory === 'string' && q.usageCategory.trim() ? q.usageCategory.trim() : 'all') as any,
    status: (typeof q.status === 'string' && q.status.trim() ? q.status.trim() : 'all') as any,
    search: typeof q.search === 'string' ? q.search : undefined,
    includeEvaluations: q.includeEvaluations === 'true',
    page: q.page ? Number(q.page) : 1,
    limit: q.limit ? Number(q.limit) : 50,
  };
}

apiRouter.get('/usage', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const result = await queryUsageAnalytics(parseUsageQuery(req));
    res.json(result);
  } catch (err) {
    if (err instanceof UsageAccessError) {
      return res.status(err.statusCode).json({ errorCode: err.errorCode, error: err.message });
    }
    throw err;
  }
});

apiRouter.get('/usage/contracts/:contractId', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const query = parseUsageQuery(req);
    const result = await queryUsageAnalytics({
      ...query,
      scope: 'contract',
      contractId: req.params.contractId,
    });
    res.json(result);
  } catch (err) {
    if (err instanceof UsageAccessError) {
      return res.status(err.statusCode).json({ errorCode: err.errorCode, error: err.message });
    }
    throw err;
  }
});

apiRouter.get('/usage/export', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const format = String(req.query.format || 'csv').toLowerCase();
    const query = parseUsageQuery(req);
    const result = await queryUsageAnalytics({
      ...query,
      page: 1,
      limit: 200,
    });

    const dateSlug = new Date().toISOString().slice(0, 10);
    if (format === 'json') {
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', `attachment; filename="contractguard-usage-${dateSlug}.json"`);
      return res.send(JSON.stringify(result, null, 2));
    }
    if (format === 'csv') {
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="contractguard-usage-${dateSlug}.csv"`);
      return res.send(formatUsageCsv(result.records));
    }
    return res.status(400).json({ error: 'Supported export formats: csv, json' });
  } catch (err) {
    if (err instanceof UsageAccessError) {
      return res.status(err.statusCode).json({ errorCode: err.errorCode, error: err.message });
    }
    throw err;
  }
});

apiRouter.get('/usage/budget', requireAuth, async (req: AuthenticatedRequest, res) => {
  const budget = await BusinessRuleEngine.checkMonthlyBudget({
    user: req.user!,
    estimatedCostUsd: 0,
  });
  res.json(budget);
});

// ==================== EVALUATION LAB ====================
apiRouter.get('/evaluation', requireAuth, requirePermission('evaluation:read'), async (req: AuthenticatedRequest, res) => {
  const [runs, users] = await Promise.all([db.findAll('evaluationRuns'), db.findAll('users')]);
  if (isGlobalAdmin(req.user!.role)) {
    return res.json({ runs });
  }
  const myOrg = req.user!.organizationId || 'org-default';
  const userOrgById = new Map(users.map((u) => [u.id, u.organizationId || 'org-default']));
  const visible = runs.filter((r) => {
    if (isOrgWideReader(req.user!.role)) {
      return userOrgById.get(r.runByUserId) === myOrg;
    }
    return r.runByUserId === req.user!.id;
  });
  res.json({ runs: visible });
});

apiRouter.post('/evaluation/run', requireAuth, requirePermission('nlp:analyze'), async (req: AuthenticatedRequest, res) => {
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

apiRouter.get('/evaluation/:id', requireAuth, requirePermission('evaluation:read'), async (req: AuthenticatedRequest, res) => {
  const run = await db.findById('evaluationRuns', req.params.id);
  if (!run) return res.status(404).json({ error: 'Evaluation run not found' });
  if (!isGlobalAdmin(req.user!.role)) {
    const owner = await db.findById('users', run.runByUserId);
    const myOrg = req.user!.organizationId || 'org-default';
    const ownerOrg = owner?.organizationId || 'org-default';
    const allowed = isOrgWideReader(req.user!.role)
      ? ownerOrg === myOrg
      : run.runByUserId === req.user!.id;
    if (!allowed) {
      return res.status(403).json({ errorCode: 'ORG_BOUNDARY_DENIED', error: 'Access denied' });
    }
  }
  res.json({ run });
});

// ==================== AUDIT & SETTINGS ====================
apiRouter.get('/audit', requireAuth, async (req: AuthenticatedRequest, res) => {
  const actionFilter = typeof req.query.action === 'string' ? req.query.action.trim().toLowerCase() : '';
  const canReadOrg = hasPermission(req.user!.role, 'audit:read_org');
  const [logs, users] = await Promise.all([db.findAll('auditLogs'), db.findAll('users')]);
  const actorOrgById = new Map(users.map((u) => [u.id, u.organizationId || 'org-default']));
  const myOrg = req.user!.organizationId || 'org-default';

  const visibleLogs = logs.filter((l) => {
    let visible = false;
    if (isGlobalAdmin(req.user!.role)) {
      visible = true;
    } else if (canReadOrg) {
      visible = (l.actorId && actorOrgById.get(l.actorId) === myOrg) || l.actorId === req.user!.id;
    } else {
      visible = l.actorId === req.user!.id;
    }
    if (!visible) return false;
    return actionFilter ? l.action.toLowerCase().includes(actionFilter) : true;
  });

  res.json({ logs: visibleLogs.slice(0, 200) });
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
    avatarUrl: z.string().max(400).nullable().optional(),
    themePreference: z.enum(['light', 'dark', 'system']).optional(),
    uiLanguage: z.string().min(2).max(10).optional(),
    contractAnalysisLanguage: z.string().min(2).max(10).optional(),
    assistantResponseLanguage: z.string().min(2).max(10).optional(),
    appearanceDensity: z.enum(['comfortable', 'compact']).optional(),
    fontSize: z.enum(['sm', 'md', 'lg']).optional(),
    accentColor: z.enum(['teal', 'navy', 'emerald', 'indigo']).optional(),
    sidebarCollapsed: z.boolean().optional(),
    aiDetailLevel: z.enum(['concise', 'standard', 'comprehensive']).optional(),
    analysisDepth: z.enum(['fast', 'balanced', 'deep']).optional(),
    autoVerification: z.boolean().optional(),
    retentionDays: z.number().int().min(7).max(3650).optional(),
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

  const canManageSystem =
    hasPermission(req.user!.role, 'admin:system') ||
    toCanonicalRole(req.user!.role) === 'ORG_ADMIN';
  const currentSys = db.getSystemConfig();
  const wantsSystemBudgetChange =
    parsed.data.systemMonthlyBudgetUsd !== undefined &&
    parsed.data.systemMonthlyBudgetUsd !== currentSys.monthlyBudgetUsd;
  const wantsFallbackChange =
    typeof parsed.data.fallbackEnabled === 'boolean' &&
    parsed.data.fallbackEnabled !== currentSys.fallbackEnabled;

  if (!canManageSystem && (wantsSystemBudgetChange || wantsFallbackChange)) {
    return res.status(403).json({
      errorCode: 'PERMISSION_DENIED',
      error: 'Only administrators can modify system-wide configuration.',
    });
  }

  const userUpdates: Record<string, unknown> = {};
  if (parsed.data.name) userUpdates.name = parsed.data.name;
  if (parsed.data.avatarUrl !== undefined) userUpdates.avatarUrl = parsed.data.avatarUrl;
  if (parsed.data.themePreference) userUpdates.themePreference = parsed.data.themePreference;
  if (parsed.data.uiLanguage && isSupportedLanguageCode(parsed.data.uiLanguage)) {
    userUpdates.uiLanguage = parsed.data.uiLanguage;
  }
  if (
    parsed.data.contractAnalysisLanguage &&
    (parsed.data.contractAnalysisLanguage === 'auto' || isSupportedLanguageCode(parsed.data.contractAnalysisLanguage))
  ) {
    userUpdates.contractAnalysisLanguage = parsed.data.contractAnalysisLanguage;
  }
  if (
    parsed.data.assistantResponseLanguage &&
    (parsed.data.assistantResponseLanguage === 'auto' || isSupportedLanguageCode(parsed.data.assistantResponseLanguage))
  ) {
    userUpdates.assistantResponseLanguage = parsed.data.assistantResponseLanguage;
  }
  if (parsed.data.appearanceDensity) userUpdates.appearanceDensity = parsed.data.appearanceDensity;
  if (parsed.data.fontSize) userUpdates.fontSize = parsed.data.fontSize;
  if (parsed.data.accentColor) userUpdates.accentColor = parsed.data.accentColor;
  if (typeof parsed.data.sidebarCollapsed === 'boolean') userUpdates.sidebarCollapsed = parsed.data.sidebarCollapsed;
  if (parsed.data.aiDetailLevel) userUpdates.aiDetailLevel = parsed.data.aiDetailLevel;
  if (parsed.data.analysisDepth) userUpdates.analysisDepth = parsed.data.analysisDepth;
  if (typeof parsed.data.autoVerification === 'boolean') userUpdates.autoVerification = parsed.data.autoVerification;
  if (parsed.data.retentionDays !== undefined) userUpdates.retentionDays = parsed.data.retentionDays;
  if (typeof parsed.data.notificationsEnabled === 'boolean') {
    userUpdates.notificationsEnabled = parsed.data.notificationsEnabled;
  }
  if (parsed.data.defaultRoutingPolicy) userUpdates.defaultRoutingPolicy = parsed.data.defaultRoutingPolicy;
  if (parsed.data.defaultAiMode) userUpdates.defaultAiMode = parsed.data.defaultAiMode;
  if (parsed.data.monthlyBudgetUsd !== undefined) userUpdates.monthlyBudgetUsd = parsed.data.monthlyBudgetUsd;

  const updatedUser = await db.updateById('users', req.user!.id, userUpdates);

  if (canManageSystem) {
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
  }

  res.json({
    user: toUserDTO(updatedUser!),
    systemConfig: db.getSystemConfig(),
  });
});
