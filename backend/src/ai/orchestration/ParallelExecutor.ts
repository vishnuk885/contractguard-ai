import { OrchestrationNodeRecord } from '../../../../shared/types.ts';
import { StageExecutor } from './StageExecutor.ts';
import {
  DecomposedTask,
  OrchestrationContext,
  StageExecutionOutput,
  StageRunnerFn,
} from './WorkflowTypes.ts';

export class ParallelExecutor {
  /**
   * Executes independent tasks concurrently up to `concurrencyLimit`,
   * preserving completed results even if a sibling branch fails.
   */
  static async run(params: {
    tasks: DecomposedTask[];
    ctx: OrchestrationContext;
    runners: Record<string, StageRunnerFn>;
    concurrencyLimit?: number;
    signal?: AbortSignal;
    onNodeUpdate?: (node: OrchestrationNodeRecord) => Promise<void> | void;
  }): Promise<{
    results: StageExecutionOutput[];
    succeededCount: number;
    failedCount: number;
    partialSuccess: boolean;
  }> {
    const { tasks, ctx, runners, concurrencyLimit = 4, signal, onNodeUpdate } = params;
    const results: StageExecutionOutput[] = new Array(tasks.length);
    let cursor = 0;

    const worker = async () => {
      while (cursor < tasks.length) {
        const idx = cursor;
        cursor += 1;
        const task = tasks[idx];
        if (signal?.aborted || ctx.signal?.aborted) {
          results[idx] = {
            stageId: task.stageId,
            status: 'SKIPPED',
            retryCount: 0,
            durationMs: 0,
            validationStatus: 'FAILED',
            errorDetails: 'Aborted before execution',
          };
          continue;
        }
        const runner = runners[task.stageId];
        if (!runner) {
          results[idx] = {
            stageId: task.stageId,
            status: 'FAILED',
            retryCount: 0,
            durationMs: 0,
            validationStatus: 'FAILED',
            errorDetails: `Missing runner for parallel stage ${task.stageId}`,
          };
          continue;
        }
        results[idx] = await StageExecutor.runTask({
          task,
          ctx,
          runner,
          onNodeUpdate,
        });
      }
    };

    const workerCount = Math.max(1, Math.min(concurrencyLimit, tasks.length));
    await Promise.all(Array.from({ length: workerCount }, () => worker()));

    const succeededCount = results.filter((r) => r.status === 'COMPLETED').length;
    const failedCount = results.filter((r) => r.status === 'FAILED').length;

    return {
      results,
      succeededCount,
      failedCount,
      partialSuccess: succeededCount > 0 && failedCount > 0,
    };
  }
}
