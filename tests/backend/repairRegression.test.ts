import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createExpressApp } from '../../backend/src/app.ts';
import { computeDeterministicRiskScore } from '../../backend/src/analysis/RiskScorer.ts';
import { db } from '../../backend/src/db/store.ts';

async function createUserAndLogin(
  app: ReturnType<typeof createExpressApp>,
  params: {
    name: string;
    email: string;
    role: 'SUPER_ADMIN' | 'ORG_ADMIN' | 'MANAGER_REVIEWER' | 'ANALYST' | 'STANDARD_USER' | 'READ_ONLY_REVIEWER';
    organizationId: string;
    uiLanguage?: 'en' | 'ar' | 'hi';
  }
) {
  const password = 'Password123!';
  const user = await db.insert('users', {
    name: params.name,
    email: params.email,
    passwordHash: await bcrypt.hash(password, 10),
    role: params.role,
    organizationId: params.organizationId,
    status: 'ACTIVE',
    uiLanguage: params.uiLanguage || 'en',
    contractAnalysisLanguage: 'auto',
    assistantResponseLanguage: 'auto',
    themePreference: 'system',
    aiDetailLevel: 'standard',
    analysisDepth: 'balanced',
    defaultRoutingPolicy: 'balanced',
    defaultAiMode: 'auto',
    monthlyBudgetUsd: 50,
    notificationsEnabled: true,
  });
  const login = await request(app).post('/api/auth/login').send({
    email: params.email,
    password,
  });
  expect(login.status).toBe(200);
  return { user, token: login.body.token as string };
}

async function seedContractAndAnalysis(params: {
  ownerId: string;
  organizationId: string;
  severity?: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  title?: string;
}) {
  const samplePageText =
    'Section 1. Confidentiality shall remain in force for five years. Section 2. No late payment penalty applies.';
  const doc = await db.insert('documents', {
    ownerId: params.ownerId,
    ownerName: 'Seeded Owner',
    organizationId: params.organizationId,
    originalName: 'MSA_Test_Contract.txt',
    storedName: 'msa_test_contract.txt',
    category: 'MSA',
    mimeType: 'text/plain',
    extension: 'txt',
    sizeBytes: 512,
    sha256: crypto.createHash('sha256').update(`${params.ownerId}:${Date.now()}:${Math.random()}`).digest('hex'),
    status: 'ANALYZED',
    primaryLanguage: 'en',
    extractedText: samplePageText,
    pageCount: 1,
    wordCount: 18,
    pages: [{ pageNumber: 1, startOffset: 0, endOffset: samplePageText.length, text: samplePageText }],
    chunks: [
      {
        chunkIndex: 0,
        heading: 'Section 1',
        pageStart: 1,
        pageEnd: 1,
        startOffset: 0,
        endOffset: samplePageText.length,
        text: samplePageText,
        tokenEstimate: 24,
      },
    ],
    currentVersion: 1,
  });

  const findingId = `F-${Math.random().toString(36).slice(2, 8)}`;
  const analysis = await db.insert('analyses', {
    documentId: doc.id,
    ownerId: params.ownerId,
    organizationId: params.organizationId,
    workflowId: db.newId(),
    status: 'COMPLETED',
    routingPolicy: 'balanced',
    selectionMode: 'auto',
    primaryProvider: 'groq',
    primaryModel: 'openai/gpt-oss-120b',
    verifierProvider: 'openrouter',
    verifierModel: 'openai/gpt-4o-mini',
    adjudicatorProvider: null,
    adjudicatorModel: null,
    independentVerificationAvailable: true,
    verificationNotice: 'Cross-model verification active.',
    legalDisclaimer: 'AI agreement does not guarantee legal correctness.',
    extractedMetadata: null,
    clauses: [],
    findings: [
      {
        findingId,
        category: 'Legal Risk',
        severity: params.severity || 'HIGH',
        title: params.title || 'Absence of confidentiality clause',
        explanation: 'Confidentiality obligations omit return/destruction deadline.',
        sourceQuote: 'Section 1. Confidentiality shall remain in force for five years.',
        pageNumber: 1,
        clauseReference: 'Section 1',
        confidence: 0.9,
        recommendation: 'Add 30-day destruction requirement.',
        primaryModel: 'openai/gpt-oss-120b',
        primaryProvider: 'groq',
        verifierModel: 'openai/gpt-4o-mini',
        verifierProvider: 'openrouter',
        verifierSeverity: 'MEDIUM',
        verifierExplanation: 'Duration is defined, though destruction SLA is absent.',
        evidenceVerified: true,
        verificationStatus: 'DISAGREEMENT',
        reviewStatus: 'PENDING_REVIEW',
        reviewPriority: 'HIGH',
        includedInVerifiedScore: true,
      },
    ],
    obligations: [],
    missingClauses: [],
    riskScoring: computeDeterministicRiskScore([]),
    chunkProgress: {
      totalChunks: 1,
      completedChunks: 1,
      failedChunks: 0,
      remainingChunks: 0,
      partialStatus: 'COMPLETE',
    },
  });

  return { doc, analysis, findingId };
}

