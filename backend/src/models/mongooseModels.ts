import mongoose, { Schema } from 'mongoose';

// 1. User
const UserSchema = new Schema(
  {
    _id: { type: String, required: true },
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: ['LEGAL_REVIEWER', 'USER'], default: 'USER', index: true },
    themePreference: { type: String, enum: ['light', 'dark', 'system'], default: 'system' },
    notificationsEnabled: { type: Boolean, default: true },
    defaultRoutingPolicy: {
      type: String,
      enum: ['balanced', 'accuracy_optimized', 'cost_optimized', 'privacy_optimized'],
      default: 'balanced',
    },
    defaultAiMode: { type: String, enum: ['auto', 'manual'], default: 'auto' },
    monthlyBudgetUsd: { type: Number, default: 50, min: 0 },
  },
  { timestamps: true }
);

// 2. Document
const DocumentSchema = new Schema(
  {
    _id: { type: String, required: true },
    ownerId: { type: String, required: true, index: true },
    ownerName: { type: String, required: true },
    originalName: { type: String, required: true },
    storedName: { type: String, required: true },
    mimeType: { type: String, required: true },
    extension: { type: String, enum: ['pdf', 'docx', 'txt'], required: true },
    inputType: { type: String, enum: ['upload', 'text'], default: 'upload', index: true },
    sizeBytes: { type: Number, required: true },
    sha256: { type: String, required: true, index: true },
    category: { type: String, required: true },
    extractedText: { type: String, required: true },
    pageCount: { type: Number, required: true },
    pages: { type: Schema.Types.Mixed, default: [] },
    chunks: { type: Schema.Types.Mixed, default: [] },
    wordCount: { type: Number, required: true },
    status: { type: String, enum: ['UPLOADED', 'PROCESSING', 'ANALYZED', 'FAILED'], default: 'UPLOADED', index: true },
  },
  { timestamps: true }
);
DocumentSchema.index({ ownerId: 1, createdAt: -1 });

