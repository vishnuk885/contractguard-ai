import { hasPermission, toCanonicalRole } from '../../../../shared/rbac.ts';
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
  static async evaluateAndAssign(
    findings: RiskFinding[],
    options?: { organizationId?: string; ownerId?: string }
  ): Promise<HumanReviewEvaluation> {
    const targetOrg = options?.organizationId || 'org-default';
    const ownerId = options?.ownerId;

    const reviewers = await db.findAll(
      'users',
      (u) =>
        u.status !== 'SUSPENDED' &&
        hasPermission(u.role, 'reviews.approve') &&
        (!ownerId || u.id !== ownerId) &&
        ((u.organizationId || 'org-default') === targetOrg || (u.organizationId || 'org-default') === 'org-default' || targetOrg === 'org-default')
    );
    const preferredReviewer =
      reviewers.find((u) => toCanonicalRole(u.role) === 'MANAGER_REVIEWER') ||
      reviewers.find((u) => toCanonicalRole(u.role) === 'ORG_ADMIN') ||
      reviewers[0] ||
      null;
    const assignedReviewerName = preferredReviewer ? preferredReviewer.name : 'Legal Review Queue';
    const assignedReviewerId = preferredReviewer ? preferredReviewer.id : null;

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
        (f.reviewStatus !== 'NONE' && Boolean(f.reviewStatus));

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
          assignedReviewerId: f.assignedReviewerId ?? null,
          assignedReviewer: f.assignedReviewer ?? null,
        };
      }

      // Preserve already-decided or escalated review status if previously updated
      const keepExistingStatus =
        f.reviewStatus === 'APPROVED' ||
        f.reviewStatus === 'REJECTED' ||
        f.reviewStatus === 'MODIFIED' ||
        f.reviewStatus === 'SEVERITY_MODIFIED' ||
        f.reviewStatus === 'OVERRIDDEN' ||
        f.reviewStatus === 'REQUIRES_EVIDENCE' ||
        f.reviewStatus === 'ESCALATED' ||
        f.reviewStatus === 'ASSIGNED' ||
        f.reviewStatus === 'IN_REVIEW';

      const defaultStatus: RiskFinding['reviewStatus'] = assignedReviewerId ? 'ASSIGNED' : 'PENDING_REVIEW';

      return {
        ...f,
        reviewStatus: keepExistingStatus ? f.reviewStatus : defaultStatus,
        reviewPriority: priority,
        assignedReviewerId: f.assignedReviewerId || assignedReviewerId,
        assignedReviewer: f.assignedReviewer || assignedReviewerName,
      };
    });

    const pending = updated.filter(
      (f) =>
        f.reviewStatus === 'PENDING_REVIEW' ||
        f.reviewStatus === 'ASSIGNED' ||
        f.reviewStatus === 'IN_REVIEW' ||
        f.reviewStatus === 'REQUIRES_EVIDENCE' ||
        f.reviewStatus === 'ESCALATED'
    );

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
