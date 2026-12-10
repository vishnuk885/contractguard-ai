import { getLanguageDefinition } from '../../../shared/languages.ts';
import {
  ConsistencyCheckItem,
  ContractCategory,
  ExtractedEntityItem,
  GrammarIssue,
  LanguageDetectionResult,
  NLPAnalysisRecord,
  NLPClauseItem,
  NLPRiskItem,
  ReadabilityProfile,
  SegmentLanguageInfo,
  SemanticAnalysisResult,
  SentenceFormationSuggestion,
  SpellingIssue,
} from '../../../shared/types.ts';
import {
  detectDeterministicContradictions,
  detectDocumentCategory,
  detectPlaceholdersAndCompleteness,
} from '../analysis/DocumentProcessor.ts';
import { detectCrossLingualConcepts } from './crossLingualConcepts.ts';

// 16 standardized enterprise legal clause categories evaluated by semantic body cues (heading-agnostic)
const SIXTEEN_CLAUSE_CATEGORIES: Array<{
  category: string;
  patterns: Array<{ rx: RegExp; weight: number }>;
}> = [
  {
    category: 'Confidentiality & Non-Disclosure',
    patterns: [
      { rx: /\b(?:confidential\s+information|non[-\s]?disclosure|proprietary\s+information|trade\s+secrets?|shall\s+not\s+disclose)\b/gi, weight: 3 },
      { rx: /\b(?:receiving\s+party|disclosing\s+party|return\s+or\s+destroy)\b/gi, weight: 2 },
    ],
  },
  {
    category: 'Term & Termination',
    patterns: [
      { rx: /\b(?:terminat(?:e|ion)|for\s+convenience|for\s+cause|material\s+breach|cure\s+period|survival)\b/gi, weight: 3 },
      { rx: /\b(?:initial\s+term|effective\s+date|expiration\s+date|notice\s+of\s+termination)\b/gi, weight: 2 },
    ],
  },
  {
    category: 'Indemnification',
    patterns: [
      { rx: /\b(?:indemnif(?:y|ies|ication)|hold\s+harmless|defend\s+against|third[-\s]?party\s+claims?)\b/gi, weight: 4 },
    ],
  },
  {
    category: 'Limitation of Liability',
    patterns: [
      { rx: /\b(?:limitation\s+of\s+liability|aggregate\s+liability|shall\s+not\s+exceed|consequential\s+damages|indirect\s+damages|punitive\s+damages|liability\s+cap)\b/gi, weight: 4 },
    ],
  },
  {
    category: 'Payment & Financial Terms',
    patterns: [
      { rx: /\b(?:invoice|payment|fees?|compensation|salary|rent|royalt(?:y|ies)|net\s*\d+|late\s+interest|reimburs|currency|INR|USD|EUR|GBP|₹|\$)\b/gi, weight: 3 },
    ],
  },
  {
    category: 'Intellectual Property',
    patterns: [
      { rx: /\b(?:intellectual\s+property|copyright|patent|trademark|work\s+made\s+for\s+hire|background\s+ip|foreground\s+ip|license\s+grant|source\s+code|ownership\s+of\s+deliverables)\b/gi, weight: 4 },
    ],
  },
  {
    category: 'Data Protection & Privacy',
    patterns: [
      { rx: /\b(?:personal\s+data|data\s+protection|gdpr|ccpa|dpdp|subprocessor|data\s+breach|security\s+incident|controller|processor|pii)\b/gi, weight: 4 },
    ],
  },
  {
    category: 'Governing Law & Jurisdiction',
    patterns: [
      { rx: /\b(?:governing\s+law|laws?\s+of\s+the\s+(?:state|republic|commonwealth)|jurisdiction|exclusive\s+venue|courts?\s+of|conflict\s+of\s+laws)\b/gi, weight: 4 },
    ],
  },
  {
    category: 'Dispute Resolution & Arbitration',
    patterns: [
      { rx: /\b(?:arbitration|arbitrator|mediation|dispute\s+resolution|aaa|icc|siac|jams|waiver\s+of\s+jury\s+trial|class\s+action\s+waiver)\b/gi, weight: 4 },
    ],
  },
  {
    category: 'Warranties & Representations',
    patterns: [
      { rx: /\b(?:represents?\s+and\s+warrants?|warrant(?:y|ies)|disclaimer\s+of\s+warranties|as[-\s]is|merchantability|fitness\s+for\s+a\s+particular\s+purpose)\b/gi, weight: 4 },
    ],
  },
  {
    category: 'Force Majeure',
    patterns: [
      { rx: /\b(?:force\s+majeure|acts?\s+of\s+god|beyond\s+(?:reasonable\s+)?control|war|pandemic|earthquake|natural\s+disaster|strike)\b/gi, weight: 4 },
    ],
  },
  {
    category: 'Non-Compete & Non-Solicitation',
    patterns: [
      { rx: /\b(?:non[-\s]?compete|non[-\s]?solicitation|restrictive\s+covenant|solicit\s+employees|competing\s+business)\b/gi, weight: 4 },
    ],
  },
  {
    category: 'Renewal & Auto-Renewal',
    patterns: [
      { rx: /\b(?:auto(?:matically)?[-\s]?renew(?:s|al)?|successive\s+(?:one|1)[-\s]?year\s+terms|opt[-\s]?out|renewal\s+notice)\b/gi, weight: 4 },
    ],
  },
  {
    category: 'Assignment & Subcontracting',
    patterns: [
      { rx: /\b(?:assign(?:ment)?|subcontract(?:or|ing)?|change\s+of\s+control|prior\s+written\s+consent\s+to\s+assign|bind(?:ing)?\s+upon\s+successors)\b/gi, weight: 4 },
    ],
  },
  {
    category: 'Service Levels & SLA',
    patterns: [
      { rx: /\b(?:service\s+level|sla|uptime|availability|service\s+credits?|response\s+time|resolution\s+time|99\.\d+%)\b/gi, weight: 4 },
    ],
  },
  {
    category: 'Insurance & Audit Rights',
    patterns: [
      { rx: /\b(?:commercial\s+general\s+liability|cyber\s+insurance|errors?\s+and\s+omissions|certificate\s+of\s+insurance|audit\s+rights|books\s+and\s+records|inspection\s+rights)\b/gi, weight: 4 },
    ],
  },
];

const LEGAL_ABBREV_PLACEHOLDER = '§§DOT§§';

export function splitLegalSentences(text: string): Array<{ sentence: string; startOffset: number; endOffset: number }> {
  if (!text || !text.trim()) return [];
  // Protect legal abbreviations, section numbering (e.g. 4.2.1), initials, and currency decimals
  const protectedStr = text
    .replace(/\b(Inc|Ltd|LLC|LLP|Corp|Co|No|Nos|Sec|Art|Cl|Para|Fig|Vol|Dept|Gov|St|Dr|Mr|Mrs|Ms|Prof|vs|v|al|etc|e\.g|i\.e|U\.S\.C|C\.F\.R|Rs|Sr|Jr)\./gi, `$1${LEGAL_ABBREV_PLACEHOLDER}`)
    .replace(/(\d)\.(\d)/g, `$1${LEGAL_ABBREV_PLACEHOLDER}$2`);

  const results: Array<{ sentence: string; startOffset: number; endOffset: number }> = [];
  let start = 0;
  const rx = /[.!?।。！？]+(?=\s+|$)/g;
  let match: RegExpExecArray | null;
  while ((match = rx.exec(protectedStr)) !== null) {
    const end = match.index + match[0].length;
    const rawSlice = text.slice(start, end).trim();
    if (rawSlice.length > 2) {
      results.push({
        sentence: rawSlice,
        startOffset: start,
        endOffset: end,
      });
    }
    start = end;
  }
  const tail = text.slice(start).trim();
  if (tail.length > 2) {
    results.push({ sentence: tail, startOffset: start, endOffset: text.length });
  }
  return results;
}

