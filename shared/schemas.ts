import { z } from 'zod';
import { LEGAL_DOCUMENT_TYPE_VALUES } from './legalDocumentTypes.ts';

export const RiskCategoryEnum = z.enum([
  'Legal Risk',
  'Financial Risk',
  'Operational Risk',
  'Compliance Risk',
  'Privacy Risk',
  'Contractual Risk',
]);

export const RiskSeverityEnum = z.enum([
  'CRITICAL',
  'HIGH',
  'MEDIUM',
  'LOW',
  'INFORMATIONAL',
]);

export const ContractCategoryEnum = z.enum(LEGAL_DOCUMENT_TYPE_VALUES);

export const RoutingPolicyEnum = z.enum([
  'balanced',
  'accuracy_optimized',
  'cost_optimized',
  'privacy_optimized',
]);

const CoercedNullablePageNumber = z.preprocess((val) => {
  if (val === null || val === undefined || val === '') return null;
  const num = typeof val === 'string' ? Number(val) : val;
  if (typeof num !== 'number' || !Number.isFinite(num) || num <= 0) return null;
  return Math.trunc(num);
}, z.number().int().positive().nullable().default(null));

const PlaceholderNormalizedString = z.preprocess((val) => {
  if (val === null || val === undefined) return null;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    const upper = trimmed.toUpperCase();
    const isPlaceholder =
      upper === '' ||
      upper === 'TBD' ||
      upper === 'TBC' ||
      upper === 'N/A' ||
      upper === 'BLANK' ||
      upper === 'NOT SPECIFIED' ||
      upper === 'TO BE DETERMINED' ||
      upper === 'TO BE CONFIRMED' ||
      /^\[.+\]$/.test(trimmed) ||
      /^[_]+$/.test(trimmed);
    if (isPlaceholder) return null;
  }
  return val;
}, z.string().nullable().optional().default(null));

const OptionalNullableString = PlaceholderNormalizedString;

export const ExtractedMetadataSchema = z.object({
  contractTitle: z.string().min(1).default('Untitled Legal Document'),
  contractType: z.string().min(1).default('Legal Agreement'),
  parties: z.preprocess((val) => {
    if (!Array.isArray(val)) return [];
    return val.filter((p) => {
      if (typeof p !== 'string') return false;
      const upper = p.trim().toUpperCase();
      return upper && upper !== 'TBD' && upper !== 'TBC' && !/^\[.+\]$/.test(p.trim()) && !/^[_]+$/.test(p.trim());
    });
  }, z.array(z.string())).optional().default([]),
  effectiveDate: OptionalNullableString,
  expirationDate: OptionalNullableString,
  contractDuration: OptionalNullableString,
  financialTerms: z.preprocess((val) => {
    if (!Array.isArray(val)) return [];
    return val.filter((f) => {
      if (typeof f !== 'string') return false;
      const upper = f.trim().toUpperCase();
      return upper && upper !== 'TBD' && upper !== 'TBC' && !/^\[.+\]$/.test(f.trim()) && !/^[_]+$/.test(f.trim());
    });
  }, z.array(z.string())).optional().default([]),
  paymentTerms: OptionalNullableString,
  paymentFrequency: OptionalNullableString,
  paymentTiming: OptionalNullableString,
  latePaymentInterest: OptionalNullableString,
  renewalTerms: OptionalNullableString,
  slaSummary: OptionalNullableString,
  dataProtectionSummary: OptionalNullableString,
  jurisdiction: OptionalNullableString,
  terminationConditions: OptionalNullableString,
  confidentialitySummary: OptionalNullableString,
  indemnificationSummary: OptionalNullableString,
  limitationOfLiabilitySummary: OptionalNullableString,
  intellectualPropertySummary: OptionalNullableString,
  disputeResolutionSummary: OptionalNullableString,
});

