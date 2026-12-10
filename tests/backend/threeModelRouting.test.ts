import { Document, Packer, Paragraph } from 'docx';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createExpressApp } from '../../backend/src/app.ts';
import { aiGateway } from '../../backend/src/ai/gateway/AIGateway.ts';
import {
  AI_ANALYSIS_UNAVAILABLE_MESSAGE,
  FIXED_ROUTING_MODELS,
  INDEPENDENT_VERIFICATION_MODEL,
  ModelRouter,
} from '../../backend/src/ai/routing/ModelRouter.ts';
import { PreRoutingEngine } from '../../backend/src/ai/routing/PreRoutingEngine.ts';
import { OrchestrationEngine } from '../../backend/src/ai/orchestration/OrchestrationEngine.ts';
import { WorkflowManager } from '../../backend/src/ai/orchestration/WorkflowManager.ts';
import { ConditionalExecutor } from '../../backend/src/ai/orchestration/ConditionalExecutor.ts';
import { AIProviderError } from '../../backend/src/ai/providers/ProviderAdapter.ts';
import { ModelRegistry } from '../../backend/src/ai/registry/ModelRegistry.ts';
import {
  SINGLE_MODEL_NOTICE,
  runWithSchemaRepair,
} from '../../backend/src/ai/verification/VerificationEngine.ts';
import { db } from '../../backend/src/db/store.ts';
import {
  buildClauseAwareChunks,
  computeSha256,
  paginateTextByLength,
} from '../../backend/src/analysis/DocumentProcessor.ts';
import { ChunkAnalysisOutputSchema } from '../../shared/schemas.ts';
import { ContractCategory, DocumentRecord, ProviderId, UserDTO } from '../../shared/types.ts';

async function createTestDocument(params: {
  user: UserDTO;
  title: string;
  category: ContractCategory;
  text: string;
  inputType?: 'upload' | 'text';
}): Promise<DocumentRecord> {
  const buf = Buffer.from(params.text, 'utf-8');
  const pages = paginateTextByLength(params.text, 2800);
  const chunks = buildClauseAwareChunks(params.text, pages);
  return db.insert('documents', {
    ownerId: params.user.id,
    ownerName: params.user.name,
    originalName: `${params.title}.txt`,
    storedName: `${params.title}.txt`,
    mimeType: 'text/plain',
    extension: 'txt',
    inputType: params.inputType ?? 'text',
    sizeBytes: buf.length,
    sha256: computeSha256(buf),
    category: params.category,
    pageCount: pages.length,
    wordCount: params.text.trim().split(/\s+/).filter(Boolean).length,
    extractedText: params.text,
    pages,
    chunks,
    status: 'UPLOADED',
  });
}

function buildFullContractText(sectionHeader: string, bodySentence: string, targetWords = 320): string {
  const wordsPerRep = bodySentence.trim().split(/\s+/).length;
  const reps = Math.max(1, Math.ceil(targetWords / wordsPerRep));
  const lines = [sectionHeader];
  for (let i = 0; i < reps; i++) {
    lines.push(`Paragraph ${i + 1}. ${bodySentence}`);
  }
  return lines.join('\n');
}

function mockAdapterExecute(
  provider: ProviderId,
  fn: (args: {
    model: string;
    systemInstruction: string;
    userContent: string;
    jsonMode?: boolean;
  }) => Promise<string>
) {
  const adapter = aiGateway.getAdapter(provider) as any;
  const impl = async (params: any) => {
    const text = await fn(params);
    return {
      provider,
      model: params.model,
      text,
      inputTokens: 420,
      outputTokens: 210,
      totalTokens: 630,
      latencyMs: 25,
    };
  };
  const spy = vi.spyOn(adapter, 'generate').mockImplementation(impl);
  if (typeof adapter.generateStream === 'function') {
    vi.spyOn(adapter, 'generateStream').mockImplementation(impl);
  }
  return spy;
}

function mockAdapterError(provider: ProviderId, err: Error) {
  const adapter = aiGateway.getAdapter(provider) as any;
  vi.spyOn(adapter, 'generate').mockRejectedValue(err);
  if (typeof adapter.generateStream === 'function') {
    vi.spyOn(adapter, 'generateStream').mockRejectedValue(err);
  }
}

function buildValidStageJson(
  operationHint: string,
  exactQuote: string,
  withFinding = true
): string {
  if (operationHint.includes('agreesWithFinding') || operationHint.includes('assessedSeverity')) {
    return JSON.stringify({
      assessments: withFinding
        ? [
            {
              findingId: 'F-1',
              agreesWithFinding: true,
              assessedSeverity: 'HIGH',
              assessedCategory: 'Financial Risk',
              evidenceQuoteValid: true,
              rationale: 'Confirmed verbatim risk clause in contract text.',
              assessedRecommendation: 'Add balanced liability cap and written cure period.',
              missingInformation: null,
              severityDeltaReason: null,
            },
          ]
        : [],
      additionalFindings: [],
    });
  }

  if (operationHint.includes('adjustedSeverities')) {
    return JSON.stringify({
      notes: ['Cross-clause review completed.'],
      adjustedSeverities: [],
    });
  }

  if (operationHint.includes('documentCompleteness') || operationHint.includes('missingEssentialTerms')) {
    return JSON.stringify({
      metadata: {
        contractTitle: 'Test Legal Agreement',
        contractType: 'Commercial Agreement',
        parties: ['Acme Corp', 'Beta LLC'],
        effectiveDate: '2026-01-01',
        expirationDate: '2027-01-01',
        contractDuration: '12 Months',
        financialTerms: ['$10,000 fixed fee'],
      },
      documentCompleteness: 'COMPLETE',
      missingEssentialTerms: [],
    });
  }

  if (operationHint.includes('Return JSON: { "obligations":')) {
    return JSON.stringify({
      obligations: [
        {
          obligationId: 'OBL-1',
          party: 'Beta LLC',
          description: 'Deliver agreed services on schedule.',
          dueDateOrCadence: 'Net 30 days',
          clauseReference: 'Section 1',
          sourceQuote: exactQuote,
          priority: 'MEDIUM',
        },
      ],
    });
  }

  if (operationHint.includes('Return JSON: { "missingClauses":')) {
    return JSON.stringify({
      missingClauses: [],
    });
  }

  return JSON.stringify({
    overviewSummary: 'Contract chunk analyzed cleanly.',
    metadata: {
      contractTitle: 'Test Legal Agreement',
      contractType: 'Commercial Agreement',
      parties: ['Acme Corp', 'Beta LLC'],
      effectiveDate: '2026-01-01',
      expirationDate: '2027-01-01',
      contractDuration: '12 Months',
      financialTerms: ['$10,000 fixed fee'],
    },
    clauses: [
      {
        clauseId: 'C-1',
        title: 'Core Commercial Provision',
        clauseType: 'Payment Terms',
        sectionRef: 'Section 1',
        summary: 'Defines primary service fee and delivery obligations.',
        sourceQuote: exactQuote,
      },
    ],
    findings: withFinding
      ? [
          {
            findingId: 'F-1',
            category: 'Financial Risk',
            severity: 'HIGH',
            title: 'Payment & Liability Exposure',
            explanation: 'Provision shifts material financial exposure onto Customer.',
            sourceQuote: exactQuote,
            clauseReference: 'Section 1',
            recommendation: 'Add balanced liability cap and written cure period.',
            confidence: 0.91,
          },
        ]
      : [],
    obligations: [
      {
        obligationId: 'O-1',
        party: 'Customer',
        description: 'Pay invoice on Net 30 terms.',
        dueDateOrCadence: 'Net 30 days',
        clauseReference: 'Section 1',
        sourceQuote: exactQuote,
        priority: 'MEDIUM',
      },
    ],
    missingClauses: [],
  });
}

