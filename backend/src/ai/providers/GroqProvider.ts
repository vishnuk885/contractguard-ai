import { env } from '../../config/env.ts';
import {
  AIProviderError,
  AIRequestPayload,
  AIResponsePayload,
  classifyHttpError,
  classifyHttpStatusToHealth,
  ProviderAdapter,
} from './ProviderAdapter.ts';

const NON_CHAT_MODEL_PATTERN =
  /whisper|tts|orpheus|guard|safeguard|embed|vision-preview|speech/i;

const RETIRED_GROQ_MODEL_ALIASES = new Set([
  'llama-3.3-70b-versatile',
  'llama-3.3-70b-specdec',
  'llama-3.1-70b-versatile',
  'llama3-70b-8192',
  'llama3-8b-8192',
  'mixtral-8x7b-32768',
  'gemma2-9b-it',
  'gemma-7b-it',
]);

export function normalizeGroqModelId(rawModel?: string | null): string {
  const cleaned = String(rawModel || '').trim();
  if (!cleaned || RETIRED_GROQ_MODEL_ALIASES.has(cleaned.toLowerCase())) {
    return 'openai/gpt-oss-120b';
  }
  return cleaned;
}

export class GroqProvider implements ProviderAdapter {
  readonly id = 'groq' as const;
  readonly displayName = 'Groq';

  private cachedChatModels: string[] = [];
  private cachedModelsAt = 0;

  isConfigured(): boolean {
    return Boolean(process.env.GROQ_API_KEY && process.env.GROQ_API_KEY.trim().length > 0);
  }

  getDefaultModel(): string {
    return normalizeGroqModelId(process.env.GROQ_MODEL || env.GROQ_MODEL);
  }

  async resolveActiveModel(): Promise<string> {
    return this.getDefaultModel();
  }

  private static readonly FALLBACK_MODEL_PRIORITY = [
    'openai/gpt-oss-120b',
    'meta-llama/llama-4-maverick-17b-16e-instruct',
    'meta-llama/llama-4-scout-17b-16e-instruct',
    'qwen/qwen3-32b',
    'llama-3.1-8b-instant',
    'openai/gpt-oss-20b',
  ];

  getAvailableChatModels(): string[] {
    return [...this.cachedChatModels];
  }

  async resolveAccessibleFallbackModels(excludeModel: string): Promise<string[]> {
    const apiKey = process.env.GROQ_API_KEY?.trim();
    if (!apiKey) return [];
    try {
      const discovered = await this.discoverAvailableChatModels(apiKey);
      const candidates = discovered.filter((id) => id !== excludeModel);
      if (candidates.length === 0) return [];
      const ranked: string[] = [];
      for (const preferred of GroqProvider.FALLBACK_MODEL_PRIORITY) {
        if (candidates.includes(preferred)) ranked.push(preferred);
      }
      for (const id of candidates) {
        if (!ranked.includes(id)) ranked.push(id);
      }
      return ranked.slice(0, 3);
    } catch {
      return [];
    }
  }

  private async discoverAvailableChatModels(apiKey: string, forceRefresh = false): Promise<string[]> {
    const now = Date.now();
    if (!forceRefresh && this.cachedChatModels.length > 0 && now - this.cachedModelsAt < 15 * 60 * 1000) {
      return this.cachedChatModels;
    }

    const res = await fetch('https://api.groq.com/openai/v1/models', {
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      signal: AbortSignal.timeout(4000),
    });

    if (!res.ok) {
      return this.cachedChatModels;
    }

    const data = (await res.json().catch(() => ({}))) as { data?: Array<{ id?: string }> };
    const rawIds = Array.isArray(data?.data)
      ? data.data
          .map((m) => String(m?.id || '').trim())
          .filter((id) => id.length > 0 && !NON_CHAT_MODEL_PATTERN.test(id))
      : [];

    this.cachedChatModels = rawIds;
    this.cachedModelsAt = now;
    return rawIds;
  }

