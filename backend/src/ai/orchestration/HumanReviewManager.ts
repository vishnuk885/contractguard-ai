import { db } from '../../db/store.ts';
import { RiskFinding } from '../../../../shared/types.ts';

export interface HumanReviewEvaluation {
  flaggedFindings: RiskFinding[];
  pendingCount: number;
  criticalCount: number;
  highPriorityCount: number;
  assignedReviewerName: string;
  escalationReasons: string[];
}

export class HumanReviewManager {
  static async evaluateAndAssign(findings: RiskFinding[]): Promise<HumanReviewEvaluation> {
    const reviewers = await db.findAll(
      'users',
      (u) => u.role === 'LEGAL_REVIEWER'
    );
    const preferredReviewer = reviewers[0] || null;
    const assignedReviewerName = preferredReviewer ? preferredReviewer.name : 'Legal Review Queue';

    const escalationReasons = new Set<string>();

    const updated = findings.map((f) => {
      const reasons: string[] = [];

      if (f.severity === 'CRITICAL') {
        reasons.push('Critical risk severity');
      }
      if (f.verificationStatus === 'DISAGREEMENT') {
        reasons.push('Multi-model disagreement');
      }
      if (f.verificationStatus === 'EVIDENCE_MISMATCH') {
        reasons.push('Evidence mismatch between primary and verifier');
      }
      if (f.verificationStatus === 'UNSUPPORTED' || !f.evidenceVerified) {
        reasons.push('Missing verbatim source evidence');
      }
      if (f.verificationStatus === 'UNVERIFIABLE' || f.verificationStatus === 'UNVERIFIED_UNIQUE') {
        reasons.push('Unverified or verifier-unique finding');
      }
      if (f.confidence < 0.65) {
        reasons.push(`Low confidence (${Math.round(f.confidence * 100)}%)`);
      }

      const needsReview =
        reasons.length > 0 ||
        f.reviewStatus === 'PENDING_REVIEW';

      reasons.forEach((r) => escalationReasons.add(r));

      const priority: RiskFinding['reviewPriority'] =
        f.severity === 'CRITICAL' || f.verificationStatus === 'DISAGREEMENT'
          ? 'CRITICAL'
          : f.severity === 'HIGH' || f.verificationStatus === 'EVIDENCE_MISMATCH' || !f.evidenceVerified
            ? 'HIGH'
            : f.confidence < 0.65 || f.severity === 'MEDIUM'
              ? 'MEDIUM'
              : 'LOW';

      if (!needsReview) {
        return {
          ...f,
          reviewPriority: priority,
          assignedReviewer: f.assignedReviewer ?? null,
        };
      }

      // Preserve already-decided review status if previously finalized
      const keepExistingFinal =
        f.reviewStatus === 'APPROVED' ||
        f.reviewStatus === 'REJECTED' ||
        f.reviewStatus === 'SEVERITY_MODIFIED' ||
        f.reviewStatus === 'OVERRIDDEN';

      return {
        ...f,
        reviewStatus: keepExistingFinal ? f.reviewStatus : ('PENDING_REVIEW' as const),
        reviewPriority: priority,
        assignedReviewer: f.assignedReviewer || assignedReviewerName,
      };
    });

    const pending = updated.filter((f) => f.reviewStatus === 'PENDING_REVIEW');

    return {
      flaggedFindings: updated,
      pendingCount: pending.length,
      criticalCount: pending.filter((f) => f.reviewPriority === 'CRITICAL').length,
      highPriorityCount: pending.filter((f) => f.reviewPriority === 'HIGH').length,
      assignedReviewerName,
      escalationReasons: Array.from(escalationReasons),
    };
  }
}
