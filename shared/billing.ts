import { PlanDefinition, SubscriptionPlanCode } from './types.ts';

export const BILLING_CURRENCY = 'INR' as const;

export const MONTHLY_PLAN_INR = 1499;
export const YEARLY_PLAN_INR = 14390; // 20% savings vs 12 x 1499 = 17,988
const ANNUAL_EQUIVALENT_AT_MONTHLY = MONTHLY_PLAN_INR * 12;
const YEARLY_SAVINGS_INR = ANNUAL_EQUIVALENT_AT_MONTHLY - YEARLY_PLAN_INR;
const YEARLY_SAVINGS_PCT = Math.round((YEARLY_SAVINGS_INR / ANNUAL_EQUIVALENT_AT_MONTHLY) * 100);

export const SUBSCRIPTION_PLANS: Record<SubscriptionPlanCode, PlanDefinition> = {
  FREE: {
    code: 'FREE',
    name: 'Starter Free',
    tagline: 'Essential contract intake, single-document AI review & verification',
    currency: 'INR',
    priceInr: 0,
    pricePaise: 0,
    billingInterval: 'free',
    effectiveMonthlyInr: 0,
    savingsPercent: 0,
    savingsAmountInr: 0,
    limits: {
      maxDocumentsPerMonth: 15,
      maxAnalysesPerMonth: 20,
      maxFileSizeMb: 5,
      maxAssistantMessagesPerMonth: 35,
      allowAdvancedNlp: true,
      allowMultilingualAnalysis: true,
      allowMultilingualTranslation: false,
      allowMultiContractAssistant: false,
      allowVerificationCenter: true,
      allowModelComparison: false,
      allowReportExport: false,
    },
    features: [
      'Up to 15 contract uploads per month (max 5 MB each)',
      'Up to 20 AI contract analyses per month',
      'Automatic complexity routing + OpenRouter verification',
      'Core contextual legal NLP & readability diagnostics',
      'Single-contract AI Assistant (35 messages/month)',
    ],
  },
  MONTHLY: {
    code: 'MONTHLY',
    name: 'Pro Monthly',
    tagline: 'Full multilingual legal intelligence, portfolio RAG & compliance exports',
    currency: 'INR',
    priceInr: MONTHLY_PLAN_INR,
    pricePaise: MONTHLY_PLAN_INR * 100,
    billingInterval: 'month',
    effectiveMonthlyInr: MONTHLY_PLAN_INR,
    savingsPercent: 0,
    savingsAmountInr: 0,
    limits: {
      maxDocumentsPerMonth: 150,
      maxAnalysesPerMonth: 250,
      maxFileSizeMb: 25,
      maxAssistantMessagesPerMonth: 500,
      allowAdvancedNlp: true,
      allowMultilingualAnalysis: true,
      allowMultilingualTranslation: true,
      allowMultiContractAssistant: true,
      allowVerificationCenter: true,
      allowModelComparison: true,
      allowReportExport: true,
    },
    features: [
      'Up to 150 contract uploads per month (max 25 MB each)',
      'Up to 250 dual-verified AI analyses per month',
      '15-language contract analysis & side-by-side translation',
      'Multi-contract portfolio AI Assistant (500 messages/month)',
      'Model comparison workbench & JSON/CSV/Markdown/PDF exports',
    ],
  },
  YEARLY: {
    code: 'YEARLY',
    name: 'Enterprise Annual',
    tagline: `Maximum quotas across all 15 languages — save ${YEARLY_SAVINGS_PCT}% annually`,
    currency: 'INR',
    priceInr: YEARLY_PLAN_INR,
    pricePaise: YEARLY_PLAN_INR * 100,
    billingInterval: 'year',
    effectiveMonthlyInr: Math.round(YEARLY_PLAN_INR / 12),
    savingsPercent: YEARLY_SAVINGS_PCT,
    savingsAmountInr: YEARLY_SAVINGS_INR,
    limits: {
      maxDocumentsPerMonth: 1000,
      maxAnalysesPerMonth: 2000,
      maxFileSizeMb: 50,
      maxAssistantMessagesPerMonth: 5000,
      allowAdvancedNlp: true,
      allowMultilingualAnalysis: true,
      allowMultilingualTranslation: true,
      allowMultiContractAssistant: true,
      allowVerificationCenter: true,
      allowModelComparison: true,
      allowReportExport: true,
    },
    features: [
      'Up to 1,000 contract uploads per month (max 50 MB each)',
      'Up to 2,000 dual-verified AI analyses per month',
      `Save ₹${YEARLY_SAVINGS_INR.toLocaleString('en-IN')}/year (${YEARLY_SAVINGS_PCT}% off monthly billing)`,
      'Priority multi-contract portfolio AI Assistant (5,000 msgs/month)',
      'Full multilingual NLP, translation, model comparison & executive reports',
    ],
  },
};

export function getPlanDefinition(planCode: SubscriptionPlanCode): PlanDefinition {
  return SUBSCRIPTION_PLANS[planCode] ?? SUBSCRIPTION_PLANS.FREE;
}

export function listAllPlans(): PlanDefinition[] {
  return [SUBSCRIPTION_PLANS.FREE, SUBSCRIPTION_PLANS.MONTHLY, SUBSCRIPTION_PLANS.YEARLY];
}
