import dns from 'node:dns';
try {
  dns.setServers(['8.8.8.8', '1.1.1.1']);
} catch {
  // Ignore if DNS servers cannot be overridden in restricted sandboxes
}
import { env } from './config/env.ts';
import { db } from './db/store.ts';
import { createExpressApp } from './app.ts';
import { logger } from './utils/logger.ts';

async function startStandaloneBackend() {
  await db.init();
  const app = createExpressApp();
  const port = Number(process.env.PORT || 8000);
  app.listen(port, '0.0.0.0', () => {
    logger.info(`ContractGuardAI standalone backend listening on http://0.0.0.0:${port}`);
  });
}

startStandaloneBackend().catch((err) => {
  logger.error('Failed to start standalone backend', {
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
