import crypto from 'crypto';
import { z } from 'zod';
import {
  AdjudicatorOutputSchema,
  VerifierOutputSchema,
} from '../../../../shared/schemas.ts';
import { getLanguageDefinition } from '../../../../shared/languages.ts';
import {
  ContractAnalysisRecord,
  DisagreementRecord,
  DocumentPage,
  FallbackEventDetails,
  FieldDifference,
  isModelRoutableStatus,
  ProviderId,
  RiskCategory,
  RiskFinding,
  RiskSeverity,
  SupportedLanguageCode,
  UserDTO,
  VerificationResultRecord,
  VerificationStatus,
} from '../../../../shared/types.ts';
import { verifyQuoteAgainstDocument } from '../../analysis/EvidenceVerifier.ts';
import { computeDeterministicRiskScore } from '../../analysis/RiskScorer.ts';
import { BusinessRuleEngine } from '../../business-rules/BusinessRuleEngine.ts';
import { db } from '../../db/store.ts';
import { recordAuditLog } from '../../services/auditService.ts';
import { aiGateway } from '../gateway/AIGateway.ts';
import { PromptRegistry } from '../prompts/PromptRegistry.ts';
import { ModelRegistry } from '../registry/ModelRegistry.ts';
import { ModelRouter } from '../routing/ModelRouter.ts';

const SEVERITY_ORDER: Record<RiskSeverity, number> = {
  INFORMATIONAL: 0,
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3,
  CRITICAL: 4,
};

export const LEGAL_WARNING = 'AI agreement does not guarantee legal correctness.';
export const SINGLE_MODEL_NOTICE =
  'Independent Verification: UNAVAILABLE — No independent provider available.';

export function parseJsonSafe(rawText: string): unknown {
  const cleaned = rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
    }
    throw new SyntaxError('No valid JSON object found in model response.');
  }
}

const CATEGORY_LOOKUP: Record<string, RiskCategory> = {
  'legal risk': 'Legal Risk',
  legal: 'Legal Risk',
  'financial risk': 'Financial Risk',
  financial: 'Financial Risk',
  'operational risk': 'Operational Risk',
  operational: 'Operational Risk',
  'compliance risk': 'Compliance Risk',
  compliance: 'Compliance Risk',
  'privacy risk': 'Privacy Risk',
  privacy: 'Privacy Risk',
  'contractual risk': 'Contractual Risk',
  contractual: 'Contractual Risk',
};

const SEVERITY_MAP: Record<string, RiskSeverity> = {
  CRITICAL: 'CRITICAL',
  HIGH: 'HIGH',
  MEDIUM: 'MEDIUM',
  MODERATE: 'MEDIUM',
  LOW: 'LOW',
  INFO: 'INFORMATIONAL',
  INFORMATIONAL: 'INFORMATIONAL',
};

function normalizeCategoryValue(val: unknown): unknown {
  if (typeof val !== 'string') return val;
  const key = val.trim().toLowerCase();
  return CATEGORY_LOOKUP[key] || val.trim();
}

function normalizeSeverityValue(val: unknown): unknown {
  if (typeof val !== 'string') return val;
  const key = val.trim().toUpperCase();
  return SEVERITY_MAP[key] || val.trim().toUpperCase();
}

function normalizeStringField(val: unknown, fallback: string): string {
  if (typeof val === 'string' && val.trim().length > 0) return val.trim();
  return fallback;
}

function isPlaceholderToken(val: unknown): boolean {
  if (typeof val !== 'string') return false;
  const s = val.trim();
  if (!s) return true;
  if (/^\[.*\]$|^<.*>$|^<<.*>>$|^_{2,}$|^-+$|^\.{3,}$/.test(s)) return true;
  return /^(tbd|n\/a|na|none|null|unknown|not\s+specified|missing|unspecified|placeholder|party\s*[a-z0-9]|company\s*[a-z0-9]|client\s*tbd|vendor\s*tbd)$/i.test(
    s
  );
}

function cleanOptionalMetadataField(val: unknown): string | null | undefined {
  if (val === undefined || val === null) return val as null | undefined;
  if (typeof val !== 'string') return val as any;
  const trimmed = val.trim();
  if (!trimmed || isPlaceholderToken(trimmed)) return null;
  return trimmed;
}

