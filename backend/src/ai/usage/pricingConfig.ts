import { env } from '../../config/env.ts';
import { ComplexityLevel, PricingModelConfig, ProviderId } from '../../../../shared/types.ts';

export const FIXED_ROUTING_MODELS: Record<
  ComplexityLevel,
  {
    provider: ProviderId;
    model: string;
    label: string;
    rationale: string;
    fallbackProvider: ProviderId;
    fallbackModel: string;
  }
> = {
  LOW: {
    provider: 'groq',
    model: env.GROQ_MODEL || 'openai/gpt-oss-120b',
    label: 'Primary Model 1 — Low Complexity (Groq)',
    rationale:
      'Low contract complexity (0–35). Routed to Groq OpenAI GPT-OSS-120B for fast, structured, cost-efficient analysis.',
    fallbackProvider: 'gemini',
    fallbackModel: env.GEMINI_MODEL || 'gemini-4-hydrogen',
  },
  HIGH: {
    provider: 'gemini',
    model: env.GEMINI_MODEL || 'gemini-4-hydrogen',
    label: 'Primary Model 2 — High Complexity (Gemini)',
    rationale:
      'High contract complexity (36–100). Routed to Google Gemini 4 Hydrogen for deep legal reasoning, large context, and multi-clause synthesis.',
    fallbackProvider: 'groq',
    fallbackModel: env.GROQ_MODEL || 'openai/gpt-oss-120b',
  },
  MEDIUM: {
    provider: 'gemini',
    model: env.GEMINI_MODEL || 'gemini-4-hydrogen',
    label: 'Primary Model 2 — High Complexity (Gemini)',
    rationale:
      'Moderate-to-high contract complexity (36–100). Routed to Google Gemini 4 Hydrogen for deep legal reasoning and large context.',
    fallbackProvider: 'groq',
    fallbackModel: env.GROQ_MODEL || 'openai/gpt-oss-120b',
  },
};

export const INDEPENDENT_VERIFICATION_MODEL = {
  provider: 'openrouter' as ProviderId,
  model: env.OPENROUTER_MODEL || 'openai/gpt-4o-mini',
  label: 'Independent Verification Model (OpenRouter)',
  rationale:
    'Dedicated independent verification performed via OpenRouter OpenAI GPT-4o-mini to cross-check extracted terms, risk findings, and quotes.',
};

const DEFAULT_PRICING_ENTRIES: PricingModelConfig[] = [
  {
    id: 'pricing-groq-openai-gpt-oss-120b',
    provider: 'groq',
    modelId: env.GROQ_MODEL || 'openai/gpt-oss-120b',
    displayName: 'OpenAI GPT-OSS-120B (Groq)',
    routingLevel: 'LOW',
    pricingKnown: true,
    inputCostPer1MTokensUsd: 0.59,
    outputCostPer1MTokensUsd: 0.79,
    notes: 'Primary Model 1 for LOW complexity contracts (0–35).',
    updatedBy: 'system',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'pricing-gemini-4-hydrogen',
    provider: 'gemini',
    modelId: env.GEMINI_MODEL || 'gemini-4-hydrogen',
    displayName: 'Gemini 4 Hydrogen',
    routingLevel: 'HIGH',
    pricingKnown: true,
    inputCostPer1MTokensUsd: 0.15,
    outputCostPer1MTokensUsd: 0.6,
    notes: 'Primary Model 2 for HIGH complexity contracts (36–100).',
    updatedBy: 'system',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'pricing-openrouter-openai-gpt-4o-mini',
    provider: 'openrouter',
    modelId: env.OPENROUTER_MODEL || 'openai/gpt-4o-mini',
    displayName: 'OpenAI GPT-4o-mini (OpenRouter)',
    routingLevel: null,
    pricingKnown: true,
    inputCostPer1MTokensUsd: 0.15,
    outputCostPer1MTokensUsd: 0.6,
    notes: 'Dedicated Independent Verification Model.',
    updatedBy: 'system',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'pricing-ollama-local',
    provider: 'ollama',
    modelId: env.OLLAMA_MODEL || 'llama3.1:8b',
    displayName: 'Ollama Local Model',
    routingLevel: null,
    pricingKnown: true,
    inputCostPer1MTokensUsd: 0,
    outputCostPer1MTokensUsd: 0,
    notes: 'Self-hosted inference ($0 external API fee).',
    updatedBy: 'system',
    updatedAt: new Date().toISOString(),
  },
];

// In-memory runtime overlay backed cleanly by DB persistence when initialized
const runtimePricingMap = new Map<string, PricingModelConfig>(
  DEFAULT_PRICING_ENTRIES.map((p) => [`${p.provider}:${p.modelId}`, structuredClone(p)])
);

export function getDefaultPricingEntries(): PricingModelConfig[] {
  return DEFAULT_PRICING_ENTRIES.map((p) => structuredClone(p));
}

export function getPricingForModel(
  provider: ProviderId,
  modelId: string,
  persistedOverrides?: PricingModelConfig[]
): PricingModelConfig | null {
  const key = `${provider}:${modelId}`;
  if (persistedOverrides && persistedOverrides.length > 0) {
    const exact = persistedOverrides.find((p) => p.provider === provider && p.modelId === modelId);
    if (exact) return exact;
  }
  if (runtimePricingMap.has(key)) {
    return runtimePricingMap.get(key)!;
  }
  const byProvider = Array.from(runtimePricingMap.values()).find((p) => p.provider === provider);
  return byProvider ?? null;
}

export function listAllPricingConfigs(persistedOverrides?: PricingModelConfig[]): PricingModelConfig[] {
  const merged = new Map<string, PricingModelConfig>();
  for (const base of DEFAULT_PRICING_ENTRIES) {
    merged.set(`${base.provider}:${base.modelId}`, structuredClone(base));
  }
  for (const [k, v] of runtimePricingMap.entries()) {
    merged.set(k, structuredClone(v));
  }
  if (persistedOverrides) {
    for (const ov of persistedOverrides) {
      merged.set(`${ov.provider}:${ov.modelId}`, structuredClone(ov));
    }
  }
  return Array.from(merged.values());
}

export function setRuntimePricingEntry(entry: PricingModelConfig): void {
  runtimePricingMap.set(`${entry.provider}:${entry.modelId}`, structuredClone(entry));
}

export function resetRuntimePricing(): void {
  runtimePricingMap.clear();
  for (const p of DEFAULT_PRICING_ENTRIES) {
    runtimePricingMap.set(`${p.provider}:${p.modelId}`, structuredClone(p));
  }
}
