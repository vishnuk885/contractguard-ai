import crypto from 'crypto';
import { env } from '../../config/env.ts';
import { db } from '../../db/store.ts';
import { logger } from '../../utils/logger.ts';
import { FallbackEventDetails, ProviderHealthStatus, ProviderId } from '../../../../shared/types.ts';
import { GeminiProvider } from '../providers/GeminiProvider.ts';
import { GroqProvider } from '../providers/GroqProvider.ts';
import { OllamaProvider } from '../providers/OllamaProvider.ts';
import { OpenRouterProvider } from '../providers/OpenRouterProvider.ts';
import {
  AIProviderError,
  AIResponsePayload,
  ProviderAdapter,
} from '../providers/ProviderAdapter.ts';
import { PRICING_VERSION } from '../registry/ModelRegistry.ts';
import { classifyUsageCategory, computeExecutionCost } from '../usage/costCalculator.ts';

class ConcurrencySemaphore {
  private active = 0;
  private queue: Array<() => void> = [];

  constructor(private readonly maxConcurrent: number) {}

  async acquire(timeoutMs = 90000, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) {
      throw new AIProviderError({
        provider: 'gemini',
        message: 'LLM request aborted before acquiring concurrency slot',
        errorType: 'TIMEOUT',
        retryable: true,
      });
    }

    if (this.active < this.maxConcurrent) {
      this.active += 1;
      return;
    }

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
      };

      const onAbort = () => {
        if (settled) return;
        settled = true;
        const idx = this.queue.indexOf(onReady);
        if (idx >= 0) this.queue.splice(idx, 1);
        cleanup();
        reject(
          new AIProviderError({
            provider: 'gemini',
            message: 'LLM gateway queue wait aborted due to stage timeout',
            errorType: 'TIMEOUT',
            retryable: true,
          })
        );
      };

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        const idx = this.queue.indexOf(onReady);
        if (idx >= 0) this.queue.splice(idx, 1);
        cleanup();
        reject(
          new AIProviderError({
            provider: 'gemini',
            message: 'LLM gateway concurrency queue timed out',
            errorType: 'TIMEOUT',
            retryable: true,
          })
        );
      }, timeoutMs);

      const onReady = () => {
        if (settled) {
          const next = this.queue.shift();
          if (next) next();
          return;
        }
        settled = true;
        cleanup();
        this.active += 1;
        resolve();
      };

      signal?.addEventListener('abort', onAbort, { once: true });
      this.queue.push(onReady);
    });
  }

  release() {
    this.active = Math.max(0, this.active - 1);
    const next = this.queue.shift();
    if (next) next();
  }
}

export class AIGateway {
  private providers: Record<ProviderId, ProviderAdapter>;
  private semaphore: ConcurrencySemaphore;
  private cooldowns = new Map<
    ProviderId,
    { until: number; errorType: 'RATE_LIMIT' | 'QUOTA_EXCEEDED' }
  >();
  private cachedHealth = new Map<ProviderId, { status: ProviderHealthStatus; updatedAt: number }>();

  constructor() {
    this.providers = {
      gemini: new GeminiProvider(),
      groq: new GroqProvider(),
      openrouter: new OpenRouterProvider(),
      ollama: new OllamaProvider(),
    };
    this.semaphore = new ConcurrencySemaphore(env.MAX_LLM_CONCURRENCY);
    db.registerTestResetHook(() => this.resetHealthState());
  }

  resetHealthState() {
    this.cooldowns.clear();
    this.cachedHealth.clear();
  }

  getConfiguredMap(): Record<ProviderId, boolean> {
    return {
      gemini: this.providers.gemini.isConfigured(),
      groq: this.providers.groq.isConfigured(),
      openrouter: this.providers.openrouter.isConfigured(),
      ollama: this.providers.ollama.isConfigured(),
    };
  }

