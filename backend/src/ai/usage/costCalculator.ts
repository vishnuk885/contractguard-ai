import {
  CostSource,
  PricingModelConfig,
  ProviderId,
  UsageCategory,
} from '../../../../shared/types.ts';
import { getPricingForModel } from './pricingConfig.ts';

export interface ComputedCostResult {
  actualCostUsd: number | null;
  estimatedCostUsd: number | null;
  effectiveCostUsd: number | null;
  costSource: CostSource;
}

export function classifyUsageCategory(params: {
  role: 'PRIMARY' | 'VERIFIER' | 'ADJUDICATOR' | 'COMPARE' | 'EVAL';
  operation: string;
}): UsageCategory {
  const op = typeof params.operation === 'string' ? params.operation : '';
  if (params.role === 'EVAL' || op.startsWith('eval_')) {
    return 'EVALUATION';
  }
  if (params.role === 'COMPARE' || op.startsWith('compare')) {
    return 'COMPARISON';
  }
  if (params.role === 'ADJUDICATOR' || op.includes('third_model')) {
    return 'THIRD_MODEL_VERIFICATION';
  }
  if (params.role === 'VERIFIER' || op.includes('verification')) {
    return 'INDEPENDENT_VERIFICATION';
  }
  if (
    params.operation === 'document_processing' ||
    params.operation === 'completeness_screening' ||
    params.operation === 'contract_classification'
  ) {
    return 'DOCUMENT_PROCESSING';
  }
  return 'PRIMARY_ANALYSIS';
}

/**
 * Computes actual or estimated cost cleanly without double-counting.
 * If provider returns actual cost (e.g., OpenRouter usage.cost), costSource='ACTUAL' and actualCostUsd is recorded.
 * Otherwise costSource='ESTIMATED' using configured token rates from pricingConfig.
 */
export function computeExecutionCost(params: {
  provider: ProviderId;
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
  providerReportedCostUsd?: number | null;
  pricingOverrides?: PricingModelConfig[];
}): ComputedCostResult {
  if (
    typeof params.providerReportedCostUsd === 'number' &&
    Number.isFinite(params.providerReportedCostUsd) &&
    params.providerReportedCostUsd >= 0
  ) {
    const actual = Number(params.providerReportedCostUsd.toFixed(6));
    return {
      actualCostUsd: actual,
      estimatedCostUsd: null,
      effectiveCostUsd: actual,
      costSource: 'ACTUAL',
    };
  }

  const pricing = getPricingForModel(params.provider, params.model, params.pricingOverrides);
  if (
    !pricing ||
    !pricing.pricingKnown ||
    pricing.inputCostPer1MTokensUsd === null ||
    pricing.outputCostPer1MTokensUsd === null ||
    params.inputTokens === null ||
    params.outputTokens === null
  ) {
    return {
      actualCostUsd: null,
      estimatedCostUsd: null,
      effectiveCostUsd: null,
      costSource: 'UNKNOWN',
    };
  }

  const estimated = Number(
    (
      (params.inputTokens / 1_000_000) * pricing.inputCostPer1MTokensUsd +
      (params.outputTokens / 1_000_000) * pricing.outputCostPer1MTokensUsd
    ).toFixed(6)
  );

  return {
    actualCostUsd: null,
    estimatedCostUsd: estimated,
    effectiveCostUsd: estimated,
    costSource: 'ESTIMATED',
  };
}
