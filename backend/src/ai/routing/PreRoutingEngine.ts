import { env } from '../../config/env.ts';
import {
  ComplexityAnalysisResult,
  ComplexityLevel,
  CrossClauseConflict,
  PreRoutingSummary,
  TokenAnalysisResult,
} from '../../../../shared/types.ts';
import { getFixedRoutingModels } from '../usage/pricingConfig.ts';
import { GeminiProvider } from '../providers/GeminiProvider.ts';
import { detectDeterministicContradictions } from '../../analysis/DocumentProcessor.ts';

const geminiProviderForTokens = new GeminiProvider();

export const COMPLEXITY_WEIGHTS = {
  tokenWeight: 0.2,
  clauseWeight: 0.25,
  riskWeight: 0.35,
  dependencyWeight: 0.2,
} as const;

export function getComplexityThresholds() {
  const lowMax = Math.max(10, Math.min(60, env.COMPLEXITY_LOW_MAX ?? 35));
  return { lowMax, mediumMax: lowMax };
}

function estimateBpeTokens(text: string): { tokens: number; wordCount: number; charCount: number } {
  const charCount = text.length;
  const wordCount = text.trim().split(/\s+/).filter(Boolean).length;
  const symbolMatches = text.match(/[^\w\s]/g)?.length ?? 0;
  // Blend subword-per-word (~1.33) + char heuristic + punctuation/legal numbering overhead
  const wordBased = Math.ceil(wordCount * 1.33 + symbolMatches * 0.15);
  const charBased = Math.ceil(charCount / 3.8);
  const tokens = Math.max(wordBased, charBased, wordCount > 0 ? 1 : 0);
  return { tokens, wordCount, charCount };
}

function detectRepetitiveBoilerplate(text: string, wordCount: number): {
  isRepetitive: boolean;
  uniquenessRatio: number;
} {
  if (wordCount < 2500) {
    return { isRepetitive: false, uniquenessRatio: 1 };
  }
  const segments = text
    .split(/(?:\n+|(?<=[.?!])\s+)/)
    .map((s) => s.trim().toLowerCase().replace(/\d+/g, '#'))
    .filter((s) => s.length >= 25);
  if (segments.length < 15) {
    return { isRepetitive: false, uniquenessRatio: 1 };
  }
  const unique = new Set(segments);
  const uniquenessRatio = Number((unique.size / segments.length).toFixed(3));
  return {
    isRepetitive: uniquenessRatio < 0.52,
    uniquenessRatio,
  };
}

function countStructuralClauses(text: string, wordCount: number, detectedCategoryCount: number): number {
  const headingMatches = text.match(
    /(?:^|\n)\s*(?:article\s+[ivxlcdm\d]+|section\s+\d+(?:\.\d+)*|clause\s+\d+(?:\.\d+)*|\d+\.\d*(?:\.\d+)*\s+[A-Z][A-Za-z]|[A-Z]\.\s+[A-Z])/gim
  );
  const headingCount = headingMatches ? headingMatches.length : 0;
  const heuristicFromWords = Math.max(2, Math.round(wordCount / 210));
  if (headingCount >= 2) {
    return Math.max(headingCount, Math.min(headingCount + 4, heuristicFromWords), detectedCategoryCount);
  }
  return Math.max(detectedCategoryCount, heuristicFromWords);
}