  async getRoutingHealthMap(options?: {
    skipOllamaProbe?: boolean;
  }): Promise<Partial<Record<ProviderId, ProviderHealthStatus>>> {
    const map: Partial<Record<ProviderId, ProviderHealthStatus>> = {};
    const configured = this.getConfiguredMap();
    const now = Date.now();

    for (const pid of ['gemini', 'groq', 'openrouter'] as const) {
      if (!configured[pid]) {
        map[pid] = 'NOT_CONFIGURED';
        continue;
      }
      const cooldown = this.getActiveCooldown(pid);
      if (cooldown) {
        map[pid] = cooldown.errorType;
        continue;
      }
      const cached = this.cachedHealth.get(pid);
      if (cached && now - cached.updatedAt < 120_000) {
        map[pid] = cached.status;
      } else {
        map[pid] = 'CONFIGURED';
      }
    }

    if (this.providers.ollama.isConfigured()) {
      if (options?.skipOllamaProbe) {
        const cachedOllama = this.cachedHealth.get('ollama');
        map.ollama =
          cachedOllama && now - cachedOllama.updatedAt < 120_000
            ? cachedOllama.status
            : 'UNREACHABLE';
      } else {
        const reachable = await (this.providers.ollama as OllamaProvider).isReachableFast();
        map.ollama = reachable ? 'READY' : 'UNREACHABLE';
      }
    } else {
      map.ollama = 'NOT_CONFIGURED';
    }
    return map;
  }

  getAdapter(provider: ProviderId): ProviderAdapter {
    return this.providers[provider];
  }

  async getResolvedDefaultModels(): Promise<Partial<Record<ProviderId, string>>> {
    return {
      groq: this.providers.groq.getDefaultModel(),
      gemini: this.providers.gemini.getDefaultModel(),
      openrouter: this.providers.openrouter.getDefaultModel(),
    };
  }

  async checkAllProvidersHealth() {
    const ids: ProviderId[] = ['gemini', 'groq', 'openrouter', 'ollama'];
    const results = await Promise.all(ids.map((id) => this.providers[id].checkHealth()));
    const now = Date.now();
    for (const r of results) {
      this.cachedHealth.set(r.provider, { status: r.status, updatedAt: now });
    }
    return results;
  }

  async countGeminiTokens(text: string, model?: string): Promise<number | null> {
    const gemini = this.providers.gemini as GeminiProvider;
    return gemini.countTokens(text, model);
  }

  private getActiveCooldown(
    provider: ProviderId
  ): { until: number; errorType: 'RATE_LIMIT' | 'QUOTA_EXCEEDED' } | null {
    const entry = this.cooldowns.get(provider);
    if (!entry) return null;
    if (Date.now() >= entry.until) {
      this.cooldowns.delete(provider);
      return null;
    }
    return entry;
  }

