import mongoose, { Schema } from 'mongoose';

// 1. User
const UserSchema = new Schema(
  {
    _id: { type: String, required: true },
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    passwordHash: { type: String, required: true },
    role: {
      type: String,
      enum: [
        'STANDARD_USER',
        'LEGAL_REVIEWER',
        'ORGANIZATION_ADMIN',
        'SUPER_ADMIN',
        'ORG_ADMIN',
        'MANAGER_REVIEWER',
        'ANALYST',
        'READ_ONLY_REVIEWER',
        'USER',
      ],
      default: 'STANDARD_USER',
      index: true,
    },
    organizationId: { type: String, default: 'org-default', index: true },
    organizationName: { type: String, default: 'ContractGuard Enterprise' },
    status: { type: String, enum: ['ACTIVE', 'SUSPENDED'], default: 'ACTIVE', index: true },
    avatarUrl: { type: String, default: null },
    themePreference: { type: String, enum: ['light', 'dark', 'system'], default: 'system' },
    uiLanguage: { type: String, default: 'en' },
    contractAnalysisLanguage: { type: String, default: 'auto' },
    assistantResponseLanguage: { type: String, default: 'auto' },
    appearanceDensity: { type: String, enum: ['comfortable', 'compact'], default: 'comfortable' },
    fontSize: { type: String, enum: ['sm', 'md', 'lg'], default: 'md' },
    accentColor: { type: String, enum: ['teal', 'navy', 'emerald', 'indigo'], default: 'teal' },
    sidebarCollapsed: { type: Boolean, default: false },
    aiDetailLevel: { type: String, enum: ['concise', 'standard', 'comprehensive'], default: 'standard' },
    analysisDepth: { type: String, enum: ['fast', 'balanced', 'deep'], default: 'balanced' },
    autoVerification: { type: Boolean, default: true },
    retentionDays: { type: Number, default: 365 },
    notificationsEnabled: { type: Boolean, default: true },
    defaultRoutingPolicy: {
      type: String,
      enum: ['balanced', 'accuracy_optimized', 'cost_optimized', 'privacy_optimized'],
      default: 'balanced',
    },
    defaultAiMode: { type: String, enum: ['auto', 'manual'], default: 'auto' },
    monthlyBudgetUsd: { type: Number, default: 50, min: 0 },
    emailVerified: { type: Boolean, default: false },
    emailVerificationTokenHash: { type: String, default: null },
    emailVerificationExpiresAt: { type: Date, default: null },
    emailVerificationSentAt: { type: String, default: null },
    subscriptionPlan: { type: String, enum: ['FREE', 'MONTHLY', 'YEARLY'], default: 'FREE' },
    subscriptionStatus: {
      type: String,
      enum: ['ACTIVE', 'CANCELLED', 'EXPIRED', 'PAST_DUE', 'PENDING_PAYMENT'],
      default: 'ACTIVE',
    },
  },
  { timestamps: true }
);

// 2. Document
const DocumentSchema = new Schema(
  {
    _id: { type: String, required: true },
    ownerId: { type: String, required: true, index: true },
    ownerName: { type: String, required: true },
    organizationId: { type: String, default: 'org-default', index: true },
    originalName: { type: String, required: true },
    storedName: { type: String, required: true },
    mimeType: { type: String, required: true },
    extension: { type: String, enum: ['pdf', 'docx', 'doc', 'txt'], required: true },
    inputType: { type: String, enum: ['upload', 'text'], default: 'upload', index: true },
    sizeBytes: { type: Number, required: true },
    sha256: { type: String, required: true, index: true },
    category: { type: String, required: true },
    extractedText: { type: String, required: true },
    pageCount: { type: Number, required: true },
    pages: { type: Schema.Types.Mixed, default: [] },
    chunks: { type: Schema.Types.Mixed, default: [] },
    wordCount: { type: Number, required: true },
    primaryLanguage: { type: String, default: 'en', index: true },
    languageConfidence: { type: Number, default: 1 },
    languageDistribution: { type: Schema.Types.Mixed, default: [] },
    isMixedLanguage: { type: Boolean, default: false },
    ocrUsed: { type: Boolean, default: false },
    currentVersion: { type: Number, default: 1 },
    tags: { type: [String], default: [] },
    assignedReviewerIds: { type: [String], default: [] },
    archivedAt: { type: String, default: null },
    duplicateOfDocumentId: { type: String, default: null },
    status: { type: String, enum: ['UPLOADED', 'PROCESSING', 'ANALYZED', 'FAILED', 'ARCHIVED'], default: 'UPLOADED', index: true },
  },
  { timestamps: true }
);
DocumentSchema.index({ ownerId: 1, createdAt: -1 });
DocumentSchema.index({ organizationId: 1, createdAt: -1 });

