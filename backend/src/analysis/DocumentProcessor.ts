import crypto from 'crypto';
import fs from 'fs';
import mammoth from 'mammoth';
import { PDFParse } from 'pdf-parse';
import { DocumentChunk, DocumentPage } from '../../../shared/types.ts';

export class DocumentProcessingError extends Error {
  public readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'DocumentProcessingError';
    this.statusCode = statusCode;
  }
}

export function validateFileSignature(buffer: Buffer, ext: string): { valid: boolean; reason?: string } {
  if (buffer.length === 0) {
    return { valid: false, reason: 'Uploaded file is empty.' };
  }

  if (ext === 'pdf') {
    // Per PDF spec, %PDF- header must appear within the first 1024 bytes
    const head = buffer.subarray(0, Math.min(buffer.length, 1024));
    if (!head.includes(Buffer.from('%PDF-'))) {
      return { valid: false, reason: 'File signature does not match valid PDF (%PDF-).' };
    }
    return { valid: true };
  }

  if (ext === 'docx') {
    // DOCX is a ZIP container starting with PK\x03\x04
    if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b || buffer[2] !== 0x03 || buffer[3] !== 0x04) {
      return { valid: false, reason: 'File signature does not match valid DOCX/OOXML archive.' };
    }
    return { valid: true };
  }

  if (ext === 'txt') {
    // Reject binary files containing NUL bytes
    const sample = buffer.subarray(0, Math.min(buffer.length, 4096));
    if (sample.includes(0x00)) {
      return { valid: false, reason: 'File contains binary NUL bytes and is not valid plain text.' };
    }
    return { valid: true };
  }

  return { valid: false, reason: `Unsupported file extension: ${ext}` };
}