  async execute(params: {
    userId: string;
    organizationId?: string | null;
    contractId?: string | null;
    contractVersionId?: string | number | null;
    conversationId?: string | null;
    parentExecutionId?: string | null;
    currency?: 'USD' | 'INR';
    provider: ProviderId;
    model: string;
    systemInstruction: string;
    userContent: string;
    operation: string;
    role: 'PRIMARY' | 'VERIFIER' | 'ADJUDICATOR' | 'COMPARE' | 'EVAL';
    workflowId?: string;
    analysisId?: string;
    jsonMode?: boolean;
    allowFallback?: boolean;
    excludeProviders?: ProviderId[];
    signal?: AbortSignal;
    onToken?: (delta: string, meta: { provider: ProviderId; model: string }) => void;
  }): Promise<
    AIResponsePayload & {
      executionId: string;
      parentExecutionId?: string | null;
      fallbackUsed: boolean;
      fallbackDetails?: FallbackEventDetails | null;
      retryCount: number;
    }
  > {
    const sysConfig = db.getSystemConfig();
    const maxRetries = sysConfig.maxRetries ?? env.AI_MAX_RETRIES;
    // Fallback is ONLY permitted when explicitly enabled in parameters OR system configuration (default false)
    const allowFallback =
      params.allowFallback !== undefined ? params.allowFallback : Boolean(sysConfig.fallbackEnabled);
    const excluded = new Set<ProviderId>(params.excludeProviders || []);

    const logicalParentId = params.parentExecutionId || crypto.randomUUID();
    let resolvedOrgId = params.organizationId ?? null;
    let resolvedContractId = params.contractId ?? null;
    if (!resolvedOrgId) {
      const u = await db.findById('users', params.userId).catch(() => null);
      resolvedOrgId = u?.organizationId || 'org-default';
    }
    if (resolvedContractId === null && params.analysisId) {
      const a = await db.findById('analyses', params.analysisId).catch(() => null);
      if (a?.documentId) resolvedContractId = a.documentId;
    }
    const isEvaluationRun =
      params.role === 'EVAL' || (typeof params.operation === 'string' && params.operation.startsWith('eval_'));

    const candidateChain: Array<{ provider: ProviderId; model: string }> = [
      { provider: params.provider, model: params.model },
    ];

    if (allowFallback) {
      const order: ProviderId[] =
        params.role === 'PRIMARY'
          ? params.provider === 'groq'
            ? ['gemini']
            : params.provider === 'gemini'
              ? ['groq']
              : ['gemini', 'groq']
          : params.role === 'VERIFIER'
            ? []
            : ['gemini', 'groq'];
      for (const pid of order) {
        if (pid !== params.provider && !excluded.has(pid) && this.providers[pid].isConfigured()) {
          if (pid === 'ollama') {
            const reachable = await (this.providers.ollama as OllamaProvider).isReachableFast();
            if (!reachable) continue;
          }
          candidateChain.push({
            provider: pid,
            model: this.providers[pid].getDefaultModel(),
          });
        }
      }
    }

    let lastError: unknown;
    const attemptErrors: string[] = [];
    let totalRetries = 0;
    let groqCatalogChecked = false;

    const usageCategory = classifyUsageCategory({
      role: params.role,
      operation: params.operation,
    });
    const pricingOverrides = await db.findAll('pricingConfigs').catch(() => []);

    for (let idx = 0; idx < candidateChain.length; idx++) {
      const target = candidateChain[idx];
      const hasMoreFallbacks = idx < candidateChain.length - 1;
      const adapter = this.providers[target.provider];
      if (!adapter.isConfigured()) {
        lastError = new AIProviderError({
          provider: target.provider,
          message: `${target.provider} is not configured on the server.`,
          errorType: 'NOT_CONFIGURED',
          retryable: false,
        });
        attemptErrors.push(`${target.provider}:${target.model} (NOT_CONFIGURED)`);
        continue;
      }

      const activeCooldown = this.getActiveCooldown(target.provider);
      if (activeCooldown) {
        if (hasMoreFallbacks) {
          attemptErrors.push(`${target.provider}:${target.model} (${activeCooldown.errorType} cooldown)`);
          continue;
        }
        if (activeCooldown.errorType === 'QUOTA_EXCEEDED') {
          const cooldownMsg = `${target.provider} quota exhausted (429 cooldown active)`;
          lastError = new AIProviderError({
            provider: target.provider,
            message: cooldownMsg,
            errorType: 'QUOTA_EXCEEDED',
            retryable: false,
            statusCode: 429,
          });
          attemptErrors.push(`${target.provider}:${target.model} (QUOTA_EXCEEDED) -> ${cooldownMsg}`);
          break;
        }
      }

      const providerMaxRetries = hasMoreFallbacks ? Math.min(1, maxRetries) : maxRetries;

      for (let attempt = 0; attempt <= providerMaxRetries; attempt++) {
        await this.semaphore.acquire(90000, params.signal);
        const attemptStart = Date.now();
        try {
          let emittedAny = false;
          const payload = {
            model: target.model,
            systemInstruction: params.systemInstruction,
            userContent: params.userContent,
            jsonMode: params.jsonMode,
            timeoutMs: env.AI_TIMEOUT_MS,
            signal: params.signal,
            onToken: params.onToken
              ? (delta: string) => {
                  emittedAny = true;
                  params.onToken?.(delta, { provider: target.provider, model: target.model });
                }
              : undefined,
          };

          const response =
            params.onToken && typeof adapter.generateStream === 'function'
              ? await adapter.generateStream(payload)
              : await adapter.generate(payload);

          if (params.onToken && !emittedAny && response.text) {
            params.onToken(response.text, { provider: response.provider, model: response.model });
          }

          this.semaphore.release();
          this.cooldowns.delete(target.provider);
          this.cachedHealth.set(response.provider, { status: 'READY', updatedAt: Date.now() });

          const estInputTokens = Math.ceil((params.systemInstruction.length + params.userContent.length) / 4);
          const estOutputTokens = Math.ceil(response.text.length / 4);
          const estTokens = estInputTokens + estOutputTokens;

          const costResult = computeExecutionCost({
            provider: response.provider,
            model: response.model,
            inputTokens: response.inputTokens,
            outputTokens: response.outputTokens,
            estimatedInputTokens: response.inputTokens === null ? estInputTokens : null,
            estimatedOutputTokens: response.outputTokens === null ? estOutputTokens : null,
            providerReportedCostUsd: response.reportedCostUsd ?? null,
            pricingOverrides,
          });

          const fallbackUsed = response.provider !== params.provider || response.model !== params.model;
          const fallbackDetails: FallbackEventDetails | null = fallbackUsed
            ? {
                fallbackUsed: true,
                fallbackFromProvider: params.provider,
                fallbackFromModel: params.model,
                fallbackToProvider: response.provider,
                fallbackToModel: response.model,
                fallbackReason: attemptErrors[0] || 'Configured explicit fallback triggered',
                occurredAt: new Date().toISOString(),
              }
            : null;

          const execRecord = await db.insert('executions', {
            userId: params.userId,
            organizationId: resolvedOrgId,
            contractId: resolvedContractId,
            contractVersionId: params.contractVersionId ?? null,
            conversationId: params.conversationId ?? null,
            parentExecutionId: logicalParentId,
            workflowId: params.workflowId ?? null,
            analysisId: params.analysisId ?? null,
            provider: response.provider,
            model: response.model,
            requestedProvider: params.provider,
            requestedModel: params.model,
            operation: params.operation,
            role: params.role,
            status: 'SUCCESS',
            latencyMs: response.latencyMs,
            inputTokens: response.inputTokens,
            outputTokens: response.outputTokens,
            totalTokens: response.totalTokens,
            estimatedCostUsd: costResult.effectiveCostUsd,
            retryCount: totalRetries,
            fallbackUsed,
            errorCode: null,
            errorMessage: null,
            isEvaluation: isEvaluationRun,
          });

          const tokenSource =
            response.totalTokens !== null ? 'REPORTED' : estTokens > 0 ? 'ESTIMATED' : 'UNKNOWN';

          await db.insert('usage', {
            userId: params.userId,
            organizationId: resolvedOrgId,
            contractId: resolvedContractId,
            contractVersionId: params.contractVersionId ?? null,
            analysisId: params.analysisId ?? null,
            conversationId: params.conversationId ?? null,
            executionId: execRecord.id,
            parentExecutionId: logicalParentId,
            provider: response.provider,
            model: response.model,
            requestedProvider: params.provider,
            requestedModel: params.model,
            actualProvider: response.provider,
            actualModel: response.model,
            operation: params.operation,
            usageCategory,
            status: 'SUCCESS',
            latencyMs: response.latencyMs,
            inputTokens: response.inputTokens,
            outputTokens: response.outputTokens,
            totalTokens: response.totalTokens,
            estimatedTokens: estTokens,
            tokenSource,
            estimatedCostUsd: costResult.estimatedCostUsd,
            reportedCostUsd: costResult.effectiveCostUsd,
            actualCostUsd: costResult.actualCostUsd,
            estimatedCostInr: costResult.estimatedCostInr,
            actualCostInr: costResult.actualCostInr,
            currency: params.currency || 'USD',
            costSource: costResult.costSource,
            fallbackUsed,
            isEvaluation: isEvaluationRun,
            pricingVersion: PRICING_VERSION,
            pricingSnapshot: costResult.pricingSnapshot,
            errorCode: null,
            errorMessage: null,
          });

          return {
            ...response,
            executionId: execRecord.id,
            parentExecutionId: logicalParentId,
            fallbackUsed,
            fallbackDetails,
            retryCount: totalRetries,
          };
        } catch (err) {
          this.semaphore.release();
          lastError = err;
          const latencyMs = Date.now() - attemptStart;
          const isAiErr = err instanceof AIProviderError;
          const errCode = isAiErr ? err.errorType : 'UNKNOWN';
          const retryable = isAiErr ? err.retryable : false;
          const rawErrMsg = err instanceof Error ? err.message.slice(0, 240) : 'Unknown error';

          if (errCode === 'RATE_LIMIT' || errCode === 'QUOTA_EXCEEDED') {
            const cooldownMs = errCode === 'QUOTA_EXCEEDED' ? 120_000 : 30_000;
            this.cooldowns.set(target.provider, {
              until: Date.now() + cooldownMs,
              errorType: errCode,
            });
            this.cachedHealth.set(target.provider, {
              status: errCode === 'QUOTA_EXCEEDED' ? 'QUOTA_EXCEEDED' : 'RATE_LIMIT',
              updatedAt: Date.now(),
            });
          } else if (errCode === 'AUTH_ERROR' || errCode === 'UNREACHABLE') {
            this.cachedHealth.set(target.provider, { status: errCode, updatedAt: Date.now() });
          }

          const failedExec = await db.insert('executions', {
            userId: params.userId,
            organizationId: resolvedOrgId,
            contractId: resolvedContractId,
            contractVersionId: params.contractVersionId ?? null,
            conversationId: params.conversationId ?? null,
            parentExecutionId: logicalParentId,
            workflowId: params.workflowId ?? null,
            analysisId: params.analysisId ?? null,
            provider: target.provider,
            model: target.model,
            requestedProvider: params.provider,
            requestedModel: params.model,
            operation: params.operation,
            role: params.role,
            status: errCode === 'TIMEOUT' ? 'TIMEOUT' : 'FAILED',
            latencyMs,
            inputTokens: null,
            outputTokens: null,
            totalTokens: null,
            estimatedCostUsd: null,
            retryCount: attempt,
            fallbackUsed: target.provider !== params.provider || target.model !== params.model,
            errorCode: errCode,
            errorMessage: rawErrMsg,
            isEvaluation: isEvaluationRun,
          });

          await db.insert('usage', {
            userId: params.userId,
            organizationId: resolvedOrgId,
            contractId: resolvedContractId,
            contractVersionId: params.contractVersionId ?? null,
            analysisId: params.analysisId ?? null,
            conversationId: params.conversationId ?? null,
            executionId: failedExec.id,
            parentExecutionId: logicalParentId,
            provider: target.provider,
            model: target.model,
            requestedProvider: params.provider,
            requestedModel: params.model,
            actualProvider: target.provider,
            actualModel: target.model,
            operation: params.operation,
            usageCategory,
            status: errCode === 'TIMEOUT' ? 'TIMEOUT' : 'FAILED',
            latencyMs,
            inputTokens: null,
            outputTokens: null,
            totalTokens: null,
            estimatedTokens: Math.ceil((params.systemInstruction.length + params.userContent.length) / 4),
            tokenSource: 'UNKNOWN',
            estimatedCostUsd: null,
            reportedCostUsd: null,
            actualCostUsd: null,
            estimatedCostInr: null,
            actualCostInr: null,
            currency: params.currency || 'USD',
            costSource: 'UNKNOWN',
            fallbackUsed: target.provider !== params.provider || target.model !== params.model,
            isEvaluation: isEvaluationRun,
            pricingVersion: PRICING_VERSION,
            pricingSnapshot: null,
            errorCode: errCode,
            errorMessage: rawErrMsg,
          });

          // Mutual failover for PRIMARY strictly alternates Groq <-> Gemini via candidateChain without silent same-provider model swaps
          void groqCatalogChecked;

          const hasFallbacksRemaining = idx < candidateChain.length - 1;
          const shouldBreakForFallback =
            (errCode === 'RATE_LIMIT' || errCode === 'QUOTA_EXCEEDED') && hasFallbacksRemaining;

          if (!retryable || shouldBreakForFallback || attempt >= providerMaxRetries) {
            attemptErrors.push(`${target.provider}:${target.model} (${errCode}) -> ${rawErrMsg}`);
            if (hasFallbacksRemaining) {
              logger.info('Configured explicit fallback activating after assigned provider error', {
                fromProvider: target.provider,
                fromModel: target.model,
                errorType: errCode,
                toProvider: candidateChain[idx + 1]?.provider,
                toModel: candidateChain[idx + 1]?.model,
              });
            } else if (errCode === 'QUOTA_EXCEEDED' || errCode === 'RATE_LIMIT') {
              logger.info('Provider unavailable due to upstream rate/quota limit', {
                provider: target.provider,
                model: target.model,
                errorType: errCode,
                attempt,
              });
            } else {
              logger.warn('Provider attempt failed without further retries', {
                provider: target.provider,
                model: target.model,
                errorType: errCode,
                attempt,
              });
            }
            break;
          }

          totalRetries += 1;
          const baseDelay = isAiErr && err.retryAfterMs ? err.retryAfterMs : 400 * Math.pow(2, attempt);
          const jitter = Math.floor(Math.random() * 250);
          await new Promise((r) => setTimeout(r, Math.min(8000, baseDelay + jitter)));
        }
      }
    }

    const combinedMessage =
      attemptErrors.length > 0
        ? attemptErrors.join(' | ')
        : lastError instanceof Error
          ? lastError.message
          : 'Assigned AI provider failed to complete request.';

    if (lastError instanceof AIProviderError) {
      throw new AIProviderError({
        provider: params.provider,
        message: combinedMessage,
        errorType: lastError.errorType,
        retryable: false,
        statusCode: lastError.statusCode,
      });
    }
    throw new AIProviderError({
      provider: params.provider,
      message: combinedMessage,
      errorType: 'UNKNOWN',
      retryable: false,
    });
  }
}

export const aiGateway = new AIGateway();