// 3. ContractAnalysis
const ContractAnalysisSchema = new Schema(
  {
    _id: { type: String, required: true },
    documentId: { type: String, required: true, index: true },
    ownerId: { type: String, required: true, index: true },
    workflowId: { type: String, required: true },
    status: {
      type: String,
      enum: [
        'PENDING',
        'RUNNING',
        'COMPLETED',
        'PARTIAL',
        'FAILED',
        'AWAITING_BUDGET_AUTHORIZATION',
        'AWAITING_CLARIFICATION',
      ],
      required: true,
      index: true,
    },
    routingPolicy: { type: String, required: true },
    selectionMode: { type: String, required: true },
    routingMode: { type: String, enum: ['AUTO', 'MANUAL'], default: 'AUTO', index: true },
    routingLevel: { type: String, enum: ['LOW', 'MEDIUM', 'HIGH'], default: 'LOW', index: true },
    complexityLevel: { type: String, enum: ['LOW', 'MEDIUM', 'HIGH'], default: 'LOW' },
    complexityScore: { type: Number, default: 0, index: true },
    routingDecisionId: { type: String, default: null },
    preRoutingSummary: { type: Schema.Types.Mixed, default: null },
    recommendedProvider: { type: String, default: null },
    recommendedModel: { type: String, default: null },
    selectedPrimaryProvider: { type: String, default: null },
    selectedPrimaryModel: { type: String, default: null },
    userSelectedProvider: { type: String, default: null },
    userSelectedModel: { type: String, default: null },
    fallbackProvider: { type: String, default: null },
    fallbackModel: { type: String, default: null },
    actualAnalysisProvider: { type: String, default: null },
    actualAnalysisModel: { type: String, default: null },
    primaryExecutionStatus: { type: String, default: 'PENDING' },
    primaryFailureReason: { type: String, default: null },
    fallbackAttempted: { type: Boolean, default: false },
    fallbackExecutionStatus: { type: String, default: 'NOT_ATTEMPTED' },
    fallbackFailureReason: { type: String, default: null },
    routingReason: { type: String, default: null },
    routingTimestamp: { type: String, default: null },
    manualOverrideWarning: { type: String, default: null },
    primaryProvider: { type: String, default: null, index: true },
    primaryModel: { type: String, default: null },
    verifierProvider: { type: String, default: null },
    verifierModel: { type: String, default: null },
    adjudicatorProvider: { type: String, default: null },
    adjudicatorModel: { type: String, default: null },
    independentVerificationAvailable: { type: Boolean, default: false },
    verificationTriggered: { type: Boolean, default: false },
    verificationTriggerReasons: { type: [String], default: [] },
    verificationNotice: { type: String, required: true },
    legalDisclaimer: { type: String, required: true },
    overviewSummary: { type: String, default: null },
    extractedMetadata: { type: Schema.Types.Mixed, default: null },
    clauses: { type: Schema.Types.Mixed, default: [] },
    findings: { type: Schema.Types.Mixed, default: [] },
    obligations: { type: Schema.Types.Mixed, default: [] },
    missingClauses: { type: Schema.Types.Mixed, default: [] },
    crossClauseConflicts: { type: Schema.Types.Mixed, default: [] },
    ambiguousProvisions: { type: Schema.Types.Mixed, default: [] },
    domainAnalyses: { type: Schema.Types.Mixed, default: null },
    recommendedAmendments: { type: Schema.Types.Mixed, default: [] },
    riskScoring: { type: Schema.Types.Mixed, required: true },
    chunkProgress: { type: Schema.Types.Mixed, required: true },
    executionDurationMs: { type: Number, default: null },
    tokenUsageSummary: { type: Schema.Types.Mixed, default: null },
    fallbackUsed: { type: Boolean, default: false },
    fallbackDetails: { type: Schema.Types.Mixed, default: null },
    clarificationRequest: { type: Schema.Types.Mixed, default: null },
    errorCode: { type: String, default: null },
    errorMessage: { type: String, default: null },
    budgetCheck: { type: Schema.Types.Mixed, default: null },
  },
  { timestamps: true }
);
ContractAnalysisSchema.index({ ownerId: 1, createdAt: -1 });
ContractAnalysisSchema.index({ ownerId: 1, routingLevel: 1 });

// 4. AIWorkflow
const AIWorkflowSchema = new Schema(
  {
    _id: { type: String, required: true },
    analysisId: { type: String, required: true, index: true },
    documentId: { type: String, required: true },
    ownerId: { type: String, required: true, index: true },
    currentStage: { type: String, required: true },
    overallStatus: { type: String, required: true },
    executionPattern: { type: String, default: 'combined' },
    stages: { type: Schema.Types.Mixed, default: [] },
    orchestrationNodes: { type: Schema.Types.Mixed, default: [] },
    conditionalTraces: { type: Schema.Types.Mixed, default: [] },
    clarificationRequest: { type: Schema.Types.Mixed, default: null },
    metrics: { type: Schema.Types.Mixed, default: null },
    routingDecision: { type: Schema.Types.Mixed, default: null },
  },
  { timestamps: true }
);

// 5. AIExecution
const AIExecutionSchema = new Schema(
  {
    _id: { type: String, required: true },
    workflowId: { type: String, index: true },
    analysisId: { type: String, index: true },
    provider: { type: String, required: true, index: true },
    model: { type: String, required: true },
    operation: { type: String, required: true },
    role: { type: String, enum: ['PRIMARY', 'VERIFIER', 'ADJUDICATOR', 'COMPARE', 'EVAL'], required: true },
    status: { type: String, enum: ['SUCCESS', 'FAILED', 'TIMEOUT', 'VALIDATION_FAILED'], required: true },
    latencyMs: { type: Number, required: true },
    inputTokens: { type: Number, default: null },
    outputTokens: { type: Number, default: null },
    totalTokens: { type: Number, default: null },
    estimatedCostUsd: { type: Number, default: null },
    retryCount: { type: Number, default: 0 },
    errorCode: { type: String, default: null },
    errorMessage: { type: String, default: null },
    isEvaluation: { type: Boolean, default: false },
  },
  { timestamps: true }
);