export async function extractDocumentText(
  filePath: string,
  extension: 'pdf' | 'docx' | 'txt'
): Promise<{ text: string; pages: DocumentPage[] }> {
  const buffer = fs.readFileSync(filePath);

  if (extension === 'pdf') {
    const parser = new PDFParse({ data: new Uint8Array(buffer) });
    try {
      const result = await parser.getText();
      const rawPages = Array.isArray(result.pages)
        ? result.pages.map((p) => String(p.text || '').replace(/\s+/g, ' ').trim())
        : [];
      const cleanedFallback = String(result.text || '')
        .replace(/--\s*\d+\s+of\s+\d+\s*--/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      const hasPageText = rawPages.some((p) => p.length > 0);
      const pageStrings = hasPageText ? rawPages : [cleanedFallback];
      const fullText = pageStrings.filter(Boolean).join('\n\n').trim();
      const pages = buildPages(pageStrings);
      return { text: fullText, pages };
    } catch (err: any) {
      const name = String(err?.name || '');
      const msg = String(err?.message || '');
      if (name === 'PasswordException' || /password/i.test(msg)) {
        throw new DocumentProcessingError(
          'Uploaded PDF is password-protected or encrypted. Please remove the password and re-upload.',
          400
        );
      }
      if (name === 'InvalidPDFException' || name === 'FormatError' || /invalid pdf/i.test(msg)) {
        throw new DocumentProcessingError(
          'Uploaded PDF appears corrupted or malformed. Please re-export as a standard PDF and try again.',
          400
        );
      }
      throw err;
    } finally {
      await parser.destroy().catch(() => {});
    }
  }

  if (extension === 'docx') {
    try {
      const result = await mammoth.extractRawText({ buffer });
      const text = (result.value || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim();
      const pages = paginateTextByLength(text, 2800);
      return { text, pages };
    } catch (err: any) {
      throw new DocumentProcessingError(
        `Unable to read DOCX archive (${err instanceof Error ? err.message : 'invalid OOXML structure'}).`,
        400
      );
    }
  }

  const text = buffer
    .toString('utf-8')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .trim();
  const pages = paginateTextByLength(text, 2800);
  return { text, pages };
}

function buildPages(pageStrings: string[]): DocumentPage[] {
  const pages: DocumentPage[] = [];
  let offset = 0;
  pageStrings.forEach((raw, idx) => {
    const pageText = raw.trim();
    const startOffset = offset;
    const endOffset = startOffset + pageText.length;
    pages.push({
      pageNumber: idx + 1,
      startOffset,
      endOffset,
      text: pageText,
    });
    offset = endOffset + 2;
  });
  return pages;
}

export function paginateTextByLength(text: string, charsPerPage = 2800): DocumentPage[] {
  if (!text) return [{ pageNumber: 1, startOffset: 0, endOffset: 0, text: '' }];
  const pages: DocumentPage[] = [];
  let cursor = 0;
  let pageNum = 1;
  while (cursor < text.length) {
    let end = Math.min(text.length, cursor + charsPerPage);
    if (end < text.length) {
      const nl = text.lastIndexOf('\n', end);
      if (nl > cursor + charsPerPage * 0.6) {
        end = nl + 1;
      }
    }
    const slice = text.slice(cursor, end);
    pages.push({
      pageNumber: pageNum,
      startOffset: cursor,
      endOffset: end,
      text: slice,
    });
    cursor = end;
    pageNum += 1;
  }
  return pages;
}

export function computeSha256(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function buildClauseAwareChunks(
  text: string,
  pages: DocumentPage[],
  maxChunkChars = 15000,
  overlapChars = 350
): DocumentChunk[] {
  if (!text.trim()) return [];

  // Split by numbered section headers / clause boundaries when present
  const sectionPattern = /\n(?=(?:\d+\.(?:\d+\.)*\s+[A-Z]|Section\s+\d+|ARTICLE\s+[IVX0-9]+|CLAUSE\s+\d+))/gi;
  const rawSections = text.split(sectionPattern);

  const chunks: DocumentChunk[] = [];
  let currentBuffer = '';
  let currentStartOffset = 0;
  let runningOffset = 0;

  const findPageRange = (start: number, end: number): { pageStart: number; pageEnd: number } => {
    const matching = pages.filter((p) => p.endOffset >= start && p.startOffset <= end);
    if (matching.length === 0) return { pageStart: 1, pageEnd: Math.max(1, pages.length) };
    return {
      pageStart: matching[0].pageNumber,
      pageEnd: matching[matching.length - 1].pageNumber,
    };
  };

  const pushChunk = (chunkText: string, startOffset: number, endOffset: number) => {
    const trimmed = chunkText.trim();
    if (!trimmed) return;
    const firstLine = trimmed.split('\n')[0]?.slice(0, 80) || `Chunk ${chunks.length + 1}`;
    const { pageStart, pageEnd } = findPageRange(startOffset, endOffset);
    chunks.push({
      chunkIndex: chunks.length,
      heading: firstLine,
      pageStart,
      pageEnd,
      startOffset,
      endOffset,
      text: trimmed,
      tokenEstimate: Math.ceil(trimmed.length / 4),
    });
  };

  for (const section of rawSections) {
    if (currentBuffer.length + section.length > maxChunkChars && currentBuffer.length > 0) {
      const endOffset = currentStartOffset + currentBuffer.length;
      pushChunk(currentBuffer, currentStartOffset, endOffset);
      const overlap = currentBuffer.slice(-Math.min(overlapChars, currentBuffer.length));
      currentStartOffset = Math.max(0, endOffset - overlap.length);
      currentBuffer = overlap + '\n' + section;
    } else {
      if (!currentBuffer) {
        currentStartOffset = runningOffset;
      }
      currentBuffer += (currentBuffer ? '\n' : '') + section;
    }
    runningOffset += section.length + 1;

    // Handle single giant section exceeding maxChunkChars
    while (currentBuffer.length > maxChunkChars * 1.35) {
      const slice = currentBuffer.slice(0, maxChunkChars);
      const endOffset = currentStartOffset + slice.length;
      pushChunk(slice, currentStartOffset, endOffset);
      const overlap = slice.slice(-overlapChars);
      currentBuffer = overlap + currentBuffer.slice(maxChunkChars);
      currentStartOffset = Math.max(0, endOffset - overlap.length);
    }
  }

  if (currentBuffer.trim()) {
    pushChunk(currentBuffer, currentStartOffset, currentStartOffset + currentBuffer.length);
  }

  return chunks;
}
