import { env } from '../../config/env.ts';
import { ComplexityLevel, PricingModelConfig, ProviderId } from '../../../../shared/types.ts';
import { normalizeGeminiModelId } from '../providers/GeminiProvider.ts';
import { normalizeGroqModelId } from '../providers/GroqProvider.ts';

export function getActiveGroqModel(): string {
  return normalizeGroqModelId(process.env.GROQ_MODEL?.trim() || env.GROQ_MODEL || 'openai/gpt-oss-120b');
}

export function getActiveGeminiModel(): string {
  return normalizeGeminiModelId(process.env.GEMINI_MODEL?.trim() || env.GEMINI_MODEL || 'gemini-2.5-flash');
}

export function getActiveOpenRouterModel(): string {
  return process.env.OPENROUTER_MODEL?.trim() || env.OPENROUTER_MODEL || 'openai/gpt-4o-mini';
}

export function getActiveOllamaModel(): string {
  return process.env.OLLAMA_MODEL?.trim() || env.OLLAMA_MODEL || 'llama3.1:8b';
}

export interface RoutingModelSpec {
  provider: ProviderId;
  model: string;
  label: string;
  rationale: string;
  fallbackProvider: ProviderId;
  fallbackModel: string;
}

export function getFixedRoutingModels(): Record<ComplexityLevel, RoutingModelSpec> {
  const groqModel = getActiveGroqModel();
  const geminiModel = getActiveGeminiModel();
  return {
    LOW: {
      provider: 'groq',
      model: groqModel,
      label: 'Primary Model 1 — Low Complexity (Groq)',
      rationale:
        'Low contract complexity (0–35). Routed to Groq for fast, structured, cost-efficient analysis.',
      fallbackProvider: 'gemini',
      fallbackModel: geminiModel,
    },
    HIGH: {
      provider: 'gemini',
      model: geminiModel,
      label: 'Primary Model 2 — High Complexity (Gemini)',
      rationale: `High contract complexity (36–100). Routed to Google Gemini (${geminiModel}) for deep legal reasoning, large context, and multi-clause synthesis.`,
      fallbackProvider: 'groq',
      fallbackModel: groqModel,
    },
    MEDIUM: {
      provider: 'gemini',
      model: geminiModel,
      label: 'Primary Model 2 — High Complexity (Gemini)',
      rationale: `Moderate-to-high contract complexity (36–100). Routed to Google Gemini (${geminiModel}) for deep legal reasoning and large context.`,
      fallbackProvider: 'groq',
      fallbackModel: groqModel,
    },
  };
}

export function getIndependentVerificationModel() {
  return {
    provider: 'openrouter' as ProviderId,
    model: getActiveOpenRouterModel(),
    label: 'Independent Verification Model (OpenRouter)',
    rationale:
      'Dedicated independent verification performed via OpenRouter to cross-check extracted terms, risk findings, and quotes.',
  };
}

function makeDynamicSpec(level: ComplexityLevel): RoutingModelSpec {
  const spec: RoutingModelSpec = {
    provider: level === 'LOW' ? 'groq' : 'gemini',
    model: '',
    label:
      level === 'LOW'
        ? 'Primary Model 1 — Low Complexity (Groq)'
        : 'Primary Model 2 — High Complexity (Gemini)',
    rationale:
      level === 'LOW'
        ? 'Low contract complexity (0–35). Routed to Groq for fast, structured, cost-efficient analysis.'
        : 'High contract complexity (36–100). Routed to Google Gemini for deep legal reasoning, large context, and multi-clause synthesis.',
    fallbackProvider: level === 'LOW' ? 'gemini' : 'groq',
    fallbackModel: '',
  };
  Object.defineProperty(spec, 'model', {
    enumerable: true,
    get: () => (level === 'LOW' ? getActiveGroqModel() : getActiveGeminiModel()),
  });
  Object.defineProperty(spec, 'fallbackModel', {
    enumerable: true,
    get: () => (level === 'LOW' ? getActiveGeminiModel() : getActiveGroqModel()),
  });
  return spec;
}

export const FIXED_ROUTING_MODELS: Record<ComplexityLevel, RoutingModelSpec> = {
  LOW: makeDynamicSpec('LOW'),
  HIGH: makeDynamicSpec('HIGH'),
  MEDIUM: makeDynamicSpec('MEDIUM'),
};

export const INDEPENDENT_VERIFICATION_MODEL: {
  provider: ProviderId;
  model: string;
  label: string;
  rationale: string;
} = (() => {
  const obj = {
    provider: 'openrouter' as ProviderId,
    model: '',
    label: 'Independent Verification Model (OpenRouter)',
    rationale:
      'Dedicated independent verification performed via OpenRouter to cross-check extracted terms, risk findings, and quotes.',
  };
  Object.defineProperty(obj, 'model', {
    enumerable: true,
    get: () => getActiveOpenRouterModel(),
  });
  return obj;
})();