export function normalizeLlmJsonQuirks(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const obj = { ...(raw as Record<string, unknown>) };

  if (obj.metadata && typeof obj.metadata === 'object' && !Array.isArray(obj.metadata)) {
    const meta = { ...(obj.metadata as Record<string, unknown>) };
    meta.contractTitle = normalizeStringField(meta.contractTitle, 'Untitled Legal Document');
    meta.contractType = normalizeStringField(meta.contractType, 'Legal Agreement');
    if (typeof meta.parties === 'string') {
      meta.parties = meta.parties
        .split(/,|;|\band\b/i)
        .map((s) => s.trim())
        .filter((s) => Boolean(s) && !isPlaceholderToken(s));
    } else if (Array.isArray(meta.parties)) {
      meta.parties = meta.parties
        .map((p) => String(p ?? '').trim())
        .filter((s) => Boolean(s) && !isPlaceholderToken(s));
    }
    meta.effectiveDate = cleanOptionalMetadataField(meta.effectiveDate);
    meta.expirationDate = cleanOptionalMetadataField(meta.expirationDate);
    meta.paymentTerms = cleanOptionalMetadataField(meta.paymentTerms);
    meta.contractDuration = cleanOptionalMetadataField(meta.contractDuration);
    meta.jurisdiction = cleanOptionalMetadataField(meta.jurisdiction);
    if (typeof meta.financialTerms === 'string') {
      const cleaned = cleanOptionalMetadataField(meta.financialTerms);
      meta.financialTerms = cleaned ? [cleaned] : [];
    } else if (Array.isArray(meta.financialTerms)) {
      meta.financialTerms = meta.financialTerms
        .map((t) => String(t ?? '').trim())
        .filter((s) => Boolean(s) && !isPlaceholderToken(s));
    }
    obj.metadata = meta;
  }

  if (Array.isArray(obj.clauses)) {
    obj.clauses = obj.clauses.map((item, idx) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
      const c = { ...(item as Record<string, unknown>) };
      c.clauseId = normalizeStringField(c.clauseId, `C${idx + 1}`);
      c.title = normalizeStringField(c.title, `Clause ${idx + 1}`);
      c.clauseType = normalizeStringField(c.clauseType, 'General');
      c.sectionRef = normalizeStringField(c.sectionRef, 'General');
      const quote = typeof c.sourceQuote === 'string' ? c.sourceQuote.trim() : '';
      const summary = typeof c.summary === 'string' ? c.summary.trim() : '';
      c.summary = summary || quote || c.title;
      c.sourceQuote = quote || summary || c.title;
      return c;
    });
  }

  const normalizeFindingItem = (item: unknown, idx: number) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
    const f = { ...(item as Record<string, unknown>) };
    f.findingId = normalizeStringField(f.findingId, `F${idx + 1}`);
    f.category = normalizeCategoryValue(f.category);
    f.severity = normalizeSeverityValue(f.severity);
    f.title = normalizeStringField(f.title, `Contract Risk ${idx + 1}`);
    const quote = typeof f.sourceQuote === 'string' ? f.sourceQuote.trim() : '';
    const explanation = typeof f.explanation === 'string' ? f.explanation.trim() : '';
    f.explanation = explanation || quote || String(f.title);
    f.sourceQuote = quote || explanation || String(f.title);
    f.clauseReference = normalizeStringField(f.clauseReference, 'General');
    f.recommendation = normalizeStringField(
      f.recommendation,
      'Review and clarify this provision with legal counsel prior to execution.'
    );
    const rawConf = typeof f.confidence === 'string' ? Number(f.confidence) : f.confidence;
    if (typeof rawConf === 'number' && Number.isFinite(rawConf)) {
      let conf = rawConf;
      if (conf > 1 && conf <= 100) conf = Number((conf / 100).toFixed(2));
      f.confidence = Math.max(0, Math.min(1, conf));
    } else if (f.confidence === undefined || f.confidence === null) {
      f.confidence = 0.75;
    }
    return f;
  };

  if (Array.isArray(obj.findings)) {
    obj.findings = obj.findings.map(normalizeFindingItem);
  }
  if (obj.additionalFindings === null || obj.additionalFindings === undefined) {
    if ('assessments' in obj) obj.additionalFindings = [];
  } else if (Array.isArray(obj.additionalFindings)) {
    obj.additionalFindings = obj.additionalFindings.map(normalizeFindingItem);
  } else {
    obj.additionalFindings = [];
  }

  if (Array.isArray(obj.obligations)) {
    obj.obligations = obj.obligations.map((item, idx) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
      const o = { ...(item as Record<string, unknown>) };
      o.obligationId = normalizeStringField(o.obligationId, `O${idx + 1}`);
      o.party = normalizeStringField(o.party, 'Contracting Party');
      o.description = normalizeStringField(o.description, 'Contractual obligation');
      o.dueDateOrCadence = normalizeStringField(o.dueDateOrCadence, 'As specified');
      o.clauseReference = normalizeStringField(o.clauseReference, 'General');
      o.sourceQuote = normalizeStringField(o.sourceQuote, String(o.description));
      if (typeof o.priority === 'string') {
        const p = o.priority.trim().toUpperCase();
        o.priority = p === 'CRITICAL' ? 'HIGH' : ['HIGH', 'MEDIUM', 'LOW'].includes(p) ? p : 'MEDIUM';
      } else if (o.priority == null) {
        o.priority = 'MEDIUM';
      }
      return o;
    });
  }

  if (Array.isArray(obj.missingClauses)) {
    obj.missingClauses = obj.missingClauses.map((item, idx) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
      const m = { ...(item as Record<string, unknown>) };
      m.clauseName = normalizeStringField(m.clauseName, `Protective Clause ${idx + 1}`);
      if (typeof m.importance === 'string') {
        const imp = m.importance.trim().toUpperCase();
        m.importance = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'].includes(imp) ? imp : 'MEDIUM';
      } else if (m.importance == null) {
        m.importance = 'MEDIUM';
      }
      m.rationale = normalizeStringField(m.rationale, 'Standard protective provision recommended.');
      m.suggestedLanguage = normalizeStringField(
        m.suggestedLanguage,
        'Insert mutually agreed standard protective clause language.'
      );
      return m;
    });
  }

  const normalizeBool = (val: unknown, fallback: boolean): boolean => {
    if (typeof val === 'boolean') return val;
    if (typeof val === 'string') {
      const s = val.trim().toLowerCase();
      if (s === 'true' || s === 'yes' || s === '1') return true;
      if (s === 'false' || s === 'no' || s === '0') return false;
    }
    if (typeof val === 'number') return val !== 0;
    return fallback;
  };

  if (Array.isArray(obj.assessments)) {
    obj.assessments = obj.assessments.map((item, idx) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
      const a = { ...(item as Record<string, unknown>) };
      a.findingId = normalizeStringField(a.findingId ?? a.id, `F${idx + 1}`);
      const normSev = normalizeSeverityValue(a.assessedSeverity ?? a.severity);
      a.assessedSeverity =
        typeof normSev === 'string' && normSev in SEVERITY_ORDER ? normSev : 'MEDIUM';
      a.agreesWithFinding = normalizeBool(a.agreesWithFinding ?? a.agrees, true);
      a.evidenceQuoteValid = normalizeBool(a.evidenceQuoteValid ?? a.quoteValid, true);
      if (a.assessedCategory !== undefined && a.assessedCategory !== null) {
        const normCat = normalizeCategoryValue(a.assessedCategory);
        if (typeof normCat === 'string' && Object.values(CATEGORY_LOOKUP).includes(normCat as RiskCategory)) {
          a.assessedCategory = normCat;
        } else {
          delete a.assessedCategory;
        }
      } else {
        delete a.assessedCategory;
      }
      if (typeof a.assessedRecommendation !== 'string' || !a.assessedRecommendation.trim()) {
        delete a.assessedRecommendation;
      } else {
        a.assessedRecommendation = a.assessedRecommendation.trim();
      }
      if (a.missingInformation !== undefined && a.missingInformation !== null && typeof a.missingInformation !== 'string') {
        a.missingInformation = String(a.missingInformation);
      }
      if (a.severityDeltaReason !== undefined && a.severityDeltaReason !== null && typeof a.severityDeltaReason !== 'string') {
        a.severityDeltaReason = String(a.severityDeltaReason);
      }
      a.rationale = normalizeStringField(a.rationale ?? a.explanation, 'Verification assessment recorded.');
      return a;
    });
  }

  if (Array.isArray(obj.resolutions)) {
    obj.resolutions = obj.resolutions.map((item, idx) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
      const r = { ...(item as Record<string, unknown>) };
      r.findingId = normalizeStringField(r.findingId ?? r.id, `F${idx + 1}`);
      const normRecSev = normalizeSeverityValue(r.recommendedSeverity ?? r.severity);
      r.recommendedSeverity =
        typeof normRecSev === 'string' && normRecSev in SEVERITY_ORDER ? normRecSev : 'MEDIUM';
      r.supportsPrimary = normalizeBool(r.supportsPrimary, false);
      r.supportsSecondary = normalizeBool(r.supportsSecondary, false);
      r.requiresHumanEscalation = normalizeBool(r.requiresHumanEscalation, true);
      if (r.assessedCategory === null || r.assessedCategory === undefined) {
        delete r.assessedCategory;
      } else {
        const normCat = normalizeCategoryValue(r.assessedCategory);
        if (typeof normCat === 'string' && Object.values(CATEGORY_LOOKUP).includes(normCat as RiskCategory)) {
          r.assessedCategory = normCat;
        } else {
          delete r.assessedCategory;
        }
      }
      r.resolutionSummary = normalizeStringField(
        r.resolutionSummary ?? r.summary,
        'Independent adjudication completed; human legal review recommended.'
      );
      return r;
    });
  }

  return obj;
}

