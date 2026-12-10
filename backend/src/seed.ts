import bcrypt from 'bcryptjs';
import { PromptRegistry } from './ai/prompts/PromptRegistry.ts';
import { env } from './config/env.ts';
import { db } from './db/store.ts';
import { UserRole } from '../../shared/types.ts';
import { logger } from './utils/logger.ts';

async function seedAccount(params: {
  name: string;
  email: string;
  role: UserRole;
  password: string;
}) {
  const existing = await db.findOne('users', (u) => u.email === params.email);
  if (existing) return;
  const hash = await bcrypt.hash(params.password, 10);
  await db.insert('users', {
    name: params.name,
    email: params.email,
    passwordHash: hash,
    role: params.role,
    organizationId: 'org-default',
    organizationName: 'ContractGuard Enterprise',
    status: 'ACTIVE',
    themePreference: 'system',
    uiLanguage: 'en',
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
  });
  logger.info(`Seeded ${params.role} account: ${params.email}`);
}

async function seed() {
  await db.init();
  await PromptRegistry.syncToDatabase();

  const seedPass = process.env.SEED_DEMO_PASSWORD || 'ContractGuard2026!';
  await seedAccount({
    name: 'Victoria Sterling (Super Admin)',
    email: 'superadmin@contractguard.local',
    role: 'SUPER_ADMIN',
    password: seedPass,
  });
  await seedAccount({
    name: 'Marcus Chen (Org Admin)',
    email: 'orgadmin@contractguard.local',
    role: 'ORG_ADMIN',
    password: seedPass,
  });
  await seedAccount({
    name: 'Elena Vance (Manager / Legal Reviewer)',
    email: 'reviewer@contractguard.local',
    role: 'MANAGER_REVIEWER',
    password: seedPass,
  });
  await seedAccount({
    name: 'Aria Patel (Contract Analyst)',
    email: 'analyst@contractguard.local',
    role: 'ANALYST',
    password: seedPass,
  });
  await seedAccount({
    name: 'Jordan Brooks (Read-Only Reviewer)',
    email: 'readonly@contractguard.local',
    role: 'READ_ONLY_REVIEWER',
    password: seedPass,
  });

  logger.info('Seed completed successfully (6-role RBAC + PromptRegistry synced).');
  process.exit(0);
}

seed().catch((err) => {
  logger.error('Seed failed', { error: err instanceof Error ? err.message : String(err) });
  process.exit(1);
});
