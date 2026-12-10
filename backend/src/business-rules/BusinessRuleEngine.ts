import {
  hasPermission,
  isOrgWideReader,
  isOrganizationAdmin,
  toCanonicalRole,
} from '../../../shared/rbac.ts';
import {
  ContractAnalysisRecord,
  DocumentRecord,
  RiskFinding,
  UserDTO,
} from '../../../shared/types.ts';
import { db } from '../db/store.ts';

export interface RuleDecision {
  allowed: boolean;
  code: string;
  reason: string;
  requiresHumanConfirmation?: boolean;
}

export class BusinessRuleEngine {
  static isUserAssignedToDocument(
    userId: string,
    doc: DocumentRecord,
    analysesForDoc?: ContractAnalysisRecord[]
  ): boolean {
    if (Array.isArray(doc.assignedReviewerIds) && doc.assignedReviewerIds.includes(userId)) {
      return true;
    }
    if (Array.isArray(analysesForDoc)) {
      return analysesForDoc.some(
        (a) =>
          a.documentId === doc.id &&
          Array.isArray(a.findings) &&
          a.findings.some((f) => f.assignedReviewerId === userId)
      );
    }
    return false;
  }

  static canAccessDocument(
    user: UserDTO,
    doc: DocumentRecord,
    analysesForDoc?: ContractAnalysisRecord[]
  ): RuleDecision {
    if (doc.ownerId === user.id) {
      return { allowed: true, code: 'OWNER_ACCESS_GRANTED', reason: 'Document owner access' };
    }
    const userOrg = user.organizationId || 'org-default';
    const docOrg = doc.organizationId || 'org-default';
    if (userOrg !== docOrg) {
      return {
        allowed: false,
        code: 'OWNERSHIP_DENIED',
        reason: 'Users may only access documents within their organization scope.',
      };
    }

    const canonical = toCanonicalRole(user.role);
    if (hasPermission(user.role, 'contracts:read_org') || isOrgWideReader(user.role)) {
      return {
        allowed: true,
        code: 'ORG_READ_ACCESS_GRANTED',
        reason: 'Organization-wide read access granted under role permissions.',
      };
    }

    if (
      (canonical === 'MANAGER_REVIEWER' || canonical === 'READ_ONLY_REVIEWER') &&
      hasPermission(user.role, 'contracts.view_assigned') &&
      this.isUserAssignedToDocument(user.id, doc, analysesForDoc)
    ) {
      return {
        allowed: true,
        code: 'ASSIGNED_REVIEWER_ACCESS_GRANTED',
        reason: 'Assigned Legal Reviewer access granted',
      };
    }

    return {
      allowed: false,
      code: 'OWNERSHIP_DENIED',
      reason:
        canonical === 'MANAGER_REVIEWER' || canonical === 'READ_ONLY_REVIEWER'
          ? 'Legal Reviewers may only access contracts they own or contracts explicitly assigned to them.'
          : 'Standard Users may only access contracts they own.',
    };
  }

  static canDeleteDocument(
    user: UserDTO,
    doc: DocumentRecord,
    humanConfirmed: boolean
  ): RuleDecision {
    if (!hasPermission(user.role, 'contracts:delete') && !hasPermission(user.role, 'contracts:delete_own')) {
      return {
        allowed: false,
        code: 'ROLE_DELETE_DENIED',
        reason: 'Your role does not permit deleting contracts.',
      };
    }

    const access = this.canAccessDocument(user, doc);
    if (!access.allowed) {
      return access;
    }

    if (doc.ownerId !== user.id && !isOrganizationAdmin(user.role)) {
      return {
        allowed: false,
        code: 'DELETE_OWNERSHIP_DENIED',
        reason: 'Only contract owners or organization administrators can delete this contract.',
      };
    }
    if (!humanConfirmed) {
      return {
        allowed: false,
        code: 'CONFIRMATION_REQUIRED',
        reason: 'Explicit human confirmation is required before deleting contracts or completed analyses.',
        requiresHumanConfirmation: true,
      };
    }
    return { allowed: true, code: 'DELETE_ALLOWED', reason: 'Confirmed deletion authorized.' };
  }