describe('ContractGuardAI Repair Regression Suite (Review, RBAC, Billing, Multilingual Auth)', () => {
  const app = createExpressApp();
  const originalEnv = { ...process.env };

  beforeEach(() => {
    db.resetForTest();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.env = { ...originalEnv };
  });

  it('runs complete Review & Approvals workflow: assignment, SoD, MODIFIED/REQUEST_EVIDENCE/ESCALATED/APPROVED, duplicate guard, and org isolation', async () => {
    const owner = await createUserAndLogin(app, {
      name: 'Contract Uploader',
      email: 'uploader@org1.test',
      role: 'STANDARD_USER',
      organizationId: 'org-alpha',
    });
    const reviewer = await createUserAndLogin(app, {
      name: 'Independent Legal Reviewer',
      email: 'reviewer@org1.test',
      role: 'MANAGER_REVIEWER',
      organizationId: 'org-alpha',
    });
    const otherOrgReviewer = await createUserAndLogin(app, {
      name: 'Other Org Reviewer',
      email: 'reviewer@org2.test',
      role: 'MANAGER_REVIEWER',
      organizationId: 'org-beta',
    });

    const { analysis, findingId } = await seedContractAndAnalysis({
      ownerId: owner.user.id,
      organizationId: 'org-alpha',
      severity: 'HIGH',
    });

    // Eligible reviewers endpoint excludes uploader and other orgs
    const eligibleRes = await request(app)
      .get(`/api/review/reviewers?excludeOwnerId=${owner.user.id}`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(eligibleRes.status).toBe(200);
    expect(eligibleRes.body.reviewers.map((r: any) => r.id)).toContain(reviewer.user.id);
    expect(eligibleRes.body.reviewers.map((r: any) => r.id)).not.toContain(owner.user.id);
    expect(eligibleRes.body.reviewers.map((r: any) => r.id)).not.toContain(otherOrgReviewer.user.id);

    // Assigning a STANDARD_USER as reviewer is blocked by INVALID_REVIEWER_ROLE
    const invalidRoleAssign = await request(app)
      .post(`/api/review/${findingId}/assign`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ analysisId: analysis.id, reviewerId: owner.user.id });
    expect(invalidRoleAssign.status).toBe(403);
    expect(invalidRoleAssign.body.errorCode).toBe('INVALID_REVIEWER_ROLE');

    // Assigning a MANAGER_REVIEWER to their own uploaded contract is blocked by SELF_ASSIGNMENT_PROHIBITED
    const reviewerOwned = await seedContractAndAnalysis({
      ownerId: reviewer.user.id,
      organizationId: 'org-alpha',
      severity: 'MEDIUM',
    });
    const selfAssign = await request(app)
      .post(`/api/review/${reviewerOwned.findingId}/assign`)
      .set('Authorization', `Bearer ${reviewer.token}`)
      .send({ analysisId: reviewerOwned.analysis.id, reviewerId: reviewer.user.id });
    expect(selfAssign.status).toBe(403);
    expect(selfAssign.body.errorCode).toBe('SELF_ASSIGNMENT_PROHIBITED');

    // Cross-org assignment blocked
    const crossOrgAssign = await request(app)
      .post(`/api/review/${findingId}/assign`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ analysisId: analysis.id, reviewerId: otherOrgReviewer.user.id });
    expect(crossOrgAssign.status).toBe(403);
    expect(crossOrgAssign.body.errorCode).toBe('ORG_BOUNDARY_DENIED');

    // Valid assignment transitions status to ASSIGNED
    const assignOk = await request(app)
      .post(`/api/review/${findingId}/assign`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ analysisId: analysis.id, reviewerId: reviewer.user.id });
    expect(assignOk.status).toBe(200);
    const assignedFinding = assignOk.body.analysis.findings.find((f: any) => f.findingId === findingId);
    expect(assignedFinding.reviewStatus).toBe('ASSIGNED');
    expect(assignedFinding.assignedReviewerId).toBe(reviewer.user.id);

    // Uploader cannot approve their own finding
    const selfApprove = await request(app)
      .post(`/api/review/${findingId}/decision`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        analysisId: analysis.id,
        decision: 'APPROVED',
        comment: 'Self approval attempt',
        justification: 'Attempting to approve own contract.',
      });
    expect(selfApprove.status).toBe(403);

    // Standard user CAN request supporting evidence (triage/clarification)
    const reqEvidence = await request(app)
      .post(`/api/review/${findingId}/decision`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        analysisId: analysis.id,
        decision: 'REQUEST_EVIDENCE',
        comment: 'Need signed NDA annex',
        justification: 'Section 1 refers to Exhibit A missing from upload.',
      });
    expect(reqEvidence.status).toBe(201);
    expect(reqEvidence.body.analysis.findings.find((f: any) => f.findingId === findingId).reviewStatus).toBe(
      'REQUIRES_EVIDENCE'
    );

    // Cross-org reviewer cannot inspect or decide org-alpha finding
    const crossOrgDecision = await request(app)
      .post(`/api/review/${findingId}/decision`)
      .set('Authorization', `Bearer ${otherOrgReviewer.token}`)
      .send({
        analysisId: analysis.id,
        decision: 'APPROVED',
        comment: 'Cross org attempt',
        justification: 'Should fail org isolation.',
      });
    expect(crossOrgDecision.status).toBe(403);
    expect(crossOrgDecision.body.errorCode).toBe('ORG_BOUNDARY_DENIED');

    // Independent reviewer modifies finding text & severity
    const modifyRes = await request(app)
      .post(`/api/review/${findingId}/decision`)
      .set('Authorization', `Bearer ${reviewer.token}`)
      .send({
        analysisId: analysis.id,
        decision: 'MODIFIED',
        newSeverity: 'MEDIUM',
        updatedExplanation: 'Clarified 5-year confidentiality obligation with missing return clause.',
        updatedRecommendation: 'Add 15-day return/destruction addendum.',
        comment: 'Adjusted finding wording',
        justification: 'Verified against Section 1 text directly.',
      });
    expect(modifyRes.status).toBe(201);
    const modifiedFinding = modifyRes.body.analysis.findings.find((f: any) => f.findingId === findingId);
    expect(modifiedFinding.reviewStatus).toBe('MODIFIED');
    expect(modifiedFinding.severity).toBe('MEDIUM');
    expect(modifiedFinding.explanation).toContain('missing return clause');
    expect(modifiedFinding.recommendation).toContain('15-day return/destruction');

    // Duplicate identical MODIFIED decision prevented
    const dupRes = await request(app)
      .post(`/api/review/${findingId}/decision`)
      .set('Authorization', `Bearer ${reviewer.token}`)
      .send({
        analysisId: analysis.id,
        decision: 'MODIFIED',
        newSeverity: 'MEDIUM',
        comment: 'Repeat click',
        justification: 'Should be blocked as duplicate.',
      });
    expect(dupRes.status).toBe(409);
    expect(dupRes.body.errorCode).toBe('DUPLICATE_REVIEW_DECISION');

    // Escalate, then final Approve
    const escalateRes = await request(app)
      .post(`/api/review/${findingId}/decision`)
      .set('Authorization', `Bearer ${reviewer.token}`)
      .send({
        analysisId: analysis.id,
        decision: 'ESCALATED',
        comment: 'Escalating for VP review',
        justification: 'Confirming policy exception on destruction SLA.',
      });
    expect(escalateRes.status).toBe(201);
    expect(escalateRes.body.analysis.findings.find((f: any) => f.findingId === findingId).reviewStatus).toBe(
      'ESCALATED'
    );

    const approveRes = await request(app)
      .post(`/api/review/${findingId}/decision`)
      .set('Authorization', `Bearer ${reviewer.token}`)
      .send({
        analysisId: analysis.id,
        decision: 'APPROVED',
        comment: 'Approved after legal verification',
        justification: 'Clause language and remediation verified by counsel.',
        humanConfirmed: true,
      });
    expect(approveRes.status).toBe(201);
    expect(approveRes.body.analysis.findings.find((f: any) => f.findingId === findingId).reviewStatus).toBe(
      'APPROVED'
    );

    // GET /api/review returns summary counts and audit history with transitions
    const reviewQueueRes = await request(app)
      .get('/api/review')
      .set('Authorization', `Bearer ${reviewer.token}`);
    expect(reviewQueueRes.status).toBe(200);
    expect(reviewQueueRes.body.summary).toBeDefined();
    expect(reviewQueueRes.body.summary.RESOLVED).toBeGreaterThanOrEqual(1);
    expect(reviewQueueRes.body.history.length).toBeGreaterThanOrEqual(4);
    expect(reviewQueueRes.body.history[0].newStatus).toBe('APPROVED');
    expect(reviewQueueRes.body.history[0].previousStatus).toBe('ESCALATED');
  });

  it('enforces strict RBAC boundaries across settings, routing, models, evaluation, billing, and org-scoped admin', async () => {
    const standardUser = await createUserAndLogin(app, {
      name: 'Standard User',
      email: 'std@org1.test',
      role: 'STANDARD_USER',
      organizationId: 'org-alpha',
    });
    const readOnly = await createUserAndLogin(app, {
      name: 'Read Only',
      email: 'readonly@org1.test',
      role: 'READ_ONLY_REVIEWER',
      organizationId: 'org-alpha',
    });
    const orgAdmin = await createUserAndLogin(app, {
      name: 'Org Alpha Admin',
      email: 'admin@org1.test',
      role: 'ORG_ADMIN',
      organizationId: 'org-alpha',
    });
    const orgBetaUser = await createUserAndLogin(app, {
      name: 'Org Beta User',
      email: 'user@org2.test',
      role: 'STANDARD_USER',
      organizationId: 'org-beta',
    });

    // Standard user blocked from mutating system-wide settings or routing failover
    const sysSettingsDeny = await request(app)
      .put('/api/settings')
      .set('Authorization', `Bearer ${standardUser.token}`)
      .send({ systemMonthlyBudgetUsd: 999 });
    expect(sysSettingsDeny.status).toBe(403);

    const routingDeny = await request(app)
      .put('/api/routing')
      .set('Authorization', `Bearer ${standardUser.token}`)
      .send({ routingPolicy: 'balanced', selectionMode: 'auto', fallbackEnabled: false });
    expect(routingDeny.status).toBe(403);

    // Read-only reviewer blocked from /models, /evaluation/run, and /billing/create-order
    const modelsDeny = await request(app)
      .get('/api/models')
      .set('Authorization', `Bearer ${readOnly.token}`);
    expect(modelsDeny.status).toBe(403);

    const evalRunDeny = await request(app)
      .post('/api/evaluation/run')
      .set('Authorization', `Bearer ${readOnly.token}`)
      .send({});
    expect(evalRunDeny.status).toBe(403);

    const billingMutateDeny = await request(app)
      .post('/api/billing/create-order')
      .set('Authorization', `Bearer ${readOnly.token}`)
      .send({ planCode: 'PRO_MONTHLY' });
    expect(billingMutateDeny.status).toBe(403);

    // Org admin cannot suspend user in another organization
    const crossOrgSuspend = await request(app)
      .patch(`/api/admin/users/${orgBetaUser.user.id}/status`)
      .set('Authorization', `Bearer ${orgAdmin.token}`)
      .send({ status: 'SUSPENDED' });
    expect(crossOrgSuspend.status).toBe(403);
    expect(crossOrgSuspend.body.errorCode).toBe('ORG_BOUNDARY_DENIED');

    // Org admin audit logs are strictly scoped to their own organization
    const orgAuditLogs = await request(app)
      .get('/api/admin/audit-logs')
      .set('Authorization', `Bearer ${orgAdmin.token}`);
    expect(orgAuditLogs.status).toBe(200);
    for (const log of orgAuditLogs.body.logs) {
      expect(log.organizationId || 'org-alpha').toBe('org-alpha');
    }
  });

  it('normalizes Free plan billing status, guards malformed Razorpay order responses, and verifies HMAC payments idempotently', async () => {
    const user = await createUserAndLogin(app, {
      name: 'Billing User',
      email: 'billing@org1.test',
      role: 'STANDARD_USER',
      organizationId: 'org-alpha',
    });

    // Fresh user with zero subscription rows still receives full normalized FREE object
    const statusRes = await request(app)
      .get('/api/billing/status')
      .set('Authorization', `Bearer ${user.token}`);
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.subscription.planCode).toBe('FREE');
    expect(statusRes.body.subscription.planId).toBe('FREE');
    expect(statusRes.body.subscription.amount).toBe(0);
    expect(statusRes.body.subscription.usageLimits).toBeDefined();

    // Test malformed Razorpay response missing `.amount` & missing `.id`
    process.env.RAZORPAY_KEY_ID = 'rzp_test_123456';
    process.env.RAZORPAY_KEY_SECRET = 'rzp_secret_123456';
    process.env.RAZORPAY_WEBHOOK_SECRET = 'rzp_webhook_123456';

    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    // Case A: Razorpay returns order without `id` -> structured 502 RAZORPAY_INVALID_ORDER (no `.amount` crash)
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ entity: 'order' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    const badOrderRes = await request(app)
      .post('/api/billing/create-order')
      .set('Authorization', `Bearer ${user.token}`)
      .send({ planCode: 'MONTHLY' });
    expect(badOrderRes.status).toBe(502);
    expect(badOrderRes.body.errorCode).toBe('RAZORPAY_INVALID_ORDER');

    // Case B: Razorpay returns valid `id` but omits `amount` -> falls back safely to plan.pricePaise
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ id: 'order_test_999', currency: 'INR', status: 'created' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    const recoveredOrderRes = await request(app)
      .post('/api/billing/create-order')
      .set('Authorization', `Bearer ${user.token}`)
      .send({ planCode: 'MONTHLY' });
    expect(recoveredOrderRes.status).toBe(201);
    expect(recoveredOrderRes.body.order.id).toBe('order_test_999');
    expect(recoveredOrderRes.body.order.amount).toBeGreaterThan(0);

    // Case C: Valid HMAC signature verification activates subscription and replay is idempotent
    const paymentId = 'pay_test_999';
    const signature = crypto
      .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
      .update(`order_test_999|${paymentId}`)
      .digest('hex');

    const verifyRes = await request(app)
      .post('/api/billing/verify-payment')
      .set('Authorization', `Bearer ${user.token}`)
      .send({
        planCode: 'MONTHLY',
        razorpay_order_id: 'order_test_999',
        razorpay_payment_id: paymentId,
        razorpay_signature: signature,
      });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.subscription.planCode).toBe('MONTHLY');
    expect(verifyRes.body.subscription.status).toBe('ACTIVE');

    const replayRes = await request(app)
      .post('/api/billing/verify-payment')
      .set('Authorization', `Bearer ${user.token}`)
      .send({
        planCode: 'MONTHLY',
        razorpay_order_id: 'order_test_999',
        razorpay_payment_id: paymentId,
        razorpay_signature: signature,
      });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.invoice.id).toBe(verifyRes.body.invoice.id);
    expect(replayRes.body.subscription.id).toBe(verifyRes.body.subscription.id);
  });

  it('persists uiLanguage on registration and completes forgot-password -> reset-password with session revocation', async () => {
    const reg = await request(app).post('/api/auth/register').send({
      name: 'Arabic Counsel',
      email: 'arabic.counsel@org1.test',
      password: 'InitialPassword123',
      uiLanguage: 'ar',
    });
    expect(reg.status).toBe(201);
    expect(reg.body.user.uiLanguage).toBe('ar');
    const oldToken = reg.body.token as string;

    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${oldToken}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.uiLanguage).toBe('ar');

    // Request password reset
    const forgotRes = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'arabic.counsel@org1.test' });
    expect(forgotRes.status).toBe(200);
    expect(forgotRes.body.testResetToken).toBeTruthy();

    // Complete password reset
    const resetRes = await request(app)
      .post('/api/auth/reset-password')
      .send({
        email: 'arabic.counsel@org1.test',
        resetToken: forgotRes.body.testResetToken,
        newPassword: 'BrandNewPassword123',
      });
    expect(resetRes.status).toBe(200);
    expect(resetRes.body.ok).toBe(true);

    // Prior token must now be revoked
    const revokedCheck = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${oldToken}`);
    expect(revokedCheck.status).toBe(401);

    // Sign in with new password succeeds
    const loginNew = await request(app)
      .post('/api/auth/login')
      .send({
        email: 'arabic.counsel@org1.test',
        password: 'BrandNewPassword123',
      });
    expect(loginNew.status).toBe(200);
    expect(loginNew.body.user.uiLanguage).toBe('ar');
  });

  it('supports Legal Reviewer and Organization Admin registration, portal sign-in matching, and optional registration codes', async () => {
    // Default registration policy when codes are unset
    delete process.env.ADMIN_REGISTRATION_CODE;
    delete process.env.REVIEWER_REGISTRATION_CODE;
    const policyRes = await request(app).get('/api/auth/registration-policy');
    expect(policyRes.status).toBe(200);
    expect(policyRes.body).toEqual({
      requiresAdminCode: false,
      requiresReviewerCode: false,
    });

    // SUPER_ADMIN cannot be self-registered
    const superBlocked = await request(app).post('/api/auth/register').send({
      name: 'Blocked Super',
      email: 'blocked.super@org1.test',
      password: 'Password123!',
      role: 'SUPER_ADMIN',
    });
    expect(superBlocked.status).toBe(403);
    expect(superBlocked.body.errorCode).toBe('PRIVILEGE_ESCALATION_DENIED');

    // Register as Legal Reviewer
    const reviewerReg = await request(app).post('/api/auth/register').send({
      name: 'Elena Counsel',
      email: 'elena.reviewer@org1.test',
      password: 'Password123!',
      role: 'LEGAL_REVIEWER',
    });
    expect(reviewerReg.status).toBe(201);
    expect(reviewerReg.body.user.canonicalRole).toBe('MANAGER_REVIEWER');

    // Reviewer can sign in via Legal Reviewer portal, blocked from Admin portal
    const revLoginOk = await request(app).post('/api/auth/login').send({
      email: 'elena.reviewer@org1.test',
      password: 'Password123!',
      expectedRole: 'LEGAL_REVIEWER',
    });
    expect(revLoginOk.status).toBe(200);

    const revLoginAdminFail = await request(app).post('/api/auth/login').send({
      email: 'elena.reviewer@org1.test',
      password: 'Password123!',
      expectedRole: 'ORGANIZATION_ADMIN',
    });
    expect(revLoginAdminFail.status).toBe(403);
    expect(revLoginAdminFail.body.errorCode).toBe('ROLE_MISMATCH');

    // Reviewer is blocked from Admin user management
    const revAdminBlocked = await request(app)
      .get('/api/admin/users')
      .set('Authorization', `Bearer ${reviewerReg.body.token}`);
    expect(revAdminBlocked.status).toBe(403);

    // Register as Organization Admin
    const adminReg = await request(app).post('/api/auth/register').send({
      name: 'Marcus Admin',
      email: 'marcus.admin@org1.test',
      password: 'Password123!',
      role: 'ORGANIZATION_ADMIN',
      organizationName: 'Acme Legal Ops',
    });
    expect(adminReg.status).toBe(201);
    expect(adminReg.body.user.canonicalRole).toBe('ORG_ADMIN');
    expect(adminReg.body.user.organizationName).toBe('Acme Legal Ops');

    // Admin can sign in via Organization Admin portal and access admin & org routes
    const adminLoginOk = await request(app).post('/api/auth/login').send({
      email: 'marcus.admin@org1.test',
      password: 'Password123!',
      expectedRole: 'ORGANIZATION_ADMIN',
    });
    expect(adminLoginOk.status).toBe(200);

    const adminUsersRes = await request(app)
      .get('/api/admin/users')
      .set('Authorization', `Bearer ${adminLoginOk.body.token}`);
    expect(adminUsersRes.status).toBe(200);

    const adminOrgRes = await request(app)
      .get('/api/admin/organization')
      .set('Authorization', `Bearer ${adminLoginOk.body.token}`);
    expect(adminOrgRes.status).toBe(200);

    // When registration authorization codes are configured, enforce them strictly
    process.env.ADMIN_REGISTRATION_CODE = 'ORG-SECRET-99';
    process.env.REVIEWER_REGISTRATION_CODE = 'REV-SECRET-88';

    const guardedPolicy = await request(app).get('/api/auth/registration-policy');
    expect(guardedPolicy.status).toBe(200);
    expect(guardedPolicy.body).toEqual({
      requiresAdminCode: true,
      requiresReviewerCode: true,
    });

    const badAdminCode = await request(app).post('/api/auth/register').send({
      name: 'Unauthorized Admin',
      email: 'unauth.admin@org1.test',
      password: 'Password123!',
      role: 'ORGANIZATION_ADMIN',
      accessCode: 'WRONG-CODE',
    });
    expect(badAdminCode.status).toBe(403);
    expect(badAdminCode.body.errorCode).toBe('INVALID_REGISTRATION_CODE');

    const goodReviewerCode = await request(app).post('/api/auth/register').send({
      name: 'Authorized Reviewer',
      email: 'auth.reviewer@org1.test',
      password: 'Password123!',
      role: 'LEGAL_REVIEWER',
      accessCode: 'REV-SECRET-88',
    });
    expect(goodReviewerCode.status).toBe(201);
    expect(goodReviewerCode.body.user.canonicalRole).toBe('MANAGER_REVIEWER');
  });
});