export async function runWithSchemaRepair<T>(params: {
  userId: string;
  organizationId?: string | null;
  contractId?: string | null;
  contractVersionId?: string | number | null;
  provider: ProviderId;
  model: string;
  systemInstruction: string;
  userContent: string;
  schema: z.ZodType<T>;
  operation: string;
  role: 'PRIMARY' | 'VERIFIER' | 'ADJUDICATOR';
  workflowId: string;
  analysisId: string;
  allowFallback?: boolean;
  excludeProviders?: ProviderId[];
  signal?: AbortSignal;
  onToken?: (delta: string, meta: { provider: ProviderId; model: string }) => void;
}): Promise<{
  data: T;
  retryCount: number;
  repaired: boolean;
  servedProvider: ProviderId;
  servedModel: string;
  fallbackUsed: boolean;
  fallbackDetails: FallbackEventDetails | null;
}> {
  let lastRaw = '';
  let lastError = '';
  const repairGroupId = crypto.randomUUID();

  for (let attempt = 0; attempt <= 2; attempt++) {
    const promptContent =
      attempt === 0
        ? params.userContent
        : `${params.userContent}\n\nPREVIOUS OUTPUT FAILED SCHEMA VALIDATION (${lastError}). Return ONLY corrected valid JSON conforming strictly to the schema. Previous invalid output excerpt: ${lastRaw.slice(0, 600)}`;

    let res: Awaited<ReturnType<typeof aiGateway.execute>>;
    try {
      res = await aiGateway.execute({
        userId: params.userId,
        organizationId: params.organizationId ?? null,
        contractId: params.contractId ?? null,
        contractVersionId: params.contractVersionId ?? null,
        parentExecutionId: repairGroupId,
        provider: params.provider,
        model: params.model,
        systemInstruction: params.systemInstruction,
        userContent: promptContent,
        operation: attempt === 0 ? params.operation : `${params.operation}_repair_${attempt}`,
        role: params.role,
        workflowId: params.workflowId,
        analysisId: params.analysisId,
        jsonMode: true,
        allowFallback: params.allowFallback,
        excludeProviders: params.excludeProviders,
        signal: params.signal,
        onToken: params.onToken,
      });
    } catch (gatewayErr) {
      throw gatewayErr;
    }

    try {
      lastRaw = res.text;
      const parsed = parseJsonSafe(res.text);
      const normalized = normalizeLlmJsonQuirks(parsed);
      const validated = params.schema.safeParse(normalized);
      if (validated.success) {
        return {
          data: validated.data,
          retryCount: attempt,
          repaired: attempt > 0,
          servedProvider: res.provider,
          servedModel: res.model,
          fallbackUsed: res.fallbackUsed,
          fallbackDetails: res.fallbackDetails ?? null,
        };
      }
      lastError = validated.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    } catch (parseErr) {
      lastError = parseErr instanceof Error ? parseErr.message : 'Invalid JSON output';
      if (attempt === 2) {
        throw new Error(`AI execution and schema validation failed for operation ${params.operation}: ${lastError}`);
      }
    }
  }

  throw new Error(`AI execution and schema validation failed for operation ${params.operation}: ${lastError}`);
}

export function computeFieldDifferences(params: {
  finding: RiskFinding;
  assessment: z.infer<typeof VerifierOutputSchema>['assessments'][number];
}): FieldDifference[] {
  const { finding, assessment } = params;
  const diffs: FieldDifference[] = [];

  diffs.push({
    field: 'findingExists',
    primaryValue: 'Confirmed Risk',
    secondaryValue: assessment.agreesWithFinding ? 'Confirmed Risk' : 'Rejected / Non-Issue',
    matches: assessment.agreesWithFinding,
    significance: assessment.agreesWithFinding ? 'LOW' : 'HIGH',
    note: assessment.agreesWithFinding
      ? 'Both models agree a contractual risk exists.'
      : 'Independent verifier disputes existence of this risk.',
  });

  const secCat = assessment.assessedCategory || finding.category;
  const catMatches = secCat.toLowerCase() === finding.category.toLowerCase();
  diffs.push({
    field: 'category',
    primaryValue: finding.category,
    secondaryValue: secCat,
    matches: catMatches,
    significance: catMatches ? 'LOW' : 'MEDIUM',
    note: catMatches ? 'Risk category matches.' : `Category differs (${finding.category} vs ${secCat}).`,
  });

  const sevDiff = Math.abs(SEVERITY_ORDER[finding.severity] - SEVERITY_ORDER[assessment.assessedSeverity]);
  diffs.push({
    field: 'severity',
    primaryValue: finding.severity,
    secondaryValue: assessment.assessedSeverity,
    matches: sevDiff === 0,
    significance: sevDiff >= 2 ? 'HIGH' : sevDiff === 1 ? 'MEDIUM' : 'LOW',
    note:
      sevDiff === 0
        ? 'Severity ratings are identical.'
        : assessment.severityDeltaReason || `Severity diverges by ${sevDiff} tier(s).`,
  });

  const evMatches = finding.evidenceVerified === assessment.evidenceQuoteValid;
  diffs.push({
    field: 'evidenceVerified',
    primaryValue: finding.evidenceVerified ? 'Verified Quote' : 'Unverified Quote',
    secondaryValue: assessment.evidenceQuoteValid ? 'Evidence Valid' : 'Evidence Mismatch',
    matches: finding.evidenceVerified && assessment.evidenceQuoteValid,
    significance: !finding.evidenceVerified || !assessment.evidenceQuoteValid ? 'HIGH' : 'LOW',
    note: !assessment.evidenceQuoteValid
      ? 'Independent verifier flagged quote support as insufficient or mismatched.'
      : evMatches
        ? 'Both deterministic check and verifier confirmed evidence quote.'
        : 'Evidence grounding mismatch detected.',
  });

  const expOverlap = computeTokenOverlap(finding.explanation, assessment.rationale);
  diffs.push({
    field: 'explanation',
    primaryValue: finding.explanation.slice(0, 140),
    secondaryValue: assessment.rationale.slice(0, 140),
    matches: expOverlap >= 0.2 || assessment.agreesWithFinding,
    significance: expOverlap < 0.15 && !assessment.agreesWithFinding ? 'MEDIUM' : 'LOW',
    note:
      expOverlap >= 0.2
        ? 'Explanations align on core legal mechanism.'
        : 'Verifier emphasized different rationale or legal nuance.',
  });

  if (assessment.assessedRecommendation) {
    const recOverlap = computeTokenOverlap(finding.recommendation, assessment.assessedRecommendation);
    diffs.push({
      field: 'recommendation',
      primaryValue: finding.recommendation.slice(0, 140),
      secondaryValue: assessment.assessedRecommendation.slice(0, 140),
      matches: recOverlap >= 0.2,
      significance: recOverlap >= 0.2 ? 'LOW' : 'MEDIUM',
      note: recOverlap >= 0.2 ? 'Remediation guidance aligns.' : 'Remediation recommendations diverge.',
    });
  }

  if (assessment.missingInformation && assessment.missingInformation.trim().length > 0) {
    diffs.push({
      field: 'missingInformation',
      primaryValue: 'None flagged',
      secondaryValue: assessment.missingInformation,
      matches: false,
      significance: 'MEDIUM',
      note: `Verifier flagged missing contract context: ${assessment.missingInformation}`,
    });
  }

  return diffs;
}

function computeTokenOverlap(a: string, b: string): number {
  const wordsA = new Set(
    a
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 2)
  );
  const wordsB = new Set(
    b
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 2)
  );
  if (wordsA.size === 0 || wordsB.size === 0) return 0;
  let shared = 0;
  for (const w of wordsA) {
    if (wordsB.has(w)) shared += 1;
  }
  return shared / Math.min(wordsA.size, wordsB.size);
}