describe('Two-Model Complexity Routing, Manual Selection, Mutual Failover & Independent OpenRouter Verification', () => {
  const app = createExpressApp();
  const prevEnv = {
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    GROQ_API_KEY: process.env.GROQ_API_KEY,
    OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
    OLLAMA_BASE_URL: process.env.OLLAMA_BASE_URL,
    AI_FALLBACK_ENABLED: process.env.AI_FALLBACK_ENABLED,
  };

  beforeEach(() => {
    db.resetForTest();
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    process.env.GROQ_API_KEY = 'test-groq-key';
    process.env.OPENROUTER_API_KEY = 'test-openrouter-key';
    delete process.env.OLLAMA_BASE_URL;
    process.env.AI_FALLBACK_ENABLED = 'false';
    db.updateSystemConfig({ fallbackEnabled: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (prevEnv.GEMINI_API_KEY === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevEnv.GEMINI_API_KEY;
    if (prevEnv.GROQ_API_KEY === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = prevEnv.GROQ_API_KEY;
    if (prevEnv.OPENROUTER_API_KEY === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = prevEnv.OPENROUTER_API_KEY;
    if (prevEnv.OLLAMA_BASE_URL === undefined) delete process.env.OLLAMA_BASE_URL;
    else process.env.OLLAMA_BASE_URL = prevEnv.OLLAMA_BASE_URL;
    if (prevEnv.AI_FALLBACK_ENABLED === undefined) delete process.env.AI_FALLBACK_ENABLED;
    else process.env.AI_FALLBACK_ENABLED = prevEnv.AI_FALLBACK_ENABLED;
  });

  it('enforces exact 0-35 LOW (Groq) vs 36-100 HIGH (Gemini) thresholds and OpenRouter verification-only role', async () => {
    const models = await ModelRegistry.listModels(
      { gemini: true, groq: true, openrouter: true, ollama: false },
      {},
      {}
    );

    const lowBoundary = ModelRouter.selectModelsForLevel({
      models,
      routingLevel: 'LOW',
      complexityScore: 35,
      selectionExplanation: 'Boundary 35',
      estimatedInputTokens: 500,
      mode: 'auto',
      fallbackEnabled: true,
    });
    expect(lowBoundary.complexityLevel).toBe('LOW');
    expect(lowBoundary.recommendedProvider).toBe('groq');
    expect(lowBoundary.recommendedModel).toBe('openai/gpt-oss-120b');
    expect(lowBoundary.primary?.provider).toBe('groq');
    expect(lowBoundary.fallbackProvider).toBe('gemini');
    expect(lowBoundary.fallbackModel).toBe('gemini-2.5-flash');
    expect(lowBoundary.verifier?.provider).toBe('openrouter');

    const highBoundary = ModelRouter.selectModelsForLevel({
      models,
      routingLevel: 'HIGH',
      complexityScore: 36,
      selectionExplanation: 'Boundary 36',
      estimatedInputTokens: 500,
      mode: 'auto',
      fallbackEnabled: true,
    });
    expect(highBoundary.complexityLevel).toBe('HIGH');
    expect(highBoundary.recommendedProvider).toBe('gemini');
    expect(highBoundary.recommendedModel).toBe('gemini-2.5-flash');
    expect(highBoundary.primary?.provider).toBe('gemini');
    expect(highBoundary.fallbackProvider).toBe('groq');
    expect(highBoundary.fallbackModel).toBe('openai/gpt-oss-120b');
    expect(highBoundary.verifier?.provider).toBe('openrouter');
  });

  it('routes LOW complexity contract in AUTO mode strictly to groq/openai/gpt-oss-120b', async () => {
    const simpleFreelance =
      'FREELANCE SERVICES AGREEMENT\n' +
      'Section 1. Services. Freelancer agrees to design two logo concepts for Client for a flat fee of $1,200.\n' +
      'Section 2. Payment Terms. Client shall pay Freelancer within 15 days of invoice delivery.\n' +
      'Section 3. Confidentiality. Both parties agree to keep project files confidential for 1 year.';

    const pre = await PreRoutingEngine.analyzeContract(simpleFreelance, 'Consulting_Agreement');
    expect(pre.routingLevel).toBe('LOW');
    expect(pre.selectedProvider).toBe('groq');
    expect(pre.selectedModel).toBe('openai/gpt-oss-120b');
    expect(pre.complexityBreakdown.complexityScore).toBeLessThanOrEqual(35);

    const exactQuote = 'Freelancer agrees to design two logo concepts for Client for a flat fee of $1,200.';
    const groqSpy = mockAdapterExecute('groq', async (p) => buildValidStageJson(p.systemInstruction + p.userContent, exactQuote, false));
    const geminiSpy = mockAdapterExecute('gemini', async (p) => buildValidStageJson(p.systemInstruction + p.userContent, exactQuote, false));
    const openrouterSpy = mockAdapterExecute('openrouter', async (p) => buildValidStageJson(p.systemInstruction + p.userContent, exactQuote, false));

    const reg = await request(app).post('/api/auth/register').send({
      name: 'Low Tier User',
      email: 'low@contractguard.test',
      password: 'Password123',
    });
    const token = reg.body.token;

    const runRes = await request(app)
      .post('/api/analysis')
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'Freelance Logo Agreement',
        category: 'Consulting_Agreement',
        text: simpleFreelance,
        skipClarification: true,
        executionPattern: 'combined',
      });

    expect(runRes.status).toBe(201);
    expect(runRes.body.analysis.status).toBe('COMPLETED');
    expect(runRes.body.analysis.routingMode).toBe('AUTO');
    expect(runRes.body.analysis.routingLevel).toBe('LOW');
    expect(runRes.body.analysis.primaryProvider).toBe('groq');
    expect(runRes.body.analysis.primaryModel).toBe('openai/gpt-oss-120b');
    expect(runRes.body.analysis.actualAnalysisProvider).toBe('groq');
    expect(runRes.body.analysis.actualAnalysisModel).toBe('openai/gpt-oss-120b');
    expect(groqSpy).toHaveBeenCalled();
    expect(geminiSpy).not.toHaveBeenCalled();
    expect(openrouterSpy).not.toHaveBeenCalled();

    const execs = await db.findAll('executions', (e) => e.analysisId === runRes.body.analysis.id && e.role === 'PRIMARY');
    expect(execs.length).toBeGreaterThanOrEqual(1);
    expect(new Set(execs.map((e) => `${e.provider}:${e.model}`))).toEqual(
      new Set(['groq:openai/gpt-oss-120b'])
    );
  });

  it('routes HIGH complexity contracts (>35) to gemini/gemini-2.5-flash primary and uses openrouter strictly for verification', async () => {
    const criticalQuote =
      'Vendor accepts unlimited liability and uncapped indemnification obligations arising from intellectual property infringement or data breach.';
    const enterpriseText = [
      'ENTERPRISE MASTER OUTSOURCING AGREEMENT',
      `Section 1. Liability & Indemnity. ${criticalQuote} Indemnification claims are excluded from any aggregate liability cap.`,
      'Section 2. Pricing & Renewal. Vendor may unilaterally increase fees upon renewal unless terminated 90 days prior, whereas general termination requires 30 days prior written notice.',
      'Section 3. SLA & Exclusive Remedy. Service credits apply to SLA downtime and Vendor waives all caps on liquidated damages.',
      'Section 4. IP & Background IP. Vendor assigns all background intellectual property created in deliverables.',
      'Section 5. GDPR & Confidentiality. Subprocessors must comply with GDPR and unrestricted data transfer is permitted.',
      'Section 6. Dispute Resolution. Courts of New York have jurisdiction alongside mandatory binding arbitration.',
    ].join('\n');

    const pre = await PreRoutingEngine.analyzeContract(enterpriseText, 'MSA');
    expect(pre.routingLevel).toBe('HIGH');
    expect(pre.complexityBreakdown.complexityScore).toBeGreaterThan(35);
    expect(pre.selectedProvider).toBe('gemini');
    expect(pre.selectedModel).toBe('gemini-2.5-flash');
    expect(pre.complexityBreakdown.escalationTriggered).toBe(true);

    const groqSpy = mockAdapterExecute('groq', async (p) => buildValidStageJson(p.systemInstruction + p.userContent, criticalQuote, true));
    const geminiSpy = mockAdapterExecute('gemini', async (p) => buildValidStageJson(p.systemInstruction + p.userContent, criticalQuote, true));
    const openrouterSpy = mockAdapterExecute('openrouter', async (p) => buildValidStageJson(p.systemInstruction + p.userContent, criticalQuote, true));

    const user = (
      await request(app).post('/api/auth/register').send({
        name: 'High Tier User',
        email: 'high@contractguard.test',
        password: 'Password123',
      })
    ).body;

    const doc = await createTestDocument({
      user: user.user,
      title: 'Enterprise Outsourcing MSA',
      category: 'MSA',
      text: enterpriseText,
    });

    const result = await OrchestrationEngine.startAnalysis({
      user: user.user,
      document: doc,
      routingPolicy: 'balanced',
      selectionMode: 'auto',
      skipClarification: true,
    });

    expect(result.analysis.status).toBe('COMPLETED');
    expect(result.analysis.routingMode).toBe('AUTO');
    expect(result.analysis.routingLevel).toBe('HIGH');
    expect(result.analysis.primaryProvider).toBe('gemini');
    expect(result.analysis.primaryModel).toBe('gemini-2.5-flash');
    expect(result.analysis.actualAnalysisProvider).toBe('gemini');
    expect(geminiSpy).toHaveBeenCalled();
    // Groq must NOT run for HIGH primary when Gemini succeeds
    expect(groqSpy).not.toHaveBeenCalled();
    // OpenRouter must ONLY run verification (never primary)
    expect(openrouterSpy).toHaveBeenCalled();
    expect(result.analysis.verifierProvider).toBe('openrouter');
    expect(result.analysis.verifierModel).toBe(INDEPENDENT_VERIFICATION_MODEL.model);

    const primaryExecs = await db.findAll('executions', (e) => e.analysisId === result.analysis.id && e.role === 'PRIMARY');
    expect(primaryExecs.length).toBeGreaterThanOrEqual(1);
    expect(primaryExecs.every((e) => e.provider === 'gemini' && e.model === 'gemini-2.5-flash')).toBe(true);
    const verifierExecs = await db.findAll('executions', (e) => e.analysisId === result.analysis.id && e.role === 'VERIFIER');
    expect(verifierExecs.every((e) => e.provider === 'openrouter' && e.model === 'openai/gpt-4o-mini')).toBe(true);
  });

  it('supports MANUAL mode override warnings, blocks OpenRouter as manual primary, and supports manual mutual failover', async () => {
    const quote =
      'Vendor accepts unlimited liability and uncapped indemnification obligations for data breaches.';
    const highRiskText = [
      'ENTERPRISE DATA SERVICES AGREEMENT',
      `Section 1. Liability. ${quote}`,
      'Section 2. Auto-Renewal. Renews automatically unless cancelled 90 days before term expiration.',
    ].join('\n');

    const reg = await request(app).post('/api/auth/register').send({
      name: 'Manual Tester',
      email: 'manual@contractguard.test',
      password: 'Password123',
    });
    const token = reg.body.token;

    // 1. Reject OpenRouter as manual primary
    const badManual = await request(app)
      .post('/api/analysis')
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'Blocked OpenRouter Primary',
        category: 'MSA',
        text: highRiskText,
        routingMode: 'MANUAL',
        manualPrimary: { provider: 'openrouter', model: 'openai/gpt-4o-mini' },
        skipClarification: true,
      });
    expect(badManual.status).toBe(400);
    expect(badManual.body.errorCode).toBe('INVALID_PRIMARY_MODEL');

    // 2. Preview shows override warning when Groq is manually chosen for HIGH contract
    const previewRes = await request(app)
      .post('/api/analysis/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({
        text: highRiskText,
        category: 'MSA',
        routingMode: 'MANUAL',
        manualPrimary: { provider: 'groq' },
      });
    expect(previewRes.status).toBe(200);
    expect(previewRes.body.routing.routingMode).toBe('MANUAL');
    expect(previewRes.body.routing.recommendedProvider).toBe('gemini');
    expect(previewRes.body.routing.selectedPrimaryProvider).toBe('groq');
    expect(previewRes.body.routing.fallbackProvider).toBe('gemini');
    expect(previewRes.body.routing.manualOverrideWarning).toContain('classified as HIGH complexity');

    // 3. Manual Groq on HIGH contract succeeds with Groq and records override telemetry
    const groqSpy = mockAdapterExecute('groq', async (p) => buildValidStageJson(p.systemInstruction + p.userContent, quote, false));
    const geminiSpy = mockAdapterExecute('gemini', async (p) => buildValidStageJson(p.systemInstruction + p.userContent, quote, false));

    const manualRes = await request(app)
      .post('/api/analysis')
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'Manual Groq on High Contract',
        category: 'MSA',
        text: highRiskText,
        routingMode: 'MANUAL',
        manualPrimary: { provider: 'groq', model: 'openai/gpt-oss-120b' },
        manualOverrideConfirmed: true,
        skipClarification: true,
      });
    expect(manualRes.status).toBe(201);
    expect(manualRes.body.analysis.routingMode).toBe('MANUAL');
    expect(manualRes.body.analysis.recommendedProvider).toBe('gemini');
    expect(manualRes.body.analysis.userSelectedProvider).toBe('groq');
    expect(manualRes.body.analysis.actualAnalysisProvider).toBe('groq');
    expect(manualRes.body.analysis.manualOverrideWarning).toBeTruthy();
    expect(groqSpy).toHaveBeenCalled();
    expect(geminiSpy).not.toHaveBeenCalled();

    // 4. Manual Gemini fails when fallbackEnabled=true -> automatically fails over to Groq
    vi.restoreAllMocks();
    db.updateSystemConfig({ fallbackEnabled: true });
    process.env.AI_FALLBACK_ENABLED = 'true';

    const lowText = 'SHORT SERVICES BRIEF\nSection 1. Contractor delivers two graphics for $600 Net 15 days.';
    const lowQuote = 'Contractor delivers two graphics for $600 Net 15 days.';
    mockAdapterError(
      'gemini',
      new AIProviderError({
        provider: 'gemini',
        message: 'Gemini temporarily unavailable (503)',
        statusCode: 503,
        errorType: 'TRANSIENT_SERVER_ERROR',
        retryable: false,
      })
    );
    mockAdapterExecute('groq', async (p) => buildValidStageJson(p.systemInstruction + p.userContent, lowQuote, false));

    const manualFailoverRes = await request(app)
      .post('/api/analysis')
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'Manual Gemini Failover to Groq',
        category: 'Consulting_Agreement',
        text: lowText,
        routingMode: 'MANUAL',
        manualPrimary: { provider: 'gemini', model: 'gemini-2.5-flash' },
        manualOverrideConfirmed: true,
        skipClarification: true,
      });

    expect(manualFailoverRes.status).toBe(201);
    expect(manualFailoverRes.body.analysis.status).toBe('COMPLETED');
    expect(manualFailoverRes.body.analysis.routingMode).toBe('MANUAL');
    expect(manualFailoverRes.body.analysis.userSelectedProvider).toBe('gemini');
    expect(manualFailoverRes.body.analysis.fallbackAttempted).toBe(true);
    expect(manualFailoverRes.body.analysis.fallbackUsed).toBe(true);
    expect(manualFailoverRes.body.analysis.primaryExecutionStatus).toBe('FAILED');
    expect(manualFailoverRes.body.analysis.fallbackExecutionStatus).toBe('SUCCESS');
    expect(manualFailoverRes.body.analysis.actualAnalysisProvider).toBe('groq');
  });

  it('handles mutual Groq <-> Gemini failover and returns AI_ANALYSIS_UNAVAILABLE (503) preserving document when both fail', async () => {
    db.updateSystemConfig({ fallbackEnabled: true });
    process.env.AI_FALLBACK_ENABLED = 'true';

    const lowQuote = 'Contractor shall complete two design iterations for $900 fixed fee.';
    const lowText = `FREELANCE DESIGN BRIEF\nSection 1. Scope. ${lowQuote}`;

    // 1. Groq fails -> Gemini mutual failover succeeds (never hits OpenRouter for primary)
    mockAdapterError(
      'groq',
      new AIProviderError({
        provider: 'groq',
        message: 'Simulated Groq 404 model missing',
        statusCode: 404,
        errorType: 'INVALID_REQUEST',
        retryable: false,
      })
    );
    const geminiSpy = mockAdapterExecute('gemini', async (p) =>
      buildValidStageJson(p.systemInstruction + p.userContent, lowQuote, false)
    );
    const openrouterSpy = mockAdapterExecute('openrouter', async (p) =>
      buildValidStageJson(p.systemInstruction + p.userContent, lowQuote, false)
    );

    const reg = await request(app).post('/api/auth/register').send({
      name: 'Mutual Failover Tester',
      email: 'mutual-fallback@contractguard.test',
      password: 'Password123',
    });

    const doc = await createTestDocument({
      user: reg.body.user,
      title: 'Mutual Failover Contract',
      category: 'Consulting_Agreement',
      text: lowText,
    });

    const res = await OrchestrationEngine.startAnalysis({
      user: reg.body.user,
      document: doc,
      routingPolicy: 'balanced',
      selectionMode: 'auto',
      skipClarification: true,
    });

    expect(res.analysis.status).toBe('COMPLETED');
    expect(res.analysis.fallbackUsed).toBe(true);
    expect(res.analysis.fallbackAttempted).toBe(true);
    expect(res.analysis.fallbackDetails?.fallbackFromProvider).toBe('groq');
    expect(res.analysis.fallbackDetails?.fallbackToProvider).toBe('gemini');
    expect(res.analysis.actualAnalysisProvider).toBe('gemini');
    expect(res.analysis.riskScoring.verifiedRiskScore).toBe(0);
    expect(res.analysis.riskScoring.riskBand).toBe('LOW');
    expect(geminiSpy).toHaveBeenCalled();
    expect(openrouterSpy).not.toHaveBeenCalled();

    // 2. BOTH Groq and Gemini fail -> 503 AI_ANALYSIS_UNAVAILABLE + document preserved + score UNAVAILABLE
    vi.restoreAllMocks();
    mockAdapterError(
      'groq',
      new AIProviderError({
        provider: 'groq',
        message: 'Groq quota exhausted (429)',
        statusCode: 429,
        errorType: 'RATE_LIMIT',
        retryable: false,
      })
    );
    mockAdapterError(
      'gemini',
      new AIProviderError({
        provider: 'gemini',
        message: 'Gemini quota exhausted (429)',
        statusCode: 429,
        errorType: 'RATE_LIMIT',
        retryable: false,
      })
    );

    const bothFailRes = await request(app)
      .post('/api/analysis')
      .set('Authorization', `Bearer ${reg.body.token}`)
      .send({
        documentId: doc.id,
        skipClarification: true,
      });

    expect(bothFailRes.status).toBe(503);
    expect(bothFailRes.body.errorCode).toBe('AI_ANALYSIS_UNAVAILABLE');
    expect(bothFailRes.body.error).toBe(AI_ANALYSIS_UNAVAILABLE_MESSAGE);
    expect(bothFailRes.body.analysis.status).toBe('FAILED');
    expect(bothFailRes.body.analysis.errorCode).toBe('AI_ANALYSIS_UNAVAILABLE');
    expect(bothFailRes.body.analysis.riskScoring.verifiedRiskScore).toBeNull();
    expect(bothFailRes.body.analysis.riskScoring.riskBand).toBe('NOT_EVALUATED');

    // Document must still be preserved intact in DB
    const preservedDoc = await db.findById('documents', doc.id);
    expect(preservedDoc).toBeTruthy();
    expect(preservedDoc?.extractedText).toContain(lowQuote);
  });

  it('preserves primary analysis cleanly when OpenRouter verification fails or is unconfigured (never falls back to Groq/Gemini for verification)', async () => {
    db.updateSystemConfig({ fallbackEnabled: true });
    process.env.AI_FALLBACK_ENABLED = 'true';

    const criticalQuote =
      'Vendor accepts unlimited liability and uncapped indemnification obligations arising from IP infringement.';
    const highText = [
      'ENTERPRISE SERVICE AGREEMENT',
      `Section 1. Liability. ${criticalQuote}`,
      'Section 2. Auto-Renewal. Automatically renews unless terminated 90 days prior.',
    ].join('\n');

    const geminiSpy = mockAdapterExecute('gemini', async (p) =>
      buildValidStageJson(p.systemInstruction + p.userContent, criticalQuote, true)
    );
    const groqSpy = mockAdapterExecute('groq', async (p) =>
      buildValidStageJson(p.systemInstruction + p.userContent, criticalQuote, true)
    );
    mockAdapterError(
      'openrouter',
      new AIProviderError({
        provider: 'openrouter',
        message: 'OpenRouter temporary 503 failure',
        statusCode: 503,
        errorType: 'TRANSIENT_SERVER_ERROR',
        retryable: false,
      })
    );

    const reg = await request(app).post('/api/auth/register').send({
      name: 'OpenRouter Failure Isolation',
      email: 'openrouter-isolation@contractguard.test',
      password: 'Password123',
    });

    const doc = await createTestDocument({
      user: reg.body.user,
      title: 'High Risk With OpenRouter Down',
      category: 'MSA',
      text: highText,
    });

    const res = await OrchestrationEngine.startAnalysis({
      user: reg.body.user,
      document: doc,
      routingPolicy: 'balanced',
      selectionMode: 'auto',
      skipClarification: true,
    });

    expect(res.analysis.status).toBe('COMPLETED');
    expect(res.analysis.primaryProvider).toBe('gemini');
    expect(res.analysis.findings.length).toBeGreaterThanOrEqual(1);
    expect(res.analysis.independentVerificationAvailable).toBe(false);
    expect(res.analysis.verificationNotice).toContain('UNAVAILABLE');
    // Must NOT fall back to Groq to substitute for OpenRouter verification
    expect(groqSpy).not.toHaveBeenCalled();
    expect(geminiSpy).toHaveBeenCalled();
  });

  it('handles raw text (~300 tokens), DOCX upload, and large multi-chunk documents without silent truncation', async () => {
    const reg = await request(app).post('/api/auth/register').send({
      name: 'Input Modes Tester',
      email: 'inputs@contractguard.test',
      password: 'Password123',
    });
    const token = reg.body.token;

    // 1. Pasted ~300-token text
    const pastedText = buildFullContractText(
      'SHORT CONSULTING AGREEMENT',
      'Consultant agrees to provide advisory deliverables each Friday and Client pays fixed monthly fees Net 30 days.',
      230
    );
    const textDocRes = await request(app)
      .post('/api/documents/text')
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'Pasted Advisory Contract', category: 'Consulting_Agreement', text: pastedText });
    expect(textDocRes.status).toBe(201);
    expect(textDocRes.body.document.inputType).toBe('text');
    expect(textDocRes.body.document.wordCount).toBeGreaterThanOrEqual(200);

    // 2. DOCX upload with inputType === 'upload'
    const docxDoc = new Document({
      sections: [
        {
          children: [
            new Paragraph('SERVICES AGREEMENT. Section 1. Fees are payable within 30 days. Section 2. Confidentiality applies for two years.'),
          ],
        },
      ],
    });
    const docxBuf = await Packer.toBuffer(docxDoc);
    const docxRes = await request(app)
      .post('/api/documents/upload')
      .set('Authorization', `Bearer ${token}`)
      .field('category', 'MSA')
      .attach('file', docxBuf, 'services.docx');
    expect(docxRes.status).toBe(201);
    expect(docxRes.body.document.inputType).toBe('upload');

    // 3. Long multi-clause text produces multi-chunk coverage without truncating end clauses
    const longSections: string[] = [];
    for (let i = 1; i <= 25; i++) {
      longSections.push(
        `Section ${i}. Provision Title ${i}. Customer shall comply with audit rules and Vendor shall maintain uptime and confidentiality obligations across schedule ${i}. ` +
          'Each party covenants to notify the other within fifteen business days of any operational disruption or invoicing discrepancy. '.repeat(8)
      );
    }
    longSections.push('FINAL CLAUSE TAIL MARKER: Exclusive jurisdiction applies to closing disputes.');
    const longText = longSections.join('\n');
    const longDoc = await createTestDocument({
      user: reg.body.user,
      title: 'Long Multi-Chunk MSA',
      category: 'MSA',
      text: longText,
    });
    expect(longDoc.chunks.length).toBeGreaterThan(1);
    const joinedChunks = longDoc.chunks.map((c) => c.text).join('\n');
    expect(joinedChunks).toContain('FINAL CLAUSE TAIL MARKER');
  });

  it('detects boilerplate dampening, critical escalation on short contracts, and all 8 cross-clause rules', async () => {
    const shortCritical =
      'SHORT AGREEMENT. Vendor imposes unlimited liability and waives all caps on damages for Client.';
    const shortPre = await PreRoutingEngine.analyzeContract(shortCritical, 'Consulting_Agreement');
    expect(shortPre.criticalRiskCount).toBeGreaterThanOrEqual(1);
    expect(shortPre.complexityBreakdown.escalationTriggered).toBe(true);
    expect(shortPre.routingLevel).toBe('HIGH');
    expect(shortPre.selectedProvider).toBe('gemini');

    const boilerplateLine =
      'Customer agrees to follow general administrative formatting guidelines in Exhibit A.';
    const boilerplateText = Array.from({ length: 240 }, (_, i) => `Item ${i + 1}: ${boilerplateLine}`).join('\n');
    const boilerPre = await PreRoutingEngine.analyzeContract(boilerplateText, 'Consulting_Agreement');
    expect(boilerPre.complexityBreakdown.repetitiveDampeningApplied).toBe(true);
    expect(boilerPre.routingLevel).toBe('LOW');

    const allConflictsContract = [
      'MASTER CONTRACT',
      'Section 1. Limitation of Liability & Indemnification. Aggregate liability shall not exceed $50,000, notwithstanding indemnification obligations excluded from cap.',
      'Section 2. Termination & Survival. Either party may terminate upon 15 days prior written notice; upon termination, confidentiality and payment obligations survive.',
      'Section 3. Auto-Renewal Notice. This agreement shall automatically renew unless cancelled 60 days prior to expiration, with annual pricing uplift.',
      'Section 4. Confidentiality & Data Protection. Parties must protect Confidential Information and report personal data breaches under GDPR.',
      'Section 5. Service Level Agreement. Provider guarantees 99.9% SLA uptime with exclusive remedy service credits.',
      'Section 6. Intellectual Property & Background IP. Customer owns deliverables while Provider retains pre-existing background IP and grants a license-back.',
      'Section 7. Governing Law & Arbitration. Courts of Delaware have exclusive venue, yet all disputes are subject to mandatory binding arbitration.',
    ].join('\n');

    const conflictPre = await PreRoutingEngine.analyzeContract(allConflictsContract, 'MSA');
    const conflictIds = new Set(conflictPre.crossClauseConflicts.map((c) => c.conflictId));
    expect(conflictIds).toEqual(
      new Set([
        'CONF-INDEM-LIAB',
        'CONF-TERM-SURV',
        'CONF-CONF-GDPR',
        'CONF-PAY-RENEW',
        'CONF-SLA-LIAB',
        'CONF-IP-BACK',
        'CONF-GOV-ARB',
        'CONF-AUTOREN-TERM',
      ])
    );
  });

  it('enforces zero silent fallback across 404, 429, 401, unconfigured tier, and timeout when fallbackEnabled=false', async () => {
    const lowText =
      'SHORT FREELANCE AGREEMENT\nSection 1. Contractor will edit two marketing images for $500 payable within 10 days.';
    const reg = await request(app).post('/api/auth/register').send({
      name: 'Failure Tester',
      email: 'failures@contractguard.test',
      password: 'Password123',
    });

    const failureModes: Array<{ label: string; setup: () => void }> = [
      {
        label: '404 model_not_found',
        setup: () => {
          mockAdapterError(
            'groq',
            new AIProviderError({
              provider: 'groq',
              message: 'Model not found (404)',
              statusCode: 404,
              errorType: 'INVALID_REQUEST',
              retryable: false,
            })
          );
        },
      },
      {
        label: '429 rate limit',
        setup: () => {
          mockAdapterError(
            'groq',
            new AIProviderError({
              provider: 'groq',
              message: 'Rate limit exceeded (429)',
              statusCode: 429,
              errorType: 'RATE_LIMIT',
              retryable: false,
            })
          );
        },
      },
      {
        label: '401 auth error',
        setup: () => {
          mockAdapterError(
            'groq',
            new AIProviderError({
              provider: 'groq',
              message: 'Invalid API key (401)',
              statusCode: 401,
              errorType: 'AUTH_ERROR',
              retryable: false,
            })
          );
        },
      },
      {
        label: 'provider timeout',
        setup: () => {
          mockAdapterError(
            'groq',
            new AIProviderError({
              provider: 'groq',
              message: 'Request timed out',
              errorType: 'TIMEOUT',
              retryable: false,
            })
          );
        },
      },
    ];

    for (const mode of failureModes) {
      vi.restoreAllMocks();
      const geminiSpy = mockAdapterExecute('gemini', async () => '{}');
      const openrouterSpy = mockAdapterExecute('openrouter', async () => '{}');
      mode.setup();

      const doc = await createTestDocument({
        user: reg.body.user,
        title: `Fail Test - ${mode.label}`,
        category: 'Consulting_Agreement',
        text: lowText,
      });

      const res = await OrchestrationEngine.startAnalysis({
        user: reg.body.user,
        document: doc,
        routingPolicy: 'balanced',
        selectionMode: 'auto',
        skipClarification: true,
      });

      expect(res.analysis.status).toBe('FAILED');
      expect(res.analysis.riskScoring.verifiedRiskScore).toBeNull();
      expect(res.analysis.riskScoring.riskBand).toBe('NOT_EVALUATED');
      expect(res.analysis.verificationNotice).toBe('Verification: NOT STARTED');
      expect(res.analysis.fallbackUsed).toBe(false);
      expect(geminiSpy).not.toHaveBeenCalled();
      expect(openrouterSpy).not.toHaveBeenCalled();

      const decision = await db.findById('routingDecisions', res.analysis.routingDecisionId!);
      expect(decision?.status).toBe('FAILED');

      const rerunRes = await request(app)
        .post(`/api/verification/${res.analysis.id}/rerun`)
        .set('Authorization', `Bearer ${reg.body.token}`)
        .send({});
      expect(rerunRes.status).toBe(409);
    }

    vi.restoreAllMocks();
    delete process.env.GROQ_API_KEY;
    const unconfGeminiSpy = mockAdapterExecute('gemini', async () => '{}');
    const docUnconf = await createTestDocument({
      user: reg.body.user,
      title: 'Unconfigured Groq Test',
      category: 'Consulting_Agreement',
      text: lowText,
    });
    const unconfRes = await OrchestrationEngine.startAnalysis({
      user: reg.body.user,
      document: docUnconf,
      routingPolicy: 'balanced',
      selectionMode: 'auto',
      skipClarification: true,
    });
    expect(unconfRes.analysis.status).toBe('FAILED');
    expect(unconfRes.analysis.riskScoring.verifiedRiskScore).toBeNull();
    expect(unconfRes.analysis.riskScoring.riskBand).toBe('NOT_EVALUATED');
    expect(unconfGeminiSpy).not.toHaveBeenCalled();
  });

  it('repairs malformed JSON schema output on retry and fails cleanly when retries exhaust', async () => {
    const reg = await request(app).post('/api/auth/register').send({
      name: 'Schema Tester',
      email: 'schema@contractguard.test',
      password: 'Password123',
    });

    let call = 0;
    mockAdapterExecute('groq', async () => {
      call += 1;
      if (call === 1) return '{ invalid json without closing brace';
      return JSON.stringify({
        overviewSummary: 'Repaired JSON chunk summary.',
        clauses: [],
        findings: [],
        obligations: [],
      });
    });

    const repaired = await runWithSchemaRepair({
      userId: reg.body.user.id,
      provider: 'groq',
      model: 'openai/gpt-oss-120b',
      systemInstruction: 'Return JSON.',
      userContent: 'Analyze chunk.',
      operation: 'test_schema_repair',
      role: 'PRIMARY',
      workflowId: 'wf-test-repair',
      analysisId: 'an-test-repair',
      schema: ChunkAnalysisOutputSchema,
    });
    expect(repaired.retryCount).toBe(1);
    expect(repaired.repaired).toBe(true);
    expect(repaired.data.overviewSummary).toBe('Repaired JSON chunk summary.');

    mockAdapterExecute('groq', async () => 'NOT JSON AT ALL');
    await expect(
      runWithSchemaRepair({
        userId: reg.body.user.id,
        provider: 'groq',
        model: 'openai/gpt-oss-120b',
        systemInstruction: 'Return JSON.',
        userContent: 'Analyze chunk.',
        operation: 'test_schema_fail',
        role: 'PRIMARY',
        workflowId: 'wf-test-fail',
        analysisId: 'an-test-fail',
        schema: ChunkAnalysisOutputSchema,
      })
    ).rejects.toThrow();
  });

  it('emits UNAVAILABLE notice when OpenRouter is unconfigured and independent verification is needed', async () => {
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    const quote = 'Contractor liability under this brief is capped at $500 and Client pays within 10 days.';
    const text = `FREELANCE BRIEF\nSection 1. Scope. ${quote}\nSection 2. Confidentiality. Both parties keep project files private.`;

    mockAdapterExecute('groq', async (p) =>
      buildValidStageJson(p.systemInstruction + p.userContent, quote, true)
    );

    const reg = await request(app).post('/api/auth/register').send({
      name: 'Single Provider Tester',
      email: 'single@contractguard.test',
      password: 'Password123',
    });

    const models = await ModelRegistry.listModels(
      { gemini: false, groq: true, openrouter: false, ollama: false },
      {},
      {}
    );
    const sel = ModelRouter.selectModelsForLevel({
      models,
      routingLevel: 'LOW',
      complexityScore: 25,
      selectionExplanation: 'Single provider test',
      estimatedInputTokens: 300,
      mode: 'auto',
      fallbackEnabled: false,
    });
    expect(sel.primary?.provider).toBe('groq');
    expect(sel.verifier).toBeNull();

    const doc = await createTestDocument({
      user: reg.body.user,
      title: 'Single Provider Low Contract',
      category: 'Consulting_Agreement',
      text,
    });

    const res = await OrchestrationEngine.startAnalysis({
      user: reg.body.user,
      document: doc,
      routingPolicy: 'balanced',
      selectionMode: 'auto',
      skipClarification: true,
    });

    expect(res.analysis.status).toBe('COMPLETED');
    expect(res.analysis.independentVerificationAvailable).toBe(false);
    expect(res.analysis.verificationNotice).toBe(SINGLE_MODEL_NOTICE);
  });

  it('exposes 2-primary + OpenRouter verifier routing table on GET /api/routing and isolates cross-user access', async () => {
    const userA = (
      await request(app).post('/api/auth/register').send({
        name: 'User Alpha',
        email: 'alpha@contractguard.test',
        password: 'Password123',
      })
    ).body;
    const userB = (
      await request(app).post('/api/auth/register').send({
        name: 'User Beta',
        email: 'beta@contractguard.test',
        password: 'Password123',
      })
    ).body;

    const routingRes = await request(app)
      .get('/api/routing')
      .set('Authorization', `Bearer ${userA.token}`);
    expect(routingRes.status).toBe(200);
    expect(routingRes.body.defaultRoutingMode).toBe('AUTO');
    expect(routingRes.body.complexityThresholds).toEqual({ lowMax: 35, highMin: 36 });
    expect(routingRes.body.fixedRouting).toHaveLength(2);

    const lowRow = routingRes.body.fixedRouting.find((r: any) => r.level === 'LOW');
    const highRow = routingRes.body.fixedRouting.find((r: any) => r.level === 'HIGH');
    expect(lowRow).toMatchObject({
      level: 'LOW',
      provider: FIXED_ROUTING_MODELS.LOW.provider,
      modelId: 'openai/gpt-oss-120b',
      fallbackProvider: 'gemini',
      fallbackModel: 'gemini-2.5-flash',
    });
    expect(highRow).toMatchObject({
      level: 'HIGH',
      provider: FIXED_ROUTING_MODELS.HIGH.provider,
      modelId: 'gemini-2.5-flash',
      fallbackProvider: 'groq',
      fallbackModel: 'openai/gpt-oss-120b',
    });
    expect(routingRes.body.verificationModel).toMatchObject({
      role: 'VERIFIER',
      provider: 'openrouter',
      modelId: 'openai/gpt-4o-mini',
    });

    const lowQuote = 'Freelancer delivers assets for $500 flat fee.';
    mockAdapterExecute('groq', async (p) =>
      buildValidStageJson(p.systemInstruction + p.userContent, lowQuote, false)
    );
    const docA = await createTestDocument({
      user: userA.user,
      title: 'Alpha Private Contract',
      category: 'Consulting_Agreement',
      text: `FREELANCE WORK\nSection 1. ${lowQuote}`,
    });
    const runA = await OrchestrationEngine.startAnalysis({
      user: userA.user,
      document: docA,
      routingPolicy: 'balanced',
      selectionMode: 'auto',
      skipClarification: true,
    });
    expect(runA.analysis.status).toBe('COMPLETED');

    const crossUserGet = await request(app)
      .get(`/api/analysis/${runA.analysis.id}`)
      .set('Authorization', `Bearer ${userB.token}`);
    expect(crossUserGet.status).toBe(403);

    const routingResB = await request(app)
      .get('/api/routing')
      .set('Authorization', `Bearer ${userB.token}`);
    expect(routingResB.status).toBe(200);
    expect(
      routingResB.body.recentDecisions.some((d: any) => d.analysisId === runA.analysis.id)
    ).toBe(false);
  });

  it('avoids token double-counting, reports accurate workflow metrics on failures, and triggers mutual failover on 404', async () => {
    const quote = 'Supplier shall replace defective items within 7 business days.';
    const contractText = [
      'OFFICE EQUIPMENT SUPPLY AGREEMENT',
      'Section 1. Purpose. Metro Office Solutions shall supply standard office equipment.',
      `Section 2. Replacement. ${quote}`,
      'Section 3. Payment Terms. Payment due within 15 days after delivery.',
    ].join('\n');

    // 1. Token budget matches pre-routing totalRequiredTokens
    const pre = await PreRoutingEngine.analyzeContract(contractText, 'Supply_Agreement');
    const models = await ModelRegistry.listModels(
      { gemini: true, groq: true, openrouter: true, ollama: false },
      {},
      {}
    );
    const sel = ModelRouter.selectModelsForLevel({
      models,
      routingLevel: pre.routingLevel,
      complexityScore: pre.complexityBreakdown.complexityScore,
      selectionExplanation: pre.selectionExplanation,
      estimatedInputTokens: pre.tokens.estimatedInputTokens,
      expectedOutputTokens: pre.tokens.expectedOutputTokens,
      totalRequiredTokens: pre.tokens.totalRequiredTokens,
      mode: 'auto',
      fallbackEnabled: true,
    });
    expect(sel.estimatedTokens).toBe(pre.tokens.totalRequiredTokens);

    // 2. WorkflowManager counts only COMPLETED nodes
    const metrics = WorkflowManager.computeMetrics(
      [
        { status: 'COMPLETED', tokensUsed: 100, estimatedCostUsd: 0.001 } as any,
        { status: 'COMPLETED', tokensUsed: 0, estimatedCostUsd: 0 } as any,
        { status: 'FAILED', tokensUsed: 0, estimatedCostUsd: 0 } as any,
        { status: 'SKIPPED', tokensUsed: 0, estimatedCostUsd: 0 } as any,
        { status: 'SKIPPED', tokensUsed: 0, estimatedCostUsd: 0 } as any,
      ],
      Date.now() - 500
    );
    expect(metrics.completedNodes).toBe(2);
    expect(metrics.totalNodes).toBe(5);

    // 3. ConditionalExecutor CONDITION_D and CONDITION_E on failed extraction
    const failTraces = ConditionalExecutor.evaluateConditions({
      document: { chunks: [{ text: contractText }], extractedText: contractText } as any,
      analysisId: 'a-fail',
      workflowId: 'w-fail',
      skipClarification: true,
      findings: [],
      completedChunks: 0,
      providerFailures: [{ provider: 'groq', stageId: 'clause_extraction', reason: '404 model_not_found' }],
      totalRepairRetries: 0,
      routingPolicy: 'balanced',
      fallbackUsed: false,
    } as any);
    const condD = failTraces.find((t) => t.ruleCode === 'CONDITION_D');
    const condE = failTraces.find((t) => t.ruleCode === 'CONDITION_E');
    expect(condD?.triggered).toBe(true);
    expect(condD?.actionTaken).toContain('halted');
    expect(condE?.triggered).toBe(false);
    expect(condE?.reason).toContain('skipped because upstream LLM processing failed');

    // 4. Groq 404 routes directly to mutual failover partner Gemini (gemini-2.5-flash)
    db.updateSystemConfig({ fallbackEnabled: true });
    process.env.AI_FALLBACK_ENABLED = 'true';
    mockAdapterError(
      'groq',
      new AIProviderError({
        provider: 'groq',
        message: 'Model `openai/gpt-oss-120b` does not exist (404)',
        errorType: 'INVALID_REQUEST',
        retryable: false,
        statusCode: 404,
      })
    );
    mockAdapterExecute('gemini', async (p) =>
      buildValidStageJson(p.systemInstruction + p.userContent, quote, false)
    );

    const reg = await request(app).post('/api/auth/register').send({
      name: 'Supply Failover User',
      email: 'supply-failover@contractguard.test',
      password: 'Password123',
    });
    const doc = await createTestDocument({
      user: reg.body.user,
      title: 'Office Equipment Supply Agreement',
      category: 'Supply_Agreement',
      text: contractText,
    });

    const res = await OrchestrationEngine.startAnalysis({
      user: reg.body.user,
      document: doc,
      routingPolicy: 'balanced',
      selectionMode: 'auto',
      skipClarification: true,
    });

    expect(res.analysis.status).toBe('COMPLETED');
    expect(res.analysis.fallbackUsed).toBe(true);
    expect(res.analysis.fallbackDetails?.fallbackFromProvider).toBe('groq');
    expect(res.analysis.fallbackDetails?.fallbackFromModel).toBe('openai/gpt-oss-120b');
    expect(res.analysis.fallbackDetails?.fallbackToProvider).toBe('gemini');
    expect(res.analysis.fallbackDetails?.fallbackToModel).toBe('gemini-2.5-flash');
  });

  it('avoids repeated QUOTA_EXCEEDED retries in runWithSchemaRepair and fails over/fast during cooldown without warning spam', async () => {
    const reg = await request(app).post('/api/auth/register').send({
      name: 'Quota Cooldown Tester',
      email: 'quota-cooldown@contractguard.test',
      password: 'Password123',
    });

    const groqAdapter = aiGateway.getAdapter('groq') as any;
    const quotaErr = new AIProviderError({
      provider: 'groq',
      message: 'groq quota exhausted (429)',
      statusCode: 429,
      errorType: 'QUOTA_EXCEEDED',
      retryable: false,
    });
    const groqGenerateSpy = vi.spyOn(groqAdapter, 'generate').mockRejectedValue(quotaErr);
    if (typeof groqAdapter.generateStream === 'function') {
      vi.spyOn(groqAdapter, 'generateStream').mockRejectedValue(quotaErr);
    }

    // 1. runWithSchemaRepair must NOT loop 3 times on gateway QUOTA_EXCEEDED when fallback is disabled
    await expect(
      runWithSchemaRepair({
        userId: reg.body.user.id,
        provider: 'groq',
        model: 'openai/gpt-oss-120b',
        systemInstruction: 'Return JSON.',
        userContent: 'Analyze.',
        operation: 'test_quota_no_repair_loop',
        role: 'PRIMARY',
        workflowId: 'wf-quota-1',
        analysisId: 'an-quota-1',
        allowFallback: false,
        schema: ChunkAnalysisOutputSchema,
      })
    ).rejects.toThrow(/quota exhausted/i);
    expect(groqGenerateSpy).toHaveBeenCalledTimes(1);

    // 2. Subsequent allowFallback=false call during cooldown fails fast without calling Groq adapter again
    await expect(
      aiGateway.execute({
        userId: reg.body.user.id,
        provider: 'groq',
        model: 'openai/gpt-oss-120b',
        systemInstruction: 'Return JSON.',
        userContent: 'Analyze again.',
        operation: 'test_quota_fail_fast',
        role: 'PRIMARY',
        allowFallback: false,
      })
    ).rejects.toThrow(/quota exhausted/i);
    expect(groqGenerateSpy).toHaveBeenCalledTimes(1);

    // 3. Subsequent allowFallback=true call skips idx=0 Groq cooldown and executes Gemini immediately
    const lowQuote = 'Freelancer delivers design files for $500 Net 15.';
    const geminiSpy = mockAdapterExecute('gemini', async (p) =>
      buildValidStageJson(p.systemInstruction + p.userContent, lowQuote, false)
    );
    const directFallback = await aiGateway.execute({
      userId: reg.body.user.id,
      provider: 'groq',
      model: 'openai/gpt-oss-120b',
      systemInstruction: 'Return JSON.',
      userContent: 'Analyze with fallback.',
      operation: 'test_quota_skip_to_fallback',
      role: 'PRIMARY',
      allowFallback: true,
    });
    expect(directFallback.provider).toBe('gemini');
    expect(directFallback.fallbackUsed).toBe(true);
    expect(geminiSpy).toHaveBeenCalledTimes(1);
    expect(groqGenerateSpy).toHaveBeenCalledTimes(1);

    // 4. OrchestrationEngine balanced policy reads cached QUOTA_EXCEEDED health and pre-routes LOW contract to Gemini
    db.updateSystemConfig({ fallbackEnabled: true });
    process.env.AI_FALLBACK_ENABLED = 'true';
    const doc = await createTestDocument({
      user: reg.body.user,
      title: 'Quota Pre-Route Brief',
      category: 'Consulting_Agreement',
      text: `FREELANCE BRIEF\nSection 1. Scope. ${lowQuote}`,
    });
    const orchRes = await OrchestrationEngine.startAnalysis({
      user: reg.body.user,
      document: doc,
      routingPolicy: 'balanced',
      selectionMode: 'auto',
      skipClarification: true,
    });
    expect(orchRes.analysis.status).toBe('COMPLETED');
    expect(orchRes.analysis.actualAnalysisProvider).toBe('gemini');
    expect(groqGenerateSpy).toHaveBeenCalledTimes(1);
  });
});
