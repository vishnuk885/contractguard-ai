import { DocumentRecord, ExecutionType, RoutingPolicy } from '../../../../shared/types.ts';
import { DecomposedTask, RetryPolicy } from './WorkflowTypes.ts';

const DEFAULT_LLM_RETRY: RetryPolicy = {
  maxRetries: 2,
  baseDelayMs: 350,
  maxDelayMs: 5000,
  retryOnTimeout: true,
  retryOnRateLimit: true,
  retryOnValidationError: true,
};

const NO_RETRY: RetryPolicy = {
  maxRetries: 0,
  baseDelayMs: 0,
  maxDelayMs: 0,
  retryOnTimeout: false,
  retryOnRateLimit: false,
  retryOnValidationError: false,
};

export class TaskDecomposer {
  /**
   * Analyzes contract complexity, chunk structure, and routing policy to break
   * contract analysis into bounded, composable tasks supporting sequential,
   * parallel, conditional, and combined execution.
   */
  static decompose(params: {
    document: DocumentRecord;
    routingPolicy: RoutingPolicy;
    executionPattern?: ExecutionType;
    enableDeepReview?: boolean;
  }): DecomposedTask[] {
    const { document, routingPolicy, executionPattern = 'combined' } = params;
    const isLong = document.chunks.length > 1 || document.wordCount > 1200;
    const privacySensitive = routingPolicy === 'privacy_optimized';

    const tasks: DecomposedTask[] = [
      {
        stageId: 'intake_preprocessing',
        stageType: 'INTAKE',
        label: 'Document Intake & Chunk Normalization',
        executionType: 'sequential',
        dependencies: [],
        requiredModelRole: 'DETERMINISTIC',
        timeoutMs: 10000,
        retryPolicy: NO_RETRY,
        privacySensitive,
      },
      {
        stageId: 'completeness_screening',
        stageType: 'COMPLETENESS_SCREENING',
        label: 'Completeness & Ambiguity Screening',
        executionType: 'sequential',
        dependencies: ['intake_preprocessing'],
        requiredModelRole: 'DETERMINISTIC',
        timeoutMs: 10000,
        retryPolicy: NO_RETRY,
        privacySensitive,
      },
      {
        stageId: 'clarification_gate',
        stageType: 'CLARIFICATION_GATE',
        label: 'Clarification Gate (Condition A)',
        executionType: 'conditional',
        conditionalRule: 'CONDITION_A',
        dependencies: ['completeness_screening'],
        requiredModelRole: 'DETERMINISTIC',
        timeoutMs: 10000,
        retryPolicy: NO_RETRY,
        privacySensitive,
      },
      {
        stageId: 'contract_classification',
        stageType: 'CONTRACT_CLASSIFICATION',
        label: 'Contract Classification & Metadata',
        executionType: executionPattern === 'sequential' ? 'sequential' : 'parallel',
        parallelGroup: executionPattern === 'sequential' ? null : 'extraction_fanout',
        dependencies: ['clarification_gate'],
        requiredModelRole: 'LIGHTWEIGHT',
        timeoutMs: 90000,
        retryPolicy: DEFAULT_LLM_RETRY,
        privacySensitive,
      },
      {
        stageId: 'clause_extraction',
        stageType: 'CLAUSE_EXTRACTION',
        label: isLong ? `Clause Extraction (${document.chunks.length} chunks)` : 'Clause Extraction',
        executionType: executionPattern === 'sequential' ? 'sequential' : 'parallel',
        parallelGroup: executionPattern === 'sequential' ? null : 'extraction_fanout',
        dependencies: ['clarification_gate'],
        requiredModelRole: 'PRIMARY',
        timeoutMs: 120000,
        retryPolicy: DEFAULT_LLM_RETRY,
        privacySensitive,
      },
      {
        stageId: 'obligation_extraction',
        stageType: 'OBLIGATION_EXTRACTION',
        label: 'Obligation & Deadline Detection',
        executionType: executionPattern === 'sequential' ? 'sequential' : 'parallel',
        parallelGroup: executionPattern === 'sequential' ? null : 'post_extraction_checks',
        dependencies: ['clause_extraction'],
        requiredModelRole: 'LIGHTWEIGHT',
        timeoutMs: 90000,
        retryPolicy: DEFAULT_LLM_RETRY,
        privacySensitive,
      },
      {
        stageId: 'missing_clause_detection',
        stageType: 'MISSING_CLAUSE_DETECTION',
        label: 'Missing Protective Clause Check',
        executionType: executionPattern === 'sequential' ? 'sequential' : 'parallel',
        parallelGroup: executionPattern === 'sequential' ? null : 'post_extraction_checks',
        dependencies: ['clause_extraction'],
        requiredModelRole: 'LIGHTWEIGHT',
        timeoutMs: 90000,
        retryPolicy: DEFAULT_LLM_RETRY,
        privacySensitive,
      },
      {
        stageId: 'risk_analysis',
        stageType: 'RISK_ANALYSIS',
        label: 'Risk Analysis & Evidence Grounding',
        executionType: 'sequential',
        dependencies: ['clause_extraction', 'obligation_extraction', 'missing_clause_detection'],
        requiredModelRole: 'PRIMARY',
        timeoutMs: 120000,
        retryPolicy: DEFAULT_LLM_RETRY,
        privacySensitive,
      },
      {
        stageId: 'deep_clause_review',
        stageType: 'DEEP_CLAUSE_REVIEW',
        label: 'Deep Clause Review (Condition B)',
        executionType: 'conditional',
        conditionalRule: 'CONDITION_B',
        dependencies: ['risk_analysis'],
        requiredModelRole: 'PRIMARY',
        timeoutMs: 90000,
        retryPolicy: DEFAULT_LLM_RETRY,
        privacySensitive,
      },
      {
        stageId: 'multi_model_verification',
        stageType: 'MULTI_MODEL_VERIFICATION',
        label: 'Independent Multi-Model Verification',
        executionType: 'sequential',
        dependencies: ['deep_clause_review'],
        requiredModelRole: 'VERIFIER',
        timeoutMs: 120000,
        retryPolicy: DEFAULT_LLM_RETRY,
        privacySensitive,
      },
      {
        stageId: 'third_model_adjudication',
        stageType: 'THIRD_MODEL_ADJUDICATION',
        label: '3rd-Model Adjudication (Condition C)',
        executionType: 'conditional',
        conditionalRule: 'CONDITION_C',
        dependencies: ['multi_model_verification'],
        requiredModelRole: 'ADJUDICATOR',
        timeoutMs: 90000,
        retryPolicy: DEFAULT_LLM_RETRY,
        privacySensitive,
      },
      {
        stageId: 'deterministic_scoring',
        stageType: 'DETERMINISTIC_SCORING',
        label: 'Deterministic Risk Scoring & Rules',
        executionType: 'sequential',
        dependencies: ['third_model_adjudication'],
        requiredModelRole: 'DETERMINISTIC',
        timeoutMs: 10000,
        retryPolicy: NO_RETRY,
        privacySensitive,
      },
      {
        stageId: 'human_review_gate',
        stageType: 'HUMAN_REVIEW_GATE',
        label: 'Human Review Escalation Gate',
        executionType: 'conditional',
        conditionalRule: 'CONDITION_C',
        dependencies: ['deterministic_scoring'],
        requiredModelRole: 'DETERMINISTIC',
        timeoutMs: 10000,
        retryPolicy: NO_RETRY,
        privacySensitive,
      },
      {
        stageId: 'persistence_audit',
        stageType: 'PERSISTENCE_AUDIT',
        label: 'Persistence & Immutable Audit Log',
        executionType: 'sequential',
        dependencies: ['human_review_gate'],
        softDependencies: executionPattern === 'sequential' ? [] : ['contract_classification'],
        requiredModelRole: 'DETERMINISTIC',
        timeoutMs: 10000,
        retryPolicy: NO_RETRY,
        privacySensitive,
      },
    ];

    return tasks;
  }
}
