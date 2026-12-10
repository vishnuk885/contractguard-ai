import { ContractObligation, DocumentPage } from '../../../shared/types.ts';
import { isPlaceholderText } from '../../../shared/schemas.ts';

function normalizeForMatch(str: string): string {
  return str
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u2018\u2019\u201C\u201D\u00AB\u00BB]/g, "'")
    .replace(/\|/g, ' ')
    .replace(/[^\p{L}\p{N}\p{M}\s$%.,\-₹€£¥]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function verifyQuoteAgainstDocument(
  quote: string | null | undefined,
  fullText: string,
  pages: DocumentPage[]
): { verified: boolean; matchedPage: number | null; matchConfidence: number } {
  if (!quote || quote.trim().length < 8 || isPlaceholderText(quote)) {
    return { verified: false, matchedPage: null, matchConfidence: 0 };
  }

  const normQuote = normalizeForMatch(quote);
  const normFull = normalizeForMatch(fullText);

  if (!normQuote || normQuote.length < 4) {
    return { verified: false, matchedPage: null, matchConfidence: 0 };
  }

  // 1. Direct normalized substring match (works for all Unicode scripts & CJK)
  if (normFull.includes(normQuote)) {
    const matchedPage = findPageForNormalizedQuote(normQuote, pages);
    return { verified: true, matchedPage, matchConfidence: 1.0 };
  }

  // 2. Sliding n-gram word overlap check (>= 72-85% overlap + 4-word contiguous anchor)
  const quoteWords = normQuote.split(' ').filter((w) => w.length >= 2);
  if (quoteWords.length >= 4) {
    const fullWords = new Set(normFull.split(' '));
    let matchedWords = 0;
    for (const w of quoteWords) {
      if (fullWords.has(w)) matchedWords += 1;
    }
    const ratio = matchedWords / quoteWords.length;

    let firstMatchedPage: number | null = null;
    let phraseMatch = false;
    for (let i = 0; i <= quoteWords.length - 4; i++) {
      const phrase = quoteWords.slice(i, i + 4).join(' ');
      if (normFull.includes(phrase)) {
        phraseMatch = true;
        firstMatchedPage = findPageForNormalizedQuote(phrase, pages);
        if (ratio >= 0.72) {
          return {
            verified: true,
            matchedPage: firstMatchedPage,
            matchConfidence: Number(ratio.toFixed(2)),
          };
        }
      }
    }

    if (ratio >= 0.85 && phraseMatch) {
      return { verified: true, matchedPage: firstMatchedPage, matchConfidence: Number(ratio.toFixed(2)) };
    }
  }

  // 3. CJK / non-space script character n-gram overlap fallback
  const compactQuote = normQuote.replace(/\s+/g, '');
  const compactFull = normFull.replace(/\s+/g, '');
  if (compactQuote.length >= 8 && /[\u3040-\u30FF\u4E00-\u9FFF]/.test(compactQuote)) {
    if (compactFull.includes(compactQuote)) {
      const matchedPage = findPageForCompactQuote(compactQuote, pages);
      return { verified: true, matchedPage, matchConfidence: 0.98 };
    }
    const gramSize = 6;
    let totalGrams = 0;
    let matchedGrams = 0;
    let firstPage: number | null = null;
    for (let i = 0; i <= compactQuote.length - gramSize; i += 2) {
      totalGrams += 1;
      const gram = compactQuote.slice(i, i + gramSize);
      if (compactFull.includes(gram)) {
        matchedGrams += 1;
        if (firstPage === null) firstPage = findPageForCompactQuote(gram, pages);
      }
    }
    if (totalGrams > 0 && matchedGrams / totalGrams >= 0.72) {
      return {
        verified: true,
        matchedPage: firstPage,
        matchConfidence: Number((matchedGrams / totalGrams).toFixed(2)),
      };
    }
  }

  return { verified: false, matchedPage: null, matchConfidence: 0 };
}

export function verifyObligationsAgainstDocument(
  obligations: ContractObligation[],
  fullText: string,
  pages: DocumentPage[]
): ContractObligation[] {
  return obligations.map((ob) => {
    const check = verifyQuoteAgainstDocument(ob.sourceQuote, fullText, pages);
    return {
      ...ob,
      evidenceVerified: check.verified,
      pageNumber: ob.pageNumber ?? check.matchedPage ?? null,
    };
  });
}

function findPageForNormalizedQuote(normSnippet: string, pages: DocumentPage[]): number | null {
  for (const p of pages) {
    if (normalizeForMatch(p.text).includes(normSnippet)) {
      return p.pageNumber;
    }
  }
  return null;
}

function findPageForCompactQuote(compactSnippet: string, pages: DocumentPage[]): number | null {
  for (const p of pages) {
    if (normalizeForMatch(p.text).replace(/\s+/g, '').includes(compactSnippet)) {
      return p.pageNumber;
    }
  }
  return null;
}