export class VerificationEngine {
  static async verifyFindings(params: {
    userId: string;
    analysisId: string;
    documentId: string;
    workflowId: string;
    fullText: string;
    pages: DocumentPage[];
    findings: RiskFinding[];
    primaryProvider: ProviderId;
    primaryModel: string;
    verifierProvider: ProviderId | null;
    verifierModel: string | null;
    adjudicatorProvider: ProviderId | null;
    adjudicatorModel: string | null;
    allowFallback?: boolean;
    skipIndependentVerifier?: boolean;
    skipReason?: string;
    targetOutputLanguage?: SupportedLanguageCode;
    signal?: AbortSignal;
    onToken?: (delta: string, meta: { provider: ProviderId; model: string }) => void;
  }): Promise<{
    updatedFindings: RiskFinding[];
    verificationRecord: VerificationResultRecord;
    disagreements: DisagreementRecord[];
  }> {
    const {
      userId,
      analysisId,
      documentId,
      workflowId,
      fullText,
      pages,
      findings,
      primaryProvider,
      primaryModel,
      verifierProvider,
      verifierModel,
      adjudicatorProvider,
      adjudicatorModel,
      allowFallback,
      skipIndependentVerifier = false,
      skipReason,
      targetOutputLanguage,
      signal,
      onToken,
    } = params;

    // Clear stale disagreement records for this analysis concurrently
    const existingDisagreements = await db.findAll(
      'disagreements',
      (d) => d.analysisId === analysisId
    );
    if (existingDisagreements.length > 0) {
      await Promise.all(existingDisagreements.map((old) => db.deleteById('disagreements', old.id)));
    }

    // 1. Deterministic verbatim quote verification first
    const evidenceChecked: RiskFinding[] = findings.map((f) => {
      const ev = verifyQuoteAgainstDocument(f.sourceQuote, fullText, pages);
      return {
        ...f,
        evidenceVerified: ev.verified,
        pageNumber: f.pageNumber ?? ev.matchedPage,
        verificationStatus: ev.verified ? f.verificationStatus : 'UNSUPPORTED',
        includedInVerifiedScore: ev.verified,
      };
    });

    const canIndependentlyVerify = Boolean(
      !skipIndependentVerifier &&
        verifierProvider &&
        verifierModel &&
        verifierProvider !== primaryProvider
    );

    if (!canIndependentlyVerify || !verifierProvider || !verifierModel) {
      const updated = evidenceChecked.map((f) => ({
        ...f,
        verificationStatus: (f.evidenceVerified ? 'PRIMARY_ONLY' : 'UNSUPPORTED') as VerificationStatus,
        reviewStatus: (f.evidenceVerified ? 'NONE' : 'PENDING_REVIEW') as RiskFinding['reviewStatus'],
      }));
      const counts = this.computeCounts(updated);
      const disputes = updated
        .filter((f) => !f.evidenceVerified)
        .map((f) => ({
          findingId: f.findingId,
          title: f.title,
          primarySeverity: f.severity,
          verifierSeverity: null,
          status: 'UNSUPPORTED' as const,
          reason: 'Cited quotation could not be verified against extracted contract text.',
          requiresHumanReview: true,
        }));

      const disagreements = await this.persistDisagreements({
        analysisId,
        documentId,
        findings: updated,
      });

      const notice = skipIndependentVerifier
        ? skipReason ||
          'Deterministic evidence verification completed; cross-model verification was not triggered for this low-risk contract.'
        : SINGLE_MODEL_NOTICE;

      const verificationRecord = await db.insert('verifications', {
        analysisId,
        documentId,
        primaryProvider,
        primaryModel,
        verifierProvider: null,
        verifierModel: null,
        adjudicatorProvider: null,
        adjudicatorModel: null,
        independentVerificationAvailable: false,
        notice,
        legalWarning: LEGAL_WARNING,
        agreementPercentage: null,
        counts,
        disputes,
      });

      return {
        updatedFindings: updated,
        verificationRecord,
        disagreements,
      };
    }

    // 2. Call independent verifier model from a different provider/family
    const verifierPrompt = PromptRegistry.getPrompt('independent_verification');
    const summaryPayload = JSON.stringify(
      evidenceChecked.map((f) => ({
        findingId: f.findingId,
        category: f.category,
        severity: f.severity,
        title: f.title,
        explanation: f.explanation,
        recommendation: f.recommendation,
        clauseReference: f.clauseReference,
        sourceQuote: f.sourceQuote,
      }))
    );

    const targetLangDef = targetOutputLanguage ? getLanguageDefinition(targetOutputLanguage) : null;
    const langInstruction = targetLangDef
      ? `\nTarget Output Language: ${targetLangDef.englishName} (${targetLangDef.code}). Write rationale and assessedRecommendation in ${targetLangDef.englishName}, while validating sourceQuotes verbatim in the contract's original language.`
      : '';

    const userContent = PromptRegistry.wrapUntrustedContract(
      fullText.slice(0, 20000),
      `PRIMARY MODEL (${primaryProvider}:${primaryModel}) FINDINGS TO AUDIT:\n${summaryPayload}${langInstruction}\nKeep rationale & assessedRecommendation to 1 concise sentence. Return ONLY JSON: { "assessments": [{ "findingId": string, "agreesWithFinding": boolean, "assessedSeverity": "CRITICAL|HIGH|MEDIUM|LOW|INFORMATIONAL", "assessedCategory": "Legal Risk|Financial Risk|Operational Risk|Compliance Risk|Privacy Risk|Contractual Risk", "evidenceQuoteValid": boolean, "rationale": string, "assessedRecommendation": string, "missingInformation": string|null, "severityDeltaReason": string|null }], "additionalFindings": [] }.`
    );

    let verifierResult: Awaited<ReturnType<typeof runWithSchemaRepair<z.infer<typeof VerifierOutputSchema>>>>;
    try {
      verifierResult = await runWithSchemaRepair({
        userId,
        contractId: documentId,
        provider: verifierProvider,
        model: verifierModel,
        systemInstruction: verifierPrompt.systemTemplate,
        userContent,
        schema: VerifierOutputSchema,
        operation: 'independent_verification',
        role: 'VERIFIER',
        workflowId,
        analysisId,
        allowFallback: false,
        excludeProviders: [primaryProvider],
        signal,
        onToken,
      });
    } catch (verifierErr) {
      const updated = evidenceChecked.map((f) => ({
        ...f,
        verificationStatus: (f.evidenceVerified ? 'PRIMARY_ONLY' : 'UNSUPPORTED') as VerificationStatus,
        reviewStatus: (f.evidenceVerified ? 'NONE' : 'PENDING_REVIEW') as RiskFinding['reviewStatus'],
      }));
      const counts = this.computeCounts(updated);
      const reason = verifierErr instanceof Error ? verifierErr.message : 'Verifier call failed';
      const disagreements = await this.persistDisagreements({
        analysisId,
        documentId,
        findings: updated,
      });

      const verificationRecord = await db.insert('verifications', {
        analysisId,
        documentId,
        primaryProvider,
        primaryModel,
        verifierProvider: null,
        verifierModel: null,
        adjudicatorProvider: null,
        adjudicatorModel: null,
        independentVerificationAvailable: false,
        notice: `UNAVAILABLE: Independent verifier (${verifierProvider}:${verifierModel}) could not complete (${reason.slice(0, 140)}). Completed deterministic quote verification only.`,
        legalWarning: LEGAL_WARNING,
        agreementPercentage: null,
        counts,
        disputes: updated
          .filter((f) => !f.evidenceVerified)
          .map((f) => ({
            findingId: f.findingId,
            title: f.title,
            primarySeverity: f.severity,
            verifierSeverity: null,
            status: 'UNSUPPORTED' as const,
            reason: 'Source quote failed deterministic text verification against extracted contract text.',
            requiresHumanReview: true,
          })),
      });

      return {
        updatedFindings: updated,
        verificationRecord,
        disagreements,
      };
    }

    const servedVerifierProvider = verifierResult.servedProvider;
    const servedVerifierModel = verifierResult.servedModel;

    const assessmentMap = new Map(
      verifierResult.data.assessments.map((a) => [a.findingId, a])
    );

    const disputes: VerificationResultRecord['disputes'] = [];
    const updatedFindings: RiskFinding[] = evidenceChecked.map((f) => {
      const assessment = assessmentMap.get(f.findingId);
      const fieldDifferences = assessment ? computeFieldDifferences({ finding: f, assessment }) : [];

      if (!f.evidenceVerified) {
        disputes.push({
          findingId: f.findingId,
          title: f.title,
          primarySeverity: f.severity,
          verifierSeverity: assessment?.assessedSeverity ?? null,
          status: 'UNSUPPORTED',
          reason: 'Source quote failed deterministic text verification; excluded from verified risk score.',
          fieldDifferences,
          requiresHumanReview: true,
        });
        return {
          ...f,
          verifierModel: servedVerifierModel,
          verifierProvider: servedVerifierProvider,
          verifierSeverity: assessment?.assessedSeverity ?? null,
          verifierCategory: assessment?.assessedCategory ?? null,
          verifierExplanation: assessment?.rationale ?? null,
          verifierRecommendation: assessment?.assessedRecommendation ?? null,
          verifierMissingInformation: assessment?.missingInformation ?? null,
          fieldDifferences,
          verificationStatus: 'UNSUPPORTED',
          reviewStatus: 'PENDING_REVIEW',
          includedInVerifiedScore: false,
        };
      }

      if (!assessment) {
        return {
          ...f,
          verifierModel: servedVerifierModel,
          verifierProvider: servedVerifierProvider,
          verificationStatus: 'UNVERIFIED_UNIQUE',
          reviewStatus: 'PENDING_REVIEW',
          includedInVerifiedScore: true,
        };
      }

      if (!assessment.evidenceQuoteValid) {
        disputes.push({
          findingId: f.findingId,
          title: f.title,
          primarySeverity: f.severity,
          verifierSeverity: assessment.assessedSeverity,
          status: 'EVIDENCE_MISMATCH',
          reason: assessment.rationale,
          fieldDifferences,
          requiresHumanReview: true,
        });
        return {
          ...f,
          verifierModel: servedVerifierModel,
          verifierProvider: servedVerifierProvider,
          verifierSeverity: assessment.assessedSeverity,
          verifierCategory: assessment.assessedCategory ?? f.category,
          verifierExplanation: assessment.rationale,
          verifierRecommendation: assessment.assessedRecommendation ?? null,
          verifierMissingInformation: assessment.missingInformation ?? null,
          fieldDifferences,
          verificationStatus: 'EVIDENCE_MISMATCH',
          reviewStatus: 'PENDING_REVIEW',
          includedInVerifiedScore: false,
        };
      }

      const sevDiff = Math.abs(
        SEVERITY_ORDER[f.severity] - SEVERITY_ORDER[assessment.assessedSeverity]
      );
      const categoryChanged =
        Boolean(assessment.assessedCategory) &&
        assessment.assessedCategory!.toLowerCase() !== f.category.toLowerCase();

      let status: VerificationStatus = 'FULL_AGREEMENT';
      let needsReview = false;

      if (!assessment.agreesWithFinding || sevDiff >= 2) {
        status = 'DISAGREEMENT';
        needsReview = true;
        disputes.push({
          findingId: f.findingId,
          title: f.title,
          primarySeverity: f.severity,
          verifierSeverity: assessment.assessedSeverity,
          status: 'DISAGREEMENT',
          reason: assessment.severityDeltaReason || assessment.rationale,
          fieldDifferences,
          requiresHumanReview: true,
        });
      } else if (sevDiff === 1 || categoryChanged || Boolean(assessment.missingInformation)) {
        status = 'PARTIAL_AGREEMENT';
        needsReview = f.severity === 'CRITICAL' || assessment.assessedSeverity === 'CRITICAL';
      }

      return {
        ...f,
        verifierModel: servedVerifierModel,
        verifierProvider: servedVerifierProvider,
        verifierSeverity: assessment.assessedSeverity,
        verifierCategory: assessment.assessedCategory ?? f.category,
        verifierExplanation: assessment.rationale,
        verifierRecommendation: assessment.assessedRecommendation ?? null,
        verifierMissingInformation: assessment.missingInformation ?? null,
        fieldDifferences,
        verificationStatus: status,
        reviewStatus: needsReview ? 'PENDING_REVIEW' : 'NONE',
        includedInVerifiedScore: status !== 'DISAGREEMENT',
      };
    });

    // Preserve unique findings discovered by verifier
    for (const extra of verifierResult.data.additionalFindings) {
      const ev = verifyQuoteAgainstDocument(extra.sourceQuote, fullText, pages);
      updatedFindings.push({
        ...extra,
        findingId: `V-${extra.findingId}`,
        pageNumber: extra.pageNumber ?? ev.matchedPage,
        primaryModel: servedVerifierModel,
        primaryProvider: servedVerifierProvider,
        verifierModel: servedVerifierModel,
        verifierProvider: servedVerifierProvider,
        evidenceVerified: ev.verified,
        verificationStatus: ev.verified ? 'UNVERIFIED_UNIQUE' : 'UNSUPPORTED',
        reviewStatus: 'PENDING_REVIEW',
        includedInVerifiedScore: false,
      });
    }

    // 3. Level 2: Third-model independent re-check for major disputes (never blind majority override)
    const majorDisputes = disputes.filter(
      (d) => d.status === 'DISAGREEMENT' || d.status === 'EVIDENCE_MISMATCH'
    );
    const thirdModelResults = new Map<
      string,
      NonNullable<DisagreementRecord['thirdModelOutput']>
    >();

    if (
      majorDisputes.length > 0 &&
      adjudicatorProvider &&
      adjudicatorModel &&
      (adjudicatorProvider !== primaryProvider || adjudicatorProvider !== servedVerifierProvider)
    ) {
      try {
        const adjPrompt = PromptRegistry.getPrompt('disagreement_resolution');
        const adjContent = PromptRegistry.wrapUntrustedContract(
          fullText.slice(0, 18000),
          `DISPUTED FINDINGS TO INDEPENDENTLY RE-CHECK:\n${JSON.stringify(majorDisputes)}`
        );
        const adjRes = await runWithSchemaRepair({
          userId,
          contractId: documentId,
          provider: adjudicatorProvider,
          model: adjudicatorModel,
          systemInstruction: adjPrompt.systemTemplate,
          userContent: adjContent,
          schema: AdjudicatorOutputSchema,
          operation: 'disagreement_resolution',
          role: 'ADJUDICATOR',
          workflowId,
          analysisId,
          allowFallback:
            allowFallback !== undefined ? allowFallback : Boolean(db.getSystemConfig().fallbackEnabled),
        });

        for (const resolution of adjRes.data.resolutions) {
          const disp = disputes.find((d) => d.findingId === resolution.findingId);
          if (disp) {
            disp.adjudicatorResolution = `${resolution.recommendedSeverity}: ${resolution.resolutionSummary}`;
            disp.requiresHumanReview = true;
          }
          const f = updatedFindings.find((item) => item.findingId === resolution.findingId);
          if (f) {
            f.adjudicatorProvider = adjRes.servedProvider;
            f.adjudicatorModel = adjRes.servedModel;
            f.adjudicatorDecision = `${resolution.recommendedSeverity}: ${resolution.resolutionSummary}`;
          }
          thirdModelResults.set(resolution.findingId, {
            provider: adjRes.servedProvider,
            model: adjRes.servedModel,
            assessedSeverity: resolution.recommendedSeverity,
            assessedCategory: resolution.assessedCategory,
            supportsPrimary: resolution.supportsPrimary ?? false,
            supportsSecondary: resolution.supportsSecondary ?? false,
            summary: resolution.resolutionSummary,
            requiresHumanReview: true,
            checkedAt: new Date().toISOString(),
          });
        }
      } catch {
        // Adjudicator failure escalates disputes safely to human review
      }
    }

    // 4. Persist structured DisagreementRecord rows for interactive panel & review queue
    const disagreements = await this.persistDisagreements({
      analysisId,
      documentId,
      findings: updatedFindings,
      thirdModelResults,
    });

    const counts = this.computeCounts(updatedFindings);
    const comparableCount =
      counts.fullAgreement + counts.partialAgreement + counts.disagreement + counts.evidenceMismatch;
    const agreementPercentage =
      comparableCount > 0
        ? Math.round(((counts.fullAgreement + counts.partialAgreement * 0.5) / comparableCount) * 100)
        : null;

    const verificationRecord = await db.insert('verifications', {
      analysisId,
      documentId,
      primaryProvider,
      primaryModel,
      verifierProvider: servedVerifierProvider,
      verifierModel: servedVerifierModel,
      adjudicatorProvider,
      adjudicatorModel,
      independentVerificationAvailable: true,
      notice: `Independent cross-provider verification completed (${primaryProvider}:${primaryModel} vs ${servedVerifierProvider}:${servedVerifierModel}).`,
      legalWarning: LEGAL_WARNING,
      agreementPercentage,
      counts,
      disputes,
    });

    return { updatedFindings, verificationRecord, disagreements };
  }