const CONCEPT_TO_CLAUSE_CATEGORY: Record<string, string> = {
  CONFIDENTIALITY: 'Confidentiality & Non-Disclosure',
  TERMINATION: 'Term & Termination',
  INDEMNIFICATION: 'Indemnification',
  LIABILITY_CAP: 'Limitation of Liability',
  PAYMENT_FEES: 'Payment & Financial Terms',
  INTELLECTUAL_PROPERTY: 'Intellectual Property',
  DATA_PRIVACY: 'Data Protection & Privacy',
  GOVERNING_LAW: 'Governing Law & Jurisdiction',
  DISPUTE_ARBITRATION: 'Dispute Resolution & Arbitration',
  WARRANTY_AUDIT: 'Warranties & Representations',
  FORCE_MAJEURE: 'Force Majeure',
  RENEWAL: 'Renewal & Auto-Renewal',
};

export function classifyClauseCategories16(text: string): Array<{ category: string; confidence: number }> {
  const scoreMap = new Map<string, number>();
  for (const cat of SIXTEEN_CLAUSE_CATEGORIES) {
    let score = 0;
    for (const p of cat.patterns) {
      const hits = text.match(p.rx) || [];
      score += hits.length * p.weight;
    }
    if (score > 0) {
      scoreMap.set(cat.category, (scoreMap.get(cat.category) || 0) + score);
    }
  }
  const cross = detectCrossLingualConcepts(text);
  for (const cid of cross.conceptIds) {
    const mappedCat = CONCEPT_TO_CLAUSE_CATEGORY[cid];
    if (mappedCat) {
      scoreMap.set(mappedCat, Math.max(scoreMap.get(mappedCat) || 0, 3));
    }
  }
  const scored = Array.from(scoreMap.entries())
    .map(([category, score]) => ({ category, score }))
    .sort((a, b) => b.score - a.score);
  if (scored.length === 0) {
    if (/\b(?:services?|deliverables?|scope\s+of\s+work|specifications?)\b/i.test(text)) {
      return [{ category: 'Scope & Deliverables', confidence: 0.72 }];
    }
    return [{ category: 'General Provisions', confidence: 0.58 }];
  }
  const maxScore = Math.max(4, scored[0].score);
  return scored.slice(0, 3).map((s) => ({
    category: s.category,
    confidence: Number(Math.min(0.97, 0.58 + (s.score / (maxScore + 3)) * 0.39).toFixed(2)),
  }));
}

export function detectLanguageDeterministicDetailed(
  text: string,
  segmentsInput?: Array<{ heading: string; text: string }>
): LanguageDetectionResult {
  const sample = (text || '').trim();
  const countScripts = (s: string): Record<string, number> => {
    const counts: Record<string, number> = {
      en: 0,
      ar: 0,
      te: 0,
      hi: 0,
      mr: 0,
      ta: 0,
      kn: 0,
      ml: 0,
      bn: 0,
      pa: 0,
      zh: 0,
      ja: 0,
    };
    for (const ch of s) {
      const cp = ch.codePointAt(0) || 0;
      if (cp >= 0x0600 && cp <= 0x06ff) counts.ar += 1;
      else if (cp >= 0x0c00 && cp <= 0x0c7f) counts.te += 1;
      else if (cp >= 0x0b80 && cp <= 0x0bff) counts.ta += 1;
      else if (cp >= 0x0c80 && cp <= 0x0cff) counts.kn += 1;
      else if (cp >= 0x0d00 && cp <= 0x0d7f) counts.ml += 1;
      else if (cp >= 0x0980 && cp <= 0x09ff) counts.bn += 1;
      else if (cp >= 0x0a00 && cp <= 0x0a7f) counts.pa += 1;
      else if (cp >= 0x0900 && cp <= 0x097f) counts.hi += 1;
      else if (cp >= 0x3040 && cp <= 0x30ff) counts.ja += 1;
      else if (cp >= 0x4e00 && cp <= 0x9fff) counts.zh += 1;
      else if ((cp >= 0x41 && cp <= 0x5a) || (cp >= 0x61 && cp <= 0x7a) || (cp >= 0xc0 && cp <= 0x017f)) {
        counts.en += 1;
      }
    }
    return counts;
  };

  const detectSegmentCode = (segText: string): { code: string; confidence: number; counts: Record<string, number> } => {
    const counts = countScripts(segText);
    const total = Math.max(1, Object.values(counts).reduce((a, b) => a + b, 0));
    if (counts.ja >= 2) return { code: 'ja', confidence: Math.min(0.98, 0.72 + counts.ja / total * 0.26), counts };
    if (counts.zh >= 3) return { code: 'zh', confidence: Math.min(0.98, 0.72 + counts.zh / total * 0.26), counts };
    if (counts.ar >= 3) return { code: 'ar', confidence: Math.min(0.98, 0.74 + counts.ar / total * 0.24), counts };
    if (counts.te >= 3) return { code: 'te', confidence: 0.94, counts };
    if (counts.ta >= 3) return { code: 'ta', confidence: 0.94, counts };
    if (counts.kn >= 3) return { code: 'kn', confidence: 0.94, counts };
    if (counts.ml >= 3) return { code: 'ml', confidence: 0.94, counts };
    if (counts.bn >= 3) return { code: 'bn', confidence: 0.94, counts };
    if (counts.pa >= 3) return { code: 'pa', confidence: 0.94, counts };
    if (counts.hi >= 3) {
      const code = /आहे|करार|किंवा|येथे|मध्ये|आणि|नाही/.test(segText) ? 'mr' : 'hi';
      return { code, confidence: 0.92, counts };
    }
    const low = segText.toLowerCase();
    const esScore = (low.match(/\b(el|la|los|las|contrato|acuerdo|partes|deberá|cláusula|ley|confidencial|pago)\b/g) || []).length;
    const frScore = (low.match(/\b(le|la|les|contrat|accord|parties|devra|article|droit|confidentiel|paiement)\b/g) || []).length;
    const deScore = (low.match(/\b(der|die|das|und|vertrag|vereinbarung|parteien|haftung|recht|zahlung|kündigung)\b/g) || []).length;
    const enScore = (low.match(/\b(the|and|shall|must|agreement|party|parties|section|payment|liability|hereby)\b/g) || []).length;
    const bestLatin = [
      ['en', enScore],
      ['es', esScore],
      ['fr', frScore],
      ['de', deScore],
    ].sort((a, b) => Number(b[1]) - Number(a[1]));
    const topCode = String(bestLatin[0][0]);
    const topScore = Number(bestLatin[0][1]);
    const secondScore = Number(bestLatin[1][1]);
    const conf = topScore > 0 ? Math.min(0.97, 0.72 + (topScore - secondScore) * 0.04) : 0.78;
    return { code: topCode, confidence: Number(conf.toFixed(2)), counts };
  };

  const whole = detectSegmentCode(sample);
  const meta = getLanguageDefinition(whole.code);

  // Build per-section breakdown when segments exist, or split paragraphs cleanly
  const rawSegments =
    segmentsInput && segmentsInput.length > 0
      ? segmentsInput
      : sample
          .split(/\n{2,}/)
          .filter((p) => p.trim().length > 10)
          .slice(0, 20)
          .map((p, idx) => ({
            heading: p.split('\n')[0].trim().slice(0, 60) || `Segment ${idx + 1}`,
            text: p,
          }));

  const segmentBreakdown: SegmentLanguageInfo[] = (rawSegments.length > 0
    ? rawSegments
    : [{ heading: 'Document Body', text: sample }]
  ).map((seg, idx) => {
    const det = detectSegmentCode(seg.text);
    const segMeta = getLanguageDefinition(det.code);
    return {
      segmentIndex: idx,
      heading: seg.heading,
      languageCode: segMeta.code,
      languageName: segMeta.englishName,
      script: segMeta.script,
      direction: segMeta.direction,
      confidence: Number(det.confidence.toFixed(2)),
      excerpt: seg.text.trim().slice(0, 140),
    };
  });

  // Aggregate language percentages across characters + Latin segment weighting
  const totalAlpha = Math.max(1, Object.values(whole.counts).reduce((a, b) => a + b, 0));
  const langMap = new Map<string, number>();
  for (const [code, cnt] of Object.entries(whole.counts)) {
    if (cnt <= 0) continue;
    const mappedCode = code === 'en' && ['es', 'fr', 'de'].includes(whole.code) ? whole.code : code;
    const mappedHi = code === 'hi' && whole.code === 'mr' ? 'mr' : mappedCode;
    langMap.set(mappedHi, (langMap.get(mappedHi) || 0) + cnt);
  }
  // If Latin-mixed segments (e.g. English + Spanish) exist, reflect segment weights
  const latinSegCounts = new Map<string, number>();
  for (const seg of segmentBreakdown) {
    if (['en', 'es', 'fr', 'de'].includes(seg.languageCode)) {
      latinSegCounts.set(seg.languageCode, (latinSegCounts.get(seg.languageCode) || 0) + seg.excerpt.length);
    }
  }
  if (latinSegCounts.size > 1 && langMap.has(whole.code)) {
    const enTotal = langMap.get(whole.code) || 0;
    const segCharTotal = Math.max(1, Array.from(latinSegCounts.values()).reduce((a, b) => a + b, 0));
    langMap.delete(whole.code);
    for (const [lcode, chars] of latinSegCounts.entries()) {
      langMap.set(lcode, Math.round((chars / segCharTotal) * enTotal));
    }
  }

  const secondaryLanguages = Array.from(langMap.entries())
    .filter(([, cnt]) => cnt > 0)
    .map(([code, cnt]) => ({
      code,
      name: getLanguageDefinition(code).englishName,
      percentage: Number(((cnt / totalAlpha) * 100).toFixed(1)),
    }))
    .sort((a, b) => b.percentage - a.percentage);

  if (secondaryLanguages.length === 0) {
    secondaryLanguages.push({ code: meta.code, name: meta.englishName, percentage: 100 });
  }

  const distinctSegmentLangs = new Set(segmentBreakdown.map((s) => s.languageCode));
  const isMixedLanguage =
    secondaryLanguages.filter((s) => s.percentage >= 8).length > 1 || distinctSegmentLangs.size > 1;

  return {
    primaryLanguage: meta.code,
    primaryLanguageName: meta.englishName,
    script: meta.script,
    direction: meta.direction,
    confidence: Number(whole.confidence.toFixed(2)),
    isMixedLanguage,
    secondaryLanguages,
    segmentBreakdown: segmentBreakdown.slice(0, 24),
    capabilitiesNote: meta.capabilities.limitationNote,
  };
}

