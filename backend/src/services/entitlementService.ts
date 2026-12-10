import { getPlanDefinition } from '../../../shared/billing.ts';
import {
  SubscriptionPlanCode,
  SubscriptionRecord,
  SubscriptionStatus,
  UserDTO,
  UserEntitlements,
} from '../../../shared/types.ts';
import { db } from '../db/store.ts';

export type EntitlementFeature =
  | 'advanced_nlp'
  | 'multilingual_analysis'
  | 'multilingual_translation'
  | 'multi_contract_assistant'
  | 'verification_center'
  | 'model_comparison'
  | 'report_export';

export interface EntitlementDecision {
  allowed: boolean;
  status?: 402 | 413;
  errorCode?: string;
  error?: string;
  upgradeRequired?: boolean;
  entitlements: UserEntitlements;
}

function getCurrentMonthPrefix(now = new Date()): string {
  return now.toISOString().slice(0, 7);
}

/**
 * Resolves the active subscription plan, automatically expiring elapsed paid periods
 * and falling back to FREE without ever deleting any user documents, analyses, or history.
 */
export async function resolveUserActiveSubscription(user: Pick<UserDTO, 'id' | 'subscriptionPlan' | 'subscriptionStatus'>): Promise<{
  planCode: SubscriptionPlanCode;
  status: SubscriptionStatus;
  subscription: SubscriptionRecord | null;
  isExpired: boolean;
}> {
  const subs = (await db.findAll('subscriptions', (s) => s.userId === user.id)).sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt)
  );

  // Prefer the most recent non-pending subscription
  const activeOrEnded = subs.find((s) => s.status !== 'PENDING_PAYMENT') || null;
  const nowMs = Date.now();

  if (activeOrEnded && activeOrEnded.planCode !== 'FREE') {
    const endMs = activeOrEnded.currentPeriodEnd ? Date.parse(activeOrEnded.currentPeriodEnd) : NaN;
    const periodElapsed = Number.isFinite(endMs) && endMs < nowMs;

    if (periodElapsed && (activeOrEnded.status === 'ACTIVE' || activeOrEnded.status === 'CANCELLED')) {
      const expiredAt = new Date().toISOString();
      const updatedSub =
        (await db.updateById('subscriptions', activeOrEnded.id, {
          status: 'EXPIRED',
          expiredAt,
        })) || { ...activeOrEnded, status: 'EXPIRED' as const, expiredAt };

      await db.updateById('users', user.id, {
        subscriptionPlan: 'FREE',
        subscriptionStatus: 'EXPIRED',
      });

      return {
        planCode: 'FREE',
        status: 'EXPIRED',
        subscription: updatedSub,
        isExpired: true,
      };
    }

    if (activeOrEnded.status === 'ACTIVE') {
      return {
        planCode: activeOrEnded.planCode,
        status: 'ACTIVE',
        subscription: activeOrEnded,
        isExpired: false,
      };
    }

    if (activeOrEnded.status === 'CANCELLED' && (!Number.isFinite(endMs) || endMs >= nowMs)) {
      return {
        planCode: activeOrEnded.planCode,
        status: 'CANCELLED',
        subscription: activeOrEnded,
        isExpired: false,
      };
    }

    if (activeOrEnded.status === 'EXPIRED' || activeOrEnded.status === 'PAST_DUE') {
      return {
        planCode: 'FREE',
        status: activeOrEnded.status,
        subscription: activeOrEnded,
        isExpired: activeOrEnded.status === 'EXPIRED',
      };
    }
  }

  return {
    planCode: user.subscriptionPlan || 'FREE',
    status: user.subscriptionStatus || 'ACTIVE',
    subscription: activeOrEnded,
    isExpired: user.subscriptionStatus === 'EXPIRED',
  };
}

export async function getUserEntitlements(
  user: Pick<UserDTO, 'id' | 'subscriptionPlan' | 'subscriptionStatus'>
): Promise<UserEntitlements> {
  const monthPrefix = getCurrentMonthPrefix();
  const [resolved, docs, analyses, chatMessages] = await Promise.all([
    resolveUserActiveSubscription(user),
    db.findAll('documents', (d) => d.ownerId === user.id && d.createdAt.startsWith(monthPrefix)),
    db.findAll('analyses', (a) => a.ownerId === user.id && a.createdAt.startsWith(monthPrefix)),
    db.findAll(
      'chatMessages',
      (m) => m.userId === user.id && m.role === 'user' && m.createdAt.startsWith(monthPrefix)
    ),
  ]);

  const plan = getPlanDefinition(resolved.planCode);
  const documentsThisMonth = docs.length;
  const analysesThisMonth = analyses.length;
  const assistantMessagesThisMonth = chatMessages.length;

  return {
    planCode: plan.code,
    planName: plan.name,
    status: resolved.status,
    isPaid: plan.code !== 'FREE',
    isExpired: resolved.isExpired,
    cancelAtPeriodEnd: Boolean(resolved.subscription?.cancelAtPeriodEnd),
    currentPeriodEnd: resolved.subscription?.currentPeriodEnd ?? null,
    limits: plan.limits,
    usage: {
      documentsThisMonth,
      analysesThisMonth,
      assistantMessagesThisMonth,
    },
    remaining: {
      documents: Math.max(0, plan.limits.maxDocumentsPerMonth - documentsThisMonth),
      analyses: Math.max(0, plan.limits.maxAnalysesPerMonth - analysesThisMonth),
      assistantMessages: Math.max(0, plan.limits.maxAssistantMessagesPerMonth - assistantMessagesThisMonth),
    },
  };
}