  static async persistDisagreements(params: {
    analysisId: string;
    documentId: string;
    findings: RiskFinding[];
    thirdModelResults?: Map<string, NonNullable<DisagreementRecord['thirdModelOutput']>>;
  }): Promise<DisagreementRecord[]> {
    const saved: DisagreementRecord[] = [];
    for (const f of params.findings) {
      const isDisputed =
        f.verificationStatus === 'DISAGREEMENT' ||
        f.verificationStatus === 'EVIDENCE_MISMATCH' ||
        f.verificationStatus === 'UNSUPPORTED' ||
        f.verificationStatus === 'UNVERIFIABLE' ||
        f.verificationStatus === 'UNVERIFIED_UNIQUE' ||
        (f.verificationStatus === 'PARTIAL_AGREEMENT' &&
          Boolean(f.fieldDifferences?.some((d) => !d.matches)));

      if (!isDisputed) continue;

      const thirdModelOutput = params.thirdModelResults?.get(f.findingId) ?? null;

      const rec = await db.insert('disagreements', {
        analysisId: params.analysisId,
        documentId: params.documentId,
        findingId: f.findingId,
        title: f.title,
        clauseReference: f.clauseReference,
        sourceQuote: f.sourceQuote,
        verificationStatus: f.verificationStatus,
        primaryOutput: {
          provider: f.primaryProvider,
          model: f.primaryModel,
          category: f.category,
          severity: f.severity,
          explanation: f.explanation,
          recommendation: f.recommendation,
          confidence: f.confidence,
          evidenceVerified: f.evidenceVerified,
        },
        secondaryOutput: {
          provider: f.verifierProvider ?? null,
          model: f.verifierModel ?? null,
          agreesWithFinding:
            f.verificationStatus === 'DISAGREEMENT'
              ? false
              : f.verifierSeverity
                ? true
                : null,
          category: f.verifierCategory ?? null,
          severity: f.verifierSeverity ?? null,
          explanation: f.verifierExplanation ?? null,
          recommendation: f.verifierRecommendation ?? null,
          missingInformation: f.verifierMissingInformation ?? null,
          evidenceQuoteValid:
            f.verificationStatus === 'EVIDENCE_MISMATCH' || f.verificationStatus === 'UNSUPPORTED'
              ? false
              : f.verifierSeverity
                ? true
                : null,
        },
        thirdModelOutput,
        fieldDifferences: f.fieldDifferences || [],
        resolutionStatus: thirdModelOutput ? 'RECHECKED' : 'OPEN',
      });
      saved.push(rec);
    }
    return saved;
  }

