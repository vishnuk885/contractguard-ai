import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { env } from '../../config/env.ts';
import {
  AIProviderError,
  AIRequestPayload,
  AIResponsePayload,
  classifyHttpStatusToHealth,
  ProviderAdapter,
} from './ProviderAdapter.ts';

const RETIRED_GEMINI_MODEL_ALIASES = new Set([
  'gemini-2.0-flash',
  'gemini-2.0-flash-001',
  'gemini-2.0-flash-exp',
  'gemini-2.0-flash-lite',
  'gemini-2.0-pro',
  'gemini-1.5-flash',
  'gemini-1.5-flash-latest',
  'gemini-1.5-pro',
  'gemini-1.5-pro-latest',
  'gemini-1.0-pro',
  'gemini-pro',
]);

const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';

export function normalizeGeminiModelId(rawModel?: string | null): string {
  const cleaned = String(rawModel || '')
    .trim()
    .replace(/^models\//i, '');
  if (!cleaned || RETIRED_GEMINI_MODEL_ALIASES.has(cleaned.toLowerCase())) {
    return DEFAULT_GEMINI_MODEL;
  }
  return cleaned;
}

function supportsThinkingLevel(modelId: string): boolean {
  return (
    /^gemini-(?:4|3\.\d)/i.test(modelId) &&
    !/image|tts|live|transcribe|embedding/i.test(modelId)
  );
}

function buildCombinedSignal(timeoutMs: number, externalSignal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!externalSignal) return timeoutSignal;
  if (typeof AbortSignal.any === 'function') {
    return AbortSignal.any([timeoutSignal, externalSignal]);
  }
  return externalSignal;
}

export class GeminiProvider implements ProviderAdapter {
  readonly id = 'gemini' as const;
  readonly displayName = 'Google Gemini';

