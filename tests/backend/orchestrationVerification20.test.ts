import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createExpressApp } from '../../backend/src/app.ts';
import { computeDeterministicRiskScore } from '../../backend/src/analysis/RiskScorer.ts';
import { aiGateway } from '../../backend/src/ai/gateway/AIGateway.ts';
import { ConditionalExecutor } from '../../backend/src/ai/orchestration/ConditionalExecutor.ts';
import { ContextManager } from '../../backend/src/ai/orchestration/ContextManager.ts';
import { HumanReviewManager } from '../../backend/src/ai/orchestration/HumanReviewManager.ts';
import { OrchestrationEngine } from '../../backend/src/ai/orchestration/OrchestrationEngine.ts';
import { ParallelExecutor } from '../../backend/src/ai/orchestration/ParallelExecutor.ts';
import { RetryManager } from '../../backend/src/ai/orchestration/RetryManager.ts';
import { SequentialExecutor } from '../../backend/src/ai/orchestration/SequentialExecutor.ts';
import { TaskDecomposer } from '../../backend/src/ai/orchestration/TaskDecomposer.ts';
import { DecomposedTask, OrchestrationContext } from '../../backend/src/ai/orchestration/WorkflowTypes.ts';
import { AIProviderError } from '../../backend/src/ai/providers/ProviderAdapter.ts';
import { ModelRegistry } from '../../backend/src/ai/registry/ModelRegistry.ts';
import { ModelRouter } from '../../backend/src/ai/routing/ModelRouter.ts';
import { VerificationEngine, runWithSchemaRepair } from '../../backend/src/ai/verification/VerificationEngine.ts';
import { db } from '../../backend/src/db/store.ts';
import { ChunkAnalysisOutputSchema } from '../../shared/schemas.ts';
import { DocumentRecord, OrchestrationNodeRecord, RiskFinding, UserDTO } from '../../shared/types.ts';

