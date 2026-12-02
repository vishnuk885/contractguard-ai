import {
  ComplexityLevel,
  ModelMetadata,
  ProviderId,
  RoutingMode,
  RoutingPolicy,
  SelectionMode,
} from '../../../../shared/types.ts';
import { env } from '../../config/env.ts';
import {
  FIXED_ROUTING_MODELS,
  INDEPENDENT_VERIFICATION_MODEL,
} from '../usage/pricingConfig.ts';
import { ModelRegistry } from '../registry/ModelRegistry.ts';

export { FIXED_ROUTING_MODELS, INDEPENDENT_VERIFICATION_MODEL };
export const ROUTING_POLICY_VERSION = '2026-12-two-model-v4';

export const AI_ANALYSIS_UNAVAILABLE_MESSAGE =
  'Contract analysis is temporarily unavailable because the configured AI providers could not process this request. Your document has been preserved. Please try again later.';

export interface RoutingSelection {
  primary: ModelMetadata | null;
  verifier: ModelMetadata | null;
  adjudicator: ModelMetadata | null;
  routingMode: RoutingMode;
  routingLevel: ComplexityLevel;
  complexityLevel: ComplexityLevel;
  complexityScore: number;
  recommendedProvider: ProviderId;
  recommendedModel: string;
  selectedPrimaryProvider: ProviderId | null;
  selectedPrimaryModel: string | null;
  userSelectedProvider: ProviderId | null;
  userSelectedModel: string | null;
  fallbackProvider: ProviderId | null;
  fallbackModel: string | null;
  preExecutionFallbackApplied: boolean;
  preExecutionFallbackReason: string | null;
  manualOverrideWarning: string | null;
  selectionReason: string;
  configurationError?: string | null;
  errorCode?: string | null;
  rejectedAlternatives: Array<{ provider: ProviderId; model: string; reason: string }>;
  estimatedTokens: number;
  estimatedCostUsd: number | null;
  routingPolicyVersion: string;
  routingTimestamp: string;
}

function getProviderLabel(provider: ProviderId): string {
  if (provider === 'groq') return 'Groq';
  if (provider === 'gemini') return 'Gemini';
  if (provider === 'openrouter') return 'OpenRouter';
  return 'Ollama';
}

export function getMutualFallbackTarget(provider: ProviderId): {
  provider: ProviderId;
  model: string;
} {
  if (provider === 'groq') {
    return {
      provider: 'gemini',
      model: process.env.GEMINI_MODEL?.trim() || env.GEMINI_MODEL || 'gemini-4-hydrogen',
    };
  }
  return {
    provider: 'groq',
    model: process.env.GROQ_MODEL?.trim() || env.GROQ_MODEL || 'openai/gpt-oss-120b',
  };
}