function tokenizeForSimilarity(text: string): Set<string> {
  const stop = new Set([
    'the', 'and', 'for', 'that', 'this', 'with', 'from', 'shall', 'must', 'may', 'will', 'any',
    'such', 'under', 'into', 'upon', 'have', 'been', 'are', 'not', 'but', 'all', 'its', 'other',
    'los', 'las', 'con', 'para', 'por', 'que', 'una', 'del', 'les', 'des', 'pour', 'par', 'avec',
    'est', 'sont', 'dans', 'der', 'die', 'das', 'und', 'mit', 'für', 'von', 'auf', 'eine', 'nicht',
    'هذا', 'هذه', 'على', 'في', 'من', 'إلى', 'عن', 'और', 'के', 'की', 'का', 'में', 'से', 'को', 'మరియు', 'లో', 'కు', 'నుండి',
  ]);
  const normalized = text.normalize('NFKC').toLowerCase();
  const tokens = normalized
    .replace(/[^\p{L}\p{N}\p{M}\s]/gu, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !stop.has(t));
  const result = new Set(tokens);
  // Add CJK 2-char grams so Chinese & Japanese clauses compare cleanly
  const cjk = normalized.replace(/[^\u3040-\u30ff\u4e00-\u9fff]/g, '');
  for (let i = 0; i <= cjk.length - 2; i++) {
    result.add(cjk.slice(i, i + 2));
  }
  return result;
}

function jaccardCosine(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const w of a) {
    if (b.has(w)) inter += 1;
  }
  return inter / Math.sqrt(a.size * b.size);
}

