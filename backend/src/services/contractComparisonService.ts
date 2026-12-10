import {
  ContractAnalysisRecord,
  ContractObligation,
  DocumentRecord,
  ExtractedClause,
  RiskFinding,
} from '../../../shared/types.ts';
import { db } from '../db/store.ts';

export interface ContractCompareResult {
  comparedAt: string;
  left: {
    contractId: string;
    name: string;
    versionNumber: number;
    category: string;
    wordCount: number;
    pageCount: number;
    sha256: string;
    analysisId: string | null;
    verifiedRiskScore: number | null;
    riskBand: string | null;
  };
  right: {
    contractId: string;
    name: string;
    versionNumber: number;
    category: string;
    wordCount: number;
    pageCount: number;
    sha256: string;
    analysisId: string | null;
    verifiedRiskScore: number | null;
    riskBand: string | null;
  };
  summary: {
    identicalText: boolean;
    textSimilarityPercent: number;
    wordCountDelta: number;
    pageCountDelta: number;
    riskScoreDelta: number | null;
    addedClausesCount: number;
    removedClausesCount: number;
    sharedClausesCount: number;
    addedFindingsCount: number;
    resolvedFindingsCount: number;
    addedObligationsCount: number;
    removedObligationsCount: number;
  };
  metadataDiffs: Array<{
    field: string;
    label: string;
    leftValue: string;
    rightValue: string;
    changed: boolean;
  }>;
  clauseDiffs: {
    addedInRight: Array<{ title: string; clauseType: string; sectionRef: string }>;
    removedFromLeft: Array<{ title: string; clauseType: string; sectionRef: string }>;
    matched: Array<{ title: string; clauseType: string; leftSection: string; rightSection: string }>;
  };
  findingDiffs: {
    newInRight: Array<{ title: string; category: string; severity: string }>;
    removedFromLeft: Array<{ title: string; category: string; severity: string }>;
    severityChanges: Array<{ title: string; leftSeverity: string; rightSeverity: string }>;
  };
  obligationDiffs: {
    addedInRight: Array<{ party: string; description: string; priority: string }>;
    removedFromLeft: Array<{ party: string; description: string; priority: string }>;
  };
  lineDiff: {
    addedLinesCount: number;
    removedLinesCount: number;
    sampleAdded: string[];
    sampleRemoved: string[];
  };
}

