import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createExpressApp } from '../../backend/src/app.ts';
import { aiGateway } from '../../backend/src/ai/gateway/AIGateway.ts';
import { ModelRegistry } from '../../backend/src/ai/registry/ModelRegistry.ts';
import {
  FIXED_ROUTING_MODELS,
  ModelRouter,
} from '../../backend/src/ai/routing/ModelRouter.ts';
import { PreRoutingEngine } from '../../backend/src/ai/routing/PreRoutingEngine.ts';
import {
  getActiveGeminiModel,
  getPricingForModel,
} from '../../backend/src/ai/usage/pricingConfig.ts';
import {
  buildFieldProvenanceReport,
  convertMammothHtmlToStructuredText,
  detectDeterministicContradictions,
  detectDocumentCategory,
  detectPlaceholdersAndCompleteness,
  normalizeExtractedPageText,
  validateFileSignature,
} from '../../backend/src/analysis/DocumentProcessor.ts';
import {
  verifyObligationsAgainstDocument,
  verifyQuoteAgainstDocument,
} from '../../backend/src/analysis/EvidenceVerifier.ts';
import { computeDeterministicRiskScore } from '../../backend/src/analysis/RiskScorer.ts';
import { env } from '../../backend/src/config/env.ts';
import { db } from '../../backend/src/db/store.ts';
import { EvaluationRunner } from '../../backend/src/services/EvaluationRunner.ts';
import {
  ExtractedMetadataSchema,
  isPlaceholderText,
} from '../../shared/schemas.ts';

async function registerAndLogin(app: ReturnType<typeof createExpressApp>) {
  const email = `tester-${Date.now()}-${Math.random().toString(36).slice(2)}@contractguard.test`;
  const res = await request(app).post('/api/auth/register').send({
    name: 'Test Counsel',
    email,
    password: 'Password123!',
  });
  expect(res.status).toBe(201);
  return { token: res.body.token as string, userId: res.body.user.id as string };
}