function extractSections(text: string, fallbackLang: string): NLPClauseItem[] {
  const lines = text.split('\n');
  const rawSections: Array<{ heading: string; body: string; startOffset: number; endOffset: number }> = [];
  let heading = 'Preamble';
  let buf: string[] = [];
  let startOff = 0;
  let cursor = 0;

  const isHeadingLine = (line: string) => {
    const t = line.trim();
    if (!t || t.length > 96) return false;
    return (
      /^(?:\d{1,2}(?:\.\d{1,2}){0,2}[\.\):]?\s+\S|SECTION\s+\d+|ARTICLE\s+[IVXLCDM\d]+|CLAUSE\s+\d+|[A-Z][A-Z\s&\/\-]{3,55}$)/i.test(t) &&
      !t.endsWith(',')
    );
  };

  for (const line of lines) {
    const t = line.trim();
    if (isHeadingLine(t) && buf.join('').trim().length > 0) {
      const body = buf.join('\n').trim();
      if (body) {
        rawSections.push({ heading, body, startOffset: startOff, endOffset: cursor });
      }
      heading = t.slice(0, 80);
      buf = [line];
      startOff = cursor;
    } else {
      buf.push(line);
    }
    cursor += line.length + 1;
  }
  const tail = buf.join('\n').trim();
  if (tail) {
    rawSections.push({ heading, body: tail, startOffset: startOff, endOffset: text.length });
  }

  return rawSections.map((sec, idx) => {
    const segLang = detectLanguageDeterministicDetailed(sec.body, [{ heading: sec.heading, text: sec.body }]);
    const categories = classifyClauseCategories16(`${sec.heading}\n${sec.body}`);
    const riskSignals: string[] = [];
    if (/\b(?:unlimited\s+liability|indemnif(?:y|ies)\s+(?:from\s+)?all\s+claims|sole\s+discretion|without\s+cause|waives?\s+all\s+rights|irrevocable|perpetual\s+license)\b/i.test(sec.body)) {
      riskSignals.push('One-sided or broad exposure term detected');
    }
    if (/\b(?:reasonable|from\s+time\s+to\s+time|as\s+soon\s+as\s+practicable|material\s+breach|sole\s+discretion|adequate)\b/i.test(sec.body)) {
      riskSignals.push('Ambiguous qualifier present');
    }
    if (/\[(?:TBD|INSERT|TODO)|____+/i.test(sec.body)) {
      riskSignals.push('Unfilled draft placeholder');
    }

    const obligationCount = (
      sec.body.match(
        /\b(?:shall|must|agrees?\s+to|undertakes?\s+to|covenants?\s+to|prohibited|may\s+not|deberá|devra|ne\s+pourra|muss|darf\s+nicht|obligado|verpflichtet)\b|(?:يجب|لا\s+يجوز|يلتزم|अनिवार्य|होगा|बाध्य|చేయాలి|కూడదు|வேண்டும்|ಕಡ್ಡಾಯ|ചെയ്യണം|করতে\s+হবে|करावे|ਕਰਨਾ\s+ਹੋਵੇਗਾ|应当|必须|不得|しなければならない|してはならない)/gi
      ) || []
    ).length;
    const ambiguityHits = (sec.body.match(/\b(?:reasonable|from\s+time\s+to\s+time|sole\s+discretion|as\s+soon\s+as\s+practicable|appropriate|adequate)\b/gi) || []).length;

    return {
      clauseId: `CL-${idx + 1}`,
      heading: sec.heading,
      clauseRef: `CL-${idx + 1}`,
      text: sec.body,
      predictedCategories: categories,
      languageCode: segLang.primaryLanguage || fallbackLang,
      wordCount: sec.body.split(/\s+/).filter(Boolean).length,
      obligationCount,
      ambiguityScore: Number(Math.min(1, ambiguityHits * 0.22).toFixed(2)),
      riskSignals,
      startOffset: sec.startOffset,
      endOffset: sec.endOffset,
    };
  });
}

function getMissingClausesForType(category: ContractCategory, text: string): Array<{ clauseName: string; importance: string; rationale: string }> {
  const checks: Array<{ name: string; importance: 'CRITICAL' | 'HIGH' | 'MEDIUM'; rx: RegExp; rationale: string }> = [];

  if (category === 'NDA' || category === 'Mutual_NDA' || category === 'Confidentiality_NonUse') {
    checks.push(
      { name: 'Confidential Information Definition & Exclusions', importance: 'HIGH', rx: /confidential\s+information|public\s+domain|already\s+known/i, rationale: 'NDAs require explicit definition and standard public-domain exclusions.' },
      { name: 'Return or Destruction of Materials', importance: 'MEDIUM', rx: /return\s+or\s+destroy|destroy\s+all\s+copies/i, rationale: 'Clarifies post-termination handling of confidential materials.' },
      { name: 'Confidentiality Survival Term', importance: 'HIGH', rx: /survive|years?\s+(?:following|after|from)/i, rationale: 'Defines how long confidentiality obligations continue after expiration.' }
    );
  } else if (category === 'Employment' || category === 'Executive_Employment' || category === 'Offer_Letter') {
    checks.push(
      { name: 'Compensation & Benefits Schedule', importance: 'HIGH', rx: /salary|compensation|wage|bonus/i, rationale: 'Specifies remuneration structure and pay cadence.' },
      { name: 'Confidentiality & IP Assignment', importance: 'HIGH', rx: /confidential|intellectual\s+property|invention/i, rationale: 'Protects employer trade secrets and work product ownership.' },
      { name: 'Termination & Notice Period', importance: 'HIGH', rx: /terminat|notice|severance|at-will/i, rationale: 'Establishes exit notice requirements and separation rights.' }
    );
  } else if (category === 'Lease' || category === 'Commercial_Lease' || category === 'Residential_Lease' || category === 'Sublease_Agreement') {
    checks.push(
      { name: 'Rent, Deposit & Late Fees', importance: 'HIGH', rx: /rent|security\s+deposit/i, rationale: 'Defines rent amount, security deposit return, and due dates.' },
      { name: 'Maintenance & Repair Responsibilities', importance: 'MEDIUM', rx: /repair|maintenance|upkeep/i, rationale: 'Allocates structural vs routine repair obligations.' },
      { name: 'Default & Termination Remedies', importance: 'HIGH', rx: /default|evict|terminat|cure/i, rationale: 'Specifies cure windows and remedies on rent default.' }
    );
  } else if (category === 'DPA') {
    checks.push(
      { name: 'Breach Notification Timeline', importance: 'CRITICAL', rx: /breach|security\s+incident|72\s+hours/i, rationale: 'GDPR/DPDP compliance requires timely personal data breach notification.' },
      { name: 'Subprocessor Governance', importance: 'HIGH', rx: /subprocessor|sub-processor/i, rationale: 'Controls onward data transfers to third-party subprocessors.' },
      { name: 'Data Deletion / Return at End of Services', importance: 'HIGH', rx: /delete|return\s+all\s+personal\s+data/i, rationale: 'Ensures personal data is purged or returned upon contract termination.' }
    );
  } else {
    checks.push(
      { name: 'Limitation of Liability', importance: 'HIGH', rx: /limitation\s+of\s+liability|shall\s+not\s+exceed|liability\s+cap/i, rationale: 'Uncapped damages expose parties to disproportionate financial loss.' },
      { name: 'Termination Rights & Notice', importance: 'HIGH', rx: /terminat(?:e|ion)|notice/i, rationale: 'Defines how either party can exit for breach or convenience.' },
      { name: 'Governing Law & Dispute Resolution', importance: 'MEDIUM', rx: /governing\s+law|jurisdiction|arbitration/i, rationale: 'Establishes controlling legal regime and forum for disputes.' },
      { name: 'Confidentiality Protection', importance: 'MEDIUM', rx: /confidential|non-disclosure/i, rationale: 'Protects sensitive commercial and technical disclosures.' }
    );
  }

  return checks
    .filter((c) => !c.rx.test(text))
    .map((c) => ({ clauseName: c.name, importance: c.importance, rationale: c.rationale }));
}

