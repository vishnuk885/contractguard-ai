import crypto from 'crypto';
import fs from 'fs';
import mammoth from 'mammoth';
import { PDFParse } from 'pdf-parse';
import { getLegalDocumentTypeLabel } from '../../../shared/legalDocumentTypes.ts';
import {
  ContractCategory,
  CrossClauseConflict,
  DocumentChunk,
  DocumentPage,
  DocumentTypeDetection,
  IncompleteDraftReport,
  IncompletePlaceholderItem,
} from '../../../shared/types.ts';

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
    const head = buffer.subarray(0, Math.min(buffer.length, 1024));
    if (!head.includes(Buffer.from('%PDF-'))) {
      return { valid: false, reason: 'File signature does not match valid PDF (%PDF-).' };
    }
    return { valid: true };
  }

  if (ext === 'docx') {
    if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b || buffer[2] !== 0x03 || buffer[3] !== 0x04) {
      return { valid: false, reason: 'File signature does not match valid DOCX/OOXML archive.' };
    }
    return { valid: true };
  }

  if (ext === 'doc') {
    const isOle = buffer.length >= 4 && buffer[0] === 0xd0 && buffer[1] === 0xcf && buffer[2] === 0x11 && buffer[3] === 0xe0;
    const isZip = buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b;
    const isTextDoc = !buffer.subarray(0, Math.min(buffer.length, 512)).includes(0x00);
    if (!isOle && !isZip && !isTextDoc) {
      return { valid: false, reason: 'File signature does not match valid .doc document.' };
    }
    return { valid: true };
  }

  if (ext === 'txt') {
    const sample = buffer.subarray(0, Math.min(buffer.length, 4096));
    if (sample.includes(0x00)) {
      return { valid: false, reason: 'File contains binary NUL bytes and is not valid plain text.' };
    }
    return { valid: true };
  }

  return { valid: false, reason: `Unsupported file extension: ${ext}` };
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, code) => {
      const n = Number(code);
      return Number.isFinite(n) ? String.fromCharCode(n) : '';
    });
}

function stripTags(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(?:p|div|li|h[1-6])>/gi, '\n')
      .replace(/<[^>]+>/g, '')
  )
    .replace(/[ \t]+/g, ' ')
    .trim();
}

export function convertMammothHtmlToStructuredText(html: string): string {
  if (!html || !html.trim()) return '';
  let work = html;

  // Preserve table row/column alignment cleanly as pipe-delimited rows
  work = work.replace(/<table[\s\S]*?<\/table>/gi, (tableHtml) => {
    const rows: string[] = [];
    const trMatches = tableHtml.match(/<tr[\s\S]*?<\/tr>/gi) || [];
    for (const tr of trMatches) {
      const cells = (tr.match(/<(?:th|td)[\s\S]*?<\/(?:th|td)>/gi) || []).map((cell) =>
        stripTags(cell).replace(/\s*\n+\s*/g, ' ').trim()
      );
      if (cells.some(Boolean)) {
        rows.push(cells.join(' | '));
      }
    }
    return rows.length > 0 ? `\n${rows.join('\n')}\n\n` : '\n';
  });

  // Preserve headings, list items, and paragraph breaks
  work = work
    .replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, _lvl, inner) => `\n\n${stripTags(inner)}\n`)
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_m, inner) => `\n- ${stripTags(inner)}`)
    .replace(/<p[^>]*>([\s\S]*?)<\/p>/gi, (_m, inner) => {
      const cleaned = stripTags(inner);
      return cleaned ? `\n${cleaned}\n` : '\n';
    })
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '');

  return decodeHtmlEntities(work)
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function normalizeExtractedPageText(raw: string): string {
  if (!raw) return '';
  const cleaned = raw
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\f/g, '\n')
    .replace(/--\s*\d+\s+of\s+\d+\s*--/gi, '');

  const lines = cleaned.split('\n').map((line) => {
    const trimmedRight = line.replace(/[ \t]+$/g, '');
    const trimmed = trimmedRight.trim();
    if (!trimmed) return '';
    // Preserve wide column spacing (4+ spaces or tabs) as readable pipe separators when it looks tabular
    const wideSegments = trimmed.split(/\t+|\s{4,}/).map((s) => s.trim()).filter(Boolean);
    if (wideSegments.length >= 2 && wideSegments.every((s) => s.length <= 64)) {
      return wideSegments.join(' | ');
    }
    return trimmed.replace(/[ \t]{2,}/g, ' ');
  });

  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export async function extractDocumentText(
  filePath: string,
  extension: 'pdf' | 'docx' | 'doc' | 'txt'
): Promise<{ text: string; pages: DocumentPage[] }> {
  const buffer = fs.readFileSync(filePath);

  if (extension === 'pdf') {
    const parser = new PDFParse({ data: new Uint8Array(buffer) });
    try {
      const result = await parser.getText();
      const rawPages = Array.isArray(result.pages)
        ? result.pages.map((p) => normalizeExtractedPageText(String(p.text || '')))
        : [];
      const cleanedFallback = normalizeExtractedPageText(String(result.text || ''));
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
      if (
        name === 'InvalidPDFException' ||
        name === 'FormatError' ||
        /invalid pdf|corrupt|xref|startxref|eof/i.test(msg)
      ) {
        throw new DocumentProcessingError(
          'Uploaded PDF appears corrupted or malformed. Please re-export as a standard PDF and try again.',
          400
        );
      }
      throw new DocumentProcessingError(
        `Unable to parse PDF document (${msg || 'unexpected parser failure'}).`,
        400
      );
    } finally {
      await parser.destroy().catch(() => {});
    }
  }

  if (extension === 'docx') {
    try {
      const [rawRes, htmlRes] = await Promise.all([
        mammoth.extractRawText({ buffer }),
        mammoth.convertToHtml({ buffer }).catch(() => ({ value: '' })),
      ]);
      const hasStructuredMarkup = /<(?:table|h[1-6]|li)[\s>]/i.test(htmlRes.value || '');
      const htmlText = hasStructuredMarkup ? convertMammothHtmlToStructuredText(htmlRes.value || '') : '';
      const rawText = normalizeExtractedPageText(rawRes.value || '');
      const text = (htmlText && htmlText.length >= rawText.length * 0.65 ? htmlText : rawText).trim();
      const pages = paginateTextByLength(text, 2800);
      return { text, pages };
    } catch (err: any) {
      throw new DocumentProcessingError(
        `Unable to read DOCX archive (${err instanceof Error ? err.message : 'invalid OOXML structure'}).`,
        400
      );
    }
  }

  if (extension === 'doc') {
    if (buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b) {
      try {
        const rawRes = await mammoth.extractRawText({ buffer });
        const text = normalizeExtractedPageText(rawRes.value || '');
        if (text.length >= 20) return { text, pages: paginateTextByLength(text, 2800) };
      } catch {
        // continue
      }
    }
    const rawStr = buffer.toString('utf-8').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]+/g, ' ');
    const text = normalizeExtractedPageText(rawStr);
    return { text, pages: paginateTextByLength(text, 2800) };
  }

  const text = normalizeExtractedPageText(buffer.toString('utf-8'));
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

