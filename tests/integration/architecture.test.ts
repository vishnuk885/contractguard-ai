import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import {
  LEGAL_DISCLAIMER_TEXT,
  SUPPORTED_PROVIDERS,
} from '../../shared/constants/index.ts';
import {
  RiskLevel,
  VerificationOutcome,
  WorkflowExecutionStatus,
} from '../../shared/enums/index.ts';
import { ChunkAnalysisOutputSchema } from '../../shared/schemas/index.ts';
import { API_ENDPOINTS } from '../../frontend/src/services/api/endpoints.ts';
import {
  OrchestrationEngine,
  VerificationEngine,
  aiGateway,
  db,
} from '../../backend/src/modules/index.ts';

describe('ContractGuardAI Architecture & Module Boundaries', () => {
  it('verifies top-level architectural directories exist cleanly', () => {
    const requiredDirs = [
      'frontend/src',
      'backend/src',
      'shared/types',
      'shared/schemas',
      'shared/enums',
      'shared/constants',
      'database/documentation',
      'docs',
      'tests',
      'scripts',
      '.github/workflows',
    ];
    for (const dir of requiredDirs) {
      expect(fs.existsSync(path.resolve(process.cwd(), dir))).toBe(true);
    }
  });

  it('exports unified shared constants, enums, and schemas across frontend and backend', () => {
    expect(LEGAL_DISCLAIMER_TEXT).toBe('AI agreement does not guarantee legal correctness.');
    expect(SUPPORTED_PROVIDERS).toEqual(['gemini', 'groq', 'openrouter', 'ollama']);
    expect(RiskLevel.CRITICAL).toBe('CRITICAL');
    expect(WorkflowExecutionStatus.AWAITING_CLARIFICATION).toBe('AWAITING_CLARIFICATION');
    expect(VerificationOutcome.DISAGREEMENT).toBe('DISAGREEMENT');
    expect(ChunkAnalysisOutputSchema).toBeDefined();
  });

  it('exposes typed frontend endpoints and backend domain services', () => {
    expect(API_ENDPOINTS.analysis.clarify('a1')).toBe('/analysis/a1/clarify');
    expect(API_ENDPOINTS.verification.recheck('f1')).toBe('/verification/f1/recheck');
    expect(API_ENDPOINTS.verification.resolve('f1')).toBe('/verification/f1/resolve');
    expect(typeof OrchestrationEngine.startAnalysis).toBe('function');
    expect(typeof VerificationEngine.verifyFindings).toBe('function');
    expect(typeof aiGateway.execute).toBe('function');
    expect(typeof db.findAll).toBe('function');
  });
});