  static canReviewFinding(params: {
    reviewer: UserDTO;
    analysis: ContractAnalysisRecord;
    finding: RiskFinding;
    decision: string;
    humanConfirmed: boolean;
    documentOrganizationId?: string | null;
    doc?: DocumentRecord | null;
  }): RuleDecision {
    const { reviewer, analysis, finding, decision, humanConfirmed, documentOrganizationId, doc } = params;

    const analysisOrg = analysis.organizationId || documentOrganizationId || 'org-default';
    const reviewerOrg = reviewer.organizationId || 'org-default';
    if (analysis.ownerId !== reviewer.id && analysisOrg !== reviewerOrg) {
      return {
        allowed: false,
        code: 'ORG_BOUNDARY_DENIED',
        reason: 'Access denied: cannot review findings outside your organization.',
      };
    }

    const canonical = toCanonicalRole(reviewer.role);
    // For non-owner Legal Reviewers, enforce explicit assignment (to doc or finding) when doc/finding assignment exists
    if ((canonical === 'MANAGER_REVIEWER' || canonical === 'READ_ONLY_REVIEWER') && analysis.ownerId !== reviewer.id) {
      const assignedToFinding = finding.assignedReviewerId === reviewer.id;
      const assignedToDoc = doc ? this.isUserAssignedToDocument(reviewer.id, doc, [analysis]) : false;
      const hasAnyFindingAssignee = Boolean(finding.assignedReviewerId);
      const hasAnyDocAssignees = Boolean(doc && Array.isArray(doc.assignedReviewerIds) && doc.assignedReviewerIds.length > 0);
      if ((hasAnyFindingAssignee || hasAnyDocAssignees) && !assignedToFinding && !assignedToDoc) {
        return {
          allowed: false,
          code: 'REVIEW_ASSIGNMENT_REQUIRED',
          reason: 'This finding or contract is assigned to a different Legal Reviewer.',
        };
      }
    }

    // Rule: A reviewer must not approve their own uploaded contract (Separation of Duties)
    if (analysis.ownerId === reviewer.id && decision === 'APPROVED') {
      return {
        allowed: false,
        code: 'SELF_APPROVAL_PROHIBITED',
        reason: 'Separation of duties: a user cannot approve findings on their own contract.',
      };
    }

    if (decision === 'REQUEST_EVIDENCE' || decision === 'REQUEST_MORE_ANALYSIS') {
      if (!hasPermission(reviewer.role, 'reviews.request_evidence')) {
        return {
          allowed: false,
          code: 'REVIEW_PERMISSION_DENIED',
          reason: 'Your role lacks permission to request additional evidence.',
        };
      }
    } else if (decision === 'ESCALATED') {
      if (!hasPermission(reviewer.role, 'reviews.escalate')) {
        return {
          allowed: false,
          code: 'REVIEW_PERMISSION_DENIED',
          reason: 'Your role lacks permission to escalate findings.',
        };
      }
    } else if (decision === 'APPROVED') {
      if (!hasPermission(reviewer.role, 'reviews.approve')) {
        return {
          allowed: false,
          code: 'REVIEW_PERMISSION_DENIED',
          reason: 'Your role lacks Legal Reviewer or Organization Admin authority to approve findings.',
        };
      }
    } else if (decision === 'REJECTED') {
      if (!hasPermission(reviewer.role, 'reviews.reject')) {
        return {
          allowed: false,
          code: 'REVIEW_PERMISSION_DENIED',
          reason: 'Your role lacks Legal Reviewer or Organization Admin authority to reject findings.',
        };
      }
    } else if (decision === 'MODIFIED' || decision === 'SEVERITY_MODIFIED') {
      if (!hasPermission(reviewer.role, 'reviews.modify')) {
        return {
          allowed: false,
          code: 'REVIEW_PERMISSION_DENIED',
          reason: 'Your role lacks Legal Reviewer or Organization Admin authority to modify findings.',
        };
      }
    } else if (decision === 'OVERRIDDEN') {
      if (!hasPermission(reviewer.role, 'reviews.override')) {
        return {
          allowed: false,
          code: 'REVIEW_PERMISSION_DENIED',
          reason: 'Your role lacks Legal Reviewer or Organization Admin authority to override findings.',
        };
      }
    } else {
      return {
        allowed: false,
        code: 'REVIEW_PERMISSION_DENIED',
        reason: 'Unsupported review decision action.',
      };
    }

    const isCriticalApproval = finding.severity === 'CRITICAL' && decision === 'APPROVED';
    const isDisputedOverride =
      (finding.verificationStatus === 'DISAGREEMENT' ||
        finding.verificationStatus === 'EVIDENCE_MISMATCH' ||
        finding.verificationStatus === 'UNSUPPORTED') &&
      decision === 'OVERRIDDEN';

    if ((isCriticalApproval || isDisputedOverride) && !humanConfirmed) {
      return {
        allowed: false,
        code: 'HUMAN_CONFIRMATION_REQUIRED',
        reason:
          'Approving critical findings or overriding disputed findings requires explicit human confirmation.',
        requiresHumanConfirmation: true,
      };
    }

    if (analysis.status !== 'COMPLETED' && analysis.status !== 'PARTIAL') {
      return {
        allowed: false,
        code: 'INVALID_ANALYSIS_STATE',
        reason: `Cannot review findings when analysis status is ${analysis.status}.`,
      };
    }

    return {
      allowed: true,
      code: 'REVIEW_AUTHORIZED',
      reason: 'Review decision authorized under governance rules.',
    };
  }

