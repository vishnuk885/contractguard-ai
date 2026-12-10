import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createExpressApp } from '../../backend/src/app.ts';
import { verifyQuoteAgainstDocument } from '../../backend/src/analysis/EvidenceVerifier.ts';
import { db } from '../../backend/src/db/store.ts';
import { signAuthToken } from '../../backend/src/security/authMiddleware.ts';
import { runContextualLegalNlp } from '../../backend/src/services/legalNlpEngine.ts';
import { getUserEntitlements } from '../../backend/src/services/entitlementService.ts';

async function createSeededUser(params: {
  name: string;
  email: string;
  role?:
    | 'SUPER_ADMIN'
    | 'ORG_ADMIN'
    | 'MANAGER_REVIEWER'
    | 'ANALYST'
    | 'STANDARD_USER'
    | 'READ_ONLY_REVIEWER';
  organizationId?: string;
  subscriptionPlan?: 'FREE' | 'MONTHLY' | 'YEARLY';
  subscriptionStatus?: 'ACTIVE' | 'CANCELLED' | 'EXPIRED';
}) {
  const passwordHash = await bcrypt.hash('SecurePass123!', 10);
  const user = await db.insert('users', {
    name: params.name,
    email: params.email.toLowerCase(),
    passwordHash,
    role: params.role || 'ANALYST',
    organizationId: params.organizationId || 'org-alpha',
    organizationName: params.organizationId === 'org-beta' ? 'Beta Corp' : 'Alpha Corp',
    status: 'ACTIVE',
    themePreference: 'system',
    uiLanguage: 'en',
    contractAnalysisLanguage: 'auto',
    assistantResponseLanguage: 'auto',
    notificationsEnabled: true,
    defaultRoutingPolicy: 'balanced',
    defaultAiMode: 'auto',
    monthlyBudgetUsd: 50,
    subscriptionPlan: params.subscriptionPlan || 'FREE',
    subscriptionStatus: params.subscriptionStatus || 'ACTIVE',
  });
  const token = signAuthToken(user);
  return { user, token };
}

