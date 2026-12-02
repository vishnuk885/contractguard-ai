import {
  AIWorkflowRecord,
  AnalysisStreamEvent,
  ContractAnalysisRecord,
  DocumentRecord,
  ExecutionType,
  OrchestrationNodeRecord,
  ProviderId,
  RoutingPolicy,
  SelectionMode,
  UserDTO,
} from '../../../shared/types.ts';
import { OrchestrationEngine } from '../ai/orchestration/OrchestrationEngine.ts';
import { AnalysisStreamBus } from '../ai/orchestration/AnalysisStreamBus.ts';

export interface OrchestrationServiceOptions {
  user: UserDTO;
  document: DocumentRecord;
  routingPolicy: RoutingPolicy;
  selectionMode: SelectionMode;
  executionPattern?: ExecutionType;
  manualPrimary?: { provider: ProviderId; model: string };
  manualVerifier?: { provider: ProviderId; model: string };
  budgetAuthorized?: boolean;
  skipClarification?: boolean;
  async?: boolean;
  streamTokens?: boolean;
  idempotencyKey?: string;
  ipAddress?: string;
  signal?: AbortSignal;
  onStreamEvent?: (event: AnalysisStreamEvent) => void | Promise<void>;
  onComplete?: (result: { analysis: ContractAnalysisRecord; workflow: AIWorkflowRecord }) => void | Promise<void>;
}

export class OrchestrationService {
  /**
   * Executes multi-stage AI analysis workflow utilizing concurrent node scheduling
   * and Promise.allSettled for parallel fan-out stability, while pushing AI results
   * and partial findings to the client immediately via stream-based response handlers.
   */
  static async executeAnalysis(
    options: OrchestrationServiceOptions
  ): Promise<{ analysis: ContractAnalysisRecord; workflow: AIWorkflowRecord }> {
    const result = await OrchestrationEngine.startAnalysis({
      user: options.user,
      document: options.document,
      routingPolicy: options.routingPolicy,
      selectionMode: options.selectionMode,
      executionPattern: options.executionPattern || 'combined',
      manualPrimary: options.manualPrimary,
      manualVerifier: options.manualVerifier,
      budgetAuthorized: options.budgetAuthorized,
      skipClarification: options.skipClarification,
      async: options.async,
      streamTokens: options.streamTokens ?? true,
      idempotencyKey: options.idempotencyKey,
      ipAddress: options.ipAddress,
      signal: options.signal,
      onStreamEvent: async (event) => {
        await options.onStreamEvent?.(event);
      },
    });

    if (options.onComplete && result.analysis.status !== 'RUNNING') {
      await options.onComplete(result);
    }

    return result;
  }

  static async resumeAnalysisAfterClarification(params: {
    user: UserDTO;
    analysisId: string;
    answers: Record<string, string>;
    proceedAnyway?: boolean;
    ipAddress?: string;
    streamTokens?: boolean;
    signal?: AbortSignal;
    onStreamEvent?: (event: AnalysisStreamEvent) => void | Promise<void>;
  }): Promise<{ analysis: ContractAnalysisRecord; workflow: AIWorkflowRecord }> {
    return OrchestrationEngine.resumeAfterClarification({
      user: params.user,
      analysisId: params.analysisId,
      answers: params.answers,
      proceedAnyway: params.proceedAnyway,
      ipAddress: params.ipAddress,
      streamTokens: params.streamTokens,
      signal: params.signal,
      onStreamEvent: params.onStreamEvent,
    });
  }

  static subscribeToStream(
    analysisId: string,
    listener: (event: AnalysisStreamEvent) => void,
    options: { replay?: boolean } = {}
  ) {
    return AnalysisStreamBus.subscribe(analysisId, listener, options);
  }
}
