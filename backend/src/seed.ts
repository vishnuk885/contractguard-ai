import bcrypt from 'bcryptjs';
import { PromptRegistry } from './ai/prompts/PromptRegistry.ts';
import { env } from './config/env.ts';
import { db } from './db/store.ts';
import { logger } from './utils/logger.ts';

async function seed() {
  await db.init();
  await PromptRegistry.syncToDatabase();

  const reviewerEmail = 'reviewer@contractguard.local';
  const existingReviewer = await db.findOne('users', (u) => u.email === reviewerEmail);
  const seedPass = process.env.SEED_DEMO_PASSWORD || 'ContractGuard2026!';

  if (!existingReviewer) {
    const hash = await bcrypt.hash(seedPass, 10);
    await db.insert('users', {
      name: 'Elena Vance (Legal Reviewer)',
      email: reviewerEmail,
      passwordHash: hash,
      role: 'LEGAL_REVIEWER',
      themePreference: 'system',
      notificationsEnabled: true,
      defaultRoutingPolicy: env.DEFAULT_ROUTING_POLICY,
      defaultAiMode: env.DEFAULT_AI_MODE,
      monthlyBudgetUsd: env.DEFAULT_MONTHLY_AI_BUDGET,
    });
    logger.info(`Seeded LEGAL_REVIEWER account: ${reviewerEmail}`);
  }

  logger.info('Seed completed successfully (PromptRegistry synced).');
  process.exit(0);
}

seed().catch((err) => {
  logger.error('Seed failed', { error: err instanceof Error ? err.message : String(err) });
  process.exit(1);
});
