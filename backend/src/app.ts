import crypto from 'crypto';
import cors from 'cors';
import express, { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { env } from './config/env.ts';
import { apiRouter } from './routes/apiRouter.ts';
import { noSqlSanitizer } from './security/authMiddleware.ts';
import { logger, redactSecrets } from './utils/logger.ts';

export interface CorrelatedRequest extends Request {
  requestId?: string;
  rawBody?: Buffer;
}

export function createExpressApp() {
  const app = express();
  app.set('trust proxy', 1);

  app.use((req: CorrelatedRequest, res: Response, next: NextFunction) => {
    const incomingIdRaw = req.headers['x-request-id'];
    const incomingId = Array.isArray(incomingIdRaw) ? incomingIdRaw[0] : incomingIdRaw;
    const validIncoming =
      typeof incomingId === 'string' && /^[A-Za-z0-9._-]{8,64}$/.test(incomingId.trim())
        ? incomingId.trim()
        : null;
    const requestId = validIncoming || crypto.randomUUID();
    req.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);

    const startMs = Date.now();
    res.on('finish', () => {
      if (process.env.NODE_ENV === 'test' && req.path === '/api/health/live') {
        return;
      }
      if (req.path.startsWith('/api')) {
        logger.info('HTTP request completed', {
          requestId,
          method: req.method,
          path: req.path,
          statusCode: res.statusCode,
          durationMs: Date.now() - startMs,
        });
      }
    });
    next();
  });

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      frameguard: false, // Allows preview inside AI Studio iframe
    })
  );

  const allowedOrigins = env.CORS_ORIGIN
    ? env.CORS_ORIGIN.split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean)
    : [];

  let appUrlOrigin = '';
  if (process.env.APP_URL) {
    try {
      appUrlOrigin = new URL(process.env.APP_URL).origin.toLowerCase();
    } catch {
      appUrlOrigin = '';
    }
  }

  const isOriginAllowed = (origin: string | undefined, req: Request): boolean => {
    if (!origin) return true;
    const normalizedOrigin = origin.trim().replace(/\/+$/, '');
    const lowerOrigin = normalizedOrigin.toLowerCase();

    if (allowedOrigins.length === 0 || allowedOrigins.includes('*')) {
      return true;
    }
    if (allowedOrigins.some((o) => o.toLowerCase() === lowerOrigin)) {
      return true;
    }
    if (appUrlOrigin && lowerOrigin === appUrlOrigin) {
      return true;
    }
    if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(lowerOrigin)) {
      return true;
    }
    if (/^https:\/\/ais-(dev|pre)-[a-z0-9-]+\.[a-z0-9-]+\.run\.app$/i.test(lowerOrigin)) {
      return true;
    }

    // Always allow same-origin requests matching Host or X-Forwarded-Host
    try {
      const originHost = new URL(normalizedOrigin).host.toLowerCase();
      const rawForwardedHost = req.headers['x-forwarded-host'];
      const forwardedHost = Array.isArray(rawForwardedHost)
        ? rawForwardedHost[0]
        : rawForwardedHost;
      const reqHost = String(forwardedHost || req.headers.host || '')
        .split(',')[0]
        .trim()
        .toLowerCase();
      if (reqHost && originHost === reqHost) {
        return true;
      }
    } catch {
      return false;
    }

    return false;
  };

  app.use(
    cors((req, callback) => {
      const origin = req.headers.origin;
      const allowed = isOriginAllowed(origin, req as Request);
      callback(null, {
        origin: allowed,
        credentials: true,
      });
    })
  );

  app.use(
    express.json({
      limit: '5mb',
      verify: (req, _res, buf) => {
        (req as CorrelatedRequest).rawBody = buf;
      },
    })
  );
  app.use(express.urlencoded({ extended: true, limit: '5mb' }));
  app.use(noSqlSanitizer);

  app.use('/api', apiRouter);

  // Safe error handler that never leaks secrets or stack traces
  app.use((err: Error, req: CorrelatedRequest, res: Response, _next: NextFunction) => {
    const safeMsg = redactSecrets(err.message || 'Internal server error');
    logger.error('Unhandled API error', { requestId: req.requestId, error: safeMsg });
    if (res.headersSent) return;
    res.status(500).json({ error: safeMsg, requestId: req.requestId });
  });

  return app;
}
