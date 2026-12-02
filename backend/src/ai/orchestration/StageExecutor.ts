import { OrchestrationNodeRecord } from '../../../../shared/types.ts';
import { RetryManager } from './RetryManager.ts';
import {
  DecomposedTask,
  OrchestrationContext,
  StageExecutionOutput,
  StageRunnerFn,
} from './WorkflowTypes.ts';

export class StageExecutor {
  static async runTask<T>(params: {
    task: DecomposedTask;
    ctx: OrchestrationContext;
    runner: StageRunnerFn<T>;
    onNodeUpdate?: (node: OrchestrationNodeRecord) => Promise<void> | void;
  }): Promise<StageExecutionOutput<T>> {
    const { task, ctx, runner, onNodeUpdate } = params;
    const node = ctx.nodes.find((n) => n.stageId === task.stageId);
    const startMs = Date.now();
    const startTime = new Date(startMs).toISOString();

    if (ctx.signal?.aborted) {
      if (node) {
        node.status = 'SKIPPED';
        node.validationStatus = 'FAILED';
        node.errorDetails = 'Aborted before stage execution started.';
        if (onNodeUpdate) await onNodeUpdate(node);
      }
      return {
        stageId: task.stageId,
        status: 'SKIPPED',
        retryCount: 0,
        durationMs: 0,
        validationStatus: 'FAILED',
        errorDetails: 'Aborted before stage execution started.',
      };
    }

    if (node) {
      node.status = 'RUNNING';
      node.startTime = startTime;
      if (onNodeUpdate) await onNodeUpdate(node);
    }

    try {
      const { value, retryCount } = await RetryManager.executeWithRetry({
        policy: task.retryPolicy,
        operationName: task.stageId,
        fn: async () => {
          if (ctx.signal?.aborted) {
            throw new Error(`Stage ${task.stageId} aborted`);
          }
          return await this.withTimeout(runner(task, ctx), task.timeoutMs, task.stageId, ctx.signal);
        },
      });

      const endTime = new Date().toISOString();
      const durationMs = value.durationMs || Date.now() - startMs;

      if (node) {
        node.status = value.status;
        node.selectedProvider = value.provider ?? null;
        node.selectedModel = value.model ?? null;
        node.validationStatus = value.validationStatus;
        node.retryCount = Math.max(retryCount, value.retryCount);
        node.endTime = endTime;
        node.durationMs = durationMs;
        node.tokensUsed = value.tokensUsed ?? null;
        node.estimatedCostUsd = value.estimatedCostUsd ?? null;
        node.inputSummary = value.inputSummary;
        node.outputSummary = value.outputSummary;
        node.errorDetails = value.errorDetails ?? null;
        if (onNodeUpdate) await onNodeUpdate(node);
      }

      return {
        ...value,
        retryCount: Math.max(retryCount, value.retryCount),
        durationMs,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Stage execution failed';
      const endTime = new Date().toISOString();
      const durationMs = Date.now() - startMs;

      if (node) {
        node.status = 'FAILED';
        node.validationStatus = 'FAILED';
        node.endTime = endTime;
        node.durationMs = durationMs;
        node.errorDetails = msg;
        if (onNodeUpdate) await onNodeUpdate(node);
      }

      return {
        stageId: task.stageId,
        status: 'FAILED',
        retryCount: task.retryPolicy.maxRetries,
        durationMs,
        validationStatus: 'FAILED',
        errorDetails: msg,
      };
    }
  }

  private static async withTimeout<T>(
    promise: Promise<T>,
    timeoutMs: number,
    label: string,
    signal?: AbortSignal
  ): Promise<T> {
    if ((!timeoutMs || timeoutMs <= 0) && !signal) return promise;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onAbort: (() => void) | undefined;
    try {
      return await Promise.race([
        promise,
        new Promise<T>((_, reject) => {
          if (timeoutMs > 0) {
            timer = setTimeout(
              () => reject(new Error(`Stage ${label} exceeded timeout (${timeoutMs}ms)`)),
              timeoutMs
            );
          }
          if (signal) {
            if (signal.aborted) {
              reject(new Error(`Stage ${label} aborted`));
              return;
            }
            onAbort = () => reject(new Error(`Stage ${label} aborted`));
            signal.addEventListener('abort', onAbort, { once: true });
          }
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
      if (signal && onAbort) signal.removeEventListener('abort', onAbort);
    }
  }
}
