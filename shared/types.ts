import type { LegalDocumentCategoryValue } from './legalDocumentTypes.ts';
import type { CanonicalUserRole, LegacyUserRole, Permission, UserRole } from './rbac.ts';
import type { LanguageDirection, SupportedLanguageCode } from './languages.ts';

export type { CanonicalUserRole, LegacyUserRole, Permission, UserRole, LanguageDirection, SupportedLanguageCode };

export type ProviderId = 'gemini' | 'groq' | 'openrouter' | 'ollama';

export type RoutingPolicy =
  | 'balanced'
  | 'accuracy_optimized'
  | 'cost_optimized'
  | 'privacy_optimized';

export type SelectionMode = 'auto' | 'manual';
export type RoutingMode = 'AUTO' | 'MANUAL';

export type RiskCategory =
  | 'Legal Risk'
  | 'Financial Risk'
  | 'Operational Risk'
  | 'Compliance Risk'
  | 'Privacy Risk'
  | 'Contractual Risk';

export type RiskSeverity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'INFORMATIONAL';

export type VerificationStatus =
  | 'FULL_AGREEMENT'
  | 'PARTIAL_AGREEMENT'
  | 'DISAGREEMENT'
  | 'EVIDENCE_MISMATCH'
  | 'UNVERIFIABLE'
  | 'UNVERIFIED_UNIQUE'
  | 'UNSUPPORTED'
  | 'PRIMARY_ONLY';

export type ExecutionType = 'sequential' | 'parallel' | 'conditional' | 'combined';

export type OrchestrationStageType =
  | 'INTAKE'
  | 'COMPLETENESS_SCREENING'
  | 'CLARIFICATION_GATE'
  | 'CONTRACT_CLASSIFICATION'
  | 'CLAUSE_EXTRACTION'
  | 'OBLIGATION_EXTRACTION'
  | 'MISSING_CLAUSE_DETECTION'
  | 'RISK_ANALYSIS'
  | 'DEEP_CLAUSE_REVIEW'
  | 'MULTI_MODEL_VERIFICATION'
  | 'THIRD_MODEL_ADJUDICATION'
  | 'DETERMINISTIC_SCORING'
  | 'HUMAN_REVIEW_GATE'
  | 'PERSISTENCE_AUDIT';

export type WorkflowStageName =
  | 'USER_INPUT'
  | 'PREPROCESSING'
  | 'MODEL_SELECTION'
  | 'PROMPT_ENGINEERING'
  | 'LLM_PROCESSING'
  | 'STRUCTURED_OUTPUT'
  | 'SCHEMA_VALIDATION'
  | 'MULTI_MODEL_VERIFICATION'
  | 'BUSINESS_RULES'
  | 'AUTHORIZATION'
  | 'DATABASE_ACTION'
  | 'AUDIT_LOG'
  | 'FRONTEND_CONFIRMATION';

export type StageStatus =
  | 'PENDING'
  | 'RUNNING'
  | 'COMPLETED'
  | 'FAILED'
  | 'SKIPPED'
  | 'AWAITING_AUTH'
  | 'AWAITING_CLARIFICATION';

export type ContractCategory = LegalDocumentCategoryValue;