// 3. ContractAnalysis
const ContractAnalysisSchema = new Schema(
  {
    _id: { type: String, required: true },
    documentId: { type: String, required: true, index: true },
    ownerId: { type: String, required: true, index: true },
    organizationId: { type: String, default: 'org-default', index: true },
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
    documentTypeDetected: { type: Schema.Types.Mixed, default: null },
    completenessReport: { type: Schema.Types.Mixed, default: null },
    fieldProvenance: { type: Schema.Types.Mixed, default: [] },
    humanReviewRecommended: { type: Boolean, default: false },
    humanReviewReasons: { type: [String], default: [] },
    sourceLanguage: { type: String, default: 'en' },
    analysisOutputLanguage: { type: String, default: 'auto' },
    languageCapabilitiesNote: { type: String, default: null },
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
    userId: { type: String, default: null, index: true },
    organizationId: { type: String, default: 'org-default', index: true },
    contractId: { type: String, default: null, index: true },
    contractVersionId: { type: Schema.Types.Mixed, default: null },
    conversationId: { type: String, default: null, index: true },
    parentExecutionId: { type: String, default: null, index: true },
    workflowId: { type: String, index: true },
    analysisId: { type: String, index: true },
    provider: { type: String, required: true, index: true },
    model: { type: String, required: true },
    requestedProvider: { type: String, default: null },
    requestedModel: { type: String, default: null },
    operation: { type: String, required: true },
    role: { type: String, enum: ['PRIMARY', 'VERIFIER', 'ADJUDICATOR', 'COMPARE', 'EVAL'], required: true },
    status: { type: String, enum: ['SUCCESS', 'FAILED', 'TIMEOUT', 'VALIDATION_FAILED'], required: true },
    latencyMs: { type: Number, required: true },
    inputTokens: { type: Number, default: null },
    outputTokens: { type: Number, default: null },
    totalTokens: { type: Number, default: null },
    estimatedCostUsd: { type: Number, default: null },
    retryCount: { type: Number, default: 0 },
    fallbackUsed: { type: Boolean, default: false },
    errorCode: { type: String, default: null },
    errorMessage: { type: String, default: null },
    isEvaluation: { type: Boolean, default: false },
  },
  { timestamps: true }
);
AIExecutionSchema.index({ contractId: 1, createdAt: -1 });
AIExecutionSchema.index({ analysisId: 1, createdAt: -1 });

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
    reviewerRole: { type: String, default: 'MANAGER_REVIEWER' },
    decision: { type: String, required: true },
    previousStatus: { type: String, default: 'PENDING_REVIEW' },
    newStatus: { type: String, default: 'APPROVED' },
    previousSeverity: { type: String, required: true },
    newSeverity: { type: String, required: true },
    assignedReviewerId: { type: String, default: null },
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
    analysisId: { type: String, default: null, index: true },
    documentId: { type: String, default: null, index: true },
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
    organizationId: { type: String, default: 'org-default', index: true },
    contractId: { type: String, default: null, index: true },
    contractVersionId: { type: Schema.Types.Mixed, default: null },
    analysisId: { type: String, default: null, index: true },
    conversationId: { type: String, default: null, index: true },
    executionId: { type: String, default: null, index: true },
    parentExecutionId: { type: String, default: null, index: true },
    provider: { type: String, required: true, index: true },
    model: { type: String, required: true },
    requestedProvider: { type: String, default: null },
    requestedModel: { type: String, default: null },
    actualProvider: { type: String, default: null },
    actualModel: { type: String, default: null },
    operation: { type: String, required: true },
    usageCategory: {
      type: String,
      enum: [
        'PRIMARY_ANALYSIS',
        'INDEPENDENT_VERIFICATION',
        'THIRD_MODEL_VERIFICATION',
        'DOCUMENT_PROCESSING',
        'TRANSLATION',
        'EVALUATION',
        'COMPARISON',
        'ASSISTANT_CHAT',
      ],
      default: 'PRIMARY_ANALYSIS',
      index: true,
    },
    status: { type: String, enum: ['SUCCESS', 'FAILED', 'TIMEOUT', 'VALIDATION_FAILED'], default: 'SUCCESS', index: true },
    latencyMs: { type: Number, default: null },
    inputTokens: { type: Number, default: null },
    outputTokens: { type: Number, default: null },
    totalTokens: { type: Number, default: null },
    estimatedTokens: { type: Number, required: true },
    tokenSource: { type: String, enum: ['REPORTED', 'ESTIMATED', 'UNKNOWN'], required: true },
    estimatedCostUsd: { type: Number, default: null },
    reportedCostUsd: { type: Number, default: null },
    actualCostUsd: { type: Number, default: null },
    estimatedCostInr: { type: Number, default: null },
    actualCostInr: { type: Number, default: null },
    currency: { type: String, enum: ['USD', 'INR'], default: 'USD' },
    costSource: { type: String, enum: ['ACTUAL', 'ESTIMATED', 'UNKNOWN'], default: 'ESTIMATED' },
    fallbackUsed: { type: Boolean, default: false },
    isEvaluation: { type: Boolean, default: false },
    pricingVersion: { type: String, required: true },
    pricingSnapshot: { type: Schema.Types.Mixed, default: null },
    errorCode: { type: String, default: null },
    errorMessage: { type: String, default: null },
  },
  { timestamps: true }
);
UsageSchema.index({ userId: 1, usageCategory: 1, createdAt: -1 });
UsageSchema.index({ organizationId: 1, createdAt: -1 });
UsageSchema.index({ contractId: 1, createdAt: -1 });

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

