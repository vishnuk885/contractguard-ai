import { db } from '../../db/store.ts';
import {
  AIWorkflowRecord,
  ClarificationRequest,
  ConditionalRuleTrace,
  ContractAnalysisRecord,
  OrchestrationNodeRecord,
  WorkflowStageName,
  WorkflowStageRecord,
} from '../../../../shared/types.ts';
import { OrchestrationContext } from './WorkflowTypes.ts';

export const WORKFLOW_STAGES: Array<{ stage: WorkflowStageName; deps: WorkflowStageName[] }> = [
  { stage: 'USER_INPUT', deps: [] },
  { stage: 'PREPROCESSING', deps: ['USER_INPUT'] },
  { stage: 'MODEL_SELECTION', deps: ['PREPROCESSING'] },
  { stage: 'PROMPT_ENGINEERING', deps: ['MODEL_SELECTION'] },
  { stage: 'LLM_PROCESSING', deps: ['PROMPT_ENGINEERING'] },
  { stage: 'STRUCTURED_OUTPUT', deps: ['LLM_PROCESSING'] },
  { stage: 'SCHEMA_VALIDATION', deps: ['STRUCTURED_OUTPUT'] },
  { stage: 'MULTI_MODEL_VERIFICATION', deps: ['SCHEMA_VALIDATION'] },
  { stage: 'BUSINESS_RULES', deps: ['MULTI_MODEL_VERIFICATION'] },
  { stage: 'AUTHORIZATION', deps: ['BUSINESS_RULES'] },
  { stage: 'DATABASE_ACTION', deps: ['AUTHORIZATION'] },
  { stage: 'AUDIT_LOG', deps: ['DATABASE_ACTION'] },
  { stage: 'FRONTEND_CONFIRMATION', deps: ['AUDIT_LOG'] },
];

export function createInitialStages(): WorkflowStageRecord[] {
  return WORKFLOW_STAGES.map((def, idx) => ({
    stepNumber: idx + 1,
    taskId: `task_${idx + 1}_${def.stage.toLowerCase()}`,
    stage: def.stage,
    dependencies: def.deps,
    executionType: 'sequential',
    status: 'PENDING',
    provider: null,
    model: null,
    startTime: null,
    endTime: null,
    durationMs: null,
    retryCount: 0,
    validationStatus: 'PENDING',
  }));
}

export class WorkflowManager {
  // Serializes DB workflow updates per workflowId so concurrent DAG branches never clobber each other
  private static writeQueues = new Map<string, Promise<void>>();

  private static enqueueWrite(workflowId: string, op: () => Promise<void>): Promise<void> {
    const prev = this.writeQueues.get(workflowId) ?? Promise.resolve();
    const next = prev
      .catch(() => undefined)
      .then(op)
      .finally(() => {
        if (this.writeQueues.get(workflowId) === next) {
          this.writeQueues.delete(workflowId);
        }
      });
    this.writeQueues.set(workflowId, next);
    return next;
  }

  static async flushWorkflowWrites(workflowId: string): Promise<void> {
    const pending = this.writeQueues.get(workflowId);
    if (pending) {
      await pending.catch(() => undefined);
    }
  }

  static computeMetrics(
    nodes: OrchestrationNodeRecord[],
    workflowStartMs: number
  ): NonNullable<AIWorkflowRecord['metrics']> {
    const completedNodes = nodes.filter((n) => n.status === 'COMPLETED').length;
    const totalTokens = nodes.reduce((sum, n) => sum + (n.tokensUsed ?? 0), 0);
    const estimatedCostUsd = Number(
      nodes.reduce((sum, n) => sum + (n.estimatedCostUsd ?? 0), 0).toFixed(6)
    );
    return {
      totalDurationMs: Math.max(1, Date.now() - workflowStartMs),
      totalTokens,
      estimatedCostUsd,
      completedNodes,
      totalNodes: nodes.length,
    };
  }

  static async updateClassicStage(
    workflowId: string,
    stages: WorkflowStageRecord[],
    stageName: WorkflowStageName,
    patch: Partial<WorkflowStageRecord>,
    currentStage?: WorkflowStageName
  ): Promise<void> {
    await this.updateClassicStagesBatch(
      workflowId,
      stages,
      [{ stageName, patch }],
      currentStage || stageName
    );
  }