  static canAssignReviewer(params: {
    actor: UserDTO;
    targetReviewer: UserDTO;
    analysis: ContractAnalysisRecord;
    documentOrganizationId?: string | null;
  }): RuleDecision {
    const { actor, targetReviewer, analysis, documentOrganizationId } = params;
    const analysisOrg = analysis.organizationId || documentOrganizationId || 'org-default';
    const actorOrg = actor.organizationId || 'org-default';
    const targetOrg = targetReviewer.organizationId || 'org-default';

    if (analysis.ownerId !== actor.id && actorOrg !== analysisOrg) {
      return {
        allowed: false,
        code: 'ORG_BOUNDARY_DENIED',
        reason: 'Cannot assign reviewers for contracts outside your organization.',
      };
    }

    // Either has reviews.assign OR is the owner requesting an independent reviewer on their own contract
    const canAssignPerm = hasPermission(actor.role, 'reviews.assign') || analysis.ownerId === actor.id;
    if (!canAssignPerm) {
      return {
        allowed: false,
        code: 'REVIEW_PERMISSION_DENIED',
        reason: 'Your role does not permit assigning reviewers.',
      };
    }

    if (targetReviewer.status === 'SUSPENDED') {
      return {
        allowed: false,
        code: 'REVIEWER_SUSPENDED',
        reason: 'Cannot assign a suspended user as a reviewer.',
      };
    }

    if (targetOrg !== analysisOrg) {
      return {
        allowed: false,
        code: 'ORG_BOUNDARY_DENIED',
        reason: 'Assigned reviewer must belong to the contract organization.',
      };
    }

    if (!hasPermission(targetReviewer.role, 'reviews.approve')) {
      return {
        allowed: false,
        code: 'INVALID_REVIEWER_ROLE',
        reason: 'Assigned reviewer must hold Legal Reviewer or Organization Admin authority.',
      };
    }

    if (targetReviewer.id === analysis.ownerId) {
      return {
        allowed: false,
        code: 'SELF_ASSIGNMENT_PROHIBITED',
        reason: 'Separation of duties: the contract uploader cannot be assigned as the independent reviewer.',
      };
    }

    return {
      allowed: true,
      code: 'ASSIGNMENT_AUTHORIZED',
      reason: 'Independent reviewer assignment authorized.',
    };
  }

  static async checkMonthlyBudget(params: {
    user: UserDTO;
    estimatedCostUsd: number;
    budgetAuthorized?: boolean;
  }): Promise<{
    allowed: boolean;
    requiresAuthorization: boolean;
    currentSpendUsd: number;
    monthlyBudgetUsd: number;
    remainingUsd: number;
    reason: string;
  }> {
    const sys = db.getSystemConfig();
    const monthlyBudgetUsd = Math.min(
      params.user.monthlyBudgetUsd ?? sys.monthlyBudgetUsd,
      sys.monthlyBudgetUsd > 0 ? sys.monthlyBudgetUsd : params.user.monthlyBudgetUsd
    );

    const startOfMonth = new Date();
    startOfMonth.setUTCDate(1);
    startOfMonth.setUTCHours(0, 0, 0, 0);

    const usageRecords = await db.findAll(
      'usage',
      (u) => u.userId === params.user.id && u.createdAt >= startOfMonth.toISOString()
    );

    const currentSpendUsd = usageRecords.reduce(
      (sum, u) => sum + (u.reportedCostUsd ?? u.estimatedCostUsd ?? 0),
      0
    );
    const remainingUsd = Math.max(0, monthlyBudgetUsd - currentSpendUsd);

    if (currentSpendUsd + params.estimatedCostUsd > monthlyBudgetUsd && !params.budgetAuthorized) {
      return {
        allowed: false,
        requiresAuthorization: true,
        currentSpendUsd: Number(currentSpendUsd.toFixed(6)),
        monthlyBudgetUsd,
        remainingUsd: Number(remainingUsd.toFixed(6)),
        reason: `Estimated analysis cost ($${params.estimatedCostUsd.toFixed(4)}) exceeds remaining monthly budget ($${remainingUsd.toFixed(4)}). Authorization required.`,
      };
    }

    return {
      allowed: true,
      requiresAuthorization: false,
      currentSpendUsd: Number(currentSpendUsd.toFixed(6)),
      monthlyBudgetUsd,
      remainingUsd: Number(remainingUsd.toFixed(6)),
      reason: 'Within configured monthly budget.',
    };
  }

  static checkIdempotency(key?: string): { duplicate: boolean; existingResourceId?: string } {
    if (!key || !key.trim()) return { duplicate: false };
    const sys = db.getSystemConfig();
    const existing = sys.idempotencyKeys[key.trim()];
    if (existing) {
      return { duplicate: true, existingResourceId: existing };
    }
    return { duplicate: false };
  }

  static registerIdempotency(key: string | undefined, resourceId: string) {
    if (!key || !key.trim()) return;
    const sys = db.getSystemConfig();
    db.updateSystemConfig({
      idempotencyKeys: {
        ...sys.idempotencyKeys,
        [key.trim()]: resourceId,
      },
    });
  }
}
