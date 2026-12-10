import { ProviderHealthStatus, ProviderId } from '../../../../shared/types.ts';

export type AIErrorType =
  | 'NOT_CONFIGURED'
  | 'AUTH_ERROR'
  | 'INVALID_REQUEST'
  | 'RATE_LIMIT'
  | 'QUOTA_EXCEEDED'
  | 'TIMEOUT'
  | 'TRANSIENT_SERVER_ERROR'
  | 'UNREACHABLE'
  | 'UNKNOWN';

export class AIProviderError extends Error {
  public readonly provider: ProviderId;
  public readonly errorType: AIErrorType;
  public readonly retryable: boolean;
  public readonly statusCode?: number;
  public readonly retryAfterMs?: number;

  constructor(params: {
    provider: ProviderId;
    message: string;
    errorType: AIErrorType;
    retryable: boolean;
    statusCode?: number;
    retryAfterMs?: number;
  }) {
    super(params.message);
    this.name = 'AIProviderError';
    this.provider = params.provider;
    this.errorType = params.errorType;
    this.retryable = params.retryable;
    this.statusCode = params.statusCode;
    this.retryAfterMs = params.retryAfterMs;
  }
}

export interface AIRequestPayload {
  model: string;
  systemInstruction: string;
  userContent: string;
  jsonMode?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
  onToken?: (delta: string) => void;
}

export interface AIResponsePayload {
  provider: ProviderId;
  model: string;
  text: string;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  reportedCostUsd?: number | null;
  latencyMs: number;
}

export interface ProviderHealthCheckResult {
  provider: ProviderId;
  configured: boolean;
  healthy: boolean;
  status: ProviderHealthStatus;
  latencyMs: number | null;
  message: string;
}

export interface ProviderAdapter {
  readonly id: ProviderId;
  readonly displayName: string;
  isConfigured(): boolean;
  getDefaultModel(): string;
  checkHealth(): Promise<ProviderHealthCheckResult>;
  generate(request: AIRequestPayload): Promise<AIResponsePayload>;
  generateStream?(request: AIRequestPayload): Promise<AIResponsePayload>;
}

export function classifyHttpStatusToHealth(status: number, bodyText = ''): ProviderHealthStatus {
  if (status === 401 || status === 403 || /api_key_invalid|permission_denied|unauthorized/i.test(bodyText)) {
    return 'AUTH_ERROR';
  }
  if (status === 429 || /resource_exhausted/i.test(bodyText)) {
    const quotaExhausted =
      /insufficient_quota|quota.*exceeded|exceeded.*current.*quota|billing|credit balance|spend limit/i.test(
        bodyText
      );
    return quotaExhausted ? 'QUOTA_EXCEEDED' : 'RATE_LIMIT';
  }
  if (status >= 500) {
    return 'DEGRADED';
  }
  return 'ERROR';
}

export function classifyHttpError(
  provider: ProviderId,
  status: number,
  bodyText: string,
  retryAfterHeader?: string | null
): AIProviderError {
  const retryAfterMs = retryAfterHeader
    ? Number.isFinite(Number(retryAfterHeader))
      ? Number(retryAfterHeader) * 1000
      : undefined
    : undefined;

  if (status === 401 || status === 403) {
    return new AIProviderError({
      provider,
      message: `${provider} authentication failed (${status})`,
      errorType: 'AUTH_ERROR',
      retryable: false,
      statusCode: status,
    });
  }
  if (status === 400 || status === 404 || status === 422) {
    return new AIProviderError({
      provider,
      message: `${provider} rejected request (${status}): ${bodyText.slice(0, 200)}`,
      errorType: 'INVALID_REQUEST',
      retryable: false,
      statusCode: status,
    });
  }
  if (status === 429) {
    const quotaExhausted =
      /insufficient_quota|quota.*exceeded|exceeded.*current.*quota|billing|credit balance|spend limit/i.test(
        bodyText
      );
    return new AIProviderError({
      provider,
      message: quotaExhausted
        ? `${provider} quota exhausted (429)`
        : `${provider} rate limited (429)`,
      errorType: quotaExhausted ? 'QUOTA_EXCEEDED' : 'RATE_LIMIT',
      retryable: !quotaExhausted,
      statusCode: status,
      retryAfterMs: quotaExhausted ? undefined : retryAfterMs,
    });
  }
  if (status >= 500) {
    return new AIProviderError({
      provider,
      message: `${provider} upstream error (${status})`,
      errorType: 'TRANSIENT_SERVER_ERROR',
      retryable: true,
      statusCode: status,
    });
  }
  return new AIProviderError({
    provider,
    message: `${provider} error (${status}): ${bodyText.slice(0, 200)}`,
    errorType: 'UNKNOWN',
    retryable: false,
    statusCode: status,
  });
}
