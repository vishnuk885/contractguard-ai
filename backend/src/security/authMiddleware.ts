import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.ts';
import { db, StoredUser } from '../db/store.ts';
import { UserDTO, UserRole } from '../../../shared/types.ts';

export const AUTH_COOKIE_NAME = 'cg_session';

export interface AuthenticatedRequest extends Request {
  user?: UserDTO;
}

export function toUserDTO(user: StoredUser): UserDTO {
  const normalizedRole: UserRole =
    (user.role as string) === 'ADMIN' ? 'USER' : user.role || 'USER';
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: normalizedRole,
    themePreference: user.themePreference || 'system',
    notificationsEnabled: user.notificationsEnabled ?? true,
    defaultRoutingPolicy: user.defaultRoutingPolicy || env.DEFAULT_ROUTING_POLICY,
    defaultAiMode: user.defaultAiMode || env.DEFAULT_AI_MODE,
    monthlyBudgetUsd: user.monthlyBudgetUsd ?? env.DEFAULT_MONTHLY_AI_BUDGET,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

export function signAuthToken(user: StoredUser): string {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      role: user.role,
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
      // CSRF check when authenticating via cookie on state-changing requests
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
        const decoded = jwt.verify(token, env.JWT_SECRET) as { sub: string };
        const user = await db.findById('users', decoded.sub);
        if (user) {
          req.user = toUserDTO(user);
          return next();
        }
      } catch {
        // Token verification failed
      }
    }

    return res.status(401).json({ error: 'Authentication required' });
  } catch {
    return res.status(401).json({ error: 'Invalid or expired authentication token' });
  }
}


export function requireRole(...roles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Insufficient permissions for this action' });
    }
    return next();
  };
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
