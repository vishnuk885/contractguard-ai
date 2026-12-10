import { describe, expect, it } from 'vitest';
import { db } from '../../backend/src/db/store.ts';
import { queryUsageAnalytics, formatUsageCsv } from '../../backend/src/services/usageAnalyticsService.ts';
import { compareContractsOrVersions } from '../../backend/src/services/contractComparisonService.ts';
import { generateReport } from '../../backend/src/services/ReportGenerator.ts';

describe('ContractGuardAI Upgrade End-to-End Backend Suite', () => {
  it('tracks usage analytics with attribution, retry chains, and dual USD/INR cost computation', async () => {
    const mockUser = {
      id: 'usr-test-1',
      name: 'Test Analyst',
      email: 'analyst@contractguard.ai',
      role: 'ORG_ADMIN' as const,
      organizationId: 'org-test',
      themePreference: 'light' as const,
      notificationsEnabled: true,
      defaultRoutingPolicy: 'balanced' as const,
      defaultAiMode: 'auto' as const,
      monthlyBudgetUsd: 100,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    // Insert mock usage records
    await db.insert('usage', {
      id: 'use-1',
      userId: 'usr-test-1',
      organizationId: 'org-test',
      contractId: 'doc-test-1',
      provider: 'groq',
      model: 'llama-3.3-70b-versatile',
      requestedProvider: 'groq',
      requestedModel: 'llama-3.3-70b-versatile',
      actualProvider: 'groq',
      actualModel: 'llama-3.3-70b-versatile',
      operation: 'PRIMARY_ANALYSIS',
      usageCategory: 'PRIMARY_ANALYSIS',
      status: 'SUCCESS',
      latencyMs: 1250,
      inputTokens: 1500,
      outputTokens: 400,
      totalTokens: 1900,
      estimatedTokens: 1900,
      tokenSource: 'REPORTED',
      reportedCostUsd: 0.0012,
      estimatedCostUsd: 0.0012,
      currency: 'USD',
      costSource: 'ESTIMATED',
      fallbackUsed: false,
      isEvaluation: false,
      pricingVersion: '2026.1',
      createdAt: new Date().toISOString(),
    });

    await db.insert('usage', {
      id: 'use-2',
      userId: 'usr-test-1',
      organizationId: 'org-test',
      contractId: 'doc-test-1',
      provider: 'ollama',
      model: 'llama3',
      requestedProvider: 'ollama',
      requestedModel: 'llama3',
      actualProvider: 'ollama',
      actualModel: 'llama3',
      operation: 'TRANSLATION',
      usageCategory: 'TRANSLATION',
      status: 'SUCCESS',
      latencyMs: 450,
      inputTokens: 800,
      outputTokens: 200,
      totalTokens: 1000,
      estimatedTokens: 1000,
      tokenSource: 'REPORTED',
      reportedCostUsd: 0,
      estimatedCostUsd: 0,
      currency: 'USD',
      costSource: 'ESTIMATED',
      fallbackUsed: false,
      isEvaluation: false,
      pricingVersion: '2026.1',
      createdAt: new Date().toISOString(),
    });

    const result = await queryUsageAnalytics({
      user: mockUser,
      scope: 'organization',
      range: 'all',
      includeEvaluations: false,
    });

    expect(result.totals.totalRequests).toBe(2);
    expect(result.totals.totalTokens).toBe(2900);
    expect(result.totals.reportedCostUsd).toBeGreaterThan(0);
    expect(result.totals.totalCostInr).toBeGreaterThan(0);
    expect(result.byProvider.length).toBeGreaterThanOrEqual(2);

    // Verify CSV export formatting
    const csv = formatUsageCsv(result.records);
    expect(csv).toContain('Timestamp');
    expect(csv).toContain('groq');
    expect(csv).toContain('ollama');
  });

  it('performs deterministic contract comparison and generates expanded report templates', async () => {
    const docA = {
      id: 'doc-a',
      ownerId: 'usr-test-1',
      organizationId: 'org-test',
      originalName: 'ServiceAgreement_v1.pdf',
      category: 'SERVICE_AGREEMENT',
      extension: '.pdf',
      pageCount: 5,
      wordCount: 2500,
      sha256: 'hasha',
      status: 'ANALYZED' as const,
      extractedText: 'Section 1. Term. This agreement commences on January 1, 2026. Liability is capped at fees paid.',
      pages: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const docB = {
      id: 'doc-b',
      ownerId: 'usr-test-1',
      organizationId: 'org-test',
      originalName: 'ServiceAgreement_v2.pdf',
      category: 'SERVICE_AGREEMENT',
      extension: '.pdf',
      pageCount: 6,
      wordCount: 2800,
      sha256: 'hashb',
      status: 'ANALYZED' as const,
      extractedText: 'Section 1. Term. This agreement commences on February 1, 2026. Liability is capped at 2x fees paid.',
      pages: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const comparison = await compareContractsOrVersions({ docA: docA as any, docB: docB as any });
    expect(comparison.left.contractId).toBe('doc-a');
    expect(comparison.right.contractId).toBe('doc-b');
    expect(typeof comparison.summary.textSimilarityPercent).toBe('number');
    expect(Array.isArray(comparison.metadataDiffs)).toBe(true);

    const mockAnalysis = {
      id: 'an-test-1',
      documentId: 'doc-a',
      ownerId: 'usr-test-1',
      organizationId: 'org-test',
      workflowId: 'wf-1',
      status: 'COMPLETED' as const,
      routingPolicy: 'balanced' as const,
      selectionMode: 'auto' as const,
      findings: [
        {
          findingId: 'F1',
          category: 'Legal Risk' as const,
          severity: 'HIGH' as const,
          title: 'Uncapped Indemnity',
          explanation: 'Indemnity lacks a mutual cap.',
          sourceQuote: 'Indemnity shall be unlimited.',
          pageNumber: 3,
          clauseReference: 'Section 11',
          confidence: 0.9,
          recommendation: 'Add mutual cap.',
          primaryModel: 'llama-3.3-70b-versatile',
          primaryProvider: 'groq' as const,
          evidenceVerified: true,
          verificationStatus: 'FULL_AGREEMENT' as const,
          reviewStatus: 'PENDING_REVIEW' as const,
          includedInVerifiedScore: true,
        },
      ],
      obligations: [],
      missingClauses: [],
      extractedMetadata: {
        contractTitle: 'Master Services Agreement',
        contractType: 'Service Agreement',
        parties: ['Acme Corp', 'Client Inc'],
        effectiveDate: '2026-01-01',
        expirationDate: '2027-01-01',
        paymentTerms: 'Net 30',
        jurisdiction: 'Delaware',
        terminationConditions: '30 days notice',
        limitationOfLiabilitySummary: '12 months fees',
      },
      riskScoring: {
        verifiedRiskScore: 65,
        unverifiedRiskScore: 65,
        riskBand: 'MEDIUM' as const,
        formulaDescription: 'Deterministic',
        severityWeights: { CRITICAL: 10, HIGH: 7, MEDIUM: 4, LOW: 1, INFORMATIONAL: 0 },
        excludedFindingCount: 0,
        categoryScores: {},
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const report = generateReport({
      analysis: mockAnalysis as any,
      document: docA as any,
      template: 'REVIEW_DECISION_REPORT',
      format: 'json',
      reviews: [],
      disagreements: [],
      comparison,
      usageSummary: { totals: { totalTokens: 1900, reportedCostUsd: 0.0012, totalCostInr: 0.1 } },
    });

    expect(report.template).toBe('REVIEW_DECISION_REPORT');
    expect(report.payload).toBeDefined();
  });
});