// 18. Organization
const OrganizationSchema = new Schema(
  {
    _id: { type: String, required: true },
    name: { type: String, required: true, trim: true },
    slug: { type: String, required: true, unique: true, index: true },
    plan: { type: String, enum: ['FREE', 'TEAM', 'ENTERPRISE'], default: 'ENTERPRISE' },
    defaultLanguage: { type: String, default: 'en' },
    retentionDays: { type: Number, default: 365 },
  },
  { timestamps: true }
);

// 19. ContractVersion
const ContractVersionSchema = new Schema(
  {
    _id: { type: String, required: true },
    contractId: { type: String, required: true, index: true },
    ownerId: { type: String, required: true, index: true },
    versionNumber: { type: Number, required: true },
    sha256: { type: String, required: true },
    originalName: { type: String, required: true },
    wordCount: { type: Number, required: true },
    pageCount: { type: Number, required: true },
    changeNote: { type: String, default: 'Initial version' },
    extractedText: { type: String, required: true },
  },
  { timestamps: true }
);
ContractVersionSchema.index({ contractId: 1, versionNumber: -1 });

// 20. NLPAnalysis
const NLPAnalysisSchema = new Schema(
  {
    _id: { type: String, required: true },
    contractId: { type: String, required: true, index: true },
    ownerId: { type: String, required: true, index: true },
    organizationId: { type: String, default: 'org-default', index: true },
    engine: { type: String, required: true },
    engineVersion: { type: String, required: true },
    languageDetection: { type: Schema.Types.Mixed, required: true },
    spellingIssues: { type: Schema.Types.Mixed, default: [] },
    grammarIssues: { type: Schema.Types.Mixed, default: [] },
    sentenceFormations: { type: Schema.Types.Mixed, default: [] },
    readability: { type: Schema.Types.Mixed, required: true },
    entities: { type: Schema.Types.Mixed, default: [] },
    clauses: { type: Schema.Types.Mixed, default: [] },
    semantic: { type: Schema.Types.Mixed, default: {} },
    nlpRisks: { type: Schema.Types.Mixed, default: [] },
    missingClauses: { type: Schema.Types.Mixed, default: [] },
    consistencyChecks: { type: Schema.Types.Mixed, default: [] },
    limitations: { type: [String], default: [] },
    overallQualityScore: { type: Number, required: true },
    languageHealthScore: { type: Number, required: true },
    legalStructureScore: { type: Number, required: true },
    processingDurationMs: { type: Number, default: 0 },
  },
  { timestamps: true }
);

// 21. Translation
const TranslationSchema = new Schema(
  {
    _id: { type: String, required: true },
    contractId: { type: String, required: true, index: true },
    ownerId: { type: String, required: true, index: true },
    sourceLanguage: { type: String, required: true },
    targetLanguage: { type: String, required: true, index: true },
    scope: { type: String, required: true },
    sourceHash: { type: String, required: true, index: true },
    translatedTitle: { type: String, default: '' },
    translatedSummary: { type: String, default: '' },
    alignedSegments: { type: Schema.Types.Mixed, default: [] },
    disclaimers: { type: [String], default: [] },
    isTranslation: { type: Boolean, default: true },
    authoritativeLanguage: { type: String, required: true },
    provider: { type: String, required: true },
    model: { type: String, required: true },
  },
  { timestamps: true }
);

