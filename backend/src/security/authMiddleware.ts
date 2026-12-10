import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import {
  getPermissionsForRole,
  hasPermission,
  isGlobalAdmin,
  isOrgWideReader,
  toCanonicalRole,
} from '../../../shared/rbac.ts';
import { Permission, UserDTO, UserRole } from '../../../shared/types.ts';
import { env } from '../config/env.ts';
import { db, StoredUser } from '../db/store.ts';

export const AUTH_COOKIE_NAME = 'cg_session';

export interface AuthenticatedRequest extends Request {
  user?: UserDTO;
  sessionId?: string;
}

export function toUserDTO(user: StoredUser): UserDTO {
  const canonicalRole = toCanonicalRole(user.role);
  const rawRole = user.role || canonicalRole;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: (user.role === 'USER' ? 'USER' : canonicalRole) as UserRole,
    canonicalRole,
    permissions: getPermissionsForRole(rawRole),
    organizationId: user.organizationId || 'org-default',
    organizationName: user.organizationName || 'ContractGuard Enterprise',
    status: user.status || 'ACTIVE',
    avatarUrl: user.avatarUrl || null,
    themePreference: user.themePreference || 'system',
    uiLanguage: user.uiLanguage || 'en',
    contractAnalysisLanguage: user.contractAnalysisLanguage || 'auto',
    assistantResponseLanguage: user.assistantResponseLanguage || 'auto',
    appearanceDensity: user.appearanceDensity || 'comfortable',
    fontSize: user.fontSize || 'md',
    accentColor: user.accentColor || 'teal',
    sidebarCollapsed: user.sidebarCollapsed ?? false,
    aiDetailLevel: user.aiDetailLevel || 'standard',
    analysisDepth: user.analysisDepth || 'balanced',
    autoVerification: user.autoVerification ?? true,
    retentionDays: user.retentionDays ?? 365,
    notificationsEnabled: user.notificationsEnabled ?? true,
    defaultRoutingPolicy: user.defaultRoutingPolicy || env.DEFAULT_ROUTING_POLICY,
    defaultAiMode: user.defaultAiMode || env.DEFAULT_AI_MODE,
    monthlyBudgetUsd: user.monthlyBudgetUsd ?? env.DEFAULT_MONTHLY_AI_BUDGET,
    emailVerified: user.emailVerified ?? true,
    emailVerificationSentAt: user.emailVerificationSentAt ?? null,
    subscriptionPlan: user.subscriptionPlan || 'FREE',
    subscriptionStatus: user.subscriptionStatus || 'ACTIVE',
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

export function signAuthToken(user: StoredUser, sessionId?: string): string {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      role: user.role,
      orgId: user.organizationId || 'org-default',
      sid: sessionId || undefined,
    },
    env.JWT_SECRET,
    { expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'] }
  );
}

export function setAuthCookie(req: Request, res: Response, token: string) {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.cookie(AUTH_COOKIE_NAME, token, {
    httpOnly: true,
    secure: isHttps,
    sameSite: isHttps ? 'none' : 'lax',
    ...(isHttps ? { partitioned: true } : {}),
    maxAge: 24 * 60 * 60 * 1000,
    path: '/',
  });
}

export function clearAuthCookie(req: Request, res: Response) {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.clearCookie(AUTH_COOKIE_NAME, {
    httpOnly: true,
    secure: isHttps,
    sameSite: isHttps ? 'none' : 'lax',
    path: '/',
  });
}

function parseCookies(cookieHeader?: string): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const key = part.slice(0, idx).trim();
      const val = decodeURIComponent(part.slice(idx + 1).trim());
      cookies[key] = val;
    }
  }
  return cookies;
}

export async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const authHeader = req.headers.authorization;
    let token: string | undefined;
    let usingCookie = false;

    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.slice(7).trim();
    } else {
      const cookies = parseCookies(req.headers.cookie);
      if (cookies[AUTH_COOKIE_NAME]) {
        token = cookies[AUTH_COOKIE_NAME];
        usingCookie = true;
      }
    }

    if (token) {
      if (usingCookie && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) {
        const origin = req.headers.origin;
        const host = (req.headers['x-forwarded-host'] || req.headers.host) as string | undefined;
        const hasCustomHeader = Boolean(req.headers['x-requested-with']);
        if (origin && host) {
          try {
            const originHost = new URL(origin).host;
            if (originHost !== host && !hasCustomHeader) {
              return res.status(403).json({ error: 'Invalid request origin' });
            }
          } catch {
            return res.status(403).json({ error: 'Invalid origin header' });
          }
        }
      }

      try {
        const decoded = jwt.verify(token, env.JWT_SECRET) as { sub: string; sid?: string };
        const user = await db.findById('users', decoded.sub);
        if (user) {
          if (user.status === 'SUSPENDED') {
            return res.status(403).json({ error: 'Account has been suspended by an administrator.' });
          }
          if (decoded.sid) {
            const sess = await db.findById('userSessions', decoded.sid);
            if (sess && sess.revoked) {
              return res.status(401).json({ errorCode: 'SESSION_REVOKED', error: 'Session has been revoked.' });
            }
            req.sessionId = decoded.sid;
          }
          req.user = toUserDTO(user);
          return next();
        }
      } catch {
        // Token verification failed
      }
    }

    return res.status(401).json({ errorCode: 'AUTH_REQUIRED', error: 'Authentication required' });
  } catch {
    return res.status(401).json({ errorCode: 'AUTH_TOKEN_EXPIRED', error: 'Invalid or expired authentication token' });
  }
}

export function requireRole(...roles: UserRole[]) {
  const canonicalAllowed = new Set(roles.map((r) => toCanonicalRole(r)));
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    const userCanonical = toCanonicalRole(req.user.role);
    if (!roles.includes(req.user.role) && !canonicalAllowed.has(userCanonical)) {
      return res.status(403).json({ error: 'Insufficient permissions for this action' });
    }
    return next();
  };
}

export function requirePermission(...permissions: Permission[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ errorCode: 'AUTH_REQUIRED', error: 'Authentication required' });
    }
    const granted = permissions.every((perm) => hasPermission(req.user!.role, perm));
    if (!granted) {
      return res.status(403).json({
        errorCode: 'PERMISSION_DENIED',
        error: `Missing required permission: ${permissions.join(', ')}`,
        code: 'PERMISSION_DENIED',
      });
    }
    return next();
  };
}

export function canViewOrganizationResource(
  user: UserDTO,
  resource: { ownerId?: string | null; organizationId?: string | null }
): boolean {
  if (isGlobalAdmin(user.role)) return true;
  if (resource.ownerId && resource.ownerId === user.id) return true;
  if (isOrgWideReader(user.role)) {
    const userOrg = user.organizationId || 'org-default';
    const resOrg = resource.organizationId || 'org-default';
    return userOrg === resOrg;
  }
  return false;
}

// Recursively blocks MongoDB $ operator injection and __proto__/constructor pollution
export function sanitizeObject(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeObject(item));
  }
  if (value && typeof value === 'object') {
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k.startsWith('$') || k.includes('.') || k === '__proto__' || k === 'constructor') {
        continue;
      }
      clean[k] = sanitizeObject(v);
    }
    return clean;
  }
  return value;
}

export function noSqlSanitizer(req: Request, _res: Response, next: NextFunction) {
  if (req.body && typeof req.body === 'object') {
    req.body = sanitizeObject(req.body);
  }
  if (req.query && typeof req.query === 'object') {
    for (const key of Object.keys(req.query)) {
      if (key.startsWith('$') || key.includes('.')) {
        delete (req.query as any)[key];
      }
    }
  }
  return next();
}
