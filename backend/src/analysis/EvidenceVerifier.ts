import { DocumentPage } from '../../../shared/types.ts';

function normalizeForMatch(str: string): string {
  return str
    .toLowerCase()
    .replace(/[\u2018\u2019\u201C\u201D]/g, "'")
    .replace(/[^a-z0-9\s$%.,-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function verifyQuoteAgainstDocument(
  quote: string | null | undefined,
  fullText: string,
  pages: DocumentPage[]
): { verified: boolean; matchedPage: number | null; matchConfidence: number } {
  if (!quote || quote.trim().length < 8) {
    return { verified: false, matchedPage: null, matchConfidence: 0 };
  }

  const normQuote = normalizeForMatch(quote);
  const normFull = normalizeForMatch(fullText);

  if (!normQuote || normQuote.length < 6) {
    return { verified: false, matchedPage: null, matchConfidence: 0 };
  }

  // 1. Direct normalized substring match
  if (normFull.includes(normQuote)) {
    const matchedPage = findPageForNormalizedQuote(normQuote, pages);
    return { verified: true, matchedPage, matchConfidence: 1.0 };
  }

  // 2. Sliding n-gram word overlap check (>= 75% sequential token match)
  const quoteWords = normQuote.split(' ').filter((w) => w.length > 2);
  if (quoteWords.length >= 4) {
    const fullWords = new Set(normFull.split(' '));
    let matchedWords = 0;
    for (const w of quoteWords) {
      if (fullWords.has(w)) matchedWords += 1;
    }
    const ratio = matchedWords / quoteWords.length;

    // Also require at least one 4-word contiguous phrase match
    let phraseMatch = false;
    for (let i = 0; i <= quoteWords.length - 4; i++) {
      const phrase = quoteWords.slice(i, i + 4).join(' ');
      if (normFull.includes(phrase)) {
        phraseMatch = true;
        const page = findPageForNormalizedQuote(phrase, pages);
        return { verified: true, matchedPage: page, matchConfidence: Number(ratio.toFixed(2)) };
      }
    }

    if (ratio >= 0.85 && phraseMatch) {
      return { verified: true, matchedPage: null, matchConfidence: Number(ratio.toFixed(2)) };
    }
  }

  return { verified: false, matchedPage: null, matchConfidence: 0 };
}

function findPageForNormalizedQuote(normSnippet: string, pages: DocumentPage[]): number | null {
  for (const p of pages) {
    if (normalizeForMatch(p.text).includes(normSnippet)) {
      return p.pageNumber;
    }
  }
  return null;
}
