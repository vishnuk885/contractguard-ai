import { AIProviderError } from '../providers/ProviderAdapter.ts';
import { RetryPolicy } from './WorkflowTypes.ts';

export class RetryManager {
  static async executeWithRetry<T>(params: {
    policy: RetryPolicy;
    operationName: string;
    fn: (attempt: number) => Promise<T>;
  }): Promise<{ value: T; retryCount: number; errors: string[] }> {
    const { policy, fn } = params;
    const errors: string[] = [];
    let attempt = 0;

    while (true) {
      try {
        const value = await fn(attempt);
        return { value, retryCount: attempt, errors };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Stage execution error';
        errors.push(`Attempt ${attempt + 1}: ${msg}`);

        const isAiErr = err instanceof AIProviderError;
        const errType = isAiErr ? err.errorType : 'UNKNOWN';

        const retryableByPolicy =
          attempt < policy.maxRetries &&
          ((errType === 'TIMEOUT' && policy.retryOnTimeout) ||
            (errType === 'RATE_LIMIT' && policy.retryOnRateLimit) ||
            (errType === 'TRANSIENT_SERVER_ERROR') ||
            (/schema|json|validation/i.test(msg) && policy.retryOnValidationError) ||
            (isAiErr && err.retryable));

        if (!retryableByPolicy) {
          throw err;
        }

        const delay = Math.min(
          policy.maxDelayMs,
          policy.baseDelayMs * Math.pow(2, attempt) + Math.floor(Math.random() * 80)
        );
        attempt += 1;
        if (delay > 0) {
          await new Promise((resolve) => setTimeout(resolve, delay));
        }
      }
    }
  }
}
