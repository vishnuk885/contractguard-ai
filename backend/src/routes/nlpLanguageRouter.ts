import express from 'express';
import { z } from 'zod';
import { SUPPORTED_LANGUAGES, isSupportedLanguageCode } from '../../../shared/languages.ts';
import { SupportedLanguageCode } from '../../../shared/types.ts';
import { BusinessRuleEngine } from '../business-rules/BusinessRuleEngine.ts';
import { db } from '../db/store.ts';
import { AuthenticatedRequest, requireAuth, requirePermission, toUserDTO } from '../security/authMiddleware.ts';
import { recordAuditLog } from '../services/auditService.ts';
import {
  checkPythonNlpHealth,
  detectLanguageViaNlp,
  runNlpAnalysisAndPersist,
} from '../services/nlpBridgeService.ts';
import { assertFeatureAllowed } from '../services/entitlementService.ts';
import { translateContractContent } from '../services/translationService.ts';

export const nlpLanguageRouter = express.Router();

// ==================== NLP ENGINE ENDPOINTS ====================

nlpLanguageRouter.get('/nlp/health', requireAuth, async (_req, res) => {
  const pythonHealthy = await checkPythonNlpHealth();
  res.json({
    status: 'ok',
    pythonMicroserviceOnline: pythonHealthy,
    activeEngine: pythonHealthy ? 'python_fastapi_nlp' : 'hybrid_ts_nlp_fallback',
  });
});

nlpLanguageRouter.post(
  '/nlp/analyze',
  requireAuth,
  requirePermission('nlp:analyze'),
  async (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      contractId: z.string().min(1),
      analysisLanguage: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ errorCode: 'VALIDATION_FAILED', error: 'Valid contractId is required' });
    }

    const doc = await db.findById('documents', parsed.data.contractId);
    if (!doc) return res.status(404).json({ errorCode: 'CONTRACT_NOT_FOUND', error: 'Contract document not found' });

    const access = BusinessRuleEngine.canAccessDocument(req.user!, doc);
    if (!access.allowed) return res.status(403).json({ errorCode: 'ACCESS_DENIED', error: access.reason });

    const preferredLang =
      parsed.data.analysisLanguage || req.user!.contractAnalysisLanguage || 'auto';

    const result = await runNlpAnalysisAndPersist({
      contractId: doc.id,
      ownerId: doc.ownerId,
      organizationId: doc.organizationId,
      text: doc.extractedText,
      title: doc.originalName,
      documentType: doc.category,
      analysisLanguage: preferredLang,
    });

    await recordAuditLog({
      actor: req.user!,
      action: 'NLP_ANALYSIS_COMPLETED',
      resourceType: 'NLPAnalysis',
      resourceId: result.id,
      status: 'SUCCESS',
      details: `NLP analyzed ${doc.originalName} via ${result.engine} (${result.languageDetection.primaryLanguageName}, quality ${result.overallQualityScore}/100)`,
      ipAddress: req.ip,
    });

    return res.status(201).json({ nlpAnalysis: result });
  }
);

async function loadNlpForContract(req: AuthenticatedRequest, contractId: string) {
  const doc = await db.findById('documents', contractId);
  if (!doc) return { status: 404 as const, errorCode: 'CONTRACT_NOT_FOUND', error: 'Contract not found' };
  const access = BusinessRuleEngine.canAccessDocument(req.user!, doc);
  if (!access.allowed) return { status: 403 as const, errorCode: 'ACCESS_DENIED', error: access.reason };

  let nlp = await db.findOne('nlpAnalyses', (n) => n.contractId === contractId);
  if (!nlp) {
    nlp = await runNlpAnalysisAndPersist({
      contractId: doc.id,
      ownerId: doc.ownerId,
      organizationId: doc.organizationId,
      text: doc.extractedText,
      title: doc.originalName,
      documentType: doc.category,
      analysisLanguage: req.user!.contractAnalysisLanguage || 'auto',
    });
  }
  return { status: 200 as const, doc, nlp };
}

