import { OrchestrationNodeRecord } from '../../../../shared/types.ts';
import { StageExecutor } from './StageExecutor.ts';
import {
  DecomposedTask,
  OrchestrationContext,
  StageExecutionOutput,
  StageRunnerFn,
} from './WorkflowTypes.ts';

export class SequentialExecutor {
  /**
   * Executes ordered tasks strictly one after another, checking dependencies
   * so failed required upstream dependencies block or skip downstream stages safely.
   */
  static async run(params: {
    tasks: DecomposedTask[];
    ctx: OrchestrationContext;
    runners: Record<string, StageRunnerFn>;
    onNodeUpdate?: (node: OrchestrationNodeRecord) => Promise<void> | void;
    stopOnFailure?: boolean;
  }): Promise<StageExecutionOutput[]> {
    const { tasks, ctx, runners, onNodeUpdate, stopOnFailure = true } = params;
    const results: StageExecutionOutput[] = [];

    for (const task of tasks) {
      const unmetDep = task.dependencies.find((depId) => {
        const depNode = ctx.nodes.find((n) => n.stageId === depId);
        return (
          depNode &&
          (depNode.status === 'FAILED' ||
            (depNode.status === 'SKIPPED' && depNode.validationStatus === 'FAILED'))
        );
      });

      if (unmetDep) {
        const node = ctx.nodes.find((n) => n.stageId === task.stageId);
        if (node) {
          node.status = 'SKIPPED';
          node.validationStatus = 'FAILED';
          node.errorDetails = `Skipped because upstream dependency "${unmetDep}" did not complete.`;
          if (onNodeUpdate) await onNodeUpdate(node);
        }
        results.push({
          stageId: task.stageId,
          status: 'SKIPPED',
          retryCount: 0,
          durationMs: 0,
          validationStatus: 'FAILED',
          errorDetails: `Skipped due to failed dependency: ${unmetDep}`,
        });
        continue;
      }

      const runner = runners[task.stageId];
      if (!runner) {
        throw new Error(`No runner registered for stage ${task.stageId}`);
      }

      const out = await StageExecutor.runTask({
        task,
        ctx,
        runner,
        onNodeUpdate,
      });
      results.push(out);

      if ((out.status === 'FAILED' || out.status === 'AWAITING_CLARIFICATION' || out.status === 'AWAITING_AUTH') && stopOnFailure) {
        break;
      }
    }

    return results;
  }
}