describe('Contextual Legal NLP, RAG Isolation, Razorpay Billing & Entitlement Upgrade', () => {
  const app = createExpressApp();

  beforeEach(() => {
    db.resetForTest();
  });

  it('extracts obligation negation, conditions, deadlines, coreferences, contradictions, and Unicode/CJK evidence quotes', () => {
    const sampleContract = [
      'MASTER SERVICES AGREEMENT',
      'Section 1. Confidentiality.',
      'The Receiving Party ("Vendor") shall not disclose any Confidential Information to third parties without prior written consent.',
      'It shall notify the Disclosing Party within 48 hours of any unauthorized access.',
      '',
      'Section 2. Payment & Remedies.',
      'If Buyer fails to pay undisputed invoices within 15 days, Vendor may suspend services upon 5 days written notice.',
      '',
      'Section 3. Assignment Rights.',
      'Customer may assign this Agreement freely without consent.',
      '',
      'Section 4. Assignment Restrictions.',
      'Customer shall not assign this Agreement without prior written approval.',
    ].join('\n');

    const nlp = runContextualLegalNlp({
      text: sampleContract,
      title: 'Enterprise Vendor MSA',
      documentType: 'MSA',
      analysisLanguage: 'en',
    });

    const negatedOb = nlp.semantic.obligationsExtracted.find((o) => o.negated);
    expect(negatedOb).toBeDefined();
    expect(negatedOb?.modality).toBe('PROHIBITED');

    const conditionalOb = nlp.semantic.obligationsExtracted.find((o) => Boolean(o.condition));
    expect(conditionalOb).toBeDefined();
    expect(conditionalOb?.condition?.toLowerCase()).toContain('if buyer fails');

    const deadlineOb = nlp.semantic.obligationsExtracted.find((o) => Boolean(o.deadline));
    expect(deadlineOb).toBeDefined();

    expect(nlp.semantic.coreferences?.length).toBeGreaterThanOrEqual(1);
    expect(nlp.semantic.contradictions.some((c) => c.topic === 'ASSIGNMENT PERMISSION')).toBe(true);
    expect(nlp.missingClauses.length).toBeGreaterThan(0);

    // Doc-type aware missing clauses check for NDA vs SaaS
    const minimalNda = runContextualLegalNlp({
      text: 'NON-DISCLOSURE AGREEMENT. Parties agree to protect business ideas.',
      documentType: 'NDA',
      analysisLanguage: 'en',
    });
    expect(
      minimalNda.missingClauses.some((m) => m.clauseName.includes('Confidentiality Survival'))
    ).toBe(true);

    // Unicode / CJK EvidenceVerifier test (Japanese)
    const jpText = '秘密保持契約書。受領者は開示者の書面による事前承諾なく機密情報を第三者に開示してはならない。';
    const jpCheck = verifyQuoteAgainstDocument(
      '開示者の書面による事前承諾なく機密情報を第三者に開示してはならない',
      jpText,
      [{ pageNumber: 1, startOffset: 0, endOffset: jpText.length, text: jpText }]
    );
    expect(jpCheck.verified).toBe(true);
    expect(jpCheck.matchedPage).toBe(1);
  });

  it('enforces strict user-level RAG isolation, multi-contract RAG citations, and honest missing-evidence refusal', async () => {
    const prevGemini = process.env.GEMINI_API_KEY;
    const prevGroq = process.env.GROQ_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GROQ_API_KEY;

    try {
      const userA = await createSeededUser({
        name: 'User Alpha',
        email: 'usera@contractguard.test',
        role: 'ANALYST',
        organizationId: 'org-shared',
        subscriptionPlan: 'MONTHLY',
      });
      const userB = await createSeededUser({
        name: 'User Beta',
        email: 'userb@contractguard.test',
        role: 'ANALYST',
        organizationId: 'org-shared',
        subscriptionPlan: 'MONTHLY',
      });

      // User A uploads two contracts
      const docA1 = await request(app)
        .post('/api/documents/text')
        .set('Authorization', `Bearer ${userA.token}`)
        .send({
          title: 'Alpha Secret NDA',
          text: 'CONFIDENTIAL NDA. Project Orion exclusivity penalty is USD 950,000 payable within 10 business days.',
        });
      expect(docA1.status).toBe(201);
      const docA1Id = docA1.body.document.id;

      const docA2 = await request(app)
        .post('/api/documents/text')
        .set('Authorization', `Bearer ${userA.token}`)
        .send({
          title: 'Alpha Cloud SLA',
          text: 'CLOUD SLA. Guaranteed monthly uptime SLA is 99.95% with 20% service credit for breaches.',
        });
      expect(docA2.status).toBe(201);
      const docA2Id = docA2.body.document.id;

      // User A indexes docA1
      const indexA = await request(app)
        .post(`/api/assistant/rag/index/${docA1Id}`)
        .set('Authorization', `Bearer ${userA.token}`)
        .send({});
      expect(indexA.status).toBe(200);

      // User B in same org is strictly blocked (403) from indexing or referencing User A's contract
      const blockedIndexB = await request(app)
        .post(`/api/assistant/rag/index/${docA1Id}`)
        .set('Authorization', `Bearer ${userB.token}`)
        .send({});
      expect(blockedIndexB.status).toBe(403);

      const blockedConvB = await request(app)
        .post('/api/assistant/conversations')
        .set('Authorization', `Bearer ${userB.token}`)
        .send({ contractIds: [docA1Id] });
      expect(blockedConvB.status).toBe(403);

      // User B creates portfolio conversation (has 0 own contracts) -> must NOT leak User A's chunks and must return honest refusal
      const convB = await request(app)
        .post('/api/assistant/conversations')
        .set('Authorization', `Bearer ${userB.token}`)
        .send({ title: 'Beta Portfolio' });
      expect(convB.status).toBe(201);

      const msgB = await request(app)
        .post(`/api/assistant/conversations/${convB.body.conversation.id}/messages`)
        .set('Authorization', `Bearer ${userB.token}`)
        .send({ content: 'What is the Project Orion exclusivity penalty?' });
      expect(msgB.status).toBe(201);
      expect(msgB.body.message.evidenceVerified).toBe(false);
      expect(msgB.body.message.citations).toEqual([]);
      expect(msgB.body.message.content).not.toContain('950,000');

      // User A creates multi-contract conversation across docA1 + docA2 -> retrieves verified citations
      const multiConvA = await request(app)
        .post('/api/assistant/conversations')
        .set('Authorization', `Bearer ${userA.token}`)
        .send({
          contractIds: [docA1Id, docA2Id],
          title: 'Multi-Contract Orion + SLA Review',
        });
      expect(multiConvA.status).toBe(201);
      expect(multiConvA.body.conversation.contractIds).toEqual([docA1Id, docA2Id]);

      const msgA = await request(app)
        .post(`/api/assistant/conversations/${multiConvA.body.conversation.id}/messages`)
        .set('Authorization', `Bearer ${userA.token}`)
        .send({ content: 'What is the Project Orion exclusivity penalty and SLA uptime?' });
      expect(msgA.status).toBe(201);
      expect(msgA.body.message.evidenceVerified).toBe(true);
      expect(msgA.body.message.citations.length).toBeGreaterThan(0);

      // Off-topic general knowledge prompt (e.g. "what is AI") must be refused cleanly by the Contract Domain Guard
      const offTopicRes = await request(app)
        .post(`/api/assistant/conversations/${multiConvA.body.conversation.id}/messages`)
        .set('Authorization', `Bearer ${userA.token}`)
        .send({ content: 'what is AI' });
      expect(offTopicRes.status).toBe(201);
      expect(offTopicRes.body.message.evidenceVerified).toBe(false);
      expect(offTopicRes.body.message.citations).toEqual([]);
      expect(offTopicRes.body.message.content).toContain('dedicated strictly to contract analysis');

      const convHistoryRes = await request(app)
        .get(`/api/assistant/conversations/${multiConvA.body.conversation.id}`)
        .set('Authorization', `Bearer ${userA.token}`);
      expect(convHistoryRes.status).toBe(200);
      expect(convHistoryRes.body.messages.some((m: any) => m.role === 'user' && m.content === 'what is AI')).toBe(true);

      // PATCH contractIds cleanly updates conversation scope for owner
      const rescoped = await request(app)
        .patch(`/api/assistant/conversations/${multiConvA.body.conversation.id}`)
        .set('Authorization', `Bearer ${userA.token}`)
        .send({ contractIds: [docA1Id] });
      expect(rescoped.status).toBe(200);
      expect(rescoped.body.conversation.contractId).toBe(docA1Id);
      expect(rescoped.body.conversation.contractIds).toEqual([docA1Id]);
    } finally {
      if (prevGemini !== undefined) process.env.GEMINI_API_KEY = prevGemini;
      if (prevGroq !== undefined) process.env.GROQ_API_KEY = prevGroq;
    }
  });

  it('serves INR billing plans, verifies Razorpay HMAC payment & webhook, enforces entitlements cleanly, and expires without data loss', async () => {
    const prevKeyId = process.env.RAZORPAY_KEY_ID;
    const prevKeySecret = process.env.RAZORPAY_KEY_SECRET;
    const prevWebhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;

    process.env.RAZORPAY_KEY_ID = 'rzp_test_contractguard';
    process.env.RAZORPAY_KEY_SECRET = 'rzp_test_secret_123456';
    process.env.RAZORPAY_WEBHOOK_SECRET = 'rzp_webhook_secret_654321';

    const originalFetch = globalThis.fetch;

    try {
      const user = await createSeededUser({
        name: 'Billing Customer',
        email: 'billing@contractguard.test',
        role: 'ANALYST',
        subscriptionPlan: 'FREE',
      });

      // 1. Catalog pricing check (INR)
      const plansRes = await request(app)
        .get('/api/billing/plans')
        .set('Authorization', `Bearer ${user.token}`);
      expect(plansRes.status).toBe(200);
      expect(plansRes.body.currency).toBe('INR');
      const freePlan = plansRes.body.plans.find((p: any) => p.code === 'FREE');
      const monthlyPlan = plansRes.body.plans.find((p: any) => p.code === 'MONTHLY');
      const yearlyPlan = plansRes.body.plans.find((p: any) => p.code === 'YEARLY');
      expect(freePlan.priceInr).toBe(0);
      expect(monthlyPlan.priceInr).toBe(1499);
      expect(yearlyPlan.priceInr).toBe(14390);
      expect(yearlyPlan.savingsPercent).toBe(20);
      expect(yearlyPlan.savingsAmountInr).toBe(3598);

      // 2. Upload two contracts on FREE plan (allowed up to 15/mo)
      const doc1 = await request(app)
        .post('/api/documents/text')
        .set('Authorization', `Bearer ${user.token}`)
        .send({
          title: 'Service Agreement One',
          text: 'SERVICE AGREEMENT ONE. Vendor shall deliver cloud services within 30 days for INR 50,000.',
        });
      expect(doc1.status).toBe(201);
      const doc1Id = doc1.body.document.id;

      const doc2 = await request(app)
        .post('/api/documents/text')
        .set('Authorization', `Bearer ${user.token}`)
        .send({
          title: 'Service Agreement Two',
          text: 'SERVICE AGREEMENT TWO. Client may terminate on 30 days prior written notice.',
        });
      expect(doc2.status).toBe(201);
      const doc2Id = doc2.body.document.id;

      // 3. FREE plan entitlement enforcement: translation, comparison, multi-contract chat return 402
      const blockedTranslate = await request(app)
        .post('/api/language/translate')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ contractId: doc1Id, targetLanguage: 'hi', scope: 'SUMMARY' });
      expect(blockedTranslate.status).toBe(402);
      expect(blockedTranslate.body.errorCode).toBe('FEATURE_UPGRADE_REQUIRED');

      const blockedCompare = await request(app)
        .post('/api/models/compare')
        .set('Authorization', `Bearer ${user.token}`)
        .send({
          clauseText: 'Either party may terminate for material breach upon 30 days prior written notice.',
          targets: [{ provider: 'groq', model: 'openai/gpt-oss-120b' }],
        });
      expect(blockedCompare.status).toBe(402);
      expect(blockedCompare.body.errorCode).toBe('FEATURE_UPGRADE_REQUIRED');

      const blockedMultiChat = await request(app)
        .post('/api/assistant/conversations')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ contractIds: [doc1Id, doc2Id] });
      expect(blockedMultiChat.status).toBe(402);
      expect(blockedMultiChat.body.errorCode).toBe('FEATURE_UPGRADE_REQUIRED');

      // 4. Create Razorpay order (mock Razorpay REST endpoint only for external HTTP call)
      globalThis.fetch = vi.fn(async () => {
        return new Response(
          JSON.stringify({
            id: 'order_TestOrder001',
            amount: 149900,
            currency: 'INR',
            receipt: 'cg_test_receipt_1',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as unknown as typeof fetch;

      const orderRes = await request(app)
        .post('/api/billing/create-order')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ planCode: 'MONTHLY' });
      expect(orderRes.status).toBe(201);
      expect(orderRes.body.order.id).toBe('order_TestOrder001');
      expect(orderRes.body.order.amount).toBe(149900);

      // 5. Reject tampered Razorpay payment signature
      const badVerify = await request(app)
        .post('/api/billing/verify-payment')
        .set('Authorization', `Bearer ${user.token}`)
        .send({
          razorpay_order_id: 'order_TestOrder001',
          razorpay_payment_id: 'pay_TestPay001',
          razorpay_signature: 'deadbeefinvalid0000000000000000',
        });
      expect(badVerify.status).toBe(400);
      expect(badVerify.body.errorCode).toBe('INVALID_PAYMENT_SIGNATURE');

      // 6. Verify valid HMAC-SHA256 Razorpay payment signature -> activates MONTHLY + GST invoice
      const validSig = crypto
        .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET!)
        .update('order_TestOrder001|pay_TestPay001')
        .digest('hex');

      const goodVerify = await request(app)
        .post('/api/billing/verify-payment')
        .set('Authorization', `Bearer ${user.token}`)
        .send({
          razorpay_order_id: 'order_TestOrder001',
          razorpay_payment_id: 'pay_TestPay001',
          razorpay_signature: validSig,
        });
      expect(goodVerify.status).toBe(200);
      expect(goodVerify.body.subscription.status).toBe('ACTIVE');
      expect(goodVerify.body.subscription.planCode).toBe('MONTHLY');
      expect(goodVerify.body.invoice.totalInr).toBe(1499);
      expect(goodVerify.body.entitlements.isPaid).toBe(true);

      // 7. Invoice download works
      const invDownload = await request(app)
        .get(`/api/billing/invoices/${goodVerify.body.invoice.id}/download`)
        .set('Authorization', `Bearer ${user.token}`);
      expect(invDownload.status).toBe(200);
      expect(invDownload.text).toContain(goodVerify.body.invoice.invoiceNumber);

      // 8. Multi-contract Assistant now unlocked on MONTHLY
      const unlockedMultiChat = await request(app)
        .post('/api/assistant/conversations')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ contractIds: [doc1Id, doc2Id] });
      expect(unlockedMultiChat.status).toBe(201);

      // 9. Raw-body HMAC webhook verification + idempotency
      const webhookPayload = JSON.stringify({
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: 'pay_TestPay001',
              order_id: 'order_TestOrder001',
            },
          },
        },
      });
      const badWebhook = await request(app)
        .post('/api/billing/webhook')
        .set('Content-Type', 'application/json')
        .set('x-razorpay-signature', 'invalid_webhook_sig')
        .send(webhookPayload);
      expect(badWebhook.status).toBe(401);

      const whSig = crypto
        .createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET!)
        .update(webhookPayload)
        .digest('hex');

      const whOk1 = await request(app)
        .post('/api/billing/webhook')
        .set('Content-Type', 'application/json')
        .set('x-razorpay-signature', whSig)
        .send(webhookPayload);
      expect(whOk1.status).toBe(200);
      expect(whOk1.body.ok).toBe(true);
      expect(whOk1.body.duplicate).toBe(false);

      const whOk2 = await request(app)
        .post('/api/billing/webhook')
        .set('Content-Type', 'application/json')
        .set('x-razorpay-signature', whSig)
        .send(webhookPayload);
      expect(whOk2.status).toBe(200);
      expect(whOk2.body.duplicate).toBe(true);

      // 10. Subscription expiration falls back cleanly to FREE without deleting user contracts
      await db.updateById('subscriptions', goodVerify.body.subscription.id, {
        currentPeriodEnd: new Date(Date.now() - 60_000).toISOString(),
      });
      const expiredEnt = await getUserEntitlements({
        id: user.user.id,
        subscriptionPlan: 'MONTHLY',
        subscriptionStatus: 'ACTIVE',
      });
      expect(expiredEnt.planCode).toBe('FREE');
      expect(expiredEnt.status).toBe('EXPIRED');
      expect(expiredEnt.isExpired).toBe(true);

      // User documents are 100% preserved after expiration
      const docsCheck = await request(app)
        .get('/api/contracts')
        .set('Authorization', `Bearer ${user.token}`);
      expect(docsCheck.status).toBe(200);
      expect(docsCheck.body.contracts.length).toBe(2);
    } finally {
      globalThis.fetch = originalFetch;
      if (prevKeyId !== undefined) process.env.RAZORPAY_KEY_ID = prevKeyId;
      else delete process.env.RAZORPAY_KEY_ID;
      if (prevKeySecret !== undefined) process.env.RAZORPAY_KEY_SECRET = prevKeySecret;
      else delete process.env.RAZORPAY_KEY_SECRET;
      if (prevWebhookSecret !== undefined) process.env.RAZORPAY_WEBHOOK_SECRET = prevWebhookSecret;
      else delete process.env.RAZORPAY_WEBHOOK_SECRET;
    }
  });
});