// 22. Conversation
const ConversationSchema = new Schema(
  {
    _id: { type: String, required: true },
    userId: { type: String, required: true, index: true },
    organizationId: { type: String, default: 'org-default', index: true },
    contractId: { type: String, default: null, index: true },
    contractIds: { type: [String], default: [] },
    contractName: { type: String, default: null },
    title: { type: String, required: true },
    responseLanguage: { type: String, default: 'auto' },
    pinned: { type: Boolean, default: false },
    messageCount: { type: Number, default: 0 },
    lastMessageAt: { type: String, required: true },
  },
  { timestamps: true }
);
ConversationSchema.index({ userId: 1, lastMessageAt: -1 });

// 23. ChatMessage
const ChatMessageSchema = new Schema(
  {
    _id: { type: String, required: true },
    conversationId: { type: String, required: true, index: true },
    contractId: { type: String, default: null, index: true },
    userId: { type: String, required: true, index: true },
    role: { type: String, enum: ['user', 'assistant'], required: true },
    content: { type: String, required: true },
    responseLanguage: { type: String, default: 'en' },
    citations: { type: Schema.Types.Mixed, default: [] },
    suggestedFollowUps: { type: [String], default: [] },
    evidenceVerified: { type: Boolean, default: false },
    provider: { type: String, default: null },
    model: { type: String, default: null },
    feedback: { type: String, enum: ['HELPFUL', 'NOT_HELPFUL', null], default: null },
    feedbackNote: { type: String, default: null },
  },
  { timestamps: true }
);

// 24. IndexedChunk (RAG / Vector Search)
const IndexedChunkSchema = new Schema(
  {
    _id: { type: String, required: true },
    contractId: { type: String, required: true, index: true },
    ownerId: { type: String, required: true, index: true },
    organizationId: { type: String, default: 'org-default', index: true },
    documentVersion: { type: Number, default: 1 },
    chunkIndex: { type: Number, required: true },
    section: { type: String, default: 'General' },
    heading: { type: String, default: 'Clause' },
    pageNumber: { type: Number, default: null },
    startOffset: { type: Number, default: 0 },
    endOffset: { type: Number, default: 0 },
    text: { type: String, required: true },
    language: { type: String, default: 'en' },
    tokenEstimate: { type: Number, default: 0 },
    embedding: { type: [Number], default: [] },
    embeddingModel: { type: String, default: 'gemini-embedding-2' },
    embeddingDims: { type: Number, default: 0 },
  },
  { timestamps: true }
);

// 25. UserSession
const UserSessionSchema = new Schema(
  {
    _id: { type: String, required: true },
    userId: { type: String, required: true, index: true },
    userAgent: { type: String, default: '' },
    ipAddress: { type: String, default: '' },
    lastActiveAt: { type: String, required: true },
    revoked: { type: Boolean, default: false },
  },
  { timestamps: true }
);

// 26. LoginHistory
const LoginHistorySchema = new Schema(
  {
    _id: { type: String, required: true },
    userId: { type: String, default: null, index: true },
    email: { type: String, required: true, index: true },
    status: { type: String, enum: ['SUCCESS', 'FAILED'], required: true },
    ipAddress: { type: String, default: '' },
    userAgent: { type: String, default: '' },
    reason: { type: String, default: '' },
  },
  { timestamps: true }
);

// 27. Notification
const NotificationSchema = new Schema(
  {
    _id: { type: String, required: true },
    userId: { type: String, required: true, index: true },
    organizationId: { type: String, default: 'org-default' },
    type: { type: String, enum: ['ANALYSIS', 'NLP', 'REVIEW', 'SYSTEM', 'SECURITY'], default: 'SYSTEM' },
    title: { type: String, required: true },
    message: { type: String, required: true },
    link: { type: String, default: null },
    read: { type: Boolean, default: false, index: true },
  },
  { timestamps: true }
);

// 28. Subscription
const SubscriptionSchema = new Schema(
  {
    _id: { type: String, required: true },
    userId: { type: String, required: true, index: true },
    organizationId: { type: String, default: 'org-default', index: true },
    planCode: { type: String, enum: ['FREE', 'MONTHLY', 'YEARLY'], required: true, index: true },
    status: {
      type: String,
      enum: ['ACTIVE', 'CANCELLED', 'EXPIRED', 'PAST_DUE', 'PENDING_PAYMENT'],
      required: true,
      index: true,
    },
    billingProvider: { type: String, enum: ['RAZORPAY', 'INTERNAL'], required: true },
    razorpayOrderId: { type: String, default: null },
    razorpayPaymentId: { type: String, default: null },
    razorpaySubscriptionId: { type: String, default: null },
    currency: { type: String, default: 'INR' },
    amountInr: { type: Number, required: true },
    amountPaise: { type: Number, required: true },
    currentPeriodStart: { type: String, required: true },
    currentPeriodEnd: { type: String, default: null },
    cancelAtPeriodEnd: { type: Boolean, default: false },
    cancelledAt: { type: String, default: null },
    expiredAt: { type: String, default: null },
  },
  { timestamps: true }
);
SubscriptionSchema.index({ userId: 1, createdAt: -1 });

