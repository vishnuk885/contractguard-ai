import fs from 'fs';
import path from 'path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { env } from './backend/src/config/env.ts';
import { db } from './backend/src/db/store.ts';
import { createExpressApp } from './backend/src/app.ts';
import { logger } from './backend/src/utils/logger.ts';

async function bootstrap() {
  await db.init();
  const app = createExpressApp();

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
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
  app.listen(port, '0.0.0.0', () => {
    const dbStatus = db.getDatabaseStatus();
    logger.info(`ContractGuardAI listening on http://0.0.0.0:${port}`, {
      env: env.NODE_ENV,
      databaseMode: dbStatus.mode,
      mongodbStatus: dbStatus.mongodbStatus,
    });
  });
}

bootstrap().catch((err) => {
  logger.error('Fatal server startup failure', {
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