export function runContextualLegalNlp(params: {
  text: string;
  title?: string;
  documentType?: string;
  analysisLanguage?: string;
  existingEntities?: ExtractedEntityItem[];
}): Omit<NLPAnalysisRecord, 'id' | 'contractId' | 'ownerId' | 'organizationId' | 'createdAt' | 'updatedAt'> {
  const started = Date.now();
  const text = (params.text || '').normalize('NFC');
  const preSections = extractSections(text, 'en');
  const langDetection = detectLanguageDeterministicDetailed(
    text,
    preSections.map((s) => ({ heading: s.heading, text: s.text }))
  );

  const activeLang =
    params.analysisLanguage && params.analysisLanguage !== 'auto'
      ? params.analysisLanguage
      : langDetection.primaryLanguage;

  const sections: NLPClauseItem[] = preSections.map((s) => ({
    ...s,
    languageCode: s.languageCode || activeLang,
  }));

  const sentencesWithOffsets = splitLegalSentences(text);
  const words = text.split(/\s+/).filter(Boolean);
  const avgLen = words.length / Math.max(1, sentencesWithOffsets.length);
  const meta = getLanguageDefinition(activeLang);

  // Extract Defined Terms & Parties for Coreference / Consistency checks
  const definedTerms = new Map<string, { clauseRef: string; count: number }>();
  const defRx = /[“"]([A-Z][A-Za-z0-9\s\-]{2,40})[”"]\s*(?:\)|means|shall\s+mean|refers\s+to|has\s+the\s+meaning)/g;
  let dmMatch: RegExpExecArray | null;
  while ((dmMatch = defRx.exec(text)) !== null) {
    const term = dmMatch[1].trim();
    const ownerSec = sections.find((s) => dmMatch!.index >= s.startOffset && dmMatch!.index <= s.endOffset);
    definedTerms.set(term, { clauseRef: ownerSec?.clauseRef || 'CL-1', count: 0 });
  }
  const entities: ExtractedEntityItem[] = [];
  for (const [term, info] of definedTerms.entries()) {
    const occurrences = text.match(new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g')) || [];
    info.count = occurrences.length;
    const firstIdx = text.indexOf(term);
    entities.push({
      id: `ENT-${entities.length + 1}`,
      entityType: 'DEFINED_TERM',
      text: term,
      normalizedValue: term,
      clauseRef: info.clauseRef,
      startOffset: Math.max(0, firstIdx),
      endOffset: Math.max(0, firstIdx) + term.length,
      confidence: 0.94,
      verificationStatus: 'UNVERIFIED',
    });
  }

  // Extract Monetary Amounts, Percentages, Dates, Durations, Legal Refs, Parties, Contacts
  const entityPatterns: Array<{
    type: ExtractedEntityItem['entityType'];
    rx: RegExp;
    confidence: number;
  }> = [
    {
      type: 'MONETARY_AMOUNT',
      rx: /(?:INR|USD|EUR|GBP|JPY|CNY|AED|SAR|Rs\.?|₹|\$|€|£|¥|د\.إ|ر\.س)\s*[0-9][0-9,]*(?:\.[0-9]{1,2})?(?:\s*(?:crore|lakh|million|billion|M|K))?/gi,
      confidence: 0.95,
    },
    {
      type: 'PERCENTAGE',
      rx: /\b\d{1,3}(?:\.\d{1,2})?\s*%/g,
      confidence: 0.95,
    },
    {
      type: 'DATE',
      rx: /\b(?:\d{1,2}\s+(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{4}|(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},?\s+\d{4}|\d{4}-\d{2}-\d{2})\b/gi,
      confidence: 0.95,
    },
    {
      type: 'DURATION',
      rx: /(?:\b\d{1,3}\s+(?:calendar\s+|business\s+|working\s+)?(?:days?|weeks?|months?|years?|días|meses|años|jours|mois|ans|Tage|Wochen|Monate|Jahre)\b|\d{1,3}\s*(?:يوم|أيام|أشهر|سنوات|दिन|माह|वर्ष|రోజులు|నెలలు|సంవత్సరాలు|நாட்கள்|தினங்கள்|ದಿನಗಳು|ദിവസങ്ങൾ|দিন|दिवस|ਦਿਨ|天|日|か月|年))/gi,
      confidence: 0.91,
    },
    {
      type: 'LEGAL_REFERENCE',
      rx: /\b(?:GDPR|CCPA|HIPAA|DPDP\s+Act|SOC\s*2|ISO\s*27001|Section\s+\d+(?:\.\d+)*|Article\s+[IVXLCDM\d]+)\b/gi,
      confidence: 0.9,
    },
    {
      type: 'CONTACT',
      rx: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,
      confidence: 0.97,
    },
    {
      type: 'ORGANIZATION',
      rx: /\b[A-Z][A-Za-z0-9&\s]{2,40}\s+(?:Inc\.|LLC|LLP|Ltd\.|Pvt\.?\s*Ltd\.?|Corp\.|Corporation|GmbH|S\.A\.)/g,
      confidence: 0.89,
    },
  ];

  for (const pat of entityPatterns) {
    let m: RegExpExecArray | null;
    while ((m = pat.rx.exec(text)) !== null && entities.length < 150) {
      const ownerSec = sections.find((s) => m!.index >= s.startOffset && m!.index <= s.endOffset);
      entities.push({
        id: `ENT-${entities.length + 1}`,
        entityType: pat.type,
        text: m[0].trim(),
        normalizedValue: m[0].trim(),
        clauseRef: ownerSec?.clauseRef || 'CL-1',
        startOffset: m.index,
        endOffset: m.index + m[0].length,
        confidence: pat.confidence,
        verificationStatus: 'UNVERIFIED',
      });
    }
  }

  if (params.existingEntities?.length) {
    for (const ent of entities) {
      const prev = params.existingEntities.find(
        (e) => e.entityType === ent.entityType && e.text.toLowerCase() === ent.text.toLowerCase()
      );
      if (prev && prev.verificationStatus !== 'UNVERIFIED') {
        ent.verificationStatus = prev.verificationStatus;
        ent.correctedValue = prev.correctedValue ?? null;
        ent.verifiedBy = prev.verifiedBy ?? null;
        ent.verifiedAt = prev.verifiedAt ?? null;
      }
    }
  }

  // Contextual Semantic Analysis: Obligations, Negations, Conditionals, Deadlines, Rights, Coreferences, Ambiguities
  const obligationsExtracted: SemanticAnalysisResult['obligationsExtracted'] = [];
  const rightsGranted: SemanticAnalysisResult['rightsGranted'] = [];
  const ambiguities: SemanticAnalysisResult['ambiguities'] = [];
  const coreferences: NonNullable<SemanticAnalysisResult['coreferences']> = [];

  const knownParties = Array.from(
    new Set([
      ...(text.match(/\b(?:Vendor|Supplier|Provider|Licensor|Licensee|Customer|Client|Buyer|Seller|Landlord|Tenant|Lessor|Lessee|Employer|Employee|Consultant|Contractor|Disclosing Party|Receiving Party|Borrower|Lender|Company)\b/gi) || []).map((p) => p.trim()),
      ...entities.filter((e) => e.entityType === 'ORGANIZATION').map((e) => e.text),
    ])
  );
  let lastNamedParty = knownParties[0] || 'Contracting Party';

  const ambiguityCues: Array<{ rx: RegExp; phrase: string; reason: string }> = [
    { rx: /\bcommercially\s+reasonable\s+efforts?\b/i, phrase: 'commercially reasonable efforts', reason: 'Unbounded effort standard without objective SLA or cap.' },
    { rx: /\bsole\s+(?:and\s+absolute\s+)?discretion\b/i, phrase: 'sole discretion', reason: 'Grants unilateral decision authority without objective criteria.' },
    { rx: /\bfrom\s+time\s+to\s+time\b/i, phrase: 'from time to time', reason: 'Unspecified frequency creates unpredictable compliance timing.' },
    { rx: /\bas\s+soon\s+as\s+(?:reasonably\s+)?practicable\b/i, phrase: 'as soon as practicable', reason: 'Lacks a binding calendar/business-day deadline.' },
    { rx: /\breasonable\s+(?:time|notice|efforts?|measures?)\b/i, phrase: 'reasonable time/measures', reason: 'Qualitative term open to differing interpretations in disputes.' },
    { rx: /\bmaterial\s+breach\b/i, phrase: 'material breach', reason: 'Materiality is undefined unless enumerated with objective triggers.' },
  ];

  for (const item of sentencesWithOffsets) {
    const sent = item.sentence;
    const ownerSec = sections.find((s) => item.startOffset >= s.startOffset && item.startOffset <= s.endOffset);
    const clauseRef = ownerSec?.clauseRef || 'CL-1';

    // Resolve leading anaphoric pronoun against prior subject BEFORE scanning predicate objects
    const pronounMatch = sent.match(/^\s*(It|They|Such\s+party|The\s+same)\b/i);
    const partyMatch = sent.match(
      /\b((?:the\s+)?(?:Vendor|Supplier|Provider|Licensor|Licensee|Customer|Client|Buyer|Seller|Landlord|Tenant|Lessor|Lessee|Employer|Employee|Consultant|Contractor|Disclosing\s+Party|Receiving\s+Party|Borrower|Lender|Company|Either\s+Party|Each\s+Party))\b/i
    );
    const resolvedObligor = pronounMatch
      ? lastNamedParty
      : partyMatch
        ? partyMatch[1].replace(/^the\s+/i, '').trim()
        : lastNamedParty;

    if (pronounMatch) {
      coreferences.push({
        clauseRef,
        pronounOrTerm: pronounMatch[1],
        referent: lastNamedParty,
      });
    } else if (partyMatch) {
      lastNamedParty = partyMatch[1].replace(/^the\s+/i, '').trim();
    }

    // Ambiguity check
    for (const cue of ambiguityCues) {
      if (cue.rx.test(sent) && ambiguities.length < 25) {
        ambiguities.push({
          clauseRef,
          phrase: cue.phrase,
          reason: cue.reason,
          sentence: sent.slice(0, 240),
        });
      }
    }

    // Condition / exception extraction
    const condMatch = sent.match(
      /\b(?:unless|except\s+(?:where|as|to\s+the\s+extent)|provided\s+that|subject\s+to|notwithstanding(?:\s+anything\s+to\s+the\s+contrary)?|in\s+the\s+event\s+(?:that|of)|if)\s+([^,.;\n]{4,140})/i
    );
    const extractedCondition = condMatch ? condMatch[0].trim().slice(0, 160) : null;

    // Deadline extraction (null when missing)
    const deadlineMatch = sent.match(
      /\b(?:within\s+\d{1,3}\s+(?:calendar\s+|business\s+|working\s+)?(?:days?|hours?|months?|years?)|no\s+later\s+than\s+[^,.;\n]{3,60}|prior\s+written\s+notice\s+of\s+\d{1,3}\s+days?|annually|monthly|quarterly|within\s+\d+\s+hours?)\b/i
    );
    const extractedDeadline = deadlineMatch ? deadlineMatch[0].trim() : null;

    // Negation / prohibition check across 15 languages
    const isProhibited =
      /\b(?:shall\s+not|must\s+not|may\s+not|prohibited\s+from|will\s+not|agrees?\s+not\s+to|no\s+party\s+shall|cannot|never|no\s+deberá|ne\s+devra\s+pas|ne\s+doit\s+pas|darf\s+nicht|untersagt)\b|(?:لا\s+يجوز|يُحظر|ممنوع|नहीं\s+करेगा|वर्जित|చేయకూడదు|నిషేధించబడింది|கூடாது|ಮಾಡಬಾರದು|പാടില്ല|করা\s+যাবে\s+না|करू\s+नये|ਨਹੀਂ\s+ਕਰੇਗਾ|不得|禁止|してはならない|禁止する)/i.test(
        sent
      );
    const isPermissive =
      !isProhibited &&
      /\b(?:may|is\s+entitled\s+to|are\s+entitled\s+to|has\s+the\s+right\s+to|authorized\s+to|at\s+its\s+option|podrá|peut|est\s+autorisé|darf|berechtigt)\b|(?:يجوز|يحق\s+لـ|कर\s+सकता\s+है|చేయవచ్చు|హక్కు\s+కలిగి|செய்யலாம்|ಮಾಡಬಹುದು|ചെയ്യാം|করতে\s+পারে|करू\s+शकतो|ਕਰ\s+ਸਕਦਾ\s+ਹੈ|可以|できる)/i.test(
        sent
      );
    const isMandatory =
      !isProhibited &&
      !isPermissive &&
      /\b(?:shall|must|agrees?\s+to|undertakes?\s+to|covenants?\s+to|is\s+obligated\s+to|deberá|debe|se\s+obliga|devra|doit|s'engage\s+à|muss|hat\s+zu|verpflichtet\s+sich)\b|(?:يجب|يلتزم|يتعهد|करना\s+होगा|बाध्य\s+होगा|చేయాలి|బాధ్యత\s+వహిస్తుంది|வேண்டும்|ಮಾಡಬೇಕು|ചെയ്യണം|করতে\s+হবে|करणे\s+बंधनकारक|ਕਰਨਾ\s+ਲਾਜ਼ਮੀ|应当|必须|しなければならない)/i.test(
        sent
      );

    if ((isProhibited || isMandatory || isPermissive) && obligationsExtracted.length < 40) {
      const modality: SemanticAnalysisResult['obligationsExtracted'][number]['modality'] = isProhibited
        ? 'PROHIBITED'
        : extractedCondition
          ? 'CONDITIONAL'
          : isPermissive
            ? 'PERMISSIVE'
            : 'MANDATORY';

      obligationsExtracted.push({
        clauseRef,
        obligor: resolvedObligor,
        modality,
        condition: extractedCondition,
        deadline: extractedDeadline,
        negated: isProhibited,
        action: sent.slice(0, 220),
        sourceQuote: sent.slice(0, 240),
      });
    }

    if (
      /\b(?:grants?\s+(?:to\s+)?|entitled\s+to|right\s+to\s+(?:audit|terminate|inspect|receive|use|access)|non-exclusive\s+license|royalty-free)\b/i.test(sent) &&
      rightsGranted.length < 25
    ) {
      rightsGranted.push({
        clauseRef,
        holder: resolvedObligor,
        rightSummary: sent.slice(0, 200),
        sourceQuote: sent.slice(0, 240),
      });
    }
  }

  // Clause Similarity Pairs (cosine over bag-of-words vectors)
  const similarClausePairs: SemanticAnalysisResult['similarClausePairs'] = [];
  const clauseVectors = sections.map((s) => tokenizeForSimilarity(s.text));
  for (let i = 0; i < sections.length; i++) {
    for (let j = i + 1; j < sections.length; j++) {
      const sim = jaccardCosine(clauseVectors[i], clauseVectors[j]);
      if (sim >= 0.48 && similarClausePairs.length < 15) {
        similarClausePairs.push({
          clauseA: sections[i].clauseRef,
          clauseB: sections[j].clauseRef,
          similarity: Number(sim.toFixed(2)),
          note:
            sim >= 0.78
              ? `High textual overlap (${Math.round(sim * 100)}%) between ${sections[i].heading} and ${sections[j].heading}; verify for duplicate or conflicting language.`
              : `Related topical terms (${Math.round(sim * 100)}% overlap) across ${sections[i].heading} and ${sections[j].heading}.`,
        });
      }
    }
  }

  // Contradictions: combine deterministic numeric/date/renewal contradictions + modal polarity conflicts
  const detConflicts = detectDeterministicContradictions(text);
  const contradictions: SemanticAnalysisResult['contradictions'] = detConflicts.map((c) => ({
    clauseA: c.clauseTitles[0] || c.clauseIds[0] || 'CL-1',
    clauseB: c.clauseTitles[1] || c.clauseIds[1] || 'CL-2',
    topic: c.conflictId.replace(/^CONF-/, '').replace(/-/g, ' '),
    severity: c.severity === 'CRITICAL' || c.severity === 'HIGH' ? 'HIGH' : 'MEDIUM',
    explanation: c.description,
  }));

  // Polarity conflict check (e.g., Assignment allowed vs prohibited across different sections)
  const assignAllow = sections.find((s) => /\bmay\s+assign\b|\bfreely\s+assignable\b/i.test(s.text));
  const assignForbid = sections.find((s) => /\bshall\s+not\s+assign\b|\bmay\s+not\s+assign\b|\bno\s+assignment\b/i.test(s.text));
  if (assignAllow && assignForbid && assignAllow.clauseId !== assignForbid.clauseId) {
    contradictions.push({
      clauseA: assignAllow.clauseRef,
      clauseB: assignForbid.clauseRef,
      topic: 'ASSIGNMENT PERMISSION',
      severity: 'HIGH',
      explanation: `${assignAllow.clauseRef} permits assignment while ${assignForbid.clauseRef} prohibits assignment.`,
    });
  }

  // Consistency checks: unused defined terms, undefined capitalized refs, broken section refs, numeric/date conflicts
  const consistencyChecks: ConsistencyCheckItem[] = [];
  for (const [term, info] of definedTerms.entries()) {
    if (info.count <= 1) {
      consistencyChecks.push({
        id: `CHK-DEF-${consistencyChecks.length + 1}`,
        checkType: 'DEFINED_TERM_UNUSED',
        severity: 'LOW',
        title: `Defined term "${term}" appears unused`,
        details: `"${term}" is defined in ${info.clauseRef} but never referenced elsewhere in the document.`,
        clauseRefs: [info.clauseRef],
      });
    }
  }
  const detectedType = detectDocumentCategory(text, params.title);
  const effectiveDocType =
    params.documentType && params.documentType !== 'Other'
      ? (params.documentType as ContractCategory)
      : detectedType.detectedCategory;
  const completeness = detectPlaceholdersAndCompleteness(text, effectiveDocType, contradictions.length);
  for (const undef of completeness.undefinedTerms) {
    consistencyChecks.push({
      id: `CHK-XREF-${consistencyChecks.length + 1}`,
      checkType: 'CROSS_REF_BROKEN',
      severity: 'HIGH',
      title: 'Broken Section Cross-Reference',
      details: undef,
      clauseRefs: ['Document-wide'],
    });
  }
  for (const c of detConflicts) {
    consistencyChecks.push({
      id: `CHK-${c.conflictId}`,
      checkType: /DATE/i.test(c.conflictId) ? 'DATE_MISMATCH' : 'AMOUNT_MISMATCH',
      severity: 'HIGH',
      title: c.clauseTitles.join(' vs '),
      details: c.description,
      clauseRefs: c.clauseIds,
    });
  }

  // Spelling & Grammar (English rules + Unicode spacing/repeated-word checks)
  const spellingIssues: SpellingIssue[] = [];
  const typos: Record<string, string> = {
    agreemnt: 'agreement',
    confidenial: 'confidential',
    liabilty: 'liability',
    terminaton: 'termination',
    jurisidiction: 'jurisdiction',
    suplier: 'supplier',
    paymnt: 'payment',
    waranty: 'warranty',
    indemnificaton: 'indemnification',
    recieving: 'receiving',
  };
  if (activeLang === 'en') {
    for (const [wrong, right] of Object.entries(typos)) {
      const rx = new RegExp(`\\b${wrong}\\b`, 'gi');
      let m: RegExpExecArray | null;
      while ((m = rx.exec(text)) !== null) {
        const ownerSec = sections.find((s) => m!.index >= s.startOffset && m!.index <= s.endOffset);
        spellingIssues.push({
          id: `SP-${spellingIssues.length + 1}`,
          token: m[0],
          suggestion: right,
          candidates: [right],
          issueType: 'SPELLING',
          severity: 'HIGH',
          sentence: text.slice(Math.max(0, m.index - 40), m.index + 60),
          clauseRef: ownerSec?.clauseRef || 'CL-1',
          startOffset: m.index,
          endOffset: m.index + m[0].length,
          confidence: 0.96,
          explanation: `Typographical error "${m[0]}" should be "${right}".`,
        });
      }
    }
  }
  // Repeated adjacent word detection across scripts
  const repRx = /\b(\p{L}{2,})\s+\1\b/giu;
  let repM: RegExpExecArray | null;
  while ((repM = repRx.exec(text)) !== null && spellingIssues.length < 30) {
    const ownerSec = sections.find((s) => repM!.index >= s.startOffset && repM!.index <= s.endOffset);
    spellingIssues.push({
      id: `SP-${spellingIssues.length + 1}`,
      token: repM[0],
      suggestion: repM[1],
      candidates: [repM[1]],
      issueType: 'REPEATED_WORD',
      severity: 'MEDIUM',
      sentence: text.slice(Math.max(0, repM.index - 35), repM.index + 55),
      clauseRef: ownerSec?.clauseRef || 'CL-1',
      startOffset: repM.index,
      endOffset: repM.index + repM[0].length,
      confidence: 0.92,
      explanation: `Duplicate adjacent word "${repM[1]}".`,
    });
  }

  const grammarIssues: GrammarIssue[] = [];
  if (activeLang === 'en') {
    const svRx = /\b(?:the\s+)?(Supplier|Buyer|Vendor|Provider|Client|Contractor|Landlord|Tenant)\s+(agree|warrant|deliver|pay|have)\b/g;
    let gm: RegExpExecArray | null;
    while ((gm = svRx.exec(text)) !== null) {
      const ownerSec = sections.find((s) => gm!.index >= s.startOffset && gm!.index <= s.endOffset);
      grammarIssues.push({
        id: `GR-${grammarIssues.length + 1}`,
        ruleId: 'EN-SV-1',
        category: 'SUBJECT_VERB_AGREEMENT',
        severity: 'HIGH',
        spanText: gm[0],
        sentence: text.slice(Math.max(0, gm.index - 35), gm.index + 65),
        suggestion: `Use singular verb ending (${gm[1]} ${gm[2] === 'have' ? 'has' : gm[2] + 's'})`,
        explanation: 'Singular contracting party requires singular verb.',
        clauseRef: ownerSec?.clauseRef || 'CL-1',
        startOffset: gm.index,
        endOffset: gm.index + gm[0].length,
        confidence: 0.9,
      });
    }
  }

  const sentenceFormations: SentenceFormationSuggestion[] = sentencesWithOffsets
    .filter((s) => s.sentence.split(/\s+/).length >= 42)
    .slice(0, 8)
    .map((s, idx) => {
      const ownerSec = sections.find((sec) => s.startOffset >= sec.startOffset && s.startOffset <= sec.endOffset);
      return {
        id: `SF-${idx + 1}`,
        issueType: 'OVERLONG_SENTENCE',
        originalSentence: s.sentence,
        suggestedRewrite: s.sentence.replace(/;\s+/g, '. Furthermore, '),
        rationale: 'Long multi-clause sentence can be split into crisp obligations without altering meaning.',
        clauseRef: ownerSec?.clauseRef || 'CL-1',
        wordCount: s.sentence.split(/\s+/).length,
        preservesLegalMeaning: true,
      };
    });

  const passiveHits = (text.match(/\b(?:shall|will|must|is|are|was|were)\s+be\s+\w+(?:ed|en)\b/gi) || []).length;
  const passiveRatio = Number(Math.min(1, passiveHits / Math.max(1, sentencesWithOffsets.length)).toFixed(2));
  const complexWords = words.filter((w) => w.replace(/[^a-z]/gi, '').length >= 10).length;
  const complexWordRatio = Number((complexWords / Math.max(1, words.length)).toFixed(2));

  const readability: ReadabilityProfile = {
    languageCode: activeLang,
    metricName: meta.capabilities.readabilityMetricName,
    score: Math.max(15, Math.min(92, Number((82 - avgLen * 1.1).toFixed(1)))),
    gradeLevel:
      activeLang === 'en'
        ? `Grade ${Math.max(6, Math.min(18, Number((avgLen * 0.45 + 4).toFixed(1))))}`
        : `Structural ${Math.round(avgLen)} words/sent`,
    complexityLabel:
      avgLen > 30 ? 'HIGHLY_COMPLEX' : avgLen > 22 ? 'DENSE_LEGAL' : avgLen > 14 ? 'STANDARD' : 'PLAIN',
    avgSentenceLength: Number(avgLen.toFixed(1)),
    avgWordLength: Number((text.replace(/\s+/g, '').length / Math.max(1, words.length)).toFixed(2)),
    complexWordRatio,
    passiveVoiceRatio: passiveRatio,
    modalDensityPer100Words: Number(
      (((text.match(/\b(?:shall|must|may|will)\b/gi) || []).length / Math.max(1, words.length)) * 100).toFixed(2)
    ),
    clauseCount: sections.length,
    sentenceCount: Math.max(1, sentencesWithOffsets.length),
    wordCount: words.length,
    note: meta.capabilities.limitationNote || 'Computed using language-appropriate readability metrics.',
  };

  // Document-type-aware Missing Clauses & Evidence-grounded NLP Risks
  const missingClauses = getMissingClausesForType(effectiveDocType, text);
  const nlpRisks: NLPRiskItem[] = [];

  for (const ph of completeness.placeholders.slice(0, 6)) {
    nlpRisks.push({
      id: `RISK-PLH-${nlpRisks.length + 1}`,
      kind: 'LEGAL_OR_DRAFTING_DEFECT',
      severity: ph.kind === 'CUTOFF_CLAUSE' || ph.kind === 'EMPTY_SECTION' ? 'HIGH' : 'MEDIUM',
      title: `Incomplete Draft Artifact (${ph.kind.replace(/_/g, ' ')})`,
      description: `Line ${ph.lineNumber}: ${ph.context}`,
      clauseRef: `Line ${ph.lineNumber}`,
      sourceQuote: ph.context,
      recommendation: 'Complete or remove placeholder/cutoff draft text prior to execution.',
    });
  }

  for (const con of contradictions) {
    nlpRisks.push({
      id: `RISK-CONTRA-${nlpRisks.length + 1}`,
      kind: 'POTENTIAL_CONTRACT_RISK',
      severity: con.severity === 'HIGH' ? 'CRITICAL' : 'HIGH',
      title: `Contradiction: ${con.topic}`,
      description: con.explanation,
      clauseRef: `${con.clauseA} ↔ ${con.clauseB}`,
      sourceQuote: con.explanation,
      recommendation: 'Harmonize conflicting clauses and specify an explicit order of precedence.',
    });
  }

  for (const mc of missingClauses.filter((m) => m.importance === 'CRITICAL' || m.importance === 'HIGH').slice(0, 4)) {
    nlpRisks.push({
      id: `RISK-MISS-${nlpRisks.length + 1}`,
      kind: 'MISSING_PROTECTION',
      severity: mc.importance === 'CRITICAL' ? 'HIGH' : 'MEDIUM',
      title: `Missing Protection: ${mc.clauseName}`,
      description: mc.rationale,
      clauseRef: 'Document-wide',
      sourceQuote: text.slice(0, 140),
      recommendation: `Insert standard ${mc.clauseName} clause tailored to this agreement.`,
    });
  }

  // Flag one-sided unlimited liability or unilateral indemnity in clauses
  for (const sec of sections) {
    if (/\bunlimited\s+liability\b|\bindemnif(?:y|ies)\s+and\s+hold\s+harmless\b.*\bwithout\s+(?:cap|limit)\b/is.test(sec.text)) {
      nlpRisks.push({
        id: `RISK-LIAB-${nlpRisks.length + 1}`,
        kind: 'POTENTIAL_CONTRACT_RISK',
        severity: 'CRITICAL',
        title: 'Uncapped Liability / Broad Indemnity Exposure',
        description: `${sec.heading} contains uncapped liability or unrestricted indemnification language.`,
        clauseRef: sec.clauseRef,
        sourceQuote: sec.text.slice(0, 200),
        recommendation: 'Negotiate a mutual liability cap aligned with 12 months of fees paid.',
      });
    }
  }

  const limitations: string[] = [];
  if (meta.capabilities.limitationNote) {
    limitations.push(meta.capabilities.limitationNote);
  }
  if (completeness.isIncomplete) {
    limitations.push(
      `Document completeness is ${completeness.completenessStatus} (${completeness.completenessScore}/100); unstated terms are never inferred.`
    );
  }

  const langHealth = Math.max(30, 100 - spellingIssues.length * 4 - grammarIssues.length * 5);
  const legalStructure = Math.max(
    25,
    100 - nlpRisks.filter((r) => r.severity === 'CRITICAL' || r.severity === 'HIGH').length * 11 - missingClauses.length * 4
  );

  return {
    engine: 'hybrid_ts_nlp_fallback',
    engineVersion: '3.0.0-contextual-ts',
    languageDetection: langDetection,
    spellingIssues,
    grammarIssues,
    sentenceFormations,
    readability,
    entities,
    clauses: sections,
    semantic: {
      obligationsExtracted,
      rightsGranted,
      ambiguities,
      similarClausePairs,
      contradictions,
      coreferences,
    },
    nlpRisks,
    missingClauses,
    consistencyChecks,
    limitations,
    overallQualityScore: Math.round(langHealth * 0.4 + legalStructure * 0.6),
    languageHealthScore: langHealth,
    legalStructureScore: legalStructure,
    processingDurationMs: Math.max(1, Date.now() - started),
  };
}
