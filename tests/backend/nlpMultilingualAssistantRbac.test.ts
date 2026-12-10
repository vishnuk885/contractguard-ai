import bcrypt from 'bcryptjs';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createExpressApp } from '../../backend/src/app.ts';
import { db } from '../../backend/src/db/store.ts';
import { signAuthToken } from '../../backend/src/security/authMiddleware.ts';

async function createSeededUser(params: {
  name: string;
  email: string;
  role:
    | 'SUPER_ADMIN'
    | 'ORG_ADMIN'
    | 'MANAGER_REVIEWER'
    | 'ANALYST'
    | 'STANDARD_USER'
    | 'READ_ONLY_REVIEWER';
  organizationId?: string;
}) {
  const passwordHash = await bcrypt.hash('SecurePass123!', 10);
  const user = await db.insert('users', {
    name: params.name,
    email: params.email.toLowerCase(),
    passwordHash,
    role: params.role,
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
  });
  const token = signAuthToken(user);
  return { user, token };
}

describe('NLP, Multilingual, Assistant RAG, Sessions & 6-Role RBAC Integration', () => {
  const app = createExpressApp();

  beforeEach(() => {
    db.resetForTest();
  });

  it('enforces 6-role RBAC permissions across upload, delete, assistant, and cross-org admin endpoints', async () => {
    const superAdmin = await createSeededUser({
      name: 'Super Admin',
      email: 'super@contractguard.test',
      role: 'SUPER_ADMIN',
      organizationId: 'org-alpha',
    });
    const orgAdmin = await createSeededUser({
      name: 'Org Admin',
      email: 'orgadmin@contractguard.test',
      role: 'ORG_ADMIN',
      organizationId: 'org-alpha',
    });
    const readOnly = await createSeededUser({
      name: 'Read Only Reviewer',
      email: 'readonly@contractguard.test',
      role: 'READ_ONLY_REVIEWER',
      organizationId: 'org-alpha',
    });
    const betaUser = await createSeededUser({
      name: 'Beta User',
      email: 'betauser@contractguard.test',
      role: 'STANDARD_USER',
      organizationId: 'org-beta',
    });

    // READ_ONLY_REVIEWER cannot upload contracts, send assistant messages, or open admin console
    const blockedUpload = await request(app)
      .post('/api/documents/text')
      .set('Authorization', `Bearer ${readOnly.token}`)
      .send({
        title: 'Blocked Draft',
        text: 'MASTER SERVICES AGREEMENT. Section 1. Confidentiality applies to both parties.',
      });
    expect(blockedUpload.status).toBe(403);
    expect(blockedUpload.body.code).toBe('PERMISSION_DENIED');

    const blockedAssistant = await request(app)
      .post('/api/assistant/conversations')
      .set('Authorization', `Bearer ${readOnly.token}`)
      .send({ title: 'Should Fail' });
    expect(blockedAssistant.status).toBe(403);
    expect(blockedAssistant.body.code).toBe('PERMISSION_DENIED');

    // ORG_ADMIN can provision an ANALYST inside org-alpha
    const provisionRes = await request(app)
      .post('/api/admin/users')
      .set('Authorization', `Bearer ${orgAdmin.token}`)
      .send({
        name: 'Alpha Analyst',
        email: 'analyst@contractguard.test',
        password: 'AnalystPassword123',
        role: 'ANALYST',
      });
    expect(provisionRes.status).toBe(201);
    expect(provisionRes.body.user.canonicalRole).toBe('ANALYST');

    // ORG_ADMIN cannot escalate anyone to SUPER_ADMIN
    const escalateRes = await request(app)
      .patch(`/api/admin/users/${provisionRes.body.user.id}/role`)
      .set('Authorization', `Bearer ${orgAdmin.token}`)
      .send({ role: 'SUPER_ADMIN' });
    expect(escalateRes.status).toBe(403);

    // ORG_ADMIN cannot modify users outside their organization
    const crossOrgRes = await request(app)
      .patch(`/api/admin/users/${betaUser.user.id}/role`)
      .set('Authorization', `Bearer ${orgAdmin.token}`)
      .send({ role: 'ANALYST' });
    expect(crossOrgRes.status).toBe(403);

    // SUPER_ADMIN can view all 6 roles & list users across orgs
    const rolesRes = await request(app)
      .get('/api/admin/roles')
      .set('Authorization', `Bearer ${superAdmin.token}`);
    expect(rolesRes.status).toBe(200);
    expect(rolesRes.body.roles).toHaveLength(6);

    const allUsersRes = await request(app)
      .get('/api/admin/users')
      .set('Authorization', `Bearer ${superAdmin.token}`);
    expect(allUsersRes.status).toBe(200);
    expect(allUsersRes.body.users.some((u: any) => u.id === betaUser.user.id)).toBe(true);

    // Org Admin uploads a contract, Read-Only Reviewer in same org can read it but cannot delete it
    const createdDoc = await request(app)
      .post('/api/documents/text')
      .set('Authorization', `Bearer ${orgAdmin.token}`)
      .send({
        title: 'Alpha Vendor SLA',
        text: 'SERVICE LEVEL AGREEMENT. Section 1. Uptime 99.9%. Buyer may terminate with 30 days written notice.',
      });
    expect(createdDoc.status).toBe(201);
    const docId = createdDoc.body.document.id;

    const readDoc = await request(app)
      .get(`/api/contracts/${docId}`)
      .set('Authorization', `Bearer ${readOnly.token}`);
    expect(readDoc.status).toBe(200);
    expect(readDoc.body.contract.id).toBe(docId);

    const deleteDoc = await request(app)
      .delete(`/api/documents/${docId}`)
      .set('Authorization', `Bearer ${readOnly.token}`)
      .send({ confirmed: true });
    expect(deleteDoc.status).toBe(403);
    expect(['PERMISSION_DENIED', 'ROLE_DELETE_DENIED']).toContain(deleteDoc.body.code);
  });

  it('runs NLP analysis, persists entity verification, detects 15 languages incl. RTL Arabic & Telugu, and saves 3-level preferences', async () => {
    const analyst = await createSeededUser({
      name: 'NLP Analyst',
      email: 'nlpanalyst@contractguard.test',
      role: 'ANALYST',
    });

    // 1. Supported 15 languages endpoint
    const langRes = await request(app).get('/api/language/supported');
    expect(langRes.status).toBe(200);
    expect(langRes.body.totalCount).toBe(15);
    expect(langRes.body.languages.find((l: any) => l.code === 'ar')?.direction).toBe('rtl');

    // 2. Language detection across English, Telugu, and Arabic
    const enDetect = await request(app)
      .post('/api/language/detect')
      .set('Authorization', `Bearer ${analyst.token}`)
      .send({
        text: 'MASTER SERVICES AGREEMENT. Either party may terminate for material breach upon thirty (30) days written notice.',
      });
    expect(enDetect.status).toBe(200);
    expect(enDetect.body.detection.primaryLanguage).toBe('en');
    expect(enDetect.body.detection.direction).toBe('ltr');

    const teDetect = await request(app)
      .post('/api/language/detect')
      .set('Authorization', `Bearer ${analyst.token}`)
      .send({
        text: 'సేవా ఒప్పందం: కొనుగోలుదారు చెల్లింపును 30 రోజుల్లోగా చేయవలెను మరియు లోపభూయిష్ట వస్తువులను మార్చవలెను.',
      });
    expect(teDetect.status).toBe(200);
    expect(teDetect.body.detection.primaryLanguage).toBe('te');

    const arDetect = await request(app)
      .post('/api/language/detect')
      .set('Authorization', `Bearer ${analyst.token}`)
      .send({
        text: 'اتفاقية تقديم الخدمات. يلتزم المورد بتسليم المنتجات خلال سبعة أيام عمل من تاريخ أمر الشراء المعتمد.',
      });
    expect(arDetect.status).toBe(200);
    expect(arDetect.body.detection.primaryLanguage).toBe('ar');
    expect(arDetect.body.detection.direction).toBe('rtl');

    // 3. Save 3 independent user language preferences
    const prefRes = await request(app)
      .put('/api/language/preferences')
      .set('Authorization', `Bearer ${analyst.token}`)
      .send({
        uiLanguage: 'ar',
        contractAnalysisLanguage: 'te',
        assistantResponseLanguage: 'hi',
      });
    expect(prefRes.status).toBe(200);
    expect(prefRes.body.preferences).toEqual({
      uiLanguage: 'ar',
      contractAnalysisLanguage: 'te',
      assistantResponseLanguage: 'hi',
    });

    // 4. Upload document with entities & drafting issues, run NLP, verify entity status persists
    const docRes = await request(app)
      .post('/api/documents/text')
      .set('Authorization', `Bearer ${analyst.token}`)
      .send({
        title: 'Supply Contract 2026',
        text: [
          'OFFICE EQUIPMENT SUPPLY AGREEMENT',
          'Agreement Date: 1 December 2026',
          'Parties: Brightline Technologies Private Limited ("Buyer") and Metro Office Solutions ("Supplier").',
          '1. Contract Value. Total fee is INR 3,50,000 payable within 15 days of invoice.',
          '2. Liability. Provider liability is unlimited while Buyer liability is capped at $1,000.',
          '3. Governing Law. Governed by the laws of Telangana, India. Notice email: legal@brightline.example.',
        ].join('\n'),
      });
    expect(docRes.status).toBe(201);
    const contractId = docRes.body.document.id;

    const nlpRes = await request(app)
      .post('/api/nlp/analyze')
      .set('Authorization', `Bearer ${analyst.token}`)
      .send({ contractId, analysisLanguage: 'en' });
    expect(nlpRes.status).toBe(201);
    const nlp = nlpRes.body.nlpAnalysis;
    expect(nlp.contractId).toBe(contractId);
    expect(nlp.readability).toBeDefined();
    expect(nlp.entities.length).toBeGreaterThan(0);

    const firstEntity = nlp.entities[0];
    const patchRes = await request(app)
      .patch(`/api/nlp/entities/${firstEntity.id}`)
      .set('Authorization', `Bearer ${analyst.token}`)
      .send({
        contractId,
        verificationStatus: 'CORRECTED',
        correctedValue: 'Brightline Technologies Pvt. Ltd.',
      });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.entity.verificationStatus).toBe('CORRECTED');
    expect(patchRes.body.entity.correctedValue).toBe('Brightline Technologies Pvt. Ltd.');

    const persistedRes = await request(app)
      .get(`/api/nlp/entities/${contractId}`)
      .set('Authorization', `Bearer ${analyst.token}`);
    expect(persistedRes.status).toBe(200);
    const savedEntity = persistedRes.body.entities.find((e: any) => e.id === firstEntity.id);
    expect(savedEntity.verificationStatus).toBe('CORRECTED');
    expect(savedEntity.correctedValue).toBe('Brightline Technologies Pvt. Ltd.');
  });

  it('indexes RAG chunks, runs ContractGuard AI Assistant (sync + SSE), saves feedback, exports, and handles sessions/GDPR export', async () => {
    const prevGemini = process.env.GEMINI_API_KEY;
    const prevGroq = process.env.GROQ_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GROQ_API_KEY;

    try {
    const owner = await createSeededUser({
      name: 'Contract Manager',
      email: 'manager@contractguard.test',
      role: 'MANAGER_REVIEWER',
    });

    const loginRes = await request(app).post('/api/auth/login').send({
      email: 'manager@contractguard.test',
      password: 'SecurePass123!',
    });
    expect(loginRes.status).toBe(200);
    const sessionToken = loginRes.body.token;

    // Upload contract
    const docRes = await request(app)
      .post('/api/documents/text')
      .set('Authorization', `Bearer ${sessionToken}`)
      .send({
        title: 'Cloud SaaS MSA',
        text: [
          'CLOUD SAAS MASTER AGREEMENT',
          'Section 1. Fees & Payment. Customer shall pay USD 24,000 annually within 30 days net.',
          'Section 2. Termination. Either party may terminate for convenience upon 60 days prior written notice.',
          'Section 3. Liability Cap. Aggregate liability shall not exceed twelve (12) months of fees paid.',
        ].join('\n'),
      });
    expect(docRes.status).toBe(201);
    const contractId = docRes.body.document.id;

    // Index contract chunks for RAG
    const indexRes = await request(app)
      .post(`/api/assistant/rag/index/${contractId}`)
      .set('Authorization', `Bearer ${sessionToken}`)
      .send({});
    expect(indexRes.status).toBe(200);
    expect(indexRes.body.indexedChunkCount).toBeGreaterThanOrEqual(1);

    // Create conversation
    const convRes = await request(app)
      .post('/api/assistant/conversations')
      .set('Authorization', `Bearer ${sessionToken}`)
      .send({
        contractId,
        title: 'SaaS MSA Review',
        responseLanguage: 'en',
      });
    expect(convRes.status).toBe(201);
    const convId = convRes.body.conversation.id;

    // Sync Q&A
    const msgRes = await request(app)
      .post(`/api/assistant/conversations/${convId}/messages`)
      .set('Authorization', `Bearer ${sessionToken}`)
      .send({
        content: 'What is the termination notice period and liability cap?',
        responseLanguage: 'en',
      });
    expect(msgRes.status).toBe(201);
    expect(msgRes.body.message.role).toBe('assistant');
    expect(msgRes.body.message.content.length).toBeGreaterThan(10);
    expect(msgRes.body.message.citations.length).toBeGreaterThan(0);

    // SSE Streaming Q&A
    const sseRes = await request(app)
      .post(`/api/assistant/conversations/${convId}/stream`)
      .set('Authorization', `Bearer ${sessionToken}`)
      .send({
        content: 'Summarize payment terms.',
        responseLanguage: 'en',
      });
    expect(sseRes.status).toBe(200);
    expect(sseRes.text).toContain('event: completed');

    // Feedback on message
    const fbRes = await request(app)
      .post(`/api/assistant/conversations/${convId}/messages/${msgRes.body.message.id}/feedback`)
      .set('Authorization', `Bearer ${sessionToken}`)
      .send({ feedback: 'HELPFUL' });
    expect(fbRes.status).toBe(200);
    expect(fbRes.body.message.feedback).toBe('HELPFUL');

    // Export Markdown & JSON
    const mdRes = await request(app)
      .get(`/api/assistant/conversations/${convId}/export?format=markdown`)
      .set('Authorization', `Bearer ${sessionToken}`);
    expect(mdRes.status).toBe(200);
    expect(mdRes.text).toContain('ContractGuard AI Assistant');

    const jsonRes = await request(app)
      .get(`/api/assistant/conversations/${convId}/export?format=json`)
      .set('Authorization', `Bearer ${sessionToken}`);
    expect(jsonRes.status).toBe(200);
    const parsedExport = JSON.parse(jsonRes.text);
    expect(parsedExport.conversation.id).toBe(convId);
    expect(parsedExport.messages.length).toBeGreaterThanOrEqual(2);

    // Active sessions, login history & GDPR export
    const sessRes = await request(app)
      .get('/api/auth/sessions')
      .set('Authorization', `Bearer ${sessionToken}`);
    expect(sessRes.status).toBe(200);
    expect(sessRes.body.sessions.length).toBeGreaterThanOrEqual(1);
    expect(sessRes.body.sessions.some((s: any) => s.isCurrent)).toBe(true);

    const histRes = await request(app)
      .get('/api/auth/login-history')
      .set('Authorization', `Bearer ${sessionToken}`);
    expect(histRes.status).toBe(200);
    expect(histRes.body.loginHistory.length).toBeGreaterThanOrEqual(1);

    const gdprRes = await request(app)
      .get('/api/settings/export-data')
      .set('Authorization', `Bearer ${sessionToken}`);
    expect(gdprRes.status).toBe(200);
    const gdprPayload = JSON.parse(gdprRes.text);
    expect(gdprPayload.user.id).toBe(owner.user.id);
    expect(gdprPayload.documentsCount).toBe(1);
    expect(gdprPayload.conversations.length).toBe(1);
    } finally {
      if (prevGemini !== undefined) process.env.GEMINI_API_KEY = prevGemini;
      if (prevGroq !== undefined) process.env.GROQ_API_KEY = prevGroq;
    }
  });
});