// 6. VerificationResult
const VerificationResultSchema = new Schema(
  {
    _id: { type: String, required: true },
    analysisId: { type: String, required: true, unique: true, index: true },
    documentId: { type: String, required: true },
    primaryProvider: { type: String, default: null },
    primaryModel: { type: String, default: null },
    verifierProvider: { type: String, default: null },
    verifierModel: { type: String, default: null },
    adjudicatorProvider: { type: String, default: null },
    adjudicatorModel: { type: String, default: null },
    independentVerificationAvailable: { type: Boolean, required: true },
    notice: { type: String, required: true },
    legalWarning: { type: String, required: true },
    agreementPercentage: { type: Number, default: null },
    counts: { type: Schema.Types.Mixed, required: true },
    disputes: { type: Schema.Types.Mixed, default: [] },
  },
  { timestamps: true }
);

// 7. Review
const ReviewSchema = new Schema(
  {
    _id: { type: String, required: true },
    analysisId: { type: String, required: true, index: true },
    findingId: { type: String, required: true, index: true },
    documentId: { type: String, required: true },
    documentOwnerId: { type: String, required: true },
    reviewerId: { type: String, required: true, index: true },
    reviewerName: { type: String, required: true },
    decision: { type: String, required: true },
    previousSeverity: { type: String, required: true },
    newSeverity: { type: String, required: true },
    comment: { type: String, required: true },
    justification: { type: String, required: true },
    humanConfirmed: { type: Boolean, required: true },
  },
  { timestamps: true }
);

// 8. Report
const ReportSchema = new Schema(
  {
    _id: { type: String, required: true },
    analysisId: { type: String, required: true, index: true },
    documentId: { type: String, required: true },
    ownerId: { type: String, required: true, index: true },
    reportType: { type: String, required: true },
    title: { type: String, required: true },
    payload: { type: Schema.Types.Mixed, required: true },
  },
  { timestamps: true }
);

// 9. Usage
const UsageSchema = new Schema(
  {
    _id: { type: String, required: true },
    userId: { type: String, required: true, index: true },
    analysisId: { type: String, default: null, index: true },
    provider: { type: String, required: true, index: true },
    model: { type: String, required: true },
    operation: { type: String, required: true },
    usageCategory: {
      type: String,
      enum: [
        'PRIMARY_ANALYSIS',
        'INDEPENDENT_VERIFICATION',
        'THIRD_MODEL_VERIFICATION',
        'DOCUMENT_PROCESSING',
        'EVALUATION',
        'COMPARISON',
      ],
      default: 'PRIMARY_ANALYSIS',
      index: true,
    },
    inputTokens: { type: Number, default: null },
    outputTokens: { type: Number, default: null },
    totalTokens: { type: Number, default: null },
    estimatedTokens: { type: Number, required: true },
    tokenSource: { type: String, enum: ['REPORTED', 'UNKNOWN'], required: true },
    estimatedCostUsd: { type: Number, default: null },
    reportedCostUsd: { type: Number, default: null },
    actualCostUsd: { type: Number, default: null },
    costSource: { type: String, enum: ['ACTUAL', 'ESTIMATED', 'UNKNOWN'], default: 'ESTIMATED' },
    fallbackUsed: { type: Boolean, default: false },
    pricingVersion: { type: String, required: true },
  },
  { timestamps: true }
);
UsageSchema.index({ userId: 1, usageCategory: 1, createdAt: -1 });

// 10. AuditLog
const AuditLogSchema = new Schema(
  {
    _id: { type: String, required: true },
    actorId: { type: String, default: null, index: true },
    actorEmail: { type: String, default: null },
    actorRole: { type: String, required: true },
    action: { type: String, required: true, index: true },
    resourceType: { type: String, required: true },
    resourceId: { type: String, default: null },
    status: { type: String, enum: ['SUCCESS', 'DENIED', 'FAILED'], required: true },
    details: { type: String, required: true },
    ipAddress: { type: String, default: '' },
  },
  { timestamps: true }
);

