import { env } from '../../config/env.ts';
import {
  AIProviderError,
  AIRequestPayload,
  AIResponsePayload,
  classifyHttpError,
  ProviderAdapter,
} from './ProviderAdapter.ts';

export class OllamaProvider implements ProviderAdapter {
  readonly id = 'ollama' as const;
  readonly displayName = 'Ollama (Self-Hosted)';

  private getBaseUrl(): string {
    return (process.env.OLLAMA_BASE_URL?.trim() || '').replace(/\/$/, '');
  }

  isConfigured(): boolean {
    const url = this.getBaseUrl();
    return Boolean(url && (url.startsWith('http://') || url.startsWith('https://')));
  }

  getDefaultModel(): string {
    return process.env.OLLAMA_MODEL?.trim() || env.OLLAMA_MODEL || 'llama3.1:8b';
  }

  private lastReachableCheck: { at: number; reachable: boolean } | null = null;

  async isReachableFast(): Promise<boolean> {
    if (!this.isConfigured()) return false;
    if (this.lastReachableCheck && Date.now() - this.lastReachableCheck.at < 5 * 60 * 1000) {
      return this.lastReachableCheck.reachable;
    }
    try {
      const res = await fetch(`${this.getBaseUrl()}/api/tags`, {
        signal: AbortSignal.timeout(400),
      });
      const ok = res.ok;
      this.lastReachableCheck = { at: Date.now(), reachable: ok };
      return ok;
    } catch {
      this.lastReachableCheck = { at: Date.now(), reachable: false };
      return false;
    }
  }

  async checkHealth() {
    const baseUrl = this.getBaseUrl();
    if (!this.isConfigured()) {
      return {
        provider: this.id,
        configured: false,
        healthy: false,
        status: 'NOT_CONFIGURED' as const,
        latencyMs: null,
        message: 'OLLAMA_BASE_URL is not configured.',
      };
    }

    const start = Date.now();
    try {
      const res = await fetch(`${baseUrl}/api/tags`, {
        signal: AbortSignal.timeout(2500),
      });
      const latencyMs = Date.now() - start;
      if (!res.ok) {
        this.lastReachableCheck = { at: Date.now(), reachable: false };
        return {
          provider: this.id,
          configured: true,
          healthy: false,
          status: 'ERROR' as const,
          latencyMs,
          message: `Ollama returned HTTP ${res.status}`,
        };
      }
      const data = (await res.json()) as any;
      const modelCount = Array.isArray(data?.models) ? data.models.length : 0;
      this.lastReachableCheck = { at: Date.now(), reachable: true };
      return {
        provider: this.id,
        configured: true,
        healthy: true,
        status: 'READY' as const,
        latencyMs,
        message: `Connected to Ollama (${modelCount} local models available)`,
      };
    } catch {
      this.lastReachableCheck = { at: Date.now(), reachable: false };
      const isLoopback = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(baseUrl);
      const isCloudRuntime = Boolean(process.env.K_SERVICE || process.env.APP_URL);
      return {
        provider: this.id,
        configured: true,
        healthy: false,
        status: 'UNREACHABLE' as const,
        latencyMs: Date.now() - start,
        message:
          isLoopback && isCloudRuntime
            ? `Optional self-hosted provider (${baseUrl}) is inactive inside the hosted container; automatic routing uses Gemini/Groq/OpenRouter instead.`
            : `Ollama server unreachable at ${baseUrl} (optional local/self-hosted provider)`,
      };
    }
  }

