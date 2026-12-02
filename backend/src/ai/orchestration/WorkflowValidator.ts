import { z } from 'zod';
import {
  ContractObligation,
  DocumentPage,
  ExtractedClause,
  RiskFinding,
} from '../../../../shared/types.ts';
import { verifyQuoteAgainstDocument } from '../../analysis/EvidenceVerifier.ts';
import { StageValidationResult } from './WorkflowTypes.ts';

export class WorkflowValidator {
  static validateWithSchema<T>(schema: z.ZodType<T>, raw: unknown): {
    success: boolean;
    data?: T;
    errors: string[];
  } {
    const res = schema.safeParse(raw);
    if (res.success) {
      return { success: true, data: res.data, errors: [] };
    }
    return {
      success: false,
      errors: res.error.issues.map((i) => `${i.path.join('.') || 'root'}: ${i.message}`),
    };
  }

  static validateFindingsStage(params: {
    findings: RiskFinding[];
    clauses: ExtractedClause[];
    obligations: ContractObligation[];
    fullText: string;
    pages: DocumentPage[];
  }): StageValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];
    const missingDataFlags: string[] = [];
    let duplicateCount = 0;

    // 1. Source reference & verbatim quote check
    for (const f of params.findings) {
      if (!f.sourceQuote || f.sourceQuote.trim().length < 8) {
        missingDataFlags.push(`${f.findingId}: missing sourceQuote`);
      } else {
        const ev = verifyQuoteAgainstDocument(f.sourceQuote, params.fullText, params.pages);
        if (!ev.verified) {
          warnings.push(`${f.findingId}: sourceQuote could not be grounded verbatim`);
        }
      }
      if (!f.clauseReference || f.clauseReference.trim().length === 0) {
        missingDataFlags.push(`${f.findingId}: missing clauseReference`);
      }
    }

    // 2. Duplicate finding detection across chunks/branches
    const seenKeys = new Set<string>();
    for (const f of params.findings) {
      const key = `${f.title.trim().toLowerCase()}::${f.clauseReference.trim().toLowerCase()}`;
      if (seenKeys.has(key)) {
        duplicateCount += 1;
      } else {
        seenKeys.add(key);
      }
    }

    // 3. Duplicate clause detection
    const seenClauses = new Set<string>();
    for (const c of params.clauses) {
      const cKey = `${c.title.trim().toLowerCase()}::${c.sectionRef.trim().toLowerCase()}`;
      if (seenClauses.has(cKey)) {
        duplicateCount += 1;
      } else {
        seenClauses.add(cKey);
      }
    }

    if (duplicateCount > 0) {
      warnings.push(`Deduplicated ${duplicateCount} overlapping clause/finding record(s) across chunks.`);
    }

    return {
      valid: errors.length === 0,
      errors,
      warnings,
      duplicateCount,
      missingDataFlags,
    };
  }
}

export class IntermediateResultManager {
  static deduplicateFindings(findings: RiskFinding[]): RiskFinding[] {
    const byKey = new Map<string, RiskFinding>();
    for (const f of findings) {
      const key = `${f.title.trim().toLowerCase()}::${f.clauseReference.trim().toLowerCase()}`;
      const existing = byKey.get(key);
      if (!existing || f.confidence > existing.confidence) {
        byKey.set(key, f);
      }
    }
    return Array.from(byKey.values());
  }

  static deduplicateClauses(clauses: ExtractedClause[]): ExtractedClause[] {
    const byKey = new Map<string, ExtractedClause>();
    for (const c of clauses) {
      const key = `${c.title.trim().toLowerCase()}::${c.sectionRef.trim().toLowerCase()}`;
      if (!byKey.has(key)) {
        byKey.set(key, c);
      }
    }
    return Array.from(byKey.values());
  }

  static deduplicateObligations(obligations: ContractObligation[]): ContractObligation[] {
    const byKey = new Map<string, ContractObligation>();
    for (const o of obligations) {
      const key = `${o.party.trim().toLowerCase()}::${o.description.trim().toLowerCase().slice(0, 60)}`;
      if (!byKey.has(key)) {
        byKey.set(key, o);
      }
    }
    return Array.from(byKey.values());
  }
}