export interface UserDTO {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  canonicalRole?: CanonicalUserRole;
  permissions?: Permission[];
  organizationId?: string;
  organizationName?: string;
  status?: 'ACTIVE' | 'SUSPENDED';
  avatarUrl?: string | null;
  themePreference: 'light' | 'dark' | 'system';
  uiLanguage?: SupportedLanguageCode;
  contractAnalysisLanguage?: 'auto' | SupportedLanguageCode;
  assistantResponseLanguage?: 'auto' | SupportedLanguageCode;
  appearanceDensity?: 'comfortable' | 'compact';
  fontSize?: 'sm' | 'md' | 'lg';
  accentColor?: 'teal' | 'navy' | 'emerald' | 'indigo';
  sidebarCollapsed?: boolean;
  aiDetailLevel?: 'concise' | 'standard' | 'comprehensive';
  analysisDepth?: 'fast' | 'balanced' | 'deep';
  autoVerification?: boolean;
  retentionDays?: number;
  notificationsEnabled: boolean;
  defaultRoutingPolicy: RoutingPolicy;
  defaultAiMode: SelectionMode;
  monthlyBudgetUsd: number;
  emailVerified?: boolean;
  emailVerificationSentAt?: string | null;
  subscriptionPlan?: SubscriptionPlanCode;
  subscriptionStatus?: SubscriptionStatus;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentPage {
  pageNumber: number;
  startOffset: number;
  endOffset: number;
  text: string;
}

export interface DocumentChunk {
  chunkIndex: number;
  heading: string;
  pageStart: number;
  pageEnd: number;
  startOffset: number;
  endOffset: number;
  text: string;
  tokenEstimate: number;
}

export type ComplexityLevel = 'LOW' | 'MEDIUM' | 'HIGH';

export type UsageCategory =
  | 'PRIMARY_ANALYSIS'
  | 'INDEPENDENT_VERIFICATION'
  | 'THIRD_MODEL_VERIFICATION'
  | 'DOCUMENT_PROCESSING'
  | 'TRANSLATION'
  | 'EVALUATION'
  | 'COMPARISON'
  | 'ASSISTANT_CHAT';

export type CostSource = 'ACTUAL' | 'ESTIMATED' | 'UNKNOWN';

export interface FallbackEventDetails {
  fallbackUsed: boolean;
  fallbackFromProvider: ProviderId | null;
  fallbackFromModel: string | null;
  fallbackToProvider: ProviderId | null;
  fallbackToModel: string | null;
  fallbackReason: string | null;
  occurredAt: string;
}

export interface ModelTokenCheck {
  routingLevel: ComplexityLevel;
  provider: ProviderId;
  model: string;
  contextWindow: number;
  maxOutputTokens: number;
  fitsSinglePass: boolean;
  usableInputBudget: number;
  requiresChunking: boolean;
  plannedChunks: number;
}

export interface TokenAnalysisResult {
  characterCount: number;
  wordCount: number;
  estimatedInputTokens: number;
  expectedOutputTokens: number;
  systemPromptTokens: number;
  instructionTokens: number;
  contextOverheadTokens: number;
  safetyMarginTokens: number;
  totalRequiredTokens: number;
  tokenizerMethod: 'bpe_calibrated' | 'gemini_count_tokens';
  modelChecks: ModelTokenCheck[];
}

export interface CrossClauseConflict {
  conflictId: string;
  clauseIds: string[];
  clauseTitles: string[];
  severity: RiskSeverity;
  description: string;
  impact: string;
  recommendation: string;
  conflictingValues?: string[];
  isNumericOrDateContradiction?: boolean;
}

export interface AmbiguousProvision {
  provisionId: string;
  title: string;
  clauseReference: string;
  sourceQuote: string;
  ambiguityReason: string;
  clarificationQuestion: string;
}

export interface DomainRiskBreakdown {
  financialExposure: string;
  liabilityAnalysis: string;
  terminationAnalysis: string;
  confidentialityAnalysis: string;
  dataProtectionAnalysis: string;
  intellectualPropertyAnalysis: string;
}

export interface ComplexityWeights {
  tokenWeight: number;
  clauseWeight: number;
  riskWeight: number;
  dependencyWeight: number;
}

export interface ComplexityAnalysisResult {
  tokenScore: number;
  clauseScore: number;
  riskScore: number;
  dependencyScore: number;
  complexityScore: number;
  routingLevel: ComplexityLevel;
  clauseComplexity: ComplexityLevel;
  escalationTriggered: boolean;
  escalationReasons: string[];
  repetitiveDampeningApplied: boolean;
  ambiguityCount?: number;
  multiPartyCount?: number;
  obligationDensityScore?: number;
  conditionalDensityScore?: number;
  weights: ComplexityWeights;
}

export interface PreRoutingSummary {
  tokens: TokenAnalysisResult;
  clauseCount: number;
  riskCount: number;
  criticalRiskCount: number;
  highRiskCount: number;
  detectedClauseCategories: string[];
  detectedRiskCategories: string[];
  clauseComplexity: ComplexityLevel;
  dependencyScore: number;
  crossClauseConflicts: CrossClauseConflict[];
  complexityBreakdown: ComplexityAnalysisResult;
  selectedProvider: ProviderId;
  selectedModel: string;
  routingLevel: ComplexityLevel;
  selectionExplanation: string;
  fitsSinglePass: boolean;
  requiresChunking: boolean;
  plannedChunks: number;
}

export interface RoutingDecisionRecord {
  id: string;
  contractId: string;
  analysisId: string;
  userId: string;
  inputType?: 'upload' | 'text';
  contractType?: string;
  routingMode?: RoutingMode;
  inputTokens: number;
  totalRequiredTokens: number;
  clauseCount: number;
  riskCount: number;
  criticalRiskCount: number;
  clauseComplexity: ComplexityLevel;
  tokenScore?: number;
  clauseScore?: number;
  riskScore?: number;
  dependencyScore: number;
  complexityScore: number;
  complexityLevel?: ComplexityLevel;
  routingLevel: ComplexityLevel;
  recommendedProvider?: ProviderId | null;
  recommendedModel?: string | null;
  selectedPrimaryProvider?: ProviderId | null;
  selectedPrimaryModel?: string | null;
  selectedProvider: ProviderId | null;
  selectedModel: string | null;
  userSelectedProvider?: ProviderId | null;
  userSelectedModel?: string | null;
  fallbackProvider?: ProviderId | null;
  fallbackModel?: string | null;
  actualAnalysisProvider?: ProviderId | null;
  actualAnalysisModel?: string | null;
  primaryExecutionStatus?: 'PENDING' | 'NOT_STARTED' | 'SUCCESS' | 'FAILED' | 'TIMEOUT' | 'UNAVAILABLE';
  primaryFailureReason?: string | null;
  fallbackAttempted?: boolean;
  fallbackExecutionStatus?: 'NOT_ATTEMPTED' | 'NOT_NEEDED' | 'SUCCESS' | 'FAILED' | 'UNAVAILABLE';
  fallbackFailureReason?: string | null;
  manualOverrideWarning?: string | null;
  routingReason?: string | null;
  routingTimestamp?: string | null;
  selectionExplanation: string;
  routingPolicyVersion?: string;
  escalationTriggered?: boolean;
  escalationReasons?: string[];
  executionDurationMs: number;
  status: 'PENDING' | 'RUNNING' | 'COMPLETED' | 'PARTIAL' | 'FAILED' | 'AWAITING_CLARIFICATION';
  fallbackUsed: boolean;
  fallbackDetails?: FallbackEventDetails | null;
  requiresChunking?: boolean;
  plannedChunks?: number;
  createdAt: string;
  updatedAt: string;
}

export interface PricingModelConfig {
  id: string;
  provider: ProviderId;
  modelId: string;
  displayName: string;
  routingLevel?: ComplexityLevel | null;
  pricingKnown: boolean;
  inputCostPer1MTokensUsd: number | null;
  outputCostPer1MTokensUsd: number | null;
  notes?: string;
  updatedBy?: string | null;
  updatedAt: string;
}

export interface ContractRecord {
  id: string;
  ownerId: string;
  ownerName: string;
  organizationId?: string;
  originalName: string;
  storedName: string;
  mimeType: string;
  extension: 'pdf' | 'docx' | 'doc' | 'txt';
  inputType: 'upload' | 'text';
  sizeBytes: number;
  sha256: string;
  category: ContractCategory;
  extractedText: string;
  pageCount: number;
  pages: DocumentPage[];
  chunks: DocumentChunk[];
  wordCount: number;
  primaryLanguage?: SupportedLanguageCode;
  languageConfidence?: number;
  languageDistribution?: Array<{ code: string; name: string; percentage: number }>;
  isMixedLanguage?: boolean;
  ocrUsed?: boolean;
  currentVersion?: number;
  tags?: string[];
  assignedReviewerIds?: string[];
  archivedAt?: string | null;
  duplicateOfDocumentId?: string | null;
  status: 'UPLOADED' | 'PROCESSING' | 'ANALYZED' | 'FAILED' | 'ARCHIVED';
  createdAt: string;
  updatedAt: string;
}

export interface DocumentRecord {
  id: string;
  ownerId: string;
  ownerName: string;
  organizationId?: string;
  originalName: string;
  storedName: string;
  mimeType: string;
  extension: 'pdf' | 'docx' | 'doc' | 'txt';
  inputType?: 'upload' | 'text';
  sizeBytes: number;
  sha256: string;
  category: ContractCategory;
  extractedText: string;
  pageCount: number;
  pages: DocumentPage[];
  chunks: DocumentChunk[];
  wordCount: number;
  primaryLanguage?: SupportedLanguageCode;
  languageConfidence?: number;
  languageDistribution?: Array<{ code: string; name: string; percentage: number }>;
  isMixedLanguage?: boolean;
  ocrUsed?: boolean;
  currentVersion?: number;
  tags?: string[];
  assignedReviewerIds?: string[];
  archivedAt?: string | null;
  duplicateOfDocumentId?: string | null;
  status: 'UPLOADED' | 'PROCESSING' | 'ANALYZED' | 'FAILED' | 'ARCHIVED';
  createdAt: string;
  updatedAt: string;
}

export interface ExtractedClause {
  clauseId: string;
  title: string;
  clauseType: string;
  category?: string;
  sectionRef: string;
  pageNumber: number | null;
  startPos?: number | null;
  endPos?: number | null;
  complexity?: ComplexityLevel;
  relatedRiskIds?: string[];
  relatedClauseIds?: string[];
  summary: string;
  sourceQuote: string;
  evidenceVerified: boolean;
}

export interface FieldDifference {
  field:
    | 'findingExists'
    | 'category'
    | 'severity'
    | 'evidenceVerified'
    | 'explanation'
    | 'recommendation'
    | 'missingInformation';
  primaryValue: string;
  secondaryValue: string;
  matches: boolean;
  significance: 'HIGH' | 'MEDIUM' | 'LOW';
  note: string;
}

export type FindingNature =
  | 'ACTUAL_RISK'
  | 'MISSING_PROTECTION'
  | 'AMBIGUOUS_LANGUAGE'
  | 'CONTRADICTION'
  | 'ADMINISTRATIVE_INCOMPLETENESS'
  | 'UNVERIFIED';

export interface RiskFinding {
  findingId: string;
  category: RiskCategory;
  detailedCategory?: string;
  findingNature?: FindingNature;
  severity: RiskSeverity;
  title: string;
  explanation: string;
  sourceQuote: string;
  pageNumber: number | null;
  clauseReference: string;
  confidence: number;
  recommendation: string;
  primaryModel: string;
  primaryProvider: ProviderId;
  verifierModel?: string | null;
  verifierProvider?: ProviderId | null;
  verifierSeverity?: RiskSeverity | null;
  verifierCategory?: RiskCategory | null;
  verifierExplanation?: string | null;
  verifierRecommendation?: string | null;
  verifierMissingInformation?: string | null;
  adjudicatorModel?: string | null;
  adjudicatorProvider?: ProviderId | null;
  adjudicatorDecision?: string | null;
  fieldDifferences?: FieldDifference[];
  evidenceVerified: boolean;
  verificationStatus: VerificationStatus;
  reviewStatus:
    | 'PENDING_REVIEW'
    | 'ASSIGNED'
    | 'IN_REVIEW'
    | 'APPROVED'
    | 'REJECTED'
    | 'MODIFIED'
    | 'SEVERITY_MODIFIED'
    | 'OVERRIDDEN'
    | 'REQUIRES_EVIDENCE'
    | 'ESCALATED'
    | 'NONE';
  reviewPriority?: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  assignedReviewerId?: string | null;
  assignedReviewer?: string | null;
  reviewedBy?: string | null;
  reviewNotes?: string | null;
  includedInVerifiedScore: boolean;
}

export interface ContractObligation {
  obligationId: string;
  party: string;
  description: string;
  dueDateOrCadence: string;
  conditions?: string | null;
  pageNumber?: number | null;
  clauseReference: string;
  sourceQuote: string;
  priority: 'HIGH' | 'MEDIUM' | 'LOW';
  evidenceVerified: boolean;
}

export type FieldProvenanceStatus =
  | 'EXPLICIT'
  | 'MISSING'
  | 'PLACEHOLDER'
  | 'AMBIGUOUS'
  | 'CONTRADICTORY'
  | 'NOT_APPLICABLE';

export interface FieldProvenance {
  fieldName: string;
  label: string;
  value: string | string[] | null;
  originalText?: string | null;
  sourceClause?: string | null;
  pageNumber?: number | null;
  confidence: number;
  status: FieldProvenanceStatus;
  note?: string;
}

export interface DocumentTypeDetection {
  detectedCategory: ContractCategory;
  detectedLabel: string;
  confidence: number;
  signals: string[];
  wasAutoDetected: boolean;
}

export interface IncompletePlaceholderItem {
  text: string;
  kind:
    | 'BRACKET_PLACEHOLDER'
    | 'BLANK_LINE'
    | 'TBD_MARKER'
    | 'EMPTY_SECTION'
    | 'CUTOFF_CLAUSE'
    | 'UNSIGNED_SIGNATURE';
  lineNumber: number;
  context: string;
}

export interface IncompleteDraftReport {
  isIncomplete: boolean;
  completenessStatus: 'COMPLETE' | 'PARTIAL_DRAFT' | 'HIGHLY_INCOMPLETE' | 'MINIMAL_SHORT';
  completenessScore: number;
  isShortDocument: boolean;
  missingSections: string[];
  placeholders: IncompletePlaceholderItem[];
  undefinedTerms: string[];
  unsignedExecutionBlock: boolean;
  contradictionsDetected: number;
  humanReviewRecommended: boolean;
  summaryNotes: string[];
}

export interface MissingClauseItem {
  clauseName: string;
  importance: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  rationale: string;
  suggestedLanguage: string;
}

export interface RecommendedAmendmentItem {
  title: string;
  clauseReference: string;
  priority: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  rationale: string;
  suggestedLanguage: string;
}

export interface ExtractedContractMetadata {
  contractTitle: string;
  contractType: string;
  parties: string[];
  effectiveDate: string | null;
  expirationDate: string | null;
  contractDuration?: string | null;
  financialTerms: string[];
  paymentTerms: string | null;
  paymentFrequency?: string | null;
  paymentTiming?: string | null;
  latePaymentInterest?: string | null;
  renewalTerms?: string | null;
  slaSummary?: string | null;
  dataProtectionSummary?: string | null;
  jurisdiction: string | null;
  terminationConditions: string | null;
  confidentialitySummary: string | null;
  indemnificationSummary: string | null;
  limitationOfLiabilitySummary: string | null;
  intellectualPropertySummary: string | null;
  disputeResolutionSummary: string | null;
}

export interface RiskScoringSummary {
  verifiedRiskScore: number | null;
  unverifiedRiskScore: number | null;
  riskBand: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'NOT_EVALUATED';
  evaluationStatus?: 'AVAILABLE' | 'UNAVAILABLE' | 'NOT_EVALUATED';
  formulaDescription: string;
  severityWeights: Record<RiskSeverity, number>;
  excludedFindingCount: number;
  categoryScores: Record<RiskCategory, number>;
}

export interface ChunkProgress {
  totalChunks: number;
  completedChunks: number;
  failedChunks: number;
  remainingChunks: number;
  partialStatus: 'COMPLETE' | 'PARTIAL' | 'FAILED' | 'NOT_STARTED';
}

export interface ClarificationQuestion {
  questionId: string;
  field: string;
  prompt: string;
  reason: string;
  required: boolean;
  answer?: string | null;
}

export interface ClarificationRequest {
  id: string;
  analysisId: string;
  workflowId: string;
  reason: string;
  detectedGaps: string[];
  questions: ClarificationQuestion[];
  status: 'PENDING' | 'ANSWERED' | 'BYPASSED';
  answeredAt?: string | null;
  createdAt: string;
}

export interface ContractAnalysisRecord {
  id: string;
  documentId: string;
  ownerId: string;
  organizationId?: string;
  workflowId: string;
  status:
    | 'PENDING'
    | 'RUNNING'
    | 'COMPLETED'
    | 'PARTIAL'
    | 'FAILED'
    | 'AWAITING_BUDGET_AUTHORIZATION'
    | 'AWAITING_CLARIFICATION';
  routingPolicy: RoutingPolicy;
  selectionMode: SelectionMode;
  routingMode?: RoutingMode;
  routingLevel?: ComplexityLevel;
  complexityLevel?: ComplexityLevel;
  complexityScore?: number;
  routingDecisionId?: string | null;
  preRoutingSummary?: PreRoutingSummary | null;
  recommendedProvider?: ProviderId | null;
  recommendedModel?: string | null;
  selectedPrimaryProvider?: ProviderId | null;
  selectedPrimaryModel?: string | null;
  userSelectedProvider?: ProviderId | null;
  userSelectedModel?: string | null;
  fallbackProvider?: ProviderId | null;
  fallbackModel?: string | null;
  actualAnalysisProvider?: ProviderId | null;
  actualAnalysisModel?: string | null;
  primaryExecutionStatus?: 'PENDING' | 'NOT_STARTED' | 'SUCCESS' | 'FAILED' | 'TIMEOUT' | 'UNAVAILABLE';
  primaryFailureReason?: string | null;
  fallbackAttempted?: boolean;
  fallbackExecutionStatus?: 'NOT_ATTEMPTED' | 'NOT_NEEDED' | 'SUCCESS' | 'FAILED' | 'UNAVAILABLE';
  fallbackFailureReason?: string | null;
  routingReason?: string | null;
  routingTimestamp?: string | null;
  manualOverrideWarning?: string | null;
  primaryProvider: ProviderId | null;
  primaryModel: string | null;
  verifierProvider: ProviderId | null;
  verifierModel: string | null;
  adjudicatorProvider: ProviderId | null;
  adjudicatorModel: string | null;
  independentVerificationAvailable: boolean;
  verificationTriggered?: boolean;
  verificationTriggerReasons?: string[];
  verificationNotice: string;
  legalDisclaimer: string;
  overviewSummary?: string | null;
  extractedMetadata: ExtractedContractMetadata | null;
  clauses: ExtractedClause[];
  findings: RiskFinding[];
  obligations: ContractObligation[];
  missingClauses: MissingClauseItem[];
  crossClauseConflicts?: CrossClauseConflict[];
  ambiguousProvisions?: AmbiguousProvision[];
  domainAnalyses?: DomainRiskBreakdown | null;
  recommendedAmendments?: RecommendedAmendmentItem[];
  riskScoring: RiskScoringSummary;
  chunkProgress: ChunkProgress;
  executionDurationMs?: number | null;
  tokenUsageSummary?: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    estimatedCostUsd: number | null;
    actualCostUsd: number | null;
    costSource: CostSource;
  } | null;
  fallbackUsed?: boolean;
  fallbackDetails?: FallbackEventDetails | null;
  clarificationRequest?: ClarificationRequest | null;
  documentTypeDetected?: DocumentTypeDetection | null;
  completenessReport?: IncompleteDraftReport | null;
  fieldProvenance?: FieldProvenance[];
  humanReviewRecommended?: boolean;
  humanReviewReasons?: string[];
  sourceLanguage?: string;
  analysisOutputLanguage?: 'auto' | SupportedLanguageCode;
  languageCapabilitiesNote?: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  budgetCheck?: {
    estimatedCostUsd: number;
    remainingMonthlyBudgetUsd: number;
    requiresAuthorization: boolean;
    authorizedBy?: string | null;
  };
  createdAt: string;
  updatedAt: string;
}

