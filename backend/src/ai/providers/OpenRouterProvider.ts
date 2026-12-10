import { env } from '../../config/env.ts';
import {
  AIProviderError,
  AIRequestPayload,
  AIResponsePayload,
  classifyHttpError,
  classifyHttpStatusToHealth,
  ProviderAdapter,
} from './ProviderAdapter.ts';

export class OpenRouterProvider implements ProviderAdapter {
  readonly id = 'openrouter' as const;
  readonly displayName = 'OpenRouter';

  isConfigured(): boolean {
    return Boolean(
      process.env.OPENROUTER_API_KEY && process.env.OPENROUTER_API_KEY.trim().length > 0
    );
  }

  getDefaultModel(): string {
    return process.env.OPENROUTER_MODEL?.trim() || env.OPENROUTER_MODEL || 'openai/gpt-4o-mini';
  }

  async checkHealth() {
    if (!this.isConfigured()) {
      return {
        provider: this.id,
        configured: false,
        healthy: false,
        status: 'NOT_CONFIGURED' as const,
        latencyMs: null,
        message: 'OPENROUTER_API_KEY is not configured.',
      };
    }

    const start = Date.now();
    try {
      const res = await fetch('https://openrouter.ai/api/v1/auth/key', {
        headers: {
          Authorization: `Bearer ${process.env.OPENROUTER_API_KEY?.trim()}`,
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
          message: `OpenRouter returned HTTP ${res.status}`,
        };
      }
      const configuredModel = this.getDefaultModel();
      const modelsRes = await fetch('https://openrouter.ai/api/v1/models', {
        headers: {
          Authorization: `Bearer ${process.env.OPENROUTER_API_KEY?.trim()}`,
        },
        signal: AbortSignal.timeout(5000),
      }).catch(() => null);
      if (modelsRes && modelsRes.ok) {
        const modelsJson = (await modelsRes.json().catch(() => ({}))) as {
          data?: Array<{ id?: string }>;
        };
        const ids = Array.isArray(modelsJson?.data)
          ? modelsJson.data.map((m) => String(m?.id || '').trim()).filter(Boolean)
          : [];
        if (ids.length > 0 && !ids.includes(configuredModel)) {
          return {
            provider: this.id,
            configured: true,
            healthy: false,
            status: 'ERROR' as const,
            latencyMs,
            message: `Configured OpenRouter model "${configuredModel}" was not found in OpenRouter catalog.`,
          };
        }
      }
      return {
        provider: this.id,
        configured: true,
        healthy: true,
        status: 'READY' as const,
        latencyMs,
        message: `Connected to OpenRouter (${configuredModel}) in ${latencyMs}ms`,
      };
    } catch (err) {
      return {
        provider: this.id,
        configured: true,
        healthy: false,
        status: 'UNREACHABLE' as const,
        latencyMs: Date.now() - start,
        message: err instanceof Error ? err.message : 'OpenRouter unreachable',
      };
    }
  }

  private async sendCompletionRequest(
    apiKey: string,
    model: string,
    request: AIRequestPayload,
    stream: boolean,
    signal: AbortSignal
  ): Promise<Response> {
    const sendReq = (useJsonFormat: boolean) =>
      fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          'X-Title': 'ContractGuardAI',
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: request.systemInstruction },
            { role: 'user', content: request.userContent },
          ],
          ...(stream ? { stream: true, stream_options: { include_usage: true } } : {}),
          ...(useJsonFormat ? { response_format: { type: 'json_object' } } : {}),
        }),
        signal,
      });

    let res = await sendReq(Boolean(request.jsonMode));
    if (!res.ok && res.status === 400 && request.jsonMode) {
      const errBody = await res.text();
      if (/json|response_format/i.test(errBody)) {
        res = await sendReq(false);
      } else {
        throw classifyHttpError('openrouter', res.status, errBody, res.headers.get('retry-after'));
      }
    }

    if (!res.ok) {
      const errBody = await res.text();
      throw classifyHttpError('openrouter', res.status, errBody, res.headers.get('retry-after'));
    }

    return res;
  }

  async generate(request: AIRequestPayload): Promise<AIResponsePayload> {
    const apiKey = process.env.OPENROUTER_API_KEY?.trim();
    if (!apiKey) {
      throw new AIProviderError({
        provider: 'openrouter',
        message: 'OPENROUTER_API_KEY is not configured.',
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
      const res = await this.sendCompletionRequest(apiKey, model, request, false, signal);
      const data = (await res.json()) as any;
      const latencyMs = Date.now() - start;
      const text = String(data?.choices?.[0]?.message?.content ?? '').trim();
      const usage = data?.usage;

      const reportedCost =
        typeof usage?.cost === 'number'
          ? usage.cost
          : typeof usage?.total_cost === 'number'
            ? usage.total_cost
            : null;

      return {
        provider: 'openrouter',
        model,
        text,
        inputTokens: typeof usage?.prompt_tokens === 'number' ? usage.prompt_tokens : null,
        outputTokens: typeof usage?.completion_tokens === 'number' ? usage.completion_tokens : null,
        totalTokens: typeof usage?.total_tokens === 'number' ? usage.total_tokens : null,
        reportedCostUsd: reportedCost,
        latencyMs,
      };
    } catch (err) {
      if (err instanceof AIProviderError) throw err;
      const isTimeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      throw new AIProviderError({
        provider: 'openrouter',
        message: err instanceof Error ? err.message : 'OpenRouter request failed',
        errorType: isTimeout ? 'TIMEOUT' : 'TRANSIENT_SERVER_ERROR',
        retryable: true,
      });
    }
  }

  async generateStream(request: AIRequestPayload): Promise<AIResponsePayload> {
    const apiKey = process.env.OPENROUTER_API_KEY?.trim();
    if (!apiKey) {
      throw new AIProviderError({
        provider: 'openrouter',
        message: 'OPENROUTER_API_KEY is not configured.',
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
      const res = await this.sendCompletionRequest(apiKey, model, request, true, signal);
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
      let reportedCostUsd: number | null = null;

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
            const usage = parsed?.usage;
            if (usage) {
              if (typeof usage.prompt_tokens === 'number') inputTokens = usage.prompt_tokens;
              if (typeof usage.completion_tokens === 'number') outputTokens = usage.completion_tokens;
              if (typeof usage.total_tokens === 'number') totalTokens = usage.total_tokens;
              if (typeof usage.cost === 'number') reportedCostUsd = usage.cost;
              else if (typeof usage.total_cost === 'number') reportedCostUsd = usage.total_cost;
            }
          } catch {
            // Ignore partial chunk lines
          }
        }
      }

      return {
        provider: 'openrouter',
        model,
        text: accumulated.trim(),
        inputTokens,
        outputTokens,
        totalTokens,
        reportedCostUsd,
        latencyMs: Date.now() - start,
      };
    } catch (err) {
      if (err instanceof AIProviderError) throw err;
      const isTimeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      throw new AIProviderError({
        provider: 'openrouter',
        message: err instanceof Error ? err.message : 'OpenRouter stream failed',
        errorType: isTimeout ? 'TIMEOUT' : 'TRANSIENT_SERVER_ERROR',
        retryable: true,
      });
    }
  }
}