export async function assertCanUploadDocument(
  user: Pick<UserDTO, 'id' | 'subscriptionPlan' | 'subscriptionStatus'>,
  sizeBytes?: number
): Promise<EntitlementDecision> {
  const entitlements = await getUserEntitlements(user);
  if (sizeBytes !== undefined && sizeBytes > entitlements.limits.maxFileSizeMb * 1024 * 1024) {
    return {
      allowed: false,
      status: 413,
      errorCode: 'PLAN_FILE_SIZE_LIMIT_EXCEEDED',
      error: `Your ${entitlements.planName} plan supports files up to ${entitlements.limits.maxFileSizeMb} MB. Upgrade to Pro Monthly or Enterprise Annual for larger contracts.`,
      upgradeRequired: true,
      entitlements,
    };
  }
  if (entitlements.usage.documentsThisMonth >= entitlements.limits.maxDocumentsPerMonth) {
    return {
      allowed: false,
      status: 402,
      errorCode: 'PLAN_DOCUMENT_QUOTA_EXCEEDED',
      error: `Monthly document limit (${entitlements.limits.maxDocumentsPerMonth}) reached on your ${entitlements.planName} plan. Upgrade to continue uploading contracts.`,
      upgradeRequired: true,
      entitlements,
    };
  }
  return { allowed: true, entitlements };
}

export async function assertCanRunAnalysis(
  user: Pick<UserDTO, 'id' | 'subscriptionPlan' | 'subscriptionStatus'>
): Promise<EntitlementDecision> {
  const entitlements = await getUserEntitlements(user);
  if (entitlements.usage.analysesThisMonth >= entitlements.limits.maxAnalysesPerMonth) {
    return {
      allowed: false,
      status: 402,
      errorCode: 'PLAN_ANALYSIS_QUOTA_EXCEEDED',
      error: `Monthly AI contract analysis quota (${entitlements.limits.maxAnalysesPerMonth}) reached on your ${entitlements.planName} plan. Upgrade to run additional analyses.`,
      upgradeRequired: true,
      entitlements,
    };
  }
  return { allowed: true, entitlements };
}

export async function assertCanUseAssistant(
  user: Pick<UserDTO, 'id' | 'subscriptionPlan' | 'subscriptionStatus'>,
  options?: { multiContract?: boolean }
): Promise<EntitlementDecision> {
  const entitlements = await getUserEntitlements(user);
  if (options?.multiContract && !entitlements.limits.allowMultiContractAssistant) {
    return {
      allowed: false,
      status: 402,
      errorCode: 'FEATURE_UPGRADE_REQUIRED',
      error: `Multi-contract portfolio RAG sessions require a Pro Monthly (₹1,499/mo) or Enterprise Annual (₹14,390/yr) subscription.`,
      upgradeRequired: true,
      entitlements,
    };
  }
  if (entitlements.usage.assistantMessagesThisMonth >= entitlements.limits.maxAssistantMessagesPerMonth) {
    return {
      allowed: false,
      status: 402,
      errorCode: 'PLAN_ASSISTANT_QUOTA_EXCEEDED',
      error: `Monthly AI Assistant message quota (${entitlements.limits.maxAssistantMessagesPerMonth}) reached on your ${entitlements.planName} plan. Upgrade to continue.`,
      upgradeRequired: true,
      entitlements,
    };
  }
  return { allowed: true, entitlements };
}

export async function assertFeatureAllowed(
  user: Pick<UserDTO, 'id' | 'subscriptionPlan' | 'subscriptionStatus'>,
  feature: EntitlementFeature
): Promise<EntitlementDecision> {
  const entitlements = await getUserEntitlements(user);
  const { limits } = entitlements;

  const allowedMap: Record<EntitlementFeature, boolean> = {
    advanced_nlp: limits.allowAdvancedNlp,
    multilingual_analysis: limits.allowMultilingualAnalysis,
    multilingual_translation: limits.allowMultilingualTranslation,
    multi_contract_assistant: limits.allowMultiContractAssistant,
    verification_center: limits.allowVerificationCenter,
    model_comparison: limits.allowModelComparison,
    report_export: limits.allowReportExport,
  };

  if (!allowedMap[feature]) {
    return {
      allowed: false,
      status: 402,
      errorCode: 'FEATURE_UPGRADE_REQUIRED',
      error: `This capability (${feature.replace(/_/g, ' ')}) requires Pro Monthly (₹1,499/mo) or Enterprise Annual (₹14,390/yr).`,
      upgradeRequired: true,
      entitlements,
    };
  }

  return { allowed: true, entitlements };
}
