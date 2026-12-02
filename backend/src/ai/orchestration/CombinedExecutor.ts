import { OrchestrationNodeRecord } from '../../../../shared/types.ts';
import { SequentialExecutor } from './SequentialExecutor.ts';
import { StageExecutor } from './StageExecutor.ts';
import {
  DecomposedTask,
  OrchestrationContext,
  StageExecutionOutput,
  StageRunnerFn,
} from './WorkflowTypes.ts';

export class CombinedExecutor {
  /**
   * Dependency-driven concurrent DAG scheduler supporting sequential gates,
   * parallel fan-out branches, soft dependencies, and conditional stages.
   * Any node whose upstream dependencies are satisfied launches immediately
   * without stalling behind unrelated sibling branches.
   */
  static async runPlan(params: {
    tasks: DecomposedTask[];
    ctx: OrchestrationContext;
    runners: Record<string, StageRunnerFn>;
    concurrencyLimit?: number;
    signal?: AbortSignal;
    onNodeUpdate?: (node: OrchestrationNodeRecord) => Promise<void> | void;
  }): Promise<{
    outputs: StageExecutionOutput[];
    haltedEarly: boolean;
    haltStatus?: 'FAILED' | 'AWAITING_CLARIFICATION' | 'AWAITING_AUTH';
  }> {
    const {
      tasks,
      ctx,
      runners,
      concurrencyLimit = 5,
      signal = ctx.signal,
      onNodeUpdate,
    } = params;

    if (tasks.length === 0) {
      return { outputs: [], haltedEarly: false };
    }

    const hasParallelTasks = tasks.some((t) => t.executionType === 'parallel');
    if (!hasParallelTasks || concurrencyLimit <= 1) {
      const seqOut = await SequentialExecutor.run({
        tasks,
        ctx,
        runners,
        onNodeUpdate,
        stopOnFailure: true,
      });
      const last = seqOut[seqOut.length - 1];
      if (
        last &&
        (last.status === 'FAILED' ||
          last.status === 'AWAITING_CLARIFICATION' ||
          last.status === 'AWAITING_AUTH')
      ) {
        return {
          outputs: seqOut,
          haltedEarly: true,
          haltStatus: last.status,
        };
      }
      return { outputs: seqOut, haltedEarly: false };
    }

    const activeTaskIds = new Set(tasks.map((t) => t.stageId));
    const resultsById = new Map<string, StageExecutionOutput>();
    const inFlight = new Set<string>();
    const parallelGroups = new Map<string, DecomposedTask[]>();

    for (const task of tasks) {
      if (task.executionType === 'parallel' && task.parallelGroup) {
        const list = parallelGroups.get(task.parallelGroup) || [];
        list.push(task);
        parallelGroups.set(task.parallelGroup, list);
      }
    }

    let haltedEarly = false;
    let haltStatus: 'FAILED' | 'AWAITING_CLARIFICATION' | 'AWAITING_AUTH' | undefined;

    const isDependencySettled = (depId: string): boolean => {
      if (!activeTaskIds.has(depId)) {
        // Resumed-from-clarification: already completed prior to resume
        const node = ctx.nodes.find((n) => n.stageId === depId);
        return !node || node.status !== 'PENDING';
      }
      return resultsById.has(depId);
    };

    const isHardDependencyFailed = (depId: string): boolean => {
      const res = resultsById.get(depId);
      if (res) {
        return (
          res.status === 'FAILED' ||
          (res.status === 'SKIPPED' && res.validationStatus === 'FAILED')
        );
      }
      if (!activeTaskIds.has(depId)) {
        const node = ctx.nodes.find((n) => n.stageId === depId);
        return Boolean(
          node &&
            (node.status === 'FAILED' ||
              (node.status === 'SKIPPED' && node.validationStatus === 'FAILED'))
        );
      }
      return false;
    };

    const skipTask = (
      task: DecomposedTask,
      reason: string,
      validationStatus: 'FAILED' | 'NOT_APPLICABLE' = 'FAILED'
    ): Promise<void> | null => {
      if (resultsById.has(task.stageId) || inFlight.has(task.stageId)) return null;
      const node = ctx.nodes.find((n) => n.stageId === task.stageId);
      if (node) {
        node.status = 'SKIPPED';
        node.validationStatus = validationStatus;
        node.errorDetails = reason;
      }
      resultsById.set(task.stageId, {
        stageId: task.stageId,
        status: 'SKIPPED',
        retryCount: 0,
        durationMs: 0,
        validationStatus,
        errorDetails: reason,
      });
      if (node && onNodeUpdate) {
        return Promise.resolve(onNodeUpdate(node)).catch(() => {});
      }
      return null;
    };

    await new Promise<void>((resolve) => {
      let finished = false;
      let pendingNotifications = 0;

      const finish = () => {
        if (finished) return;
        finished = true;
        if (signal && onAbortHandler) {
          signal.removeEventListener('abort', onAbortHandler);
        }
        resolve();
      };

      const checkDone = () => {
        if (finished) return;
        const allSettled = resultsById.size === tasks.length && pendingNotifications === 0;
        const abortedOrHaltedAndDrained =
          (haltedEarly || signal?.aborted) && inFlight.size === 0 && pendingNotifications === 0;
        if (allSettled || abortedOrHaltedAndDrained) {
          finish();
        }
      };

      const onAbortHandler = () => {
        checkDone();
      };
      if (signal) {
        signal.addEventListener('abort', onAbortHandler, { once: true });
      }

      const scheduleReady = () => {
        if (finished) return;

        // 1. Cascade-skip any unstarted tasks whose hard upstream dependencies failed
        let propagated = true;
        while (propagated) {
          propagated = false;
          for (const task of tasks) {
            if (resultsById.has(task.stageId) || inFlight.has(task.stageId)) continue;
            const failedDep = task.dependencies.find(isHardDependencyFailed);
            if (failedDep) {
              propagated = true;
              const notifyPromise = skipTask(
                task,
                `Skipped because upstream dependency "${failedDep}" did not complete.`
              );
              if (notifyPromise) {
                pendingNotifications += 1;
                void notifyPromise.finally(() => {
                  pendingNotifications -= 1;
                  checkDone();
                });
              }
            }
          }
        }

        if (haltedEarly || signal?.aborted) {
          checkDone();
          return;
        }

        // 2. Launch all ready tasks up to concurrencyLimit
        for (const task of tasks) {
          if (inFlight.size >= concurrencyLimit) break;
          if (haltedEarly || signal?.aborted) break;
          if (resultsById.has(task.stageId) || inFlight.has(task.stageId)) continue;

          const allDepsSettled =
            task.dependencies.every(isDependencySettled) &&
            (task.softDependencies ?? []).every(isDependencySettled);

          if (!allDepsSettled) continue;

          const failedHardDep = task.dependencies.find(isHardDependencyFailed);
          if (failedHardDep) continue;

          const runner = runners[task.stageId];
          if (!runner) {
            resultsById.set(task.stageId, {
              stageId: task.stageId,
              status: 'FAILED',
              retryCount: 0,
              durationMs: 0,
              validationStatus: 'FAILED',
              errorDetails: `Missing runner for stage ${task.stageId}`,
            });
            haltedEarly = true;
            haltStatus = 'FAILED';
            break;
          }

          inFlight.add(task.stageId);
          void StageExecutor.runTask({
            task,
            ctx,
            runner,
            onNodeUpdate,
          })
            .then((out) => {
              inFlight.delete(task.stageId);
              resultsById.set(task.stageId, out);

              if (
                out.status === 'AWAITING_CLARIFICATION' ||
                out.status === 'AWAITING_AUTH'
              ) {
                haltedEarly = true;
                haltStatus = out.status;
              } else if (out.status === 'FAILED') {
                if (task.executionType !== 'parallel') {
                  haltedEarly = true;
                  haltStatus = 'FAILED';
                } else if (task.stageId === 'clause_extraction' && ctx.completedChunks === 0) {
                  haltedEarly = true;
                  haltStatus = 'FAILED';
                } else if (task.parallelGroup) {
                  const group = parallelGroups.get(task.parallelGroup) || [];
                  const allGroupDone = group.every((g) => resultsById.has(g.stageId));
                  const groupSucceeded = group.some(
                    (g) => resultsById.get(g.stageId)?.status === 'COMPLETED'
                  );
                  if (allGroupDone && !groupSucceeded) {
                    haltedEarly = true;
                    haltStatus = 'FAILED';
                  }
                }
              }

              scheduleReady();
            })
            .catch((err) => {
              inFlight.delete(task.stageId);
              resultsById.set(task.stageId, {
                stageId: task.stageId,
                status: 'FAILED',
                retryCount: 0,
                durationMs: 0,
                validationStatus: 'FAILED',
                errorDetails: err instanceof Error ? err.message : 'Unexpected DAG stage error',
              });
              haltedEarly = true;
              haltStatus = 'FAILED';
              scheduleReady();
            });
        }

        // Guard against stalled DAG if no tasks are inFlight and not all settled
        if (
          inFlight.size === 0 &&
          pendingNotifications === 0 &&
          resultsById.size < tasks.length &&
          !haltedEarly &&
          !signal?.aborted
        ) {
          haltedEarly = true;
          haltStatus = 'FAILED';
        }

        checkDone();
      };

      scheduleReady();
    });

    const outputs = tasks
      .map((t) => resultsById.get(t.stageId))
      .filter((out): out is StageExecutionOutput => Boolean(out));

    return {
      outputs,
      haltedEarly,
      haltStatus,
    };
  }
}