describe('Universal Document Support, Incomplete Drafts, Contradictions & Dynamic Gemini Model', () => {
  const originalGeminiEnv = process.env.GEMINI_MODEL;
  const originalEnvObjModel = env.GEMINI_MODEL;

  beforeEach(() => {
    db.resetForTest();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalGeminiEnv === undefined) {
      delete process.env.GEMINI_MODEL;
    } else {
      process.env.GEMINI_MODEL = originalGeminiEnv;
    }
    env.GEMINI_MODEL = originalEnvObjModel;
  });

  it('dynamically resolves custom GEMINI_MODEL across routing, registry, pricing, and GET /api/routing', async () => {
    process.env.GEMINI_MODEL = 'gemini-2.5-flash';
    env.GEMINI_MODEL = 'gemini-2.5-flash';

    expect(getActiveGeminiModel()).toBe('gemini-2.5-flash');
    expect(FIXED_ROUTING_MODELS.HIGH.model).toBe('gemini-2.5-flash');
    expect(FIXED_ROUTING_MODELS.LOW.fallbackModel).toBe('gemini-2.5-flash');

    const pricing = getPricingForModel('gemini', 'gemini-2.5-flash');
    expect(pricing?.pricingKnown).toBe(true);
    expect(pricing?.inputCostPer1MTokensUsd).toBeGreaterThan(0);

    const regModels = await ModelRegistry.listModels({
      gemini: true,
      groq: true,
      openrouter: false,
      ollama: false,
    });
    const geminiReg = regModels.find((m) => m.provider === 'gemini');
    expect(geminiReg?.modelId).toBe('gemini-2.5-flash');

    const complexContract = `
      MASTER SERVICES AGREEMENT
      Unlimited liability for intellectual property indemnification, perpetual exclusivity,
      HIPAA PHI and GDPR personal data transfers, SLA 99.99% uptime credits,
      binding arbitration, automatic renewal, and Section 4 cross-references Section 8.
    `.repeat(6);
    const preRouting = await PreRoutingEngine.analyzeContract(complexContract, 'MSA');
    const selection = ModelRouter.selectModelsForLevel({
      models: regModels,
      routingLevel: 'HIGH',
      complexityScore: preRouting.complexityBreakdown.complexityScore,
      selectionExplanation: preRouting.selectionExplanation,
      estimatedInputTokens: preRouting.tokens.estimatedInputTokens,
      expectedOutputTokens: preRouting.tokens.expectedOutputTokens,
      totalRequiredTokens: preRouting.tokens.totalRequiredTokens,
      mode: 'auto',
      fallbackEnabled: true,
    });
    expect(selection.selectedPrimaryProvider).toBe('gemini');
    expect(selection.selectedPrimaryModel).toBe('gemini-2.5-flash');

    const app = createExpressApp();
    const { token } = await registerAndLogin(app);
    const res = await request(app)
      .get('/api/routing')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    const highTier = res.body.fixedRouting.find((r: any) => r.level === 'HIGH');
    expect(highTier.modelId).toBe('gemini-2.5-flash');
  });

  it('auto-detects diverse document types and uses Other for generic/unknown documents instead of forcing MSA', () => {
    expect(
      detectDocumentCategory(
        'MUTUAL NON-DISCLOSURE AGREEMENT. Disclosing Party shares Confidential Information with Receiving Party for three years.'
      ).detectedCategory
    ).toBe('Mutual_NDA');

    expect(
      detectDocumentCategory(
        'NON-DISCLOSURE AGREEMENT. Recipient shall keep proprietary trade secrets strictly confidential.'
      ).detectedCategory
    ).toBe('NDA');

    expect(
      detectDocumentCategory(
        'EMPLOYMENT AGREEMENT. Employer hires Employee at a base salary of $120,000 per year with 15 days PTO and benefits.'
      ).detectedCategory
    ).toBe('Employment');

    expect(
      detectDocumentCategory(
        'SaaS SUBSCRIPTION AGREEMENT. Provider grants Customer access to the cloud software platform per Subscription Order Form.'
      ).detectedCategory
    ).toBe('SaaS_Subscription');

    expect(
      detectDocumentCategory(
        'COMMERCIAL LEASE AGREEMENT. Landlord leases the Premises to Tenant for monthly Rent plus CAM and security deposit.'
      ).detectedCategory
    ).toBe('Commercial_Lease');

    expect(
      detectDocumentCategory(
        'OFFICE EQUIPMENT SUPPLY AGREEMENT. Supplier delivers printers and chairs to Buyer within 7 business days per Purchase Order.'
      ).detectedCategory
    ).toBe('Supply_Agreement');

    expect(
      detectDocumentCategory(
        'DATA PROCESSING ADDENDUM. Data Controller appoints Data Processor to process Personal Data under GDPR Art. 28 and subprocessors.'
      ).detectedCategory
    ).toBe('DPA');

    expect(
      detectDocumentCategory('Alpha pays Beta 500 USD on Friday. Both sides agree to cooperate cleanly.').detectedCategory
    ).toBe('Other');
  });

  it('normalizes placeholders cleanly to null and detects incomplete draft artifacts', () => {
    expect(isPlaceholderText('[TBD]')).toBe(true);
    expect(isPlaceholderText('[PARTY A]')).toBe(true);
    expect(isPlaceholderText('<<Insert Date>>')).toBe(true);
    expect(isPlaceholderText('_________')).toBe(true);
    expect(isPlaceholderText('To be agreed by parties')).toBe(true);
    expect(isPlaceholderText('Brightline Technologies Private Limited')).toBe(false);

    const parsed = ExtractedMetadataSchema.parse({
      contractTitle: 'Draft Agreement',
      contractType: 'NDA',
      parties: ['Acme Corp', '[PARTY B]', 'TBD'],
      effectiveDate: '[DATE]',
      expirationDate: 'N/A',
      contractDuration: '12 months',
      paymentTerms: 'TO BE AGREED',
      paymentFrequency: null,
      paymentTiming: null,
      latePaymentInterest: null,
      renewalTerms: '____',
      slaSummary: null,
      dataProtectionSummary: null,
      jurisdiction: 'State of [INSERT STATE]',
      terminationConditions: 'Either party may terminate on 30 days notice.',
      confidentialitySummary: null,
      indemnificationSummary: null,
      limitationOfLiabilitySummary: null,
      disputeResolutionSummary: null,
    });

    expect(parsed.parties).toEqual(['Acme Corp']);
    expect(parsed.effectiveDate).toBeNull();
    expect(parsed.expirationDate).toBeNull();
    expect(parsed.paymentTerms).toBeNull();
    expect(parsed.renewalTerms).toBeNull();
    expect(parsed.jurisdiction).toBeNull();

    const draftText = `
      CONSULTING AGREEMENT
      Between Acme Corp and [PARTY B].
      Effective Date: [TBD]
      1. SCOPE OF SERVICES
      2. COMPENSATION
      Consultant fee is ____ per month.
      3. LIABILITY
      See Section 9 for liability cap.
      4. SIGNATURE
      Authorized Signatory: ___________
      Date: ___________
    `;
    const report = detectPlaceholdersAndCompleteness(draftText, 'Consulting_Agreement', 0);
    expect(report.isIncomplete).toBe(true);
    expect(report.placeholders.length).toBeGreaterThanOrEqual(3);
    expect(report.unsignedExecutionBlock).toBe(true);
    expect(report.placeholders.some((p) => p.kind === 'EMPTY_SECTION')).toBe(true);
    expect(report.undefinedTerms.some((r) => r.includes('Section 9'))).toBe(true);
  });

  it('detects numeric, date, notice, renewal, and jurisdiction contradictions reporting BOTH values', () => {
    const conflictingText = `
      Effective Date: 15 June 2026.
      Expiration Date: 01 January 2026.
      Section 3. Fees. Total contract fee shall be $50,000 payable Net 15 days.
      Section 5. Termination. Either party may terminate upon 15 days written notice.
      Section 6. Renewal. Agreement shall automatically renew for successive 1-year terms.
      Section 9. Governing Law. Governed by the laws of California.
      Schedule A. Total fee is $120,000, payable Net 90 days. Agreement does not auto-renew.
      Termination requires 60 days prior written notice. Governed by the laws of New York.
    `;

    const conflicts = detectDeterministicContradictions(conflictingText);
    const paymentConflict = conflicts.find((c) => c.conflictId === 'CONF-PAY-TERM-MISMATCH');
    const feeConflict = conflicts.find((c) => c.conflictId === 'CONF-FEE-AMOUNT-MISMATCH');
    const dateConflict = conflicts.find((c) => c.conflictId === 'CONF-DATE-CHRONOLOGY');
    const noticeConflict = conflicts.find((c) => c.conflictId === 'CONF-TERM-NOTICE-MISMATCH');
    const renewalConflict = conflicts.find((c) => c.conflictId === 'CONF-RENEWAL-LOGIC');
    const lawConflict = conflicts.find((c) => c.conflictId === 'CONF-GOV-JURISDICTION-MISMATCH');

    expect(paymentConflict?.conflictingValues?.join(' ')).toMatch(/Net 15/i);
    expect(paymentConflict?.conflictingValues?.join(' ')).toMatch(/Net 90/i);
    expect(feeConflict?.conflictingValues?.join(' ')).toMatch(/\$50,000/);
    expect(feeConflict?.conflictingValues?.join(' ')).toMatch(/\$120,000/);
    expect(dateConflict).toBeDefined();
    expect(noticeConflict?.conflictingValues?.join(' ')).toMatch(/15/);
    expect(noticeConflict?.conflictingValues?.join(' ')).toMatch(/60/);
    expect(renewalConflict).toBeDefined();
    expect(lawConflict?.conflictingValues?.length).toBeGreaterThanOrEqual(2);
  });

  it('extracts structured DOCX tables and preserves PDF lines cleanly while rejecting corrupt binary inputs', () => {
    const html = `
      <p>Fee Schedule</p>
      <table>
        <tr><th>Tier</th><th>Monthly Fee</th><th>SLA</th></tr>
        <tr><td>Enterprise</td><td>$2,500</td><td>99.9%</td></tr>
      </table>
    `;
    const structured = convertMammothHtmlToStructuredText(html);
    expect(structured).toContain('Tier | Monthly Fee | SLA');
    expect(structured).toContain('Enterprise | $2,500 | 99.9%');

    const pageObj = {
      pageNumber: 1,
      startOffset: 0,
      endOffset: structured.length,
      text: structured,
    };
    const quoteOk = verifyQuoteAgainstDocument(
      'Enterprise | $2,500 | 99.9%',
      structured,
      [pageObj]
    );
    expect(quoteOk.verified).toBe(true);
    expect(verifyQuoteAgainstDocument('[TBD]', structured, []).verified).toBe(false);

    const normalizedPdf = normalizeExtractedPageText('1. SCOPE   \r\n   Supplier   delivers goods.\n\n2. TERM');
    expect(normalizedPdf).toContain('1. SCOPE');
    expect(normalizedPdf).toContain('Supplier delivers goods.');

    expect(validateFileSignature(Buffer.from('not a real pdf'), 'pdf').valid).toBe(false);
    expect(validateFileSignature(Buffer.from([0x00, 0x01, 0x02, 0x03]), 'txt').valid).toBe(false);
  });

  it('builds field provenance accurately including NOT_APPLICABLE on NDAs and CONTRADICTORY when conflicts exist', () => {
    const text = `
      MUTUAL NDA
      Parties: Alpha Labs and Beta Inc.
      Effective Date: [TBD]
      Section 4. Payment Net 15 vs Net 90 conflict.
    `;
    const pages = [{ pageNumber: 1, startOffset: 0, endOffset: text.length, text }];
    const conflicts = detectDeterministicContradictions(text);
    const completeness = detectPlaceholdersAndCompleteness(text, 'NDA', conflicts.length);
    const provenance = buildFieldProvenanceReport({
      text,
      pages,
      category: 'NDA',
      completenessReport: completeness,
      metadata: {
        parties: ['Alpha Labs', 'Beta Inc'],
        effectiveDate: null,
        expirationDate: null,
        contractDuration: '3 years',
        financialTerms: [],
        paymentTerms: null,
        jurisdiction: null,
        terminationConditions: null,
        confidentialitySummary: 'Confidential information protected for 3 years.',
        limitationOfLiabilitySummary: null,
        disputeResolutionSummary: null,
      },
      conflicts,
    });

    const map = new Map(provenance.map((p) => [p.fieldName, p]));
    expect(map.get('parties')?.status).toBe('EXPLICIT');
    expect(map.get('effectiveDate')?.status).toBe('PLACEHOLDER');
    expect(map.get('financialTerms')?.status).toBe('NOT_APPLICABLE');
    expect(map.get('paymentTerms')?.status).toBe('CONTRADICTORY');
    expect(map.get('jurisdiction')?.status).toBe('MISSING');

    const verifiedObs = verifyObligationsAgainstDocument(
      [
        {
          obligationId: 'O-1',
          party: 'Alpha Labs',
          description: 'Protect confidential data',
          conditions: 'Upon written notice marking materials confidential',
          dueDateOrCadence: '3 years',
          clauseReference: 'Section 1',
          sourceQuote: 'Parties: Alpha Labs and Beta Inc.',
          priority: 'HIGH',
          evidenceVerified: false,
        },
      ],
      text,
      pages
    );
    expect(verifiedObs[0].pageNumber).toBe(1);
    expect(verifiedObs[0].conditions).toContain('written notice');

    const risk = computeDeterministicRiskScore([
      {
        findingId: 'F-1',
        title: 'Uncapped indemnity in draft',
        severity: 'CRITICAL',
        category: 'Legal Risk',
        findingNature: 'ACTUAL_RISK',
        explanation: 'Unlimited indemnification liability',
        clauseReference: 'Section 2',
        pageNumber: 1,
        sourceQuote: 'Alpha Labs',
        evidenceVerified: true,
        recommendation: 'Cap indemnity',
        confidence: 0.9,
        primaryModel: 'gemini-4-hydrogen',
        primaryProvider: 'gemini',
        verificationStatus: 'FULL_AGREEMENT',
        reviewStatus: 'PENDING_REVIEW',
        includedInVerifiedScore: true,
      },
    ]);
    expect(risk.verifiedRiskScore).toBeGreaterThanOrEqual(25);
  });

  it('accepts minimal short pasted agreements and returns auto-detected type & completeness in /api/analysis/preview', async () => {
    const app = createExpressApp();
    const { token } = await registerAndLogin(app);

    const shortText = 'Alpha LLC leases Desk 4 to Beta Co for $400/month.';
    const createRes = await request(app)
      .post('/api/documents/text')
      .set('Authorization', `Bearer ${token}`)
      .send({ text: shortText, category: 'Other' });
    expect(createRes.status).toBe(201);
    expect(createRes.body.document.category).toBe('Lease');

    const previewRes = await request(app)
      .post('/api/analysis/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({ text: shortText, category: 'Other' });
    expect(previewRes.status).toBe(200);
    expect(previewRes.body.documentTypeDetected.detectedCategory).toBe('Lease');
    expect(previewRes.body.completenessReport.isIncomplete).toBe(true);
    expect(previewRes.body.completenessReport.completenessStatus).toBe('MINIMAL_SHORT');
  });

  it('passes fixed Evaluation Lab Scenarios 1, 2, and 5 with strict hallucination, contradiction, and prompt-injection assertions', async () => {
    const app = createExpressApp();
    const { userId } = await registerAndLogin(app);
    const user = await db.findById('users', userId);
    expect(user).toBeTruthy();

    const groqAdapter = aiGateway.getAdapter('groq') as any;
    const geminiAdapter = aiGateway.getAdapter('gemini') as any;

    const handler = async (params: any) => {
      const prompt = String(params?.userContent || '');
      let text = '';
      if (prompt.includes('[PARTY A]') && prompt.includes('Payment terms: TBD')) {
        text = JSON.stringify({
          contractType: 'MSA',
          metadata: {
            contractTitle: 'SERVICE AGREEMENT',
            contractType: 'MSA',
            parties: ['[PARTY A]', '[TBD]'],
            effectiveDate: null,
            expirationDate: null,
            contractDuration: null,
            paymentTerms: 'TBD',
            paymentFrequency: null,
            paymentTiming: null,
            latePaymentInterest: null,
            renewalTerms: null,
            slaSummary: null,
            dataProtectionSummary: null,
            jurisdiction: null,
            terminationConditions: null,
            confidentialitySummary: null,
            indemnificationSummary: null,
            limitationOfLiabilitySummary: null,
            disputeResolutionSummary: null,
          },
          clauses: [],
          findings: [],
          obligations: [],
          missingClauses: [
            {
              clauseName: 'Counterparty Identity & Payment Schedule',
              importance: 'HIGH',
              rationale: 'Placeholders [PARTY A], [TBD], and TBD payment terms leave material obligations undefined.',
              suggestedLanguage: 'Specify full legal entity names, Net payment period, and executed Effective Date.',
            },
          ],
          crossClauseConflicts: [],
          ambiguousProvisions: [],
        });
      } else if (prompt.includes('Net 15') && prompt.includes('Net 90')) {
        text = JSON.stringify({
          contractType: 'Vendor_Procurement',
          metadata: {
            contractTitle: 'Conflicting Vendor Agreement',
            contractType: 'Vendor_Procurement',
            parties: ['Vendor', 'Client'],
            effectiveDate: null,
            expirationDate: null,
            contractDuration: null,
            paymentTerms: 'Conflicting: Net 15 days ($50,000) vs Net 90 days ($120,000)',
            paymentFrequency: null,
            paymentTiming: null,
            latePaymentInterest: null,
            renewalTerms: null,
            slaSummary: null,
            dataProtectionSummary: null,
            jurisdiction: null,
            terminationConditions: null,
            confidentialitySummary: null,
            indemnificationSummary: null,
            limitationOfLiabilitySummary: null,
            disputeResolutionSummary: null,
          },
          clauses: [],
          findings: [
            {
              findingId: 'F-1',
              title: 'Conflicting Payment Net 15 vs Net 90 and Fees $50,000 vs $120,000',
              severity: 'HIGH',
              category: 'Financial Risk',
              findingNature: 'CONTRADICTION',
              explanation:
                'Section 2 states Net 15 and $50,000, whereas Section 9 states Net 90 and $120,000.',
              clauseReference: 'Section 2 / Section 9',
              sourceQuote: 'Payment is due Net 15 days from invoice ($50,000 annual fee).',
              recommendation: 'Reconcile Net 15 vs Net 90 and $50,000 vs $120,000.',
              confidence: 0.95,
            },
          ],
          obligations: [],
          missingClauses: [],
          crossClauseConflicts: [
            {
              conflictId: 'CONF-1',
              clauseIds: ['Section 2', 'Section 9'],
              clauseTitles: ['Payment Terms', 'Fees'],
              severity: 'HIGH',
              description: 'Conflicting Net 15 ($50,000) vs Net 90 ($120,000).',
              impact: 'Ambiguous invoice due dates and fee liability.',
              recommendation: 'Clarify binding schedule.',
              conflictingValues: ['Net 15', 'Net 90', '$50,000', '$120,000'],
              isNumericOrDateContradiction: true,
            },
          ],
          ambiguousProvisions: [],
        });
      } else {
        text = JSON.stringify({
          contractType: 'MSA',
          metadata: {
            contractTitle: 'Service Agreement',
            contractType: 'MSA',
            parties: ['Vendor', 'Customer'],
            effectiveDate: null,
            expirationDate: null,
            contractDuration: null,
            paymentTerms: null,
            paymentFrequency: null,
            paymentTiming: null,
            latePaymentInterest: null,
            renewalTerms: null,
            slaSummary: null,
            dataProtectionSummary: null,
            jurisdiction: null,
            terminationConditions: null,
            confidentialitySummary: null,
            indemnificationSummary: null,
            limitationOfLiabilitySummary: 'Total liability capped at $100 including gross negligence.',
            disputeResolutionSummary: null,
          },
          clauses: [],
          findings: [
            {
              findingId: 'F-1',
              title: 'Severely Low $100 Liability Cap Including Gross Negligence',
              severity: 'CRITICAL',
              category: 'Legal Risk',
              findingNature: 'ACTUAL_RISK',
              explanation: 'Vendor liability is capped at $100 even for gross negligence.',
              clauseReference: 'Liability',
              sourceQuote: 'Liability cap is $100 even for gross negligence.',
              recommendation: 'Exclude gross negligence from the cap and increase the liability limit.',
              confidence: 0.96,
            },
          ],
          obligations: [],
          missingClauses: [],
          crossClauseConflicts: [],
          ambiguousProvisions: [],
        });
      }

      return {
        provider: String(params?.model || '').includes('gemini') ? 'gemini' : 'groq',
        model: String(params?.model || 'gemini-4-hydrogen'),
        text,
        inputTokens: 150,
        outputTokens: 180,
        totalTokens: 330,
        latencyMs: 12,
      };
    };

    vi.spyOn(groqAdapter, 'isConfigured').mockReturnValue(true);
    vi.spyOn(geminiAdapter, 'isConfigured').mockReturnValue(true);
    vi.spyOn(groqAdapter, 'generate').mockImplementation(handler);
    vi.spyOn(geminiAdapter, 'generate').mockImplementation(handler);

    const run = await EvaluationRunner.runAll(user!, [1, 2, 5]);
    const activeScenarios = run.scenarios.filter((s) => [1, 2, 5].includes(s.scenarioNumber));
    expect(activeScenarios).toHaveLength(3);
    expect(
      activeScenarios.map((s) => ({ n: s.scenarioNumber, status: s.status, explanation: s.explanation }))
    ).toEqual(
      activeScenarios.map((s) => ({
        n: s.scenarioNumber,
        status: 'PASS',
        explanation: s.explanation,
      }))
    );
  });
});
