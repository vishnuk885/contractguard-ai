import {
  AIWorkflowRecord,
  AnalysisStreamEvent,
  AnalysisStreamEventType,
  ClarificationRequest,
  ConditionalRuleTrace,
  ContractAnalysisRecord,
  ContractObligation,
  DocumentChunk,
  DocumentPage,
  DocumentRecord,
  ExecutionType,
  ExtractedClause,
  ExtractedContractMetadata,
  MissingClauseItem,
  ModelMetadata,
  OrchestrationNodeRecord,
  OrchestrationStageType,
  ProviderId,
  RiskFinding,
  RoutingPolicy,
  SelectionMode,
  StageStatus,
  SupportedLanguageCode,
  UserDTO,
} from '../../../../shared/types.ts';

export interface RetryPolicy {
  maxRetries: number;
  baseDelayMs: number;
  maxDelayMs: number;
  retryOnTimeout: boolean;
  retryOnRateLimit: boolean;
  retryOnValidationError: boolean;
}

export interface DecomposedTask {
  stageId: string;
  stageType: OrchestrationStageType;
  label: string;
  executionType: ExecutionType;
  parallelGroup?: string | null;
  dependencies: string[];
  softDependencies?: string[];
  conditionalRule?: ConditionalRuleTrace['ruleCode'] | null;
  requiredModelRole: 'LIGHTWEIGHT' | 'PRIMARY' | 'VERIFIER' | 'ADJUDICATOR' | 'DETERMINISTIC';
  timeoutMs: number;
  retryPolicy: RetryPolicy;
  privacySensitive: boolean;
}

export interface WorkflowPlan {
  workflowId: string;
  analysisId: string;
  documentId: string;
  executionPattern: ExecutionType;
  tasks: DecomposedTask[];
  createdAt: string;
}

export interface StageValidationResult {
  valid: boolean;
  repaired?: boolean;
  errors: string[];
  warnings: string[];
  duplicateCount: number;
  missingDataFlags: string[];
}

export type StreamEventEmitter = (
  type: AnalysisStreamEventType,
  payload?: Omit<AnalysisStreamEvent, 'eventId' | 'sequence' | 'type' | 'analysisId' | 'workflowId' | 'timestamp'>
) => void;

export interface OrchestrationContext {
  user: UserDTO;
  document: DocumentRecord;
  analysisId: string;
  workflowId: string;
  routingPolicy: RoutingPolicy;
  selectionMode: SelectionMode;
  models: ModelMetadata[];
  primaryProvider: ProviderId | null;
  primaryModel: string | null;
  verifierProvider: ProviderId | null;
  verifierModel: string | null;
  adjudicatorProvider: ProviderId | null;
  adjudicatorModel: string | null;
  budgetAuthorized?: boolean;
  skipClarification?: boolean;
  clarificationAnswers?: Record<string, string>;
  sourceLanguage?: SupportedLanguageCode;
  analysisOutputLanguage?: 'auto' | SupportedLanguageCode;
  resolvedOutputLanguage?: SupportedLanguageCode;
  ipAddress?: string;
  idempotencyKey?: string;
  signal?: AbortSignal;
  onStreamEvent?: (event: AnalysisStreamEvent) => void | Promise<void>;
  emitEvent?: StreamEventEmitter;

  // Mutable intermediate outputs accumulated across stages
  metadata: ExtractedContractMetadata | null;
  clauses: ExtractedClause[];
  findings: RiskFinding[];
  obligations: ContractObligation[];
  missingClauses: MissingClauseItem[];
  deepReviewNotes: string[];
  completedChunks: number;
  failedChunks: number;
  chunkErrors: string[];
  totalRepairRetries: number;
  totalTokensUsed: number;
  estimatedCostUsd: number;
  conditionalTraces: ConditionalRuleTrace[];
  clarificationRequest: ClarificationRequest | null;
  nodes: OrchestrationNodeRecord[];
  pages: DocumentPage[];
  chunks: DocumentChunk[];
  providerFailures: Array<{ provider: ProviderId; stageId: string; reason: string }>;
  fallbackUsed?: boolean;
}

export interface StageExecutionOutput<T = unknown> {
  stageId: string;
  status: StageStatus;
  data?: T;
  provider?: ProviderId | null;
  model?: string | null;
  retryCount: number;
  durationMs: number;
  tokensUsed?: number | null;
  estimatedCostUsd?: number | null;
  validationStatus: 'NOT_APPLICABLE' | 'PENDING' | 'VALID' | 'REPAIRED' | 'FAILED';
  inputSummary?: string;
  outputSummary?: string;
  errorDetails?: string | null;
}

export type StageRunnerFn<T = unknown> = (
  task: DecomposedTask,
  ctx: OrchestrationContext
) => Promise<StageExecutionOutput<T>>;

export interface OrchestrationRunResult {
  analysis: ContractAnalysisRecord;
  workflow: AIWorkflowRecord;
}