  async generate(request: AIRequestPayload): Promise<AIResponsePayload> {
    const baseUrl = this.getBaseUrl();
    if (!this.isConfigured()) {
      throw new AIProviderError({
        provider: 'ollama',
        message: 'OLLAMA_BASE_URL is not configured.',
        errorType: 'NOT_CONFIGURED',
        retryable: false,
      });
    }

    const start = Date.now();
    const model = request.model || this.getDefaultModel();
    const timeoutSignal = AbortSignal.timeout(request.timeoutMs || env.AI_TIMEOUT_MS);
    const signal = request.signal
      ? AbortSignal.any([request.signal, timeoutSignal])
      : timeoutSignal;

    try {
      const res = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          stream: false,
          ...(request.jsonMode ? { format: 'json' } : {}),
          messages: [
            { role: 'system', content: request.systemInstruction },
            { role: 'user', content: request.userContent },
          ],
        }),
        signal,
      });

      if (!res.ok) {
        const errBody = await res.text();
        throw classifyHttpError('ollama', res.status, errBody);
      }

      const data = (await res.json()) as any;
      const latencyMs = Date.now() - start;
      const text = String(data?.message?.content ?? '').trim();
      const inputTokens =
        typeof data?.prompt_eval_count === 'number' ? data.prompt_eval_count : null;
      const outputTokens = typeof data?.eval_count === 'number' ? data.eval_count : null;
      const totalTokens =
        inputTokens !== null && outputTokens !== null ? inputTokens + outputTokens : null;

      return {
        provider: 'ollama',
        model,
        text,
        inputTokens,
        outputTokens,
        totalTokens,
        latencyMs,
      };
    } catch (err) {
      if (err instanceof AIProviderError) throw err;
      throw new AIProviderError({
        provider: 'ollama',
        message: err instanceof Error ? err.message : 'Ollama unreachable',
        errorType: 'UNREACHABLE',
        retryable: false,
      });
    }
  }

  async generateStream(request: AIRequestPayload): Promise<AIResponsePayload> {
    const baseUrl = this.getBaseUrl();
    if (!this.isConfigured()) {
      throw new AIProviderError({
        provider: 'ollama',
        message: 'OLLAMA_BASE_URL is not configured.',
        errorType: 'NOT_CONFIGURED',
        retryable: false,
      });
    }

    const start = Date.now();
    const model = request.model || this.getDefaultModel();
    const timeoutSignal = AbortSignal.timeout(request.timeoutMs || env.AI_TIMEOUT_MS);
    const signal = request.signal
      ? AbortSignal.any([request.signal, timeoutSignal])
      : timeoutSignal;

    try {
      const res = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          stream: true,
          ...(request.jsonMode ? { format: 'json' } : {}),
          messages: [
            { role: 'system', content: request.systemInstruction },
            { role: 'user', content: request.userContent },
          ],
        }),
        signal,
      });

      if (!res.ok) {
        const errBody = await res.text();
        throw classifyHttpError('ollama', res.status, errBody);
      }
      if (!res.body) {
        return this.generate(request);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let accumulated = '';
      let inputTokens: number | null = null;
      let outputTokens: number | null = null;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;
          try {
            const parsed = JSON.parse(line) as any;
            const delta = parsed?.message?.content;
            if (typeof delta === 'string' && delta.length > 0) {
              accumulated += delta;
              request.onToken?.(delta);
            }
            if (typeof parsed?.prompt_eval_count === 'number') {
              inputTokens = parsed.prompt_eval_count;
            }
            if (typeof parsed?.eval_count === 'number') {
              outputTokens = parsed.eval_count;
            }
          } catch {
            // Ignore partial NDJSON line
          }
        }
      }

      const totalTokens =
        inputTokens !== null && outputTokens !== null ? inputTokens + outputTokens : null;

      return {
        provider: 'ollama',
        model,
        text: accumulated.trim(),
        inputTokens,
        outputTokens,
        totalTokens,
        latencyMs: Date.now() - start,
      };
    } catch (err) {
      if (err instanceof AIProviderError) throw err;
      throw new AIProviderError({
        provider: 'ollama',
        message: err instanceof Error ? err.message : 'Ollama unreachable',
        errorType: 'UNREACHABLE',
        retryable: false,
      });
    }
  }
}
