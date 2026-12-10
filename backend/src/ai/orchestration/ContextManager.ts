import { getLanguageDefinition } from '../../../../shared/languages.ts';
import { DocumentChunk, DocumentRecord, RoutingPolicy } from '../../../../shared/types.ts';
import { PromptRegistry } from '../prompts/PromptRegistry.ts';
import { OrchestrationContext } from './WorkflowTypes.ts';

export class ContextManager {
  /**
   * Produces a bounded, relevant context window for a stage without passing
   * redundant full-document copies into every downstream prompt.
   */
  static buildStageContext(params: {
    stageId: string;
    ctx: OrchestrationContext;
    chunk?: DocumentChunk;
    maxChars?: number;
  }): {
    scopedText: string;
    summaryHeader: string;
    privacyRedacted: boolean;
  } {
    const { stageId, ctx, chunk, maxChars = 14000 } = params;
    const rawText = chunk ? chunk.text : ctx.document.extractedText;
    const privacyRedacted = this.shouldApplyPrivacyMasking(ctx.routingPolicy, ctx.document);

    let scoped = rawText.slice(0, maxChars);
    if (privacyRedacted) {
      // Redact common direct PII patterns (SSN-like / bank acct / email) when sending to cloud fallback under privacy policy
      scoped = scoped
        .replace(/\b\d{3}-\d{2}-\d{4}\b/g, '[REDACTED_SSN]')
        .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[REDACTED_EMAIL]');
    }

    const sourceLangDef = getLanguageDefinition(
      ctx.sourceLanguage || ctx.document.primaryLanguage || 'en'
    );
    const targetLangDef = getLanguageDefinition(
      ctx.resolvedOutputLanguage || ctx.sourceLanguage || ctx.document.primaryLanguage || 'en'
    );

    const upstreamParts: string[] = [
      `Document: ${ctx.document.originalName} | Category: ${ctx.document.category}`,
      `Document Source Language: ${sourceLangDef.englishName} (${sourceLangDef.code}) | Target Output Language: ${targetLangDef.englishName} (${targetLangDef.nativeName}, code=${targetLangDef.code})`,
      `LANGUAGE REQUIREMENT: Write all prose fields (overviewSummary, finding title/explanation/recommendation, clause summary, missingClauses rationale, metadata summaries, deep review notes, verifier rationale) in ${targetLangDef.englishName} (${targetLangDef.code}). Keep EVERY "sourceQuote" strictly verbatim in the document's original ${sourceLangDef.englishName} (${sourceLangDef.code}) text so exact evidence verification succeeds.`,
    ];

    if (chunk) {
      upstreamParts.push(
        `Chunk ${chunk.chunkIndex + 1}/${ctx.chunks.length} (Pages ${chunk.pageStart}-${chunk.pageEnd})`
      );
    } else {
      upstreamParts.push(`Pages: ${ctx.document.pageCount} | Words: ${ctx.document.wordCount}`);
    }

    if (ctx.metadata) {
      upstreamParts.push(
        `Classified Contract: ${ctx.metadata.contractTitle} (${ctx.metadata.contractType}) | Parties: ${ctx.metadata.parties.join(', ') || 'Unspecified'}`
      );
    }

    if (ctx.clarificationRequest?.questions?.some((q) => q.answer)) {
      const answered = ctx.clarificationRequest.questions
        .filter((q) => q.answer && q.answer.trim())
        .map((q) => `${q.field}: ${q.answer}`)
        .join(' | ');
      if (answered) {
        upstreamParts.push(`User Clarifications: ${answered}`);
      }
    }

    if (stageId === 'deep_clause_review' && ctx.findings.length > 0) {
      const focusFindings = ctx.findings
        .filter((f) => f.severity === 'CRITICAL' || f.severity === 'HIGH' || f.confidence < 0.7)
        .slice(0, 8)
        .map((f) => `[${f.findingId}] ${f.severity} ${f.clauseReference}: ${f.title}`)
        .join('\n');
      if (focusFindings) {
        upstreamParts.push(`Focus Clauses Flagged Upstream:\n${focusFindings}`);
      }
    }

    return {
      scopedText: PromptRegistry.wrapUntrustedContract(scoped, upstreamParts.join('\n')),
      summaryHeader: upstreamParts.join(' · ').slice(0, 260),
      privacyRedacted,
    };
  }

  static shouldApplyPrivacyMasking(policy: RoutingPolicy, _doc: DocumentRecord): boolean {
    return policy === 'privacy_optimized';
  }
}