export interface ConditionalRuleTrace {
  ruleCode: 'CONDITION_A' | 'CONDITION_B' | 'CONDITION_C' | 'CONDITION_D' | 'CONDITION_E' | 'CONDITION_F';
  ruleName: string;
  triggered: boolean;
  reason: string;
  actionTaken: string;
  evaluatedAt: string;
}

export interface OrchestrationNodeRecord {
  stageId: string;
  stageType: OrchestrationStageType;
  label: string;
  executionType: ExecutionType;
  parallelGroup?: string | null;
  dependencies: string[];
  conditionalRule?: string | null;
  status: StageStatus;
  selectedProvider?: ProviderId | null;
  selectedModel?: string | null;
  inputSummary?: string;
  outputSummary?: string;
  validationStatus: 'NOT_APPLICABLE' | 'PENDING' | 'VALID' | 'REPAIRED' | 'FAILED';
  retryCount: number;
  timeoutMs: number;
  startTime?: string | null;
  endTime?: string | null;
  durationMs?: number | null;
  tokensUsed?: number | null;
  estimatedCostUsd?: number | null;
  errorDetails?: string | null;
}

export interface WorkflowStageRecord {
  stepNumber: number;
  taskId: string;
  stage: WorkflowStageName;
  dependencies: WorkflowStageName[];
  executionType?: ExecutionType;
  status: StageStatus;
  provider?: ProviderId | null;
  model?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  durationMs?: number | null;
  retryCount: number;
  validationStatus: 'NOT_APPLICABLE' | 'PENDING' | 'VALID' | 'REPAIRED' | 'FAILED';
  details?: string;
  errorDetails?: string | null;
}