// 11. EvaluationRun
const EvaluationRunSchema = new Schema(
  {
    _id: { type: String, required: true },
    runByUserId: { type: String, required: true },
    scenarios: { type: Schema.Types.Mixed, default: [] },
    summary: { type: Schema.Types.Mixed, required: true },
  },
  { timestamps: true }
);

// 12. ModelComparison
const ModelComparisonSchema = new Schema(
  {
    _id: { type: String, required: true },
    userId: { type: String, required: true, index: true },
    promptExcerpt: { type: String, required: true },
    results: { type: Schema.Types.Mixed, default: [] },
  },
  { timestamps: true }
);

// 13. PromptVersion
const PromptVersionSchema = new Schema(
  {
    _id: { type: String, required: true },
    promptKey: { type: String, required: true, index: true },
    version: { type: String, required: true },
    sha256: { type: String, required: true },
    systemTemplate: { type: String, required: true },
  },
  { timestamps: true }
);

// 14. CacheEntry
const CacheEntrySchema = new Schema(
  {
    _id: { type: String, required: true },
    cacheKey: { type: String, required: true, unique: true, index: true },
    value: { type: Schema.Types.Mixed, required: true },
    expiresAt: { type: Date, required: true, index: true },
  },
  { timestamps: true }
);

// 15. DisagreementRecord
const DisagreementSchema = new Schema(
  {
    _id: { type: String, required: true },
    analysisId: { type: String, required: true, index: true },
    documentId: { type: String, required: true, index: true },
    findingId: { type: String, required: true, index: true },
    title: { type: String, required: true },
    clauseReference: { type: String, required: true },
    sourceQuote: { type: String, required: true },
    verificationStatus: { type: String, required: true },
    primaryOutput: { type: Schema.Types.Mixed, required: true },
    secondaryOutput: { type: Schema.Types.Mixed, required: true },
    thirdModelOutput: { type: Schema.Types.Mixed, default: null },
    fieldDifferences: { type: Schema.Types.Mixed, default: [] },
    resolutionStatus: { type: String, default: 'OPEN', index: true },
    resolvedBy: { type: String, default: null },
    resolutionNotes: { type: String, default: null },
    finalSeverity: { type: String, default: null },
    finalExplanation: { type: String, default: null },
    finalRecommendation: { type: String, default: null },
    resolvedAt: { type: String, default: null },
  },
  { timestamps: true }
);

// 16. RoutingDecision
const RoutingDecisionSchema = new Schema(
  {
    _id: { type: String, required: true },
    contractId: { type: String, required: true, index: true },
    analysisId: { type: String, required: true, index: true },
    userId: { type: String, required: true, index: true },
    inputType: { type: String, enum: ['upload', 'text'], default: 'upload' },
    contractType: { type: String, default: 'MSA' },
    routingMode: { type: String, enum: ['AUTO', 'MANUAL'], default: 'AUTO' },
    inputTokens: { type: Number, required: true },
    totalRequiredTokens: { type: Number, required: true },
    clauseCount: { type: Number, required: true },
    riskCount: { type: Number, required: true },
    criticalRiskCount: { type: Number, required: true },
    clauseComplexity: { type: String, enum: ['LOW', 'MEDIUM', 'HIGH'], required: true },
    tokenScore: { type: Number, default: 0 },
    clauseScore: { type: Number, default: 0 },
    riskScore: { type: Number, default: 0 },
    dependencyScore: { type: Number, required: true },
    complexityScore: { type: Number, required: true, index: true },
    complexityLevel: { type: String, enum: ['LOW', 'MEDIUM', 'HIGH'], default: 'LOW' },
    routingLevel: { type: String, enum: ['LOW', 'MEDIUM', 'HIGH'], required: true, index: true },
    recommendedProvider: { type: String, default: null },
    recommendedModel: { type: String, default: null },
    selectedPrimaryProvider: { type: String, default: null },
    selectedPrimaryModel: { type: String, default: null },
    selectedProvider: { type: String, default: null, index: true },
    selectedModel: { type: String, default: null },
    userSelectedProvider: { type: String, default: null },
    userSelectedModel: { type: String, default: null },
    fallbackProvider: { type: String, default: null },
    fallbackModel: { type: String, default: null },
    actualAnalysisProvider: { type: String, default: null },
    actualAnalysisModel: { type: String, default: null },
    primaryExecutionStatus: { type: String, default: 'NOT_STARTED' },
    primaryFailureReason: { type: String, default: null },
    fallbackAttempted: { type: Boolean, default: false },
    fallbackExecutionStatus: { type: String, default: 'NOT_NEEDED' },
    fallbackFailureReason: { type: String, default: null },
    manualOverrideWarning: { type: String, default: null },
    routingReason: { type: String, default: null },
    routingTimestamp: { type: String, default: null },
    selectionExplanation: { type: String, required: true },
    routingPolicyVersion: { type: String, default: '2026-12-two-model-v4' },
    escalationTriggered: { type: Boolean, default: false },
    escalationReasons: { type: [String], default: [] },
    executionDurationMs: { type: Number, default: 0 },
    status: { type: String, default: 'PENDING', index: true },
    fallbackUsed: { type: Boolean, default: false },
    fallbackDetails: { type: Schema.Types.Mixed, default: null },
    requiresChunking: { type: Boolean, default: false },
    plannedChunks: { type: Number, default: 1 },
  },
  { timestamps: true }
);
RoutingDecisionSchema.index({ userId: 1, createdAt: -1 });
RoutingDecisionSchema.index({ userId: 1, routingLevel: 1 });

