import {
  AIWorkflowRecord,
  AnalysisStreamEvent,
  ContractAnalysisRecord,
  DocumentRecord,
  ExecutionType,
  ProviderId,
  RoutingPolicy,
  SelectionMode,
  SupportedLanguageCode,
  UserDTO,
} from '../../../../shared/types.ts';
import { OrchestrationEngine } from './OrchestrationEngine.ts';

export class ContractOrchestrator {
  static async runAnalysis(params: {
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
  }): Promise<{ analysis: ContractAnalysisRecord; workflow: AIWorkflowRecord }> {
    return OrchestrationEngine.startAnalysis(params);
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
  }): Promise<{ analysis: ContractAnalysisRecord; workflow: AIWorkflowRecord }> {
    return OrchestrationEngine.resumeAfterClarification(params);
  }
}
