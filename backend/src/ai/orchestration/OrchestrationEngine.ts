import crypto from 'crypto';
import {
  ChunkAnalysisOutputSchema,
  ClassificationStageOutputSchema,
  MissingClauseStageOutputSchema,
  ObligationExtractionStageOutputSchema,
} from '../../../../shared/schemas.ts';
import { getLanguageDefinition, isSupportedLanguageCode } from '../../../../shared/languages.ts';
import {
  AIWorkflowRecord,
  AnalysisStreamEvent,
  AnalysisStreamEventType,
  ChunkProgress,
  ContractAnalysisRecord,
  ContractObligation,
  DocumentRecord,
  ExecutionType,
  ExtractedClause,
  MissingClauseItem,
  OrchestrationNodeRecord,
  ProviderId,
  RiskFinding,
  RoutingPolicy,
  SelectionMode,
  SupportedLanguageCode,
  UserDTO,
  WorkflowStageName,
  WorkflowStageRecord,
} from '../../../../shared/types.ts';
import {
  buildFieldProvenanceReport,
  detectDocumentCategory,
  detectPlaceholdersAndCompleteness,
} from '../../analysis/DocumentProcessor.ts';
import {
  verifyObligationsAgainstDocument,
  verifyQuoteAgainstDocument,
} from '../../analysis/EvidenceVerifier.ts';
import {
  computeDeterministicRiskScore,
  createUnavailableRiskScore,
} from '../../analysis/RiskScorer.ts';
import { BusinessRuleEngine } from '../../business-rules/BusinessRuleEngine.ts';
import { env } from '../../config/env.ts';
import { db } from '../../db/store.ts';
import { recordAuditLog } from '../../services/auditService.ts';
import { aiGateway } from '../gateway/AIGateway.ts';
import { AIProviderError } from '../providers/ProviderAdapter.ts';
import { PromptRegistry } from '../prompts/PromptRegistry.ts';
import { ModelRegistry } from '../registry/ModelRegistry.ts';
import {
  AI_ANALYSIS_UNAVAILABLE_MESSAGE,
  ModelRouter,
  RoutingSelection,
} from '../routing/ModelRouter.ts';
import { PreRoutingEngine } from '../routing/PreRoutingEngine.ts';
import { getActiveGeminiModel } from '../usage/pricingConfig.ts';
import {
  LEGAL_WARNING,
  SINGLE_MODEL_NOTICE,
  VerificationEngine,
  parseJsonSafe,
  runWithSchemaRepair,
} from '../verification/VerificationEngine.ts';
import { AnalysisStreamBus } from './AnalysisStreamBus.ts';
import { ClarificationManager } from './ClarificationManager.ts';
import { CombinedExecutor } from './CombinedExecutor.ts';
import { ConditionalExecutor } from './ConditionalExecutor.ts';
import { ContextManager } from './ContextManager.ts';
import { HumanReviewManager } from './HumanReviewManager.ts';
import { WorkflowManager, createInitialStages } from './WorkflowManager.ts';
import {
  DecomposedTask,
  OrchestrationContext,
  OrchestrationRunResult,
  StageRunnerFn,
} from './WorkflowTypes.ts';
import { WorkflowPlanner } from './WorkflowPlanner.ts';
import { IntermediateResultManager, WorkflowValidator } from './WorkflowValidator.ts';
import { z } from 'zod';

const DeepClauseReviewSchema = z.object({
  notes: z.array(z.string()).default([]),
  adjustedSeverities: z
    .array(
      z.object({
        findingId: z.string(),
        confidenceAdjustment: z.number().min(-0.3).max(0.3).optional(),
        rationale: z.string(),
      })
    )
    .default([]),
});

export interface StartAnalysisParams {
  user: UserDTO;
  document: DocumentRecord;
  routingPolicy: RoutingPolicy;
  selectionMode: SelectionMode;
  executionPattern?: ExecutionType;
  manualPrimary?: { provider: ProviderId; model: string };
  manualVerifier?: { provider: ProviderId; model: string };
  analysisOutputLanguage?: 'auto' | SupportedLanguageCode;
  budgetAuthorized?: boolean;
  allowFallback?: boolean;
  skipClarification?: boolean;
  async?: boolean;
  streamTokens?: boolean;
  idempotencyKey?: string;
  ipAddress?: string;
  signal?: AbortSignal;
  onStreamEvent?: (event: AnalysisStreamEvent) => void | Promise<void>;
}

export class OrchestrationEngine {
  static async startAnalysis(params: StartAnalysisParams): Promise<OrchestrationRunResult> {
    const {
      user,
      document,
      routingPolicy,
      selectionMode,
      executionPattern = 'combined',
      manualPrimary,
      manualVerifier,
      analysisOutputLanguage,
      budgetAuthorized,
      allowFallback,
      skipClarification,
      async: runAsync = false,
      streamTokens = false,
      idempotencyKey,
      ipAddress,
      signal,
      onStreamEvent,
    } = params;

    const analysisId = db.newId();
    const workflowId = db.newId();
    const stages = createInitialStages();
    const { plan, initialNodes } = WorkflowPlanner.createPlan({
      workflowId,
      analysisId,
      document,
      routingPolicy,
      executionPattern,
    });

    const initialScore = createUnavailableRiskScore('NOT_EVALUATED');
    const analysis = await db.insert('analyses', {
      id: analysisId,
      documentId: document.id,
      ownerId: user.id,
      organizationId: document.organizationId || user.organizationId || 'org-default',
      workflowId,
      status: 'RUNNING',
      routingPolicy,
      selectionMode,
      routingMode: selectionMode === 'manual' ? 'MANUAL' : 'AUTO',
      primaryProvider: null,
      primaryModel: null,
      recommendedProvider: null,
      recommendedModel: null,
      selectedPrimaryProvider: null,
      selectedPrimaryModel: null,
      userSelectedProvider: manualPrimary?.provider ?? null,
      userSelectedModel: manualPrimary?.model ?? null,
      fallbackProvider: null,
      fallbackModel: null,
      actualAnalysisProvider: null,
      actualAnalysisModel: null,
      primaryExecutionStatus: 'NOT_STARTED',
      primaryFailureReason: null,
      fallbackAttempted: false,
      fallbackExecutionStatus: 'NOT_NEEDED',
      fallbackFailureReason: null,
      routingReason: null,
      routingTimestamp: null,
      manualOverrideWarning: null,
      verifierProvider: null,
      verifierModel: null,
      adjudicatorProvider: null,
      adjudicatorModel: null,
      independentVerificationAvailable: false,
      verificationNotice: 'Verification: NOT STARTED',
      legalDisclaimer: LEGAL_WARNING,
      extractedMetadata: null,
      clauses: [],
      findings: [],
      obligations: [],
      missingClauses: [],
      riskScoring: initialScore,
      chunkProgress: {
        totalChunks: document.chunks.length,
        completedChunks: 0,
        failedChunks: 0,
        remainingChunks: document.chunks.length,
        partialStatus: 'NOT_STARTED',
      },
      clarificationRequest: null,
      fallbackUsed: false,
      fallbackDetails: null,
      sourceLanguage: document.primaryLanguage || 'en',
      analysisOutputLanguage: analysisOutputLanguage || user.contractAnalysisLanguage || 'auto',
      languageCapabilitiesNote:
        getLanguageDefinition(document.primaryLanguage || 'en').capabilities.limitationNote || null,
      errorCode: null,
    });

    const workflow = await db.insert('workflows', {
      id: workflowId,
      analysisId,
      documentId: document.id,
      ownerId: user.id,
      currentStage: 'USER_INPUT',
      overallStatus: 'RUNNING',
      executionPattern,
      stages,
      orchestrationNodes: initialNodes,
      conditionalTraces: [],
      clarificationRequest: null,
      metrics: {
        totalDurationMs: 0,
        totalTokens: 0,
        estimatedCostUsd: 0,
        completedNodes: 0,
        totalNodes: initialNodes.length,
      },
    });

    AnalysisStreamBus.createChannel(analysisId, workflowId);

    if (runAsync) {
      void this.executePreparedWorkflow({
        user,
        document,
        analysisId,
        workflowId,
        routingPolicy,
        selectionMode,
        planTasks: plan.tasks,
        nodes: initialNodes,
        stages,
        manualPrimary,
        manualVerifier,
        analysisOutputLanguage,
        budgetAuthorized,
        allowFallback,
        skipClarification,
        streamTokens,
        idempotencyKey,
        ipAddress,
        signal,
        onStreamEvent,
      }).catch(async (err) => {
        const msg = err instanceof Error ? err.message : 'Background orchestration error';
        await db.updateById('workflows', workflowId, { overallStatus: 'FAILED' });
        await db.updateById('analyses', analysisId, {
          status: 'FAILED',
          errorMessage: msg,
          riskScoring: createUnavailableRiskScore('UNAVAILABLE'),
          verificationNotice: 'Verification: NOT STARTED',
          fallbackUsed: false,
          fallbackDetails: null,
        });
        const errEvt = AnalysisStreamBus.emit(analysisId, workflowId, 'error', { error: msg });
        try {
          await onStreamEvent?.(errEvt);
        } catch {
          // Ignore callback error
        }
        AnalysisStreamBus.close(analysisId);
      });
      return { analysis, workflow };
    }

    return await this.executePreparedWorkflow({
      user,
      document,
      analysisId,
      workflowId,
      routingPolicy,
      selectionMode,
      planTasks: plan.tasks,
      nodes: initialNodes,
      stages,
      manualPrimary,
      manualVerifier,
      analysisOutputLanguage,
      budgetAuthorized,
      allowFallback,
      skipClarification,
      streamTokens,
      idempotencyKey,
      ipAddress,
      signal,
      onStreamEvent,
    });
  }

  static async resumeAfterClarification(params: {
    user: UserDTO;
    analysisId: string;
    answers: Record<string, string>;
    proceedAnyway?: boolean;
    ipAddress?: string;
    streamTokens?: boolean;
    signal?: AbortSignal;
    onStreamEvent?: (event: AnalysisStreamEvent) => void | Promise<void>;
  }): Promise<OrchestrationRunResult> {
    const analysis = await db.findById('analyses', params.analysisId);
    if (!analysis) throw new Error('Analysis not found');

    const workflow = await db.findById('workflows', analysis.workflowId);
    if (!workflow) throw new Error('Workflow not found');

    const document = await db.findById('documents', analysis.documentId);
    if (!document) throw new Error('Document not found');

    const updatedClarification = analysis.clarificationRequest
      ? ClarificationManager.applyAnswers(
          analysis.clarificationRequest,
          params.answers,
          params.proceedAnyway === true
        )
      : null;

    const { plan, initialNodes } = WorkflowPlanner.createPlan({
      workflowId: workflow.id,
      analysisId: analysis.id,
      document,
      routingPolicy: analysis.routingPolicy,
      executionPattern: workflow.executionPattern || 'combined',
    });

    // Preserve completed state of intake/screening and mark clarification_gate COMPLETED
    const nodes: OrchestrationNodeRecord[] =
      workflow.orchestrationNodes && workflow.orchestrationNodes.length > 0
        ? workflow.orchestrationNodes.map((n) => {
            if (n.stageId === 'clarification_gate') {
              return {
                ...n,
                status: 'COMPLETED',
                validationStatus: 'VALID',
                endTime: new Date().toISOString(),
                outputSummary: params.proceedAnyway
                  ? 'User bypassed clarification and authorized analysis continuation.'
                  : 'User provided clarification responses.',
              };
            }
            if (n.status === 'AWAITING_CLARIFICATION') {
              return { ...n, status: 'PENDING', validationStatus: 'PENDING' };
            }
            return { ...n };
          })
        : initialNodes;

    const stages = workflow.stages.length > 0 ? [...workflow.stages] : createInitialStages();

    await db.updateById('analyses', analysis.id, {
      status: 'RUNNING',
      clarificationRequest: updatedClarification,
    });
    await db.updateById('workflows', workflow.id, {
      overallStatus: 'RUNNING',
      clarificationRequest: updatedClarification,
      orchestrationNodes: nodes,
    });

    await recordAuditLog({
      actor: params.user,
      action: 'CLARIFICATION_SUBMITTED',
      resourceType: 'ContractAnalysis',
      resourceId: analysis.id,
      status: 'SUCCESS',
      details: params.proceedAnyway
        ? 'Clarification bypassed by user to proceed with draft analysis.'
        : `Clarification answers submitted for ${Object.keys(params.answers).length} field(s).`,
      ipAddress: params.ipAddress,
    });

    const manualPrimary =
      analysis.selectionMode === 'manual' && analysis.primaryProvider && analysis.primaryModel
        ? { provider: analysis.primaryProvider, model: analysis.primaryModel }
        : undefined;
    const manualVerifier =
      analysis.selectionMode === 'manual' && analysis.verifierProvider && analysis.verifierModel
        ? { provider: analysis.verifierProvider, model: analysis.verifierModel }
        : undefined;

    AnalysisStreamBus.createChannel(analysis.id, workflow.id);

    return await this.executePreparedWorkflow({
      user: params.user,
      document,
      analysisId: analysis.id,
      workflowId: workflow.id,
      routingPolicy: analysis.routingPolicy,
      selectionMode: analysis.selectionMode,
      planTasks: plan.tasks,
      nodes,
      stages,
      manualPrimary,
      manualVerifier,
      analysisOutputLanguage: analysis.analysisOutputLanguage || params.user.contractAnalysisLanguage || 'auto',
      budgetAuthorized: true,
      skipClarification: true,
      streamTokens: params.streamTokens,
      clarificationRequest: updatedClarification,
      clarificationAnswers: params.answers,
      ipAddress: params.ipAddress,
      resumedFromClarification: true,
      signal: params.signal,
      onStreamEvent: params.onStreamEvent,
    });
  }