// 29. Payment
const PaymentSchema = new Schema(
  {
    _id: { type: String, required: true },
    userId: { type: String, required: true, index: true },
    subscriptionId: { type: String, required: true, index: true },
    planCode: { type: String, enum: ['FREE', 'MONTHLY', 'YEARLY'], required: true },
    billingProvider: { type: String, default: 'RAZORPAY' },
    razorpayOrderId: { type: String, required: true, index: true },
    razorpayPaymentId: { type: String, default: null, index: true },
    razorpaySignatureVerified: { type: Boolean, default: false },
    currency: { type: String, default: 'INR' },
    amountInr: { type: Number, required: true },
    amountPaise: { type: Number, required: true },
    status: { type: String, enum: ['CREATED', 'CAPTURED', 'FAILED', 'REFUNDED'], required: true, index: true },
    failureReason: { type: String, default: null },
    invoiceId: { type: String, default: null },
    paidAt: { type: String, default: null },
  },
  { timestamps: true }
);

// 30. Invoice
const InvoiceSchema = new Schema(
  {
    _id: { type: String, required: true },
    invoiceNumber: { type: String, required: true, unique: true, index: true },
    userId: { type: String, required: true, index: true },
    subscriptionId: { type: String, required: true },
    paymentId: { type: String, required: true },
    planCode: { type: String, enum: ['FREE', 'MONTHLY', 'YEARLY'], required: true },
    currency: { type: String, default: 'INR' },
    subtotalInr: { type: Number, required: true },
    taxInr: { type: Number, required: true },
    totalInr: { type: Number, required: true },
    status: { type: String, enum: ['PAID', 'VOID'], required: true },
    issuedAt: { type: String, required: true },
    periodStart: { type: String, required: true },
    periodEnd: { type: String, default: null },
    billingName: { type: String, required: true },
    billingEmail: { type: String, required: true },
  },
  { timestamps: true }
);

// 31. WebhookEvent
const WebhookEventSchema = new Schema(
  {
    _id: { type: String, required: true },
    provider: { type: String, default: 'RAZORPAY' },
    eventKey: { type: String, required: true, unique: true, index: true },
    eventType: { type: String, required: true, index: true },
    signatureVerified: { type: Boolean, required: true },
    processed: { type: Boolean, required: true },
    status: { type: String, enum: ['PROCESSED', 'IGNORED', 'FAILED'], required: true },
    payloadSummary: { type: String, required: true },
    processedAt: { type: String, required: true },
  },
  { timestamps: true }
);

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
  Organization:
    mongoose.models.Organization || mongoose.model('Organization', OrganizationSchema),
  ContractVersion:
    mongoose.models.ContractVersion || mongoose.model('ContractVersion', ContractVersionSchema),
  NLPAnalysis:
    mongoose.models.NLPAnalysis || mongoose.model('NLPAnalysis', NLPAnalysisSchema),
  Translation:
    mongoose.models.Translation || mongoose.model('Translation', TranslationSchema),
  Conversation:
    mongoose.models.Conversation || mongoose.model('Conversation', ConversationSchema),
  ChatMessage:
    mongoose.models.ChatMessage || mongoose.model('ChatMessage', ChatMessageSchema),
  IndexedChunk:
    mongoose.models.IndexedChunk || mongoose.model('IndexedChunk', IndexedChunkSchema),
  UserSession:
    mongoose.models.UserSession || mongoose.model('UserSession', UserSessionSchema),
  LoginHistory:
    mongoose.models.LoginHistory || mongoose.model('LoginHistory', LoginHistorySchema),
  Notification:
    mongoose.models.Notification || mongoose.model('Notification', NotificationSchema),
  Subscription:
    mongoose.models.Subscription || mongoose.model('Subscription', SubscriptionSchema),
  Payment: mongoose.models.Payment || mongoose.model('Payment', PaymentSchema),
  Invoice: mongoose.models.Invoice || mongoose.model('Invoice', InvoiceSchema),
  WebhookEvent:
    mongoose.models.WebhookEvent || mongoose.model('WebhookEvent', WebhookEventSchema),
};