function normalizeKey(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function computeLineDiff(textA: string, textB: string) {
  const linesA = textA
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const linesB = textB
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const setA = new Set(linesA);
  const setB = new Set(linesB);

  const added = linesB.filter((l) => !setA.has(l));
  const removed = linesA.filter((l) => !setB.has(l));
  const unionSize = new Set([...linesA, ...linesB]).size;
  const intersectionSize = [...setA].filter((l) => setB.has(l)).length;
  const textSimilarityPercent =
    unionSize === 0 ? 100 : Math.round((intersectionSize / unionSize) * 100);

  return {
    identicalText: textA.trim() === textB.trim(),
    textSimilarityPercent,
    addedLinesCount: added.length,
    removedLinesCount: removed.length,
    sampleAdded: added.slice(0, 12),
    sampleRemoved: removed.slice(0, 12),
  };
}

export async function compareContractsOrVersions(params: {
  docA: DocumentRecord;
  docB: DocumentRecord;
  versionA?: number;
  versionB?: number;
}): Promise<ContractCompareResult> {
  const { docA, docB, versionA, versionB } = params;

  const [versionsA, versionsB, analysesA, analysesB] = await Promise.all([
    db.findAll('contractVersions', (v) => v.contractId === docA.id),
    db.findAll('contractVersions', (v) => v.contractId === docB.id),
    db.findAll('analyses', (a) => a.documentId === docA.id),
    db.findAll('analyses', (a) => a.documentId === docB.id),
  ]);

  const sortedVerA = [...versionsA].sort((x, y) => y.versionNumber - x.versionNumber);
  const sortedVerB = [...versionsB].sort((x, y) => y.versionNumber - x.versionNumber);

  const selectedVerA = versionA
    ? sortedVerA.find((v) => v.versionNumber === versionA) || null
    : sortedVerA[0] || null;
  const selectedVerB = versionB
    ? sortedVerB.find((v) => v.versionNumber === versionB) || null
    : sortedVerB[0] || null;

  const textA = selectedVerA?.extractedText || docA.extractedText || '';
  const textB = selectedVerB?.extractedText || docB.extractedText || '';

  const wordCountA = selectedVerA?.wordCount ?? docA.wordCount;
  const wordCountB = selectedVerB?.wordCount ?? docB.wordCount;
  const pageCountA = selectedVerA?.pageCount ?? docA.pageCount;
  const pageCountB = selectedVerB?.pageCount ?? docB.pageCount;

  const sortedAnalA = [...analysesA]
    .filter((a) => a.status === 'COMPLETED' || a.status === 'PARTIAL')
    .sort((x, y) => y.createdAt.localeCompare(x.createdAt));
  const sortedAnalB = [...analysesB]
    .filter((a) => a.status === 'COMPLETED' || a.status === 'PARTIAL')
    .sort((x, y) => y.createdAt.localeCompare(x.createdAt));

  const latestA: ContractAnalysisRecord | null = sortedAnalA[0] || null;
  const latestB: ContractAnalysisRecord | null = sortedAnalB[0] || null;

  const lineDiff = computeLineDiff(textA, textB);

  const metaFields: Array<[string, string, (a: ContractAnalysisRecord | null) => string]> = [
    ['contractType', 'Contract Type', (a) => a?.extractedMetadata?.contractType || '—'],
    ['parties', 'Parties', (a) => a?.extractedMetadata?.parties?.join(', ') || '—'],
    ['effectiveDate', 'Effective Date', (a) => a?.extractedMetadata?.effectiveDate || '—'],
    ['expirationDate', 'Expiration Date', (a) => a?.extractedMetadata?.expirationDate || '—'],
    ['paymentTerms', 'Payment Terms', (a) => a?.extractedMetadata?.paymentTerms || '—'],
    ['jurisdiction', 'Governing Law / Jurisdiction', (a) => a?.extractedMetadata?.jurisdiction || '—'],
    ['terminationConditions', 'Termination', (a) => a?.extractedMetadata?.terminationConditions || '—'],
    ['confidentialitySummary', 'Confidentiality', (a) => a?.extractedMetadata?.confidentialitySummary || '—'],
    ['limitationOfLiabilitySummary', 'Liability Cap', (a) => a?.extractedMetadata?.limitationOfLiabilitySummary || '—'],
    ['intellectualPropertySummary', 'IP Ownership', (a) => a?.extractedMetadata?.intellectualPropertySummary || '—'],
    ['disputeResolutionSummary', 'Dispute Resolution', (a) => a?.extractedMetadata?.disputeResolutionSummary || '—'],
  ];

  const metadataDiffs = metaFields.map(([field, label, getter]) => {
    const leftValue = getter(latestA);
    const rightValue = getter(latestB);
    return {
      field,
      label,
      leftValue,
      rightValue,
      changed: normalizeKey(leftValue) !== normalizeKey(rightValue),
    };
  });

  // Clause comparison
  const clausesA: ExtractedClause[] = latestA?.clauses || [];
  const clausesB: ExtractedClause[] = latestB?.clauses || [];
  const clauseMapA = new Map<string, ExtractedClause>(
    clausesA.map((c) => [normalizeKey(`${c.clauseType} ${c.title}`), c])
  );
  const clauseMapB = new Map<string, ExtractedClause>(
    clausesB.map((c) => [normalizeKey(`${c.clauseType} ${c.title}`), c])
  );

  const addedInRight: Array<{ title: string; clauseType: string; sectionRef: string }> = [];
  const removedFromLeft: Array<{ title: string; clauseType: string; sectionRef: string }> = [];
  const matched: Array<{ title: string; clauseType: string; leftSection: string; rightSection: string }> = [];

  for (const [k, cB] of clauseMapB.entries()) {
    const cA = clauseMapA.get(k);
    if (cA) {
      matched.push({
        title: cB.title,
        clauseType: cB.clauseType,
        leftSection: cA.sectionRef,
        rightSection: cB.sectionRef,
      });
    } else {
      addedInRight.push({ title: cB.title, clauseType: cB.clauseType, sectionRef: cB.sectionRef });
    }
  }
  for (const [k, cA] of clauseMapA.entries()) {
    if (!clauseMapB.has(k)) {
      removedFromLeft.push({ title: cA.title, clauseType: cA.clauseType, sectionRef: cA.sectionRef });
    }
  }

  // Finding comparison
  const findingsA: RiskFinding[] = latestA?.findings || [];
  const findingsB: RiskFinding[] = latestB?.findings || [];
  const findMapA = new Map<string, RiskFinding>(findingsA.map((f) => [normalizeKey(f.title), f]));
  const findMapB = new Map<string, RiskFinding>(findingsB.map((f) => [normalizeKey(f.title), f]));

  const newInRight: Array<{ title: string; category: string; severity: string }> = [];
  const resolvedFromLeft: Array<{ title: string; category: string; severity: string }> = [];
  const severityChanges: Array<{ title: string; leftSeverity: string; rightSeverity: string }> = [];

  for (const [k, fB] of findMapB.entries()) {
    const fA = findMapA.get(k);
    if (!fA) {
      newInRight.push({ title: fB.title, category: fB.category, severity: fB.severity });
    } else if (fA.severity !== fB.severity) {
      severityChanges.push({ title: fB.title, leftSeverity: fA.severity, rightSeverity: fB.severity });
    }
  }
  for (const [k, fA] of findMapA.entries()) {
    if (!findMapB.has(k)) {
      resolvedFromLeft.push({ title: fA.title, category: fA.category, severity: fA.severity });
    }
  }

  // Obligation comparison
  const oblsA: ContractObligation[] = latestA?.obligations || [];
  const oblsB: ContractObligation[] = latestB?.obligations || [];
  const oblMapA = new Map<string, ContractObligation>(
    oblsA.map((o) => [normalizeKey(`${o.party} ${o.description.slice(0, 60)}`), o])
  );
  const oblMapB = new Map<string, ContractObligation>(
    oblsB.map((o) => [normalizeKey(`${o.party} ${o.description.slice(0, 60)}`), o])
  );

  const oblAdded = [...oblMapB.entries()]
    .filter(([k]) => !oblMapA.has(k))
    .map(([, o]) => ({ party: o.party, description: o.description, priority: o.priority }));
  const oblRemoved = [...oblMapA.entries()]
    .filter(([k]) => !oblMapB.has(k))
    .map(([, o]) => ({ party: o.party, description: o.description, priority: o.priority }));

  const scoreA = latestA?.riskScoring?.verifiedRiskScore ?? null;
  const scoreB = latestB?.riskScoring?.verifiedRiskScore ?? null;
  const riskScoreDelta =
    scoreA !== null && scoreB !== null ? Number((scoreB - scoreA).toFixed(2)) : null;

  return {
    comparedAt: new Date().toISOString(),
    left: {
      contractId: docA.id,
      name: docA.originalName,
      versionNumber: selectedVerA?.versionNumber ?? docA.currentVersion ?? 1,
      category: docA.category,
      wordCount: wordCountA,
      pageCount: pageCountA,
      sha256: selectedVerA?.sha256 || docA.sha256,
      analysisId: latestA?.id ?? null,
      verifiedRiskScore: scoreA,
      riskBand: latestA?.riskScoring?.riskBand ?? null,
    },
    right: {
      contractId: docB.id,
      name: docB.originalName,
      versionNumber: selectedVerB?.versionNumber ?? docB.currentVersion ?? 1,
      category: docB.category,
      wordCount: wordCountB,
      pageCount: pageCountB,
      sha256: selectedVerB?.sha256 || docB.sha256,
      analysisId: latestB?.id ?? null,
      verifiedRiskScore: scoreB,
      riskBand: latestB?.riskScoring?.riskBand ?? null,
    },
    summary: {
      identicalText: lineDiff.identicalText,
      textSimilarityPercent: lineDiff.textSimilarityPercent,
      wordCountDelta: wordCountB - wordCountA,
      pageCountDelta: pageCountB - pageCountA,
      riskScoreDelta,
      addedClausesCount: addedInRight.length,
      removedClausesCount: removedFromLeft.length,
      sharedClausesCount: matched.length,
      addedFindingsCount: newInRight.length,
      resolvedFindingsCount: resolvedFromLeft.length,
      addedObligationsCount: oblAdded.length,
      removedObligationsCount: oblRemoved.length,
    },
    metadataDiffs,
    clauseDiffs: {
      addedInRight,
      removedFromLeft,
      matched,
    },
    findingDiffs: {
      newInRight,
      removedFromLeft: resolvedFromLeft,
      severityChanges,
    },
    obligationDiffs: {
      addedInRight: oblAdded,
      removedFromLeft: oblRemoved,
    },
    lineDiff: {
      addedLinesCount: lineDiff.addedLinesCount,
      removedLinesCount: lineDiff.removedLinesCount,
      sampleAdded: lineDiff.sampleAdded,
      sampleRemoved: lineDiff.sampleRemoved,
    },
  };
}