export class ModelRouter {
  static selectModelsForLevel(params: {
    models: ModelMetadata[];
    routingLevel: ComplexityLevel;
    complexityScore: number;
    selectionExplanation: string;
    estimatedInputTokens: number;
    expectedOutputTokens?: number;
    totalRequiredTokens?: number;
    mode: SelectionMode;
    fallbackEnabled?: boolean;
    manualPrimary?: { provider: ProviderId; model: string };
    manualVerifier?: { provider: ProviderId; model: string };
  }): RoutingSelection {
    const {
      models,
      routingLevel: rawLevel,
      complexityScore,
      selectionExplanation,
      estimatedInputTokens,
      expectedOutputTokens,
      totalRequiredTokens,
      mode,
      fallbackEnabled = env.AI_FALLBACK_ENABLED,
      manualPrimary,
      manualVerifier,
    } = params;

    // Normalize legacy MEDIUM complexity level to HIGH (only LOW 0-35 and HIGH 36-100 primary tiers exist)
    const routingLevel: ComplexityLevel = rawLevel === 'LOW' ? 'LOW' : 'HIGH';
    const routingMode: RoutingMode = mode === 'manual' ? 'MANUAL' : 'AUTO';
    const routingTimestamp = new Date().toISOString();

    const available = models.filter(
      (m) => m.configured && m.availability !== 'UNREACHABLE' && m.availability !== 'ERROR'
    );
    const primaryAvailable = available.filter(
      (m) => m.provider === 'groq' || m.provider === 'gemini' || m.provider === 'ollama'
    );
    const rejected: Array<{ provider: ProviderId; model: string; reason: string }> = [];

    for (const m of models) {
      if (!m.configured) {
        rejected.push({ provider: m.provider, model: m.modelId, reason: 'Provider not configured' });
      } else if (m.availability === 'UNREACHABLE' || m.availability === 'ERROR') {
        rejected.push({
          provider: m.provider,
          model: m.modelId,
          reason: `Provider status ${m.availability}`,
        });
      }
    }

    const recommendedSpec = FIXED_ROUTING_MODELS[routingLevel];
    const recommendedProvider = recommendedSpec.provider;
    const recommendedModel =
      recommendedProvider === 'groq'
        ? process.env.GROQ_MODEL?.trim() || recommendedSpec.model
        : process.env.GEMINI_MODEL?.trim() || recommendedSpec.model;

    let selectedPrimaryProvider: ProviderId | null = recommendedProvider;
    let selectedPrimaryModel: string | null = recommendedModel;
    let userSelectedProvider: ProviderId | null = null;
    let userSelectedModel: string | null = null;
    let manualOverrideWarning: string | null = null;

    let primary: ModelMetadata | undefined;
    let configurationError: string | null = null;
    let errorCode: string | null = null;
    let preExecutionFallbackApplied = false;
    let preExecutionFallbackReason: string | null = null;

    if (routingMode === 'MANUAL' && manualPrimary) {
      if (manualPrimary.provider === 'openrouter') {
        configurationError =
          'OpenRouter is reserved exclusively for independent verification and cannot be selected as a primary analysis model.';
        errorCode = 'INVALID_PRIMARY_MODEL';
        rejected.push({
          provider: 'openrouter',
          model: manualPrimary.model,
          reason: 'OpenRouter is verification-only and cannot act as primary.',
        });
      } else {
        userSelectedProvider = manualPrimary.provider;
        userSelectedModel = manualPrimary.model;
        selectedPrimaryProvider = manualPrimary.provider;
        selectedPrimaryModel = manualPrimary.model;

        if (manualPrimary.provider !== recommendedProvider) {
          manualOverrideWarning = `Manual routing is active. You selected ${getProviderLabel(
            manualPrimary.provider
          )} even though this contract was classified as ${routingLevel} complexity.`;
        }

        primary = primaryAvailable.find(
          (m) => m.provider === manualPrimary.provider && m.modelId === manualPrimary.model
        );
        if (!primary) {
          const providerAvailable = primaryAvailable.find(
            (m) => m.provider === manualPrimary.provider
          );
          if (providerAvailable) {
            primary = { ...providerAvailable, modelId: manualPrimary.model };
          } else if (fallbackEnabled) {
            const mutual = getMutualFallbackTarget(manualPrimary.provider);
            const fallbackReady = primaryAvailable.find((m) => m.provider === mutual.provider);
            if (fallbackReady) {
              primary = { ...fallbackReady, modelId: mutual.model };
              preExecutionFallbackApplied = true;
              preExecutionFallbackReason = `User-selected primary (${manualPrimary.provider}:${manualPrimary.model}) is unavailable; automatic fallback routed to ${mutual.provider}:${mutual.model}.`;
              rejected.push({
                provider: manualPrimary.provider,
                model: manualPrimary.model,
                reason: preExecutionFallbackReason,
              });
            } else {
              configurationError = AI_ANALYSIS_UNAVAILABLE_MESSAGE;
              errorCode = 'AI_ANALYSIS_UNAVAILABLE';
            }
          } else {
            configurationError = `Selected manual provider "${manualPrimary.provider}" (${manualPrimary.model}) is not configured or unavailable, and automatic fallback is disabled.`;
            errorCode = 'PRIMARY_PROVIDER_UNAVAILABLE';
          }
        }
      }
    } else {
      const targetModelExact = primaryAvailable.find(
        (m) => m.provider === recommendedProvider && m.modelId === recommendedModel
      );
      const targetProviderMatch = primaryAvailable.find((m) => m.provider === recommendedProvider);

      if (targetModelExact) {
        primary = targetModelExact;
      } else if (targetProviderMatch) {
        primary = {
          ...targetProviderMatch,
          modelId: recommendedModel,
        };
      } else if (fallbackEnabled) {
        const mutual = getMutualFallbackTarget(recommendedProvider);
        const fallbackReady = primaryAvailable.find((m) => m.provider === mutual.provider);
        if (fallbackReady) {
          primary = { ...fallbackReady, modelId: mutual.model };
          preExecutionFallbackApplied = true;
          preExecutionFallbackReason = `Complexity level ${routingLevel} primary (${recommendedProvider}:${recommendedModel}) is unavailable; automatic fallback routed to ${mutual.provider}:${mutual.model}.`;
          rejected.push({
            provider: recommendedProvider,
            model: recommendedModel,
            reason: preExecutionFallbackReason,
          });
        } else {
          configurationError = AI_ANALYSIS_UNAVAILABLE_MESSAGE;
          errorCode = 'AI_ANALYSIS_UNAVAILABLE';
        }
      } else {
        const rawTarget = models.find((m) => m.provider === recommendedProvider);
        const targetState = rawTarget ? rawTarget.availability : 'NOT_CONFIGURED';
        configurationError = `Complexity level ${routingLevel} requires ${recommendedProvider} (${recommendedModel}), which is currently ${targetState}, and automatic fallback is disabled (AI_FALLBACK_ENABLED=false).`;
        errorCode = 'PRIMARY_PROVIDER_UNAVAILABLE';
        rejected.push({
          provider: recommendedProvider,
          model: recommendedModel,
          reason: `Required tier target ${targetState}; fallback disabled`,
        });
      }
    }

    const effectivePrimaryProvider = selectedPrimaryProvider || primary?.provider || recommendedProvider;
    const mutualFallback = getMutualFallbackTarget(effectivePrimaryProvider);
    const fallbackProvider = mutualFallback.provider;
    const fallbackModel = mutualFallback.model;

    for (const alt of available) {
      if (alt.provider === 'openrouter') {
        rejected.push({
          provider: alt.provider,
          model: alt.modelId,
          reason: 'OpenRouter is reserved strictly for independent verification.',
        });
      } else if (primary && (alt.provider !== primary.provider || alt.modelId !== primary.modelId)) {
        rejected.push({
          provider: alt.provider,
          model: alt.modelId,
          reason: `Single-primary policy assigned ${routingLevel} (${routingMode}) to ${primary.provider}:${primary.modelId}`,
        });
      }
    }

    // Independent Verifier MUST be OpenRouter GPT-4o-mini when available (unless manually overridden in internal tests)
    let verifier: ModelMetadata | null = null;
    if (mode === 'manual' && manualVerifier) {
      verifier =
        available.find(
          (m) => m.provider === manualVerifier.provider && m.modelId === manualVerifier.model
        ) || null;
    }

    if (!verifier) {
      const openrouterModel = available.find((m) => m.provider === 'openrouter');
      if (openrouterModel && primary && openrouterModel.provider !== primary.provider) {
        verifier = openrouterModel;
      }
    }

    // Adjudicator on major disagreement (uses remaining configured non-primary, non-verifier provider)
    const adjudicator =
      primary && verifier
        ? available.find((m) => m.provider !== primary!.provider && m.provider !== verifier!.provider) || null
        : null;

    const estOutput = expectedOutputTokens ?? Math.min(4000, Math.ceil(estimatedInputTokens * 0.35));
    const estCost = primary
      ? ModelRegistry.estimateCostUsd(primary, estimatedInputTokens, estOutput)
      : null;

    const activeReason = configurationError
      ? configurationError
      : preExecutionFallbackReason
        ? preExecutionFallbackReason
        : routingMode === 'MANUAL' && userSelectedProvider
          ? `Routing Mode: MANUAL · Complexity Score: ${complexityScore}/100 (${routingLevel}) · Recommended: ${recommendedProvider}:${recommendedModel} · User-Selected Primary: ${userSelectedProvider}:${userSelectedModel} · Fallback: ${fallbackProvider}:${fallbackModel}.${manualOverrideWarning ? ` ${manualOverrideWarning}` : ''}`
          : selectionExplanation;

    return {
      primary: primary ?? null,
      verifier: verifier ?? null,
      adjudicator: adjudicator ?? null,
      routingMode,
      routingLevel,
      complexityLevel: routingLevel,
      complexityScore,
      recommendedProvider,
      recommendedModel,
      selectedPrimaryProvider,
      selectedPrimaryModel,
      userSelectedProvider,
      userSelectedModel,
      fallbackProvider,
      fallbackModel,
      preExecutionFallbackApplied,
      preExecutionFallbackReason,
      manualOverrideWarning,
      selectionReason: activeReason,
      configurationError,
      errorCode,
      rejectedAlternatives: rejected,
      estimatedTokens: totalRequiredTokens ?? estimatedInputTokens + estOutput,
      estimatedCostUsd: estCost,
      routingPolicyVersion: ROUTING_POLICY_VERSION,
      routingTimestamp,
    };
  }