nlpLanguageRouter.get('/nlp/results/:contractId', requireAuth, async (req: AuthenticatedRequest, res) => {
  const out = await loadNlpForContract(req, req.params.contractId);
  if (out.status !== 200) return res.status(out.status).json({ errorCode: out.errorCode, error: out.error });
  res.json({ nlpAnalysis: out.nlp });
});

nlpLanguageRouter.get('/nlp/spelling/:contractId', requireAuth, async (req: AuthenticatedRequest, res) => {
  const out = await loadNlpForContract(req, req.params.contractId);
  if (out.status !== 200) return res.status(out.status).json({ error: out.error });
  res.json({
    contractId: out.doc.id,
    language: out.nlp.languageDetection.primaryLanguage,
    limitations: out.nlp.limitations,
    spellingIssues: out.nlp.spellingIssues,
  });
});

nlpLanguageRouter.get('/nlp/grammar/:contractId', requireAuth, async (req: AuthenticatedRequest, res) => {
  const out = await loadNlpForContract(req, req.params.contractId);
  if (out.status !== 200) return res.status(out.status).json({ error: out.error });
  res.json({
    contractId: out.doc.id,
    grammarIssues: out.nlp.grammarIssues,
    sentenceFormations: out.nlp.sentenceFormations,
  });
});

nlpLanguageRouter.get('/nlp/readability/:contractId', requireAuth, async (req: AuthenticatedRequest, res) => {
  const out = await loadNlpForContract(req, req.params.contractId);
  if (out.status !== 200) return res.status(out.status).json({ error: out.error });
  res.json({ contractId: out.doc.id, readability: out.nlp.readability });
});

nlpLanguageRouter.get('/nlp/entities/:contractId', requireAuth, async (req: AuthenticatedRequest, res) => {
  const out = await loadNlpForContract(req, req.params.contractId);
  if (out.status !== 200) return res.status(out.status).json({ error: out.error });
  res.json({ contractId: out.doc.id, entities: out.nlp.entities });
});

nlpLanguageRouter.patch(
  '/nlp/entities/:entityId',
  requireAuth,
  requirePermission('nlp:verify_entities'),
  async (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      contractId: z.string().min(1),
      verificationStatus: z.enum(['VERIFIED', 'CORRECTED', 'DISMISSED', 'UNVERIFIED']),
      correctedValue: z.string().trim().max(300).nullable().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ errorCode: 'VALIDATION_FAILED', error: 'Invalid entity verification payload' });
    }

    const doc = await db.findById('documents', parsed.data.contractId);
    if (!doc) return res.status(404).json({ errorCode: 'CONTRACT_NOT_FOUND', error: 'Contract not found' });
    const access = BusinessRuleEngine.canAccessDocument(req.user!, doc);
    if (!access.allowed) return res.status(403).json({ errorCode: 'ACCESS_DENIED', error: access.reason });

    const nlp = await db.findOne('nlpAnalyses', (n) => n.contractId === doc.id);
    if (!nlp) return res.status(404).json({ errorCode: 'NLP_ANALYSIS_NOT_FOUND', error: 'NLP analysis not found for contract' });

    const idx = nlp.entities.findIndex((e) => e.id === req.params.entityId);
    if (idx === -1) return res.status(404).json({ errorCode: 'ENTITY_NOT_FOUND', error: 'Entity not found' });

    const updatedEntities = [...nlp.entities];
    updatedEntities[idx] = {
      ...updatedEntities[idx],
      verificationStatus: parsed.data.verificationStatus,
      correctedValue:
        parsed.data.correctedValue !== undefined
          ? parsed.data.correctedValue
          : updatedEntities[idx].correctedValue,
      verifiedBy: req.user!.name,
      verifiedAt: new Date().toISOString(),
    };

    const updatedNlp = await db.updateById('nlpAnalyses', nlp.id, { entities: updatedEntities });
    await recordAuditLog({
      actor: req.user!,
      action: 'NLP_ENTITY_VERIFIED',
      resourceType: 'NLPAnalysis',
      resourceId: nlp.id,
      status: 'SUCCESS',
      details: `Entity ${req.params.entityId} marked ${parsed.data.verificationStatus}`,
      ipAddress: req.ip,
    });

    res.json({ entity: updatedEntities[idx], nlpAnalysis: updatedNlp });
  }
);

