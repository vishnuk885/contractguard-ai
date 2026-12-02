import {
  RiskCategory,
  RiskFinding,
  RiskScoringSummary,
  RiskSeverity,
} from '../../../shared/types.ts';

export const SEVERITY_WEIGHTS: Record<RiskSeverity, number> = {
  CRITICAL: 25,
  HIGH: 15,
  MEDIUM: 8,
  LOW: 3,
  INFORMATIONAL: 0,
};

export const RISK_FORMULA_DESCRIPTION =
  'Verified Risk Score = min(100, sum(weight(severity) for each finding where evidenceVerified=true, verificationStatus != UNSUPPORTED, and reviewStatus != REJECTED)). Severity weights: CRITICAL=25, HIGH=15, MEDIUM=8, LOW=3, INFORMATIONAL=0. Bands: 0-24 LOW, 25-49 MEDIUM, 50-74 HIGH, 75-100 CRITICAL.';

export function computeDeterministicRiskScore(findings: RiskFinding[]): RiskScoringSummary {
  const categoryScores: Record<RiskCategory, number> = {
    'Legal Risk': 0,
    'Financial Risk': 0,
    'Operational Risk': 0,
    'Compliance Risk': 0,
    'Privacy Risk': 0,
    'Contractual Risk': 0,
  };

  let verifiedRaw = 0;
  let unverifiedRaw = 0;
  let excludedFindingCount = 0;

  for (const f of findings) {
    const weight = SEVERITY_WEIGHTS[f.severity] ?? 0;
    const isRejected = f.reviewStatus === 'REJECTED';
    const isUnsupported =
      !f.evidenceVerified ||
      f.verificationStatus === 'UNSUPPORTED' ||
      f.verificationStatus === 'EVIDENCE_MISMATCH';

    if (isRejected || isUnsupported) {
      excludedFindingCount += 1;
      unverifiedRaw += weight;
      continue;
    }

    verifiedRaw += weight;
    categoryScores[f.category] = Math.min(100, (categoryScores[f.category] ?? 0) + weight);
  }

  const verifiedRiskScore = Math.min(100, verifiedRaw);
  const unverifiedRiskScore = Math.min(100, verifiedRaw + unverifiedRaw);

  let riskBand: RiskScoringSummary['riskBand'] = 'LOW';
  if (verifiedRiskScore >= 75) riskBand = 'CRITICAL';
  else if (verifiedRiskScore >= 50) riskBand = 'HIGH';
  else if (verifiedRiskScore >= 25) riskBand = 'MEDIUM';

  return {
    verifiedRiskScore,
    unverifiedRiskScore,
    riskBand,
    evaluationStatus: 'AVAILABLE',
    formulaDescription: RISK_FORMULA_DESCRIPTION,
    severityWeights: SEVERITY_WEIGHTS,
    excludedFindingCount,
    categoryScores,
  };
}

export function createUnavailableRiskScore(
  evaluationStatus: 'UNAVAILABLE' | 'NOT_EVALUATED' = 'UNAVAILABLE'
): RiskScoringSummary {
  return {
    verifiedRiskScore: null,
    unverifiedRiskScore: null,
    riskBand: 'NOT_EVALUATED',
    evaluationStatus,
    formulaDescription: RISK_FORMULA_DESCRIPTION,
    severityWeights: SEVERITY_WEIGHTS,
    excludedFindingCount: 0,
    categoryScores: {
      'Legal Risk': 0,
      'Financial Risk': 0,
      'Operational Risk': 0,
      'Compliance Risk': 0,
      'Privacy Risk': 0,
      'Contractual Risk': 0,
    },
  };
}