export class PreRoutingEngine {
  static async analyzeContract(text: string, _category: string = 'Other'): Promise<PreRoutingSummary> {
    const bpe = estimateBpeTokens(text);
    const { wordCount, charCount } = bpe;
    let estTokens = bpe.tokens;
    let tokenizerMethod: TokenAnalysisResult['tokenizerMethod'] = 'bpe_calibrated';

    if (geminiProviderForTokens.isConfigured() && charCount < 300000) {
      const realCount = await geminiProviderForTokens.countTokens(text);
      if (typeof realCount === 'number' && realCount > 0) {
        estTokens = realCount;
        tokenizerMethod = 'gemini_count_tokens';
      }
    }

    const systemPromptTokens = 850;
    const instructionTokens = 450;
    const contextOverheadTokens = 300;
    const safetyMarginTokens = 500;
    const expectedOutputTokens = Math.min(8192, Math.max(800, Math.ceil(estTokens * 0.35)));
    const totalRequiredTokens =
      estTokens +
      systemPromptTokens +
      instructionTokens +
      contextOverheadTokens +
      safetyMarginTokens +
      expectedOutputTokens;

    const fixedModels = getFixedRoutingModels();
    const modelChecks = (['LOW', 'HIGH'] as ComplexityLevel[]).map((routingLevel) => {
      const def = fixedModels[routingLevel];
      const contextWindow = routingLevel === 'HIGH' ? 1_000_000 : 128_000;
      const maxOutputTokens = routingLevel === 'HIGH' ? 65536 : 32768;
      const usableInputBudget = contextWindow - maxOutputTokens - 1000;
      const fitsSinglePass = totalRequiredTokens <= usableInputBudget;
      const requiresChunking = !fitsSinglePass;
      const plannedChunks = requiresChunking
        ? Math.ceil(estTokens / Math.max(8000, usableInputBudget * 0.75))
        : 1;
      return {
        routingLevel,
        provider: def.provider,
        model: def.model,
        contextWindow,
        maxOutputTokens,
        fitsSinglePass,
        usableInputBudget,
        requiresChunking,
        plannedChunks,
      };
    });

    const tokens: TokenAnalysisResult = {
      characterCount: charCount,
      wordCount,
      estimatedInputTokens: estTokens,
      expectedOutputTokens,
      systemPromptTokens,
      instructionTokens,
      contextOverheadTokens,
      safetyMarginTokens,
      totalRequiredTokens,
      tokenizerMethod,
      modelChecks,
    };

    // 2. Clause & Structural Analysis (25%)
    const detectedClauseCategories: string[] = [];
    const clauseKeywords = [
      { name: 'Confidentiality', regex: /confidential|non-disclosure|trade secret/i },
      { name: 'Limitation of Liability', regex: /limitation of liability|aggregate liability|shall not exceed/i },
      { name: 'Indemnification', regex: /indemnif|hold harmless|defend and indemnify/i },
      { name: 'Payment Terms', regex: /payment|invoice|net\s*\d+|subscription fee|compensation/i },
      { name: 'Termination', regex: /terminat|cancel|default|expire|notice period/i },
      { name: 'Intellectual Property', regex: /intellectual property|patent|copyright|trademark|license|deliverables/i },
      { name: 'Governing Law', regex: /governing law|jurisdiction|courts of|venue/i },
      { name: 'Dispute Resolution', regex: /dispute|arbitration|mediation|litigation/i },
      { name: 'Data Protection', regex: /data protection|gdpr|privacy|personal data|ccpa|dpa/i },
      { name: 'Service Level Agreement', regex: /\bsla\b|service level|uptime|availability|service credit/i },
      { name: 'Force Majeure', regex: /force majeure|act of god|natural disaster/i },
      { name: 'Warranties', regex: /warranty|warranties|merchantability|fitness for a particular purpose/i },
      { name: 'Subcontracting', regex: /subcontract|sub-contract|subprocessor|third-party vendor/i },
      { name: 'Employment & Compensation', regex: /\bsalary\b|\bemployer\b|\bemployee\b|at-will|probation|severance|benefits/i },
      { name: 'Lease & Premises', regex: /\blandlord\b|\btenant\b|\bpremises\b|\bmonthly rent\b|security deposit|sublease/i },
      { name: 'Supply & Delivery', regex: /\bsupplier\b|\bpurchase order\b|\bdelivery\b|\binspection\b|\breplacement\b/i },
      { name: 'Loan & Credit', regex: /\bborrower\b|\blender\b|\bprincipal\b|\binterest rate\b|\bcollateral\b/i },
    ];

    for (const ck of clauseKeywords) {
      if (ck.regex.test(text)) {
        detectedClauseCategories.push(ck.name);
      }
    }
    if (detectedClauseCategories.length === 0) {
      detectedClauseCategories.push('General Provisions', 'Obligations');
    }

    const clauseCount = countStructuralClauses(text, wordCount, detectedClauseCategories.length);

    const obligationMatches = text.match(/\b(shall|must|agrees to|covenants|is obligated to|undertakes to)\b/gi)?.length ?? 0;
    const conditionalMatches =
      text.match(/\b(unless|provided that|subject to|notwithstanding|in the event that|except as)\b/gi)?.length ?? 0;
    const ambiguityMatches =
      text.match(/\b(reasonable efforts|commercially reasonable|sole discretion|from time to time|best efforts|as mutually agreed)\b/gi)?.length ?? 0;
    const partyMatches =
      text.match(/\b(provider|vendor|customer|client|licensor|licensee|subcontractor|affiliate|guarantor|third party)\b/gi) ?? [];
    const multiPartyCount = new Set(partyMatches.map((m) => m.toLowerCase())).size;

    const obligationDensityScore = Math.min(100, Math.round((obligationMatches / Math.max(1, clauseCount)) * 18));
    const conditionalDensityScore = Math.min(100, Math.round((conditionalMatches / Math.max(1, clauseCount)) * 22));

    const clauseComplexity: ComplexityLevel =
      clauseCount > 24 || wordCount > 7500
        ? 'HIGH'
        : clauseCount >= 8 || wordCount >= 1100
          ? 'MEDIUM'
          : 'LOW';

    // 3. Contractual Risk Triggers (35%)
    const criticalTriggers: Array<{ label: string; regex: RegExp; category: string }> = [
      {
        label: 'Unlimited or uncapped liability',
        regex: /unlimited liability|uncapped liability|liability[^.]{0,60}unlimited|no limitation of liability|waives? all caps/i,
        category: 'Liability Risks',
      },
      {
        label: 'Uncapped or sole-negligence indemnification',
        regex: /unlimited indemnif|uncapped indemnif|indemnif[^.]{0,80}(?:uncapped|unlimited|sole negligence)/i,
        category: 'Indemnification Risks',
      },
      {
        label: 'Unilateral modification or price escalation without consent',
        regex: /unilateral(?:ly)?\s+(?:modify|amend|increase|change)\s+(?:fee|price|pricing|terms)|increase fees at its sole discretion/i,
        category: 'Financial Risk',
      },
      {
        label: 'Heavy liquidated damages or non-refundable penalty lock-in',
        regex: /liquidated damages|immediate acceleration of all fees|non-refundable[^.]{0,40}entire term|forfeit all fees/i,
        category: 'Financial Risk',
      },
      {
        label: 'Perpetual irrevocable license or total IP assignment without carve-out',
        regex: /perpetual,?\s+irrevocable[^.]{0,60}(?:worldwide|royalty-free)\s+license|assigns all background intellectual property/i,
        category: 'Intellectual Property Risks',
      },
      {
        label: 'Unrestricted cross-border or third-party data transfer without safeguards',
        regex: /unrestricted data transfer|sell or share customer personal data|no data breach notification/i,
        category: 'Data Protection Risks',
      },
    ];

    const highRiskTriggers: Array<{ regex: RegExp; category: string }> = [
      { regex: /indemnif|hold harmless/i, category: 'Indemnification Risks' },
      { regex: /consequential damages|indirect damages|gross negligence|willful misconduct/i, category: 'Liability Risks' },
      { regex: /termination for convenience|immediate termination|without cause|auto(?:matic)?ally renew/i, category: 'Termination Risks' },
      { regex: /late fee|interest rate|penalty|audit rights|minimum commitment/i, category: 'Financial Risk' },
      { regex: /gdpr|ccpa|personal data|breach notification|subprocessor/i, category: 'Data Protection Risks' },
      { regex: /intellectual property|background ip|work made for hire|source code escrow/i, category: 'Intellectual Property Risks' },
    ];

    const detectedRiskCategories: string[] = [];
    const criticalTriggerLabels: string[] = [];
    let criticalRiskCount = 0;
    let highRiskCount = 0;

    for (const ct of criticalTriggers) {
      if (ct.regex.test(text)) {
        criticalRiskCount += 1;
        criticalTriggerLabels.push(ct.label);
        if (!detectedRiskCategories.includes(ct.category)) {
          detectedRiskCategories.push(ct.category);
        }
      }
    }

    for (const ht of highRiskTriggers) {
      if (ht.regex.test(text)) {
        highRiskCount += 1;
        if (!detectedRiskCategories.includes(ht.category)) {
          detectedRiskCategories.push(ht.category);
        }
      }
    }

    // 4. Cross-Clause Dependencies & Conflicts (20%) — All 8 rules
    const crossClauseConflicts: CrossClauseConflict[] = [];
    const hasLiability = /liability|aggregate cap|shall not exceed/i.test(text);
    const hasIndemnity = /indemnif|hold harmless/i.test(text);
    const hasConfidentiality = /confidential|non-disclosure|proprietary/i.test(text);
    const hasTermination = /terminat|cancel|expire/i.test(text);
    const hasSurvivalOrPostTerm = /surviv|post-termination|upon termination|transition assistance|return or destroy/i.test(text);
    const hasDataProtection = /data protection|gdpr|personal data|ccpa|dpa|breach/i.test(text);
    const hasPayment = /payment|invoice|fee|pricing/i.test(text);
    const hasRenewal = /renew|auto-renew|automatic renewal|notice period/i.test(text);
    const hasSla = /\bsla\b|service level|uptime|service credit|availability/i.test(text);
    const hasIp = /intellectual property|\bip\b|deliverable|copyright|patent|license/i.test(text);
    const hasBackgroundIp = /background ip|pre-existing|license-back|derivative work|open source/i.test(text);
    const hasGovLaw = /governing law|jurisdiction|venue/i.test(text);
    const hasArbitration = /arbitrat|jams|aaa rules|icdr|dispute resolution/i.test(text);

    // Rule 1: Liability Cap vs Indemnification
    if (hasLiability && hasIndemnity) {
      const explicitCarveout = /notwithstanding[^.]{0,60}liability|excluded from[^.]{0,40}cap|indemnification[^.]{0,50}uncapped/i.test(text);
      crossClauseConflicts.push({
        conflictId: 'CONF-INDEM-LIAB',
        clauseIds: ['C-LIAB', 'C-INDEM'],
        clauseTitles: ['Limitation of Liability', 'Indemnification'],
        severity: criticalRiskCount > 0 || explicitCarveout ? 'CRITICAL' : 'HIGH',
        description: explicitCarveout
          ? 'Indemnification obligations explicitly carve out or override the general limitation of liability cap.'
          : 'Indemnification and limitation of liability provisions interact; carve-out precedence requires verification.',
        impact: 'Could expose a party to uncapped third-party indemnity payouts despite the general cap.',
        recommendation: 'Explicitly clarify whether indemnification claims fall inside or outside the aggregate liability cap.',
      });
    }

    // Rule 2: Termination vs Post-Termination / Payment / Survival Obligations
    if (hasTermination && hasSurvivalOrPostTerm) {
      crossClauseConflicts.push({
        conflictId: 'CONF-TERM-SURV',
        clauseIds: ['C-TERM', 'C-SURV'],
        clauseTitles: ['Termination', 'Survival & Post-Termination Obligations'],
        severity: 'MEDIUM',
        description: 'Termination rights intersect with post-termination survival, wind-down, and accrued fee obligations.',
        impact: 'Potential ambiguity over fee refunds vs transition duties after early termination.',
        recommendation: 'Enumerate exact surviving sections and pro-rata refund rules upon termination.',
      });
    }

    // Rule 3: Confidentiality vs Data Protection / IP Disclosures
    if (hasConfidentiality && hasDataProtection) {
      crossClauseConflicts.push({
        conflictId: 'CONF-CONF-GDPR',
        clauseIds: ['C-CONF', 'C-GDPR'],
        clauseTitles: ['Confidentiality', 'Data Protection & Privacy'],
        severity: 'MEDIUM',
        description: 'Confidentiality disclosure exceptions must align with mandatory regulatory data breach reporting timelines.',
        impact: 'Confidentiality notice windows may conflict with 72-hour GDPR/regulatory reporting mandates.',
        recommendation: 'Ensure data protection addendum (DPA) breach reporting overrides general NDA notice delays.',
      });
    }

    // Rule 4: Payment / Pricing Changes vs Renewal / Cancellation Rights
    if (hasPayment && hasRenewal && /increase|adjust|uplift|auto-renew|automatic renewal/i.test(text)) {
      crossClauseConflicts.push({
        conflictId: 'CONF-PAY-RENEW',
        clauseIds: ['C-PAY', 'C-RENEW'],
        clauseTitles: ['Payment & Pricing Escalation', 'Renewal & Cancellation'],
        severity: /unilateral|sole discretion/i.test(text) ? 'HIGH' : 'MEDIUM',
        description: 'Fee escalation or pricing uplift mechanics interact with auto-renewal cancellation deadlines.',
        impact: 'Customer could be locked into a renewal term at higher unilateral pricing before opt-out rights trigger.',
        recommendation: 'Require advance written notice of fee increases prior to the renewal opt-out deadline.',
      });
    }

    // Rule 5: SLA vs Remedies / Credits / Liability Caps
    if (hasSla && (hasLiability || /credit|remedy|exclusive remedy/i.test(text))) {
      crossClauseConflicts.push({
        conflictId: 'CONF-SLA-LIAB',
        clauseIds: ['C-SLA', 'C-LIAB'],
        clauseTitles: ['Service Level Agreement', 'Remedies & Liability Cap'],
        severity: 'MEDIUM',
        description: 'SLA service-credit remedies must reconcile with chronic-failure termination and liability caps.',
        impact: 'Exclusive-remedy wording on SLA credits may inadvertently bar termination or damages for persistent outages.',
        recommendation: 'Carve out chronic SLA failure termination rights from sole-remedy service credit language.',
      });
    }

    // Rule 6: IP Ownership vs Background IP / License-Back
    if (hasIp && hasBackgroundIp) {
      crossClauseConflicts.push({
        conflictId: 'CONF-IP-BACK',
        clauseIds: ['C-IP', 'C-BACKIP'],
        clauseTitles: ['IP Ownership', 'Background IP & License-Back'],
        severity: /assigns all background/i.test(text) ? 'CRITICAL' : 'HIGH',
        description: 'Foreground IP assignment scope interacts with pre-existing background IP and embedded license grants.',
        impact: 'Broad assignment wording can accidentally transfer ownership of vendor core tools or pre-existing libraries.',
        recommendation: 'Explicitly schedule Background IP exclusions and grant a bounded non-exclusive license.',
      });
    }

    // Rule 7: Governing Law Jurisdiction vs Arbitration / Dispute Resolution
    if (hasGovLaw && hasArbitration) {
      const dualForumConflict = /courts of/i.test(text) && /arbitration/i.test(text);
      if (dualForumConflict) {
        crossClauseConflicts.push({
          conflictId: 'CONF-GOV-ARB',
          clauseIds: ['C-GOV', 'C-ARB'],
          clauseTitles: ['Governing Law & Venue', 'Mandatory Arbitration'],
          severity: 'HIGH',
          description: 'Exclusive judicial venue language coexists with binding arbitration clauses.',
          impact: 'Dual-forum ambiguity risks expensive preliminary litigation over arbitrability and venue.',
          recommendation: 'Limit judicial venue strictly to injunctive relief or arbitral award enforcement.',
        });
      }
    }

    // Rule 8: Auto-Renewal Notice Window vs Termination Notice Mismatch
    const renewalDays = text.match(/auto(?:matic)?ally renew[^.]{0,100}?(\d{1,3})\s*days/i)?.[1];
    const termDays = text.match(/terminat[^.]{0,100}?(\d{1,3})\s*days(?:\s*prior)?\s*written\s*notice/i)?.[1];
    if (renewalDays && termDays && Number(renewalDays) !== Number(termDays)) {
      crossClauseConflicts.push({
        conflictId: 'CONF-AUTOREN-TERM',
        clauseIds: ['C-AUTOREN', 'C-TERM'],
        clauseTitles: ['Auto-Renewal Notice', 'Termination Notice'],
        severity: Number(renewalDays) > Number(termDays) ? 'HIGH' : 'MEDIUM',
        description: `Auto-renewal non-renewal notice (${renewalDays} days) differs from general termination notice (${termDays} days).`,
        impact: 'Mismatched notice clocks cause missed non-renewal cutoffs and unintended multi-year lock-in.',
        recommendation: 'Harmonize non-renewal and termination notice windows to a single clear calendar deadline.',
      });
    }

    // 4b. Deterministic numeric/date/term contradictions across clauses
    const numericContradictions = detectDeterministicContradictions(text);
    for (const nc of numericContradictions) {
      if (!crossClauseConflicts.some((c) => c.conflictId === nc.conflictId)) {
        crossClauseConflicts.push(nc);
      }
    }

    // 5. Compute Normalized 0-100 Dimension Scores & Dampening
    const boilerplate = detectRepetitiveBoilerplate(text, wordCount);
    const repetitiveDampeningApplied = boilerplate.isRepetitive && criticalRiskCount === 0;

    let rawTokenScore = Math.min(100, Math.round((totalRequiredTokens / 28000) * 100));
    let rawClauseScore = Math.min(
      100,
      Math.round(clauseCount * 3.1 + Math.min(20, obligationDensityScore * 0.15 + conditionalDensityScore * 0.15 + multiPartyCount * 2))
    );

    if (repetitiveDampeningApplied) {
      rawTokenScore = Math.max(10, Math.round(rawTokenScore * 0.55));
      rawClauseScore = Math.max(10, Math.round(rawClauseScore * 0.52));
    }

    const tokenScore = Math.min(100, Math.max(0, rawTokenScore));
    const clauseScore = Math.min(100, Math.max(0, rawClauseScore));

    const riskScore = Math.min(
      100,
      Math.round(criticalRiskCount * 32 + highRiskCount * 11 + (ambiguityMatches > 2 ? 8 : 0))
    );

    const highSeverityConflicts = crossClauseConflicts.filter(
      (c) => c.severity === 'CRITICAL' || c.severity === 'HIGH'
    ).length;
    const dependencyScoreNorm = Math.min(
      100,
      Math.round(
        crossClauseConflicts.length * 18 +
          highSeverityConflicts * 14 +
          (multiPartyCount >= 3 ? 12 : 0) +
          (conditionalMatches >= 6 ? 10 : 0)
      )
    );

    const riskCount = Math.max(criticalRiskCount > 0 || highRiskCount > 0 ? 1 : 0, criticalRiskCount * 2 + highRiskCount);

    let rawComplexity = Math.round(
      tokenScore * COMPLEXITY_WEIGHTS.tokenWeight +
        clauseScore * COMPLEXITY_WEIGHTS.clauseWeight +
        riskScore * COMPLEXITY_WEIGHTS.riskWeight +
        dependencyScoreNorm * COMPLEXITY_WEIGHTS.dependencyWeight
    );

    const escalationReasons: string[] = [];
    const { lowMax } = getComplexityThresholds();

    if (criticalRiskCount > 0) {
      const highFloor = Math.max(76, lowMax + 1);
      if (rawComplexity < highFloor) {
        rawComplexity = highFloor;
      }
      escalationReasons.push(
        `Critical risk triggers detected (${criticalTriggerLabels.join('; ')}) -> escalated to HIGH complexity (${fixedModels.HIGH.provider}:${fixedModels.HIGH.model}).`
      );
    } else if (highSeverityConflicts >= 2) {
      const highFloor = Math.max(76, lowMax + 1);
      if (rawComplexity < highFloor) {
        rawComplexity = highFloor;
      }
      escalationReasons.push(
        `Multiple high-severity cross-clause conflicts (${highSeverityConflicts}) -> escalated to HIGH complexity (${fixedModels.HIGH.provider}:${fixedModels.HIGH.model}).`
      );
    }

    if (repetitiveDampeningApplied) {
      escalationReasons.push(
        `Repetitive boilerplate dampening applied (uniqueness ratio ${boilerplate.uniquenessRatio}) to prevent false HIGH routing.`
      );
    }

    const complexityScore = Math.min(100, Math.max(0, rawComplexity));
    const routingLevel: ComplexityLevel = complexityScore <= lowMax ? 'LOW' : 'HIGH';

    const selectedConfig = fixedModels[routingLevel];

    const complexityBreakdown: ComplexityAnalysisResult = {
      tokenScore,
      clauseScore,
      riskScore,
      dependencyScore: dependencyScoreNorm,
      complexityScore,
      routingLevel,
      clauseComplexity,
      escalationTriggered: escalationReasons.length > 0,
      escalationReasons,
      repetitiveDampeningApplied,
      ambiguityCount: ambiguityMatches,
      multiPartyCount,
      obligationDensityScore,
      conditionalDensityScore,
      weights: { ...COMPLEXITY_WEIGHTS },
    };

    const targetModelCheck = modelChecks.find((m) => m.routingLevel === routingLevel) || modelChecks[0];

    const selectionExplanation = `Routing Mode: AUTOMATIC · Complexity Score: ${complexityScore}/100 [LOW: 0–${lowMax}, HIGH: ${lowMax + 1}–100] · Level: ${routingLevel} · Selected Primary: ${selectedConfig.label} (${selectedConfig.provider}:${selectedConfig.model}) · Fallback: ${selectedConfig.fallbackProvider}:${selectedConfig.fallbackModel}. ${selectedConfig.rationale}`;

    return {
      tokens,
      clauseCount,
      riskCount,
      criticalRiskCount,
      highRiskCount,
      detectedClauseCategories,
      detectedRiskCategories,
      clauseComplexity,
      dependencyScore: dependencyScoreNorm,
      crossClauseConflicts,
      complexityBreakdown,
      selectedProvider: selectedConfig.provider,
      selectedModel: selectedConfig.model,
      routingLevel,
      selectionExplanation,
      fitsSinglePass: targetModelCheck.fitsSinglePass,
      requiresChunking: targetModelCheck.requiresChunking,
      plannedChunks: targetModelCheck.plannedChunks,
    };
  }
}