interface CategoryRule {
  category: ContractCategory;
  titlePatterns: RegExp[];
  bodyPatterns: Array<{ regex: RegExp; weight: number; label: string }>;
}

const CATEGORY_RULES: CategoryRule[] = [
  {
    category: 'Mutual_NDA',
    titlePatterns: [/mutual\s+non[-\s]?disclosure|mutual\s+confidentiality/i],
    bodyPatterns: [
      { regex: /mutual\s+non[-\s]?disclosure|mutually\s+disclose/i, weight: 5, label: 'mutual NDA language' },
      { regex: /disclosing\s+party.*receiving\s+party|each\s+party\s+may\s+disclose/i, weight: 3, label: 'bilateral confidentiality obligations' },
    ],
  },
  {
    category: 'NDA',
    titlePatterns: [/non[-\s]?disclosure\s+agreement|\bnda\b|confidentiality\s+agreement/i],
    bodyPatterns: [
      { regex: /confidential\s+information/i, weight: 3, label: 'confidential information clause' },
      { regex: /disclosing\s+party|receiving\s+party|recipient\s+shall\s+not\s+disclose/i, weight: 3, label: 'non-disclosure duties' },
      { regex: /trade\s+secrets?|return\s+or\s+destroy/i, weight: 2, label: 'secrecy & return provisions' },
    ],
  },
  {
    category: 'DPA',
    titlePatterns: [/data\s+processing\s+(?:addendum|agreement)|\bdpa\b/i],
    bodyPatterns: [
      { regex: /data\s+controller|data\s+processor|sub-?processor/i, weight: 4, label: 'controller/processor roles' },
      { regex: /personal\s+data|\bgdpr\b|\bccpa\b|data\s+subject/i, weight: 3, label: 'privacy & data protection scope' },
    ],
  },
  {
    category: 'GDPR_SCC',
    titlePatterns: [/standard\s+contractual\s+clauses|\bsccs\b/i],
    bodyPatterns: [
      { regex: /data\s+exporter|data\s+importer|third\s+country\s+transfer/i, weight: 5, label: 'SCC exporter/importer roles' },
    ],
  },
  {
    category: 'BAA_HIPAA',
    titlePatterns: [/business\s+associate\s+agreement|\bbaa\b/i],
    bodyPatterns: [
      { regex: /protected\s+health\s+information|\bphi\b|\bhipaa\b|covered\s+entity/i, weight: 5, label: 'HIPAA/PHI provisions' },
    ],
  },
  {
    category: 'Cloud_Hosting_Agreement',
    titlePatterns: [/cloud\s+(?:infrastructure|hosting|services)\s+agreement/i],
    bodyPatterns: [
      { regex: /\biaas\b|\bpaas\b|data\s+center|colocation|virtual\s+machine|cloud\s+infrastructure/i, weight: 4, label: 'cloud infrastructure terms' },
      { regex: /uptime|availability|service\s+credits?/i, weight: 2, label: 'availability SLA' },
    ],
  },
  {
    category: 'SaaS_Subscription',
    titlePatterns: [/\bsaas\b|software\s+as\s+a\s+service|subscription\s+agreement/i],
    bodyPatterns: [
      { regex: /subscription\s+term|authorized\s+users?|hosted\s+platform|\bsaas\b/i, weight: 4, label: 'SaaS subscription rights' },
      { regex: /uptime|sla|service\s+credits?|tenant|order\s+form/i, weight: 2, label: 'SaaS operational terms' },
    ],
  },
  {
    category: 'Software_License_EULA',
    titlePatterns: [/software\s+licens(?:e|ing)\s+agreement|\beula\b|end[-\s]user\s+license/i],
    bodyPatterns: [
      { regex: /licensor|licensee|licensed\s+software|object\s+code|reverse\s+engineer/i, weight: 4, label: 'software licensing terms' },
    ],
  },
  {
    category: 'Offer_Letter',
    titlePatterns: [/offer\s+letter|letter\s+of\s+employment/i],
    bodyPatterns: [
      { regex: /pleased\s+to\s+offer\s+you|start\s+date|base\s+salary|at-?will\s+employment/i, weight: 4, label: 'employment offer language' },
    ],
  },
  {
    category: 'Independent_Contractor',
    titlePatterns: [/independent\s+contractor|freelance\s+agreement|freelancer\s+agreement/i],
    bodyPatterns: [
      { regex: /independent\s+contractor|freelancer|not\s+an\s+employee|1099|sole\s+responsibility\s+for\s+taxes/i, weight: 5, label: 'independent contractor status' },
    ],
  },
  {
    category: 'Employment',
    titlePatterns: [/employment\s+agreement|employment\s+contract/i],
    bodyPatterns: [
      { regex: /\bemployer\b.*\bemployee\b|\bemployee\b.*\bemployer\b/is, weight: 4, label: 'employer/employee relationship' },
      { regex: /salary|compensation|probation|annual\s+leave|severance|job\s+title|duties/i, weight: 3, label: 'employment compensation & duties' },
    ],
  },
  {
    category: 'Commercial_Lease',
    titlePatterns: [/commercial\s+lease|office\s+lease|retail\s+lease/i],
    bodyPatterns: [
      { regex: /landlord|lessor|lessee|tenant|demised\s+premises|common\s+area\s+maintenance|\bcam\b/i, weight: 4, label: 'commercial lease terminology' },
    ],
  },
  {
    category: 'Residential_Lease',
    titlePatterns: [/residential\s+lease|tenancy\s+agreement|apartment\s+lease/i],
    bodyPatterns: [
      { regex: /landlord|tenant|security\s+deposit|monthly\s+rent|residential\s+premises/i, weight: 4, label: 'residential tenancy terms' },
    ],
  },
  {
    category: 'Lease',
    titlePatterns: [/\blease\s+agreement\b|\brental\s+agreement\b/i],
    bodyPatterns: [
      { regex: /\blandlord\b|\btenant\b|\blessor\b|\blessee\b|\bpremises\b|\bmonthly\s+rent\b|\blease[sd]?\b/i, weight: 4, label: 'lease & rent terms' },
    ],
  },
  {
    category: 'Consulting_Agreement',
    titlePatterns: [/consulting\s+(?:services\s+)?agreement|advisory\s+agreement/i],
    bodyPatterns: [
      { regex: /\bconsultant\b|\badvisory\s+services\b|\bretainer\b|\bhourly\s+rate\b/i, weight: 4, label: 'consulting terms' },
    ],
  },
  {
    category: 'Maintenance_Support_Agreement',
    titlePatterns: [/maintenance\s+(?:and\s+support\s+)?agreement|support\s+agreement/i],
    bodyPatterns: [
      { regex: /preventive\s+maintenance|corrective\s+maintenance|response\s+time|spare\s+parts/i, weight: 4, label: 'maintenance & support obligations' },
    ],
  },
  {
    category: 'Supply_Agreement',
    titlePatterns: [/(?:equipment\s+|goods\s+|product\s+)?supply\s+agreement/i],
    bodyPatterns: [
      { regex: /\bsupplier\b.*\bbuyer\b|\bpurchase\s+order\b|\bdeliver(?:y|ed)\s+products?\b/is, weight: 4, label: 'supply & delivery obligations' },
    ],
  },
  {
    category: 'Purchase_Order',
    titlePatterns: [/purchase\s+order|purchase\s+agreement/i],
    bodyPatterns: [
      { regex: /\bpurchase\s+order\b|\bpo\s+number\b|\bunit\s+price\b|\bquantity\b/i, weight: 4, label: 'purchase order schedule' },
    ],
  },
  {
    category: 'Vendor_Procurement',
    titlePatterns: [/vendor\s+(?:services\s+)?agreement|procurement\s+agreement|supplier\s+agreement/i],
    bodyPatterns: [
      { regex: /\bvendor\b|\bpurchasing\b|\bsupplier\b|\binvoice\b|\bacceptance\s+testing\b/i, weight: 3, label: 'vendor procurement terms' },
    ],
  },
  {
    category: 'Partnership',
    titlePatterns: [/partnership\s+agreement|general\s+partnership/i],
    bodyPatterns: [
      { regex: /general\s+partner|capital\s+contribution|profit\s+and\s+loss|profit\s+sharing/i, weight: 4, label: 'partnership governance & shares' },
    ],
  },
  {
    category: 'Joint_Venture',
    titlePatterns: [/joint\s+venture\s+agreement/i],
    bodyPatterns: [
      { regex: /joint\s+venture|co-venture|deadlock|steering\s+committee/i, weight: 4, label: 'joint venture governance' },
    ],
  },
  {
    category: 'Loan_Credit_Agreement',
    titlePatterns: [/loan\s+agreement|credit\s+(?:facility\s+)?agreement/i],
    bodyPatterns: [
      { regex: /\bborrower\b|\blender\b|\bprincipal\s+amount\b|\binterest\s+rate\b|\bevents?\s+of\s+default\b/i, weight: 4, label: 'lending & credit terms' },
    ],
  },
  {
    category: 'Statement_Of_Work',
    titlePatterns: [/statement\s+of\s+work|\bsow\b/i],
    bodyPatterns: [
      { regex: /statement\s+of\s+work|\bmilestones?\b|\bdeliverables?\b|\bacceptance\s+criteria\b/i, weight: 4, label: 'SOW deliverables & milestones' },
    ],
  },
  {
    category: 'SLA',
    titlePatterns: [/service\s+level\s+agreement|\bsla\b/i],
    bodyPatterns: [
      { regex: /\b99\.\d+%\b|service\s+level|service\s+credit|mean\s+time\s+to\s+(?:repair|respond)/i, weight: 4, label: 'SLA metrics & credits' },
    ],
  },
  {
    category: 'MSA',
    titlePatterns: [/master\s+services?\s+agreement|\bmsa\b/i],
    bodyPatterns: [
      { regex: /master\s+services?\s+agreement|statements?\s+of\s+work|professional\s+services/i, weight: 4, label: 'MSA framework terms' },
    ],
  },
  {
    category: 'Amendment_Addendum',
    titlePatterns: [/(?:first|second|third)?\s*(?:amendment|addendum|rider)\s+to/i],
    bodyPatterns: [
      { regex: /hereby\s+amended|amends\s+and\s+modifies|original\s+agreement/i, weight: 4, label: 'contract amendment language' },
    ],
  },
  {
    category: 'Settlement_Release_Agreement',
    titlePatterns: [/settlement\s+(?:and\s+(?:mutual\s+)?release\s+)?agreement/i],
    bodyPatterns: [
      { regex: /release\s+of\s+claims|settlement\s+amount|without\s+admission\s+of\s+liability/i, weight: 4, label: 'settlement & release terms' },
    ],
  },
  {
    category: 'Terms_Of_Service',
    titlePatterns: [/terms\s+of\s+(?:service|use)/i],
    bodyPatterns: [
      { regex: /acceptable\s+use|account\s+suspension|platform\s+access|terms\s+of\s+service/i, weight: 4, label: 'online terms of service' },
    ],
  },
  {
    category: 'Privacy_Policy_Notice',
    titlePatterns: [/privacy\s+policy|privacy\s+notice/i],
    bodyPatterns: [
      { regex: /we\s+collect\s+information|cookies|data\s+retention|opt[-\s]out|privacy\s+rights/i, weight: 4, label: 'privacy notice disclosures' },
    ],
  },
];