  /**
   * Level 2 Independent Third-Model Recheck for a specific finding.
   */
  static async recheckFindingWithThirdModel(params: {
    user: UserDTO;
    findingId: string;
    analysisId?: string;
    ipAddress?: string;
  }): Promise<{
    disagreement: DisagreementRecord;
    analysis: ContractAnalysisRecord;
    verification: VerificationResultRecord | null;
  }> {
    let disagreement = params.analysisId
      ? await db.findOne(
          'disagreements',
          (d) => d.findingId === params.findingId && d.analysisId === params.analysisId
        )
      : await db.findOne('disagreements', (d) => d.findingId === params.findingId);

    const analysis = params.analysisId
      ? await db.findById('analyses', params.analysisId)
      : disagreement
        ? await db.findById('analyses', disagreement.analysisId)
        : await db.findOne('analyses', (a) => a.findings.some((f) => f.findingId === params.findingId));

    if (!analysis) {
      throw new Error('Analysis containing finding was not found.');
    }

    const findingIdx = analysis.findings.findIndex((f) => f.findingId === params.findingId);
    if (findingIdx === -1) {
      throw new Error('Finding not found in analysis.');
    }
    const finding = analysis.findings[findingIdx];

    const doc = await db.findById('documents', analysis.documentId);
    if (!doc) {
      throw new Error('Associated contract document not found.');
    }

    const analysisOrg = analysis.organizationId || doc.organizationId || 'org-default';
    const userOrg = params.user.organizationId || 'org-default';
    if (
      params.user.role !== 'SUPER_ADMIN' &&
      analysis.ownerId !== params.user.id &&
      analysisOrg !== userOrg
    ) {
      const err: any = new Error('Access denied: contract belongs to another organization.');
      err.statusCode = 403;
      err.code = 'ORG_BOUNDARY_DENIED';
      throw err;
    }

    const [health, modelOverrides] = await Promise.all([
      aiGateway.getRoutingHealthMap(),
      aiGateway.getResolvedDefaultModels(),
    ]);
    const models = await ModelRegistry.listModels(aiGateway.getConfiguredMap(), health, modelOverrides);
    const routing = ModelRouter.selectModels({
      models,
      policy: 'accuracy_optimized',
      mode: 'auto',
      estimatedInputTokens: 1200,
    });

    const candidate =
      models.find(
        (m) =>
          m.configured &&
          isModelRoutableStatus(m.availability) &&
          m.provider !== finding.primaryProvider &&
          m.provider !== finding.verifierProvider
      ) ||
      routing.adjudicator ||
      routing.verifier ||
      routing.primary;

    if (!candidate) {
      throw new Error('No reachable AI model is configured to run additional third-model verification.');
    }

    const adjPrompt = PromptRegistry.getPrompt('disagreement_resolution');
    const adjContent = PromptRegistry.wrapUntrustedContract(
      doc.extractedText.slice(0, 18000),
      `RE-CHECK THIS SPECIFIC DISPUTED FINDING:\n` +
        JSON.stringify({
          findingId: finding.findingId,
          title: finding.title,
          clauseReference: finding.clauseReference,
          sourceQuote: finding.sourceQuote,
          primary: {
            provider: finding.primaryProvider,
            severity: finding.severity,
            category: finding.category,
            explanation: finding.explanation,
          },
          secondary: {
            provider: finding.verifierProvider,
            severity: finding.verifierSeverity,
            category: finding.verifierCategory,
            explanation: finding.verifierExplanation,
          },
          fieldDifferences: finding.fieldDifferences || [],
        })
    );

    const adjRes = await runWithSchemaRepair({
      userId: params.user.id,
      organizationId: doc.organizationId || params.user.organizationId || 'org-default',
      contractId: doc.id,
      contractVersionId: doc.currentVersion ?? 1,
      provider: candidate.provider,
      model: candidate.modelId,
      systemInstruction: adjPrompt.systemTemplate,
      userContent: adjContent,
      schema: AdjudicatorOutputSchema,
      operation: `third_model_recheck_${finding.findingId}`,
      role: 'ADJUDICATOR',
      workflowId: analysis.workflowId,
      analysisId: analysis.id,
      allowFallback: Boolean(db.getSystemConfig().fallbackEnabled),
    });

    const resItem = adjRes.data.resolutions[0] || {
      findingId: finding.findingId,
      recommendedSeverity: finding.severity,
      assessedCategory: finding.category,
      supportsPrimary: false,
      supportsSecondary: false,
      resolutionSummary: 'Independent re-check completed; human legal review recommended.',
      requiresHumanEscalation: true,
    };

    const thirdModelOutput: NonNullable<DisagreementRecord['thirdModelOutput']> = {
      provider: adjRes.servedProvider,
      model: adjRes.servedModel,
      assessedSeverity: resItem.recommendedSeverity,
      assessedCategory: resItem.assessedCategory,
      supportsPrimary: resItem.supportsPrimary ?? false,
      supportsSecondary: resItem.supportsSecondary ?? false,
      summary: resItem.resolutionSummary,
      requiresHumanReview: true,
      checkedAt: new Date().toISOString(),
    };

    if (disagreement) {
      disagreement = (await db.updateById('disagreements', disagreement.id, {
        thirdModelOutput,
        resolutionStatus: 'RECHECKED',
      }))!;
    } else {
      disagreement = await db.insert('disagreements', {
        analysisId: analysis.id,
        documentId: analysis.documentId,
        findingId: finding.findingId,
        title: finding.title,
        clauseReference: finding.clauseReference,
        sourceQuote: finding.sourceQuote,
        verificationStatus: finding.verificationStatus,
        primaryOutput: {
          provider: finding.primaryProvider,
          model: finding.primaryModel,
          category: finding.category,
          severity: finding.severity,
          explanation: finding.explanation,
          recommendation: finding.recommendation,
          confidence: finding.confidence,
          evidenceVerified: finding.evidenceVerified,
        },
        secondaryOutput: {
          provider: finding.verifierProvider ?? null,
          model: finding.verifierModel ?? null,
          agreesWithFinding: finding.verifierSeverity ? true : null,
          category: finding.verifierCategory ?? null,
          severity: finding.verifierSeverity ?? null,
          explanation: finding.verifierExplanation ?? null,
          recommendation: finding.verifierRecommendation ?? null,
          missingInformation: finding.verifierMissingInformation ?? null,
          evidenceQuoteValid: finding.evidenceVerified,
        },
        thirdModelOutput,
        fieldDifferences: finding.fieldDifferences || [],
        resolutionStatus: 'RECHECKED',
      });
    }

    const updatedFindings = [...analysis.findings];
    updatedFindings[findingIdx] = {
      ...finding,
      adjudicatorProvider: thirdModelOutput.provider,
      adjudicatorModel: thirdModelOutput.model,
      adjudicatorDecision: `${thirdModelOutput.assessedSeverity}: ${thirdModelOutput.summary}`,
      reviewStatus: finding.reviewStatus === 'NONE' ? 'PENDING_REVIEW' : finding.reviewStatus,
    };

    const updatedAnalysis = (await db.updateById('analyses', analysis.id, {
      findings: updatedFindings,
      adjudicatorProvider: thirdModelOutput.provider,
      adjudicatorModel: thirdModelOutput.model,
    }))!;

    const verification = await db.findOne('verifications', (v) => v.analysisId === analysis.id);
    if (verification) {
      const updatedDisputes = verification.disputes.map((d) =>
        d.findingId === finding.findingId
          ? { ...d, adjudicatorResolution: `${thirdModelOutput.assessedSeverity}: ${thirdModelOutput.summary}` }
          : d
      );
      await db.updateById('verifications', verification.id, {
        adjudicatorProvider: thirdModelOutput.provider,
        adjudicatorModel: thirdModelOutput.model,
        disputes: updatedDisputes,
      });
    }

    await recordAuditLog({
      actor: params.user,
      action: 'THIRD_MODEL_RECHECK',
      resourceType: 'RiskFinding',
      resourceId: finding.findingId,
      status: 'SUCCESS',
      details: `3rd-model recheck via ${thirdModelOutput.provider}:${thirdModelOutput.model} -> ${thirdModelOutput.assessedSeverity}`,
      ipAddress: params.ipAddress,
    });

    const refreshedVer = await db.findOne('verifications', (v) => v.analysisId === analysis.id);
    return { disagreement, analysis: updatedAnalysis, verification: refreshedVer };
  }