  async checkHealth() {
    if (!this.isConfigured()) {
      return {
        provider: this.id,
        configured: false,
        healthy: false,
        status: 'NOT_CONFIGURED' as const,
        latencyMs: null,
        message: 'GROQ_API_KEY is not configured.',
      };
    }

    const start = Date.now();
    const apiKey = process.env.GROQ_API_KEY!.trim();
    const configuredModel = this.getDefaultModel();
    try {
      const res = await fetch('https://api.groq.com/openai/v1/models', {
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
        signal: AbortSignal.timeout(8000),
      });
      const latencyMs = Date.now() - start;
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        return {
          provider: this.id,
          configured: true,
          healthy: false,
          status: classifyHttpStatusToHealth(res.status, errText),
          latencyMs,
          message: `Groq returned HTTP ${res.status}`,
        };
      }
      const data = (await res.json().catch(() => ({}))) as { data?: Array<{ id?: string }> };
      const available: string[] = Array.isArray(data?.data)
        ? data.data
            .map((m) => String(m?.id || '').trim())
            .filter((id) => id.length > 0 && !NON_CHAT_MODEL_PATTERN.test(id))
        : [];
      if (available.length > 0) {
        this.cachedChatModels = available;
        this.cachedModelsAt = Date.now();
      }
      const modelFound = available.length === 0 || available.includes(configuredModel);
      return {
        provider: this.id,
        configured: true,
        healthy: modelFound,
        status: modelFound ? ('READY' as const) : ('ERROR' as const),
        latencyMs,
        message: modelFound
          ? `Connected to Groq API (${configuredModel}) in ${latencyMs}ms`
          : `Configured Groq model "${configuredModel}" is not enabled on this API key (available: ${available.slice(0, 4).join(', ')})`,
      };
    } catch (err) {
      return {
        provider: this.id,
        configured: true,
        healthy: false,
        status: 'UNREACHABLE' as const,
        latencyMs: Date.now() - start,
        message: err instanceof Error ? err.message : 'Groq unreachable',
      };
    }
  }

  private async callCompletions(params: {
    apiKey: string;
    model: string;
    systemInstruction: string;
    userContent: string;
    useJsonObjectFormat: boolean;
    stream?: boolean;
    signal: AbortSignal;
  }) {
    return fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.apiKey}`,
      },
      body: JSON.stringify({
        model: params.model,
        messages: [
          { role: 'system', content: params.systemInstruction },
          { role: 'user', content: params.userContent },
        ],
        ...(params.stream ? { stream: true } : {}),
        ...(params.useJsonObjectFormat ? { response_format: { type: 'json_object' } } : {}),
      }),
      signal: params.signal,
    });
  }

  private async executeWithJsonFallback(params: {
    apiKey: string;
    model: string;
    request: AIRequestPayload;
    stream?: boolean;
    signal: AbortSignal;
  }): Promise<{ res: Response; errBody?: string }> {
    let res = await this.callCompletions({
      apiKey: params.apiKey,
      model: params.model,
      systemInstruction: params.request.systemInstruction,
      userContent: params.request.userContent,
      useJsonObjectFormat: Boolean(params.request.jsonMode),
      stream: params.stream,
      signal: params.signal,
    });

    if (!res.ok && res.status === 400 && params.request.jsonMode) {
      const errBody = await res.text();
      if (/json|response_format|failed to generate/i.test(errBody)) {
        res = await this.callCompletions({
          apiKey: params.apiKey,
          model: params.model,
          systemInstruction: `${params.request.systemInstruction}\nCRITICAL: Respond strictly with a single valid JSON object and nothing else.`,
          userContent: params.request.userContent,
          useJsonObjectFormat: false,
          stream: params.stream,
          signal: params.signal,
        });
        return { res };
      }
      return { res, errBody };
    }

    return { res };
  }

  private async executeModelRequest(
    request: AIRequestPayload,
    stream: boolean
  ): Promise<{ res: Response; model: string; start: number }> {
    const apiKey = process.env.GROQ_API_KEY?.trim();
    if (!apiKey) {
      throw new AIProviderError({
        provider: 'groq',
        message: 'GROQ_API_KEY is not configured.',
        errorType: 'NOT_CONFIGURED',
        retryable: false,
      });
    }

    const start = Date.now();
    // Normalize retired Groq model aliases (e.g. llama-3.3-70b-versatile -> openai/gpt-oss-120b) without silent fallback
    const model = normalizeGroqModelId(request.model || this.getDefaultModel());
    const timeoutSignal = AbortSignal.timeout(request.timeoutMs || env.AI_TIMEOUT_MS);
    const signal = request.signal
      ? AbortSignal.any([request.signal, timeoutSignal])
      : timeoutSignal;

    const attempt = await this.executeWithJsonFallback({ apiKey, model, request, stream, signal });

    if (!attempt.res.ok) {
      const errBody = attempt.errBody ?? (await attempt.res.text());
      throw classifyHttpError(
        'groq',
        attempt.res.status,
        errBody,
        attempt.res.headers.get('retry-after')
      );
    }

    return { res: attempt.res, model, start };
  }

  async generate(request: AIRequestPayload): Promise<AIResponsePayload> {
    try {
      const { res, model, start } = await this.executeModelRequest(request, false);
      const data = (await res.json()) as any;
      const latencyMs = Date.now() - start;
      const text = String(data?.choices?.[0]?.message?.content ?? '').trim();
      const usage = data?.usage;

      return {
        provider: 'groq',
        model,
        text,
        inputTokens: typeof usage?.prompt_tokens === 'number' ? usage.prompt_tokens : null,
        outputTokens: typeof usage?.completion_tokens === 'number' ? usage.completion_tokens : null,
        totalTokens: typeof usage?.total_tokens === 'number' ? usage.total_tokens : null,
        latencyMs,
      };
    } catch (err) {
      if (err instanceof AIProviderError) throw err;
      const isTimeout =
        err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      throw new AIProviderError({
        provider: 'groq',
        message: err instanceof Error ? err.message : 'Groq request failed',
        errorType: isTimeout ? 'TIMEOUT' : 'TRANSIENT_SERVER_ERROR',
        retryable: true,
      });
    }
  }

  async generateStream(request: AIRequestPayload): Promise<AIResponsePayload> {
    try {
      const { res, model, start } = await this.executeModelRequest(request, true);
      if (!res.body) {
        return this.generate(request);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let accumulated = '';
      let inputTokens: number | null = null;
      let outputTokens: number | null = null;
      let totalTokens: number | null = null;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === '[DONE]') continue;
          try {
            const parsed = JSON.parse(payload) as any;
            const delta = parsed?.choices?.[0]?.delta?.content;
            if (typeof delta === 'string' && delta.length > 0) {
              accumulated += delta;
              request.onToken?.(delta);
            }
            const usage = parsed?.usage || parsed?.x_groq?.usage;
            if (usage) {
              if (typeof usage.prompt_tokens === 'number') inputTokens = usage.prompt_tokens;
              if (typeof usage.completion_tokens === 'number') outputTokens = usage.completion_tokens;
              if (typeof usage.total_tokens === 'number') totalTokens = usage.total_tokens;
            }
          } catch {
            // Ignore partial/malformed SSE chunk lines
          }
        }
      }

      return {
        provider: 'groq',
        model,
        text: accumulated.trim(),
        inputTokens,
        outputTokens,
        totalTokens,
        latencyMs: Date.now() - start,
      };
    } catch (err) {
      if (err instanceof AIProviderError) throw err;
      const isTimeout =
        err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      throw new AIProviderError({
        provider: 'groq',
        message: err instanceof Error ? err.message : 'Groq stream failed',
        errorType: isTimeout ? 'TIMEOUT' : 'TRANSIENT_SERVER_ERROR',
        retryable: true,
      });
    }
  }
}