export function detectDocumentCategory(text: string, filename?: string): DocumentTypeDetection {
  const headerSlice = `${filename || ''}\n${text.slice(0, 700)}`;
  let bestCategory: ContractCategory = 'Other';
  let bestScore = 0;
  let bestSignals: string[] = [];

  for (const rule of CATEGORY_RULES) {
    let score = 0;
    const signals: string[] = [];

    for (const tp of rule.titlePatterns) {
      if (tp.test(headerSlice)) {
        score += 8;
        signals.push(`title/header match (${tp.source.slice(0, 32)})`);
      } else if (tp.test(text)) {
        score += 4;
        signals.push(`body heading match`);
      }
    }

    for (const bp of rule.bodyPatterns) {
      if (bp.regex.test(text)) {
        score += bp.weight;
        signals.push(bp.label);
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestCategory = rule.category;
      bestSignals = signals;
    }
  }

  // Fallback general service agreement signal if neither specialized rule nor Other matched strongly
  if (bestScore < 4 && /\bservice\s+agreement\b|\bservices\s+agreement\b/i.test(headerSlice)) {
    bestCategory = 'MSA';
    bestScore = 5;
    bestSignals = ['general service agreement header'];
  }

  if (bestScore < 3) {
    return {
      detectedCategory: 'Other',
      detectedLabel: getLegalDocumentTypeLabel('Other'),
      confidence: 0.45,
      signals: bestSignals.length > 0 ? bestSignals : ['No specialized contract template matched; proceeding with general document analysis'],
      wasAutoDetected: true,
    };
  }

  const confidence = Number(Math.min(0.98, 0.55 + bestScore * 0.045).toFixed(2));
  return {
    detectedCategory: bestCategory,
    detectedLabel: getLegalDocumentTypeLabel(bestCategory),
    confidence,
    signals: bestSignals.slice(0, 4),
    wasAutoDetected: true,
  };
}

export function detectDeterministicContradictions(text: string): CrossClauseConflict[] {
  const conflicts: CrossClauseConflict[] = [];
  if (!text || text.trim().length < 20) return conflicts;

  // 1. Conflicting Payment Window / Net Terms (e.g., Net 15 vs Net 90 or "within 15 days" vs "within 60 days")
  const paymentDayMatches: Array<{ raw: string; days: number }> = [];
  const netRegex = /\bnet[-\s]*(\d{1,3})\b/gi;
  let m: RegExpExecArray | null;
  while ((m = netRegex.exec(text)) !== null) {
    paymentDayMatches.push({ raw: m[0].trim(), days: Number(m[1]) });
  }
  const invoiceDaysRegex = /(?:pay(?:ment|able)?|invoice[ds]?)[^.\n]{0,60}?\bwithin\s+(\d{1,3})\s*(?:calendar\s+|business\s+)?days\b/gi;
  while ((m = invoiceDaysRegex.exec(text)) !== null) {
    paymentDayMatches.push({ raw: `within ${m[1]} days`, days: Number(m[1]) });
  }
  const uniquePayDays = Array.from(new Map(paymentDayMatches.map((x) => [x.days, x.raw])).entries());
  if (uniquePayDays.length >= 2) {
    const values = uniquePayDays.map(([, raw]) => raw);
    conflicts.push({
      conflictId: 'CONF-PAY-TERM-MISMATCH',
      clauseIds: ['C-PAY-1', 'C-PAY-2'],
      clauseTitles: ['Payment Terms (Clause A)', 'Payment Terms (Clause B)'],
      severity: 'HIGH',
      description: `Contradictory payment timelines detected across clauses: ${values.join(' vs ')}.`,
      impact: 'Conflicting invoice due dates cause billing disputes, delayed cash flow, and premature late-fee assertions.',
      recommendation: `Specify a single controlling payment window (choose between ${values.join(' or ')}) and delete the conflicting reference.`,
      conflictingValues: values,
      isNumericOrDateContradiction: true,
    });
  }

  // 2. Conflicting Total Fee / Contract Value / Cap Amounts across sections
  const feeAmountRegex =
    /(?:total\s+(?:contract\s+)?(?:value|fee|price|consideration)|aggregate\s+(?:fee|contract\s+price)|annual\s+fee|fees?\s+shall\s+(?:be|equal)|maximum\s+aggregate\s+liability(?:\s+shall\s+not\s+exceed)?)\s*[:\-]?\s*(?:is|of|at|to)?\s*((?:USD|US\$|\$|EUR|€|GBP|£|INR|Rs\.?)\s*[\d,]+(?:\.\d{1,2})?)/gi;
  const feeAmountBeforeLabelRegex =
    /((?:USD|US\$|\$|EUR|€|GBP|£|INR|Rs\.?)\s*[\d,]+(?:\.\d{1,2})?)\s*(?:per\s+year|annually|annual\s+fee|total\s+(?:contract\s+)?(?:value|fee|price)|aggregate\s+(?:fee|liability|cap)|liability\s+cap)/gi;
  const feeMentions: Array<{ raw: string; numeric: number; scope: 'cap' | 'fee' }> = [];
  const seenOffsets = new Set<number>();
  for (const regex of [feeAmountRegex, feeAmountBeforeLabelRegex]) {
    while ((m = regex.exec(text)) !== null) {
      const rawAmt = m[1].trim();
      const numeric = Number(rawAmt.replace(/[^\d.]/g, ''));
      const amtOffset = m.index + m[0].indexOf(m[1]);
      if (Number.isFinite(numeric) && numeric > 0 && !seenOffsets.has(amtOffset)) {
        seenOffsets.add(amtOffset);
        const scope = /liability|cap/i.test(m[0]) ? 'cap' : 'fee';
        feeMentions.push({ raw: rawAmt, numeric, scope });
      }
    }
  }
  for (const scope of ['fee', 'cap'] as const) {
    const scoped = feeMentions.filter((f) => f.scope === scope);
    const distinctAmounts = Array.from(new Map(scoped.map((f) => [f.numeric, f.raw])).entries());
    if (distinctAmounts.length >= 2) {
      const values = distinctAmounts.map(([, raw]) => raw);
      conflicts.push({
        conflictId: scope === 'cap' ? 'CONF-CAP-AMOUNT-MISMATCH' : 'CONF-FEE-AMOUNT-MISMATCH',
        clauseIds: scope === 'cap' ? ['C-LIAB-1', 'C-LIAB-2'] : ['C-FEE-1', 'C-FEE-2'],
        clauseTitles: scope === 'cap' ? ['Liability Cap (Clause A)', 'Liability Cap (Clause B)'] : ['Contract Value / Fees (Clause A)', 'Contract Value / Fees (Clause B)'],
        severity: 'CRITICAL',
        description: `Contradictory ${scope === 'cap' ? 'liability cap' : 'total contract fee/value'} figures found: ${values.join(' vs ')}.`,
        impact: `Two incompatible financial figures (${values.join(' and ')}) create direct exposure to pricing or cap litigation.`,
        recommendation: `Reconcile and explicitly state the single controlling ${scope === 'cap' ? 'liability cap' : 'total fee'} amount (${values.join(' vs ')}).`,
        conflictingValues: values,
        isNumericOrDateContradiction: true,
      });
    }
  }

  // 3. Conflicting Effective Dates or Expiration Preceding Effective Date
  const effectiveMatches = Array.from(
    text.matchAll(/(?:effective\s+date|commencement\s+date|effective\s+as\s+of)\s*[:\-]?\s*([A-Za-z]+\s+\d{1,2},?\s+\d{4}|\d{1,2}\s+[A-Za-z]+\s+\d{4}|\d{4}-\d{2}-\d{2})/gi)
  ).map((match) => match[1].trim());
  const uniqueEffective = Array.from(new Set(effectiveMatches.map((d) => d.replace(/\s+/g, ' '))));
  if (uniqueEffective.length >= 2) {
    conflicts.push({
      conflictId: 'CONF-EFF-DATE-MISMATCH',
      clauseIds: ['C-DATE-1', 'C-DATE-2'],
      clauseTitles: ['Effective Date (Header)', 'Commencement / Effective Date (Body)'],
      severity: 'HIGH',
      description: `Conflicting effective/commencement dates stated in the document: ${uniqueEffective.join(' vs ')}.`,
      impact: 'Ambiguity over when contractual obligations, term clocks, and warranties take legal effect.',
      recommendation: 'Harmonize all references to a single Effective Date.',
      conflictingValues: uniqueEffective,
      isNumericOrDateContradiction: true,
    });
  }

  const expMatch = text.match(/(?:expiration\s+date|expires?\s+on|end\s+date)\s*[:\-]?\s*([A-Za-z]+\s+\d{1,2},?\s+\d{4}|\d{1,2}\s+[A-Za-z]+\s+\d{4}|\d{4}-\d{2}-\d{2})/i);
  if (uniqueEffective[0] && expMatch?.[1]) {
    const startTs = Date.parse(uniqueEffective[0]);
    const endTs = Date.parse(expMatch[1]);
    if (Number.isFinite(startTs) && Number.isFinite(endTs) && endTs < startTs) {
      conflicts.push({
        conflictId: 'CONF-DATE-CHRONOLOGY',
        clauseIds: ['C-EFF', 'C-EXP'],
        clauseTitles: ['Effective Date', 'Expiration Date'],
        severity: 'CRITICAL',
        description: `Expiration Date (${expMatch[1]}) precedes Effective Date (${uniqueEffective[0]}).`,
        impact: 'Logically impossible contract term renders duration and termination rights unenforceable.',
        recommendation: 'Correct Effective Date and Expiration Date chronology prior to execution.',
        conflictingValues: [uniqueEffective[0], expMatch[1]],
        isNumericOrDateContradiction: true,
      });
    }
  }

  // 4. Conflicting Termination Notice Windows (excluding auto-renewal vs termination handled by CONF-AUTOREN-TERM)
  const termNotices = Array.from(
    text.matchAll(/(?:terminat(?:e|ion)|cancel(?:lation)?)[^.\n]{0,80}?(\d{1,3})\s*(?:calendar\s+|business\s+)?days?(?:'|’)?(?:\s*prior)?\s*(?:written\s+)?notice/gi)
  ).map((match) => `${match[1]} days`);
  const uniqueTermDays = Array.from(new Set(termNotices.map((s) => s.toLowerCase())));
  if (uniqueTermDays.length >= 2) {
    conflicts.push({
      conflictId: 'CONF-TERM-NOTICE-MISMATCH',
      clauseIds: ['C-TERM-1', 'C-TERM-2'],
      clauseTitles: ['Termination Notice A', 'Termination Notice B'],
      severity: 'HIGH',
      description: `Conflicting termination notice periods detected: ${uniqueTermDays.join(' vs ')}.`,
      impact: 'Parties may dispute whether a termination notice satisfied the required advance window.',
      recommendation: 'Align all termination-for-convenience / cancellation notice periods to one timeframe.',
      conflictingValues: uniqueTermDays,
      isNumericOrDateContradiction: true,
    });
  }

  // 5. Auto-renewal vs No-renewal contradiction
  if (
    /(?:shall\s+)?auto(?:matically)?[-\s]?renews?/i.test(text) &&
    /(?:shall|does|will)\s+not\s+(?:auto(?:matically)?[-\s]?)?renew|no\s+automatic\s+renewal|expires?\s+automatically\s+without\s+renewal/i.test(text)
  ) {
    conflicts.push({
      conflictId: 'CONF-RENEWAL-LOGIC',
      clauseIds: ['C-REN-1', 'C-REN-2'],
      clauseTitles: ['Renewal Clause', 'Expiration / Non-Renewal Clause'],
      severity: 'HIGH',
      description: 'Document simultaneously states automatic renewal and prohibits automatic renewal.',
      impact: 'Creates acute ambiguity at term end over whether services continue or terminate automatically.',
      recommendation: 'Retain only one renewal mechanism (either opt-out auto-renewal or fixed expiration).',
      conflictingValues: ['automatic renewal', 'no automatic renewal'],
      isNumericOrDateContradiction: false,
    });
  }

  // 6. Governing Law Jurisdiction Mismatch
  const govLawMatches = Array.from(
    text.matchAll(/(?:[Gg]overned\s+by(?:\s+and\s+construed\s+in\s+accordance\s+with)?\s+the\s+laws\s+of|[Cc]ourts\s+of(?:\s+the)?)\s+(?:the\s+[Ss]tate\s+of\s+)?([A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+){0,2})/g)
  )
    .map((match) => match[1].replace(/\b(without|and|having|shall)\b.*$/i, '').trim())
    .filter((j) => j.length >= 3);
  const uniqueJurisdictions = Array.from(new Set(govLawMatches));
  if (uniqueJurisdictions.length >= 2) {
    conflicts.push({
      conflictId: 'CONF-GOV-JURISDICTION-MISMATCH',
      clauseIds: ['C-GOV-1', 'C-GOV-2'],
      clauseTitles: ['Governing Law A', 'Jurisdiction / Venue B'],
      severity: 'HIGH',
      description: `Conflicting governing laws or court jurisdictions referenced: ${uniqueJurisdictions.join(' vs ')}.`,
      impact: 'Competing legal regimes trigger forum-shopping and conflict-of-laws litigation.',
      recommendation: 'Harmonize governing law and exclusive venue to a single jurisdiction.',
      conflictingValues: uniqueJurisdictions,
      isNumericOrDateContradiction: false,
    });
  }

  return conflicts;
}

const EXPECTED_CORE_SECTIONS: Record<string, Array<{ label: string; regex: RegExp }>> = {
  NDA: [
    { label: 'Disclosing / Receiving Parties', regex: /disclosing|receiving|party|parties/i },
    { label: 'Definition of Confidential Information', regex: /confidential\s+information|proprietary/i },
    { label: 'Permitted Use & Non-Disclosure Obligations', regex: /shall\s+not\s+disclose|non-disclosure|use\s+solely/i },
    { label: 'Confidentiality Term / Survival', regex: /term|years|survive|return\s+or\s+destroy/i },
    { label: 'Governing Law', regex: /governing\s+law|jurisdiction/i },
  ],
  Lease: [
    { label: 'Landlord & Tenant Identification', regex: /landlord|tenant|lessor|lessee/i },
    { label: 'Premises Description', regex: /premises|property|address|unit|square\s+feet/i },
    { label: 'Rent & Payment Schedule', regex: /rent|deposit|monthly|payment/i },
    { label: 'Lease Term', regex: /term|commence|expire|months|years/i },
    { label: 'Maintenance / Termination & Default', regex: /repair|maintenance|default|terminat/i },
  ],
  Employment: [
    { label: 'Employer & Employee Identification', regex: /employer|employee|company/i },
    { label: 'Role / Duties', regex: /position|title|duties|responsibilities/i },
    { label: 'Compensation / Salary', regex: /salary|compensation|wage|bonus|benefits/i },
    { label: 'Termination / Notice', regex: /terminat|at-will|notice|severance/i },
  ],
  Other: [
    { label: 'Identified Parties', regex: /between|party|parties|buyer|seller|client|vendor|provider|company/i },
    { label: 'Scope / Subject Matter', regex: /purpose|scope|services|products|subject|agrees\s+to/i },
    { label: 'Effective Date / Term', regex: /effective\s+date|dated|term|\b\d{4}\b/i },
  ],
};

function getSectionExpectations(category: ContractCategory): Array<{ label: string; regex: RegExp }> {
  if (category === 'NDA' || category === 'Mutual_NDA' || category === 'Confidentiality_NonUse') {
    return EXPECTED_CORE_SECTIONS.NDA;
  }
  if (category === 'Lease' || category === 'Commercial_Lease' || category === 'Residential_Lease' || category === 'Sublease_Agreement') {
    return EXPECTED_CORE_SECTIONS.Lease;
  }
  if (category === 'Employment' || category === 'Executive_Employment' || category === 'Offer_Letter') {
    return EXPECTED_CORE_SECTIONS.Employment;
  }
  if (category === 'Other') {
    return EXPECTED_CORE_SECTIONS.Other;
  }
  return [
    { label: 'Identified Parties', regex: /between|party|parties|buyer|supplier|client|vendor|provider|licensor|licensee/i },
    { label: 'Scope / Deliverables / Purpose', regex: /scope|purpose|services|deliverables|products|software|license|agrees\s+to/i },
    { label: 'Financial / Payment Terms', regex: /fee|price|payment|invoice|compensation|value|\$|usd|inr|eur/i },
    { label: 'Term / Termination', regex: /term|duration|terminat|expire/i },
    { label: 'Governing Law / Dispute Resolution', regex: /governing\s+law|jurisdiction|arbitration|venue/i },
  ];
}

export function detectPlaceholdersAndCompleteness(
  text: string,
  category: ContractCategory,
  contradictionsCount = 0
): IncompleteDraftReport {
  const lines = text.split('\n');
  const words = text.trim().split(/\s+/).filter(Boolean);
  const wordCount = words.length;
  const isShortDocument = wordCount < 60 || lines.filter((l) => l.trim()).length <= 4;

  const placeholders: IncompletePlaceholderItem[] = [];
  const pushPlaceholder = (
    item: IncompletePlaceholderItem
  ) => {
    if (placeholders.length < 40 && !placeholders.some((p) => p.lineNumber === item.lineNumber && p.text === item.text)) {
      placeholders.push(item);
    }
  };

  lines.forEach((rawLine, idx) => {
    const lineNum = idx + 1;
    const line = rawLine.trim();
    if (!line) return;

    // Bracket / chevron placeholders like [TBD], [PARTY A], [INSERT DATE], <<Name>>, <Date>
    const bracketMatches = line.match(/(\[[^\]\n]{1,60}\]|<<[^>\n]{1,60}>>|<[A-Z_ ]{2,40}>)/g) || [];
    for (const bm of bracketMatches) {
      if (!/^\[(?:\d+|citation|page)\]$/i.test(bm)) {
        pushPlaceholder({
          text: bm,
          kind: 'BRACKET_PLACEHOLDER',
          lineNumber: lineNum,
          context: line.slice(0, 140),
        });
      }
    }

    // Blank fill-in lines ____ or _ _ _ or - - -
    const blankMatches = line.match(/(_{3,}|(?:_\s+){2,}_|(?:-+\s+){2,}-+|\.{4,})/g) || [];
    for (const bl of blankMatches) {
      const kind = /signature|signed|by:|authorized|date:/i.test(line)
        ? 'UNSIGNED_SIGNATURE'
        : 'BLANK_LINE';
      pushPlaceholder({
        text: bl,
        kind,
        lineNumber: lineNum,
        context: line.slice(0, 140),
      });
    }

    // TBD / TBC / TO BE DETERMINED / INSERT markers
    const tbdMatches = line.match(/\b(?:TBD|TBC|TO BE DETERMINED|TO BE AGREED|TO BE CONFIRMED|TO BE SUPPLIED|INSERT\s+(?:NAME|DATE|AMOUNT|STATE|COUNTY|ADDRESS))\b/gi) || [];
    for (const tm of tbdMatches) {
      pushPlaceholder({
        text: tm,
        kind: 'TBD_MARKER',
        lineNumber: lineNum,
        context: line.slice(0, 140),
      });
    }

    // Empty heading immediately followed by another heading or EOF
    const isHeading = /^(?:ARTICLE\s+[IVXLCDM\d]+|SECTION\s+\d+(?:\.\d+)*|\d+\.\s+[A-Z][A-Za-z0-9 &/-]{2,60})[:.]?$/.test(line);
    if (isHeading) {
      let nextNonEmpty: string | null = null;
      for (let j = idx + 1; j < lines.length; j++) {
        if (lines[j].trim()) {
          nextNonEmpty = lines[j].trim();
          break;
        }
      }
      if (
        nextNonEmpty === null ||
        /^(?:ARTICLE\s+[IVXLCDM\d]+|SECTION\s+\d+(?:\.\d+)*|\d+\.\s+[A-Z][A-Za-z0-9 &/-]{2,60})/.test(nextNonEmpty)
      ) {
        pushPlaceholder({
          text: line,
          kind: 'EMPTY_SECTION',
          lineNumber: lineNum,
          context: nextNonEmpty ? `Empty section before "${nextNonEmpty.slice(0, 60)}"` : 'Empty section at end of document',
        });
      }
    }
  });

  // Cut-off clause at end of document
  const trimmedEnd = text.trim();
  const lastLine = trimmedEnd.split('\n').filter((l) => l.trim()).slice(-1)[0]?.trim() || '';
  if (
    lastLine.length > 0 &&
    (/(?:,|;|including|such\s+as|pursuant\s+to|in\s+the\s+event\s+of|shall|and|or|\.\.\.|-|—)$/i.test(lastLine) ||
      (!/[.!?)"'\]]$/.test(lastLine) && lastLine.split(/\s+/).length >= 5 && !/signature|date|witness|party/i.test(lastLine)))
  ) {
    pushPlaceholder({
      text: lastLine.slice(-80),
      kind: 'CUTOFF_CLAUSE',
      lineNumber: lines.length,
      context: 'Document ends mid-clause or without terminal punctuation.',
    });
  }

  // Signature block detection
  const hasSignatureHeader = /\bIN WITNESS WHEREOF\b|\bSIGNATURES?\b|\bAUTHORIZED SIGNAT/i.test(text);
  const unsignedExecutionBlock =
    placeholders.some((p) => p.kind === 'UNSIGNED_SIGNATURE') ||
    (hasSignatureHeader && /(?:By|Name|Title|Date|Signature)\s*:\s*(?:$|\n|_{2,}|\[)/im.test(text)) ||
    (!hasSignatureHeader && wordCount >= 80);

  // Undefined section cross-references (e.g. "as defined in Section 14")
  const undefinedTerms: string[] = [];
  const sectionRefMatches = Array.from(text.matchAll(/\bSection\s+(\d+)\b/gi)).map((m) => Number(m[1]));
  const maxNumberedSection = Array.from(text.matchAll(/(?:^|\n)\s*(?:Section\s+)?(\d+)\.\s+[A-Z]/gi)).reduce(
    (max, m) => Math.max(max, Number(m[1])),
    0
  );
  if (maxNumberedSection > 0) {
    for (const refNum of Array.from(new Set(sectionRefMatches))) {
      if (refNum > maxNumberedSection + 1) {
        undefinedTerms.push(`Cross-reference to missing Section ${refNum} (highest section is ${maxNumberedSection})`);
      }
    }
  }

  const expectations = getSectionExpectations(category);
  const missingSections = expectations
    .filter((exp) => !exp.regex.test(text))
    .map((exp) => exp.label);

  // Compute completeness score 0-100
  const placeholderPenalty = Math.min(45, placeholders.length * 8);
  const missingSectionPenalty = Math.min(40, missingSections.length * 10);
  const unsignedPenalty = unsignedExecutionBlock ? 10 : 0;
  const undefinedPenalty = Math.min(15, undefinedTerms.length * 6);
  const shortPenalty = wordCount < 35 ? 18 : 0;

  const completenessScore = Math.max(
    5,
    Math.min(100, 100 - placeholderPenalty - missingSectionPenalty - unsignedPenalty - undefinedPenalty - shortPenalty)
  );

  const hasSevereIncompleteness =
    placeholders.length >= 2 ||
    missingSections.length >= 3 ||
    placeholders.some((p) => p.kind === 'EMPTY_SECTION' || p.kind === 'CUTOFF_CLAUSE');

  const completenessStatus: IncompleteDraftReport['completenessStatus'] = isShortDocument
    ? 'MINIMAL_SHORT'
    : completenessScore < 45 || placeholders.length >= 4
      ? 'HIGHLY_INCOMPLETE'
      : hasSevereIncompleteness || placeholders.length > 0 || missingSections.length >= 1 || unsignedExecutionBlock
        ? 'PARTIAL_DRAFT'
        : 'COMPLETE';

  const isIncomplete = completenessStatus !== 'COMPLETE';
  const humanReviewRecommended =
    isIncomplete || contradictionsCount > 0 || undefinedTerms.length > 0;

  const summaryNotes: string[] = [];
  if (isShortDocument) {
    summaryNotes.push(`Short or minimal agreement (${wordCount} words) — analyzed without fabricating unstated terms.`);
  }
  if (placeholders.length > 0) {
    summaryNotes.push(`Detected ${placeholders.length} unfilled placeholder(s), blank line(s), empty section(s), or cut-off text.`);
  }
  if (missingSections.length > 0) {
    summaryNotes.push(`Missing essential provisions for ${getLegalDocumentTypeLabel(category)}: ${missingSections.join(', ')}.`);
  }
  if (unsignedExecutionBlock) {
    summaryNotes.push('Execution / signature block appears unsigned or incomplete.');
  }
  if (contradictionsCount > 0) {
    summaryNotes.push(`Detected ${contradictionsCount} internal numeric, date, or clause contradiction(s).`);
  }

  return {
    isIncomplete,
    completenessStatus,
    completenessScore,
    isShortDocument,
    missingSections,
    placeholders,
    undefinedTerms,
    unsignedExecutionBlock,
    contradictionsDetected: contradictionsCount,
    humanReviewRecommended,
    summaryNotes,
  };
}

function findMatchingSnippetAndPage(
  needle: string | null | undefined,
  pages: DocumentPage[]
): { originalText: string | null; pageNumber: number | null; sourceClause: string | null } {
  if (!needle || !needle.trim()) {
    return { originalText: null, pageNumber: null, sourceClause: null };
  }
  const cleanNeedle = needle.trim().toLowerCase();
  const tokens = cleanNeedle.split(/\s+/).filter((t) => t.length >= 3).slice(0, 4);

  for (const p of pages) {
    const lines = p.text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      const lowerLine = line.toLowerCase();
      if (!line) continue;
      if (lowerLine.includes(cleanNeedle.slice(0, 24)) || (tokens.length > 0 && tokens.every((t) => lowerLine.includes(t)))) {
        let sourceClause: string | null = null;
        for (let k = i; k >= Math.max(0, i - 6); k--) {
          const candidateHeading = lines[k].trim();
          if (/^(?:ARTICLE\s+[IVXLCDM\d]+|SECTION\s+\d+(?:\.\d+)*|\d+\.\s+[A-Z])/i.test(candidateHeading)) {
            sourceClause = candidateHeading.slice(0, 80);
            break;
          }
        }
        return {
          originalText: line.slice(0, 180),
          pageNumber: p.pageNumber,
          sourceClause,
        };
      }
    }
  }
  return { originalText: null, pageNumber: null, sourceClause: null };
}

export function buildFieldProvenanceReport(params: {
  text: string;
  pages: DocumentPage[];
  metadata: {
    parties?: string[];
    effectiveDate?: string | null;
    expirationDate?: string | null;
    contractDuration?: string | null;
    financialTerms?: string[];
    paymentTerms?: string | null;
    jurisdiction?: string | null;
    terminationConditions?: string | null;
    limitationOfLiabilitySummary?: string | null;
    confidentialitySummary?: string | null;
    disputeResolutionSummary?: string | null;
  } | null;
  category: ContractCategory;
  completenessReport: IncompleteDraftReport;
  conflicts: CrossClauseConflict[];
}): import('../../../shared/types.ts').FieldProvenance[] {
  const { pages, metadata, category, completenessReport, conflicts } = params;
  const meta = metadata || {};
  const isNdaLike = category === 'NDA' || category === 'Mutual_NDA' || category === 'Confidentiality_NonUse';

  const findConflict = (ids: string[]) => conflicts.find((c) => ids.includes(c.conflictId));
  const findPlaceholderLine = (kw: RegExp) =>
    completenessReport.placeholders.find((p) => kw.test(p.context) || kw.test(p.text));

  const buildItem = (opts: {
    fieldName: string;
    label: string;
    value: string | string[] | null;
    conflictIds?: string[];
    placeholderRegex: RegExp;
    notApplicable?: boolean;
  }): import('../../../shared/types.ts').FieldProvenance => {
    const conflict = opts.conflictIds ? findConflict(opts.conflictIds) : undefined;
    if (conflict) {
      return {
        fieldName: opts.fieldName,
        label: opts.label,
        value: opts.value,
        originalText: conflict.conflictingValues?.join(' vs ') || conflict.description,
        sourceClause: conflict.clauseTitles.join(' & '),
        pageNumber: null,
        confidence: 0.95,
        status: 'CONTRADICTORY',
        note: conflict.description,
      };
    }

    const hasValue = Array.isArray(opts.value) ? opts.value.length > 0 : Boolean(opts.value && opts.value.trim());
    if (hasValue) {
      const sample = Array.isArray(opts.value) ? opts.value[0] : opts.value;
      const loc = findMatchingSnippetAndPage(sample, pages);
      return {
        fieldName: opts.fieldName,
        label: opts.label,
        value: opts.value,
        originalText: loc.originalText || (typeof sample === 'string' ? sample.slice(0, 180) : null),
        sourceClause: loc.sourceClause,
        pageNumber: loc.pageNumber,
        confidence: loc.originalText ? 0.92 : 0.78,
        status: 'EXPLICIT',
      };
    }

    const ph = findPlaceholderLine(opts.placeholderRegex);
    if (ph) {
      return {
        fieldName: opts.fieldName,
        label: opts.label,
        value: null,
        originalText: ph.context,
        sourceClause: `Line ${ph.lineNumber}`,
        pageNumber: null,
        confidence: 0.25,
        status: 'PLACEHOLDER',
        note: `Unfilled placeholder "${ph.text}" found on line ${ph.lineNumber}.`,
      };
    }

    if (opts.notApplicable) {
      return {
        fieldName: opts.fieldName,
        label: opts.label,
        value: null,
        originalText: null,
        sourceClause: null,
        pageNumber: null,
        confidence: 0.85,
        status: 'NOT_APPLICABLE',
        note: `Not typically required for ${getLegalDocumentTypeLabel(category)}.`,
      };
    }

    return {
      fieldName: opts.fieldName,
      label: opts.label,
      value: null,
      originalText: null,
      sourceClause: null,
      pageNumber: null,
      confidence: 0,
      status: 'MISSING',
      note: 'Not explicitly stated in extracted document text.',
    };
  };

  return [
    buildItem({
      fieldName: 'parties',
      label: 'Contracting Parties',
      value: meta.parties && meta.parties.length > 0 ? meta.parties : null,
      placeholderRegex: /party|parties|buyer|seller|supplier|client|vendor|borrower|lender|landlord|tenant/i,
    }),
    buildItem({
      fieldName: 'effectiveDate',
      label: 'Effective Date',
      value: meta.effectiveDate ?? null,
      conflictIds: ['CONF-EFF-DATE-MISMATCH', 'CONF-DATE-CHRONOLOGY'],
      placeholderRegex: /effective\s+date|dated|commence/i,
    }),
    buildItem({
      fieldName: 'expirationDate',
      label: 'Expiration / Term End',
      value: meta.expirationDate ?? meta.contractDuration ?? null,
      conflictIds: ['CONF-DATE-CHRONOLOGY', 'CONF-RENEWAL-LOGIC'],
      placeholderRegex: /expir|term|duration|end\s+date/i,
    }),
    buildItem({
      fieldName: 'paymentTerms',
      label: 'Payment Terms',
      value: meta.paymentTerms ?? null,
      conflictIds: ['CONF-PAY-TERM-MISMATCH'],
      placeholderRegex: /payment|invoice|net\s*\d+/i,
      notApplicable: isNdaLike,
    }),
    buildItem({
      fieldName: 'financialTerms',
      label: 'Contract Value / Fees',
      value: meta.financialTerms && meta.financialTerms.length > 0 ? meta.financialTerms : null,
      conflictIds: ['CONF-FEE-AMOUNT-MISMATCH'],
      placeholderRegex: /amount|fee|price|value|salary|rent|capital\s+sum|\$|inr|usd/i,
      notApplicable: isNdaLike,
    }),
    buildItem({
      fieldName: 'jurisdiction',
      label: 'Governing Law / Jurisdiction',
      value: meta.jurisdiction ?? null,
      conflictIds: ['CONF-GOV-JURISDICTION-MISMATCH', 'CONF-GOV-ARB'],
      placeholderRegex: /govern|jurisdiction|state\s+of|courts/i,
    }),
    buildItem({
      fieldName: 'terminationConditions',
      label: 'Termination & Notice',
      value: meta.terminationConditions ?? null,
      conflictIds: ['CONF-TERM-NOTICE-MISMATCH', 'CONF-AUTOREN-TERM'],
      placeholderRegex: /terminat|cancel|notice/i,
    }),
    buildItem({
      fieldName: 'limitationOfLiabilitySummary',
      label: 'Limitation of Liability',
      value: meta.limitationOfLiabilitySummary ?? null,
      conflictIds: ['CONF-CAP-AMOUNT-MISMATCH', 'CONF-INDEM-LIAB'],
      placeholderRegex: /liability|cap/i,
    }),
    buildItem({
      fieldName: 'confidentialitySummary',
      label: 'Confidentiality',
      value: meta.confidentialitySummary ?? null,
      conflictIds: ['CONF-CONF-GDPR'],
      placeholderRegex: /confidential/i,
    }),
    buildItem({
      fieldName: 'disputeResolutionSummary',
      label: 'Dispute Resolution',
      value: meta.disputeResolutionSummary ?? null,
      conflictIds: ['CONF-GOV-ARB'],
      placeholderRegex: /dispute|arbitrat|mediat/i,
    }),
  ];
}