  /**
   * Resolves or escalates a disagreement from the Interactive Disagreement Review Panel.
   */
  static async resolveDisagreement(params: {
    user: UserDTO;
    findingId: string;
    analysisId: string;
    action: 'APPROVE_PRIMARY' | 'APPROVE_SECONDARY' | 'MODIFY_FINAL' | 'MARK_UNRESOLVED' | 'SEND_HUMAN_REVIEW';
    finalSeverity?: RiskSeverity;
    finalExplanation?: string;
    finalRecommendation?: string;
    notes: string;
    humanConfirmed: boolean;
    ipAddress?: string;
  }): Promise<{
    disagreement: DisagreementRecord | null;
    analysis: ContractAnalysisRecord;
    verification: VerificationResultRecord | null;
  }> {
    const analysis = await db.findById('analyses', params.analysisId);
    if (!analysis) {
      throw new Error('Analysis not found');
    }

    const findingIdx = analysis.findings.findIndex((f) => f.findingId === params.findingId);
    if (findingIdx === -1) {
      throw new Error('Finding not found in analysis');
    }

    const finding = analysis.findings[findingIdx];

    const doc = await db.findById('documents', analysis.documentId);
    const analysisOrg = analysis.organizationId || doc?.organizationId || 'org-default';
    const userOrg = params.user.organizationId || 'org-default';
    if (
      params.user.role !== 'SUPER_ADMIN' &&
      analysis.ownerId !== params.user.id &&
      analysisOrg !== userOrg
    ) {
      const err: any = new Error('Access denied: cannot resolve disagreements outside your organization.');
      err.statusCode = 403;
      err.code = 'ORG_BOUNDARY_DENIED';
      throw err;
    }

    if (
      params.action === 'APPROVE_PRIMARY' ||
      params.action === 'APPROVE_SECONDARY' ||
      params.action === 'MODIFY_FINAL'
    ) {
      const mappedDecision =
        params.action === 'APPROVE_PRIMARY'
          ? 'APPROVED'
          : params.action === 'APPROVE_SECONDARY'
            ? 'OVERRIDDEN'
            : 'SEVERITY_MODIFIED';

      const rule = BusinessRuleEngine.canReviewFinding({
        reviewer: params.user,
        analysis,
        finding,
        decision: mappedDecision,
        humanConfirmed: params.humanConfirmed,
        documentOrganizationId: doc?.organizationId,
      });

      if (!rule.allowed) {
        const err: any = new Error(rule.reason);
        err.statusCode = rule.requiresHumanConfirmation ? 409 : 403;
        err.code = rule.code;
        err.requiresHumanConfirmation = rule.requiresHumanConfirmation;
        throw err;
      }
    }

    let updatedFinding: RiskFinding = { ...finding };
    let nextResolutionStatus: DisagreementRecord['resolutionStatus'] = 'OPEN';

    if (params.action === 'APPROVE_PRIMARY') {
      nextResolutionStatus = 'APPROVED_PRIMARY';
      updatedFinding = {
        ...finding,
        reviewStatus: 'APPROVED',
        reviewedBy: params.user.name,
        reviewNotes: params.notes,
        includedInVerifiedScore: finding.evidenceVerified,
      };
    } else if (params.action === 'APPROVE_SECONDARY') {
      nextResolutionStatus = 'APPROVED_SECONDARY';
      updatedFinding = {
        ...finding,
        severity: finding.verifierSeverity || finding.severity,
        category: (finding.verifierCategory as RiskCategory) || finding.category,
        explanation: finding.verifierExplanation || finding.explanation,
        recommendation: finding.verifierRecommendation || finding.recommendation,
        reviewStatus: 'OVERRIDDEN',
        reviewedBy: params.user.name,
        reviewNotes: params.notes,
        includedInVerifiedScore: finding.evidenceVerified,
      };
    } else if (params.action === 'MODIFY_FINAL') {
      nextResolutionStatus = 'MODIFIED';
      updatedFinding = {
        ...finding,
        severity: params.finalSeverity || finding.severity,
        explanation: params.finalExplanation?.trim() || finding.explanation,
        recommendation: params.finalRecommendation?.trim() || finding.recommendation,
        reviewStatus: 'SEVERITY_MODIFIED',
        reviewedBy: params.user.name,
        reviewNotes: params.notes,
        includedInVerifiedScore: finding.evidenceVerified,
      };
    } else if (params.action === 'MARK_UNRESOLVED') {
      nextResolutionStatus = 'UNRESOLVED';
      updatedFinding = {
        ...finding,
        reviewStatus: 'PENDING_REVIEW',
        reviewNotes: params.notes,
        includedInVerifiedScore: false,
      };
    } else {
      nextResolutionStatus = 'ESCALATED_HUMAN';
      updatedFinding = {
        ...finding,
        reviewStatus: 'PENDING_REVIEW',
        reviewNotes: params.notes,
      };
    }

    const updatedFindings = [...analysis.findings];
    updatedFindings[findingIdx] = updatedFinding;

    const riskScoring = computeDeterministicRiskScore(updatedFindings);
    const updatedAnalysis = (await db.updateById('analyses', analysis.id, {
      findings: updatedFindings,
      riskScoring,
    }))!;

    const existingDisagreement = await db.findOne(
      'disagreements',
      (d) => d.analysisId === analysis.id && d.findingId === params.findingId
    );
    let updatedDisagreement: DisagreementRecord | null = null;
    if (existingDisagreement) {
      updatedDisagreement = await db.updateById('disagreements', existingDisagreement.id, {
        resolutionStatus: nextResolutionStatus,
        resolvedBy: params.user.name,
        resolutionNotes: params.notes,
        finalSeverity: updatedFinding.severity,
        finalExplanation: updatedFinding.explanation,
        finalRecommendation: updatedFinding.recommendation,
        resolvedAt: new Date().toISOString(),
      });
    }

    await db.insert('reviews', {
      analysisId: analysis.id,
      findingId: finding.findingId,
      documentId: analysis.documentId,
      documentOwnerId: analysis.ownerId,
      reviewerId: params.user.id,
      reviewerName: params.user.name,
      reviewerRole: params.user.role,
      decision:
        params.action === 'APPROVE_PRIMARY'
          ? 'APPROVED'
          : params.action === 'APPROVE_SECONDARY'
            ? 'OVERRIDDEN'
            : params.action === 'MODIFY_FINAL'
              ? 'SEVERITY_MODIFIED'
              : 'REQUEST_MORE_ANALYSIS',
      previousStatus: finding.reviewStatus,
      newStatus: updatedFinding.reviewStatus,
      previousSeverity: finding.severity,
      newSeverity: updatedFinding.severity,
      assignedReviewerId: updatedFinding.assignedReviewerId ?? null,
      comment: params.action,
      justification: params.notes,
      humanConfirmed: params.humanConfirmed,
    });

    const verification = await db.findOne('verifications', (v) => v.analysisId === analysis.id);
    if (verification) {
      const updatedDisputes = verification.disputes.map((d) =>
        d.findingId === finding.findingId
          ? {
              ...d,
              requiresHumanReview:
                nextResolutionStatus === 'UNRESOLVED' || nextResolutionStatus === 'ESCALATED_HUMAN',
              adjudicatorResolution: `${nextResolutionStatus}: ${params.notes}`,
            }
          : d
      );
      await db.updateById('verifications', verification.id, {
        disputes: updatedDisputes,
      });
    }

    await recordAuditLog({
      actor: params.user,
      action: 'DISAGREEMENT_RESOLVED',
      resourceType: 'RiskFinding',
      resourceId: finding.findingId,
      status: 'SUCCESS',
      details: `${params.action} on analysis ${analysis.id} (${finding.severity} -> ${updatedFinding.severity})`,
      ipAddress: params.ipAddress,
    });

    const refreshedVer = await db.findOne('verifications', (v) => v.analysisId === analysis.id);
    return { disagreement: updatedDisagreement, analysis: updatedAnalysis, verification: refreshedVer };
  }

  static computeCounts(findings: RiskFinding[]) {
    return {
      fullAgreement: findings.filter((f) => f.verificationStatus === 'FULL_AGREEMENT').length,
      partialAgreement: findings.filter((f) => f.verificationStatus === 'PARTIAL_AGREEMENT').length,
      disagreement: findings.filter((f) => f.verificationStatus === 'DISAGREEMENT').length,
      evidenceMismatch: findings.filter((f) => f.verificationStatus === 'EVIDENCE_MISMATCH').length,
      unverifiable: findings.filter((f) => f.verificationStatus === 'UNVERIFIABLE').length,
      unverifiedUnique: findings.filter((f) => f.verificationStatus === 'UNVERIFIED_UNIQUE').length,
      unsupported: findings.filter((f) => f.verificationStatus === 'UNSUPPORTED').length,
    };
  }
}
