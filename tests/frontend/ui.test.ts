import { describe, expect, it } from 'vitest';
import {
  SUPPORTED_LANGUAGES,
  getLanguageDefinition,
  isRtlLanguage,
  isSupportedLanguageCode,
} from '../../shared/languages.ts';
import {
  ROLE_PERMISSIONS,
  getPermissionsForRole,
  hasPermission,
  toCanonicalRole,
} from '../../shared/rbac.ts';
import {
  ChunkAnalysisOutputSchema,
  RegisterInputSchema,
  ResetPasswordInputSchema,
  ReviewAssignInputSchema,
  ReviewDecisionInputSchema,
} from '../../shared/schemas.ts';
import { enTranslations } from '../../frontend/src/i18n/locales/en.ts';
import {
  arTranslations,
  deTranslations,
  esTranslations,
  frTranslations,
  jaTranslations,
  zhTranslations,
} from '../../frontend/src/i18n/locales/intl_west.ts';
import {
  bnTranslations,
  hiTranslations,
  knTranslations,
  mlTranslations,
  mrTranslations,
  paTranslations,
  taTranslations,
  teTranslations,
} from '../../frontend/src/i18n/locales/intl_indic.ts';

function collectLeafKeyPaths(obj: Record<string, unknown>, prefix = ''): string[] {
  const paths: string[] = [];
  for (const [key, val] of Object.entries(obj)) {
    const nextPath = prefix ? `${prefix}.${key}` : key;
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      paths.push(...collectLeafKeyPaths(val as Record<string, unknown>, nextPath));
    } else {
      paths.push(nextPath);
    }
  }
  return paths;
}

function getAtPath(obj: Record<string, unknown>, pathStr: string): unknown {
  return pathStr.split('.').reduce<unknown>((acc, seg) => {
    if (acc && typeof acc === 'object' && seg in (acc as Record<string, unknown>)) {
      return (acc as Record<string, unknown>)[seg];
    }
    return undefined;
  }, obj);
}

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

  it('validates user registration, password reset, reviewer assignment, and review decision forms', () => {
    expect(
      RegisterInputSchema.safeParse({
        name: 'A',
        email: 'bad-email',
        password: 'short',
      }).success
    ).toBe(false);

    expect(
      RegisterInputSchema.safeParse({
        name: 'Localized Counsel',
        email: 'counsel@example.com',
        password: 'StrongPassword123',
        uiLanguage: 'ar',
      }).success
    ).toBe(true);

    expect(
      ResetPasswordInputSchema.safeParse({
        email: 'counsel@example.com',
        resetToken: 'a'.repeat(32),
        newPassword: 'UpdatedPassword123',
      }).success
    ).toBe(true);

    expect(
      ReviewAssignInputSchema.safeParse({
        analysisId: 'a1',
        reviewerId: 'u2',
      }).success
    ).toBe(true);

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

    expect(
      ReviewDecisionInputSchema.safeParse({
        analysisId: 'a1',
        decision: 'MODIFIED',
        newSeverity: 'LOW',
        updatedExplanation: 'Clarified mutual indemnification scope.',
        updatedRecommendation: 'Keep mutual carve-out.',
        comment: 'Updated wording',
        justification: 'Section 9.1 explicitly states mutual indemnity.',
      }).success
    ).toBe(true);

    expect(
      ReviewDecisionInputSchema.safeParse({
        analysisId: 'a1',
        decision: 'REQUEST_EVIDENCE',
        comment: 'Need signed addendum',
        justification: 'Reference to Exhibit B missing from uploaded PDF.',
      }).success
    ).toBe(true);
  });
});

describe('15-Language Registry, RTL Metadata & UI i18n Resource Coverage', () => {
  it('exposes all 15 supported languages with accurate RTL and capability disclosures', () => {
    expect(SUPPORTED_LANGUAGES).toHaveLength(15);
    const expectedCodes = ['en', 'es', 'fr', 'de', 'ar', 'zh', 'ja', 'hi', 'te', 'ta', 'kn', 'ml', 'bn', 'mr', 'pa'];
    for (const code of expectedCodes) {
      expect(isSupportedLanguageCode(code)).toBe(true);
      const def = getLanguageDefinition(code);
      expect(def.code).toBe(code);
      expect(def.capabilities.uiLocalized).toBe(true);
    }
    expect(isRtlLanguage('ar')).toBe(true);
    expect(isRtlLanguage('en')).toBe(false);
    expect(isRtlLanguage('te')).toBe(false);
  });

  it('provides complete recursive i18n key parity across all 15 UI languages', () => {
    const allLocales = [
      enTranslations,
      esTranslations,
      frTranslations,
      deTranslations,
      arTranslations,
      zhTranslations,
      jaTranslations,
      hiTranslations,
      teTranslations,
      taTranslations,
      knTranslations,
      mlTranslations,
      bnTranslations,
      mrTranslations,
      paTranslations,
    ];
    expect(allLocales).toHaveLength(15);

    const enLeafPaths = collectLeafKeyPaths(enTranslations as unknown as Record<string, unknown>);
    expect(enLeafPaths.length).toBeGreaterThan(200);

    for (const locale of allLocales) {
      for (const leafPath of enLeafPaths) {
        const val = getAtPath(locale as unknown as Record<string, unknown>, leafPath);
        expect(typeof val, `Missing or non-string i18n key "${leafPath}"`).toBe('string');
        expect((val as string).trim().length, `Empty i18n key "${leafPath}"`).toBeGreaterThan(0);
      }
    }
    expect(arTranslations.nav.dashboard).not.toBe(enTranslations.nav.dashboard);
    expect(teTranslations.nav.dashboard).not.toBe(enTranslations.nav.dashboard);
    expect(arTranslations.accessDenied.title).not.toBe(enTranslations.accessDenied.title);
  });
});

describe('6-Role RBAC Matrix & Legacy Role Mapping', () => {
  it('maps legacy roles cleanly and enforces least-privilege boundaries', () => {
    expect(Object.keys(ROLE_PERMISSIONS)).toHaveLength(6);
    expect(toCanonicalRole('LEGAL_REVIEWER')).toBe('MANAGER_REVIEWER');
    expect(toCanonicalRole('USER')).toBe('STANDARD_USER');

    expect(hasPermission('SUPER_ADMIN', 'admin:orgs')).toBe(true);
    expect(hasPermission('ORG_ADMIN', 'admin:users')).toBe(true);
    expect(hasPermission('ORG_ADMIN', 'admin:orgs')).toBe(false);
    expect(hasPermission('ANALYST', 'nlp:analyze')).toBe(true);
    expect(hasPermission('ANALYST', 'contracts:delete')).toBe(false);
    expect(hasPermission('READ_ONLY_REVIEWER', 'contracts:read_org')).toBe(true);
    expect(hasPermission('READ_ONLY_REVIEWER', 'contracts:upload')).toBe(false);
    expect(hasPermission('READ_ONLY_REVIEWER', 'assistant:chat')).toBe(false);
    expect(getPermissionsForRole('READ_ONLY_REVIEWER').length).toBeLessThan(
      getPermissionsForRole('STANDARD_USER').length
    );
  });
});
