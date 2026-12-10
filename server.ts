import fs from 'fs';
import http, { type Server } from 'http';
import path from 'path';
import express from 'express';
import { createServer as createViteServer, type ViteDevServer } from 'vite';
import { env } from './backend/src/config/env.ts';
import { db } from './backend/src/db/store.ts';
import { createExpressApp } from './backend/src/app.ts';
import { logger } from './backend/src/utils/logger.ts';

async function bootstrap() {
  await db.init();
  const app = createExpressApp();
  const httpServer: Server = http.createServer(app);
  let viteServer: ViteDevServer | null = null;

  if (process.env.NODE_ENV !== 'production') {
    const hmrEnabled = process.env.DISABLE_HMR !== 'true';
    viteServer = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrEnabled ? { server: httpServer } : false,
      },
      appType: 'spa',
    });
    app.use(viteServer.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (req, res, next) => {
        if (req.path.startsWith('/api')) return next();
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  const port = Number(process.env.PORT || env.PORT || 3000);
  httpServer.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      logger.error(`Port ${port} is already in use. Stop the existing server process or set PORT to a free port.`, {
        port,
        code: err.code,
      });
      process.exit(1);
    }
    logger.error('HTTP server error', {
      error: err.message,
      code: err.code,
    });
    process.exit(1);
  });

  httpServer.listen(port, '0.0.0.0', () => {
    const dbStatus = db.getDatabaseStatus();
    logger.info(`ContractGuardAI listening on http://0.0.0.0:${port}`, {
      env: env.NODE_ENV,
      databaseMode: dbStatus.mode,
      mongodbStatus: dbStatus.mongodbStatus,
    });
  });

  let shuttingDown = false;
  const gracefulShutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info(`Received ${signal}; shutting down ContractGuardAI gracefully`);

    const forceTimer = setTimeout(() => {
      logger.warn('Graceful shutdown timeout reached; forcing process exit');
      process.exit(1);
    }, 10000);
    forceTimer.unref?.();

    try {
      await new Promise<void>((resolve) => {
        httpServer.close(() => resolve());
      });
      if (viteServer) {
        await viteServer.close();
      }
      await db.close();
      clearTimeout(forceTimer);
      logger.info('ContractGuardAI shutdown completed cleanly');
      process.exit(0);
    } catch (err) {
      clearTimeout(forceTimer);
      logger.error('Error during graceful shutdown', {
        error: err instanceof Error ? err.message : String(err),
      });
      process.exit(1);
    }
  };

  process.on('SIGTERM', () => void gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => void gracefulShutdown('SIGINT'));
}

bootstrap().catch((err) => {
  logger.error('Fatal server startup failure', {
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