export interface AIWorkflowRecord {
  id: string;
  analysisId: string;
  documentId: string;
  ownerId: string;
  currentStage: WorkflowStageName;
  overallStatus:
    | 'RUNNING'
    | 'COMPLETED'
    | 'PARTIAL'
    | 'FAILED'
    | 'AWAITING_AUTHORIZATION'
    | 'AWAITING_CLARIFICATION';
  executionPattern?: ExecutionType;
  stages: WorkflowStageRecord[];
  orchestrationNodes?: OrchestrationNodeRecord[];
  conditionalTraces?: ConditionalRuleTrace[];
  clarificationRequest?: ClarificationRequest | null;
  metrics?: {
    totalDurationMs: number;
    totalTokens: number;
    estimatedCostUsd: number;
    completedNodes: number;
    totalNodes: number;
  };
  routingDecision?: {
    routingLevel?: ComplexityLevel;
    complexityScore?: number;
    selectedProvider: ProviderId;
    selectedModel: string;
    selectionReason: string;
    rejectedAlternatives: Array<{ provider: ProviderId; model: string; reason: string }>;
    estimatedTokens: number;
    estimatedCostUsd: number | null;
    routingPolicyVersion: string;
  };
  createdAt: string;
  updatedAt: string;
}

export interface DisagreementRecord {
  id: string;
  analysisId: string;
  documentId: string;
  findingId: string;
  title: string;
  clauseReference: string;
  sourceQuote: string;
  verificationStatus: VerificationStatus;
  primaryOutput: {
    provider: ProviderId;
    model: string;
    category: RiskCategory;
    severity: RiskSeverity;
    explanation: string;
    recommendation: string;
    confidence: number;
    evidenceVerified: boolean;
  };
  secondaryOutput: {
    provider: ProviderId | null;
    model: string | null;
    agreesWithFinding: boolean | null;
    category: RiskCategory | null;
    severity: RiskSeverity | null;
    explanation: string | null;
    recommendation: string | null;
    missingInformation: string | null;
    evidenceQuoteValid: boolean | null;
  };
  thirdModelOutput?: {
    provider: ProviderId;
    model: string;
    assessedSeverity: RiskSeverity;
    assessedCategory?: RiskCategory;
    supportsPrimary: boolean;
    supportsSecondary: boolean;
    summary: string;
    requiresHumanReview: boolean;
    checkedAt: string;
  } | null;
  fieldDifferences: FieldDifference[];
  resolutionStatus:
    | 'OPEN'
    | 'RECHECKED'
    | 'APPROVED_PRIMARY'
    | 'APPROVED_SECONDARY'
    | 'MODIFIED'
    | 'UNRESOLVED'
    | 'ESCALATED_HUMAN';
  resolvedBy?: string | null;
  resolutionNotes?: string | null;
  finalSeverity?: RiskSeverity | null;
  finalExplanation?: string | null;
  finalRecommendation?: string | null;
  resolvedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface VerificationResultRecord {
  id: string;
  analysisId: string;
  documentId: string;
  primaryProvider: ProviderId | null;
  primaryModel: string | null;
  verifierProvider: ProviderId | null;
  verifierModel: string | null;
  adjudicatorProvider: ProviderId | null;
  adjudicatorModel: string | null;
  independentVerificationAvailable: boolean;
  notice: string;
  legalWarning: string;
  agreementPercentage: number | null;
  counts: {
    fullAgreement: number;
    partialAgreement: number;
    disagreement: number;
    evidenceMismatch: number;
    unverifiable: number;
    unverifiedUnique: number;
    unsupported: number;
  };
  disputes: Array<{
    findingId: string;
    title: string;
    primarySeverity: RiskSeverity;
    verifierSeverity: RiskSeverity | null;
    status: VerificationStatus;
    reason: string;
    fieldDifferences?: FieldDifference[];
    adjudicatorResolution?: string | null;
    requiresHumanReview: boolean;
  }>;
  createdAt: string;
}

export interface ReviewRecord {
  id: string;
  analysisId: string;
  findingId: string;
  documentId: string;
  documentOwnerId: string;
  reviewerId: string;
  reviewerName: string;
  reviewerRole?: UserRole;
  decision:
    | 'APPROVED'
    | 'REJECTED'
    | 'MODIFIED'
    | 'SEVERITY_MODIFIED'
    | 'OVERRIDDEN'
    | 'REQUEST_EVIDENCE'
    | 'REQUEST_MORE_ANALYSIS'
    | 'ESCALATED';
  previousStatus?: RiskFinding['reviewStatus'];
  newStatus?: RiskFinding['reviewStatus'];
  previousSeverity: RiskSeverity;
  newSeverity: RiskSeverity;
  assignedReviewerId?: string | null;
  comment: string;
  justification: string;
  humanConfirmed: boolean;
  createdAt: string;
}

export type ProviderHealthStatus =
  | 'READY'
  | 'CONFIGURED'
  | 'DEGRADED'
  | 'RATE_LIMIT'
  | 'QUOTA_EXCEEDED'
  | 'AUTH_ERROR'
  | 'UNREACHABLE'
  | 'NOT_CONFIGURED'
  | 'ERROR';

export function isModelRoutableStatus(status?: ProviderHealthStatus | null): boolean {
  if (!status) return true;
  return status === 'READY' || status === 'CONFIGURED' || status === 'DEGRADED';
}

export interface ModelMetadata {
  provider: ProviderId;
  modelId: string;
  displayName: string;
  family: string;
  routingLevel?: ComplexityLevel | null;
  contextWindow: number;
  maxOutputTokens: number;
  capabilities: string[];
  roleSuitability: Array<'PRIMARY' | 'VERIFIER' | 'ADJUDICATOR'>;
  privacyClassification: 'CLOUD_API' | 'SELF_HOSTED_LOCAL';
  pricingKnown: boolean;
  inputCostPer1MTokensUsd: number | null;
  outputCostPer1MTokensUsd: number | null;
  configured: boolean;
  availability: ProviderHealthStatus;
  avgLatencyMs: number | null;
}

export interface UsageRecord {
  id: string;
  userId: string;
  organizationId?: string | null;
  contractId?: string | null;
  contractVersionId?: string | number | null;
  analysisId?: string | null;
  conversationId?: string | null;
  executionId?: string | null;
  parentExecutionId?: string | null;
  provider: ProviderId;
  model: string;
  requestedProvider?: ProviderId | null;
  requestedModel?: string | null;
  actualProvider?: ProviderId | null;
  actualModel?: string | null;
  operation: string;
  usageCategory: UsageCategory;
  status?: 'SUCCESS' | 'FAILED' | 'TIMEOUT' | 'VALIDATION_FAILED';
  latencyMs?: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  estimatedTokens: number;
  tokenSource: 'REPORTED' | 'ESTIMATED' | 'UNKNOWN';
  estimatedCostUsd: number | null;
  reportedCostUsd: number | null;
  actualCostUsd?: number | null;
  estimatedCostInr?: number | null;
  actualCostInr?: number | null;
  currency?: 'USD' | 'INR';
  costSource?: CostSource;
  fallbackUsed?: boolean;
  isEvaluation?: boolean;
  pricingVersion: string;
  pricingSnapshot?: {
    inputCostPer1MTokensUsd: number | null;
    outputCostPer1MTokensUsd: number | null;
    fxUsdToInr: number;
  } | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  createdAt: string;
}

export interface AuditLogRecord {
  id: string;
  actorId: string | null;
  actorEmail: string | null;
  actorRole: UserRole | 'SYSTEM';
  action: string;
  resourceType: string;
  resourceId: string | null;
  status: 'SUCCESS' | 'DENIED' | 'FAILED';
  details: string;
  ipAddress?: string;
  createdAt: string;
}

export interface EvaluationScenarioResult {
  scenarioNumber: number;
  scenarioKey: string;
  title: string;
  description: string;
  exactInput: string;
  expectedBehavior: string;
  actualOutput: string;
  status: 'PASS' | 'FAIL' | 'NOT RUN';
  explanation: string;
  provider: ProviderId | 'DETERMINISTIC_ENGINE' | null;
  model: string | null;
  executionId: string;
  databaseEvidence: string;
  timestamp: string;
}

export interface ThreeModelBenchmarkMetric {
  provider: ProviderId;
  modelId: string;
  status: 'READY' | 'SKIPPED' | 'ERROR';
  clauseExtractionAccuracy: number | null;
  riskDetectionPrecision: number | null;
  riskDetectionRecall: number | null;
  riskDetectionF1: number | null;
  falsePositiveRate: number | null;
  criticalRiskDetectionRate: number | null;
  crossClauseReasoningAccuracy: number | null;
  jsonOutputValidityRate: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  costUsd: number | null;
  costSource: CostSource;
  avgResponseTimeMs: number | null;
  notes: string;
}

export type AnalysisStreamEventType =
  | 'workflow_started'
  | 'stage_update'
  | 'node_update'
  | 'routing_decided'
  | 'chunk_progress'
  | 'partial_findings'
  | 'token_delta'
  | 'clarification_required'
  | 'budget_required'
  | 'completed'
  | 'error';

export interface AnalysisStreamEvent {
  eventId: string;
  sequence: number;
  type: AnalysisStreamEventType;
  analysisId: string;
  workflowId: string;
  timestamp: string;
  stageId?: string;
  stage?: WorkflowStageName;
  pipelineStep?: number;
  pipelineLabel?: string;
  node?: OrchestrationNodeRecord;
  chunkIndex?: number;
  totalChunks?: number;
  chunkProgress?: ChunkProgress;
  preRoutingSummary?: PreRoutingSummary;
  routingDecision?: RoutingDecisionRecord;
  partialCounts?: {
    clauses: number;
    findings: number;
    obligations: number;
    missingClauses: number;
  };
  delta?: string;
  operation?: string;
  provider?: ProviderId | null;
  model?: string | null;
  clarificationRequest?: ClarificationRequest | null;
  analysis?: ContractAnalysisRecord;
  workflow?: AIWorkflowRecord;
  error?: string;
}

// ==================== MULTILINGUAL NLP, RAG & ASSISTANT TYPES ====================

export interface OrganizationRecord {
  id: string;
  name: string;
  slug: string;
  plan: 'FREE' | 'TEAM' | 'ENTERPRISE';
  defaultLanguage: SupportedLanguageCode;
  retentionDays: number;
  createdAt: string;
  updatedAt: string;
}

export interface ContractVersionRecord {
  id: string;
  contractId: string;
  ownerId: string;
  versionNumber: number;
  sha256: string;
  originalName: string;
  wordCount: number;
  pageCount: number;
  changeNote: string;
  extractedText: string;
  createdAt: string;
  updatedAt: string;
}

export interface SegmentLanguageInfo {
  segmentIndex: number;
  heading: string;
  languageCode: string;
  languageName: string;
  script: string;
  direction: LanguageDirection;
  confidence: number;
  excerpt: string;
}

export interface LanguageDetectionResult {
  primaryLanguage: string;
  primaryLanguageName: string;
  script: string;
  direction: LanguageDirection;
  confidence: number;
  isMixedLanguage: boolean;
  secondaryLanguages: Array<{ code: string; name: string; percentage: number }>;
  segmentBreakdown: SegmentLanguageInfo[];
  capabilitiesNote: string | null;
}

export interface SpellingIssue {
  id: string;
  token: string;
  suggestion: string | null;
  candidates: string[];
  issueType: 'SPELLING' | 'TYPOGRAPHY' | 'REPEATED_WORD' | 'SPACING' | 'DIACRITIC' | 'MIXED_SCRIPT';
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  sentence: string;
  clauseRef: string;
  startOffset: number;
  endOffset: number;
  confidence: number;
  explanation: string;
}

export interface GrammarIssue {
  id: string;
  ruleId: string;
  category:
    | 'SUBJECT_VERB_AGREEMENT'
    | 'TENSE_CONSISTENCY'
    | 'ARTICLE_USAGE'
    | 'PREPOSITION'
    | 'PRONOUN_NUMBER'
    | 'FRAGMENT'
    | 'RUN_ON'
    | 'AMBIGUOUS_CONDITIONAL'
    | 'PUNCTUATION'
    | 'MODAL_CONSISTENCY';
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  spanText: string;
  sentence: string;
  suggestion: string;
  explanation: string;
  clauseRef: string;
  startOffset: number;
  endOffset: number;
  confidence: number;
}

export interface SentenceFormationSuggestion {
  id: string;
  issueType:
    | 'OVERLONG_SENTENCE'
    | 'PASSIVE_VOICE'
    | 'AMBIGUOUS_MODIFIER'
    | 'EMBEDDED_CLAUSE_OVERLOAD'
    | 'UNSTRUCTURED_LIST';
  originalSentence: string;
  suggestedRewrite: string;
  rationale: string;
  clauseRef: string;
  wordCount: number;
  preservesLegalMeaning: boolean;
}

export interface ReadabilityProfile {
  languageCode: string;
  metricName: string;
  score: number;
  gradeLevel: string;
  complexityLabel: 'PLAIN' | 'STANDARD' | 'DENSE_LEGAL' | 'HIGHLY_COMPLEX';
  avgSentenceLength: number;
  avgWordLength: number;
  complexWordRatio: number;
  passiveVoiceRatio: number;
  modalDensityPer100Words: number;
  clauseCount: number;
  sentenceCount: number;
  wordCount: number;
  note: string;
}

export interface ExtractedEntityItem {
  id: string;
  entityType:
    | 'PARTY'
    | 'PERSON'
    | 'ORGANIZATION'
    | 'ADDRESS'
    | 'DATE'
    | 'MONETARY_AMOUNT'
    | 'CURRENCY'
    | 'JURISDICTION'
    | 'LEGAL_REFERENCE'
    | 'DURATION'
    | 'PERCENTAGE'
    | 'CONTACT'
    | 'DEFINED_TERM';
  text: string;
  normalizedValue: string;
  clauseRef: string;
  startOffset: number;
  endOffset: number;
  confidence: number;
  verificationStatus: 'UNVERIFIED' | 'VERIFIED' | 'CORRECTED' | 'DISMISSED';
  correctedValue?: string | null;
  verifiedBy?: string | null;
  verifiedAt?: string | null;
}

export interface NLPClauseItem {
  clauseId: string;
  heading: string;
  clauseRef: string;
  text: string;
  predictedCategories: Array<{ category: string; confidence: number }>;
  languageCode: string;
  wordCount: number;
  obligationCount: number;
  ambiguityScore: number;
  riskSignals: string[];
  startOffset: number;
  endOffset: number;
}

export interface SemanticAnalysisResult {
  obligationsExtracted: Array<{
    clauseRef: string;
    obligor: string;
    modality: 'MANDATORY' | 'PROHIBITED' | 'PERMISSIVE' | 'CONDITIONAL';
    condition: string | null;
    deadline?: string | null;
    negated?: boolean;
    action: string;
    sourceQuote: string;
  }>;
  rightsGranted: Array<{
    clauseRef: string;
    holder: string;
    rightSummary: string;
    sourceQuote: string;
  }>;
  ambiguities: Array<{
    clauseRef: string;
    phrase: string;
    reason: string;
    sentence: string;
  }>;
  similarClausePairs: Array<{
    clauseA: string;
    clauseB: string;
    similarity: number;
    note: string;
  }>;
  contradictions: Array<{
    clauseA: string;
    clauseB: string;
    topic: string;
    severity: 'HIGH' | 'MEDIUM';
    explanation: string;
  }>;
  coreferences?: Array<{
    clauseRef: string;
    pronounOrTerm: string;
    referent: string;
  }>;
}

export interface NLPRiskItem {
  id: string;
  kind: 'POTENTIAL_CONTRACT_RISK' | 'LEGAL_OR_DRAFTING_DEFECT' | 'MISSING_PROTECTION';
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  title: string;
  description: string;
  clauseRef: string;
  sourceQuote: string;
  recommendation: string;
}

export interface ConsistencyCheckItem {
  id: string;
  checkType: 'DEFINED_TERM_UNUSED' | 'TERM_UNDEFINED_USE' | 'DATE_MISMATCH' | 'AMOUNT_MISMATCH' | 'CROSS_REF_BROKEN' | 'TERMINOLOGY_DRIFT';
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  title: string;
  details: string;
  clauseRefs: string[];
}

export interface NLPAnalysisRecord {
  id: string;
  contractId: string;
  ownerId: string;
  organizationId?: string;
  engine: 'python_fastapi_nlp' | 'hybrid_ts_nlp_fallback';
  engineVersion: string;
  languageDetection: LanguageDetectionResult;
  spellingIssues: SpellingIssue[];
  grammarIssues: GrammarIssue[];
  sentenceFormations: SentenceFormationSuggestion[];
  readability: ReadabilityProfile;
  entities: ExtractedEntityItem[];
  clauses: NLPClauseItem[];
  semantic: SemanticAnalysisResult;
  nlpRisks: NLPRiskItem[];
  missingClauses: Array<{ clauseName: string; importance: string; rationale: string }>;
  consistencyChecks: ConsistencyCheckItem[];
  limitations: string[];
  overallQualityScore: number;
  languageHealthScore: number;
  legalStructureScore: number;
  processingDurationMs: number;
  createdAt: string;
  updatedAt: string;
}

export interface TranslatedSegmentItem {
  segmentIndex: number;
  heading: string;
  sourceText: string;
  translatedText: string;
  sourceLanguage: string;
  targetLanguage: string;
}

export interface TranslationRecord {
  id: string;
  contractId: string;
  ownerId: string;
  sourceLanguage: string;
  targetLanguage: SupportedLanguageCode;
  scope: 'FULL_DOCUMENT' | 'CLAUSES' | 'SUMMARY' | 'ENTITIES' | 'SELECTION';
  sourceHash: string;
  translatedTitle: string;
  translatedSummary: string;
  alignedSegments: TranslatedSegmentItem[];
  disclaimers: string[];
  isTranslation: true;
  authoritativeLanguage: string;
  provider: ProviderId | 'DETERMINISTIC';
  model: string;
  createdAt: string;
  updatedAt: string;
}

export interface MessageCitation {
  contractId: string;
  contractName: string;
  clauseRef: string;
  pageNumber: number | null;
  quote: string;
  relevanceScore: number;
}

export interface ConversationRecord {
  id: string;
  userId: string;
  organizationId?: string;
  contractId: string | null;
  contractIds?: string[];
  contractName: string | null;
  title: string;
  responseLanguage: 'auto' | SupportedLanguageCode;
  pinned: boolean;
  messageCount: number;
  lastMessageAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessageRecord {
  id: string;
  conversationId: string;
  contractId: string | null;
  userId: string;
  role: 'user' | 'assistant';
  content: string;
  responseLanguage: SupportedLanguageCode;
  citations: MessageCitation[];
  suggestedFollowUps: string[];
  evidenceVerified: boolean;
  queryCategory?: string;
  provider?: ProviderId | null;
  model?: string | null;
  feedback?: 'HELPFUL' | 'NOT_HELPFUL' | null;
  feedbackNote?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface IndexedContractChunkRecord {
  id: string;
  contractId: string;
  ownerId: string;
  organizationId?: string;
  documentVersion: number;
  chunkIndex: number;
  section: string;
  heading: string;
  pageNumber: number | null;
  startOffset: number;
  endOffset: number;
  text: string;
  language: string;
  tokenEstimate: number;
  embedding: number[];
  embeddingModel: string;
  embeddingDims: number;
  createdAt: string;
  updatedAt: string;
}

export interface UserSessionRecord {
  id: string;
  userId: string;
  userAgent: string;
  ipAddress: string;
  lastActiveAt: string;
  revoked: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface LoginHistoryRecord {
  id: string;
  userId: string | null;
  email: string;
  status: 'SUCCESS' | 'FAILED';
  ipAddress: string;
  userAgent: string;
  reason: string;
  createdAt: string;
  updatedAt: string;
}

export interface NotificationRecord {
  id: string;
  userId: string;
  organizationId?: string;
  type: 'ANALYSIS' | 'NLP' | 'REVIEW' | 'SYSTEM' | 'SECURITY';
  title: string;
  message: string;
  link?: string | null;
  read: boolean;
  createdAt: string;
  updatedAt: string;
}

// ==================== SUBSCRIPTION, RAZORPAY BILLING (INR) & ENTITLEMENTS ====================

export type SubscriptionPlanCode = 'FREE' | 'MONTHLY' | 'YEARLY';

export type SubscriptionStatus =
  | 'ACTIVE'
  | 'CANCELLED'
  | 'EXPIRED'
  | 'PAST_DUE'
  | 'PENDING_PAYMENT';

export interface PlanEntitlementLimits {
  maxDocumentsPerMonth: number;
  maxAnalysesPerMonth: number;
  maxFileSizeMb: number;
  maxAssistantMessagesPerMonth: number;
  allowAdvancedNlp: boolean;
  allowMultilingualAnalysis: boolean;
  allowMultilingualTranslation: boolean;
  allowMultiContractAssistant: boolean;
  allowVerificationCenter: boolean;
  allowModelComparison: boolean;
  allowReportExport: boolean;
}

export interface PlanDefinition {
  code: SubscriptionPlanCode;
  name: string;
  tagline: string;
  currency: 'INR';
  priceInr: number;
  pricePaise: number;
  billingInterval: 'month' | 'year' | 'free';
  effectiveMonthlyInr: number;
  savingsPercent: number;
  savingsAmountInr: number;
  limits: PlanEntitlementLimits;
  features: string[];
}

export interface UserEntitlements {
  planCode: SubscriptionPlanCode;
  planName: string;
  status: SubscriptionStatus;
  isPaid: boolean;
  isExpired: boolean;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: string | null;
  limits: PlanEntitlementLimits;
  usage: {
    documentsThisMonth: number;
    analysesThisMonth: number;
    assistantMessagesThisMonth: number;
  };
  remaining: {
    documents: number;
    analyses: number;
    assistantMessages: number;
  };
}

export interface SubscriptionRecord {
  id: string;
  userId: string;
  organizationId?: string;
  planCode: SubscriptionPlanCode;
  planId?: SubscriptionPlanCode;
  planName?: string;
  billingInterval?: 'month' | 'year' | 'free';
  status: SubscriptionStatus;
  billingProvider: 'RAZORPAY' | 'INTERNAL';
  razorpayOrderId?: string | null;
  razorpayPaymentId?: string | null;
  razorpaySubscriptionId?: string | null;
  currency: 'INR';
  amount?: number;
  amountInr: number;
  amountPaise: number;
  currentPeriodStart: string;
  currentPeriodEnd: string | null;
  nextBillingDate?: string | null;
  cancelAtPeriodEnd: boolean;
  cancelledAt?: string | null;
  expiredAt?: string | null;
  usageLimits?: PlanEntitlementLimits;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentRecord {
  id: string;
  userId: string;
  subscriptionId: string;
  planCode: SubscriptionPlanCode;
  billingProvider: 'RAZORPAY';
  razorpayOrderId: string;
  razorpayPaymentId?: string | null;
  razorpaySignatureVerified: boolean;
  currency: 'INR';
  amountInr: number;
  amountPaise: number;
  status: 'CREATED' | 'CAPTURED' | 'FAILED' | 'REFUNDED';
  failureReason?: string | null;
  invoiceId?: string | null;
  paidAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface InvoiceRecord {
  id: string;
  invoiceNumber: string;
  userId: string;
  subscriptionId: string;
  paymentId: string;
  planCode: SubscriptionPlanCode;
  currency: 'INR';
  subtotalInr: number;
  taxInr: number;
  totalInr: number;
  status: 'PAID' | 'VOID';
  issuedAt: string;
  periodStart: string;
  periodEnd: string | null;
  billingName: string;
  billingEmail: string;
  createdAt: string;
  updatedAt: string;
}

export interface WebhookEventRecord {
  id: string;
  provider: 'RAZORPAY';
  eventKey: string;
  eventType: string;
  signatureVerified: boolean;
  processed: boolean;
  status: 'PROCESSED' | 'IGNORED' | 'FAILED';
  payloadSummary: string;
  processedAt: string;
  createdAt: string;
  updatedAt: string;
}




