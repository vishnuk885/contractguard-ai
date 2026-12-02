import crypto from 'crypto';
import {
  ClarificationQuestion,
  ClarificationRequest,
  DocumentRecord,
} from '../../../../shared/types.ts';

export class ClarificationManager {
  /**
   * Condition A evaluator: detects whether the contract text is too sparse/unreadable,
   * contains multiple unfilled material placeholders ([TBD], ____, - - -, <<...>>),
   * or has ambiguous contract scope requiring user clarification before proceeding.
   */
  static evaluateDocument(params: {
    document: DocumentRecord;
    analysisId: string;
    workflowId: string;
    skipClarification?: boolean;
  }): {
    needsClarification: boolean;
    detectedGaps: string[];
    clarificationRequest: ClarificationRequest | null;
  } {
    const { document, analysisId, workflowId, skipClarification } = params;
    const text = document.extractedText || '';
    const detectedGaps: string[] = [];
    const questions: ClarificationQuestion[] = [];

    // 1. Sparse / unreadable OCR scan check
    if (document.wordCount < 12 || text.trim().length < 50) {
      detectedGaps.push('Extracted text is extremely short or unreadable (possible scanned image PDF).');
      questions.push({
        questionId: 'q_contract_scope',
        field: 'contractScope',
        prompt: 'The uploaded document contains minimal readable text. What is the primary purpose and governing party relationship of this agreement?',
        reason: `Only ${document.wordCount} readable words extracted.`,
        required: true,
      });
    }

    // 2. Material placeholder detection ([TBD], [PARTY A], ____, - - -, [AMOUNT])
    const placeholderMatches = text.match(/(\[TBD\]|\[PARTY\s*[A-Z0-9]*\]|\[INSERT[^\]]*\]|_{4,}|-\s*-\s*-|<<[^>]+>>)/gi) || [];
    if (placeholderMatches.length >= 2) {
      const uniqueSample = Array.from(new Set(placeholderMatches.map((m) => m.trim()))).slice(0, 4);
      detectedGaps.push(`Unfilled template placeholders detected (${uniqueSample.join(', ')}).`);
      questions.push({
        questionId: 'q_missing_terms',
        field: 'missingTerms',
        prompt: `Provide the intended parties, effective date, or financial amounts for placeholders (${uniqueSample.join(', ')}), or confirm to analyze as an incomplete draft:`,
        reason: 'Essential commercial or party terms appear left blank.',
        required: false,
      });
    }

    // 3. Ambiguous category / missing governing law when draft has placeholders
    if (placeholderMatches.length >= 1 && !/govern|jurisdiction|state of|laws of/i.test(text)) {
      detectedGaps.push('Governing jurisdiction is omitted alongside draft placeholders.');
      questions.push({
        questionId: 'q_jurisdiction',
        field: 'jurisdiction',
        prompt: 'Which governing law / jurisdiction applies to this agreement?',
        reason: 'No governing law clause detected in partial draft.',
        required: false,
      });
    }

    const isSparseOrShortDraft = document.wordCount < 150 || text.trim().length < 50;
    const needsClarification =
      !skipClarification &&
      questions.length > 0 &&
      (document.wordCount < 12 ||
        text.trim().length < 50 ||
        (isSparseOrShortDraft && placeholderMatches.length >= 2));

    if (!needsClarification) {
      return {
        needsClarification: false,
        detectedGaps,
        clarificationRequest: null,
      };
    }

    return {
      needsClarification: true,
      detectedGaps,
      clarificationRequest: {
        id: `clr_${crypto.randomUUID().slice(0, 10)}`,
        analysisId,
        workflowId,
        reason: detectedGaps.join(' '),
        detectedGaps,
        questions,
        status: 'PENDING',
        createdAt: new Date().toISOString(),
      },
    };
  }

  static applyAnswers(
    req: ClarificationRequest,
    answers: Record<string, string>,
    proceedAnyway = false
  ): ClarificationRequest {
    const updatedQuestions = req.questions.map((q) => ({
      ...q,
      answer: answers[q.questionId] ?? answers[q.field] ?? q.answer ?? null,
    }));

    return {
      ...req,
      questions: updatedQuestions,
      status: proceedAnyway ? 'BYPASSED' : 'ANSWERED',
      answeredAt: new Date().toISOString(),
    };
  }
}
