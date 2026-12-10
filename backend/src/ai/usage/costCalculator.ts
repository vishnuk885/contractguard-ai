import {
  CostSource,
  PricingModelConfig,
  ProviderId,
  UsageCategory,
} from '../../../../shared/types.ts';
import { getPricingForModel } from './pricingConfig.ts';

export const DEFAULT_FX_USD_TO_INR = Number(process.env.FX_USD_TO_INR || 85) || 85;

export interface ComputedCostResult {
  actualCostUsd: number | null;
  estimatedCostUsd: number | null;
  effectiveCostUsd: number | null;
  actualCostInr: number | null;
  estimatedCostInr: number | null;
  effectiveCostInr: number | null;
  costSource: CostSource;
  pricingSnapshot: {
    inputCostPer1MTokensUsd: number | null;
    outputCostPer1MTokensUsd: number | null;
    fxUsdToInr: number;
  };
}

export function classifyUsageCategory(params: {
  role: 'PRIMARY' | 'VERIFIER' | 'ADJUDICATOR' | 'COMPARE' | 'EVAL';
  operation: string;
}): UsageCategory {
  const op = typeof params.operation === 'string' ? params.operation : '';
  if (params.role === 'EVAL' || op.startsWith('eval_')) {
    return 'EVALUATION';
  }
  if (op.includes('assistant')) {
    return 'ASSISTANT_CHAT';
  }
  if (op.startsWith('translate_')) {
    return 'TRANSLATION';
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
    op === 'document_processing' ||
    op === 'completeness_screening' ||
    op === 'contract_classification'
  ) {
    return 'DOCUMENT_PROCESSING';
  }
  return 'PRIMARY_ANALYSIS';
}

/**
 * Computes actual or estimated cost cleanly without double-counting.
 * If provider returns actual cost (e.g., OpenRouter usage.cost), costSource='ACTUAL' and actualCostUsd is recorded.
 * Otherwise costSource='ESTIMATED' using configured token rates from pricingConfig.
 * Ollama local inference stays strictly $0 / ₹0.
 */
export function computeExecutionCost(params: {
  provider: ProviderId;
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
  estimatedInputTokens?: number | null;
  estimatedOutputTokens?: number | null;
  providerReportedCostUsd?: number | null;
  pricingOverrides?: PricingModelConfig[];
}): ComputedCostResult {
  const pricing = getPricingForModel(params.provider, params.model, params.pricingOverrides);
  const fx = DEFAULT_FX_USD_TO_INR;
  const pricingSnapshot = {
    inputCostPer1MTokensUsd: pricing?.inputCostPer1MTokensUsd ?? null,
    outputCostPer1MTokensUsd: pricing?.outputCostPer1MTokensUsd ?? null,
    fxUsdToInr: fx,
  };

  if (
    typeof params.providerReportedCostUsd === 'number' &&
    Number.isFinite(params.providerReportedCostUsd) &&
    params.providerReportedCostUsd >= 0
  ) {
    const actual = Number(params.providerReportedCostUsd.toFixed(6));
    const actualInr = Number((actual * fx).toFixed(4));
    return {
      actualCostUsd: actual,
      estimatedCostUsd: null,
      effectiveCostUsd: actual,
      actualCostInr: actualInr,
      estimatedCostInr: null,
      effectiveCostInr: actualInr,
      costSource: 'ACTUAL',
      pricingSnapshot,
    };
  }

  if (params.provider === 'ollama') {
    return {
      actualCostUsd: null,
      estimatedCostUsd: 0,
      effectiveCostUsd: 0,
      actualCostInr: null,
      estimatedCostInr: 0,
      effectiveCostInr: 0,
      costSource: 'ESTIMATED',
      pricingSnapshot,
    };
  }

  const effIn = params.inputTokens ?? params.estimatedInputTokens ?? null;
  const effOut = params.outputTokens ?? params.estimatedOutputTokens ?? null;

  if (
    !pricing ||
    !pricing.pricingKnown ||
    pricing.inputCostPer1MTokensUsd === null ||
    pricing.outputCostPer1MTokensUsd === null ||
    effIn === null ||
    effOut === null
  ) {
    return {
      actualCostUsd: null,
      estimatedCostUsd: null,
      effectiveCostUsd: null,
      actualCostInr: null,
      estimatedCostInr: null,
      effectiveCostInr: null,
      costSource: 'UNKNOWN',
      pricingSnapshot,
    };
  }

  const estimated = Number(
    (
      (effIn / 1_000_000) * pricing.inputCostPer1MTokensUsd +
      (effOut / 1_000_000) * pricing.outputCostPer1MTokensUsd
    ).toFixed(6)
  );
  const estimatedInr = Number((estimated * fx).toFixed(4));

  return {
    actualCostUsd: null,
    estimatedCostUsd: estimated,
    effectiveCostUsd: estimated,
    actualCostInr: null,
    estimatedCostInr: estimatedInr,
    effectiveCostInr: estimatedInr,
    costSource: 'ESTIMATED',
    pricingSnapshot,
  };
}