export const ExtractedClauseSchema = z.object({
  clauseId: z.string().min(1),
  title: z.string().min(1),
  clauseType: z.string().min(1),
  category: z.string().optional(),
  sectionRef: z.string().min(1).default('General'),
  pageNumber: CoercedNullablePageNumber,
  complexity: z.enum(['LOW', 'MEDIUM', 'HIGH']).optional(),
  summary: z.string().min(1),
  sourceQuote: z.string().min(1),
});

export const RawFindingSchema = z.object({
  findingId: z.string().min(1),
  category: RiskCategoryEnum,
  detailedCategory: z.string().optional(),
  severity: RiskSeverityEnum,
  title: z.string().min(1),
  explanation: z.string().min(1),
  sourceQuote: z.string().min(1),
  pageNumber: CoercedNullablePageNumber,
  clauseReference: z.string().min(1).default('General'),
  confidence: z.number().min(0).max(1),
  recommendation: z.string().min(1),
});

export const ObligationSchema = z.object({
  obligationId: z.string().min(1),
  party: z.string().min(1),
  description: z.string().min(1),
  dueDateOrCadence: z.string().min(1).default('As specified'),
  clauseReference: z.string().min(1).default('General'),
  sourceQuote: z.string().min(1),
  priority: z.enum(['HIGH', 'MEDIUM', 'LOW']).default('MEDIUM'),
});

export const MissingClauseSchema = z.object({
  clauseName: z.string().min(1),
  importance: z.enum(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW']).default('MEDIUM'),
  rationale: z.string().min(1),
  suggestedLanguage: z.string().min(1),
});

export const CrossClauseConflictSchema = z.object({
  conflictId: z.string().min(1).default('CONF-1'),
  clauseIds: z.array(z.string()).optional().default([]),
  clauseTitles: z.array(z.string()).optional().default([]),
  severity: RiskSeverityEnum.default('HIGH'),
  description: z.string().min(1),
  impact: z.string().min(1).default('May create conflicting obligations or cap circumvention.'),
  recommendation: z.string().min(1).default('Harmonize conflicting clauses with explicit order of precedence.'),
});

export const AmbiguousProvisionSchema = z.object({
  provisionId: z.string().min(1).default('AMB-1'),
  title: z.string().min(1),
  clauseReference: z.string().min(1).default('General'),
  sourceQuote: z.string().min(1).default(''),
  ambiguityReason: z.string().min(1),
  clarificationQuestion: z.string().min(1).default('Clarify scope and operational definitions.'),
});

export const RecommendedAmendmentSchema = z.object({
  title: z.string().min(1),
  clauseReference: z.string().min(1).default('General'),
  priority: z.enum(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW']).default('MEDIUM'),
  rationale: z.string().min(1),
  suggestedLanguage: z.string().min(1),
});

export const DomainRiskBreakdownSchema = z.object({
  financialExposure: z.string().default('No quantified financial exposure note extracted.'),
  liabilityAnalysis: z.string().default('No specific limitation of liability note extracted.'),
  terminationAnalysis: z.string().default('No specific termination trigger note extracted.'),
  confidentialityAnalysis: z.string().default('No specific confidentiality note extracted.'),
  dataProtectionAnalysis: z.string().default('No specific data protection note extracted.'),
  intellectualPropertyAnalysis: z.string().default('No specific IP ownership/license note extracted.'),
});

export const ChunkAnalysisOutputSchema = z.object({
  overviewSummary: z.string().optional(),
  metadata: ExtractedMetadataSchema.optional(),
  clauses: z.array(ExtractedClauseSchema),
  findings: z.array(RawFindingSchema),
  obligations: z.array(ObligationSchema).optional().default([]),
  missingClauses: z.array(MissingClauseSchema).optional().default([]),
  crossClauseConflicts: z.array(CrossClauseConflictSchema).optional().default([]),
  ambiguousProvisions: z.array(AmbiguousProvisionSchema).optional().default([]),
  domainAnalyses: DomainRiskBreakdownSchema.optional(),
  recommendedAmendments: z.array(RecommendedAmendmentSchema).optional().default([]),
});

export const ClassificationStageOutputSchema = z.object({
  metadata: ExtractedMetadataSchema,
  documentCompleteness: z
    .enum(['COMPLETE', 'PARTIAL_DRAFT', 'AMBIGUOUS'])
    .optional()
    .default('COMPLETE'),
  missingEssentialTerms: z.array(z.string()).optional().default([]),
});

export const ClauseExtractionStageOutputSchema = z.object({
  clauses: z.array(ExtractedClauseSchema),
});

export const ObligationExtractionStageOutputSchema = z.object({
  obligations: z.array(ObligationSchema),
});

export const MissingClauseStageOutputSchema = z.object({
  missingClauses: z.array(MissingClauseSchema),
});

export const VerifierOutputSchema = z.object({
  assessments: z.array(
    z.object({
      findingId: z.string().min(1),
      agreesWithFinding: z.boolean(),
      assessedSeverity: RiskSeverityEnum,
      assessedCategory: RiskCategoryEnum.optional(),
      evidenceQuoteValid: z.boolean(),
      rationale: z.string().min(1),
      assessedRecommendation: z.string().optional(),
      missingInformation: z.string().nullable().optional(),
      severityDeltaReason: z.string().nullable().optional(),
    })
  ),
  additionalFindings: z.array(RawFindingSchema).default([]),
});

export const AdjudicatorOutputSchema = z.object({
  resolutions: z.array(
    z.object({
      findingId: z.string().min(1),
      recommendedSeverity: RiskSeverityEnum,
      assessedCategory: RiskCategoryEnum.optional(),
      supportsPrimary: z.boolean().optional().default(false),
      supportsSecondary: z.boolean().optional().default(false),
      resolutionSummary: z.string().min(1),
      requiresHumanEscalation: z.boolean(),
    })
  ),
});

export const RegisterInputSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(160),
  password: z.string().min(8).max(128),
});