  static async updateClassicStagesBatch(
    workflowId: string,
    stages: WorkflowStageRecord[],
    updates: Array<{ stageName: WorkflowStageName; patch: Partial<WorkflowStageRecord> }>,
    currentStage?: WorkflowStageName,
    extraPatch?: Partial<AIWorkflowRecord>
  ): Promise<void> {
    for (const { stageName, patch } of updates) {
      const target = stages.find((s) => s.stage === stageName);
      if (target) {
        Object.assign(target, patch);
      }
    }
    const lastStage = updates[updates.length - 1]?.stageName;
    await this.enqueueWrite(workflowId, async () => {
      await db.updateById('workflows', workflowId, {
        ...(currentStage || lastStage ? { currentStage: currentStage || lastStage } : {}),
        stages: stages.map((s) => ({ ...s })),
        ...extraPatch,
      });
    });
  }

  static async syncNodes(
    workflowId: string,
    ctx: OrchestrationContext,
    workflowStartMs: number,
    conditionalTraces?: ConditionalRuleTrace[]
  ): Promise<void> {
    const snapshotNodes = ctx.nodes.map((n) => ({ ...n }));
    const snapshotTraces = conditionalTraces ? [...conditionalTraces] : undefined;
    await this.enqueueWrite(workflowId, async () => {
      const metrics = this.computeMetrics(snapshotNodes, workflowStartMs);
      await db.updateById('workflows', workflowId, {
        orchestrationNodes: snapshotNodes,
        metrics,
        ...(snapshotTraces ? { conditionalTraces: snapshotTraces } : {}),
      });
    });
  }

  static async pauseForClarification(params: {
    analysisId: string;
    workflowId: string;
    stages: WorkflowStageRecord[];
    ctx: OrchestrationContext;
    clarificationRequest: ClarificationRequest;
    workflowStartMs: number;
  }): Promise<{ analysis: ContractAnalysisRecord; workflow: AIWorkflowRecord }> {
    const { analysisId, workflowId, stages, ctx, clarificationRequest, workflowStartMs } = params;
    await this.flushWorkflowWrites(workflowId);

    const metrics = this.computeMetrics(ctx.nodes, workflowStartMs);

    const gateNode = ctx.nodes.find((n) => n.stageId === 'clarification_gate');
    if (gateNode) {
      gateNode.status = 'AWAITING_CLARIFICATION';
      gateNode.validationStatus = 'PENDING';
      gateNode.outputSummary = clarificationRequest.reason;
    }

    const [analysis, workflow] = await Promise.all([
      db.updateById('analyses', analysisId, {
        status: 'AWAITING_CLARIFICATION',
        primaryProvider: ctx.primaryProvider,
        primaryModel: ctx.primaryModel,
        clarificationRequest,
        errorMessage: null,
      }),
      db.updateById('workflows', workflowId, {
        overallStatus: 'AWAITING_CLARIFICATION',
        currentStage: 'PREPROCESSING',
        stages: stages.map((s) => ({ ...s })),
        orchestrationNodes: ctx.nodes.map((n) => ({ ...n })),
        conditionalTraces: ctx.conditionalTraces,
        clarificationRequest,
        metrics,
      }),
    ]);

    return { analysis: analysis!, workflow: workflow! };
  }

  static async markDownstreamSkipped(
    workflowId: string,
    stages: WorkflowStageRecord[],
    ctx: OrchestrationContext,
    fromClassicStage: WorkflowStageName,
    reason: string,
    workflowStartMs: number
  ): Promise<void> {
    await this.flushWorkflowWrites(workflowId);

    const idx = stages.findIndex((s) => s.stage === fromClassicStage);
    if (idx >= 0) {
      for (let i = idx + 1; i < stages.length; i++) {
        if (stages[i].status === 'PENDING') {
          stages[i].status = 'SKIPPED';
          stages[i].validationStatus = 'FAILED';
          stages[i].details = reason;
        }
      }
    }
    for (const node of ctx.nodes) {
      if (node.status === 'PENDING') {
        node.status = 'SKIPPED';
        node.validationStatus = 'FAILED';
        node.errorDetails = reason;
      }
    }
    await db.updateById('workflows', workflowId, {
      overallStatus: 'FAILED',
      currentStage: fromClassicStage,
      stages: stages.map((s) => ({ ...s })),
      orchestrationNodes: ctx.nodes.map((n) => ({ ...n })),
      conditionalTraces: ctx.conditionalTraces,
      metrics: this.computeMetrics(ctx.nodes, workflowStartMs),
    });
  }
}
