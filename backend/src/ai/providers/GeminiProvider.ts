import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { env } from '../../config/env.ts';
import {
  AIProviderError,
  AIRequestPayload,
  AIResponsePayload,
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

export function normalizeGeminiModelId(rawModel?: string | null): string {
  const cleaned = String(rawModel || '')
    .trim()
    .replace(/^models\//i, '');
  if (!cleaned || RETIRED_GEMINI_MODEL_ALIASES.has(cleaned.toLowerCase())) {
    return 'gemini-4-hydrogen';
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
          'User-Agent': 'aistudio-build',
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
    const targetModel = this.getDefaultModel();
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
    } catch (err) {
      const latencyMs = Date.now() - start;
      const msg = err instanceof Error ? err.message : 'Gemini health check failed';
      return {
        provider: this.id,
        configured: true,
        healthy: false,
        status: 'ERROR' as const,
        latencyMs,
        message: msg.slice(0, 180),
      };
    }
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
    const isRate = status === 429 || msg.includes('RESOURCE_EXHAUSTED');

    return new AIProviderError({
      provider: 'gemini',
      message: msg,
      errorType: isTimeout
        ? 'TIMEOUT'
        : isAuth
          ? 'AUTH_ERROR'
          : isInvalid
            ? 'INVALID_REQUEST'
            : isRate
              ? 'RATE_LIMIT'
              : 'TRANSIENT_SERVER_ERROR',
      retryable: isTimeout || (!isAuth && !isInvalid),
      statusCode: status,
      retryAfterMs: isRate ? this.extractRetryAfterMs(msg) : undefined,
    });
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
    } catch (err: any) {
      throw this.buildProviderError(err);
    }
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
    let accumulated = '';
    let inputTokens: number | null = null;
    let outputTokens: number | null = null;
    let totalTokens: number | null = null;

    try {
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
    } catch (err: any) {
      throw this.buildProviderError(err);
    }
  }
}
