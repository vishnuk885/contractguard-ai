import { Document, Packer, Paragraph } from 'docx';
import PDFDocument from 'pdfkit';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createExpressApp } from '../../backend/src/app.ts';
import { computeDeterministicRiskScore } from '../../backend/src/analysis/RiskScorer.ts';
import { db } from '../../backend/src/db/store.ts';

describe('ContractGuardAI Backend REST API Integration', () => {
  const app = createExpressApp();

  beforeEach(async () => {
    db.resetForTest();
  });

  it('serves health and readiness endpoints honestly and permits AI Studio and same-origin CORS', async () => {
    const health = await request(app)
      .get('/api/health')
      .set('Origin', 'https://ais-dev-test123-667641524372.asia-southeast1.run.app');
    expect(health.status).toBe(200);
    expect(health.body.status).toBe('ok');
    expect(health.body.database).toBeDefined();
    expect(health.headers['access-control-allow-origin']).toBe(
      'https://ais-dev-test123-667641524372.asia-southeast1.run.app'
    );

    const sameOrigin = await request(app)
      .get('/api/health')
      .set('Host', 'custom.contractguard.internal')
      .set('Origin', 'https://custom.contractguard.internal');
    expect(sameOrigin.status).toBe(200);
    expect(sameOrigin.headers['access-control-allow-origin']).toBe(
      'https://custom.contractguard.internal'
    );

    const ready = await request(app).get('/api/ready');
    expect(ready.status).toBe(200);
    expect(ready.body.ready).toBe(true);
  });

  it('allows open registration and sign-in for any user, ignores client role overrides, and fails closed when unauthenticated', async () => {
    const unauth = await request(app).get('/api/auth/me');
    expect(unauth.status).toBe(401);

    const reg = await request(app).post('/api/auth/register').send({
      name: 'Any User',
      email: 'user@contractguard.test',
      password: 'UserPassword123',
      role: 'ADMIN', // Attempted mass-assignment must be ignored
    });
    expect(reg.status).toBe(201);
    expect(reg.body.user.role).toBe('USER');
    expect(reg.body.token).toBeTruthy();

    const loginRes = await request(app).post('/api/auth/login').send({
      email: 'user@contractguard.test',
      password: 'UserPassword123',
    });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.user.email).toBe('user@contractguard.test');
    expect(loginRes.body.token).toBeTruthy();
  });

  it('accepts direct contract text input via /api/documents/text and rejects too-short text', async () => {
    const reg = await request(app).post('/api/auth/register').send({
      name: 'Text Author',
      email: 'textauthor@contractguard.test',
      password: 'AuthorPassword123',
    });
    const token = reg.body.token;

    const tooShort = await request(app)
      .post('/api/documents/text')
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'Short', text: 'Too short' });
    expect(tooShort.status).toBe(400);

    const textRes = await request(app)
      .post('/api/documents/text')
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'Vendor MSA Draft',
        category: 'MSA',
        text: 'MASTER SERVICES AGREEMENT\nSection 1. Confidentiality. Both parties shall maintain strict confidentiality for five (5) years.',
      });
    expect(textRes.status).toBe(201);
    expect(textRes.body.document.originalName).toBe('Vendor MSA Draft.txt');
    expect(textRes.body.document.sha256).toHaveLength(64);
    expect(textRes.body.document.chunks.length).toBeGreaterThanOrEqual(1);
  });

  it('validates TXT upload, computes SHA-256, rejects invalid signature, and enforces deletion confirmation', async () => {
    const reg = await request(app).post('/api/auth/register').send({
      name: 'Contract Owner',
      email: 'owner@contractguard.test',
      password: 'OwnerPassword123',
    });
    const token = reg.body.token;

    // Invalid PDF magic bytes rejected
    const badPdf = await request(app)
      .post('/api/documents/upload')
      .set('Authorization', `Bearer ${token}`)
      .attach('file', Buffer.from('NOT A REAL PDF FILE'), 'fake.pdf');
    expect(badPdf.status).toBe(400);

    // Valid TXT contract upload
    const contractText =
      'MASTER SERVICES AGREEMENT\nSection 1. Confidentiality. Both parties shall keep Confidential Information secret for 5 years.\nSection 2. Liability. Provider liability is capped at $10,000.';
    const uploadRes = await request(app)
      .post('/api/documents/upload')
      .set('Authorization', `Bearer ${token}`)
      .field('category', 'MSA')
      .attach('file', Buffer.from(contractText, 'utf-8'), 'sample_msa.txt');

    expect(uploadRes.status).toBe(201);
    expect(uploadRes.body.document.sha256).toHaveLength(64);
    expect(uploadRes.body.document.chunks.length).toBeGreaterThanOrEqual(1);

    const docId = uploadRes.body.document.id;

    // Deletion without confirmation blocked
    const delUnconfirmed = await request(app)
      .delete(`/api/documents/${docId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmed: false });
    expect(delUnconfirmed.status).toBe(409);

    // Confirmed deletion succeeds
    const delConfirmed = await request(app)
      .delete(`/api/documents/${docId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmed: true });
    expect(delConfirmed.status).toBe(200);

    // Valid real PDF upload using pdf-parse v2 extraction + extended legal category
    const pdfBuf = await new Promise<Buffer>((resolve) => {
      const pdfDoc = new PDFDocument();
      const chunks: Buffer[] = [];
      pdfDoc.on('data', (c: Buffer) => chunks.push(c));
      pdfDoc.on('end', () => resolve(Buffer.concat(chunks)));
      pdfDoc.text('MUTUAL NON-DISCLOSURE AGREEMENT. Section 1. Confidentiality applies for five (5) years.');
      pdfDoc.end();
    });

    const pdfUploadRes = await request(app)
      .post('/api/documents/upload')
      .set('Authorization', `Bearer ${token}`)
      .field('category', 'Mutual_NDA')
      .attach('file', pdfBuf, 'mutual_nda.pdf');

    expect(pdfUploadRes.status).toBe(201);
    expect(pdfUploadRes.body.document.category).toBe('Mutual_NDA');
    expect(pdfUploadRes.body.document.extractedText).toContain('MUTUAL NON-DISCLOSURE AGREEMENT');
    await request(app)
      .delete(`/api/documents/${pdfUploadRes.body.document.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmed: true });

    // Valid real DOCX upload + Power_Of_Attorney category
    const docxDoc = new Document({
      sections: [
        {
          children: [
            new Paragraph(
              'DURABLE POWER OF ATTORNEY. Section 1. Appointment of Attorney-in-Fact for legal and financial affairs.'
            ),
          ],
        },
      ],
    });
    const docxBuf = await Packer.toBuffer(docxDoc);
    const docxUploadRes = await request(app)
      .post('/api/documents/upload')
      .set('Authorization', `Bearer ${token}`)
      .field('category', 'Power_Of_Attorney')
      .attach('file', docxBuf, 'poa.docx');

    expect(docxUploadRes.status).toBe(201);
    expect(docxUploadRes.body.document.category).toBe('Power_Of_Attorney');
    expect(docxUploadRes.body.document.extractedText).toContain('DURABLE POWER OF ATTORNEY');
    await request(app)
      .delete(`/api/documents/${docxUploadRes.body.document.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmed: true });
  });

  it('runs evaluation suite and returns honest status for all 10 scenarios', async () => {
    const reg = await request(app).post('/api/auth/register').send({
      name: 'Eval Runner',
      email: 'eval@contractguard.test',
      password: 'EvalPassword123',
    });
    const token = reg.body.token;

    const evalRes = await request(app)
      .post('/api/evaluation/run')
      .set('Authorization', `Bearer ${token}`)
      .send({});

    expect(evalRes.status).toBe(201);
    expect(evalRes.body.run.scenarios).toHaveLength(10);
    // Deterministic scenarios 3, 4, 8, 9, 10 must pass even without external LLM keys
    const s3 = evalRes.body.run.scenarios.find((s: any) => s.scenarioNumber === 3);
    const s4 = evalRes.body.run.scenarios.find((s: any) => s.scenarioNumber === 4);
    const s8 = evalRes.body.run.scenarios.find((s: any) => s.scenarioNumber === 8);
    const s9 = evalRes.body.run.scenarios.find((s: any) => s.scenarioNumber === 9);
    const s10 = evalRes.body.run.scenarios.find((s: any) => s.scenarioNumber === 10);
    expect(s3.status).toBe('PASS');
    expect(s4.status).toBe('PASS');
    expect(s8.status).toBe('PASS');
    expect(s9.status).toBe('PASS');
    expect(s10.status).toBe('PASS');
  }, 120000);

  it('reports accurate routing availability in /api/models when ollama is unreachable and openrouter is unset', async () => {
    const prevOllama = process.env.OLLAMA_BASE_URL;
    const prevOpenRouter = process.env.OPENROUTER_API_KEY;
    process.env.OLLAMA_BASE_URL = 'http://127.0.0.1:1';
    delete process.env.OPENROUTER_API_KEY;

    try {
      const reg = await request(app).post('/api/auth/register').send({
        name: 'Models Tester',
        email: 'models@contractguard.test',
        password: 'ModelsPassword123',
      });
      const token = reg.body.token;

      const res = await request(app)
        .get('/api/models')
        .set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(200);
      const ollamaModel = res.body.models.find((m: any) => m.provider === 'ollama');
      const openrouterModel = res.body.models.find((m: any) => m.provider === 'openrouter');
      expect(ollamaModel).toBeDefined();
      expect(ollamaModel.availability).toBe('UNREACHABLE');
      expect(openrouterModel).toBeDefined();
      expect(openrouterModel.availability).toBe('NOT_CONFIGURED');
    } finally {
      if (prevOllama === undefined) delete process.env.OLLAMA_BASE_URL;
      else process.env.OLLAMA_BASE_URL = prevOllama;
      if (prevOpenRouter === undefined) delete process.env.OPENROUTER_API_KEY;
      else process.env.OPENROUTER_API_KEY = prevOpenRouter;
    }
  });

  it('serves per-analysis executions in GET /api/verification/:analysisId and supports POST /rerun', async () => {
    const reg = await request(app).post('/api/auth/register').send({
      name: 'Verifier Owner',
      email: 'verifier@contractguard.test',
      password: 'VerifierPassword123',
    });
    const token = reg.body.token;
    const ownerId = reg.body.user.id;

    const contractText =
      'LOAN AGREEMENT\nSection 2.2. Interest will accrue on the Capital Sum at a rate of 8% per annum until final payment.';
    const uploadRes = await request(app)
      .post('/api/documents/upload')
      .set('Authorization', `Bearer ${token}`)
      .field('category', 'Loan_Credit_Agreement')
      .attach('file', Buffer.from(contractText, 'utf-8'), 'loan.txt');
    expect(uploadRes.status).toBe(201);
    const docId = uploadRes.body.document.id;

    const analysis = await db.insert('analyses', {
      documentId: docId,
      ownerId,
      workflowId: db.newId(),
      status: 'COMPLETED',
      routingPolicy: 'balanced',
      selectionMode: 'auto',
      primaryProvider: 'gemini',
      primaryModel: 'gemini-4-hydrogen',
      verifierProvider: null,
      verifierModel: null,
      adjudicatorProvider: null,
      adjudicatorModel: null,
      independentVerificationAvailable: false,
      verificationNotice: 'Prior verifier failed.',
      legalDisclaimer: 'AI agreement does not guarantee legal correctness.',
      extractedMetadata: null,
      clauses: [],
      findings: [
        {
          findingId: 'F-1-LOAN',
          category: 'Financial Risk',
          severity: 'HIGH',
          title: 'Interest Accrual Clause',
          explanation: 'Standard interest rate clause.',
          sourceQuote: 'Interest will accrue on the Capital Sum at a rate of 8% per annum',
          pageNumber: 1,
          clauseReference: 'Section 2.2',
          confidence: 0.92,
          recommendation: 'Confirm amortization schedule.',
          primaryModel: 'gemini-4-hydrogen',
          primaryProvider: 'gemini',
          evidenceVerified: false,
          verificationStatus: 'PRIMARY_ONLY',
          reviewStatus: 'NONE',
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

    await db.insert('executions', {
      analysisId: analysis.id,
      provider: 'gemini',
      model: 'gemini-4-hydrogen',
      operation: 'contract_chunk_1',
      role: 'PRIMARY',
      status: 'SUCCESS',
      latencyMs: 320,
      inputTokens: 120,
      outputTokens: 80,
      totalTokens: 200,
      estimatedCostUsd: 0.0001,
      retryCount: 0,
    });

    const getRes = await request(app)
      .get(`/api/verification/${analysis.id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(getRes.status).toBe(200);
    expect(getRes.body.executions).toHaveLength(1);
    expect(typeof getRes.body.configuredCloudProviders).toBe('number');

    const rerunRes = await request(app)
      .post(`/api/verification/${analysis.id}/rerun`)
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(rerunRes.status).toBe(200);
    expect(rerunRes.body.verification).toBeDefined();
    expect(rerunRes.body.analysis.findings[0].evidenceVerified).toBe(true);
  });
});