nlpLanguageRouter.get('/nlp/clauses/:contractId', requireAuth, async (req: AuthenticatedRequest, res) => {
  const out = await loadNlpForContract(req, req.params.contractId);
  if (out.status !== 200) return res.status(out.status).json({ error: out.error });
  res.json({ contractId: out.doc.id, clauses: out.nlp.clauses });
});

nlpLanguageRouter.get('/nlp/semantic/:contractId', requireAuth, async (req: AuthenticatedRequest, res) => {
  const out = await loadNlpForContract(req, req.params.contractId);
  if (out.status !== 200) return res.status(out.status).json({ error: out.error });
  res.json({ contractId: out.doc.id, semantic: out.nlp.semantic, consistencyChecks: out.nlp.consistencyChecks });
});

nlpLanguageRouter.get('/nlp/risks/:contractId', requireAuth, async (req: AuthenticatedRequest, res) => {
  const out = await loadNlpForContract(req, req.params.contractId);
  if (out.status !== 200) return res.status(out.status).json({ error: out.error });
  res.json({
    contractId: out.doc.id,
    nlpRisks: out.nlp.nlpRisks,
    missingClauses: out.nlp.missingClauses,
    consistencyChecks: out.nlp.consistencyChecks,
  });
});

// ==================== MULTILINGUAL & TRANSLATION ENDPOINTS ====================

nlpLanguageRouter.get('/language/supported', (_req, res) => {
  res.json({
    languages: SUPPORTED_LANGUAGES,
    totalCount: SUPPORTED_LANGUAGES.length,
    extensibleRegistry: true,
  });
});

nlpLanguageRouter.post('/language/detect', requireAuth, async (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    text: z.string().min(5).max(500_000).optional(),
    contractId: z.string().min(1).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success || (!parsed.data.text && !parsed.data.contractId)) {
    return res.status(400).json({ errorCode: 'VALIDATION_FAILED', error: 'Provide either text or contractId for language detection' });
  }

  let inputText = parsed.data.text || '';
  if (parsed.data.contractId) {
    const doc = await db.findById('documents', parsed.data.contractId);
    if (!doc) return res.status(404).json({ errorCode: 'CONTRACT_NOT_FOUND', error: 'Contract not found' });
    const access = BusinessRuleEngine.canAccessDocument(req.user!, doc);
    if (!access.allowed) return res.status(403).json({ errorCode: 'ACCESS_DENIED', error: access.reason });
    inputText = doc.extractedText;
  }

  const detection = await detectLanguageViaNlp(inputText);
  res.json({ detection });
});

nlpLanguageRouter.post(
  '/language/translate',
  requireAuth,
  requirePermission('language:translate'),
  async (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      contractId: z.string().min(1),
      targetLanguage: z.string().min(2).max(10),
      scope: z.enum(['FULL_DOCUMENT', 'CLAUSES', 'SUMMARY', 'ENTITIES', 'SELECTION']).optional(),
      selectionText: z.string().max(30000).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success || !isSupportedLanguageCode(parsed.data.targetLanguage)) {
      return res.status(400).json({ errorCode: 'VALIDATION_FAILED', error: 'Valid contractId and supported targetLanguage code are required' });
    }

    const transEntitlement = await assertFeatureAllowed(req.user!, 'multilingual_translation');
    if (!transEntitlement.allowed) {
      return res.status(transEntitlement.status || 402).json({
        errorCode: transEntitlement.errorCode,
        error: transEntitlement.error,
        upgradeRequired: true,
        entitlements: transEntitlement.entitlements,
      });
    }

    const doc = await db.findById('documents', parsed.data.contractId);
    if (!doc) return res.status(404).json({ errorCode: 'CONTRACT_NOT_FOUND', error: 'Contract not found' });
    const access = BusinessRuleEngine.canAccessDocument(req.user!, doc);
    if (!access.allowed) return res.status(403).json({ errorCode: 'ACCESS_DENIED', error: access.reason });

    try {
      const translation = await translateContractContent({
        userId: req.user!.id,
        document: doc,
        targetLanguage: parsed.data.targetLanguage as SupportedLanguageCode,
        scope: parsed.data.scope,
        selectionText: parsed.data.selectionText,
      });

      await recordAuditLog({
        actor: req.user!,
        action: 'CONTRACT_TRANSLATED',
        resourceType: 'Translation',
        resourceId: translation.id,
        status: 'SUCCESS',
        details: `Translated ${doc.originalName} (${translation.sourceLanguage} -> ${translation.targetLanguage})`,
        ipAddress: req.ip,
      });

      return res.status(201).json({ translation });
    } catch (err) {
      return res.status(503).json({
        errorCode: 'TRANSLATION_FAILED',
        error: err instanceof Error ? err.message : 'Translation failed',
      });
    }
  }
);

