import { ConditionalRuleTrace, OrchestrationNodeRecord } from '../../../../shared/types.ts';
import { ClarificationManager } from './ClarificationManager.ts';
import { HumanReviewManager } from './HumanReviewManager.ts';
import { StageExecutor } from './StageExecutor.ts';
import {
  DecomposedTask,
  OrchestrationContext,
  StageExecutionOutput,
  StageRunnerFn,
} from './WorkflowTypes.ts';

export class ConditionalExecutor {
  static evaluateConditions(ctx: OrchestrationContext): ConditionalRuleTrace[] {
    const now = new Date().toISOString();
    const traces: ConditionalRuleTrace[] = [];

    // Condition A: Incomplete / ambiguous contract -> Clarification
    const clarity = ClarificationManager.evaluateDocument({
      document: ctx.document,
      analysisId: ctx.analysisId,
      workflowId: ctx.workflowId,
      skipClarification: ctx.skipClarification,
    });
    traces.push({
      ruleCode: 'CONDITION_A',
      ruleName: 'Incomplete or Ambiguous Contract Check',
      triggered: clarity.needsClarification,
      reason: clarity.needsClarification
        ? clarity.detectedGaps.join(' ')
        : 'Contract text meets completeness threshold.',
      actionTaken: clarity.needsClarification
        ? 'Pause execution at CLARIFICATION_GATE and request user input.'
        : 'Proceed directly to parallel extraction fan-out.',
      evaluatedAt: now,
    });

    // Condition B: Multi-chunk (>2), Critical risk, or Low Confidence (<0.65) -> Deep Clause Review
    const hasCriticalOrLowConf = ctx.findings.some(
      (f) => f.severity === 'CRITICAL' || f.confidence < 0.65
    );
    const isComplex = ctx.document.chunks.length > 2;
    const triggerB = hasCriticalOrLowConf || isComplex;
    traces.push({
      ruleCode: 'CONDITION_B',
      ruleName: 'Deep Clause Review Trigger',
      triggered: triggerB,
      reason: triggerB
        ? isComplex
          ? `Multi-chunk contract (${ctx.document.chunks.length} chunks) requiring cross-section review.`
          : 'Critical risk or confidence < 0.65 detected in initial findings.'
        : 'Standard risk profile; deep clause review not required.',
      actionTaken: triggerB
        ? 'Execute DEEP_CLAUSE_REVIEW focused on critical/low-confidence clauses.'
        : 'Skip DEEP_CLAUSE_REVIEW to optimize latency and cost.',
      evaluatedAt: now,
    });

    // Condition C: Model Disagreement / Evidence Mismatch / Critical -> Adjudication & Human Review
    const hasDispute = ctx.findings.some(
      (f) =>
        f.verificationStatus === 'DISAGREEMENT' ||
        f.verificationStatus === 'EVIDENCE_MISMATCH' ||
        f.verificationStatus === 'UNSUPPORTED' ||
        f.severity === 'CRITICAL'
    );
    traces.push({
      ruleCode: 'CONDITION_C',
      ruleName: 'Verification Dispute & Critical Escalation',
      triggered: hasDispute,
      reason: hasDispute
        ? 'Disagreement, evidence mismatch, unsupported quote, or critical severity finding detected.'
        : 'No verification disputes or critical triggers present.',
      actionTaken: hasDispute
        ? 'Trigger 3rd-model adjudication (if available) and escalate to HUMAN_REVIEW_GATE.'
        : 'Auto-clear human review gate.',
      evaluatedAt: now,
    });

    // Condition D: Provider Failure -> Fallback / Retry
    const hasProviderFailures = ctx.providerFailures.length > 0 || Boolean(ctx.fallbackUsed);
    const recoveredViaFallback = Boolean(ctx.fallbackUsed) || (ctx.providerFailures.length > 0 && ctx.completedChunks > 0);
    traces.push({
      ruleCode: 'CONDITION_D',
      ruleName: 'Provider Failure & Fallback Guard',
      triggered: hasProviderFailures,
      reason:
        ctx.providerFailures.length > 0
          ? `${ctx.providerFailures.length} provider attempt failure(s) encountered.`
          : ctx.fallbackUsed
            ? 'Assigned primary model failed or was unavailable; gateway fallback activated.'
            : 'Primary provider executed cleanly.',
      actionTaken: hasProviderFailures
        ? recoveredViaFallback
          ? 'Switched transparently to accessible fallback model/provider.'
          : 'Workflow halted after provider failure (fallback disabled or exhausted).'
        : 'No fallback required.',
      evaluatedAt: now,
    });

    // Condition E: Validation Error -> Repair Prompt Retry
    const hadRepairs = ctx.totalRepairRetries > 0;
    const noModelOutputs = ctx.completedChunks === 0 && ctx.providerFailures.length > 0;
    traces.push({
      ruleCode: 'CONDITION_E',
      ruleName: 'Structured Schema Repair Guard',
      triggered: hadRepairs,
      reason: hadRepairs
        ? `${ctx.totalRepairRetries} structured JSON schema repair retry(s) executed.`
        : noModelOutputs
          ? 'Schema validation was skipped because upstream LLM processing failed.'
          : 'All model outputs conformed to Zod schemas on first pass.',
      actionTaken: hadRepairs
        ? 'Re-prompted model with explicit Zod field errors.'
        : noModelOutputs
          ? 'Skipped schema validation until a provider returns output.'
          : 'First-pass schema validation succeeded.',
      evaluatedAt: now,
    });

    // Condition F: Privacy-Optimized Routing
    const privacyMode = ctx.routingPolicy === 'privacy_optimized';
    traces.push({
      ruleCode: 'CONDITION_F',
      ruleName: 'Privacy Policy & PII Masking Enforcement',
      triggered: privacyMode,
      reason: privacyMode
        ? 'privacy_optimized policy active; local/self-hosted model preferred and PII masking enforced.'
        : `Standard cloud routing policy (${ctx.routingPolicy}) active.`,
      actionTaken: privacyMode
        ? 'Apply PII redaction mask in ContextManager and prioritize local provider.'
        : 'Standard context scoping.',
      evaluatedAt: now,
    });

    ctx.conditionalTraces = traces;
    return traces;
  }

  static async runConditionalTask(params: {
    task: DecomposedTask;
    shouldExecute: boolean;
    skipReason: string;
    ctx: OrchestrationContext;
    runner: StageRunnerFn;
    onNodeUpdate?: (node: OrchestrationNodeRecord) => Promise<void> | void;
  }): Promise<StageExecutionOutput> {
    const { task, shouldExecute, skipReason, ctx, runner, onNodeUpdate } = params;
    if (!shouldExecute) {
      const node = ctx.nodes.find((n) => n.stageId === task.stageId);
      if (node) {
        node.status = 'SKIPPED';
        node.validationStatus = 'NOT_APPLICABLE';
        node.outputSummary = skipReason;
        if (onNodeUpdate) await onNodeUpdate(node);
      }
      return {
        stageId: task.stageId,
        status: 'SKIPPED',
        retryCount: 0,
        durationMs: 0,
        validationStatus: 'NOT_APPLICABLE',
        outputSummary: skipReason,
      };
    }

    return StageExecutor.runTask({
      task,
      ctx,
      runner,
      onNodeUpdate,
    });
  }

  static async evaluateHumanReview(ctx: OrchestrationContext) {
    return HumanReviewManager.evaluateAndAssign(ctx.findings, {
      organizationId: ctx.document.organizationId || ctx.user.organizationId || 'org-default',
      ownerId: ctx.user.id,
    });
  }
}