function buildDefaultPricingEntries(): PricingModelConfig[] {
  const now = new Date().toISOString();
  const activeGemini = getActiveGeminiModel();
  const entries: PricingModelConfig[] = [
    {
      id: 'pricing-groq-openai-gpt-oss-120b',
      provider: 'groq',
      modelId: getActiveGroqModel(),
      displayName: 'OpenAI GPT-OSS-120B (Groq)',
      routingLevel: 'LOW',
      pricingKnown: true,
      inputCostPer1MTokensUsd: 0.59,
      outputCostPer1MTokensUsd: 0.79,
      notes: 'Primary Model 1 for LOW complexity contracts (0–35).',
      updatedBy: 'system',
      updatedAt: now,
    },
    {
      id: 'pricing-gemini-4-hydrogen',
      provider: 'gemini',
      modelId: 'gemini-4-hydrogen',
      displayName: 'Gemini 4 Hydrogen',
      routingLevel: 'HIGH',
      pricingKnown: true,
      inputCostPer1MTokensUsd: 0.15,
      outputCostPer1MTokensUsd: 0.6,
      notes: 'Default Primary Model 2 for HIGH complexity contracts (36–100).',
      updatedBy: 'system',
      updatedAt: now,
    },
    {
      id: 'pricing-gemini-2.5-flash',
      provider: 'gemini',
      modelId: 'gemini-2.5-flash',
      displayName: 'Gemini 2.5 Flash',
      routingLevel: 'HIGH',
      pricingKnown: true,
      inputCostPer1MTokensUsd: 0.15,
      outputCostPer1MTokensUsd: 0.6,
      notes: 'Runtime-configurable Gemini 2.5 Flash pricing.',
      updatedBy: 'system',
      updatedAt: now,
    },
    {
      id: 'pricing-gemini-2.5-flash-lite',
      provider: 'gemini',
      modelId: 'gemini-2.5-flash-lite',
      displayName: 'Gemini 2.5 Flash-Lite',
      routingLevel: 'HIGH',
      pricingKnown: true,
      inputCostPer1MTokensUsd: 0.1,
      outputCostPer1MTokensUsd: 0.4,
      notes: 'Runtime-configurable Gemini 2.5 Flash-Lite pricing.',
      updatedBy: 'system',
      updatedAt: now,
    },
    {
      id: 'pricing-gemini-2.5-pro',
      provider: 'gemini',
      modelId: 'gemini-2.5-pro',
      displayName: 'Gemini 2.5 Pro',
      routingLevel: 'HIGH',
      pricingKnown: true,
      inputCostPer1MTokensUsd: 1.25,
      outputCostPer1MTokensUsd: 10.0,
      notes: 'Runtime-configurable Gemini 2.5 Pro pricing.',
      updatedBy: 'system',
      updatedAt: now,
    },
    {
      id: 'pricing-openrouter-openai-gpt-4o-mini',
      provider: 'openrouter',
      modelId: getActiveOpenRouterModel(),
      displayName: 'OpenAI GPT-4o-mini (OpenRouter)',
      routingLevel: null,
      pricingKnown: true,
      inputCostPer1MTokensUsd: 0.15,
      outputCostPer1MTokensUsd: 0.6,
      notes: 'Dedicated Independent Verification Model.',
      updatedBy: 'system',
      updatedAt: now,
    },
    {
      id: 'pricing-ollama-local',
      provider: 'ollama',
      modelId: getActiveOllamaModel(),
      displayName: 'Ollama Local Model',
      routingLevel: null,
      pricingKnown: true,
      inputCostPer1MTokensUsd: 0,
      outputCostPer1MTokensUsd: 0,
      notes: 'Self-hosted inference ($0 external API fee).',
      updatedBy: 'system',
      updatedAt: now,
    },
  ];

  if (!entries.some((e) => e.provider === 'gemini' && e.modelId === activeGemini)) {
    entries.push({
      id: `pricing-gemini-${activeGemini.replace(/[^a-zA-Z0-9._-]/g, '-')}`,
      provider: 'gemini',
      modelId: activeGemini,
      displayName: `Gemini (${activeGemini})`,
      routingLevel: 'HIGH',
      pricingKnown: true,
      inputCostPer1MTokensUsd: 0.15,
      outputCostPer1MTokensUsd: 0.6,
      notes: 'Runtime-configured GEMINI_MODEL pricing.',
      updatedBy: 'system',
      updatedAt: now,
    });
  }

  return entries;
}

const runtimePricingMap = new Map<string, PricingModelConfig>();

function syncRuntimeDefaults() {
  for (const entry of buildDefaultPricingEntries()) {
    const key = `${entry.provider}:${entry.modelId}`;
    if (!runtimePricingMap.has(key)) {
      runtimePricingMap.set(key, structuredClone(entry));
    }
  }
}

syncRuntimeDefaults();

export function getDefaultPricingEntries(): PricingModelConfig[] {
  return buildDefaultPricingEntries().map((p) => structuredClone(p));
}

export function getPricingForModel(
  provider: ProviderId,
  modelId: string,
  persistedOverrides?: PricingModelConfig[]
): PricingModelConfig | null {
  syncRuntimeDefaults();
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
  syncRuntimeDefaults();
  const merged = new Map<string, PricingModelConfig>();
  for (const base of buildDefaultPricingEntries()) {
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
  for (const p of buildDefaultPricingEntries()) {
    runtimePricingMap.set(`${p.provider}:${p.modelId}`, structuredClone(p));
  }
}
