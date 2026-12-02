import { describe, expect, it } from 'vitest';
import { ChunkAnalysisOutputSchema, RegisterInputSchema, ReviewDecisionInputSchema } from '../../shared/schemas.ts';

describe('Shared Contract Schemas & Validation', () => {
  it('validates AI chunk analysis schema strictly', () => {
    const valid = ChunkAnalysisOutputSchema.safeParse({
      clauses: [
        {
          clauseId: 'C1',
          title: 'Liability Cap',
          clauseType: 'Liability',
          sectionRef: 'Section 8',
          pageNumber: 2,
          summary: 'Caps liability at 12 months fees.',
          sourceQuote: 'Total liability shall not exceed fees paid in the prior 12 months.',
        },
      ],
      findings: [
        {
          findingId: 'F1',
          category: 'Legal Risk',
          severity: 'MEDIUM',
          title: 'Low Liability Cap',
          explanation: 'Cap excludes data breach carve-outs.',
          sourceQuote: 'Total liability shall not exceed fees paid in the prior 12 months.',
          pageNumber: 2,
          clauseReference: 'Section 8',
          confidence: 0.85,
          recommendation: 'Add super-cap for data breach and IP infringement.',
        },
      ],
      obligations: [],
      missingClauses: [],
    });
    expect(valid.success).toBe(true);

    const invalidConfidence = ChunkAnalysisOutputSchema.safeParse({
      clauses: [],
      findings: [
        {
          findingId: 'F2',
          category: 'Legal Risk',
          severity: 'HIGH',
          title: 'Bad Confidence',
          explanation: 'Test',
          sourceQuote: 'Quote',
          pageNumber: 1,
          clauseReference: 'S1',
          confidence: 1.5,
          recommendation: 'Fix',
        },
      ],
      obligations: [],
      missingClauses: [],
    });
    expect(invalidConfidence.success).toBe(false);
  });

  it('validates user registration and review decision forms', () => {
    expect(
      RegisterInputSchema.safeParse({
        name: 'A',
        email: 'bad-email',
        password: 'short',
      }).success
    ).toBe(false);

    expect(
      ReviewDecisionInputSchema.safeParse({
        analysisId: 'a1',
        decision: 'OVERRIDDEN',
        newSeverity: 'MEDIUM',
        comment: 'Verified against Master Agreement clause 4.2',
        justification: 'Primary model misread mutual cap as unilateral cap.',
        humanConfirmed: true,
      }).success
    ).toBe(true);
  });
});