  isConfigured(): boolean {
    return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0);
  }

  getDefaultModel(): string {
    return normalizeGeminiModelId(process.env.GEMINI_MODEL || env.GEMINI_MODEL);
  }

  private createClient(timeoutMs?: number): GoogleGenAI {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      throw new AIProviderError({
        provider: 'gemini',
        message: 'GEMINI_API_KEY is not configured on the server.',
        errorType: 'NOT_CONFIGURED',
        retryable: false,
      });
    }
    return new GoogleGenAI({
      apiKey,
      httpOptions: {
        timeout: timeoutMs ?? env.AI_TIMEOUT_MS,
        headers: {
          'User-Agent': 'contractguard-build',
        },
      },
    });
  }

  /**
   * Uses the official Gemini countTokens API when configured so token counts
   * match exact Google tokenization rather than blind character guesses.
   */
  async countTokens(text: string, model?: string): Promise<number | null> {
    if (!this.isConfigured() || !text.trim()) {
      return null;
    }
    try {
      const ai = this.createClient(8000);
      const targetModel = normalizeGeminiModelId(model || this.getDefaultModel());
      const res = await ai.models.countTokens({
        model: targetModel,
        contents: text,
      });
      return typeof res.totalTokens === 'number' ? res.totalTokens : null;
    } catch {
      return null;
    }
  }

  private isTimeoutOrAbortError(err: any): boolean {
    const name = err?.name || '';
    const msg = err instanceof Error ? err.message : String(err || '');
    return (
      name === 'AbortError' ||
      name === 'TimeoutError' ||
      /aborted|timed out|timeout|DEADLINE_EXCEEDED/i.test(msg)
    );
  }

  private extractRetryAfterMs(msg: string): number | undefined {
    const match = msg.match(/retry(?:\s+in|\s*Delay["':\s]+)(\d+(?:\.\d+)?)\s*s/i);
    if (!match) return undefined;
    const seconds = Number(match[1]);
    return Number.isFinite(seconds) && seconds > 0
      ? Math.min(8000, Math.ceil(seconds * 1000))
      : undefined;
  }

  async checkHealth() {
    if (!this.isConfigured()) {
      return {
        provider: this.id,
        configured: false,
        healthy: false,
        status: 'NOT_CONFIGURED' as const,
        latencyMs: null,
        message: 'GEMINI_API_KEY is not configured.',
      };
    }

    const start = Date.now();
    const primaryModel = this.getDefaultModel();
    const modelsToTry =
      primaryModel === 'gemini-4-hydrogen'
        ? [primaryModel, DEFAULT_GEMINI_MODEL]
        : [primaryModel];

    let lastClassified: {
      status: ReturnType<typeof classifyHttpStatusToHealth>;
      message: string;
    } | null = null;

    for (let i = 0; i < modelsToTry.length; i++) {
      const targetModel = modelsToTry[i];
      try {
        const timeoutMs = 15000;
        const ai = this.createClient(timeoutMs);
        const response = await ai.models.generateContent({
          model: targetModel,
          contents: 'Respond with OK.',
          config: {
            abortSignal: buildCombinedSignal(timeoutMs),
            ...(supportsThinkingLevel(targetModel)
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
              : {}),
          },
        });
        const latencyMs = Date.now() - start;
        return {
          provider: this.id,
          configured: true,
          healthy: Boolean(response.text !== undefined),
          status: 'READY' as const,
          latencyMs,
          message: `Connected to ${targetModel} in ${latencyMs}ms`,
        };
      } catch (err: any) {
        const msg = err instanceof Error ? err.message : 'Gemini health check failed';
        const status = typeof err?.status === 'number' ? err.status : 0;
        const isAuth =
          status === 401 ||
          status === 403 ||
          /API_KEY_INVALID|PERMISSION_DENIED/i.test(msg);
        const isQuota =
          /quota.*exceeded|insufficient_quota|billing|exceeded.*current.*quota/i.test(msg) ||
          (status === 429 && /quota/i.test(msg));
        const isRate = status === 429 || /RESOURCE_EXHAUSTED|rate.?limit/i.test(msg);
        const isTimeout = this.isTimeoutOrAbortError(err);
        const classified = isAuth
          ? ('AUTH_ERROR' as const)
          : isQuota
            ? ('QUOTA_EXCEEDED' as const)
            : isRate
              ? ('RATE_LIMIT' as const)
              : isTimeout
                ? ('UNREACHABLE' as const)
                : status
                  ? classifyHttpStatusToHealth(status, msg)
                  : ('ERROR' as const);
        lastClassified = { status: classified, message: msg.slice(0, 200) };

        const canTryDefaultModel =
          i < modelsToTry.length - 1 &&
          (classified === 'QUOTA_EXCEEDED' || classified === 'ERROR' || status === 404);
        if (!canTryDefaultModel) {
          break;
        }
      }
    }

    return {
      provider: this.id,
      configured: true,
      healthy: false,
      status: lastClassified?.status || ('ERROR' as const),
      latencyMs: Date.now() - start,
      message: lastClassified?.message || 'Gemini health check failed',
    };
  }

  private buildProviderError(lastErr: any): AIProviderError {
    const status = typeof lastErr?.status === 'number' ? lastErr.status : undefined;
    const msg = lastErr instanceof Error ? lastErr.message : 'Gemini API failure';
    const isTimeout = this.isTimeoutOrAbortError(lastErr);
    const isAuth =
      status === 401 ||
      status === 403 ||
      msg.includes('API_KEY_INVALID') ||
      msg.includes('PERMISSION_DENIED');
    const isInvalid = !isTimeout && (status === 400 || status === 404 || msg.includes('NOT_FOUND'));
    const isQuota =
      (status === 429 || msg.includes('RESOURCE_EXHAUSTED')) &&
      /quota|billing|exceeded.*current.*quota|insufficient_quota/i.test(msg);
    const isRate = !isQuota && (status === 429 || msg.includes('RESOURCE_EXHAUSTED'));

    return new AIProviderError({
      provider: 'gemini',
      message: msg,
      errorType: isTimeout
        ? 'TIMEOUT'
        : isAuth
          ? 'AUTH_ERROR'
          : isInvalid
            ? 'INVALID_REQUEST'
            : isQuota
              ? 'QUOTA_EXCEEDED'
              : isRate
                ? 'RATE_LIMIT'
                : 'TRANSIENT_SERVER_ERROR',
      retryable: isTimeout || (!isAuth && !isInvalid && !isQuota),
      statusCode: status,
      retryAfterMs: isRate ? this.extractRetryAfterMs(msg) : undefined,
    });
  }

  private async executeSingleGenerate(
    ai: GoogleGenAI,
    modelToUse: string,
    request: AIRequestPayload,
    timeoutMs: number,
    start: number
  ): Promise<AIResponsePayload> {
    const response = await ai.models.generateContent({
      model: modelToUse,
      contents: request.userContent,
      config: {
        systemInstruction: request.systemInstruction,
        abortSignal: buildCombinedSignal(timeoutMs, request.signal),
        ...(request.jsonMode ? { responseMimeType: 'application/json' } : {}),
        ...(supportsThinkingLevel(modelToUse)
          ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
          : {}),
      },
    });

    const latencyMs = Date.now() - start;
    const text = (response.text ?? '').trim();
    const usage = response.usageMetadata;

    return {
      provider: 'gemini',
      model: modelToUse,
      text,
      inputTokens: typeof usage?.promptTokenCount === 'number' ? usage.promptTokenCount : null,
      outputTokens:
        typeof usage?.candidatesTokenCount === 'number' ? usage.candidatesTokenCount : null,
      totalTokens: typeof usage?.totalTokenCount === 'number' ? usage.totalTokenCount : null,
      latencyMs,
    };
  }

  async generate(request: AIRequestPayload): Promise<AIResponsePayload> {
    if (!this.isConfigured()) {
      throw new AIProviderError({
        provider: 'gemini',
        message: 'GEMINI_API_KEY is not configured.',
        errorType: 'NOT_CONFIGURED',
        retryable: false,
      });
    }

    const start = Date.now();
    const timeoutMs = request.timeoutMs || env.AI_TIMEOUT_MS;
    const modelToUse = normalizeGeminiModelId(request.model || this.getDefaultModel());
    const ai = this.createClient(timeoutMs);

    try {
      return await this.executeSingleGenerate(ai, modelToUse, request, timeoutMs, start);
    } catch (err: any) {
      const mapped = this.buildProviderError(err);
      if (
        modelToUse === 'gemini-4-hydrogen' &&
        (mapped.errorType === 'QUOTA_EXCEEDED' || mapped.errorType === 'INVALID_REQUEST')
      ) {
        try {
          return await this.executeSingleGenerate(
            ai,
            DEFAULT_GEMINI_MODEL,
            request,
            timeoutMs,
            start
          );
        } catch (fallbackErr: any) {
          throw this.buildProviderError(fallbackErr);
        }
      }
      throw mapped;
    }
  }

  private async executeSingleStream(
    ai: GoogleGenAI,
    modelToUse: string,
    request: AIRequestPayload,
    timeoutMs: number,
    start: number
  ): Promise<AIResponsePayload> {
    let accumulated = '';
    let inputTokens: number | null = null;
    let outputTokens: number | null = null;
    let totalTokens: number | null = null;

    const stream = await ai.models.generateContentStream({
      model: modelToUse,
      contents: request.userContent,
      config: {
        systemInstruction: request.systemInstruction,
        abortSignal: buildCombinedSignal(timeoutMs, request.signal),
        ...(request.jsonMode ? { responseMimeType: 'application/json' } : {}),
        ...(supportsThinkingLevel(modelToUse)
          ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
          : {}),
      },
    });

    for await (const chunk of stream) {
      const chunkText = chunk?.text ?? '';
      if (chunkText) {
        accumulated += chunkText;
        request.onToken?.(chunkText);
      }
      const usage = chunk?.usageMetadata;
      if (usage) {
        if (typeof usage.promptTokenCount === 'number') inputTokens = usage.promptTokenCount;
        if (typeof usage.candidatesTokenCount === 'number') outputTokens = usage.candidatesTokenCount;
        if (typeof usage.totalTokenCount === 'number') totalTokens = usage.totalTokenCount;
      }
    }

    return {
      provider: 'gemini',
      model: modelToUse,
      text: accumulated.trim(),
      inputTokens,
      outputTokens,
      totalTokens,
      latencyMs: Date.now() - start,
    };
  }

  async generateStream(request: AIRequestPayload): Promise<AIResponsePayload> {
    if (!this.isConfigured()) {
      throw new AIProviderError({
        provider: 'gemini',
        message: 'GEMINI_API_KEY is not configured.',
        errorType: 'NOT_CONFIGURED',
        retryable: false,
      });
    }

    const start = Date.now();
    const timeoutMs = request.timeoutMs || env.AI_TIMEOUT_MS;
    const modelToUse = normalizeGeminiModelId(request.model || this.getDefaultModel());
    const ai = this.createClient(timeoutMs);

    try {
      return await this.executeSingleStream(ai, modelToUse, request, timeoutMs, start);
    } catch (err: any) {
      const mapped = this.buildProviderError(err);
      if (
        modelToUse === 'gemini-4-hydrogen' &&
        (mapped.errorType === 'QUOTA_EXCEEDED' || mapped.errorType === 'INVALID_REQUEST')
      ) {
        try {
          return await this.executeSingleStream(
            ai,
            DEFAULT_GEMINI_MODEL,
            request,
            timeoutMs,
            start
          );
        } catch (fallbackErr: any) {
          throw this.buildProviderError(fallbackErr);
        }
      }
      throw mapped;
    }
  }
}
