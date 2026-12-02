import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createExpressApp } from '../../backend/src/app.ts';
import { aiGateway } from '../../backend/src/ai/gateway/AIGateway.ts';
import { CombinedExecutor } from '../../backend/src/ai/orchestration/CombinedExecutor.ts';
import { OrchestrationEngine } from '../../backend/src/ai/orchestration/OrchestrationEngine.ts';
import { DecomposedTask, OrchestrationContext } from '../../backend/src/ai/orchestration/WorkflowTypes.ts';
import { db } from '../../backend/src/db/store.ts';
import {
  AnalysisStreamEvent,
  DocumentRecord,
  OrchestrationNodeRecord,
  UserDTO,
} from '../../shared/types.ts';

function buildTestUser(overrides: Partial<UserDTO> = {}): UserDTO {
  const now = new Date().toISOString();
  return {
    id: overrides.id || db.newId(),
    name: overrides.name || 'Stream Tester',
    email: overrides.email || 'stream@contractguard.test',
    role: overrides.role || 'USER',
    themePreference: 'light',
    notificationsEnabled: true,
    defaultRoutingPolicy: 'balanced',
    defaultAiMode: 'auto',
    monthlyBudgetUsd: 50,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function buildMultiChunkDoc(ownerId: string, chunkCount = 4): DocumentRecord {
  const now = new Date().toISOString();
  const sections: string[] = [];
  const chunks: DocumentRecord['chunks'] = [];
  let offset = 0;

  for (let i = 0; i < chunkCount; i++) {
    const clause =
      `Section ${i + 1}. Clause ${i + 1} Obligations. ` +
      `Provider liability for Section ${i + 1} is capped at $${(i + 1) * 1000} and Customer shall pay within 30 days.\n`;
    sections.push(clause);
    chunks.push({
      chunkIndex: i,
      heading: `Section ${i + 1}`,
      pageStart: 1,
      pageEnd: 1,
      startOffset: offset,
      endOffset: offset + clause.length,
      tokenEstimate: 120,
      text: clause,
    });
    offset += clause.length;
  }

  const text = sections.join('');
  return {
    id: db.newId(),
    ownerId,
    ownerName: 'Stream Tester',
    originalName: 'multi_chunk_msa.txt',
    storedName: 'multi_chunk_msa.txt',
    mimeType: 'text/plain',
    extension: 'txt',
    sizeBytes: Buffer.byteLength(text, 'utf-8'),
    sha256: 'b'.repeat(64),
    category: 'MSA',
    pageCount: 1,
    wordCount: text.split(/\s+/).filter(Boolean).length,
    extractedText: text,
    pages: [{ pageNumber: 1, startOffset: 0, endOffset: text.length, text }],
    chunks,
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
    adjudicatorProvider: null,
    adjudicatorModel: null,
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

function parseSseFrames(body: string): Array<{ event: string; data: AnalysisStreamEvent }> {
  const frames: Array<{ event: string; data: AnalysisStreamEvent }> = [];
  for (const rawFrame of body.split(/\r?\n\r?\n/)) {
    const trimmed = rawFrame.trim();
    if (!trimmed) continue;
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const line of trimmed.split(/\r?\n/)) {
      if (line.startsWith(':')) continue;
      if (line.startsWith('event:')) eventName = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
    }
    if (dataLines.length === 0) continue;
    frames.push({
      event: eventName,
      data: JSON.parse(dataLines.join('\n')) as AnalysisStreamEvent,
    });
  }
  return frames;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('Concurrent DAG Orchestration & SSE Streaming', () => {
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
    delete process.env.OPENROUTER_API_KEY;
    delete process.env.OLLAMA_BASE_URL;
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

  it('CombinedExecutor schedules independent branches concurrently and starts downstream tasks without waiting for slower unrelated siblings', async () => {
    const user = buildTestUser();
    const doc = buildMultiChunkDoc(user.id, 1);
    const noRetry = {
      maxRetries: 0,
      baseDelayMs: 0,
      maxDelayMs: 0,
      retryOnTimeout: false,
      retryOnRateLimit: false,
      retryOnValidationError: false,
    };

    const tasks: DecomposedTask[] = [
      { stageId: 'gate', stageType: 'CLARIFICATION_GATE', label: 'Gate', executionType: 'conditional', dependencies: [], requiredModelRole: 'DETERMINISTIC', timeoutMs: 5000, retryPolicy: noRetry, privacySensitive: false },
      { stageId: 'contract_classification', stageType: 'CONTRACT_CLASSIFICATION', label: 'Slow Classification', executionType: 'parallel', parallelGroup: 'fanout', dependencies: ['gate'], requiredModelRole: 'LIGHTWEIGHT', timeoutMs: 5000, retryPolicy: noRetry, privacySensitive: false },
      { stageId: 'clause_extraction', stageType: 'CLAUSE_EXTRACTION', label: 'Fast Extraction', executionType: 'parallel', parallelGroup: 'fanout', dependencies: ['gate'], requiredModelRole: 'PRIMARY', timeoutMs: 5000, retryPolicy: noRetry, privacySensitive: false },
      { stageId: 'obligation_extraction', stageType: 'OBLIGATION_EXTRACTION', label: 'Obligations', executionType: 'parallel', parallelGroup: 'fanout', dependencies: ['clause_extraction'], requiredModelRole: 'LIGHTWEIGHT', timeoutMs: 5000, retryPolicy: noRetry, privacySensitive: false },
      { stageId: 'persistence_audit', stageType: 'PERSISTENCE_AUDIT', label: 'Persist', executionType: 'sequential', dependencies: ['obligation_extraction'], softDependencies: ['contract_classification'], requiredModelRole: 'DETERMINISTIC', timeoutMs: 5000, retryPolicy: noRetry, privacySensitive: false },
    ];

    const ctx = makeBaseContext(doc, user, tasks);
    let currentInFlight = 0;
    let maxInFlight = 0;
    let classificationDoneAt = 0;
    let obligationStartAt = 0;
    let persistStartAt = 0;

    const track = async <T>(fn: () => Promise<T>): Promise<T> => {
      currentInFlight += 1;
      maxInFlight = Math.max(maxInFlight, currentInFlight);
      try {
        return await fn();
      } finally {
        currentInFlight -= 1;
      }
    };

    const res = await CombinedExecutor.runPlan({
      tasks,
      ctx,
      concurrencyLimit: 4,
      runners: {
        gate: async () => ({ stageId: 'gate', status: 'COMPLETED', retryCount: 0, durationMs: 1, validationStatus: 'VALID' }),
        contract_classification: async () =>
          track(async () => {
            await sleep(75);
            classificationDoneAt = Date.now();
            return { stageId: 'contract_classification', status: 'COMPLETED', retryCount: 0, durationMs: 75, validationStatus: 'VALID' };
          }),
        clause_extraction: async () =>
          track(async () => {
            await sleep(10);
            return { stageId: 'clause_extraction', status: 'COMPLETED', retryCount: 0, durationMs: 10, validationStatus: 'VALID' };
          }),
        obligation_extraction: async () =>
          track(async () => {
            obligationStartAt = Date.now();
            await sleep(10);
            return { stageId: 'obligation_extraction', status: 'COMPLETED', retryCount: 0, durationMs: 10, validationStatus: 'VALID' };
          }),
        persistence_audit: async () => {
          persistStartAt = Date.now();
          return { stageId: 'persistence_audit', status: 'COMPLETED', retryCount: 0, durationMs: 1, validationStatus: 'VALID' };
        },
      },
    });

    expect(res.haltedEarly).toBe(false);
    expect(maxInFlight).toBeGreaterThanOrEqual(2);
    // obligation_extraction starts immediately after clause_extraction, before slow contract_classification finishes
    expect(obligationStartAt).toBeLessThan(classificationDoneAt);
    // persistence_audit waits for soft dependency contract_classification to settle
    expect(persistStartAt).toBeGreaterThanOrEqual(classificationDoneAt);
  });

  it('CombinedExecutor cascades SKIPPED cleanly across dependent nodes when a hard dependency fails', async () => {
    const user = buildTestUser();
    const doc = buildMultiChunkDoc(user.id, 1);
    const noRetry = {
      maxRetries: 0,
      baseDelayMs: 0,
      maxDelayMs: 0,
      retryOnTimeout: false,
      retryOnRateLimit: false,
      retryOnValidationError: false,
    };

    const tasks: DecomposedTask[] = [
      { stageId: 'gate', stageType: 'CLARIFICATION_GATE', label: 'Gate', executionType: 'conditional', dependencies: [], requiredModelRole: 'DETERMINISTIC', timeoutMs: 5000, retryPolicy: noRetry, privacySensitive: false },
      { stageId: 'clause_extraction', stageType: 'CLAUSE_EXTRACTION', label: 'Extract', executionType: 'parallel', parallelGroup: 'fanout', dependencies: ['gate'], requiredModelRole: 'PRIMARY', timeoutMs: 5000, retryPolicy: noRetry, privacySensitive: false },
      { stageId: 'risk_analysis', stageType: 'RISK_ANALYSIS', label: 'Risk', executionType: 'sequential', dependencies: ['clause_extraction'], requiredModelRole: 'DETERMINISTIC', timeoutMs: 5000, retryPolicy: noRetry, privacySensitive: false },
      { stageId: 'persistence_audit', stageType: 'PERSISTENCE_AUDIT', label: 'Persist', executionType: 'sequential', dependencies: ['risk_analysis'], requiredModelRole: 'DETERMINISTIC', timeoutMs: 5000, retryPolicy: noRetry, privacySensitive: false },
    ];
    const ctx = makeBaseContext(doc, user, tasks);
    const nodeUpdates: OrchestrationNodeRecord[] = [];

    const res = await CombinedExecutor.runPlan({
      tasks,
      ctx,
      concurrencyLimit: 4,
      onNodeUpdate: async (node) => {
        await sleep(5);
        nodeUpdates.push({ ...node });
      },
      runners: {
        gate: async () => ({ stageId: 'gate', status: 'COMPLETED', retryCount: 0, durationMs: 1, validationStatus: 'VALID' }),
        clause_extraction: async () => ({
          stageId: 'clause_extraction',
          status: 'FAILED',
          retryCount: 0,
          durationMs: 5,
          validationStatus: 'FAILED',
          errorDetails: 'All chunks failed',
        }),
        risk_analysis: async () => {
          throw new Error('Should not run');
        },
        persistence_audit: async () => {
          throw new Error('Should not run');
        },
      },
    });

    expect(res.haltedEarly).toBe(true);
    expect(res.haltStatus).toBe('FAILED');
    expect(res.outputs.find((o) => o.stageId === 'risk_analysis')?.status).toBe('SKIPPED');
    expect(res.outputs.find((o) => o.stageId === 'persistence_audit')?.status).toBe('SKIPPED');
    expect(nodeUpdates.filter((n) => n.stageId === 'risk_analysis' && n.status === 'SKIPPED')).toHaveLength(1);
  });

  it('OrchestrationEngine processes 4+ document chunks concurrently, preserves deterministic chunk ordering, and emits live stream events', async () => {
    const user = await db.insert('users', {
      name: 'Chunk Concurrency User',
      email: 'chunks@contractguard.test',
      passwordHash: 'hash',
      role: 'USER',
      themePreference: 'light',
      notificationsEnabled: true,
      defaultRoutingPolicy: 'balanced',
      defaultAiMode: 'auto',
      monthlyBudgetUsd: 50,
    });
    const doc = await db.insert('documents', buildMultiChunkDoc(user.id, 4));

    vi.spyOn(aiGateway, 'getRoutingHealthMap').mockResolvedValue({
      gemini: 'READY',
      groq: 'READY',
      openrouter: 'NOT_CONFIGURED',
      ollama: 'NOT_CONFIGURED',
    });

    let activeChunkCalls = 0;
    let peakChunkConcurrency = 0;
    const streamEvents: AnalysisStreamEvent[] = [];

    vi.spyOn(aiGateway, 'execute').mockImplementation(async (req) => {
      if (req.operation === 'completeness_screening') {
        return {
          executionId: db.newId(),
          retryCount: 0,
          provider: 'groq',
          model: 'llama-3.1-8b-instant',
          text: JSON.stringify({ isIncomplete: false, missingTerms: [], confidence: 0.95, reason: 'Complete' }),
          inputTokens: 40,
          outputTokens: 20,
          totalTokens: 60,
          latencyMs: 5,
          fallbackUsed: false,
          finishReason: 'stop',
        };
      }
      if (req.operation === 'contract_classification') {
        await sleep(30);
        return {
          executionId: db.newId(),
          retryCount: 0,
          provider: 'groq',
          model: 'llama-3.1-8b-instant',
          text: JSON.stringify({
            metadata: {
              contractTitle: 'Multi-Chunk MSA',
              contractType: 'MSA',
              parties: ['Provider Corp', 'Customer Inc'],
              effectiveDate: '2026-01-01',
              expirationDate: '2027-01-01',
              financialTerms: ['$1,000 - $4,000'],
              paymentTerms: 'Net 30',
              jurisdiction: 'New York',
              terminationConditions: '30 days notice',
            },
            documentCompleteness: 'COMPLETE',
            missingEssentialTerms: [],
          }),
          inputTokens: 50,
          outputTokens: 40,
          totalTokens: 90,
          latencyMs: 30,
          fallbackUsed: false,
          finishReason: 'stop',
        };
      }
      if (req.operation.startsWith('contract_chunk_')) {
        const chunkNum = Number(req.operation.replace('contract_chunk_', ''));
        activeChunkCalls += 1;
        peakChunkConcurrency = Math.max(peakChunkConcurrency, activeChunkCalls);
        // Deliberately finish higher chunk indices faster to verify deterministic ordering
        await sleep((5 - chunkNum) * 15);
        activeChunkCalls -= 1;

        req.onToken?.('{"clauses":', { provider: 'gemini', model: 'gemini-4-hydrogen' });
        req.onToken?.(`[{"title":"Clause ${chunkNum}"}]}`, { provider: 'gemini', model: 'gemini-4-hydrogen' });

        const quote = `Provider liability for Section ${chunkNum} is capped at $${chunkNum * 1000} and Customer shall pay within 30 days.`;
        return {
          executionId: db.newId(),
          retryCount: 0,
          provider: 'gemini',
          model: 'gemini-4-hydrogen',
          text: JSON.stringify({
            clauses: [
              {
                clauseId: `C-${chunkNum}`,
                title: `Clause ${chunkNum} Obligations`,
                clauseType: 'Liability',
                sectionRef: `Section ${chunkNum}`,
                pageNumber: 1,
                summary: `Summary for section ${chunkNum}`,
                sourceQuote: quote,
              },
            ],
            findings: [
              {
                findingId: `F-${chunkNum}`,
                category: 'Legal Risk',
                severity: 'MEDIUM',
                title: `Cap ${chunkNum}`,
                explanation: `Liability cap in section ${chunkNum}`,
                sourceQuote: quote,
                pageNumber: 1,
                clauseReference: `Section ${chunkNum}`,
                confidence: 0.9,
                recommendation: 'Increase liability cap.',
              },
            ],
            obligations: [],
            missingClauses: [],
          }),
          inputTokens: 80,
          outputTokens: 70,
          totalTokens: 150,
          latencyMs: 25,
          fallbackUsed: false,
          finishReason: 'stop',
        };
      }
      if (req.operation === 'obligation_extraction') {
        return {
          executionId: db.newId(),
          retryCount: 0,
          provider: 'groq',
          model: 'llama-3.1-8b-instant',
          text: JSON.stringify({
            obligations: [
              {
                obligationId: 'OB-1',
                party: 'Customer',
                description: 'Pay invoices within 30 days',
                dueDateOrCadence: '30 days',
                clauseReference: 'Section 1',
                sourceQuote: 'Customer shall pay within 30 days.',
                priority: 'MEDIUM',
              },
            ],
          }),
          inputTokens: 40,
          outputTokens: 30,
          totalTokens: 70,
          latencyMs: 10,
          fallbackUsed: false,
          finishReason: 'stop',
        };
      }
      if (req.operation === 'missing_clause_detection') {
        return {
          executionId: db.newId(),
          retryCount: 0,
          provider: 'groq',
          model: 'llama-3.1-8b-instant',
          text: JSON.stringify({ missingClauses: [] }),
          inputTokens: 40,
          outputTokens: 20,
          totalTokens: 60,
          latencyMs: 10,
          fallbackUsed: false,
          finishReason: 'stop',
        };
      }
      // independent_verification
      return {
        executionId: db.newId(),
        retryCount: 0,
        provider: 'groq',
        model: 'llama-3.1-8b-instant',
        text: JSON.stringify({
          assessments: [1, 2, 3, 4].map((n) => ({
            findingId: `F-${n}`,
            agreesWithFinding: true,
            assessedSeverity: 'MEDIUM',
            evidenceQuoteValid: true,
            rationale: 'Confirmed',
          })),
          additionalFindings: [],
        }),
        inputTokens: 60,
        outputTokens: 50,
        totalTokens: 110,
        latencyMs: 15,
        fallbackUsed: false,
        finishReason: 'stop',
      };
    });

    const result = await OrchestrationEngine.startAnalysis({
      user,
      document: doc,
      routingPolicy: 'balanced',
      selectionMode: 'auto',
      executionPattern: 'combined',
      skipClarification: true,
      streamTokens: true,
      onStreamEvent: (evt) => {
        streamEvents.push(evt);
      },
    });

    expect(result.analysis.status).toBe('COMPLETED');
    expect(peakChunkConcurrency).toBeGreaterThanOrEqual(3);
    expect(result.analysis.clauses.map((c) => c.title)).toEqual([
      'Clause 1 Obligations',
      'Clause 2 Obligations',
      'Clause 3 Obligations',
      'Clause 4 Obligations',
    ]);
    expect(streamEvents.some((e) => e.type === 'workflow_started')).toBe(true);
    expect(streamEvents.filter((e) => e.type === 'chunk_progress')).toHaveLength(4);
    expect(streamEvents.filter((e) => e.type === 'partial_findings').length).toBeGreaterThanOrEqual(4);
    expect(streamEvents.some((e) => e.type === 'token_delta')).toBe(true);
    expect(streamEvents[streamEvents.length - 1].type).toBe('completed');
  });

  it('POST /api/analysis/stream enforces auth/ownership and streams ordered SSE workflow, chunk, token, and completed events', async () => {
    const regOwner = await request(app).post('/api/auth/register').send({
      name: 'Owner User',
      email: 'owner.stream@contractguard.test',
      password: 'Password123',
    });
    const ownerToken = regOwner.body.token as string;
    const ownerId = regOwner.body.user.id as string;

    const regOther = await request(app).post('/api/auth/register').send({
      name: 'Other User',
      email: 'other.stream@contractguard.test',
      password: 'Password123',
    });
    const otherToken = regOther.body.token as string;

    const doc = await db.insert('documents', buildMultiChunkDoc(ownerId, 2));

    // Unauthenticated rejected
    const unauthRes = await request(app)
      .post('/api/analysis/stream')
      .send({ documentId: doc.id });
    expect(unauthRes.status).toBe(401);

    // Cross-user access rejected
    const forbiddenRes = await request(app)
      .post('/api/analysis/stream')
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ documentId: doc.id });
    expect(forbiddenRes.status).toBe(403);

    vi.spyOn(aiGateway, 'getRoutingHealthMap').mockResolvedValue({
      gemini: 'READY',
      groq: 'READY',
      openrouter: 'NOT_CONFIGURED',
      ollama: 'NOT_CONFIGURED',
    });
    vi.spyOn(aiGateway, 'execute').mockImplementation(async (req) => {
      if (req.operation === 'completeness_screening') {
        return {
          executionId: db.newId(),
          retryCount: 0,
          provider: 'groq',
          model: 'llama-3.1-8b-instant',
          text: JSON.stringify({ isIncomplete: false, missingTerms: [], confidence: 0.95, reason: 'Complete' }),
          inputTokens: 20,
          outputTokens: 10,
          totalTokens: 30,
          latencyMs: 5,
          fallbackUsed: false,
          finishReason: 'stop',
        };
      }
      if (req.operation === 'contract_classification') {
        return {
          executionId: db.newId(),
          retryCount: 0,
          provider: 'groq',
          model: 'llama-3.1-8b-instant',
          text: JSON.stringify({
            metadata: {
              contractTitle: 'MSA',
              contractType: 'MSA',
              parties: ['A', 'B'],
              effectiveDate: '2026-01-01',
              expirationDate: '2027-01-01',
              financialTerms: ['$1,000'],
              paymentTerms: 'Net 30',
              jurisdiction: 'NY',
              terminationConditions: '30d',
            },
            documentCompleteness: 'COMPLETE',
            missingEssentialTerms: [],
          }),
          inputTokens: 20,
          outputTokens: 20,
          totalTokens: 40,
          latencyMs: 5,
          fallbackUsed: false,
          finishReason: 'stop',
        };
      }
      if (req.operation.startsWith('contract_chunk_')) {
        const chunkNum = Number(req.operation.replace('contract_chunk_', ''));
        req.onToken?.(`chunk-${chunkNum}-token`, { provider: 'gemini', model: 'gemini-4-hydrogen' });
        const quote = `Provider liability for Section ${chunkNum} is capped at $${chunkNum * 1000} and Customer shall pay within 30 days.`;
        return {
          executionId: db.newId(),
          retryCount: 0,
          provider: 'gemini',
          model: 'gemini-4-hydrogen',
          text: JSON.stringify({
            clauses: [
              {
                clauseId: `C-${chunkNum}`,
                title: `Clause ${chunkNum}`,
                clauseType: 'Liability',
                sectionRef: `Section ${chunkNum}`,
                pageNumber: 1,
                summary: 'Liability summary',
                sourceQuote: quote,
              },
            ],
            findings: [],
            obligations: [],
            missingClauses: [],
          }),
          inputTokens: 30,
          outputTokens: 25,
          totalTokens: 55,
          latencyMs: 10,
          fallbackUsed: false,
          finishReason: 'stop',
        };
      }
      return {
        executionId: db.newId(),
        retryCount: 0,
        provider: 'groq',
        model: 'llama-3.1-8b-instant',
        text: JSON.stringify({ obligations: [], missingClauses: [], assessments: [], additionalFindings: [] }),
        inputTokens: 20,
        outputTokens: 10,
        totalTokens: 30,
        latencyMs: 5,
        fallbackUsed: false,
        finishReason: 'stop',
      };
    });

    const streamRes = await request(app)
      .post('/api/analysis/stream')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ documentId: doc.id, skipClarification: true });

    expect(streamRes.status).toBe(200);
    expect(streamRes.headers['content-type']).toContain('text/event-stream');

    const frames = parseSseFrames(streamRes.text);
    const eventTypes = frames.map((f) => f.event);
    expect(eventTypes[0]).toBe('workflow_started');
    expect(eventTypes).toContain('node_update');
    expect(eventTypes).toContain('chunk_progress');
    expect(eventTypes).toContain('partial_findings');
    expect(eventTypes).toContain('token_delta');
    expect(eventTypes[eventTypes.length - 1]).toBe('completed');

    const completedFrame = frames[frames.length - 1];
    expect(completedFrame.data.analysis?.status).toBe('COMPLETED');
    const analysisId = completedFrame.data.analysisId;

    // GET /api/analysis/:id/stream enforces ownership (403 for other user, SSE replay for owner)
    const getForbidden = await request(app)
      .get(`/api/analysis/${analysisId}/stream`)
      .set('Authorization', `Bearer ${otherToken}`);
    expect(getForbidden.status).toBe(403);

    const getStream = await request(app)
      .get(`/api/analysis/${analysisId}/stream`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(getStream.status).toBe(200);
    expect(getStream.headers['content-type']).toContain('text/event-stream');
    const replayFrames = parseSseFrames(getStream.text);
    expect(replayFrames.some((f) => f.event === 'completed')).toBe(true);
  });

  it('POST /api/analysis/stream emits clarification_required and POST /api/analysis/:id/clarify/stream resumes cleanly', async () => {
    const regOwner = await request(app).post('/api/auth/register').send({
      name: 'Clarify Stream User',
      email: 'clarify.stream@contractguard.test',
      password: 'Password123',
    });
    const ownerToken = regOwner.body.token as string;
    const ownerId = regOwner.body.user.id as string;

    const draftText =
      'LOAN AGREEMENT\nBetween [PARTY_A] and ____.\nLoan principal amount is [TBD]. Payment due within 30 days.';
    const draftDoc = await db.insert('documents', {
      ...buildMultiChunkDoc(ownerId, 1),
      extractedText: draftText,
      pages: [{ pageNumber: 1, startOffset: 0, endOffset: draftText.length, text: draftText }],
      chunks: [
        {
          chunkIndex: 0,
          heading: 'Loan Agreement',
          pageStart: 1,
          pageEnd: 1,
          startOffset: 0,
          endOffset: draftText.length,
          tokenEstimate: 60,
          text: draftText,
        },
      ],
    });

    vi.spyOn(aiGateway, 'getRoutingHealthMap').mockResolvedValue({
      gemini: 'READY',
      groq: 'READY',
      openrouter: 'NOT_CONFIGURED',
      ollama: 'NOT_CONFIGURED',
    });
    vi.spyOn(aiGateway, 'execute').mockImplementation(async (req) => {
      if (req.operation === 'completeness_screening') {
        return {
          executionId: db.newId(),
          retryCount: 0,
          provider: 'groq',
          model: 'llama-3.1-8b-instant',
          text: JSON.stringify({
            isIncomplete: true,
            missingTerms: ['Party names', 'Loan principal'],
            confidence: 0.92,
            reason: 'Placeholders detected',
          }),
          inputTokens: 20,
          outputTokens: 15,
          totalTokens: 35,
          latencyMs: 5,
          fallbackUsed: false,
          finishReason: 'stop',
        };
      }
      if (req.operation === 'contract_classification') {
        return {
          executionId: db.newId(),
          retryCount: 0,
          provider: 'groq',
          model: 'llama-3.1-8b-instant',
          text: JSON.stringify({
            metadata: {
              contractTitle: 'Loan Agreement',
              contractType: 'Loan Agreement',
              parties: ['Acme Lender', 'Beta Borrower'],
              effectiveDate: '2026-01-01',
              expirationDate: null,
              financialTerms: ['$50,000'],
              paymentTerms: 'Net 30',
              jurisdiction: 'NY',
              terminationConditions: null,
            },
            documentCompleteness: 'COMPLETE',
            missingEssentialTerms: [],
          }),
          inputTokens: 20,
          outputTokens: 20,
          totalTokens: 40,
          latencyMs: 5,
          fallbackUsed: false,
          finishReason: 'stop',
        };
      }
      if (req.operation.startsWith('contract_chunk_')) {
        return {
          executionId: db.newId(),
          retryCount: 0,
          provider: 'gemini',
          model: 'gemini-4-hydrogen',
          text: JSON.stringify({
            clauses: [
              {
                clauseId: 'C-1',
                title: 'Loan Payment',
                clauseType: 'Payment',
                sectionRef: 'Loan Agreement',
                pageNumber: 1,
                summary: 'Payment due in 30 days',
                sourceQuote: 'Payment due within 30 days.',
              },
            ],
            findings: [],
            obligations: [],
            missingClauses: [],
          }),
          inputTokens: 25,
          outputTokens: 25,
          totalTokens: 50,
          latencyMs: 5,
          fallbackUsed: false,
          finishReason: 'stop',
        };
      }
      return {
        executionId: db.newId(),
        retryCount: 0,
        provider: 'groq',
        model: 'llama-3.1-8b-instant',
        text: JSON.stringify({ obligations: [], missingClauses: [], assessments: [], additionalFindings: [] }),
        inputTokens: 20,
        outputTokens: 10,
        totalTokens: 30,
        latencyMs: 5,
        fallbackUsed: false,
        finishReason: 'stop',
      };
    });

    const firstStream = await request(app)
      .post('/api/analysis/stream')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ documentId: draftDoc.id });

    expect(firstStream.status).toBe(200);
    const firstFrames = parseSseFrames(firstStream.text);
    const clarifyEvent = firstFrames.find((f) => f.event === 'clarification_required');
    expect(clarifyEvent).toBeDefined();
    expect(clarifyEvent!.data.analysis?.status).toBe('AWAITING_CLARIFICATION');

    const analysisId = clarifyEvent!.data.analysisId;
    const resumeStream = await request(app)
      .post(`/api/analysis/${analysisId}/clarify/stream`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ answers: {}, proceedAnyway: true });

    expect(resumeStream.status).toBe(200);
    expect(resumeStream.headers['content-type']).toContain('text/event-stream');
    const resumeFrames = parseSseFrames(resumeStream.text);
    expect(resumeFrames[resumeFrames.length - 1].event).toBe('completed');
    expect(resumeFrames[resumeFrames.length - 1].data.analysis?.status).toBe('COMPLETED');
  });

  it('POST /api/analysis and POST /api/analysis/stream accept raw text payloads directly and reject too-short text', async () => {
    const regOwner = await request(app).post('/api/auth/register').send({
      name: 'Raw Text User',
      email: 'rawtext@contractguard.test',
      password: 'Password123',
    });
    const ownerToken = regOwner.body.token as string;

    const tooShort = await request(app)
      .post('/api/analysis')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ text: 'Too short', title: 'Short Draft' });
    expect(tooShort.status).toBe(400);

    vi.spyOn(aiGateway, 'getRoutingHealthMap').mockResolvedValue({
      gemini: 'READY',
      groq: 'READY',
      openrouter: 'NOT_CONFIGURED',
      ollama: 'NOT_CONFIGURED',
    });
    vi.spyOn(aiGateway, 'execute').mockImplementation(async (req) => {
      if (req.operation === 'completeness_screening') {
        return {
          executionId: db.newId(),
          retryCount: 0,
          provider: 'groq',
          model: 'llama-3.1-8b-instant',
          text: JSON.stringify({ isIncomplete: false, missingTerms: [], confidence: 0.95, reason: 'Complete' }),
          inputTokens: 20,
          outputTokens: 10,
          totalTokens: 30,
          latencyMs: 5,
          fallbackUsed: false,
          finishReason: 'stop',
        };
      }
      if (req.operation === 'contract_classification') {
        return {
          executionId: db.newId(),
          retryCount: 0,
          provider: 'groq',
          model: 'llama-3.1-8b-instant',
          text: JSON.stringify({
            metadata: {
              contractTitle: 'Pasted Vendor Agreement',
              contractType: 'MSA',
              parties: ['Vendor LLC', 'Client Inc'],
              effectiveDate: '2026-01-01',
              expirationDate: '2027-01-01',
              financialTerms: ['$10,000'],
              paymentTerms: 'Net 30',
              jurisdiction: 'NY',
              terminationConditions: '30 days notice',
            },
            documentCompleteness: 'COMPLETE',
            missingEssentialTerms: [],
          }),
          inputTokens: 20,
          outputTokens: 20,
          totalTokens: 40,
          latencyMs: 5,
          fallbackUsed: false,
          finishReason: 'stop',
        };
      }
      if (req.operation.startsWith('contract_chunk_')) {
        return {
          executionId: db.newId(),
          retryCount: 0,
          provider: 'gemini',
          model: 'gemini-4-hydrogen',
          text: JSON.stringify({
            clauses: [
              {
                clauseId: 'C-1',
                title: 'Payment Terms',
                clauseType: 'Payment',
                sectionRef: 'Section 1',
                pageNumber: 1,
                summary: 'Payment due within 30 days',
                sourceQuote: 'Customer shall pay all undisputed invoices within thirty (30) days.',
              },
            ],
            findings: [],
            obligations: [],
            missingClauses: [],
          }),
          inputTokens: 25,
          outputTokens: 25,
          totalTokens: 50,
          latencyMs: 5,
          fallbackUsed: false,
          finishReason: 'stop',
        };
      }
      return {
        executionId: db.newId(),
        retryCount: 0,
        provider: 'groq',
        model: 'llama-3.1-8b-instant',
        text: JSON.stringify({ obligations: [], missingClauses: [], assessments: [], additionalFindings: [] }),
        inputTokens: 20,
        outputTokens: 10,
        totalTokens: 30,
        latencyMs: 5,
        fallbackUsed: false,
        finishReason: 'stop',
      };
    });

    const jsonRes = await request(app)
      .post('/api/analysis')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        title: 'Pasted Vendor Agreement',
        category: 'MSA',
        text: 'MASTER SERVICES AGREEMENT\nSection 1. Customer shall pay all undisputed invoices within thirty (30) days.',
        skipClarification: true,
      });

    expect(jsonRes.status).toBe(201);
    expect(jsonRes.body.analysis.status).toBe('COMPLETED');
    expect(jsonRes.body.analysis.clauses).toHaveLength(1);

    const streamRes = await request(app)
      .post('/api/analysis/stream')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        title: 'Streamed Pasted Text',
        category: 'NDA',
        rawText: 'MUTUAL NDA\nSection 1. Customer shall pay all undisputed invoices within thirty (30) days.',
        skipClarification: true,
      });

    expect(streamRes.status).toBe(200);
    expect(streamRes.headers['content-type']).toContain('text/event-stream');
    const frames = parseSseFrames(streamRes.text);
    expect(frames[frames.length - 1].event).toBe('completed');
    expect(frames[frames.length - 1].data.analysis?.status).toBe('COMPLETED');
  });
});