  private static async executePreparedWorkflow(params: {
    user: UserDTO;
    document: DocumentRecord;
    analysisId: string;
    workflowId: string;
    routingPolicy: RoutingPolicy;
    selectionMode: SelectionMode;
    planTasks: DecomposedTask[];
    nodes: OrchestrationNodeRecord[];
    stages: WorkflowStageRecord[];
    manualPrimary?: { provider: ProviderId; model: string };
    manualVerifier?: { provider: ProviderId; model: string };
    analysisOutputLanguage?: 'auto' | SupportedLanguageCode;
    budgetAuthorized?: boolean;
    allowFallback?: boolean;
    skipClarification?: boolean;
    streamTokens?: boolean;
    clarificationRequest?: ContractAnalysisRecord['clarificationRequest'];
    clarificationAnswers?: Record<string, string>;
    idempotencyKey?: string;
    ipAddress?: string;
    resumedFromClarification?: boolean;
    signal?: AbortSignal;
    onStreamEvent?: (event: AnalysisStreamEvent) => void | Promise<void>;
  }): Promise<OrchestrationRunResult> {
    const workflowStartMs = Date.now();
    const {
      user,
      document,
      analysisId,
      workflowId,
      routingPolicy,
      selectionMode,
      planTasks,
      nodes,
      stages,
      manualPrimary,
      manualVerifier,
      analysisOutputLanguage: rawOutputLang,
      budgetAuthorized,
      allowFallback,
      skipClarification,
      streamTokens = false,
      clarificationRequest,
      clarificationAnswers,
      idempotencyKey,
      ipAddress,
      resumedFromClarification,
      signal,
      onStreamEvent,
    } = params;

    const emitEvent = (
      type: AnalysisStreamEventType,
      payload: Omit<AnalysisStreamEvent, 'eventId' | 'sequence' | 'type' | 'analysisId' | 'workflowId' | 'timestamp'> = {}
    ) => {
      const event = AnalysisStreamBus.emit(analysisId, workflowId, type, payload);
      if (onStreamEvent) {
        try {
          const maybePromise = onStreamEvent(event);
          if (maybePromise && typeof (maybePromise as Promise<void>).catch === 'function') {
            (maybePromise as Promise<void>).catch(() => undefined);
          }
        } catch {
          // Never let stream callback errors break orchestration
        }
      }
    };

    const makeTokenHandler = (stageId: string, operation: string) => {
      if (!streamTokens && !onStreamEvent) return undefined;
      return (delta: string, meta: { provider: ProviderId; model: string }) => {
        emitEvent('token_delta', {
          stageId,
          operation,
          delta,
          provider: meta.provider,
          model: meta.model,
        });
      };
    };

    const sourceLanguage: SupportedLanguageCode = isSupportedLanguageCode(document.primaryLanguage)
      ? document.primaryLanguage
      : 'en';
    const requestedOutputLanguage: 'auto' | SupportedLanguageCode =
      rawOutputLang && rawOutputLang !== 'auto' && isSupportedLanguageCode(rawOutputLang)
        ? rawOutputLang
        : rawOutputLang === 'auto'
          ? 'auto'
          : user.contractAnalysisLanguage && user.contractAnalysisLanguage !== 'auto' && isSupportedLanguageCode(user.contractAnalysisLanguage)
            ? user.contractAnalysisLanguage
            : 'auto';
    const resolvedOutputLanguage: SupportedLanguageCode =
      requestedOutputLanguage !== 'auto' ? requestedOutputLanguage : sourceLanguage;
    const languageCapabilitiesNote =
      getLanguageDefinition(sourceLanguage).capabilities.limitationNote || null;

    const ctx: OrchestrationContext = {
      user,
      document,
      analysisId,
      workflowId,
      routingPolicy,
      selectionMode,
      models: [],
      primaryProvider: null,
      primaryModel: null,
      verifierProvider: null,
      verifierModel: null,
      adjudicatorProvider: null,
      adjudicatorModel: null,
      budgetAuthorized,
      skipClarification,
      clarificationAnswers,
      sourceLanguage,
      analysisOutputLanguage: requestedOutputLanguage,
      resolvedOutputLanguage,
      ipAddress,
      idempotencyKey,
      signal,
      onStreamEvent,
      emitEvent,
      metadata: null,
      clauses: [],
      findings: [],
      obligations: [],
      missingClauses: [],
      deepReviewNotes: [],
      completedChunks: 0,
      failedChunks: 0,
      chunkErrors: [],
      totalRepairRetries: 0,
      totalTokensUsed: 0,
      estimatedCostUsd: 0,
      conditionalTraces: [],
      clarificationRequest: clarificationRequest ?? null,
      nodes,
      pages: document.pages,
      chunks: document.chunks,
      providerFailures: [],
      fallbackUsed: false,
    };

    let routing: RoutingSelection | null = null;
    let routingDecisionId: string | null = null;
    let preRoutingSummary: ContractAnalysisRecord['preRoutingSummary'] = null;
    const autoDetectedType = detectDocumentCategory(document.extractedText, document.originalName);
    const effectiveCategory =
      document.category && document.category !== 'Other'
        ? document.category
        : autoDetectedType.detectedCategory;
    const documentTypeDetected: NonNullable<ContractAnalysisRecord['documentTypeDetected']> = {
      ...autoDetectedType,
      detectedCategory: effectiveCategory,
      wasAutoDetected: document.category === 'Other',
    };
    let completenessReport: ContractAnalysisRecord['completenessReport'] = null;
    let overviewSummary: string | null = null;
    let crossClauseConflicts: NonNullable<ContractAnalysisRecord['crossClauseConflicts']> = [];
    let ambiguousProvisions: NonNullable<ContractAnalysisRecord['ambiguousProvisions']> = [];
    let domainAnalyses: ContractAnalysisRecord['domainAnalyses'] = null;
    let recommendedAmendments: NonNullable<ContractAnalysisRecord['recommendedAmendments']> = [];
    let fallbackUsed = false;
    let fallbackDetails: ContractAnalysisRecord['fallbackDetails'] = null;
    let effectiveFallbackEnabled =
      allowFallback !== undefined ? allowFallback : Boolean(db.getSystemConfig().fallbackEnabled);
    let actualAnalysisProvider: ProviderId | null = null;
    let actualAnalysisModel: string | null = null;
    let primaryExecutionStatus: 'NOT_STARTED' | 'SUCCESS' | 'FAILED' = 'NOT_STARTED';
    let primaryFailureReason: string | null = null;
    let fallbackAttempted = false;
    let fallbackExecutionStatus: 'NOT_NEEDED' | 'SUCCESS' | 'FAILED' = 'NOT_NEEDED';
    let fallbackFailureReason: string | null = null;
    let failureErrorCode: string | null = null;
    let verificationTriggered = false;
    let verificationTriggerReasons: string[] = [];
    let verificationRecord: Awaited<ReturnType<typeof VerificationEngine.verifyFindings>>['verificationRecord'] | null =
      null;
    let reviewEval: Awaited<ReturnType<typeof HumanReviewManager.evaluateAndAssign>> | null = null;
    let riskScoring = createUnavailableRiskScore('NOT_EVALUATED');

    emitEvent('workflow_started', {
      totalChunks: document.chunks.length,
    });

    const onNodeUpdate = (node: OrchestrationNodeRecord) => {
      emitEvent('node_update', {
        stageId: node.stageId,
        node: { ...node },
        provider: node.selectedProvider ?? null,
        model: node.selectedModel ?? null,
      });
      // Non-blocking queued persistence prevents concurrent branches from delaying or clobbering each other
      void WorkflowManager.syncNodes(workflowId, ctx, workflowStartMs, ctx.conditionalTraces);
    };

    const updateClassicStages = async (
      updates: Array<{ stageName: WorkflowStageName; patch: Partial<WorkflowStageRecord> }>,
      currentStage?: WorkflowStageName,
      extraPatch?: Partial<AIWorkflowRecord>
    ) => {
      await WorkflowManager.updateClassicStagesBatch(
        workflowId,
        stages,
        updates,
        currentStage,
        extraPatch
      );
      const last = updates[updates.length - 1];
      if (last) {
        emitEvent('stage_update', {
          stage: currentStage || last.stageName,
          provider: last.patch.provider ?? null,
          model: last.patch.model ?? null,
        });
      }
    };

    // Determine remaining tasks if resuming after clarification
    const activeTasks = resumedFromClarification
      ? planTasks.filter(
          (t) => !['intake_preprocessing', 'completeness_screening', 'clarification_gate'].includes(t.stageId)
        )
      : planTasks;

    // Pre-populate models & routing using PreRoutingEngine and Two-Primary-Model + OpenRouter-Verifier Routing
    const resolveRoutingAndModels = async () => {
      const configuredMap = aiGateway.getConfiguredMap();
      const [routingHealth, modelOverrides, preRouting] = await Promise.all([
        aiGateway.getRoutingHealthMap({
          skipOllamaProbe: routingPolicy !== 'privacy_optimized',
        }),
        aiGateway.getResolvedDefaultModels(),
        PreRoutingEngine.analyzeContract(document.extractedText, document.category),
      ]);
      const models = await ModelRegistry.listModels(configuredMap, routingHealth, modelOverrides);
      effectiveFallbackEnabled =
        allowFallback !== undefined ? allowFallback : Boolean(db.getSystemConfig().fallbackEnabled);
      const sel = ModelRouter.selectModelsForLevel({
        models,
        routingLevel: preRouting.routingLevel,
        complexityScore: preRouting.complexityBreakdown.complexityScore,
        selectionExplanation: preRouting.selectionExplanation,
        estimatedInputTokens: preRouting.tokens.estimatedInputTokens,
        expectedOutputTokens: preRouting.tokens.expectedOutputTokens,
        totalRequiredTokens: preRouting.tokens.totalRequiredTokens,
        mode: selectionMode,
        fallbackEnabled: effectiveFallbackEnabled,
        manualPrimary,
        manualVerifier,
      });

      preRoutingSummary = preRouting;
      crossClauseConflicts = [...preRouting.crossClauseConflicts];
      completenessReport = detectPlaceholdersAndCompleteness(
        document.extractedText,
        effectiveCategory,
        crossClauseConflicts.length
      );

      if (sel.preExecutionFallbackApplied && sel.primary) {
        fallbackUsed = true;
        ctx.fallbackUsed = true;
        fallbackAttempted = true;
        primaryExecutionStatus = 'FAILED';
        primaryFailureReason =
          sel.preExecutionFallbackReason || 'Selected primary provider unavailable before execution';
        fallbackDetails = {
          fallbackUsed: true,
          fallbackFromProvider: sel.selectedPrimaryProvider || sel.recommendedProvider,
          fallbackFromModel: sel.selectedPrimaryModel || sel.recommendedModel,
          fallbackToProvider: sel.primary.provider,
          fallbackToModel: sel.primary.modelId,
          fallbackReason: primaryFailureReason,
          occurredAt: new Date().toISOString(),
        };
      }

      if (!sel.primary && sel.errorCode) {
        failureErrorCode = sel.errorCode;
      }

      const decisionId = db.newId();
      routingDecisionId = decisionId;
      const decisionStatus = sel.primary ? 'RUNNING' : 'FAILED';
      await db.insert('routingDecisions', {
        id: decisionId,
        contractId: document.id,
        analysisId,
        userId: user.id,
        inputType: document.inputType || 'upload',
        contractType: document.category,
        inputTokens: preRouting.tokens.estimatedInputTokens,
        totalRequiredTokens: preRouting.tokens.totalRequiredTokens,
        clauseCount: preRouting.clauseCount,
        riskCount: preRouting.riskCount,
        criticalRiskCount: preRouting.criticalRiskCount,
        clauseComplexity: preRouting.clauseComplexity,
        tokenScore: preRouting.complexityBreakdown.tokenScore,
        clauseScore: preRouting.complexityBreakdown.clauseScore,
        riskScore: preRouting.complexityBreakdown.riskScore,
        dependencyScore: preRouting.dependencyScore,
        complexityScore: preRouting.complexityBreakdown.complexityScore,
        routingLevel: sel.routingLevel,
        routingMode: sel.routingMode,
        recommendedProvider: sel.recommendedProvider,
        recommendedModel: sel.recommendedModel,
        selectedProvider: sel.primary?.provider ?? null,
        selectedModel: sel.primary?.modelId ?? null,
        selectedPrimaryProvider: sel.selectedPrimaryProvider,
        selectedPrimaryModel: sel.selectedPrimaryModel,
        userSelectedProvider: sel.userSelectedProvider,
        userSelectedModel: sel.userSelectedModel,
        fallbackProvider: sel.fallbackProvider,
        fallbackModel: sel.fallbackModel,
        actualAnalysisProvider: sel.primary?.provider ?? null,
        actualAnalysisModel: sel.primary?.modelId ?? null,
        primaryExecutionStatus,
        primaryFailureReason,
        fallbackAttempted,
        fallbackExecutionStatus,
        fallbackFailureReason,
        manualOverrideWarning: sel.manualOverrideWarning,
        routingTimestamp: sel.routingTimestamp,
        selectionExplanation: sel.configurationError || sel.selectionReason,
        routingPolicyVersion: sel.routingPolicyVersion,
        escalationTriggered: preRouting.complexityBreakdown.escalationTriggered,
        escalationReasons: preRouting.complexityBreakdown.escalationReasons,
        executionDurationMs: 0,
        status: decisionStatus,
        fallbackUsed,
        fallbackDetails,
        requiresChunking: preRouting.requiresChunking,
        plannedChunks: preRouting.plannedChunks,
      });

      await db.updateById('analyses', analysisId, {
        routingLevel: sel.routingLevel,
        complexityLevel: sel.complexityLevel,
        complexityScore: sel.complexityScore,
        routingMode: sel.routingMode,
        recommendedProvider: sel.recommendedProvider,
        recommendedModel: sel.recommendedModel,
        selectedPrimaryProvider: sel.selectedPrimaryProvider,
        selectedPrimaryModel: sel.selectedPrimaryModel,
        userSelectedProvider: sel.userSelectedProvider,
        userSelectedModel: sel.userSelectedModel,
        fallbackProvider: sel.fallbackProvider,
        fallbackModel: sel.fallbackModel,
        actualAnalysisProvider: sel.primary?.provider ?? null,
        actualAnalysisModel: sel.primary?.modelId ?? null,
        primaryExecutionStatus,
        primaryFailureReason,
        fallbackAttempted,
        fallbackExecutionStatus,
        fallbackFailureReason,
        routingReason: sel.selectionReason,
        routingTimestamp: sel.routingTimestamp,
        manualOverrideWarning: sel.manualOverrideWarning,
        routingDecisionId: decisionId,
        preRoutingSummary: preRouting,
        primaryProvider: sel.primary?.provider ?? null,
        primaryModel: sel.primary?.modelId ?? null,
        verifierProvider: sel.verifier?.provider || null,
        verifierModel: sel.verifier?.modelId || null,
        adjudicatorProvider: sel.adjudicator?.provider || null,
        adjudicatorModel: sel.adjudicator?.modelId || null,
        crossClauseConflicts,
        documentTypeDetected,
        completenessReport,
        fallbackUsed,
        fallbackDetails,
      });

      ctx.models = models;
      ctx.primaryProvider = sel.primary?.provider ?? null;
      ctx.primaryModel = sel.primary?.modelId ?? null;
      ctx.verifierProvider = sel.verifier?.provider ?? null;
      ctx.verifierModel = sel.verifier?.modelId ?? null;
      ctx.adjudicatorProvider = sel.adjudicator?.provider ?? null;
      ctx.adjudicatorModel = sel.adjudicator?.modelId ?? null;
      routing = sel;

      emitEvent('routing_decided', {
        stageId: 'completeness_screening',
        preRoutingSummary: preRouting,
        routingDecision: {
          id: decisionId,
          contractId: document.id,
          analysisId,
          userId: user.id,
          inputType: document.inputType || 'upload',
          contractType: document.category,
          inputTokens: preRouting.tokens.estimatedInputTokens,
          totalRequiredTokens: preRouting.tokens.totalRequiredTokens,
          clauseCount: preRouting.clauseCount,
          riskCount: preRouting.riskCount,
          criticalRiskCount: preRouting.criticalRiskCount,
          clauseComplexity: preRouting.clauseComplexity,
          tokenScore: preRouting.complexityBreakdown.tokenScore,
          clauseScore: preRouting.complexityBreakdown.clauseScore,
          riskScore: preRouting.complexityBreakdown.riskScore,
          dependencyScore: preRouting.dependencyScore,
          complexityScore: preRouting.complexityBreakdown.complexityScore,
          routingLevel: sel.routingLevel,
          routingMode: sel.routingMode,
          recommendedProvider: sel.recommendedProvider,
          recommendedModel: sel.recommendedModel,
          selectedProvider: sel.primary?.provider ?? null,
          selectedModel: sel.primary?.modelId ?? null,
          selectedPrimaryProvider: sel.selectedPrimaryProvider,
          selectedPrimaryModel: sel.selectedPrimaryModel,
          userSelectedProvider: sel.userSelectedProvider,
          userSelectedModel: sel.userSelectedModel,
          fallbackProvider: sel.fallbackProvider,
          fallbackModel: sel.fallbackModel,
          manualOverrideWarning: sel.manualOverrideWarning,
          routingTimestamp: sel.routingTimestamp,
          selectionExplanation: sel.configurationError || sel.selectionReason,
          routingPolicyVersion: sel.routingPolicyVersion,
          escalationTriggered: preRouting.complexityBreakdown.escalationTriggered,
          escalationReasons: preRouting.complexityBreakdown.escalationReasons,
          executionDurationMs: 0,
          status: decisionStatus,
          fallbackUsed,
          fallbackDetails,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        provider: sel.primary?.provider ?? sel.selectedPrimaryProvider ?? preRouting.selectedProvider,
        model: sel.primary?.modelId ?? sel.selectedPrimaryModel ?? preRouting.selectedModel,
      });

      return { models, sel, preRouting };
    };

    if (resumedFromClarification) {
      await resolveRoutingAndModels();
    }

    const runners: Record<string, StageRunnerFn> = {
      intake_preprocessing: async (task) => {
        const s1Start = Date.now();
        const nowIso = new Date().toISOString();
        await updateClassicStages(
          [
            {
              stageName: 'USER_INPUT',
              patch: {
                status: 'COMPLETED',
                startTime: new Date(s1Start).toISOString(),
                endTime: nowIso,
                durationMs: Date.now() - s1Start,
                validationStatus: 'VALID',
                details: `Validated request for ${document.originalName} (${document.category}) under ${routingPolicy} policy.`,
              },
            },
            {
              stageName: 'PREPROCESSING',
              patch: {
                status: 'COMPLETED',
                startTime: nowIso,
                endTime: nowIso,
                durationMs: 1,
                validationStatus: 'VALID',
                details: `Extracted ${document.wordCount} words across ${document.pageCount} page(s) and ${document.chunks.length} chunk(s). SHA-256: ${document.sha256.slice(0, 16)}...`,
              },
            },
          ],
          'PREPROCESSING'
        );

        return {
          stageId: task.stageId,
          status: 'COMPLETED',
          model: 'document-processor',
          retryCount: 0,
          durationMs: Date.now() - s1Start,
          validationStatus: 'VALID',
          inputSummary: `${document.originalName} (${document.extension.toUpperCase()})`,
          outputSummary: `${document.wordCount} words, ${document.pageCount} page(s), ${document.chunks.length} chunk(s)`,
        };
      },

      completeness_screening: async (task) => {
        const s3Start = Date.now();
        // Run model discovery/routing concurrently with PromptRegistry sync
        const [{ sel }] = await Promise.all([
          resolveRoutingAndModels(),
          PromptRegistry.syncToDatabase(),
        ]);

        const routingDecision = sel.primary
          ? {
              selectedProvider: sel.primary.provider,
              selectedModel: sel.primary.modelId,
              selectionReason: sel.selectionReason,
              rejectedAlternatives: sel.rejectedAlternatives,
              estimatedTokens: sel.estimatedTokens,
              estimatedCostUsd: sel.estimatedCostUsd,
              routingPolicyVersion: sel.routingPolicyVersion,
            }
          : undefined;

        if (!sel.primary) {
          const errMsg =
            sel.configurationError || AI_ANALYSIS_UNAVAILABLE_MESSAGE;
          failureErrorCode = sel.errorCode || 'AI_ANALYSIS_UNAVAILABLE';
          primaryExecutionStatus = 'FAILED';
          primaryFailureReason = errMsg;
          if (failureErrorCode === 'AI_ANALYSIS_UNAVAILABLE') {
            fallbackAttempted = true;
            fallbackExecutionStatus = 'FAILED';
            fallbackFailureReason = errMsg;
          }
          await Promise.all([
            updateClassicStages(
              [
                {
                  stageName: 'MODEL_SELECTION',
                  patch: {
                    status: 'FAILED',
                    startTime: new Date(s3Start).toISOString(),
                    endTime: new Date().toISOString(),
                    durationMs: Date.now() - s3Start,
                    validationStatus: 'FAILED',
                    errorDetails: errMsg,
                  },
                },
              ],
              'MODEL_SELECTION'
            ),
            recordAuditLog({
              actor: user,
              action: 'ANALYSIS_FAILED_NO_PROVIDER',
              resourceType: 'ContractAnalysis',
              resourceId: analysisId,
              status: 'FAILED',
              details: errMsg,
              ipAddress,
            }),
          ]);
          return {
            stageId: task.stageId,
            status: 'FAILED',
            retryCount: 0,
            durationMs: Date.now() - s3Start,
            validationStatus: 'FAILED',
            errorDetails: errMsg,
          };
        }

        const budgetCheck = await BusinessRuleEngine.checkMonthlyBudget({
          user,
          estimatedCostUsd: sel.estimatedCostUsd ?? 0,
          budgetAuthorized,
        });

        if (!budgetCheck.allowed) {
          await Promise.all([
            updateClassicStages(
              [
                {
                  stageName: 'MODEL_SELECTION',
                  patch: {
                    status: 'AWAITING_AUTH',
                    startTime: new Date(s3Start).toISOString(),
                    endTime: new Date().toISOString(),
                    durationMs: Date.now() - s3Start,
                    provider: sel.primary.provider,
                    model: sel.primary.modelId,
                    validationStatus: 'PENDING',
                    errorDetails: budgetCheck.reason,
                  },
                },
              ],
              'MODEL_SELECTION',
              {
                overallStatus: 'AWAITING_AUTHORIZATION',
                ...(routingDecision ? { routingDecision } : {}),
              }
            ),
            db.updateById('analyses', analysisId, {
              status: 'AWAITING_BUDGET_AUTHORIZATION',
              primaryProvider: sel.primary.provider,
              primaryModel: sel.primary.modelId,
              errorMessage: budgetCheck.reason,
              budgetCheck: {
                estimatedCostUsd: sel.estimatedCostUsd ?? 0,
                remainingMonthlyBudgetUsd: budgetCheck.remainingUsd,
                requiresAuthorization: true,
              },
            }),
          ]);
          return {
            stageId: task.stageId,
            status: 'AWAITING_AUTH',
            provider: sel.primary.provider,
            model: sel.primary.modelId,
            retryCount: 0,
            durationMs: Date.now() - s3Start,
            validationStatus: 'PENDING',
            errorDetails: budgetCheck.reason,
          };
        }

        const promptDef = PromptRegistry.getPrompt('risk_analysis');
        const nowIso = new Date().toISOString();
        await updateClassicStages(
          [
            {
              stageName: 'MODEL_SELECTION',
              patch: {
                status: 'COMPLETED',
                startTime: new Date(s3Start).toISOString(),
                endTime: nowIso,
                durationMs: Date.now() - s3Start,
                provider: sel.primary.provider,
                model: sel.primary.modelId,
                validationStatus: 'VALID',
                details: sel.selectionReason,
              },
            },
            {
              stageName: 'PROMPT_ENGINEERING',
              patch: {
                status: 'COMPLETED',
                startTime: nowIso,
                endTime: nowIso,
                durationMs: 1,
                provider: sel.primary.provider,
                model: sel.primary.modelId,
                validationStatus: 'VALID',
                details: `Prompt ${promptDef.key}@${promptDef.version} (${promptDef.sha256.slice(0, 12)}) with <UNTRUSTED_CONTRACT_DATA> boundary`,
              },
            },
          ],
          'PROMPT_ENGINEERING',
          routingDecision ? { routingDecision } : undefined
        );

        return {
          stageId: task.stageId,
          status: 'COMPLETED',
          provider: sel.primary.provider,
          model: sel.primary.modelId,
          retryCount: 0,
          durationMs: Date.now() - s3Start,
          validationStatus: 'VALID',
          outputSummary: sel.selectionReason,
        };
      },

      clarification_gate: async (task) => {
        const start = Date.now();
        const clarity = ClarificationManager.evaluateDocument({
          document,
          analysisId,
          workflowId,
          skipClarification,
        });
        ConditionalExecutor.evaluateConditions(ctx);

        if (clarity.needsClarification && clarity.clarificationRequest) {
          ctx.clarificationRequest = clarity.clarificationRequest;
          return {
            stageId: task.stageId,
            status: 'AWAITING_CLARIFICATION',
            retryCount: 0,
            durationMs: Date.now() - start,
            validationStatus: 'PENDING',
            outputSummary: clarity.clarificationRequest.reason,
            data: clarity.clarificationRequest,
          };
        }

        return {
          stageId: task.stageId,
          status: 'COMPLETED',
          model: 'clarification-gate',
          retryCount: 0,
          durationMs: Date.now() - start,
          validationStatus: 'VALID',
          outputSummary: 'Completeness threshold satisfied; proceeding to extraction fan-out.',
        };
      },

      contract_classification: async (task) => {
        const start = Date.now();
        if (!routing || !routing.primary) {
          return {
            stageId: task.stageId,
            status: 'FAILED',
            retryCount: 0,
            durationMs: 0,
            validationStatus: 'FAILED',
            errorDetails: 'No model selected',
          };
        }

        const modelChoice = WorkflowPlanner.selectModelForTask({
          task,
          routing,
          models: ctx.models,
          routingPolicy,
          selectionMode,
        });
        const prov = modelChoice.provider || routing.primary.provider;
        const mod = modelChoice.model || routing.primary.modelId;

        const scoped = ContextManager.buildStageContext({
          stageId: task.stageId,
          ctx,
          maxChars: 3500,
        });
        const promptDef = PromptRegistry.getPrompt('contract_classification');

        try {
          const res = await runWithSchemaRepair({
            userId: user.id,
            organizationId: document.organizationId || user.organizationId || 'org-default',
            contractId: document.id,
            contractVersionId: document.currentVersion ?? 1,
            provider: prov,
            model: mod,
            systemInstruction: promptDef.systemTemplate,
            userContent: `${scoped.scopedText}\n\nReturn strict JSON matching { "metadata": { contractTitle, contractType, parties, effectiveDate, expirationDate, contractDuration, financialTerms, paymentTerms, paymentFrequency, paymentTiming, latePaymentInterest, renewalTerms, slaSummary, dataProtectionSummary, jurisdiction, terminationConditions, confidentialitySummary, indemnificationSummary, limitationOfLiabilitySummary, intellectualPropertySummary, disputeResolutionSummary }, "documentCompleteness": "COMPLETE|PARTIAL_DRAFT|AMBIGUOUS", "missingEssentialTerms": [] }.`,
            schema: ClassificationStageOutputSchema,
            operation: 'contract_classification',
            role: 'PRIMARY',
            workflowId,
            analysisId,
            allowFallback,
            signal: ctx.signal,
            onToken: makeTokenHandler(task.stageId, 'contract_classification'),
          });
          ctx.totalRepairRetries += res.retryCount;
          if (res.fallbackUsed) {
            fallbackUsed = true;
            ctx.fallbackUsed = true;
            fallbackAttempted = true;
            primaryExecutionStatus = 'FAILED';
            fallbackExecutionStatus = 'SUCCESS';
            primaryFailureReason =
              primaryFailureReason ||
              res.fallbackDetails?.fallbackReason ||
              'Primary provider execution failed during classification';
            fallbackDetails = res.fallbackDetails ?? {
              fallbackUsed: true,
              fallbackFromProvider: prov,
              fallbackFromModel: mod,
              fallbackToProvider: res.servedProvider,
              fallbackToModel: res.servedModel,
              fallbackReason: 'Primary provider fallback triggered via gateway configuration',
              occurredAt: new Date().toISOString(),
            };
          }
          if (!ctx.metadata) {
            ctx.metadata = res.data.metadata;
          }
          return {
            stageId: task.stageId,
            status: 'COMPLETED',
            provider: res.servedProvider,
            model: res.servedModel,
            retryCount: res.retryCount,
            durationMs: Date.now() - start,
            validationStatus: res.repaired ? 'REPAIRED' : 'VALID',
            inputSummary: scoped.summaryHeader,
            outputSummary: `Classified as ${res.data.metadata.contractType} (${res.data.documentCompleteness}).`,
          };
        } catch (err) {
          ctx.providerFailures.push({
            provider: prov,
            stageId: task.stageId,
            reason: err instanceof Error ? err.message : 'Classification failed',
          });
          // Non-fatal branch: clause_extraction also extracts metadata so sibling failure preserves resilience
          return {
            stageId: task.stageId,
            status: 'FAILED',
            provider: prov,
            model: mod,
            retryCount: 0,
            durationMs: Date.now() - start,
            validationStatus: 'FAILED',
            errorDetails: err instanceof Error ? err.message : 'Classification branch failed',
          };
        }
      },

      clause_extraction: async (task) => {
        const s5Start = Date.now();
        if (!routing || !routing.primary) {
          return {
            stageId: task.stageId,
            status: 'FAILED',
            retryCount: 0,
            durationMs: 0,
            validationStatus: 'FAILED',
            errorDetails: 'No primary model available',
          };
        }

        await updateClassicStages(
          [
            {
              stageName: 'LLM_PROCESSING',
              patch: {
                status: 'RUNNING',
                startTime: new Date(s5Start).toISOString(),
                provider: routing.primary.provider,
                model: routing.primary.modelId,
              },
            },
          ],
          'LLM_PROCESSING'
        );

        const promptDef = PromptRegistry.getPrompt('risk_analysis');
        let actualPrimaryProvider: ProviderId = routing.primary.provider;
        let actualPrimaryModel: string = routing.primary.modelId;

        interface ChunkOutcome {
          overviewSummary?: string;
          clauses: ExtractedClause[];
          findings: RiskFinding[];
          obligations: ContractObligation[];
          missingClauses: MissingClauseItem[];
          crossClauseConflicts?: NonNullable<ContractAnalysisRecord['crossClauseConflicts']>;
          ambiguousProvisions?: NonNullable<ContractAnalysisRecord['ambiguousProvisions']>;
          domainAnalyses?: ContractAnalysisRecord['domainAnalyses'];
          recommendedAmendments?: NonNullable<ContractAnalysisRecord['recommendedAmendments']>;
          metadata?: ContractAnalysisRecord['extractedMetadata'];
        }
        const chunkOutcomes: Array<ChunkOutcome | undefined> = new Array(ctx.chunks.length);
        let partialClauses = 0;
        let partialFindings = 0;
        let partialObligations = 0;
        const seenMissingNames = new Set<string>();

        // Concurrent bounded chunk worker pool (up to MAX_LLM_CONCURRENCY)
        let cursor = 0;
        let systemicProviderError = false;
        const processChunk = async () => {
          while (cursor < ctx.chunks.length) {
            if (ctx.signal?.aborted || systemicProviderError) break;
            const idx = cursor;
            cursor += 1;
            const chunk = ctx.chunks[idx];
            const scoped = ContextManager.buildStageContext({
              stageId: task.stageId,
              ctx,
              chunk,
              maxChars: 14000,
            });
            const userContent = `${scoped.scopedText}\n\nReturn JSON with fields: { "overviewSummary": string, "metadata": { contractTitle, contractType, parties, effectiveDate, expirationDate, contractDuration, financialTerms, paymentTerms, paymentFrequency, paymentTiming, latePaymentInterest, renewalTerms, slaSummary, dataProtectionSummary, jurisdiction, terminationConditions, confidentialitySummary, indemnificationSummary, limitationOfLiabilitySummary, intellectualPropertySummary, disputeResolutionSummary }, "clauses": [{ clauseId, title, clauseType, sectionRef, pageNumber, summary, sourceQuote }], "findings": [{ findingId, category, severity, title, explanation, sourceQuote, pageNumber, clauseReference, confidence, recommendation }], "obligations": [{ obligationId, party, description, dueDateOrCadence, clauseReference, sourceQuote, priority }], "missingClauses": [{ clauseName, importance, rationale, suggestedLanguage }], "crossClauseConflicts": [{ conflictId, clauseIds, clauseTitles, severity, description, impact, recommendation }], "ambiguousProvisions": [{ provisionId, title, clauseReference, sourceQuote, ambiguityReason, clarificationQuestion }], "domainAnalyses": { financialExposure, liabilityAnalysis, terminationAnalysis, confidentialityAnalysis, dataProtectionAnalysis, intellectualPropertyAnalysis }, "recommendedAmendments": [{ title, clauseReference, priority, rationale, suggestedLanguage }] }.`;

            try {
              const operation = `contract_chunk_${chunk.chunkIndex + 1}`;
              const validatedChunk = await runWithSchemaRepair({
                userId: user.id,
                organizationId: document.organizationId || user.organizationId || 'org-default',
                contractId: document.id,
                contractVersionId: document.currentVersion ?? 1,
                provider: routing!.primary!.provider,
                model: routing!.primary!.modelId,
                systemInstruction: promptDef.systemTemplate,
                userContent,
                schema: ChunkAnalysisOutputSchema,
                operation,
                role: 'PRIMARY',
                workflowId,
                analysisId,
                allowFallback,
                signal: ctx.signal,
                onToken: makeTokenHandler(task.stageId, operation),
              });

              ctx.completedChunks += 1;
              ctx.totalRepairRetries += validatedChunk.retryCount;
              actualPrimaryProvider = validatedChunk.servedProvider;
              actualPrimaryModel = validatedChunk.servedModel;
              actualAnalysisProvider = validatedChunk.servedProvider;
              actualAnalysisModel = validatedChunk.servedModel;
              ctx.primaryProvider = actualPrimaryProvider;
              ctx.primaryModel = actualPrimaryModel;

              if (
                routing?.preExecutionFallbackApplied ||
                validatedChunk.fallbackUsed ||
                (routing?.selectedPrimaryProvider &&
                  validatedChunk.servedProvider !== routing.selectedPrimaryProvider) ||
                validatedChunk.servedProvider !== routing!.primary!.provider ||
                validatedChunk.servedModel !== routing!.primary!.modelId
              ) {
                fallbackUsed = true;
                ctx.fallbackUsed = true;
                fallbackAttempted = true;
                primaryExecutionStatus = 'FAILED';
                primaryFailureReason =
                  primaryFailureReason ||
                  validatedChunk.fallbackDetails?.fallbackReason ||
                  routing?.preExecutionFallbackReason ||
                  'Primary provider execution failed; automatic mutual failover activated';
                fallbackExecutionStatus = 'SUCCESS';
                fallbackDetails = validatedChunk.fallbackDetails ?? fallbackDetails ?? {
                  fallbackUsed: true,
                  fallbackFromProvider: routing!.selectedPrimaryProvider || routing!.primary!.provider,
                  fallbackFromModel: routing!.selectedPrimaryModel || routing!.primary!.modelId,
                  fallbackToProvider: validatedChunk.servedProvider,
                  fallbackToModel: validatedChunk.servedModel,
                  fallbackReason: primaryFailureReason,
                  occurredAt: new Date().toISOString(),
                };
              } else {
                primaryExecutionStatus = 'SUCCESS';
              }

              const chunkClauses: ExtractedClause[] = validatedChunk.data.clauses.map((c) => {
                const ev = verifyQuoteAgainstDocument(c.sourceQuote, document.extractedText, document.pages);
                return {
                  ...c,
                  clauseId: `C-${chunk.chunkIndex + 1}-${c.clauseId}`,
                  pageNumber: c.pageNumber ?? ev.matchedPage,
                  evidenceVerified: ev.verified,
                };
              });

              const chunkFindings: RiskFinding[] = validatedChunk.data.findings.map((f) => ({
                ...f,
                findingId: `F-${chunk.chunkIndex + 1}-${f.findingId}-${crypto.randomUUID().slice(0, 4)}`,
                primaryModel: validatedChunk.servedModel,
                primaryProvider: validatedChunk.servedProvider,
                evidenceVerified: false,
                verificationStatus: 'PRIMARY_ONLY',
                reviewStatus: 'NONE',
                includedInVerifiedScore: true,
              }));

              const chunkObligations: ContractObligation[] = verifyObligationsAgainstDocument(
                validatedChunk.data.obligations.map((o) => ({
                  ...o,
                  obligationId: `O-${chunk.chunkIndex + 1}-${o.obligationId}`,
                  evidenceVerified: false,
                })),
                document.extractedText,
                document.pages
              );

              chunkOutcomes[idx] = {
                overviewSummary: validatedChunk.data.overviewSummary,
                clauses: chunkClauses,
                findings: chunkFindings,
                obligations: chunkObligations,
                missingClauses: validatedChunk.data.missingClauses,
                crossClauseConflicts: validatedChunk.data.crossClauseConflicts ?? [],
                ambiguousProvisions: validatedChunk.data.ambiguousProvisions ?? [],
                domainAnalyses: validatedChunk.data.domainAnalyses ?? null,
                recommendedAmendments: validatedChunk.data.recommendedAmendments ?? [],
                metadata: validatedChunk.data.metadata ?? null,
              };

              partialClauses += chunkClauses.length;
              partialFindings += chunkFindings.length;
              partialObligations += chunkObligations.length;
              for (const m of validatedChunk.data.missingClauses) {
                seenMissingNames.add(m.clauseName.toLowerCase());
              }

              const progress: ChunkProgress = {
                totalChunks: ctx.chunks.length,
                completedChunks: ctx.completedChunks,
                failedChunks: ctx.failedChunks,
                remainingChunks: Math.max(0, ctx.chunks.length - ctx.completedChunks - ctx.failedChunks),
                partialStatus: ctx.failedChunks > 0 ? 'PARTIAL' : 'COMPLETE',
              };

              emitEvent('chunk_progress', {
                stageId: task.stageId,
                chunkIndex: chunk.chunkIndex,
                totalChunks: ctx.chunks.length,
                chunkProgress: progress,
                provider: validatedChunk.servedProvider,
                model: validatedChunk.servedModel,
              });
              emitEvent('partial_findings', {
                stageId: task.stageId,
                chunkIndex: chunk.chunkIndex,
                totalChunks: ctx.chunks.length,
                partialCounts: {
                  clauses: partialClauses,
                  findings: partialFindings,
                  obligations: partialObligations,
                  missingClauses: seenMissingNames.size,
                },
                provider: validatedChunk.servedProvider,
                model: validatedChunk.servedModel,
              });
            } catch (err) {
              ctx.failedChunks += 1;
              if (
                err instanceof AIProviderError &&
                (err.errorType === 'QUOTA_EXCEEDED' ||
                  err.errorType === 'AUTH_ERROR' ||
                  err.errorType === 'NOT_CONFIGURED')
              ) {
                systemicProviderError = true;
              }
              const msg = err instanceof Error ? err.message : 'Chunk processing failed';
              ctx.chunkErrors.push(`Chunk ${chunk.chunkIndex + 1}: ${msg}`);
              ctx.providerFailures.push({
                provider: routing!.primary!.provider,
                stageId: task.stageId,
                reason: msg,
              });
              emitEvent('chunk_progress', {
                stageId: task.stageId,
                chunkIndex: chunk.chunkIndex,
                totalChunks: ctx.chunks.length,
                chunkProgress: {
                  totalChunks: ctx.chunks.length,
                  completedChunks: ctx.completedChunks,
                  failedChunks: ctx.failedChunks,
                  remainingChunks: Math.max(0, ctx.chunks.length - ctx.completedChunks - ctx.failedChunks),
                  partialStatus: ctx.completedChunks > 0 ? 'PARTIAL' : 'FAILED',
                },
                error: msg,
              });
            }
          }
        };

        const workers = Math.max(1, Math.min(env.MAX_LLM_CONCURRENCY, ctx.chunks.length));
        await Promise.all(Array.from({ length: workers }, () => processChunk()));

        // Merge chunk outcomes deterministically in chunk index order
        for (const outcome of chunkOutcomes) {
          if (!outcome) continue;
          if (outcome.overviewSummary && !overviewSummary) {
            overviewSummary = outcome.overviewSummary;
          }
          if (outcome.metadata && !ctx.metadata) {
            ctx.metadata = outcome.metadata;
          }
          if (outcome.domainAnalyses && !domainAnalyses) {
            domainAnalyses = outcome.domainAnalyses;
          }
          ctx.clauses.push(...outcome.clauses);
          ctx.findings.push(...outcome.findings);
          ctx.obligations.push(...outcome.obligations);
          for (const m of outcome.missingClauses) {
            if (
              !ctx.missingClauses.some(
                (existing) => existing.clauseName.toLowerCase() === m.clauseName.toLowerCase()
              )
            ) {
              ctx.missingClauses.push(m);
            }
          }
          for (const c of outcome.crossClauseConflicts || []) {
            if (
              !crossClauseConflicts.some(
                (existing) => existing.description.toLowerCase() === c.description.toLowerCase()
              )
            ) {
              crossClauseConflicts.push(c);
            }
          }
          for (const amb of outcome.ambiguousProvisions || []) {
            if (
              !ambiguousProvisions.some(
                (existing) => existing.title.toLowerCase() === amb.title.toLowerCase()
              )
            ) {
              ambiguousProvisions.push(amb);
            }
          }
          for (const am of outcome.recommendedAmendments || []) {
            if (
              !recommendedAmendments.some(
                (existing) => existing.title.toLowerCase() === am.title.toLowerCase()
              )
            ) {
              recommendedAmendments.push(am);
            }
          }
        }

        const s5End = Date.now();
        if (ctx.completedChunks === 0) {
          const failMsg = ctx.chunkErrors.join(' | ') || 'All document chunks failed LLM processing.';
          const attemptedProviders = failMsg.split(' | ');
          primaryExecutionStatus = 'FAILED';
          if (routing?.preExecutionFallbackApplied) {
            fallbackAttempted = true;
            fallbackExecutionStatus = 'FAILED';
            fallbackFailureReason = failMsg;
            failureErrorCode = 'AI_ANALYSIS_UNAVAILABLE';
          } else if (
            effectiveFallbackEnabled &&
            routing?.fallbackProvider &&
            (failMsg.includes(`${routing.fallbackProvider}:`) || attemptedProviders.length >= 2)
          ) {
            fallbackAttempted = true;
            primaryFailureReason = attemptedProviders[0] || failMsg;
            fallbackExecutionStatus = 'FAILED';
            fallbackFailureReason = attemptedProviders[1] || failMsg;
            failureErrorCode = 'AI_ANALYSIS_UNAVAILABLE';
          } else {
            primaryFailureReason = failMsg;
            fallbackAttempted = false;
            fallbackExecutionStatus = 'NOT_NEEDED';
            failureErrorCode = 'PRIMARY_PROVIDER_FAILED';
          }
          await updateClassicStages(
            [
              {
                stageName: 'LLM_PROCESSING',
                patch: {
                  status: 'FAILED',
                  endTime: new Date(s5End).toISOString(),
                  durationMs: s5End - s5Start,
                  validationStatus: 'FAILED',
                  errorDetails: failMsg,
                },
              },
            ],
            'LLM_PROCESSING'
          );
          return {
            stageId: task.stageId,
            status: 'FAILED',
            provider: actualPrimaryProvider,
            model: actualPrimaryModel,
            retryCount: ctx.totalRepairRetries,
            durationMs: s5End - s5Start,
            validationStatus: 'FAILED',
            errorDetails: failMsg,
          };
        }

        await updateClassicStages(
          [
            {
              stageName: 'LLM_PROCESSING',
              patch: {
                status: 'COMPLETED',
                endTime: new Date(s5End).toISOString(),
                durationMs: s5End - s5Start,
                provider: actualPrimaryProvider,
                model: actualPrimaryModel,
                validationStatus: 'VALID',
                details: `Processed ${ctx.completedChunks}/${document.chunks.length} chunk(s) via ${actualPrimaryProvider}:${actualPrimaryModel}.`,
              },
            },
          ],
          'LLM_PROCESSING'
        );

        return {
          stageId: task.stageId,
          status: 'COMPLETED',
          provider: actualPrimaryProvider,
          model: actualPrimaryModel,
          retryCount: ctx.totalRepairRetries,
          durationMs: s5End - s5Start,
          validationStatus: ctx.totalRepairRetries > 0 ? 'REPAIRED' : 'VALID',
          outputSummary: `Extracted ${ctx.clauses.length} clause(s) and ${ctx.findings.length} raw finding(s) across ${ctx.completedChunks} chunk(s).`,
        };
      },

      obligation_extraction: async (task) => {
        const start = Date.now();
        // ChunkAnalysisOutputSchema in clause_extraction already extracts obligations across all chunks.
        // Only invoke a standalone LLM pass if clause_extraction produced no completed chunks.
        if (ctx.completedChunks === 0 && ctx.obligations.length === 0 && ctx.chunks.length > 0 && routing?.primary) {
          const modelChoice = WorkflowPlanner.selectModelForTask({
            task,
            routing,
            models: ctx.models,
            routingPolicy,
            selectionMode,
          });
          const prov = modelChoice.provider || routing.primary.provider;
          const mod = modelChoice.model || routing.primary.modelId;
          const scoped = ContextManager.buildStageContext({ stageId: task.stageId, ctx, maxChars: 10000 });
          const promptDef = PromptRegistry.getPrompt('obligation_extraction');
          try {
            const res = await runWithSchemaRepair({
              userId: user.id,
              organizationId: document.organizationId || user.organizationId || 'org-default',
              contractId: document.id,
              contractVersionId: document.currentVersion ?? 1,
              provider: prov,
              model: mod,
              systemInstruction: promptDef.systemTemplate,
              userContent: `${scoped.scopedText}\n\nReturn JSON: { "obligations": [{ obligationId, party, description, dueDateOrCadence, clauseReference, sourceQuote, priority }] }.`,
              schema: ObligationExtractionStageOutputSchema,
              operation: 'obligation_extraction',
              role: 'PRIMARY',
              workflowId,
              analysisId,
              allowFallback,
            });
            for (const o of res.data.obligations) {
              const ev = verifyQuoteAgainstDocument(o.sourceQuote, document.extractedText, document.pages);
              ctx.obligations.push({ ...o, evidenceVerified: ev.verified });
            }
          } catch (err) {
            return {
              stageId: task.stageId,
              status: 'FAILED',
              provider: prov,
              model: mod,
              retryCount: 0,
              durationMs: Date.now() - start,
              validationStatus: 'FAILED',
              errorDetails: err instanceof Error ? err.message : 'Obligation extraction failed',
            };
          }
        }

        ctx.obligations = IntermediateResultManager.deduplicateObligations(ctx.obligations);
        return {
          stageId: task.stageId,
          status: 'COMPLETED',
          provider: ctx.primaryProvider,
          model: ctx.primaryModel,
          retryCount: 0,
          durationMs: Date.now() - start,
          validationStatus: 'VALID',
          outputSummary: `Validated and deduplicated ${ctx.obligations.length} contractual obligation(s).`,
        };
      },

      missing_clause_detection: async (task) => {
        const start = Date.now();
        // ChunkAnalysisOutputSchema in clause_extraction already extracts missingClauses across all chunks.
        // Only invoke a standalone LLM pass if clause_extraction produced no completed chunks.
        if (ctx.completedChunks === 0 && ctx.missingClauses.length === 0 && ctx.chunks.length > 0 && routing?.primary) {
          const modelChoice = WorkflowPlanner.selectModelForTask({
            task,
            routing,
            models: ctx.models,
            routingPolicy,
            selectionMode,
          });
          const prov = modelChoice.provider || routing.primary.provider;
          const mod = modelChoice.model || routing.primary.modelId;
          const scoped = ContextManager.buildStageContext({ stageId: task.stageId, ctx, maxChars: 10000 });
          const promptDef = PromptRegistry.getPrompt('missing_clause_detection');
          try {
            const res = await runWithSchemaRepair({
              userId: user.id,
              organizationId: document.organizationId || user.organizationId || 'org-default',
              contractId: document.id,
              contractVersionId: document.currentVersion ?? 1,
              provider: prov,
              model: mod,
              systemInstruction: promptDef.systemTemplate,
              userContent: `${scoped.scopedText}\n\nReturn JSON: { "missingClauses": [{ clauseName, importance, rationale, suggestedLanguage }] }.`,
              schema: MissingClauseStageOutputSchema,
              operation: 'missing_clause_detection',
              role: 'PRIMARY',
              workflowId,
              analysisId,
              allowFallback,
            });
            for (const m of res.data.missingClauses) {
              if (!ctx.missingClauses.some((ex) => ex.clauseName.toLowerCase() === m.clauseName.toLowerCase())) {
                ctx.missingClauses.push(m);
              }
            }
          } catch (err) {
            return {
              stageId: task.stageId,
              status: 'FAILED',
              provider: prov,
              model: mod,
              retryCount: 0,
              durationMs: Date.now() - start,
              validationStatus: 'FAILED',
              errorDetails: err instanceof Error ? err.message : 'Missing clause detection failed',
            };
          }
        }

        return {
          stageId: task.stageId,
          status: 'COMPLETED',
          provider: ctx.primaryProvider,
          model: ctx.primaryModel,
          retryCount: 0,
          durationMs: Date.now() - start,
          validationStatus: 'VALID',
          outputSummary: `Identified ${ctx.missingClauses.length} missing protective clause(s).`,
        };
      },

      risk_analysis: async (task) => {
        const start = Date.now();
        ctx.clauses = IntermediateResultManager.deduplicateClauses(ctx.clauses);
        ctx.findings = IntermediateResultManager.deduplicateFindings(ctx.findings);
        ctx.obligations = IntermediateResultManager.deduplicateObligations(ctx.obligations);

        const validation = WorkflowValidator.validateFindingsStage({
          findings: ctx.findings,
          clauses: ctx.clauses,
          obligations: ctx.obligations,
          fullText: document.extractedText,
          pages: document.pages,
        });

        const nowIso = new Date().toISOString();
        await updateClassicStages(
          [
            {
              stageName: 'STRUCTURED_OUTPUT',
              patch: {
                status: 'COMPLETED',
                startTime: nowIso,
                endTime: nowIso,
                durationMs: 12,
                provider: ctx.primaryProvider,
                model: ctx.primaryModel,
                validationStatus: 'VALID',
                details: `Extracted ${ctx.clauses.length} clauses, ${ctx.findings.length} risk findings, ${ctx.obligations.length} obligations.`,
              },
            },
            {
              stageName: 'SCHEMA_VALIDATION',
              patch: {
                status: 'COMPLETED',
                startTime: nowIso,
                endTime: nowIso,
                durationMs: 15,
                provider: ctx.primaryProvider,
                model: ctx.primaryModel,
                retryCount: ctx.totalRepairRetries,
                validationStatus: ctx.totalRepairRetries > 0 ? 'REPAIRED' : 'VALID',
                details: `Schema & cross-chunk deduplication complete (${ctx.totalRepairRetries} repair attempt(s), ${validation.warnings.length} warning(s)).`,
              },
            },
          ],
          'SCHEMA_VALIDATION'
        );

        return {
          stageId: task.stageId,
          status: 'COMPLETED',
          provider: ctx.primaryProvider,
          model: ctx.primaryModel,
          retryCount: ctx.totalRepairRetries,
          durationMs: Math.max(10, Date.now() - start),
          validationStatus: ctx.totalRepairRetries > 0 ? 'REPAIRED' : 'VALID',
          outputSummary: `Consolidated ${ctx.findings.length} findings and ${ctx.clauses.length} clauses.`,
        };
      },

      deep_clause_review: async (task) => {
        const traces = ConditionalExecutor.evaluateConditions(ctx);
        const condB = traces.find((t) => t.ruleCode === 'CONDITION_B');
        const shouldExecute = Boolean(condB?.triggered && ctx.findings.length > 0 && routing?.primary);

        return await ConditionalExecutor.runConditionalTask({
          task,
          shouldExecute,
          skipReason: condB?.reason || 'Standard risk profile; deep clause review not required.',
          ctx,
          onNodeUpdate,
          runner: async () => {
            const start = Date.now();
            const scoped = ContextManager.buildStageContext({ stageId: task.stageId, ctx, maxChars: 9000 });
            const promptDef = PromptRegistry.getPrompt('clause_review');
            try {
              const res = await runWithSchemaRepair({
                userId: user.id,
                organizationId: document.organizationId || user.organizationId || 'org-default',
                contractId: document.id,
                contractVersionId: document.currentVersion ?? 1,
                provider: routing!.primary!.provider,
                model: routing!.primary!.modelId,
                systemInstruction: promptDef.systemTemplate,
                userContent: `${scoped.scopedText}\n\nPerform targeted deep review on flagged high-severity or low-confidence findings. Return JSON: { "notes": ["..."], "adjustedSeverities": [{ "findingId": "...", "confidenceAdjustment": 0.05, "rationale": "..." }] }.`,
                schema: DeepClauseReviewSchema,
                operation: 'deep_clause_review',
                role: 'PRIMARY',
                workflowId,
                analysisId,
                allowFallback,
                signal: ctx.signal,
                onToken: makeTokenHandler(task.stageId, 'deep_clause_review'),
              });
              ctx.deepReviewNotes.push(...res.data.notes);
              for (const adj of res.data.adjustedSeverities) {
                const target = ctx.findings.find((f) => f.findingId === adj.findingId);
                if (target && typeof adj.confidenceAdjustment === 'number') {
                  target.confidence = Math.max(0.05, Math.min(0.99, target.confidence + adj.confidenceAdjustment));
                }
              }
              return {
                stageId: task.stageId,
                status: 'COMPLETED',
                provider: res.servedProvider,
                model: res.servedModel,
                retryCount: res.retryCount,
                durationMs: Date.now() - start,
                validationStatus: res.repaired ? 'REPAIRED' : 'VALID',
                inputSummary: scoped.summaryHeader,
                outputSummary: `Deep review completed (${res.data.notes.length} note(s), ${res.data.adjustedSeverities.length} confidence refinement(s)).`,
              };
            } catch {
              // Graceful degradation: preserve upstream findings without failing workflow
              return {
                stageId: task.stageId,
                status: 'SKIPPED',
                provider: routing!.primary!.provider,
                model: routing!.primary!.modelId,
                retryCount: 0,
                durationMs: Date.now() - start,
                validationStatus: 'NOT_APPLICABLE',
                outputSummary: 'Deep clause review deferred to preserve primary findings under provider load.',
              };
            }
          },
        });
      },

      multi_model_verification: async (task) => {
        const s8Start = Date.now();
        const actualPrimaryProvider = ctx.primaryProvider || routing?.primary?.provider || 'gemini';
        const actualPrimaryModel = ctx.primaryModel || routing?.primary?.modelId || getActiveGeminiModel();

        const triggerReasons: string[] = [];
        if (ctx.findings.some((f) => f.severity === 'CRITICAL')) {
          triggerReasons.push('Critical risk finding detected');
        }
        if (
          ctx.findings.some(
            (f) =>
              f.severity === 'HIGH' &&
              /indemnif|liability|terminat|payment|sla|service level|ip|intellectual property|gdpr|privacy|data protection/i.test(
                `${f.title} ${f.category} ${f.clauseReference}`
              )
          )
        ) {
          triggerReasons.push('High-impact indemnity/liability/termination/payment/SLA/IP/GDPR issue');
        }
        if (crossClauseConflicts.length > 0) {
          triggerReasons.push(`Cross-clause conflicts detected (${crossClauseConflicts.length})`);
        }
        if (ctx.findings.some((f) => f.confidence < 0.65)) {
          triggerReasons.push('Primary finding confidence below 0.65 threshold');
        }
        if (
          ctx.findings.length > 0 &&
          (!ctx.metadata?.jurisdiction || !ctx.metadata?.limitationOfLiabilitySummary)
        ) {
          triggerReasons.push('Missing critical governing law or liability cap metadata');
        }

        verificationTriggered = triggerReasons.length > 0;
        verificationTriggerReasons = triggerReasons;

        const effectiveVerifier =
          routing?.verifier && routing.verifier.provider !== actualPrimaryProvider
            ? routing.verifier
            : ctx.models.find(
                (m) =>
                  m.provider === 'openrouter' &&
                  m.configured &&
                  m.availability !== 'UNREACHABLE' &&
                  m.availability !== 'ERROR' &&
                  m.provider !== actualPrimaryProvider
              ) || null;

        const verRes = await VerificationEngine.verifyFindings({
          userId: user.id,
          analysisId,
          documentId: document.id,
          workflowId,
          fullText: document.extractedText,
          pages: document.pages,
          findings: ctx.findings,
          primaryProvider: actualPrimaryProvider,
          primaryModel: actualPrimaryModel,
          verifierProvider: effectiveVerifier?.provider ?? null,
          verifierModel: effectiveVerifier?.modelId ?? null,
          adjudicatorProvider: routing?.adjudicator?.provider ?? null,
          adjudicatorModel: routing?.adjudicator?.modelId ?? null,
          allowFallback: false,
          skipIndependentVerifier: !verificationTriggered,
          skipReason: !verificationTriggered
            ? 'Deterministic quote verification passed; secondary model verification was not triggered for this low-risk contract.'
            : undefined,
          targetOutputLanguage: resolvedOutputLanguage,
          signal: ctx.signal,
          onToken: makeTokenHandler(task.stageId, 'independent_verification'),
        });

        ctx.findings = verRes.updatedFindings;
        verificationRecord = verRes.verificationRecord;
        ctx.verifierProvider = verRes.verificationRecord.verifierProvider;
        ctx.verifierModel = verRes.verificationRecord.verifierModel;
        ctx.adjudicatorProvider = verRes.verificationRecord.adjudicatorProvider;
        ctx.adjudicatorModel = verRes.verificationRecord.adjudicatorModel;

        await updateClassicStages(
          [
            {
              stageName: 'MULTI_MODEL_VERIFICATION',
              patch: {
                status: 'COMPLETED',
                startTime: new Date(s8Start).toISOString(),
                endTime: new Date().toISOString(),
                durationMs: Date.now() - s8Start,
                provider: verRes.verificationRecord.verifierProvider ?? actualPrimaryProvider,
                model: verRes.verificationRecord.verifierModel ?? actualPrimaryModel,
                validationStatus: 'VALID',
                details: verRes.verificationRecord.notice,
              },
            },
          ],
          'MULTI_MODEL_VERIFICATION'
        );

        return {
          stageId: task.stageId,
          status: 'COMPLETED',
          provider: verRes.verificationRecord.verifierProvider ?? actualPrimaryProvider,
          model: verRes.verificationRecord.verifierModel ?? actualPrimaryModel,
          retryCount: 0,
          durationMs: Date.now() - s8Start,
          validationStatus: 'VALID',
          outputSummary: verRes.verificationRecord.notice,
        };
      },

      third_model_adjudication: async (task) => {
        const hasAdjudicated = ctx.findings.some((f) => Boolean(f.adjudicatorDecision));
        const traces = ConditionalExecutor.evaluateConditions(ctx);
        const condC = traces.find((t) => t.ruleCode === 'CONDITION_C');

        const node = ctx.nodes.find((n) => n.stageId === task.stageId);
        const start = new Date().toISOString();
        if (!condC?.triggered || !hasAdjudicated) {
          const skipMsg = !condC?.triggered
            ? 'No major verification disputes required 3rd-model adjudication.'
            : 'Disputes escalated directly to Human Review Queue (3rd independent provider not invoked).';
          if (node) {
            node.status = 'SKIPPED';
            node.validationStatus = 'NOT_APPLICABLE';
            node.outputSummary = skipMsg;
            await onNodeUpdate(node);
          }
          return {
            stageId: task.stageId,
            status: 'SKIPPED',
            retryCount: 0,
            durationMs: 0,
            validationStatus: 'NOT_APPLICABLE',
            outputSummary: skipMsg,
          };
        }

        const summary = `Adjudicated ${ctx.findings.filter((f) => f.adjudicatorDecision).length} disputed finding(s) via ${ctx.adjudicatorProvider}:${ctx.adjudicatorModel}.`;
        if (node) {
          node.status = 'COMPLETED';
          node.selectedProvider = ctx.adjudicatorProvider;
          node.selectedModel = ctx.adjudicatorModel;
          node.validationStatus = 'VALID';
          node.startTime = start;
          node.endTime = start;
          node.durationMs = 15;
          node.outputSummary = summary;
          await onNodeUpdate(node);
        }
        return {
          stageId: task.stageId,
          status: 'COMPLETED',
          provider: ctx.adjudicatorProvider,
          model: ctx.adjudicatorModel,
          retryCount: 0,
          durationMs: 15,
          validationStatus: 'VALID',
          outputSummary: summary,
        };
      },

      deterministic_scoring: async (task) => {
        const s9Start = Date.now();
        riskScoring = computeDeterministicRiskScore(ctx.findings);
        await WorkflowManager.updateClassicStage(workflowId, stages, 'BUSINESS_RULES', {
          status: 'COMPLETED',
          startTime: new Date(s9Start).toISOString(),
          endTime: new Date().toISOString(),
          durationMs: Date.now() - s9Start,
          validationStatus: 'VALID',
          details: `Deterministic risk score ${riskScoring.verifiedRiskScore}/100 (${riskScoring.riskBand}). Excluded ${riskScoring.excludedFindingCount} unsupported/rejected finding(s).`,
        });
        return {
          stageId: task.stageId,
          status: 'COMPLETED',
          model: 'deterministic-risk-scorer',
          retryCount: 0,
          durationMs: Math.max(2, Date.now() - s9Start),
          validationStatus: 'VALID',
          outputSummary: `Verified Risk Score: ${riskScoring.verifiedRiskScore}/100 (${riskScoring.riskBand})`,
        };
      },

      human_review_gate: async (task) => {
        const s10Start = Date.now();
        reviewEval = await ConditionalExecutor.evaluateHumanReview(ctx);
        ctx.findings = reviewEval.flaggedFindings;

        const detailMsg =
          reviewEval.pendingCount > 0
            ? `${reviewEval.pendingCount} finding(s) escalated (${reviewEval.criticalCount} critical) to ${reviewEval.assignedReviewerName}.`
            : 'All governance & agreement checks satisfied without mandatory human hold.';

        await WorkflowManager.updateClassicStage(workflowId, stages, 'AUTHORIZATION', {
          status: 'COMPLETED',
          startTime: new Date(s10Start).toISOString(),
          endTime: new Date().toISOString(),
          durationMs: Date.now() - s10Start,
          validationStatus: 'VALID',
          details: detailMsg,
        });

        return {
          stageId: task.stageId,
          status: 'COMPLETED',
          model: 'governance-rule-engine',
          retryCount: 0,
          durationMs: Math.max(2, Date.now() - s10Start),
          validationStatus: 'VALID',
          outputSummary: detailMsg,
        };
      },

      persistence_audit: async (task) => {
        const s11Start = Date.now();
        const finalStatus = ctx.failedChunks > 0 ? 'PARTIAL' : 'COMPLETED';
        const actualPrimaryProvider = ctx.primaryProvider || routing?.primary?.provider || null;
        const actualPrimaryModel = ctx.primaryModel || routing?.primary?.modelId || null;

        if (idempotencyKey) {
          BusinessRuleEngine.registerIdempotency(idempotencyKey, analysisId);
        }

        const analysisExecs = await db.findAll('executions', (e) => e.analysisId === analysisId);
        const analysisUsage = await db.findAll('usage', (u) => u.analysisId === analysisId);
        const sumInput = analysisExecs.reduce((s, e) => s + (e.inputTokens ?? 0), 0);
        const sumOutput = analysisExecs.reduce((s, e) => s + (e.outputTokens ?? 0), 0);
        const sumTotal = analysisExecs.reduce((s, e) => s + (e.totalTokens ?? 0), 0);
        const sumEstCost = Number(
          analysisUsage.reduce((s, u) => s + (u.estimatedCostUsd ?? 0), 0).toFixed(6)
        );
        const sumActualCost = Number(
          analysisUsage.reduce((s, u) => s + (u.actualCostUsd ?? 0), 0).toFixed(6)
        );
        const anyActual = analysisUsage.some((u) => u.costSource === 'ACTUAL');
        const executionDurationMs = Math.max(1, Date.now() - workflowStartMs);

        const nowIso = new Date().toISOString();
        const resolvedActualProvider = actualAnalysisProvider || actualPrimaryProvider;
        const resolvedActualModel = actualAnalysisModel || actualPrimaryModel;
        const finalCompletenessReport = detectPlaceholdersAndCompleteness(
          document.extractedText,
          effectiveCategory,
          crossClauseConflicts.length
        );
        const resolvedMetadata = ctx.metadata || {
          contractTitle: document.originalName,
          contractType: documentTypeDetected.detectedLabel,
          parties: [],
          effectiveDate: null,
          expirationDate: null,
          contractDuration: null,
          financialTerms: [],
          paymentTerms: null,
          paymentFrequency: null,
          paymentTiming: null,
          latePaymentInterest: null,
          renewalTerms: null,
          slaSummary: null,
          dataProtectionSummary: null,
          jurisdiction: null,
          terminationConditions: null,
          confidentialitySummary: null,
          indemnificationSummary: null,
          limitationOfLiabilitySummary: null,
          intellectualPropertySummary: null,
          disputeResolutionSummary: null,
        };
        const fieldProvenance = buildFieldProvenanceReport({
          text: document.extractedText,
          pages: document.pages,
          metadata: resolvedMetadata,
          category: effectiveCategory,
          completenessReport: finalCompletenessReport,
          conflicts: crossClauseConflicts,
        });
        const humanReviewReasons: string[] = [...finalCompletenessReport.summaryNotes];
        if (ctx.findings.some((f) => f.verificationStatus === 'DISAGREEMENT' || f.verificationStatus === 'EVIDENCE_MISMATCH')) {
          humanReviewReasons.push('Multi-model verification flagged finding disagreement or evidence mismatch.');
        }
        if (ctx.findings.some((f) => f.severity === 'CRITICAL')) {
          humanReviewReasons.push('Critical contractual risk finding detected.');
        }
        const humanReviewRecommended =
          finalCompletenessReport.humanReviewRecommended || humanReviewReasons.length > 0;

        await Promise.all([
          db.updateById('analyses', analysisId, {
            status: finalStatus,
            routingMode: routing?.routingMode ?? (selectionMode === 'manual' ? 'MANUAL' : 'AUTO'),
            primaryProvider: resolvedActualProvider,
            primaryModel: resolvedActualModel,
            actualAnalysisProvider: resolvedActualProvider,
            actualAnalysisModel: resolvedActualModel,
            primaryExecutionStatus,
            primaryFailureReason,
            fallbackAttempted,
            fallbackExecutionStatus,
            fallbackFailureReason,
            errorCode: null,
            verifierProvider: verificationRecord?.verifierProvider ?? null,
            verifierModel: verificationRecord?.verifierModel ?? null,
            adjudicatorProvider: verificationRecord?.adjudicatorProvider ?? null,
            adjudicatorModel: verificationRecord?.adjudicatorModel ?? null,
            independentVerificationAvailable:
              verificationRecord?.independentVerificationAvailable ?? false,
            verificationTriggered,
            verificationTriggerReasons,
            verificationNotice: verificationRecord?.notice ?? SINGLE_MODEL_NOTICE,
            legalDisclaimer: LEGAL_WARNING,
            overviewSummary,
            extractedMetadata: resolvedMetadata,
            documentTypeDetected,
            completenessReport: finalCompletenessReport,
            fieldProvenance,
            humanReviewRecommended,
            humanReviewReasons,
            clauses: ctx.clauses,
            findings: ctx.findings,
            obligations: ctx.obligations,
            missingClauses: ctx.missingClauses,
            crossClauseConflicts,
            ambiguousProvisions,
            domainAnalyses,
            recommendedAmendments,
            riskScoring,
            chunkProgress: {
              totalChunks: document.chunks.length,
              completedChunks: ctx.completedChunks,
              failedChunks: ctx.failedChunks,
              remainingChunks: Math.max(0, document.chunks.length - ctx.completedChunks),
              partialStatus: ctx.failedChunks > 0 ? 'PARTIAL' : 'COMPLETE',
            },
            executionDurationMs,
            tokenUsageSummary: {
              inputTokens: sumInput,
              outputTokens: sumOutput,
              totalTokens: sumTotal,
              estimatedCostUsd: sumEstCost,
              actualCostUsd: anyActual ? sumActualCost : null,
              costSource: anyActual ? 'ACTUAL' : sumTotal > 0 ? 'ESTIMATED' : 'UNKNOWN',
            },
            fallbackUsed,
            fallbackDetails,
            sourceLanguage,
            analysisOutputLanguage: requestedOutputLanguage,
            languageCapabilitiesNote,
            errorMessage: ctx.chunkErrors.length > 0 ? ctx.chunkErrors.join(' | ') : null,
          }),
          routingDecisionId
            ? db.updateById('routingDecisions', routingDecisionId, {
                status: finalStatus,
                executionDurationMs,
                actualAnalysisProvider: resolvedActualProvider,
                actualAnalysisModel: resolvedActualModel,
                primaryExecutionStatus,
                primaryFailureReason,
                fallbackAttempted,
                fallbackExecutionStatus,
                fallbackFailureReason,
                fallbackUsed,
                fallbackDetails,
              })
            : Promise.resolve(null),
          db.updateById('documents', document.id, { status: 'ANALYZED' }),
          recordAuditLog({
            actor: user,
            action: 'CONTRACT_ANALYSIS_COMPLETED',
            resourceType: 'ContractAnalysis',
            resourceId: analysisId,
            status: 'SUCCESS',
            details: `Analyzed ${document.originalName} via ${actualPrimaryProvider}:${actualPrimaryModel}. Score=${riskScoring.verifiedRiskScore} (${riskScoring.riskBand}).`,
            ipAddress,
          }),
          updateClassicStages(
            [
              {
                stageName: 'DATABASE_ACTION',
                patch: {
                  status: 'COMPLETED',
                  startTime: new Date(s11Start).toISOString(),
                  endTime: nowIso,
                  durationMs: Math.max(1, Date.now() - s11Start),
                  validationStatus: 'VALID',
                  details: `Persisted ContractAnalysis (${analysisId}) and VerificationResult.`,
                },
              },
              {
                stageName: 'AUDIT_LOG',
                patch: {
                  status: 'COMPLETED',
                  startTime: nowIso,
                  endTime: nowIso,
                  durationMs: 1,
                  validationStatus: 'VALID',
                  details: 'Immutable audit entry recorded.',
                },
              },
              {
                stageName: 'FRONTEND_CONFIRMATION',
                patch: {
                  status: 'COMPLETED',
                  startTime: nowIso,
                  endTime: nowIso,
                  durationMs: 2,
                  validationStatus: 'VALID',
                  details: `Workflow ${finalStatus}. Ready for workspace inspection.`,
                },
              },
            ],
            'FRONTEND_CONFIRMATION'
          ),
        ]);

        return {
          stageId: task.stageId,
          status: 'COMPLETED',
          model: 'db-audit-committer',
          retryCount: 0,
          durationMs: Math.max(5, Date.now() - s11Start),
          validationStatus: 'VALID',
          outputSummary: `Saved ${finalStatus} analysis (${ctx.findings.length} findings, score ${riskScoring.verifiedRiskScore}/100).`,
        };
      },
    };

    try {
      const execRes = await CombinedExecutor.runPlan({
        tasks: activeTasks,
        ctx,
        runners,
        concurrencyLimit: Math.max(4, env.MAX_LLM_CONCURRENCY),
        signal: ctx.signal,
        onNodeUpdate,
      });

      await WorkflowManager.flushWorkflowWrites(workflowId);

      // Evaluate final Conditions A-F snapshot
      ConditionalExecutor.evaluateConditions(ctx);

      if (execRes.haltedEarly && execRes.haltStatus === 'AWAITING_CLARIFICATION' && ctx.clarificationRequest) {
        const paused = await WorkflowManager.pauseForClarification({
          analysisId,
          workflowId,
          stages,
          ctx,
          clarificationRequest: ctx.clarificationRequest,
          workflowStartMs,
        });
        emitEvent('clarification_required', {
          clarificationRequest: paused.analysis.clarificationRequest ?? ctx.clarificationRequest,
          analysis: paused.analysis,
          workflow: paused.workflow,
        });
        AnalysisStreamBus.close(analysisId);
        return paused;
      }

      if (execRes.haltedEarly && execRes.haltStatus === 'AWAITING_AUTH') {
        const [analysis, workflow] = await Promise.all([
          db.findById('analyses', analysisId),
          db.updateById('workflows', workflowId, {
            orchestrationNodes: ctx.nodes.map((n) => ({ ...n })),
            conditionalTraces: ctx.conditionalTraces,
            metrics: WorkflowManager.computeMetrics(ctx.nodes, workflowStartMs),
          }),
        ]);
        emitEvent('budget_required', {
          analysis: analysis!,
          workflow: workflow!,
        });
        AnalysisStreamBus.close(analysisId);
        return { analysis: analysis!, workflow: workflow! };
      }

      if ((execRes.haltedEarly && execRes.haltStatus === 'FAILED') || ctx.completedChunks === 0) {
        const failOut = execRes.outputs.find((o) => o.status === 'FAILED');
        const rawFailMsg =
          failOut?.errorDetails || ctx.chunkErrors.join(' | ') || 'Orchestration halted due to stage failure.';
        const effectiveErrorCode =
          failureErrorCode || (routing as RoutingSelection | null)?.errorCode || 'PRIMARY_PROVIDER_FAILED';
        const userErrorMessage =
          effectiveErrorCode === 'AI_ANALYSIS_UNAVAILABLE'
            ? AI_ANALYSIS_UNAVAILABLE_MESSAGE
            : rawFailMsg;
        const failDurationMs = Math.max(1, Date.now() - workflowStartMs);
        await WorkflowManager.markDownstreamSkipped(
          workflowId,
          stages,
          ctx,
          ctx.completedChunks === 0 ? 'LLM_PROCESSING' : 'MODEL_SELECTION',
          userErrorMessage,
          workflowStartMs
        );
        const [analysis, analysisExecs] = await Promise.all([
          db.updateById('analyses', analysisId, {
            status: 'FAILED',
            errorCode: effectiveErrorCode,
            errorMessage: userErrorMessage,
            actualAnalysisProvider: null,
            actualAnalysisModel: null,
            primaryExecutionStatus: 'FAILED',
            primaryFailureReason: primaryFailureReason || rawFailMsg,
            fallbackAttempted,
            fallbackExecutionStatus,
            fallbackFailureReason,
            riskScoring: createUnavailableRiskScore('UNAVAILABLE'),
            verificationNotice: 'Verification: NOT STARTED',
            independentVerificationAvailable: false,
            fallbackUsed,
            fallbackDetails,
            executionDurationMs: failDurationMs,
            chunkProgress: {
              totalChunks: document.chunks.length,
              completedChunks: ctx.completedChunks,
              failedChunks: ctx.failedChunks,
              remainingChunks: document.chunks.length - ctx.completedChunks,
              partialStatus: 'FAILED',
            },
          }),
          db.findAll('executions', (e) => e.analysisId === analysisId),
          routingDecisionId
            ? db.updateById('routingDecisions', routingDecisionId, {
                status: 'FAILED',
                actualAnalysisProvider: null,
                actualAnalysisModel: null,
                primaryExecutionStatus: 'FAILED',
                primaryFailureReason: primaryFailureReason || rawFailMsg,
                fallbackAttempted,
                fallbackExecutionStatus,
                fallbackFailureReason,
                fallbackUsed,
                fallbackDetails,
                executionDurationMs: failDurationMs,
              })
            : Promise.resolve(null),
          db.updateById('documents', document.id, { status: 'FAILED' }),
        ]);
        const failTotalTokens = analysisExecs.reduce((sum, e) => sum + (e.totalTokens ?? 0), 0);
        const failTotalCostUsd = Number(
          analysisExecs.reduce((sum, e) => sum + (e.estimatedCostUsd ?? 0), 0).toFixed(6)
        );
        const baseFailMetrics = WorkflowManager.computeMetrics(ctx.nodes, workflowStartMs);
        const workflow = (await db.updateById('workflows', workflowId, {
          metrics: {
            ...baseFailMetrics,
            totalTokens: failTotalTokens || baseFailMetrics.totalTokens,
            estimatedCostUsd: failTotalCostUsd || baseFailMetrics.estimatedCostUsd,
          },
        }))!;
        emitEvent('error', {
          error: userErrorMessage,
          analysis: analysis!,
          workflow,
        });
        AnalysisStreamBus.close(analysisId);
        return { analysis: analysis!, workflow };
      }

      // Compute final token/cost metrics from recorded executions for this analysis
      const analysisExecs = await db.findAll('executions', (e) => e.analysisId === analysisId);
      const totalTokens = analysisExecs.reduce((sum, e) => sum + (e.totalTokens ?? 0), 0);
      const totalCostUsd = Number(
        analysisExecs.reduce((sum, e) => sum + (e.estimatedCostUsd ?? 0), 0).toFixed(6)
      );

      const finalStatus = ctx.failedChunks > 0 ? 'PARTIAL' : 'COMPLETED';
      const baseMetrics = WorkflowManager.computeMetrics(ctx.nodes, workflowStartMs);

      const [workflow, analysis] = await Promise.all([
        db.updateById('workflows', workflowId, {
          overallStatus: finalStatus === 'PARTIAL' ? 'PARTIAL' : 'COMPLETED',
          currentStage: 'FRONTEND_CONFIRMATION',
          stages: stages.map((s) => ({ ...s })),
          orchestrationNodes: ctx.nodes.map((n) => ({ ...n })),
          conditionalTraces: ctx.conditionalTraces,
          metrics: {
            ...baseMetrics,
            totalTokens: totalTokens || baseMetrics.totalTokens,
            estimatedCostUsd: totalCostUsd || baseMetrics.estimatedCostUsd,
          },
        }),
        db.findById('analyses', analysisId),
      ]);

      emitEvent('completed', {
        analysis: analysis!,
        workflow: workflow!,
      });
      AnalysisStreamBus.close(analysisId);
      return { analysis: analysis!, workflow: workflow! };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unexpected orchestration error';
      const failDurationMs = Math.max(1, Date.now() - workflowStartMs);
      await WorkflowManager.flushWorkflowWrites(workflowId);
      await Promise.all([
        db.updateById('workflows', workflowId, {
          overallStatus: 'FAILED',
          stages: stages.map((s) => ({ ...s })),
          orchestrationNodes: ctx.nodes.map((n) => ({ ...n })),
          conditionalTraces: ctx.conditionalTraces,
          metrics: WorkflowManager.computeMetrics(ctx.nodes, workflowStartMs),
        }),
        db.updateById('analyses', analysisId, {
          status: 'FAILED',
          errorCode: failureErrorCode || 'ANALYSIS_FAILED',
          errorMessage: msg,
          actualAnalysisProvider: null,
          actualAnalysisModel: null,
          primaryExecutionStatus: 'FAILED',
          primaryFailureReason: primaryFailureReason || msg,
          fallbackAttempted,
          fallbackExecutionStatus,
          fallbackFailureReason,
          riskScoring: createUnavailableRiskScore('UNAVAILABLE'),
          verificationNotice: 'Verification: NOT STARTED',
          independentVerificationAvailable: false,
          fallbackUsed,
          fallbackDetails,
          executionDurationMs: failDurationMs,
        }),
        routingDecisionId
          ? db.updateById('routingDecisions', routingDecisionId, {
              status: 'FAILED',
              actualAnalysisProvider: null,
              actualAnalysisModel: null,
              primaryExecutionStatus: 'FAILED',
              primaryFailureReason: primaryFailureReason || msg,
              fallbackAttempted,
              fallbackExecutionStatus,
              fallbackFailureReason,
              fallbackUsed,
              fallbackDetails,
              executionDurationMs: failDurationMs,
            })
          : Promise.resolve(null),
      ]);
      const [analysis, workflow] = await Promise.all([
        db.findById('analyses', analysisId),
        db.findById('workflows', workflowId),
      ]);
      emitEvent('error', {
        error: msg,
        analysis: analysis ?? undefined,
        workflow: workflow ?? undefined,
      });
      AnalysisStreamBus.close(analysisId);
      return { analysis: analysis!, workflow: workflow! };
    }
  }
}

export { parseJsonSafe };
