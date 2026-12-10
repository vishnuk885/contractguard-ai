import axios from 'axios';
import { ChildProcess, spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { LanguageDetectionResult, NLPAnalysisRecord } from '../../../shared/types.ts';
import { db } from '../db/store.ts';
import { logger } from '../utils/logger.ts';
import {
  detectLanguageDeterministicDetailed,
  runContextualLegalNlp,
} from './legalNlpEngine.ts';

const DEFAULT_NLP_URL = process.env.NLP_SERVICE_URL?.trim() || 'http://127.0.0.1:8001';
let pythonProcess: ChildProcess | null = null;
let spawnAttempted = false;

export async function ensurePythonNlpService(): Promise<boolean> {
  if (await checkPythonNlpHealth()) return true;
  if (process.env.NODE_ENV === 'test' || spawnAttempted) return false;
  spawnAttempted = true;

  const uvicornPath = path.resolve(process.cwd(), 'nlp-service/.venv/bin/uvicorn');
  const serviceDir = path.resolve(process.cwd(), 'nlp-service');
  if (!fs.existsSync(uvicornPath)) {
    logger.info('Python NLP virtualenv not found; contextual TypeScript NLP engine ready.');
    return false;
  }

  try {
    pythonProcess = spawn(
      uvicornPath,
      ['app.main:app', '--host', '127.0.0.1', '--port', '8001', '--log-level', 'warning'],
      {
        cwd: serviceDir,
        stdio: 'ignore',
        detached: false,
      }
    );
    pythonProcess.unref?.();
    if (typeof process !== 'undefined') {
      process.once('exit', () => {
        try {
          pythonProcess?.kill();
        } catch {
          // ignore
        }
      });
    }

    for (let i = 0; i < 16; i += 1) {
      await new Promise((r) => setTimeout(r, 200));
      if (await checkPythonNlpHealth()) {
        logger.info('Python FastAPI NLP microservice started locally on 127.0.0.1:8001');
        return true;
      }
    }
  } catch (err) {
    logger.warn('Failed to spawn local Python NLP service; using contextual TypeScript NLP engine', {
      error: err instanceof Error ? err.message : String(err),
    });
  }
  return false;
}

export async function checkPythonNlpHealth(): Promise<boolean> {
  try {
    const res = await axios.get(`${DEFAULT_NLP_URL}/health`, { timeout: 1200 });
    return res.status === 200 && res.data?.status === 'ok';
  } catch {
    return false;
  }
}

export function detectLanguageDeterministic(text: string): LanguageDetectionResult {
  return detectLanguageDeterministicDetailed(text);
}

export async function detectLanguageViaNlp(text: string): Promise<LanguageDetectionResult> {
  try {
    const alive = (await checkPythonNlpHealth()) || (await ensurePythonNlpService());
    if (alive) {
      const res = await axios.post(`${DEFAULT_NLP_URL}/nlp/detect-language`, { text }, { timeout: 6000 });
      return res.data as LanguageDetectionResult;
    }
  } catch {
    // Fallback below
  }
  return detectLanguageDeterministicDetailed(text);
}

function runFallbackNlpAnalysis(params: {
  text: string;
  title?: string;
  documentType?: string;
  analysisLanguage?: string;
  existingEntities?: NLPAnalysisRecord['entities'];
}): Omit<NLPAnalysisRecord, 'id' | 'contractId' | 'ownerId' | 'organizationId' | 'createdAt' | 'updatedAt'> {
  return runContextualLegalNlp(params);
}

export async function runNlpAnalysisAndPersist(params: {
  contractId: string;
  ownerId: string;
  organizationId?: string;
  text: string;
  title?: string;
  documentType?: string;
  analysisLanguage?: string;
  forcePrimaryLanguage?: boolean;
}): Promise<NLPAnalysisRecord> {
  const existing = await db.findOne('nlpAnalyses', (n) => n.contractId === params.contractId);
  let payload: Omit<NLPAnalysisRecord, 'id' | 'contractId' | 'ownerId' | 'organizationId' | 'createdAt' | 'updatedAt'>;

  const pythonReady = (await checkPythonNlpHealth()) || (await ensurePythonNlpService());
  if (pythonReady) {
    try {
      const res = await axios.post(
        `${DEFAULT_NLP_URL}/nlp/analyze`,
        {
          text: params.text,
          title: params.title || 'Contract',
          document_type: params.documentType || 'Other',
          analysis_language: params.analysisLanguage || 'auto',
          existing_entities: existing?.entities || [],
        },
        { timeout: 15000 }
      );
      payload = res.data;
    } catch (err) {
      logger.warn('Python NLP request failed; falling back cleanly', {
        error: err instanceof Error ? err.message : String(err),
      });
      payload = runFallbackNlpAnalysis({
        text: params.text,
        title: params.title,
        documentType: params.documentType,
        analysisLanguage: params.analysisLanguage,
        existingEntities: existing?.entities,
      });
    }
  } else {
    payload = runFallbackNlpAnalysis({
      text: params.text,
      title: params.title,
      documentType: params.documentType,
      analysisLanguage: params.analysisLanguage,
      existingEntities: existing?.entities,
    });
  }

  const effectiveLang =
    params.forcePrimaryLanguage && params.analysisLanguage && params.analysisLanguage !== 'auto'
      ? params.analysisLanguage
      : payload.languageDetection.primaryLanguage;

  if (params.forcePrimaryLanguage && params.analysisLanguage && params.analysisLanguage !== 'auto') {
    payload = {
      ...payload,
      languageDetection: {
        ...payload.languageDetection,
        primaryLanguage: effectiveLang,
      },
    };
  }

  // Update contract's primary language & distribution snapshot cleanly
  await db.updateById('documents', params.contractId, {
    primaryLanguage: effectiveLang as any,
    languageConfidence: payload.languageDetection.confidence,
    languageDistribution: payload.languageDetection.secondaryLanguages,
    isMixedLanguage: payload.languageDetection.isMixedLanguage,
  });

  if (existing) {
    const updated = await db.updateById('nlpAnalyses', existing.id, payload as any);
    return updated!;
  }

  return db.insert('nlpAnalyses', {
    contractId: params.contractId,
    ownerId: params.ownerId,
    organizationId: params.organizationId || 'org-default',
    ...payload,
  });
}