export const LoginInputSchema = z.object({
  email: z.string().trim().email().max(160),
  password: z.string().min(1).max(128),
});

export const ReviewDecisionInputSchema = z.object({
  analysisId: z.string().min(1),
  decision: z.enum([
    'APPROVED',
    'REJECTED',
    'SEVERITY_MODIFIED',
    'OVERRIDDEN',
    'REQUEST_MORE_ANALYSIS',
  ]),
  newSeverity: RiskSeverityEnum,
  comment: z.string().trim().min(3).max(2000),
  justification: z.string().trim().min(5).max(2000),
  humanConfirmed: z.boolean(),
});

export const DisagreementResolutionInputSchema = z.object({
  analysisId: z.string().min(1),
  action: z.enum([
    'APPROVE_PRIMARY',
    'APPROVE_SECONDARY',
    'MODIFY_FINAL',
    'MARK_UNRESOLVED',
    'SEND_HUMAN_REVIEW',
  ]),
  finalSeverity: RiskSeverityEnum.optional(),
  finalExplanation: z.string().trim().max(4000).optional(),
  finalRecommendation: z.string().trim().max(2000).optional(),
  notes: z.string().trim().min(3).max(2000),
  humanConfirmed: z.boolean().optional().default(false),
});

export const ClarificationAnswerInputSchema = z.object({
  answers: z.record(z.string(), z.string().trim().max(2000)).default({}),
  proceedAnyway: z.boolean().optional().default(false),
});

export const RoutingConfigInputSchema = z.object({
  routingPolicy: RoutingPolicyEnum.default('balanced'),
  selectionMode: z.enum(['auto', 'manual']).default('auto'),
  primaryProvider: z.string().nullable().optional(),
  primaryModel: z.string().nullable().optional(),
  verifierProvider: z.string().nullable().optional(),
  verifierModel: z.string().nullable().optional(),
});

export const PricingUpdateInputSchema = z.object({
  provider: z.enum(['gemini', 'groq', 'openrouter', 'ollama']),
  modelId: z.string().trim().min(1).max(120),
  inputCostPer1MTokensUsd: z.number().min(0).max(1000).nullable(),
  outputCostPer1MTokensUsd: z.number().min(0).max(1000).nullable(),
  notes: z.string().trim().max(400).optional(),
});


