import crypto from 'crypto';
import { getLanguageDefinition } from '../../../shared/languages.ts';
import {
  DocumentRecord,
  isModelRoutableStatus,
  SupportedLanguageCode,
  TranslatedSegmentItem,
  TranslationRecord,
} from '../../../shared/types.ts';
import { aiGateway } from '../ai/gateway/AIGateway.ts';
import { getActiveGeminiModel, getActiveGroqModel } from '../ai/usage/pricingConfig.ts';
import { db } from '../db/store.ts';

async function chooseTranslationProvider(): Promise<{ provider: 'gemini' | 'groq' | null; model: string }> {
  const configured = aiGateway.getConfiguredMap();
  const health = await aiGateway.getRoutingHealthMap({ skipOllamaProbe: true });
  if (configured.gemini && isModelRoutableStatus(health.gemini)) {
    return { provider: 'gemini', model: getActiveGeminiModel() };
  }
  if (configured.groq && isModelRoutableStatus(health.groq)) {
    return { provider: 'groq', model: getActiveGroqModel() };
  }
  if (configured.gemini) return { provider: 'gemini', model: getActiveGeminiModel() };
  if (configured.groq) return { provider: 'groq', model: getActiveGroqModel() };
  return { provider: null, model: 'unconfigured' };
}

export async function translateContractContent(params: {
  userId: string;
  document: DocumentRecord;
  targetLanguage: SupportedLanguageCode;
  scope?: 'FULL_DOCUMENT' | 'CLAUSES' | 'SUMMARY' | 'ENTITIES' | 'SELECTION';
  selectionText?: string;
}): Promise<TranslationRecord> {
  const scope = params.scope || 'CLAUSES';
  const sourceLang = params.document.primaryLanguage || 'en';
  const sourceMeta = getLanguageDefinition(sourceLang);
  const targetMeta = getLanguageDefinition(params.targetLanguage);
  const sourceText = params.selectionText?.trim() || params.document.extractedText;
  const sourceHash = crypto
    .createHash('sha256')
    .update(`${params.document.id}:${scope}:${params.targetLanguage}:${sourceText.slice(0, 8000)}`)
    .digest('hex');

  // Return cached translation if unchanged
  const existing = await db.findOne(
    'translations',
    (t) => t.contractId === params.document.id && t.targetLanguage === params.targetLanguage && t.sourceHash === sourceHash
  );
  if (existing) return existing;

  const segmentsToTranslate: Array<{ index: number; heading: string; text: string }> =
    params.selectionText?.trim()
      ? [{ index: 0, heading: 'Selected Clause / Excerpt', text: params.selectionText.trim() }]
      : params.document.chunks.slice(0, 12).map((c) => ({
          index: c.chunkIndex,
          heading: c.heading || `Clause ${c.chunkIndex + 1}`,
          text: c.text,
        }));

  const target = await chooseTranslationProvider();
  const disclaimers = [
    `Translated from ${sourceMeta.englishName} (${sourceMeta.nativeName}) to ${targetMeta.englishName} (${targetMeta.nativeName}).`,
    `Authoritative legal version remains the original ${sourceMeta.englishName} text; translations are provided strictly for comprehension and review.`,
  ];

  // Same-language identity pass when source == target
  if (sourceLang === params.targetLanguage && !params.selectionText) {
    return db.insert('translations', {
      contractId: params.document.id,
      ownerId: params.userId,
      sourceLanguage: sourceLang,
      targetLanguage: params.targetLanguage,
      scope,
      sourceHash,
      translatedTitle: params.document.originalName,
      translatedSummary: `Document is already in ${targetMeta.englishName}. Showing authoritative original segments.`,
      alignedSegments: segmentsToTranslate.map((s) => ({
        segmentIndex: s.index,
        heading: s.heading,
        sourceText: s.text,
        translatedText: s.text,
        sourceLanguage: sourceLang,
        targetLanguage: params.targetLanguage,
      })),
      disclaimers: [`Original authoritative text in ${sourceMeta.englishName}.`],
      isTranslation: true,
      authoritativeLanguage: sourceLang,
      provider: 'DETERMINISTIC',
      model: 'identity-same-language',
    });
  }

  if (!target.provider) {
    throw new Error(
      `No AI translation provider (GEMINI_API_KEY or GROQ_API_KEY) is currently configured to translate from ${sourceMeta.englishName} to ${targetMeta.englishName}.`
    );
  }

  const promptPayload = segmentsToTranslate.map((s) => ({
    segmentIndex: s.index,
    heading: s.heading,
    sourceText: s.text.slice(0, 1800),
  }));

  const aiRes = await aiGateway.execute({
    userId: params.userId,
    organizationId: params.document.organizationId || null,
    contractId: params.document.id,
    contractVersionId: params.document.currentVersion ?? 1,
    provider: target.provider,
    model: target.model,
    operation: `translate_${sourceLang}_to_${params.targetLanguage}`,
    role: 'COMPARE',
    jsonMode: true,
    allowFallback: true,
    systemInstruction: `You are a certified legal translator. Translate the provided contract segments accurately from ${sourceMeta.englishName} into ${targetMeta.englishName} (${targetMeta.nativeName}).
Rules:
1. Preserve legal obligations, numbers, dates, currencies, party names, and section structure faithfully.
2. Do NOT omit conditions or alter legal meaning.
3. Return strict JSON with schema:
{
  "translatedTitle": "string",
  "translatedSummary": "string",
  "segments": [{ "segmentIndex": number, "heading": "string", "translatedText": "string" }]
}`,
    userContent: JSON.stringify({
      title: params.document.originalName,
      sourceLanguage: sourceMeta.englishName,
      targetLanguage: targetMeta.englishName,
      segments: promptPayload,
    }),
  });

  const parsed = JSON.parse(aiRes.text || '{}') as {
    translatedTitle?: string;
    translatedSummary?: string;
    segments?: Array<{ segmentIndex: number; heading?: string; translatedText: string }>;
  };

  const translatedByIdx = new Map((parsed.segments || []).map((s) => [s.segmentIndex, s]));
  const alignedSegments: TranslatedSegmentItem[] = segmentsToTranslate.map((seg) => {
    const tr = translatedByIdx.get(seg.index);
    return {
      segmentIndex: seg.index,
      heading: tr?.heading || seg.heading,
      sourceText: seg.text,
      translatedText: tr?.translatedText || seg.text,
      sourceLanguage: sourceLang,
      targetLanguage: params.targetLanguage,
    };
  });

  return db.insert('translations', {
    contractId: params.document.id,
    ownerId: params.userId,
    sourceLanguage: sourceLang,
    targetLanguage: params.targetLanguage,
    scope,
    sourceHash,
    translatedTitle: parsed.translatedTitle || params.document.originalName,
    translatedSummary: parsed.translatedSummary || `${targetMeta.englishName} translation completed.`,
    alignedSegments,
    disclaimers,
    isTranslation: true,
    authoritativeLanguage: sourceLang,
    provider: aiRes.provider,
    model: aiRes.model,
  });
}
