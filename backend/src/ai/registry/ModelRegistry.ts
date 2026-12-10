import { db } from '../../db/store.ts';
import { ComplexityLevel, ModelMetadata, ProviderHealthStatus, ProviderId } from '../../../../shared/types.ts';
import {
  getActiveGeminiModel,
  getActiveGroqModel,
  getActiveOllamaModel,
  getActiveOpenRouterModel,
  getPricingForModel,
} from '../usage/pricingConfig.ts';

export const PRICING_VERSION = '2026-12-v2';

interface BaseModelDef {
  provider: ProviderId;
  modelId: string;
  displayName: string;
  family: string;
  routingLevel: ComplexityLevel | null;
  contextWindow: number;
  maxOutputTokens: number;
  capabilities: string[];
  roleSuitability: Array<'PRIMARY' | 'VERIFIER' | 'ADJUDICATOR'>;
  privacyClassification: 'CLOUD_API' | 'SELF_HOSTED_LOCAL';
  pricingKnown: boolean;
  inputCostPer1MTokensUsd: number | null;
  outputCostPer1MTokensUsd: number | null;
}

function getBaseModels(modelOverrides?: Partial<Record<ProviderId, string>>): BaseModelDef[] {
  const groqModel = modelOverrides?.groq?.trim() || getActiveGroqModel();
  const geminiModel = modelOverrides?.gemini?.trim() || getActiveGeminiModel();
  const openrouterModel = modelOverrides?.openrouter?.trim() || getActiveOpenRouterModel();
  const ollamaModel = modelOverrides?.ollama?.trim() || getActiveOllamaModel();

  return [
    {
      provider: 'groq',
      modelId: groqModel,
      displayName: groqModel === 'openai/gpt-oss-120b' ? 'OpenAI GPT-OSS-120B (Groq)' : `Groq (${groqModel})`,
      family: 'OpenAI',
      routingLevel: 'LOW',
      contextWindow: 128000,
      maxOutputTokens: 32768,
      capabilities: ['structured_json', 'fast_inference', 'low_complexity_primary', 'mutual_fallback'],
      roleSuitability: ['PRIMARY'],
      privacyClassification: 'CLOUD_API',
      pricingKnown: true,
      inputCostPer1MTokensUsd: 0.59,
      outputCostPer1MTokensUsd: 0.79,
    },
    {
      provider: 'gemini',
      modelId: geminiModel,
      displayName:
        geminiModel === 'gemini-2.5-flash'
          ? 'Gemini 2.5 Flash'
          : geminiModel === 'gemini-4-hydrogen'
            ? 'Gemini 4 Hydrogen'
            : `Gemini (${geminiModel})`,
      family: 'Gemini',
      routingLevel: 'HIGH',
      contextWindow: 1000000,
      maxOutputTokens: 65536,
      capabilities: ['structured_json', 'long_context', 'high_complexity_primary', 'reasoning', 'mutual_fallback'],
      roleSuitability: ['PRIMARY'],
      privacyClassification: 'CLOUD_API',
      pricingKnown: true,
      inputCostPer1MTokensUsd: 0.15,
      outputCostPer1MTokensUsd: 0.6,
    },
    {
      provider: 'openrouter',
      modelId: openrouterModel,
      displayName: openrouterModel === 'openai/gpt-4o-mini' ? 'OpenAI GPT-4o-mini (OpenRouter)' : `OpenRouter (${openrouterModel})`,
      family: 'OpenAI/OpenRouter',
      routingLevel: null,
      contextWindow: 128000,
      maxOutputTokens: 16384,
      capabilities: ['structured_json', 'independent_verification', 'cross_clause_reasoning', 'adjudication'],
      roleSuitability: ['VERIFIER', 'ADJUDICATOR'],
      privacyClassification: 'CLOUD_API',
      pricingKnown: true,
      inputCostPer1MTokensUsd: 0.15,
      outputCostPer1MTokensUsd: 0.6,
    },
    {
      provider: 'ollama',
      modelId: ollamaModel,
      displayName: 'Ollama Local Model',
      family: 'Llama-Local',
      routingLevel: null,
      contextWindow: 128000,
      maxOutputTokens: 8192,
      capabilities: ['structured_json', 'zero_egress_privacy', 'self_hosted'],
      roleSuitability: ['PRIMARY', 'VERIFIER'],
      privacyClassification: 'SELF_HOSTED_LOCAL',
      pricingKnown: true,
      inputCostPer1MTokensUsd: 0,
      outputCostPer1MTokensUsd: 0,
    },
  ];
}

export class ModelRegistry {
  static async listModels(
    configuredMap: Record<ProviderId, boolean>,
    healthMap?: Partial<Record<ProviderId, ProviderHealthStatus>>,
    modelOverrides?: Partial<Record<ProviderId, string>>
  ): Promise<ModelMetadata[]> {
    const [executions, persistedPricing] = await Promise.all([
      db.findAll('executions'),
      db.findAll('pricingConfigs').catch(() => []),
    ]);

    return getBaseModels(modelOverrides).map((m) => {
      const configured = configuredMap[m.provider];
      const pricing = getPricingForModel(m.provider, m.modelId, persistedPricing);

      const modelExecs = executions.filter(
        (e) => e.provider === m.provider && e.model === m.modelId && e.status === 'SUCCESS'
      );
      const avgLatencyMs =
        modelExecs.length > 0
          ? Math.round(modelExecs.reduce((acc, e) => acc + e.latencyMs, 0) / modelExecs.length)
          : null;

      const availability = !configured
        ? 'NOT_CONFIGURED'
        : healthMap?.[m.provider] || 'READY';

      return {
        ...m,
        pricingKnown: pricing ? pricing.pricingKnown : m.pricingKnown,
        inputCostPer1MTokensUsd: pricing ? pricing.inputCostPer1MTokensUsd : m.inputCostPer1MTokensUsd,
        outputCostPer1MTokensUsd: pricing ? pricing.outputCostPer1MTokensUsd : m.outputCostPer1MTokensUsd,
        configured,
        availability,
        avgLatencyMs,
      };
    });
  }

  static estimateCostUsd(
    model: Pick<BaseModelDef, 'pricingKnown' | 'inputCostPer1MTokensUsd' | 'outputCostPer1MTokensUsd'>,
    inputTokens: number | null,
    outputTokens: number | null
  ): number | null {
    if (
      !model.pricingKnown ||
      model.inputCostPer1MTokensUsd === null ||
      model.outputCostPer1MTokensUsd === null ||
      inputTokens === null ||
      outputTokens === null
    ) {
      return null;
    }
    const cost =
      (inputTokens / 1_000_000) * model.inputCostPer1MTokensUsd +
      (outputTokens / 1_000_000) * model.outputCostPer1MTokensUsd;
    return Number(cost.toFixed(6));
  }

  static findModelDef(provider: ProviderId, modelId: string): BaseModelDef | undefined {
    const baseModels = getBaseModels();
    return (
      baseModels.find((m) => m.provider === provider && m.modelId === modelId) ||
      baseModels.find((m) => m.provider === provider)
    );
  }
}
