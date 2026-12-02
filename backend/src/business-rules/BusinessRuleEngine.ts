import { db } from '../db/store.ts';
import {
  ContractAnalysisRecord,
  DocumentRecord,
  RiskFinding,
  UserDTO,
} from '../../../shared/types.ts';

export interface RuleDecision {
  allowed: boolean;
  code: string;
  reason: string;
  requiresHumanConfirmation?: boolean;
}

export class BusinessRuleEngine {
  static canAccessDocument(user: UserDTO, doc: DocumentRecord): RuleDecision {
    if (user.role === 'LEGAL_REVIEWER') {
      return { allowed: true, code: 'ROLE_ACCESS_GRANTED', reason: 'Authorized role access' };
    }
    if (doc.ownerId === user.id) {
      return { allowed: true, code: 'OWNER_ACCESS_GRANTED', reason: 'Document owner access' };
    }
    return {
      allowed: false,
      code: 'OWNERSHIP_DENIED',
      reason: 'Users may only access documents they uploaded.',
    };
  }

  static canDeleteDocument(
    user: UserDTO,
    doc: DocumentRecord,
    humanConfirmed: boolean
  ): RuleDecision {
    const access = this.canAccessDocument(user, doc);
    if (!access.allowed) {
      return access;
    }
    if (user.role === 'LEGAL_REVIEWER' && doc.ownerId !== user.id) {
      return {
        allowed: false,
        code: 'DELETE_OWNERSHIP_DENIED',
        reason: 'Reviewers cannot delete documents owned by other users.',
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
  }): RuleDecision {
    const { reviewer, analysis, finding, decision, humanConfirmed } = params;

    // Rule: A reviewer must not approve their own uploaded contract
    if (analysis.ownerId === reviewer.id && decision === 'APPROVED') {
      return {
        allowed: false,
        code: 'SELF_APPROVAL_PROHIBITED',
        reason: 'Separation of duties: a user cannot approve findings on their own contract.',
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