// 17. PricingConfig
const PricingConfigSchema = new Schema(
  {
    _id: { type: String, required: true },
    provider: { type: String, required: true, index: true },
    modelId: { type: String, required: true, index: true },
    displayName: { type: String, required: true },
    routingLevel: { type: String, enum: ['LOW', 'MEDIUM', 'HIGH'], default: null },
    pricingKnown: { type: Boolean, default: true },
    inputCostPer1MTokensUsd: { type: Number, default: null },
    outputCostPer1MTokensUsd: { type: Number, default: null },
    notes: { type: String, default: '' },
    updatedBy: { type: String, default: null },
  },
  { timestamps: true }
);
PricingConfigSchema.index({ provider: 1, modelId: 1 }, { unique: true });

export const MongooseModels = {
  User: mongoose.models.User || mongoose.model('User', UserSchema),
  Document: mongoose.models.Document || mongoose.model('Document', DocumentSchema),
  ContractAnalysis:
    mongoose.models.ContractAnalysis || mongoose.model('ContractAnalysis', ContractAnalysisSchema),
  AIWorkflow: mongoose.models.AIWorkflow || mongoose.model('AIWorkflow', AIWorkflowSchema),
  AIExecution: mongoose.models.AIExecution || mongoose.model('AIExecution', AIExecutionSchema),
  VerificationResult:
    mongoose.models.VerificationResult || mongoose.model('VerificationResult', VerificationResultSchema),
  Disagreement: mongoose.models.Disagreement || mongoose.model('Disagreement', DisagreementSchema),
  Review: mongoose.models.Review || mongoose.model('Review', ReviewSchema),
  Report: mongoose.models.Report || mongoose.model('Report', ReportSchema),
  Usage: mongoose.models.Usage || mongoose.model('Usage', UsageSchema),
  AuditLog: mongoose.models.AuditLog || mongoose.model('AuditLog', AuditLogSchema),
  EvaluationRun: mongoose.models.EvaluationRun || mongoose.model('EvaluationRun', EvaluationRunSchema),
  ModelComparison:
    mongoose.models.ModelComparison || mongoose.model('ModelComparison', ModelComparisonSchema),
  PromptVersion: mongoose.models.PromptVersion || mongoose.model('PromptVersion', PromptVersionSchema),
  CacheEntry: mongoose.models.CacheEntry || mongoose.model('CacheEntry', CacheEntrySchema),
  RoutingDecision:
    mongoose.models.RoutingDecision || mongoose.model('RoutingDecision', RoutingDecisionSchema),
  PricingConfig:
    mongoose.models.PricingConfig || mongoose.model('PricingConfig', PricingConfigSchema),
};