nlpLanguageRouter.get('/language/translations/:contractId', requireAuth, async (req: AuthenticatedRequest, res) => {
  const doc = await db.findById('documents', req.params.contractId);
  if (!doc) return res.status(404).json({ errorCode: 'CONTRACT_NOT_FOUND', error: 'Contract not found' });
  const access = BusinessRuleEngine.canAccessDocument(req.user!, doc);
  if (!access.allowed) return res.status(403).json({ errorCode: 'ACCESS_DENIED', error: access.reason });

  const translations = await db.findAll('translations', (t) => t.contractId === doc.id);
  res.json({ translations });
});

nlpLanguageRouter.get('/language/preferences', requireAuth, async (req: AuthenticatedRequest, res) => {
  res.json({
    uiLanguage: req.user!.uiLanguage || 'en',
    contractAnalysisLanguage: req.user!.contractAnalysisLanguage || 'auto',
    assistantResponseLanguage: req.user!.assistantResponseLanguage || 'auto',
  });
});

nlpLanguageRouter.put('/language/preferences', requireAuth, async (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    uiLanguage: z.string().min(2).max(10).optional(),
    contractAnalysisLanguage: z.string().min(2).max(10).optional(),
    assistantResponseLanguage: z.string().min(2).max(10).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ errorCode: 'VALIDATION_FAILED', error: 'Invalid language preferences payload' });
  }

  const updates: Record<string, string> = {};
  if (parsed.data.uiLanguage) {
    if (!isSupportedLanguageCode(parsed.data.uiLanguage)) {
      return res.status(400).json({ errorCode: 'UNSUPPORTED_LANGUAGE', error: 'Unsupported UI language code' });
    }
    updates.uiLanguage = parsed.data.uiLanguage;
  }
  if (parsed.data.contractAnalysisLanguage) {
    if (
      parsed.data.contractAnalysisLanguage !== 'auto' &&
      !isSupportedLanguageCode(parsed.data.contractAnalysisLanguage)
    ) {
      return res.status(400).json({ errorCode: 'UNSUPPORTED_LANGUAGE', error: 'Unsupported contract analysis language code' });
    }
    updates.contractAnalysisLanguage = parsed.data.contractAnalysisLanguage;
  }
  if (parsed.data.assistantResponseLanguage) {
    if (
      parsed.data.assistantResponseLanguage !== 'auto' &&
      !isSupportedLanguageCode(parsed.data.assistantResponseLanguage)
    ) {
      return res.status(400).json({ errorCode: 'UNSUPPORTED_LANGUAGE', error: 'Unsupported assistant response language code' });
    }
    updates.assistantResponseLanguage = parsed.data.assistantResponseLanguage;
  }

  const updated = await db.updateById('users', req.user!.id, updates);
  const dto = toUserDTO(updated!);
  res.json({
    user: dto,
    preferences: {
      uiLanguage: dto.uiLanguage,
      contractAnalysisLanguage: dto.contractAnalysisLanguage,
      assistantResponseLanguage: dto.assistantResponseLanguage,
    },
  });
});