function buildTestUser(overrides: Partial<UserDTO> = {}): UserDTO {
  return {
    id: overrides.id || db.newId(),
    name: overrides.name || 'Test Counsel',
    email: overrides.email || 'counsel@contractguard.test',
    role: overrides.role || 'USER',
    themePreference: 'light',
    notificationsEnabled: true,
    defaultRoutingPolicy: 'balanced',
    defaultAiMode: 'auto',
    monthlyBudgetUsd: 50,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

function buildTestDoc(ownerId: string, text: string, name = 'master_services_agreement.txt'): DocumentRecord {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  const now = new Date().toISOString();
  return {
    id: db.newId(),
    ownerId,
    ownerName: 'Test Counsel',
    originalName: name,
    storedName: name,
    mimeType: 'text/plain',
    extension: 'txt',
    sizeBytes: Buffer.byteLength(text, 'utf-8'),
    sha256: 'a'.repeat(64),
    category: 'MSA',
    pageCount: 1,
    wordCount: words,
    extractedText: text,
    pages: [{ pageNumber: 1, startOffset: 0, endOffset: text.length, text }],
    chunks: [
      {
        chunkIndex: 0,
        heading: 'Section 1',
        pageStart: 1,
        pageEnd: 1,
        startOffset: 0,
        endOffset: text.length,
        tokenEstimate: Math.max(50, Math.ceil(words * 1.3)),
        text,
      },
    ],
    status: 'UPLOADED',
    createdAt: now,
    updatedAt: now,
  };
}

function makeNode(task: DecomposedTask): OrchestrationNodeRecord {
  return {
    stageId: task.stageId,
    stageType: task.stageType,
    label: task.label,
    executionType: task.executionType,
    parallelGroup: task.parallelGroup ?? null,
    dependencies: task.dependencies,
    conditionalRule: task.conditionalRule ?? null,
    status: 'PENDING',
    validationStatus: 'PENDING',
    retryCount: 0,
    timeoutMs: task.timeoutMs,
  };
}

function makeBaseContext(doc: DocumentRecord, user: UserDTO, tasks: DecomposedTask[]): OrchestrationContext {
  return {
    user,
    document: doc,
    analysisId: db.newId(),
    workflowId: db.newId(),
    routingPolicy: 'balanced',
    selectionMode: 'auto',
    models: [],
    primaryProvider: 'gemini',
    primaryModel: 'gemini-4-hydrogen',
    verifierProvider: 'groq',
    verifierModel: 'llama-3.1-8b-instant',
    adjudicatorProvider: 'openrouter',
    adjudicatorModel: 'openai/gpt-4o-mini',
    metadata: null,
    clauses: [],
    findings: [],
    obligations: [],
    missingClauses: [],
    deepReviewNotes: [],
    completedChunks: 0,
    failedChunks: 0,
    chunkErrors: [],
    totalRepairRetries: 0,
    totalTokensUsed: 0,
    estimatedCostUsd: 0,
    conditionalTraces: [],
    clarificationRequest: null,
    nodes: tasks.map(makeNode),
    pages: doc.pages,
    chunks: doc.chunks,
    providerFailures: [],
  };
}

const SAMPLE_CONTRACT =
  'MASTER SERVICES AGREEMENT\n' +
  'Section 1. Confidentiality. Each party shall protect Confidential Information with reasonable care for five (5) years.\n' +
  'Section 2. Limitation of Liability. Provider total aggregate liability shall not exceed $5,000 regardless of claim type.\n' +
  'Section 3. Payment & Governing Law. Customer shall pay all undisputed invoices within thirty (30) days. Governed by the laws of New York.';

describe('Multi-Stage AI Orchestration & Multi-Model Verification (20 Scenarios)', () => {
  const app = createExpressApp();
  const prevEnv = {
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    GROQ_API_KEY: process.env.GROQ_API_KEY,
    OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
    OLLAMA_BASE_URL: process.env.OLLAMA_BASE_URL,
  };

  beforeEach(() => {
    db.resetForTest();
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    process.env.GROQ_API_KEY = 'test-groq-key';
    process.env.OPENROUTER_API_KEY = 'test-openrouter-key';
    process.env.OLLAMA_BASE_URL = 'http://127.0.0.1:1';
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
  });

  it('Scenario 1: SequentialExecutor executes ordered stages strictly in sequence', async () => {
    const user = buildTestUser();
    const doc = buildTestDoc(user.id, SAMPLE_CONTRACT);
    const noRetry = {
      maxRetries: 0,
      baseDelayMs: 0,
      maxDelayMs: 0,
      retryOnTimeout: false,
      retryOnRateLimit: false,
      retryOnValidationError: false,
    };
    const tasks: DecomposedTask[] = [
      { stageId: 's1', stageType: 'INTAKE', label: 'Intake', executionType: 'sequential', dependencies: [], requiredModelRole: 'DETERMINISTIC', timeoutMs: 5000, retryPolicy: noRetry, privacySensitive: false },
      { stageId: 's2', stageType: 'COMPLETENESS_SCREENING', label: 'Screening', executionType: 'sequential', dependencies: ['s1'], requiredModelRole: 'DETERMINISTIC', timeoutMs: 5000, retryPolicy: noRetry, privacySensitive: false },
      { stageId: 's3', stageType: 'DETERMINISTIC_SCORING', label: 'Scoring', executionType: 'sequential', dependencies: ['s2'], requiredModelRole: 'DETERMINISTIC', timeoutMs: 5000, retryPolicy: noRetry, privacySensitive: false },
    ];
    const ctx = makeBaseContext(doc, user, tasks);
    const order: string[] = [];

    const results = await SequentialExecutor.run({
      tasks,
      ctx,
      runners: {
        s1: async () => { order.push('s1'); return { stageId: 's1', status: 'COMPLETED', retryCount: 0, durationMs: 5, validationStatus: 'VALID' }; },
        s2: async () => { order.push('s2'); return { stageId: 's2', status: 'COMPLETED', retryCount: 0, durationMs: 5, validationStatus: 'VALID' }; },
        s3: async () => { order.push('s3'); return { stageId: 's3', status: 'COMPLETED', retryCount: 0, durationMs: 5, validationStatus: 'VALID' }; },
      },
    });

    expect(order).toEqual(['s1', 's2', 's3']);
    expect(results.every((r) => r.status === 'COMPLETED')).toBe(true);
  });

  it('Scenario 2: ParallelExecutor runs branches concurrently and preserves completed siblings on partial branch failure', async () => {
    const user = buildTestUser();
    const doc = buildTestDoc(user.id, SAMPLE_CONTRACT);
    const noRetry = { maxRetries: 0, baseDelayMs: 0, maxDelayMs: 0, retryOnTimeout: false, retryOnRateLimit: false, retryOnValidationError: false };
    const tasks: DecomposedTask[] = [
      { stageId: 'p1', stageType: 'CONTRACT_CLASSIFICATION', label: 'Classify', executionType: 'parallel', parallelGroup: 'fanout', dependencies: [], requiredModelRole: 'LIGHTWEIGHT', timeoutMs: 5000, retryPolicy: noRetry, privacySensitive: false },
      { stageId: 'p2', stageType: 'CLAUSE_EXTRACTION', label: 'Clauses', executionType: 'parallel', parallelGroup: 'fanout', dependencies: [], requiredModelRole: 'PRIMARY', timeoutMs: 5000, retryPolicy: noRetry, privacySensitive: false },
      { stageId: 'p3', stageType: 'OBLIGATION_EXTRACTION', label: 'Obligations', executionType: 'parallel', parallelGroup: 'fanout', dependencies: [], requiredModelRole: 'LIGHTWEIGHT', timeoutMs: 5000, retryPolicy: noRetry, privacySensitive: false },
    ];
    const ctx = makeBaseContext(doc, user, tasks);

    const res = await ParallelExecutor.run({
      tasks,
      ctx,
      concurrencyLimit: 3,
      runners: {
        p1: async () => ({ stageId: 'p1', status: 'COMPLETED', retryCount: 0, durationMs: 10, validationStatus: 'VALID' }),
        p2: async () => { throw new Error('Simulated branch error'); },
        p3: async () => ({ stageId: 'p3', status: 'COMPLETED', retryCount: 0, durationMs: 10, validationStatus: 'VALID' }),
      },
    });

    expect(res.succeededCount).toBe(2);
    expect(res.failedCount).toBe(1);
    expect(res.partialSuccess).toBe(true);
    expect(res.results.find((r) => r.stageId === 'p2')?.status).toBe('FAILED');
  });

  it('Scenario 3: ConditionalExecutor evaluates Rules A-F accurately and skips untriggered conditional nodes', async () => {
    const user = buildTestUser();
    const draftWithPlaceholders =
      'DRAFT AGREEMENT\nParty A: [TBD]\nParty B: ____\nSection 1. Liability is uncapped.';
    const doc = buildTestDoc(user.id, draftWithPlaceholders);
    const tasks = TaskDecomposer.decompose({ document: doc, routingPolicy: 'privacy_optimized', executionPattern: 'combined' });
    const ctx = makeBaseContext(doc, user, tasks);
    ctx.routingPolicy = 'privacy_optimized';
    ctx.totalRepairRetries = 1;
    ctx.providerFailures.push({ provider: 'groq', stageId: 'clause_extraction', reason: '429 rate limit' });
    ctx.findings.push({
      findingId: 'F-1',
      category: 'Legal Risk',
      severity: 'CRITICAL',
      title: 'Uncapped Liability',
      explanation: 'No cap',
      sourceQuote: 'Liability is uncapped.',
      pageNumber: 1,
      clauseReference: 'Section 1',
      confidence: 0.9,
      recommendation: 'Add cap',
      primaryModel: 'gemini-4-hydrogen',
      primaryProvider: 'gemini',
      evidenceVerified: true,
      verificationStatus: 'DISAGREEMENT',
      reviewStatus: 'PENDING_REVIEW',
      includedInVerifiedScore: false,
    });

    const traces = ConditionalExecutor.evaluateConditions(ctx);
    expect(traces).toHaveLength(6);
    expect(traces.every((t) => t.triggered)).toBe(true);

    const deepTask = tasks.find((t) => t.stageId === 'deep_clause_review')!;
    const skipped = await ConditionalExecutor.runConditionalTask({
      task: deepTask,
      shouldExecute: false,
      skipReason: 'Not needed',
      ctx,
      runner: async () => ({ stageId: deepTask.stageId, status: 'COMPLETED', retryCount: 0, durationMs: 1, validationStatus: 'VALID' }),
    });
    expect(skipped.status).toBe('SKIPPED');
  });

  it('Scenario 4: Combined DAG execution via OrchestrationEngine completes end-to-end multi-stage + verification pipeline', async () => {
    const user = buildTestUser({ role: 'USER' });
    await db.insert('users', { ...user, passwordHash: 'hash' });
    const doc = await db.insert('documents', buildTestDoc(user.id, SAMPLE_CONTRACT));

    vi.spyOn(aiGateway, 'execute').mockImplementation(async (params) => {
      if (params.operation === 'contract_classification') {
        return {
          text: JSON.stringify({
            metadata: {
              contractTitle: 'Master Services Agreement',
              contractType: 'MSA',
              parties: ['Provider', 'Customer'],
              effectiveDate: null,
              expirationDate: null,
              financialTerms: ['$5,000 liability cap'],
              paymentTerms: 'Net 30',
              jurisdiction: 'New York',
              terminationConditions: null,
              confidentialitySummary: '5 years',
              indemnificationSummary: null,
              limitationOfLiabilitySummary: '$5,000 cap',
              intellectualPropertySummary: null,
              disputeResolutionSummary: null,
            },
            documentCompleteness: 'COMPLETE',
            missingEssentialTerms: [],
          }),
          provider: params.provider,
          model: params.model,
          latencyMs: 40,
          inputTokens: 120,
          outputTokens: 60,
          totalTokens: 180,
          executionId: db.newId(),
          fallbackUsed: false,
          retryCount: 0,
        };
      }
      if (params.operation.startsWith('contract_chunk')) {
        return {
          text: JSON.stringify({
            clauses: [
              {
                clauseId: 'C1',
                title: 'Liability Cap',
                clauseType: 'Liability',
                sectionRef: 'Section 2',
                pageNumber: 1,
                summary: 'Caps liability at $5,000.',
                sourceQuote: 'Provider total aggregate liability shall not exceed $5,000 regardless of claim type.',
              },
            ],
            findings: [
              {
                findingId: 'F1',
                category: 'Legal Risk',
                severity: 'HIGH',
                title: 'Low Aggregate Liability Cap ($5,000)',
                explanation: 'Liability cap of $5,000 is materially below standard enterprise thresholds.',
                sourceQuote: 'Provider total aggregate liability shall not exceed $5,000 regardless of claim type.',
                pageNumber: 1,
                clauseReference: 'Section 2',
                confidence: 0.91,
                recommendation: 'Increase liability cap to 12 months of fees.',
              },
            ],
            obligations: [
              {
                obligationId: 'O1',
                party: 'Customer',
                description: 'Pay undisputed invoices within 30 days.',
                dueDateOrCadence: 'Within 30 days',
                clauseReference: 'Section 3',
                sourceQuote: 'Customer shall pay all undisputed invoices within thirty (30) days.',
                priority: 'MEDIUM',
              },
            ],
            missingClauses: [
              {
                clauseName: 'Indemnification',
                importance: 'HIGH',
                rationale: 'No mutual IP or third-party indemnity clause detected.',
                suggestedLanguage: 'Each party shall indemnify the other against third-party IP infringement claims.',
              },
            ],
          }),
          provider: params.provider,
          model: params.model,
          latencyMs: 55,
          inputTokens: 300,
          outputTokens: 150,
          totalTokens: 450,
          executionId: db.newId(),
          fallbackUsed: false,
          retryCount: 0,
        };
      }
      if (params.operation === 'deep_clause_review') {
        return {
          text: JSON.stringify({
            notes: ['Confirmed $5,000 liability cap creates uninsured exposure.'],
            adjustedSeverities: [],
          }),
          provider: params.provider,
          model: params.model,
          latencyMs: 30,
          inputTokens: 100,
          outputTokens: 40,
          totalTokens: 140,
          executionId: db.newId(),
          fallbackUsed: false,
          retryCount: 0,
        };
      }
      if (params.operation === 'independent_verification') {
        const match = params.userContent.match(/"findingId":"([^"]+)"/);
        const fid = match ? match[1] : 'F-1-F1';
        return {
          text: JSON.stringify({
            assessments: [
              {
                findingId: fid,
                agreesWithFinding: true,
                assessedSeverity: 'HIGH',
                assessedCategory: 'Legal Risk',
                evidenceQuoteValid: true,
                rationale: 'Confirmed $5,000 cap is disproportionately low.',
                assessedRecommendation: 'Increase cap to 12 months fees.',
              },
            ],
            additionalFindings: [],
          }),
          provider: 'groq',
          model: 'llama-3.1-8b-instant',
          latencyMs: 45,
          inputTokens: 200,
          outputTokens: 90,
          totalTokens: 290,
          executionId: db.newId(),
          fallbackUsed: false,
          retryCount: 0,
        };
      }
      return {
        text: JSON.stringify({}),
        provider: params.provider,
        model: params.model,
        latencyMs: 10,
        inputTokens: 10,
        outputTokens: 10,
        totalTokens: 20,
        executionId: db.newId(),
        fallbackUsed: false,
        retryCount: 0,
      };
    });

    const result = await OrchestrationEngine.startAnalysis({
      user,
      document: doc,
      routingPolicy: 'balanced',
      selectionMode: 'auto',
      executionPattern: 'combined',
    });

    const verification = await db.findOne('verifications', (v) => v.analysisId === result.analysis.id);

    expect(result.analysis.status).toBe('COMPLETED');
    expect(result.workflow.overallStatus).toBe('COMPLETED');
    expect(result.workflow.executionPattern).toBe('combined');
    expect((result.workflow.orchestrationNodes || []).length).toBeGreaterThanOrEqual(12);
    expect((result.workflow.conditionalTraces || []).length).toBe(6);
    expect(result.analysis.findings).toHaveLength(1);
    expect(result.analysis.findings[0].verificationStatus).toBe('FULL_AGREEMENT');
    expect(verification?.agreementPercentage).toBe(100);
  });

  it('Scenario 5: TaskDecomposer & ContextManager scope bounded prompt context with upstream metadata and clarifications', () => {
    const user = buildTestUser();
    const doc = buildTestDoc(user.id, SAMPLE_CONTRACT);
    const combinedTasks = TaskDecomposer.decompose({ document: doc, routingPolicy: 'balanced', executionPattern: 'combined' });
    const sequentialTasks = TaskDecomposer.decompose({ document: doc, routingPolicy: 'balanced', executionPattern: 'sequential' });

    expect(combinedTasks.some((t) => t.executionType === 'parallel' && t.parallelGroup === 'extraction_fanout')).toBe(true);
    expect(sequentialTasks.every((t) => t.executionType !== 'parallel')).toBe(true);

    const ctx = makeBaseContext(doc, user, combinedTasks);
    ctx.metadata = {
      contractTitle: 'MSA 2026',
      contractType: 'MSA',
      parties: ['Acme Inc', 'Beta LLC'],
      effectiveDate: null,
      expirationDate: null,
      financialTerms: [],
      paymentTerms: null,
      jurisdiction: 'New York',
      terminationConditions: null,
      confidentialitySummary: null,
      indemnificationSummary: null,
      limitationOfLiabilitySummary: null,
      intellectualPropertySummary: null,
      disputeResolutionSummary: null,
    };
    ctx.clarificationRequest = {
      id: 'clr_1',
      analysisId: ctx.analysisId,
      workflowId: ctx.workflowId,
      reason: 'Need jurisdiction',
      detectedGaps: ['Jurisdiction'],
      questions: [{ questionId: 'q1', field: 'jurisdiction', prompt: 'Jurisdiction?', reason: 'Missing', required: true, answer: 'Delaware' }],
      status: 'ANSWERED',
      createdAt: new Date().toISOString(),
    };

    const scoped = ContextManager.buildStageContext({ stageId: 'risk_analysis', ctx, maxChars: 120 });
    expect(scoped.scopedText).toContain('<UNTRUSTED_CONTRACT_DATA>');
    expect(scoped.scopedText).toContain('MSA 2026');
    expect(scoped.scopedText).toContain('Delaware');
    expect(scoped.privacyRedacted).toBe(false);
  });

  it('Scenario 6: runWithSchemaRepair detects invalid JSON/Zod output and repairs on retry', async () => {
    let call = 0;
    vi.spyOn(aiGateway, 'execute').mockImplementation(async (params) => {
      call += 1;
      return {
        text: call === 1 ? '{"clauses": "NOT_AN_ARRAY"}' : JSON.stringify({ clauses: [], findings: [], obligations: [], missingClauses: [] }),
        provider: params.provider,
        model: params.model,
        latencyMs: 15,
        inputTokens: 50,
        outputTokens: 30,
        totalTokens: 80,
        executionId: db.newId(),
        fallbackUsed: false,
        retryCount: 0,
      };
    });

    const repaired = await runWithSchemaRepair({
      userId: 'u1',
      provider: 'gemini',
      model: 'gemini-4-hydrogen',
      systemInstruction: 'Return JSON',
      userContent: 'Analyze',
      schema: ChunkAnalysisOutputSchema,
      operation: 'contract_chunk_1',
      role: 'PRIMARY',
      workflowId: 'w1',
      analysisId: 'a1',
    });

    expect(call).toBe(2);
    expect(repaired.repaired).toBe(true);
    expect(repaired.retryCount).toBe(1);
    expect(repaired.data.clauses).toEqual([]);
  });

  it('Scenario 7: Failed required upstream dependency blocks downstream stages safely', async () => {
    const user = buildTestUser();
    const doc = buildTestDoc(user.id, SAMPLE_CONTRACT);
    const noRetry = { maxRetries: 0, baseDelayMs: 0, maxDelayMs: 0, retryOnTimeout: false, retryOnRateLimit: false, retryOnValidationError: false };
    const tasks: DecomposedTask[] = [
      { stageId: 'upstream', stageType: 'INTAKE', label: 'Upstream', executionType: 'sequential', dependencies: [], requiredModelRole: 'DETERMINISTIC', timeoutMs: 5000, retryPolicy: noRetry, privacySensitive: false },
      { stageId: 'downstream', stageType: 'RISK_ANALYSIS', label: 'Downstream', executionType: 'sequential', dependencies: ['upstream'], requiredModelRole: 'PRIMARY', timeoutMs: 5000, retryPolicy: noRetry, privacySensitive: false },
    ];
    const ctx = makeBaseContext(doc, user, tasks);
    let downstreamExecuted = false;

    const results = await SequentialExecutor.run({
      tasks,
      ctx,
      stopOnFailure: false,
      runners: {
        upstream: async () => { throw new Error('Upstream failure'); },
        downstream: async () => { downstreamExecuted = true; return { stageId: 'downstream', status: 'COMPLETED', retryCount: 0, durationMs: 1, validationStatus: 'VALID' }; },
      },
    });

    expect(downstreamExecuted).toBe(false);
    expect(results[0].status).toBe('FAILED');
    expect(results[1].status).toBe('SKIPPED');
    expect(results[1].validationStatus).toBe('FAILED');
  });

  it('Scenario 8: RetryManager retries TIMEOUT and RATE_LIMIT failures and aborts immediately on AUTH_ERROR', async () => {
    let attempts = 0;
    const retryRes = await RetryManager.executeWithRetry({
      policy: { maxRetries: 3, baseDelayMs: 5, maxDelayMs: 20, retryOnTimeout: true, retryOnRateLimit: true, retryOnValidationError: true },
      operationName: 'test_retry',
      fn: async () => {
        attempts += 1;
        if (attempts === 1) throw new AIProviderError({ provider: 'gemini', message: 'Timeout', errorType: 'TIMEOUT', retryable: true });
        if (attempts === 2) throw new AIProviderError({ provider: 'gemini', message: '429', errorType: 'RATE_LIMIT', retryable: true });
        return 'ok';
      },
    });
    expect(retryRes.value).toBe('ok');
    expect(retryRes.retryCount).toBe(2);

    await expect(
      RetryManager.executeWithRetry({
        policy: { maxRetries: 3, baseDelayMs: 5, maxDelayMs: 20, retryOnTimeout: true, retryOnRateLimit: true, retryOnValidationError: true },
        operationName: 'test_auth_fail',
        fn: async () => {
          throw new AIProviderError({ provider: 'gemini', message: 'Bad key', errorType: 'AUTH_ERROR', retryable: false });
        },
      })
    ).rejects.toThrow('Bad key');
  });

  it('Scenario 9: Clarification gate pauses incomplete draft and resumes cleanly via POST /api/analysis/:id/clarify', async () => {
    const reg = await request(app).post('/api/auth/register').send({
      name: 'Draft Owner',
      email: 'draft@contractguard.test',
      password: 'Password123',
    });
    const token = reg.body.token;

    const draftText =
      'LOAN DRAFT AGREEMENT\nBorrower: [TBD]\nCapital Sum: - - -\nInterest Rate: ____\nRepayment due on [TBD].';
    const upload = await request(app)
      .post('/api/documents/upload')
      .set('Authorization', `Bearer ${token}`)
      .field('category', 'Loan_Credit_Agreement')
      .attach('file', Buffer.from(draftText, 'utf-8'), 'incomplete_loan.txt');
    expect(upload.status).toBe(201);

    vi.spyOn(aiGateway, 'execute').mockImplementation(async (params) => {
      if (params.operation === 'contract_classification') {
        return {
          text: JSON.stringify({
            metadata: {
              contractTitle: 'Loan Draft Agreement',
              contractType: 'Loan_Credit_Agreement',
              parties: ['Acme Lender', 'Beta Borrower'],
              effectiveDate: null,
              expirationDate: null,
              financialTerms: [],
              paymentTerms: null,
              jurisdiction: 'New York',
              terminationConditions: null,
              confidentialitySummary: null,
              indemnificationSummary: null,
              limitationOfLiabilitySummary: null,
              intellectualPropertySummary: null,
              disputeResolutionSummary: null,
            },
            documentCompleteness: 'PARTIAL_DRAFT',
            missingEssentialTerms: ['Capital Sum'],
          }),
          provider: params.provider,
          model: params.model,
          latencyMs: 20,
          inputTokens: 80,
          outputTokens: 40,
          totalTokens: 120,
          executionId: db.newId(),
          fallbackUsed: false,
          retryCount: 0,
        };
      }
      if (params.operation.startsWith('contract_chunk')) {
        return {
          text: JSON.stringify({
            clauses: [],
            findings: [
              {
                findingId: 'F-DRAFT',
                category: 'Financial Risk',
                severity: 'HIGH',
                title: 'Blank Capital Sum',
                explanation: 'Capital Sum placeholder unfilled.',
                sourceQuote: 'Capital Sum: - - -',
                pageNumber: 1,
                clauseReference: 'Header',
                confidence: 0.9,
                recommendation: 'Specify exact principal.',
              },
            ],
            obligations: [],
            missingClauses: [],
          }),
          provider: params.provider,
          model: params.model,
          latencyMs: 25,
          inputTokens: 100,
          outputTokens: 50,
          totalTokens: 150,
          executionId: db.newId(),
          fallbackUsed: false,
          retryCount: 0,
        };
      }
      return {
        text: JSON.stringify({
          assessments: [
            {
              findingId: params.userContent.match(/"findingId":"([^"]+)"/)?.[1] || 'F-1-F-DRAFT',
              agreesWithFinding: true,
              assessedSeverity: 'HIGH',
              assessedCategory: 'Financial Risk',
              evidenceQuoteValid: true,
              rationale: 'Verified blank placeholder.',
            },
          ],
          additionalFindings: [],
        }),
        provider: 'groq',
        model: 'llama-3.1-8b-instant',
        latencyMs: 20,
        inputTokens: 80,
        outputTokens: 40,
        totalTokens: 120,
        executionId: db.newId(),
        fallbackUsed: false,
        retryCount: 0,
      };
    });

    const startRes = await request(app)
      .post('/api/analysis')
      .set('Authorization', `Bearer ${token}`)
      .send({ documentId: upload.body.document.id, routingPolicy: 'balanced' });

    expect(startRes.status).toBe(200);
    expect(startRes.body.analysis.status).toBe('AWAITING_CLARIFICATION');
    expect(startRes.body.analysis.clarificationRequest.questions.length).toBeGreaterThanOrEqual(1);

    const analysisId = startRes.body.analysis.id;
    const clarifyRes = await request(app)
      .post(`/api/analysis/${analysisId}/clarify`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        answers: {
          q_missing_terms: 'Principal is $250,000 at 6% APR',
          q_jurisdiction: 'State of New York',
        },
        proceedAnyway: false,
      });

    expect(clarifyRes.status).toBe(200);
    expect(clarifyRes.body.analysis.status).toBe('COMPLETED');
    expect(clarifyRes.body.analysis.clarificationRequest.status).toBe('ANSWERED');
  });

  it('Scenario 10: HumanReviewManager assigns priority & reviewer and GET /api/review exposes queue metadata', async () => {
    const reviewer = await db.insert('users', {
      name: 'Senior Legal Counsel',
      email: 'reviewer@contractguard.test',
      passwordHash: 'hash',
      role: 'LEGAL_REVIEWER',
      themePreference: 'light',
      notificationsEnabled: true,
      defaultRoutingPolicy: 'balanced',
      defaultAiMode: 'auto',
      monthlyBudgetUsd: 50,
    });

    const findings: RiskFinding[] = [
      {
        findingId: 'F-CRIT',
        category: 'Legal Risk',
        severity: 'CRITICAL',
        title: 'Critical Disagreement',
        explanation: 'Exp',
        sourceQuote: 'Quote',
        pageNumber: 1,
        clauseReference: 'S1',
        confidence: 0.9,
        recommendation: 'Fix',
        primaryModel: 'gemini-4-hydrogen',
        primaryProvider: 'gemini',
        evidenceVerified: true,
        verificationStatus: 'DISAGREEMENT',
        reviewStatus: 'NONE',
        includedInVerifiedScore: false,
      },
      {
        findingId: 'F-LOW',
        category: 'Compliance Risk',
        severity: 'LOW',
        title: 'Low Verified',
        explanation: 'Minor',
        sourceQuote: 'Quote',
        pageNumber: 1,
        clauseReference: 'S2',
        confidence: 0.95,
        recommendation: 'None',
        primaryModel: 'gemini-4-hydrogen',
        primaryProvider: 'gemini',
        evidenceVerified: true,
        verificationStatus: 'FULL_AGREEMENT',
        reviewStatus: 'NONE',
        includedInVerifiedScore: true,
      },
    ];

    const evalRes = await HumanReviewManager.evaluateAndAssign(findings);
    expect(evalRes.pendingCount).toBe(1);
    expect(evalRes.criticalCount).toBe(1);
    expect(evalRes.assignedReviewerName).toBe(reviewer.name);
    expect(evalRes.flaggedFindings[0].reviewPriority).toBe('CRITICAL');
    expect(evalRes.flaggedFindings[0].assignedReviewer).toBe(reviewer.name);
  });

  it('Scenario 11 & 12: Independent 2nd-model verifier execution achieves FULL_AGREEMENT when findings match', async () => {
    const doc = buildTestDoc('u1', SAMPLE_CONTRACT);
    const finding: RiskFinding = {
      findingId: 'F-101',
      category: 'Legal Risk',
      severity: 'HIGH',
      title: 'Low Liability Cap',
      explanation: 'Cap is only $5,000.',
      sourceQuote: 'Provider total aggregate liability shall not exceed $5,000 regardless of claim type.',
      pageNumber: 1,
      clauseReference: 'Section 2',
      confidence: 0.92,
      recommendation: 'Raise cap to 12 months fees.',
      primaryModel: 'gemini-4-hydrogen',
      primaryProvider: 'gemini',
      evidenceVerified: false,
      verificationStatus: 'PRIMARY_ONLY',
      reviewStatus: 'NONE',
      includedInVerifiedScore: true,
    };

    const executeSpy = vi.spyOn(aiGateway, 'execute').mockResolvedValueOnce({
      text: JSON.stringify({
        assessments: [
          {
            findingId: 'F-101',
            agreesWithFinding: true,
            assessedSeverity: 'HIGH',
            assessedCategory: 'Legal Risk',
            evidenceQuoteValid: true,
            rationale: 'Cap is only $5,000 which creates material exposure.',
            assessedRecommendation: 'Raise cap to 12 months fees.',
          },
        ],
        additionalFindings: [],
      }),
      provider: 'groq',
      model: 'llama-3.1-8b-instant',
      latencyMs: 30,
      inputTokens: 100,
      outputTokens: 60,
      totalTokens: 160,
      executionId: db.newId(),
      parentExecutionId: 'none',
      fallbackUsed: false,
      retryCount: 0,
    });

    const out = await VerificationEngine.verifyFindings({
      userId: 'u1',
      analysisId: 'an-1',
      documentId: doc.id,
      workflowId: 'wf-1',
      fullText: doc.extractedText,
      pages: doc.pages,
      findings: [finding],
      primaryProvider: 'gemini',
      primaryModel: 'gemini-4-hydrogen',
      verifierProvider: 'groq',
      verifierModel: 'llama-3.1-8b-instant',
      adjudicatorProvider: null,
      adjudicatorModel: null,
    });

    expect(executeSpy).toHaveBeenCalledWith(expect.objectContaining({ provider: 'groq', role: 'VERIFIER' }));
    expect(out.verificationRecord.independentVerificationAvailable).toBe(true);
    expect(out.verificationRecord.agreementPercentage).toBe(100);
    expect(out.updatedFindings[0].verificationStatus).toBe('FULL_AGREEMENT');
  });

  it('Scenario 13: Partial Agreement when verifier shifts severity by 1 tier or notes missing context', async () => {
    const doc = buildTestDoc('u1', SAMPLE_CONTRACT);
    const finding: RiskFinding = {
      findingId: 'F-102',
      category: 'Financial Risk',
      severity: 'HIGH',
      title: 'Net 30 Payment Terms',
      explanation: 'Standard 30 day payment window.',
      sourceQuote: 'Customer shall pay all undisputed invoices within thirty (30) days.',
      pageNumber: 1,
      clauseReference: 'Section 3',
      confidence: 0.8,
      recommendation: 'Add late payment interest clause.',
      primaryModel: 'gemini-4-hydrogen',
      primaryProvider: 'gemini',
      evidenceVerified: false,
      verificationStatus: 'PRIMARY_ONLY',
      reviewStatus: 'NONE',
      includedInVerifiedScore: true,
    };

    vi.spyOn(aiGateway, 'execute').mockResolvedValueOnce({
      text: JSON.stringify({
        assessments: [
          {
            findingId: 'F-102',
            agreesWithFinding: true,
            assessedSeverity: 'MEDIUM',
            assessedCategory: 'Financial Risk',
            evidenceQuoteValid: true,
            rationale: 'Payment term is 30 days; late interest rate omitted.',
            missingInformation: 'Late fee percentage not defined in Section 3.',
            severityDeltaReason: 'Downgraded from HIGH to MEDIUM as Net 30 is market standard.',
          },
        ],
        additionalFindings: [],
      }),
      provider: 'groq',
      model: 'llama-3.1-8b-instant',
      latencyMs: 30,
      inputTokens: 100,
      outputTokens: 60,
      totalTokens: 160,
      executionId: db.newId(),
      parentExecutionId: 'none',
      fallbackUsed: false,
      retryCount: 0,
    });

    const out = await VerificationEngine.verifyFindings({
      userId: 'u1',
      analysisId: 'an-2',
      documentId: doc.id,
      workflowId: 'wf-2',
      fullText: doc.extractedText,
      pages: doc.pages,
      findings: [finding],
      primaryProvider: 'gemini',
      primaryModel: 'gemini-4-hydrogen',
      verifierProvider: 'groq',
      verifierModel: 'llama-3.1-8b-instant',
      adjudicatorProvider: null,
      adjudicatorModel: null,
    });

    expect(out.updatedFindings[0].verificationStatus).toBe('PARTIAL_AGREEMENT');
    expect(out.verificationRecord.agreementPercentage).toBe(50);
    expect(out.disagreements).toHaveLength(1);
    expect(out.disagreements[0].fieldDifferences.some((d) => d.field === 'severity' && !d.matches)).toBe(true);
    expect(out.disagreements[0].fieldDifferences.some((d) => d.field === 'missingInformation' && !d.matches)).toBe(true);
  });

  it('Scenario 14: Major disagreement persists DisagreementRecord and invokes Level 2 third-model check', async () => {
    const doc = buildTestDoc('u1', SAMPLE_CONTRACT);
    const finding: RiskFinding = {
      findingId: 'F-103',
      category: 'Legal Risk',
      severity: 'CRITICAL',
      title: 'Low Liability Cap',
      explanation: 'Uncapped risk.',
      sourceQuote: 'Provider total aggregate liability shall not exceed $5,000 regardless of claim type.',
      pageNumber: 1,
      clauseReference: 'Section 2',
      confidence: 0.9,
      recommendation: 'Raise cap.',
      primaryModel: 'gemini-4-hydrogen',
      primaryProvider: 'gemini',
      evidenceVerified: false,
      verificationStatus: 'PRIMARY_ONLY',
      reviewStatus: 'NONE',
      includedInVerifiedScore: true,
    };

    vi.spyOn(aiGateway, 'execute')
      .mockResolvedValueOnce({
        text: JSON.stringify({
          assessments: [
            {
              findingId: 'F-103',
              agreesWithFinding: false,
              assessedSeverity: 'LOW',
              assessedCategory: 'Legal Risk',
              evidenceQuoteValid: true,
              rationale: 'Acceptable for pilot engagement.',
              severityDeltaReason: '3-tier divergence.',
            },
          ],
          additionalFindings: [],
        }),
        provider: 'groq',
        model: 'llama-3.1-8b-instant',
        latencyMs: 25,
        inputTokens: 100,
        outputTokens: 60,
        totalTokens: 160,
        executionId: db.newId(),
        parentExecutionId: 'none',
        fallbackUsed: false,
        retryCount: 0,
      })
      .mockResolvedValueOnce({
        text: JSON.stringify({
          resolutions: [
            {
              findingId: 'F-103',
              recommendedSeverity: 'HIGH',
              assessedCategory: 'Legal Risk',
              supportsPrimary: true,
              supportsSecondary: false,
              resolutionSummary: 'Cap of $5,000 is materially below standard commercial coverage.',
              requiresHumanEscalation: true,
            },
          ],
        }),
        provider: 'openrouter',
        model: 'openai/gpt-4o-mini',
        latencyMs: 30,
        inputTokens: 110,
        outputTokens: 60,
        totalTokens: 170,
        executionId: db.newId(),
        parentExecutionId: 'none',
        fallbackUsed: false,
        retryCount: 0,
      });

    const out = await VerificationEngine.verifyFindings({
      userId: 'u1',
      analysisId: 'an-3',
      documentId: doc.id,
      workflowId: 'wf-3',
      fullText: doc.extractedText,
      pages: doc.pages,
      findings: [finding],
      primaryProvider: 'gemini',
      primaryModel: 'gemini-4-hydrogen',
      verifierProvider: 'groq',
      verifierModel: 'llama-3.1-8b-instant',
      adjudicatorProvider: 'openrouter',
      adjudicatorModel: 'openai/gpt-4o-mini',
    });

    expect(out.updatedFindings[0].verificationStatus).toBe('DISAGREEMENT');
    expect(out.updatedFindings[0].includedInVerifiedScore).toBe(false);
    expect(out.disagreements).toHaveLength(1);
    expect(out.disagreements[0].thirdModelOutput?.provider).toBe('openrouter');
    expect(out.disagreements[0].resolutionStatus).toBe('RECHECKED');
  });

  it('Scenario 15: Evidence mismatch & unsupported hallucinated quotes are flagged and excluded from verified score', async () => {
    const doc = buildTestDoc('u1', SAMPLE_CONTRACT);
    const findings: RiskFinding[] = [
      {
        findingId: 'F-FAKE',
        category: 'Financial Risk',
        severity: 'CRITICAL',
        title: 'Invented Penalty',
        explanation: 'Not in doc',
        sourceQuote: 'Customer owes $9,999,999 liquidated damages immediately.',
        pageNumber: 1,
        clauseReference: 'Section 99',
        confidence: 0.8,
        recommendation: 'Remove',
        primaryModel: 'gemini-4-hydrogen',
        primaryProvider: 'gemini',
        evidenceVerified: false,
        verificationStatus: 'PRIMARY_ONLY',
        reviewStatus: 'NONE',
        includedInVerifiedScore: true,
      },
      {
        findingId: 'F-MISMATCH',
        category: 'Contractual Risk',
        severity: 'HIGH',
        title: 'Misread Confidentiality',
        explanation: 'Quote does not support claim',
        sourceQuote: 'Each party shall protect Confidential Information with reasonable care for five (5) years.',
        pageNumber: 1,
        clauseReference: 'Section 1',
        confidence: 0.85,
        recommendation: 'Adjust',
        primaryModel: 'gemini-4-hydrogen',
        primaryProvider: 'gemini',
        evidenceVerified: false,
        verificationStatus: 'PRIMARY_ONLY',
        reviewStatus: 'NONE',
        includedInVerifiedScore: true,
      },
    ];

    vi.spyOn(aiGateway, 'execute').mockResolvedValueOnce({
      text: JSON.stringify({
        assessments: [
          { findingId: 'F-FAKE', agreesWithFinding: false, assessedSeverity: 'LOW', evidenceQuoteValid: false, rationale: 'No such clause.' },
          { findingId: 'F-MISMATCH', agreesWithFinding: false, assessedSeverity: 'LOW', evidenceQuoteValid: false, rationale: 'Quote states standard mutual NDA.' },
        ],
        additionalFindings: [],
      }),
      provider: 'groq',
      model: 'llama-3.1-8b-instant',
      latencyMs: 20,
      inputTokens: 100,
      outputTokens: 60,
      totalTokens: 160,
      executionId: db.newId(),
      parentExecutionId: 'none',
      fallbackUsed: false,
      retryCount: 0,
    });

    const out = await VerificationEngine.verifyFindings({
      userId: 'u1',
      analysisId: 'an-4',
      documentId: doc.id,
      workflowId: 'wf-4',
      fullText: doc.extractedText,
      pages: doc.pages,
      findings,
      primaryProvider: 'gemini',
      primaryModel: 'gemini-4-hydrogen',
      verifierProvider: 'groq',
      verifierModel: 'llama-3.1-8b-instant',
      adjudicatorProvider: null,
      adjudicatorModel: null,
    });

    expect(out.updatedFindings.find((f) => f.findingId === 'F-FAKE')?.verificationStatus).toBe('UNSUPPORTED');
    expect(out.updatedFindings.find((f) => f.findingId === 'F-MISMATCH')?.verificationStatus).toBe('EVIDENCE_MISMATCH');
    expect(out.updatedFindings.every((f) => !f.includedInVerifiedScore)).toBe(true);
  });

  it('Scenario 16, 17 & 18: 3rd-model recheck API, unresolved escalation, human resolution & separation of duties', async () => {
    const ownerRes = await request(app).post('/api/auth/register').send({
      name: 'Doc Owner',
      email: 'owner2@contractguard.test',
      password: 'Password123',
    });
    const ownerToken = ownerRes.body.token;
    const ownerId = ownerRes.body.user.id;

    const reviewerRes = await request(app).post('/api/auth/register').send({
      name: 'Peer Reviewer',
      email: 'reviewer2@contractguard.test',
      password: 'Password123',
    });
    await db.updateById('users', reviewerRes.body.user.id, { role: 'LEGAL_REVIEWER' });
    const adminToken = reviewerRes.body.token;

    const doc = await db.insert('documents', buildTestDoc(ownerId, SAMPLE_CONTRACT));
    const finding: RiskFinding = {
      findingId: 'F-DISPUTED',
      category: 'Legal Risk',
      severity: 'CRITICAL',
      title: 'Liability Cap Dispute',
      explanation: 'Primary flags critical risk.',
      sourceQuote: 'Provider total aggregate liability shall not exceed $5,000 regardless of claim type.',
      pageNumber: 1,
      clauseReference: 'Section 2',
      confidence: 0.9,
      recommendation: 'Raise cap to 12M fees.',
      primaryModel: 'gemini-4-hydrogen',
      primaryProvider: 'gemini',
      verifierModel: 'llama-3.1-8b-instant',
      verifierProvider: 'groq',
      verifierSeverity: 'MEDIUM',
      verifierCategory: 'Legal Risk',
      verifierExplanation: 'Secondary flags medium risk.',
      verifierRecommendation: 'Add insurance carve-out.',
      evidenceVerified: true,
      verificationStatus: 'DISAGREEMENT',
      reviewStatus: 'PENDING_REVIEW',
      includedInVerifiedScore: false,
    };

    const analysis = await db.insert('analyses', {
      documentId: doc.id,
      ownerId,
      workflowId: db.newId(),
      status: 'COMPLETED',
      routingPolicy: 'balanced',
      selectionMode: 'auto',
      primaryProvider: 'gemini',
      primaryModel: 'gemini-4-hydrogen',
      verifierProvider: 'groq',
      verifierModel: 'llama-3.1-8b-instant',
      adjudicatorProvider: null,
      adjudicatorModel: null,
      independentVerificationAvailable: true,
      verificationNotice: 'Cross-provider check done.',
      legalDisclaimer: 'AI agreement does not guarantee legal correctness.',
      extractedMetadata: null,
      clauses: [],
      findings: [finding],
      obligations: [],
      missingClauses: [],
      riskScoring: computeDeterministicRiskScore([finding]),
      chunkProgress: { totalChunks: 1, completedChunks: 1, failedChunks: 0, remainingChunks: 0, partialStatus: 'COMPLETE' },
    });

    await VerificationEngine.persistDisagreements({ analysisId: analysis.id, documentId: doc.id, findings: [finding] });

    // Scenario 16: 3rd-model recheck
    vi.spyOn(aiGateway, 'execute').mockResolvedValueOnce({
      text: JSON.stringify({
        resolutions: [
          {
            findingId: 'F-DISPUTED',
            recommendedSeverity: 'HIGH',
            assessedCategory: 'Legal Risk',
            supportsPrimary: true,
            supportsSecondary: false,
            resolutionSummary: 'Third model confirms HIGH exposure due to $5,000 cap.',
            requiresHumanEscalation: true,
          },
        ],
      }),
      provider: 'openrouter',
      model: 'openai/gpt-4o-mini',
      latencyMs: 35,
      inputTokens: 120,
      outputTokens: 60,
      totalTokens: 180,
      executionId: db.newId(),
      parentExecutionId: 'none',
      fallbackUsed: false,
      retryCount: 0,
    });

    const recheckRes = await request(app)
      .post('/api/verification/F-DISPUTED/recheck')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ analysisId: analysis.id });
    expect(recheckRes.status).toBe(200);
    expect(recheckRes.body.disagreement.resolutionStatus).toBe('RECHECKED');
    expect(recheckRes.body.disagreement.thirdModelOutput.provider).toBe('openrouter');

    // Scenario 17: Mark unresolved & escalate
    const unresolvedRes = await request(app)
      .post('/api/verification/F-DISPUTED/resolve')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        analysisId: analysis.id,
        action: 'MARK_UNRESOLVED',
        notes: 'Needs GC input before closing.',
        humanConfirmed: true,
      });
    expect(unresolvedRes.status).toBe(200);
    expect(unresolvedRes.body.disagreement.resolutionStatus).toBe('UNRESOLVED');

    // Separation of duties: Owner cannot APPROVE_PRIMARY
    const selfApprove = await request(app)
      .post('/api/verification/F-DISPUTED/resolve')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        analysisId: analysis.id,
        action: 'APPROVE_PRIMARY',
        notes: 'Trying to self-approve',
        humanConfirmed: true,
      });
    expect(selfApprove.status).toBe(403);

    // Scenario 18: Admin reviewer executes MODIFY_FINAL
    const modifyRes = await request(app)
      .post('/api/verification/F-DISPUTED/resolve')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        analysisId: analysis.id,
        action: 'MODIFY_FINAL',
        finalSeverity: 'HIGH',
        finalExplanation: 'Adjusted after 3rd-model check and legal precedent.',
        notes: 'Adopted HIGH severity with insurance carve-out.',
        humanConfirmed: true,
      });
    expect(modifyRes.status).toBe(200);
    expect(modifyRes.body.disagreement.resolutionStatus).toBe('MODIFIED');
    expect(modifyRes.body.analysis.findings[0].severity).toBe('HIGH');
    expect(modifyRes.body.analysis.riskScoring.verifiedRiskScore).toBe(15);

    // Review endpoint returns priority, assignedReviewer, and disagreement record
    const reviewQueueRes = await request(app)
      .get('/api/review')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(reviewQueueRes.status).toBe(200);
    expect(reviewQueueRes.body.queue[0].disagreement).toBeTruthy();
    expect(reviewQueueRes.body.queue[0].priority).toBeDefined();
    expect(reviewQueueRes.body.queue[0].assignedReviewer).toBeDefined();
  });

  it('Scenario 19: Verifier provider failure degrades gracefully to deterministic quote verification', async () => {
    const doc = buildTestDoc('u1', SAMPLE_CONTRACT);
    const finding: RiskFinding = {
      findingId: 'F-201',
      category: 'Legal Risk',
      severity: 'HIGH',
      title: 'Liability Cap',
      explanation: 'Low cap.',
      sourceQuote: 'Provider total aggregate liability shall not exceed $5,000 regardless of claim type.',
      pageNumber: 1,
      clauseReference: 'Section 2',
      confidence: 0.9,
      recommendation: 'Raise cap.',
      primaryModel: 'gemini-4-hydrogen',
      primaryProvider: 'gemini',
      evidenceVerified: false,
      verificationStatus: 'PRIMARY_ONLY',
      reviewStatus: 'NONE',
      includedInVerifiedScore: true,
    };

    vi.spyOn(aiGateway, 'execute').mockRejectedValueOnce(new Error('Groq service unavailable'));

    const out = await VerificationEngine.verifyFindings({
      userId: 'u1',
      analysisId: 'an-fail',
      documentId: doc.id,
      workflowId: 'wf-fail',
      fullText: doc.extractedText,
      pages: doc.pages,
      findings: [finding],
      primaryProvider: 'gemini',
      primaryModel: 'gemini-4-hydrogen',
      verifierProvider: 'groq',
      verifierModel: 'llama-3.1-8b-instant',
      adjudicatorProvider: null,
      adjudicatorModel: null,
    });

    expect(out.verificationRecord.independentVerificationAvailable).toBe(false);
    expect(out.verificationRecord.notice).toContain('could not complete');
    expect(out.updatedFindings[0].evidenceVerified).toBe(true);
    expect(out.updatedFindings[0].verificationStatus).toBe('PRIMARY_ONLY');
  });

  it('Scenario 20: Privacy policy masks PII in ContextManager and selects self-hosted Ollama when reachable', async () => {
    const user = buildTestUser();
    const piiContract =
      'EMPLOYMENT AGREEMENT\nEmployee SSN: 123-45-6789\nContact Email: jane.doe@example.com\nBase salary is $150,000.';
    const doc = buildTestDoc(user.id, piiContract);
    const tasks = TaskDecomposer.decompose({ document: doc, routingPolicy: 'privacy_optimized', executionPattern: 'combined' });
    const ctx = makeBaseContext(doc, user, tasks);
    ctx.routingPolicy = 'privacy_optimized';

    const scoped = ContextManager.buildStageContext({ stageId: 'clause_extraction', ctx });
    expect(scoped.privacyRedacted).toBe(true);
    expect(scoped.scopedText).not.toContain('123-45-6789');
    expect(scoped.scopedText).not.toContain('jane.doe@example.com');
    expect(scoped.scopedText).toContain('[REDACTED_SSN]');
    expect(scoped.scopedText).toContain('[REDACTED_EMAIL]');

    const models = await ModelRegistry.listModels(
      { gemini: true, groq: true, openrouter: false, ollama: true },
      { ollama: 'READY' }
    );
    const selection = ModelRouter.selectModels({
      models,
      policy: 'privacy_optimized',
      mode: 'auto',
      estimatedInputTokens: 500,
    });
    expect(selection.primary?.provider).toBe('ollama');
  });

  it('Regression: /api/dashboard filters by range=30d|90d|all and excludes eval_ executions from recentActivity & failedExecutions', async () => {
    const reg = await request(app).post('/api/auth/register').send({
      name: 'Dashboard Tester',
      email: 'dash@contractguard.test',
      password: 'Password123',
    });
    const token = reg.body.token;
    const userId = reg.body.user.id;

    const oldDate = new Date(Date.now() - 120 * 24 * 60 * 60 * 1000).toISOString();
    const docRecent = await db.insert('documents', buildTestDoc(userId, SAMPLE_CONTRACT, 'recent.txt'));
    const docOld = await db.insert('documents', {
      ...buildTestDoc(userId, SAMPLE_CONTRACT, 'old.txt'),
      createdAt: oldDate,
    });

    await db.insert('analyses', {
      documentId: docRecent.id,
      ownerId: userId,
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
      verificationNotice: 'Single model',
      legalDisclaimer: 'Disclaimer',
      extractedMetadata: null,
      clauses: [],
      findings: [],
      obligations: [],
      missingClauses: [],
      riskScoring: computeDeterministicRiskScore([]),
      chunkProgress: { totalChunks: 1, completedChunks: 1, failedChunks: 0, remainingChunks: 0, partialStatus: 'COMPLETE' },
    });

    await db.insert('analyses', {
      documentId: docOld.id,
      ownerId: userId,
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
      verificationNotice: 'Single model',
      legalDisclaimer: 'Disclaimer',
      extractedMetadata: null,
      clauses: [],
      findings: [],
      obligations: [],
      missingClauses: [],
      riskScoring: computeDeterministicRiskScore([]),
      chunkProgress: { totalChunks: 1, completedChunks: 1, failedChunks: 0, remainingChunks: 0, partialStatus: 'COMPLETE' },
      createdAt: oldDate,
    });

    // Failed eval execution must NOT appear in dashboard recentActivity or failedExecutions
    await db.insert('executions', {
      provider: 'groq',
      model: 'llama-3.1-8b-instant',
      operation: 'eval_test_7_fallback',
      role: 'EVAL',
      isEvaluation: true,
      status: 'FAILED',
      latencyMs: 100,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      estimatedCostUsd: 0,
      retryCount: 0,
    });

    const dash30 = await request(app)
      .get('/api/dashboard?range=30d')
      .set('Authorization', `Bearer ${token}`);
    expect(dash30.status).toBe(200);
    expect(dash30.body.metrics.totalUploadedContracts).toBe(1);
    expect(dash30.body.metrics.totalContractsAnalyzed).toBe(1);
    expect(dash30.body.recentActivity.some((e: any) => String(e.operation).startsWith('eval_'))).toBe(false);

    const dashAll = await request(app)
      .get('/api/dashboard?range=all')
      .set('Authorization', `Bearer ${token}`);
    expect(dashAll.status).toBe(200);
    expect(dashAll.body.metrics.totalUploadedContracts).toBe(2);
    expect(dashAll.body.metrics.totalContractsAnalyzed).toBe(2);
  });
});