  static selectModels(params: {
    models: ModelMetadata[];
    policy: RoutingPolicy;
    mode: SelectionMode;
    estimatedInputTokens: number;
    fallbackEnabled?: boolean;
    manualPrimary?: { provider: ProviderId; model: string };
    manualVerifier?: { provider: ProviderId; model: string };
  }): RoutingSelection {
    let mode = params.mode;
    let manualPrimary = params.manualPrimary;
    if (params.policy === 'privacy_optimized') {
      const ollamaModel = params.models.find(
        (m) =>
          m.provider === 'ollama' &&
          m.configured &&
          m.availability !== 'UNREACHABLE' &&
          m.availability !== 'ERROR'
      );
      if (ollamaModel) {
        mode = 'manual';
        manualPrimary = { provider: 'ollama', model: ollamaModel.modelId };
      }
    }
    const defaultLevel: ComplexityLevel = params.estimatedInputTokens > 5000 ? 'HIGH' : 'LOW';
    const fixed = FIXED_ROUTING_MODELS[defaultLevel];
    return this.selectModelsForLevel({
      models: params.models,
      routingLevel: defaultLevel,
      complexityScore: defaultLevel === 'HIGH' ? 65 : 20,
      selectionExplanation:
        params.policy === 'privacy_optimized'
          ? 'Privacy-optimized routing policy selected local self-hosted Ollama provider.'
          : `Automatic routing selection for ${defaultLevel} complexity (${fixed.provider}:${fixed.model}).`,
      estimatedInputTokens: params.estimatedInputTokens,
      mode,
      fallbackEnabled: params.fallbackEnabled,
      manualPrimary,
      manualVerifier: params.manualVerifier,
    });
  }
}
