import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { motion, useReducedMotion } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileText,
  Play,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { SUPPORTED_LANGUAGES } from '../../../shared/languages.ts';
import { getLegalDocumentTypeLabel } from '../../../shared/legalDocumentTypes.ts';
import {
  AnalysisStreamEvent,
  ComplexityLevel,
  ContractCategory,
  DocumentTypeDetection,
  IncompleteDraftReport,
  isModelRoutableStatus,
  ModelMetadata,
  PreRoutingSummary,
  ProviderId,
  RoutingMode,
  SelectionMode,
  SupportedLanguageCode,
} from '../../../shared/types.ts';
import { useAuth } from '../contexts/AuthContext.tsx';
import { ContractInput, ContractInputMode } from '../components/ContractInput.tsx';
import { DocumentTypeSearchSelect } from '../components/DocumentTypeSearchSelect.tsx';
import { ConfirmDialog, TableSkeleton, useToast } from '../components/UIPrimitives.tsx';
import {
  formatDateTime,
  formatNumber,
  translateApiError,
  translateSeverity,
  translateStatus,
} from '../i18n/formatters.ts';
import { ApiError, apiRequest, streamApiEvents, uploadFileWithProgress } from '../services/api.ts';

interface DocumentSummary {
  id: string;
  originalName: string;
  extension: string;
  sizeBytes: number;
  sha256: string;
  category: ContractCategory;
  pageCount: number;
  wordCount: number;
  chunks: Array<unknown>;
  status: string;
  createdAt: string;
}

interface QueuedFileItem {
  localId: string;
  file: File;
  status: 'READY' | 'UPLOADING' | 'UPLOADED' | 'FAILED' | 'CANCELLED';
  progress: number;
  error?: string;
  uploadedDoc?: DocumentSummary;
  duplicateDetected?: boolean;
  duplicateOfDocumentId?: string | null;
}

interface RoutingOverviewResponse {
  defaultRoutingMode?: RoutingMode;
  fallbackEnabled: boolean;
  routingPolicyVersion?: string;
  complexityThresholds?: { lowMax: number; highMin: number };
  fixedRouting?: Array<{
    level: ComplexityLevel;
    provider: ProviderId;
    modelId: string;
    configured: boolean;
    scoreRange: string;
    fallbackProvider?: ProviderId;
    fallbackModel?: string;
  }>;
  verificationModel?: {
    role: 'VERIFIER';
    provider: ProviderId;
    modelId: string;
    configured: boolean;
    label: string;
  };
}

interface RoutingPreviewResponse {
  preRouting: PreRoutingSummary;
  documentTypeDetected?: DocumentTypeDetection;
  completenessReport?: IncompleteDraftReport;
  routing: {
    routingMode: RoutingMode;
    complexityScore: number;
    complexityLevel: ComplexityLevel;
    recommendedProvider: ProviderId;
    recommendedModel: string;
    selectedPrimaryProvider: ProviderId | null;
    selectedPrimaryModel: string | null;
    userSelectedProvider: ProviderId | null;
    userSelectedModel: string | null;
    fallbackProvider: ProviderId | null;
    fallbackModel: string | null;
    verifierProvider: ProviderId;
    verifierModel: string;
    verifierConfigured: boolean;
    manualOverrideWarning: string | null;
    selectionReason: string;
    configurationError: string | null;
    errorCode: string | null;
  };
}

type IntakeMode = ContractInputMode;

const MANUAL_PRIMARY_OPTIONS: Array<{
  key: string;
  provider: ProviderId;
  modelId: string;
  label: string;
  description: string;
  fallbackLabel: string;
}> = [
  {
    key: 'groq:openai/gpt-oss-120b',
    provider: 'groq',
    modelId: 'openai/gpt-oss-120b',
    label: 'Groq – GPT-OSS-120B (openai/gpt-oss-120b)',
    description: 'Fast structured extraction suited for simpler or lower-risk agreements.',
    fallbackLabel: 'Fallback: Gemini (gemini-2.5-flash)',
  },
  {
    key: 'gemini:gemini-2.5-flash',
    provider: 'gemini',
    modelId: 'gemini-2.5-flash',
    label: 'Gemini – 2.5 Flash (gemini-2.5-flash)',
    description: 'Deeper multi-clause reasoning suited for complex or high-risk contracts.',
    fallbackLabel: 'Fallback: Groq (openai/gpt-oss-120b)',
  },
];

export function UploadPage() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const { pushToast } = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const reduced = useReducedMotion();
  const abortMapRef = useRef<Map<string, AbortController>>(new Map());

  const [intakeMode, setIntakeMode] = useState<IntakeMode>('file');
  const [textTitle, setTextTitle] = useState('');
  const [textBody, setTextBody] = useState('');

  const [queue, setQueue] = useState<QueuedFileItem[]>([]);
  const [category, setCategory] = useState<ContractCategory>('Other');
  const [analysisOutputLanguage, setAnalysisOutputLanguage] = useState<'auto' | SupportedLanguageCode>(
    user?.contractAnalysisLanguage || 'auto'
  );
  const [selectionMode, setSelectionMode] = useState<SelectionMode>('auto');
  const [manualModelKey, setManualModelKey] = useState<string>(MANUAL_PRIMARY_OPTIONS[0].key);
  const [manualOverrideConfirmed, setManualOverrideConfirmed] = useState<boolean>(false);
  const [skipClarification, setSkipClarification] = useState<boolean>(false);
  const [uploading, setUploading] = useState(false);
  const [analyzingId, setAnalyzingId] = useState<string | null>(null);
  const [liveStatusText, setLiveStatusText] = useState<string>('');
  const [deleteTarget, setDeleteTarget] = useState<DocumentSummary | null>(null);
  const [pipelineStep, setPipelineStep] = useState<number>(0);

  const [previewDocId, setPreviewDocId] = useState<string | null>(null);
  const [previewData, setPreviewData] = useState<RoutingPreviewResponse | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const { data: docsData, isLoading: docsLoading } = useQuery({
    queryKey: ['documents'],
    queryFn: () => apiRequest<{ documents: DocumentSummary[] }>('/documents'),
  });

  const { data: modelsData } = useQuery({
    queryKey: ['models'],
    queryFn: () => apiRequest<{ models: ModelMetadata[] }>('/models'),
  });

  const { data: routingConfig } = useQuery({
    queryKey: ['routing'],
    queryFn: () => apiRequest<RoutingOverviewResponse>('/routing'),
  });

  const textStats = useMemo(() => {
    const trimmed = textBody.trim();
    return {
      chars: trimmed.length,
      words: trimmed ? trimmed.split(/\s+/).filter(Boolean).length : 0,
    };
  }, [textBody]);

  const parsedManualPrimary = useMemo(() => {
    if (selectionMode !== 'manual' || !manualModelKey) return undefined;
    const [provider, ...rest] = manualModelKey.split(':');
    if (provider !== 'groq' && provider !== 'gemini') return undefined;
    return { provider: provider as ProviderId, model: rest.join(':') };
  }, [selectionMode, manualModelKey]);

  const manualOptions = useMemo(() => {
    const models = modelsData?.models || [];
    const lowTier = routingConfig?.fixedRouting?.find((r) => r.level === 'LOW');
    const highTier = routingConfig?.fixedRouting?.find((r) => r.level === 'HIGH');
    const groqModelId =
      lowTier?.modelId ||
      models.find((m) => m.provider === 'groq')?.modelId ||
      'openai/gpt-oss-120b';
    const geminiModelId =
      highTier?.modelId ||
      models.find((m) => m.provider === 'gemini')?.modelId ||
      'gemini-2.5-flash';

    return MANUAL_PRIMARY_OPTIONS.map((opt) => {
      const resolvedModelId = opt.provider === 'groq' ? groqModelId : geminiModelId;
      const reg =
        models.find((m) => m.provider === opt.provider && m.modelId === resolvedModelId) ||
        models.find((m) => m.provider === opt.provider);
      const routingTier = opt.provider === 'groq' ? lowTier : highTier;
      const availability = reg?.availability || (routingTier?.configured ? 'CONFIGURED' : 'NOT_CONFIGURED');
      const configured = reg
        ? reg.configured && isModelRoutableStatus(reg.availability)
        : Boolean(routingTier?.configured);
      const dynamicLabel =
        opt.provider === 'groq'
          ? `Groq (${resolvedModelId})`
          : `Gemini (${resolvedModelId})`;
      const dynamicFallbackLabel = t('upload.fallbackShort', {
        target: opt.provider === 'groq' ? `Gemini (${geminiModelId})` : `Groq (${groqModelId})`,
      });
      return {
        ...opt,
        key: `${opt.provider}:${resolvedModelId}`,
        modelId: resolvedModelId,
        label: dynamicLabel,
        description: opt.provider === 'groq' ? t('upload.groqDesc') : t('upload.geminiDesc'),
        fallbackLabel: dynamicFallbackLabel,
        configured,
        availability,
      };
    });
  }, [modelsData?.models, routingConfig?.fixedRouting, t]);

  const selectedManualOption = useMemo(
    () => manualOptions.find((o) => o.key === manualModelKey) || manualOptions[0],
    [manualOptions, manualModelKey]
  );

  useEffect(() => {
    const latestUploaded = [...queue].reverse().find((q) => q.uploadedDoc)?.uploadedDoc;
    if (latestUploaded && latestUploaded.id !== previewDocId) {
      setPreviewDocId(latestUploaded.id);
    }
  }, [queue, previewDocId]);

  useEffect(() => {
    const shouldPreviewText = intakeMode === 'text' && textStats.chars >= 20;
    const shouldPreviewDoc = intakeMode === 'file' && Boolean(previewDocId);

    if (!shouldPreviewText && !shouldPreviewDoc) {
      setPreviewData(null);
      return;
    }

    const timer = setTimeout(async () => {
      setPreviewLoading(true);
      try {
        const res = await apiRequest<RoutingPreviewResponse>('/analysis/preview', {
          method: 'POST',
          body: JSON.stringify({
            ...(shouldPreviewText ? { text: textBody, category } : { documentId: previewDocId, category }),
            routingMode: selectionMode === 'manual' ? 'MANUAL' : 'AUTO',
            selectionMode,
            manualPrimary: parsedManualPrimary,
          }),
        });
        setPreviewData(res);
      } catch {
        setPreviewData(null);
      } finally {
        setPreviewLoading(false);
      }
    }, 300);

    return () => clearTimeout(timer);
  }, [intakeMode, textBody, textStats.chars, previewDocId, category, selectionMode, parsedManualPrimary]);

  const addFilesToQueue = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const next: QueuedFileItem[] = [];
    for (const file of Array.from(files)) {
      const ext = file.name.split('.').pop()?.toLowerCase();
      if (!ext || !['pdf', 'docx', 'doc', 'txt'].includes(ext)) {
        pushToast('error', t('upload.unsupportedFileToast', { name: file.name }));
        continue;
      }
      if (file.size === 0) {
        pushToast('error', t('upload.emptyFileToast', { name: file.name }));
        continue;
      }
      if (file.size > 20 * 1024 * 1024) {
        pushToast('error', t('upload.fileTooLargeToast', { name: file.name }));
        continue;
      }
      next.push({
        localId: `${file.name}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        file,
        status: 'READY',
        progress: 0,
      });
    }
    if (next.length > 0) {
      setQueue((prev) => [...prev, ...next]);
      setPipelineStep(0);
    }
  };

  const ensureManualConfirmed = (): boolean => {
    if (selectionMode !== 'manual') return true;
    if (!parsedManualPrimary) {
      pushToast('error', t('upload.manualSelectRequired'));
      return false;
    }
    if (!manualOverrideConfirmed) {
      pushToast('warning', t('upload.manualConfirmRequired'));
      return false;
    }
    return true;
  };

  const uploadSingleItem = async (item: QueuedFileItem): Promise<DocumentSummary | null> => {
    const controller = new AbortController();
    abortMapRef.current.set(item.localId, controller);

    setQueue((prev) =>
      prev.map((q) =>
        q.localId === item.localId ? { ...q, status: 'UPLOADING', progress: 8, error: undefined } : q
      )
    );
    setPipelineStep(1);

    try {
      const formData = new FormData();
      formData.append('file', item.file);
      formData.append('category', category);

      const res = await uploadFileWithProgress<{
        document: DocumentSummary;
        duplicateDetected?: boolean;
        duplicateOfDocumentId?: string | null;
      }>(
        '/documents/upload',
        formData,
        {
          signal: controller.signal,
          onProgress: (pct) => {
            setPipelineStep(pct < 50 ? 2 : pct < 90 ? 3 : 4);
            setQueue((prev) =>
              prev.map((q) => (q.localId === item.localId ? { ...q, progress: pct } : q))
            );
          },
        }
      );

      setPipelineStep(5);
      setQueue((prev) =>
        prev.map((q) =>
          q.localId === item.localId
            ? {
                ...q,
                status: 'UPLOADED',
                progress: 100,
                uploadedDoc: res.document,
                duplicateDetected: res.duplicateDetected,
                duplicateOfDocumentId: res.duplicateOfDocumentId,
              }
            : q
        )
      );
      setPreviewDocId(res.document.id);
      if (res.duplicateDetected) {
        pushToast('warning', t('upload.duplicateExistsToast', { name: res.document.originalName }));
      } else {
        pushToast(
          'success',
          t('upload.uploadedIndexedToast', {
            name: res.document.originalName,
            pages: res.document.pageCount,
          })
        );
      }
      return res.document;
    } catch (err) {
      const isCancelled = err instanceof ApiError && err.data?.aborted;
      const msg = translateApiError(err, t, 'upload.uploadFailed');
      setQueue((prev) =>
        prev.map((q) =>
          q.localId === item.localId
            ? { ...q, status: isCancelled ? 'CANCELLED' : 'FAILED', error: msg }
            : q
        )
      );
      pushToast(isCancelled ? 'info' : 'error', `${item.file.name}: ${msg}`);
      return null;
    } finally {
      abortMapRef.current.delete(item.localId);
    }
  };

  const cancelItemUpload = (localId: string) => {
    abortMapRef.current.get(localId)?.abort();
  };

  const removeQueueItem = (localId: string) => {
    abortMapRef.current.get(localId)?.abort();
    setQueue((prev) => prev.filter((q) => q.localId !== localId));
  };

  const uploadAndOptionallyAnalyze = async (runAnalysisImmediately: boolean) => {
    if (runAnalysisImmediately && !ensureManualConfirmed()) return;
    const targets = queue.filter((q) => q.status === 'READY' || q.status === 'FAILED' || q.status === 'CANCELLED');
    if (targets.length === 0) return;

    setUploading(true);
    let lastUploaded: DocumentSummary | null = null;
    try {
      for (const item of targets) {
        const doc = await uploadSingleItem(item);
        if (doc) lastUploaded = doc;
      }
      await queryClient.invalidateQueries({ queryKey: ['documents'] });
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] });

      if (runAnalysisImmediately && lastUploaded) {
        await triggerAnalysis(lastUploaded.id);
      }
    } finally {
      setUploading(false);
    }
  };

  const submitTextAndOptionallyAnalyze = async (runAnalysisImmediately: boolean) => {
    if (textStats.chars < 20) {
      pushToast('error', t('upload.textTooShortToast'));
      return;
    }
    if (runAnalysisImmediately && !ensureManualConfirmed()) return;

    if (runAnalysisImmediately) {
      setPipelineStep(5);
      await triggerRawTextAnalysis(textBody, textTitle.trim() || undefined);
      setTextTitle('');
      setTextBody('');
      return;
    }

    setUploading(true);
    setPipelineStep(2);
    try {
      const res = await apiRequest<{ document: DocumentSummary }>('/documents/text', {
        method: 'POST',
        body: JSON.stringify({
          title: textTitle.trim() || undefined,
          text: textBody,
          category,
        }),
      });
      setPipelineStep(5);
      pushToast('success', t('upload.savedIndexedToast', { name: res.document.originalName }));
      setTextTitle('');
      setTextBody('');
      await queryClient.invalidateQueries({ queryKey: ['documents'] });
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    } catch (err) {
      setPipelineStep(0);
      pushToast('error', translateApiError(err, t, 'upload.uploadFailed'));
    } finally {
      setUploading(false);
    }
  };

  const runStreamingAnalysisPayload = async (
    payloadKey: string,
    payload: Record<string, unknown>
  ) => {
    if (!ensureManualConfirmed()) return;

    setAnalyzingId(payloadKey);
    setLiveStatusText(t('upload.liveStarting'));
    try {
      const routingMode: RoutingMode = selectionMode === 'manual' ? 'MANUAL' : 'AUTO';
      const terminalEvent = await streamApiEvents<AnalysisStreamEvent>(
        '/analysis/stream',
        {
          method: 'POST',
          body: JSON.stringify({
            ...payload,
            routingMode,
            selectionMode,
            analysisOutputLanguage,
            manualPrimary: parsedManualPrimary,
            manualOverrideConfirmed: selectionMode === 'manual' ? manualOverrideConfirmed : undefined,
            skipClarification,
          }),
        },
        (evt) => {
          if (evt.type === 'node_update' && evt.node) {
            setLiveStatusText(`${evt.node.label} (${translateStatus(evt.node.status, t)})`);
          } else if (evt.type === 'chunk_progress' && evt.chunkProgress) {
            setLiveStatusText(
              t('upload.liveChunks', {
                done: evt.chunkProgress.completedChunks,
                total: evt.chunkProgress.totalChunks,
              })
            );
          } else if (evt.type === 'partial_findings' && evt.partialCounts) {
            setLiveStatusText(
              t('upload.liveFindings', {
                clauses: evt.partialCounts.clauses,
                findings: evt.partialCounts.findings,
              })
            );
          }
        }
      );

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['documents'] }),
        queryClient.invalidateQueries({ queryKey: ['analyses-list'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
      ]);

      const analysis = terminalEvent?.analysis;
      if (!analysis) {
        throw new Error(terminalEvent?.error || t('errors.ANALYSIS_FAILED'));
      }

      if (terminalEvent?.type === 'budget_required' || analysis.status === 'AWAITING_BUDGET_AUTHORIZATION') {
        pushToast('info', t('contracts.budgetToast'));
        navigate(`/workflow/${analysis.id}`);
      } else if (analysis.status === 'FAILED' || terminalEvent?.type === 'error') {
        pushToast('error', analysis.errorMessage || terminalEvent?.error || t('errors.ANALYSIS_FAILED'));
        navigate(`/workflow/${analysis.id}`);
      } else if (analysis.status === 'AWAITING_CLARIFICATION' || terminalEvent?.type === 'clarification_required') {
        pushToast('info', t('contracts.clarificationToast'));
        navigate(`/workflow/${analysis.id}`);
      } else {
        pushToast(
          'success',
          t('contracts.analysisStatusStep', { status: translateStatus(analysis.status, t) })
        );
        navigate(`/analysis/${analysis.id}`);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 402 && err.data?.analysis?.id) {
        pushToast('info', t('contracts.budgetToast'));
        navigate(`/workflow/${err.data.analysis.id}`);
      } else if (err instanceof ApiError && err.status === 503 && err.data?.analysis?.id) {
        pushToast('error', translateApiError(err, t, 'errors.AI_ANALYSIS_UNAVAILABLE'));
        navigate(`/workflow/${err.data.analysis.id}`);
      } else {
        pushToast('error', translateApiError(err, t, 'errors.ANALYSIS_FAILED'));
      }
    } finally {
      setAnalyzingId(null);
      setLiveStatusText('');
    }
  };

  const triggerAnalysis = async (documentId: string, budgetAuthorized = false) => {
    await runStreamingAnalysisPayload(documentId, { documentId, budgetAuthorized });
  };

  const triggerRawTextAnalysis = async (text: string, title?: string, budgetAuthorized = false) => {
    await runStreamingAnalysisPayload('raw-text', {
      text,
      title,
      category,
      budgetAuthorized,
    });
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await apiRequest(`/documents/${deleteTarget.id}`, {
        method: 'DELETE',
        body: JSON.stringify({ confirmed: true }),
      });
      pushToast('success', t('contracts.deletedToast'));
      setDeleteTarget(null);
      await queryClient.invalidateQueries({ queryKey: ['documents'] });
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    } catch (err) {
      pushToast('error', translateApiError(err, t, 'contracts.deleteFailed'));
    }
  };

  const lowTier = routingConfig?.fixedRouting?.find((r) => r.level === 'LOW');
  const highTier = routingConfig?.fixedRouting?.find((r) => r.level === 'HIGH');
  const lowMax = routingConfig?.complexityThresholds?.lowMax ?? 35;
  const highMin = routingConfig?.complexityThresholds?.highMin ?? 36;
  const verifierInfo = routingConfig?.verificationModel;

  const pendingUploadCount = queue.filter(
    (q) => q.status === 'READY' || q.status === 'FAILED' || q.status === 'CANCELLED'
  ).length;

  const manualNeedsConfirmation = selectionMode === 'manual' && !manualOverrideConfirmed;

  const processingSteps = [
    intakeMode === 'text' ? t('upload.stepTextReceived') : t('upload.stepFileReceived'),
    intakeMode === 'text' ? t('upload.stepInputValidation') : t('upload.stepFileValidation'),
    t('upload.stepTextExtraction'),
    t('upload.stepPreprocessing'),
    t('upload.stepReady'),
  ];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Contract Intake Card */}
        <div className="lg:col-span-2 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-6 space-y-5 shadow-xs">
          <ContractInput
            mode={intakeMode}
            onModeChange={(nextMode) => {
              setIntakeMode(nextMode);
              setPipelineStep(0);
            }}
            disabled={uploading || Boolean(analyzingId)}
            onFilesSelected={addFilesToQueue}
            minTextLength={20}
            textTitle={textTitle}
            onTextTitleChange={setTextTitle}
            textValue={textBody}
            onTextValueChange={(val) => {
              setTextBody(val);
              setPipelineStep(0);
            }}
            onClearText={() => {
              setTextTitle('');
              setTextBody('');
              setPipelineStep(0);
              setPreviewData(null);
            }}
            fileSlot={
              queue.length > 0 ? (
                <div className="space-y-2.5">
                  {queue.map((item) => (
                    <motion.div
                      key={item.localId}
                      initial={reduced ? false : { opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="p-3.5 rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0 flex-1">
                          <div className="font-medium text-[var(--cg-fg)] truncate">
                            {item.file.name}
                          </div>
                          <div className="text-[var(--cg-mu)] tabular-nums">
                            {(item.file.size / 1024).toFixed(1)} KB · {translateStatus(item.status, t)}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {item.status === 'UPLOADING' && (
                            <button
                              type="button"
                              onClick={() => cancelItemUpload(item.localId)}
                              className="px-2 py-1 rounded border border-[var(--cg-bd)] text-[var(--cg-hi)] hover:bg-[var(--cg-bg2)]"
                            >
                              {t('common.cancel')}
                            </button>
                          )}
                          {item.status === 'FAILED' && (
                            <button
                              type="button"
                              onClick={() => uploadSingleItem(item)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--cg-bd)] text-[var(--cg-ac)] hover:bg-[var(--cg-bg2)]"
                            >
                              <RefreshCw className="w-3 h-3" />
                              <span>{t('common.retry')}</span>
                            </button>
                          )}
                          {item.uploadedDoc && (
                            <>
                              <button
                                type="button"
                                onClick={() => navigate(`/contracts/${item.uploadedDoc!.id}`)}
                                className="px-2.5 py-1 rounded border border-[var(--cg-bd)] text-[var(--cg-fg)] hover:bg-[var(--cg-bg2)] font-medium"
                              >
                                {t('workspace.workspaceLabel')}
                              </button>
                              <button
                                type="button"
                                disabled={analyzingId === item.uploadedDoc.id || manualNeedsConfirmation}
                                onClick={() => triggerAnalysis(item.uploadedDoc!.id)}
                                className="px-2.5 py-1 rounded bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50 font-semibold"
                              >
                                {analyzingId === item.uploadedDoc.id ? t('contracts.running') : t('common.analyze')}
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => removeQueueItem(item.localId)}
                            aria-label={`${t('upload.removeFile')}: ${item.file.name}`}
                            className="p-1 text-[var(--cg-mu)] hover:text-[var(--cg-fg)]"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {(item.status === 'UPLOADING' || item.progress > 0) && (
                        <div className="h-1.5 w-full bg-[var(--cg-bd)] rounded-[4px] overflow-hidden">
                          <div
                            className={`h-full transition-all duration-200 ${
                              item.status === 'FAILED'
                                ? 'bg-[var(--cg-hi)]'
                                : item.status === 'UPLOADED'
                                  ? 'bg-[var(--cg-lo)]'
                                  : 'bg-[var(--cg-ac)]'
                            }`}
                            style={{ width: `${item.progress}%` }}
                          />
                        </div>
                      )}

                      {item.duplicateDetected && (
                        <div className="flex items-center justify-between gap-2 text-xs text-[var(--cg-md)]">
                          <span className="inline-flex items-center gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            <span>{t('contracts.duplicateNotice')}</span>
                          </span>
                          {item.duplicateOfDocumentId && (
                            <button
                              type="button"
                              onClick={() => navigate(`/contracts/${item.duplicateOfDocumentId}`)}
                              className="underline font-semibold"
                            >
                              {t('upload.openOriginal')}
                            </button>
                          )}
                        </div>
                      )}

                      {item.error && (
                        <div className="flex items-start gap-1.5 text-xs text-[var(--cg-hi)]">
                          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span>{item.error}</span>
                        </div>
                      )}
                    </motion.div>
                  ))}
                </div>
              ) : undefined
            }
          />

          {/* 5-Stage Processing Timeline */}
          <div className="pt-2 border-t border-[var(--cg-bd)]">
            <div className="text-[11px] font-semibold text-[var(--cg-mu)] mb-2.5">
              {t('upload.pipelineTitle')}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
              {processingSteps.map((step, i) => {
                const idx = i + 1;
                const completed = pipelineStep > idx || pipelineStep === 5;
                const active = pipelineStep === idx && uploading;
                return (
                  <div
                    key={step}
                    className={`p-2 rounded-lg border text-center transition-colors ${
 completed
 ? 'border-[var(--cg-lo)]/45 bg-[var(--cg-lob)] text-[var(--cg-lo)]'
 : active
 ? 'border-[var(--cg-ac)]/50 bg-[var(--cg-ac)]/10 text-[var(--cg-ac)]'
 : 'border-[var(--cg-bd)] text-[var(--cg-mu)]'
 }`}
                  >
                    <div className="flex items-center justify-center mb-1">
                      {completed ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Clock className="w-3.5 h-3.5" />}
                    </div>
                    <div className="text-[11px] font-medium leading-tight">{step}</div>
                  </div>
                );
              })}
            </div>
          </div>

          {analyzingId && liveStatusText && (
            <div className="rounded-lg border border-[var(--cg-ac)]/30 bg-[var(--cg-bg)] px-3.5 py-2.5 text-xs text-[var(--cg-ac)] flex items-center gap-2 font-medium">
              <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span className="truncate">{liveStatusText}</span>
            </div>
          )}

          {intakeMode === 'file' ? (
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={pendingUploadCount === 0 || uploading || Boolean(analyzingId) || manualNeedsConfirmation}
                onClick={() => uploadAndOptionallyAnalyze(true)}
                className="px-4 py-2 text-sm font-semibold rounded-lg bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50 whitespace-nowrap shadow-xs transition-all"
              >
                {uploading ? t('upload.processingBtn') : t('upload.uploadAndAnalyze')}
              </button>
              <button
                type="button"
                disabled={pendingUploadCount === 0 || uploading || Boolean(analyzingId)}
                onClick={() => uploadAndOptionallyAnalyze(false)}
                className="px-4 py-2 text-sm font-medium rounded-lg border border-[var(--cg-bd)] text-[var(--cg-fg)] hover:bg-[var(--cg-bg)] disabled:opacity-50 whitespace-nowrap transition-colors"
              >
                {t('upload.uploadOnly')}
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={textStats.chars < 20 || uploading || Boolean(analyzingId) || manualNeedsConfirmation}
                onClick={() => submitTextAndOptionallyAnalyze(true)}
                className="px-4 py-2 text-sm font-semibold rounded-lg bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50 whitespace-nowrap shadow-xs transition-all"
              >
                {analyzingId === 'raw-text' ? t('contracts.analyzing') : t('upload.submitAndAnalyze')}
              </button>
              <button
                type="button"
                disabled={textStats.chars < 20 || uploading || Boolean(analyzingId)}
                onClick={() => submitTextAndOptionallyAnalyze(false)}
                className="px-4 py-2 text-sm font-medium rounded-lg border border-[var(--cg-bd)] text-[var(--cg-fg)] hover:bg-[var(--cg-bg)] disabled:opacity-50 whitespace-nowrap transition-colors"
              >
                {t('upload.saveTextOnly')}
              </button>
            </div>
          )}
        </div>

        {/* Configuration Panel */}
        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-6 space-y-4 shadow-xs">
          <h3 className="text-sm font-display font-bold text-[var(--cg-fg)]">
            {t('upload.configTitle')}
          </h3>

          <div>
            <label className="block text-xs font-medium text-[var(--cg-mu)] mb-1.5">
              {t('contracts.documentType')}
            </label>
            <DocumentTypeSearchSelect value={category} onChange={(val) => setCategory(val)} />
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--cg-mu)] mb-1.5">
              {t('upload.analysisOutputLanguage')}
            </label>
            <select
              value={analysisOutputLanguage}
              onChange={(e) => setAnalysisOutputLanguage(e.target.value as 'auto' | SupportedLanguageCode)}
              aria-label={t('upload.analysisOutputLanguage')}
              className="w-full px-3 py-2 text-xs rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)]"
            >
              <option value="auto">{t('upload.analysisLangAuto')}</option>
              {SUPPORTED_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.nativeName} ({l.englishName})
                </option>
              ))}
            </select>
            <p className="mt-1 text-[11px] text-[var(--cg-mu)]">
              {t('upload.analysisLangHint')}
            </p>
          </div>

          {/* Routing Mode Selector */}
          <div>
            <label className="block text-xs font-medium text-[var(--cg-mu)] mb-1.5">
              {t('upload.routingMode')}
            </label>
            <div className="flex items-center gap-1 p-1 bg-[var(--cg-bg)] border border-[var(--cg-bd)] rounded-lg">
              <button
                type="button"
                onClick={() => {
                  setSelectionMode('auto');
                  setManualOverrideConfirmed(false);
                }}
                className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
 selectionMode === 'auto'
 ? 'bg-[var(--cg-bg2)] text-[var(--cg-ac)] shadow-xs font-semibold'
 : 'text-[var(--cg-mu)]'
 }`}
              >
                {t('upload.autoRouting')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectionMode('manual');
                  if (!manualModelKey && manualOptions[0]) {
                    setManualModelKey(manualOptions[0].key);
                  }
                }}
                className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
 selectionMode === 'manual'
 ? 'bg-[var(--cg-bg2)] text-[var(--cg-ac)] shadow-xs font-semibold'
 : 'text-[var(--cg-mu)]'
 }`}
              >
                {t('upload.manualRouting')}
              </button>
            </div>
          </div>

          {/* Mode A — Automatic Routing Policy */}
          {selectionMode === 'auto' ? (
            <div className="rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] p-3 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-[var(--cg-fg)]">
                <span>{t('upload.autoRoutingTitle')}</span>
                <span className="font-mono text-[11px] text-[var(--cg-ac)]">
                  {t('upload.twoModelAuto')}
                </span>
              </div>
              <p className="text-[11px] text-[var(--cg-mu)] leading-relaxed">
                {t('upload.autoRoutingDesc')}
              </p>
              <div className="space-y-1.5 text-[11px] font-mono text-[var(--cg-mu)]">
                <div className="flex items-center justify-between gap-2">
                  <span>{translateSeverity('LOW', t)} (0–{lowMax})</span>
                  <span className="text-[var(--cg-fg)] truncate">
                    {lowTier ? `${lowTier.provider} · ${lowTier.modelId}` : 'groq · openai/gpt-oss-120b'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span>{translateSeverity('HIGH', t)} ({highMin}–100)</span>
                  <span className="text-[var(--cg-fg)] truncate">
                    {highTier ? `${highTier.provider} · ${highTier.modelId}` : 'gemini · gemini-2.5-flash'}
                  </span>
                </div>
              </div>
            </div>
          ) : (
            /* Mode B — Manual Model Selection */
            <div className="rounded-lg border border-[var(--cg-ac)]/35 bg-[var(--cg-bg)] p-3.5 space-y-3">
              <div>
                <label className="block text-xs font-semibold text-[var(--cg-fg)] mb-1.5">
                  {t('upload.primaryModelSelect')}
                </label>
                <select
                  value={selectedManualOption?.key || ''}
                  onChange={(e) => {
                    setManualModelKey(e.target.value);
                    setManualOverrideConfirmed(false);
                  }}
                  aria-label={t('upload.primaryModelSelect')}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg2)] text-[var(--cg-fg)] font-medium"
                >
                  {manualOptions.map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      {opt.label}
                      {!opt.configured ? ` [${translateStatus(opt.availability, t)}]` : ''}
                    </option>
                  ))}
                </select>
                {selectedManualOption && (
                  <div className="mt-2 space-y-1 text-[11px] text-[var(--cg-mu)]">
                    <p>{selectedManualOption.description}</p>
                    <p className="font-mono text-[var(--cg-ac)]">
                      {selectedManualOption.fallbackLabel}
                    </p>
                  </div>
                )}
              </div>

              <label className="flex items-start gap-2 pt-2 border-t border-[var(--cg-bd)] text-xs text-[var(--cg-fg)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={manualOverrideConfirmed}
                  onChange={(e) => setManualOverrideConfirmed(e.target.checked)}
                  className="mt-0.5 accent-[var(--cg-ac)]"
                />
                <span className="font-medium">
                  {t('upload.manualConfirmCheckbox')}
                </span>
              </label>
            </div>
          )}

          {/* Live Complexity & Override Preview */}
          {(previewLoading || previewData) && (
            <div className="rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] p-3 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[var(--cg-fg)]">
                  {t('upload.complexityPreviewTitle')}
                </span>
                {previewLoading ? (
                  <span className="font-mono text-[11px] text-[var(--cg-mu)]">{t('upload.calculating')}</span>
                ) : previewData ? (
                  <span className="font-mono text-[11px] font-bold text-[var(--cg-ac)]">
                    {previewData.routing.complexityScore}/100 · {previewData.routing.complexityLevel}
                  </span>
                ) : null}
              </div>

              {previewData && (
                <>
                  <div className="space-y-1 text-[11px] font-mono text-[var(--cg-mu)]">
                    <div className="flex items-center justify-between gap-2">
                      <span>{t('upload.recommendedLabel')}:</span>
                      <span className="text-[var(--cg-fg)] truncate">
                        {previewData.routing.recommendedProvider}:{previewData.routing.recommendedModel}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span>{t('upload.selectedPrimaryLabel')}:</span>
                      <span className="text-[var(--cg-fg)] truncate">
                        {previewData.routing.selectedPrimaryProvider || '—'}:
                        {previewData.routing.selectedPrimaryModel || '—'}
                      </span>
                    </div>
                    {previewData.routing.fallbackProvider && (
                      <div className="flex items-center justify-between gap-2">
                        <span>{t('upload.autoFailoverLabel')}:</span>
                        <span className="truncate">
                          {previewData.routing.fallbackProvider}:{previewData.routing.fallbackModel}
                        </span>
                      </div>
                    )}
                  </div>

                  {previewData.documentTypeDetected && (
                    <div className="flex items-center justify-between gap-2 text-[11px] pt-1 border-t border-[var(--cg-bd)]">
                      <span className="text-[var(--cg-mu)]">{t('upload.detectedTypeLabel')}:</span>
                      <span className="font-semibold text-[var(--cg-fg)] truncate">
                        {getLegalDocumentTypeLabel(previewData.documentTypeDetected.detectedCategory)} (
                        {Math.round(previewData.documentTypeDetected.confidence * 100)}%)
                      </span>
                    </div>
                  )}

                  {previewData.completenessReport && previewData.completenessReport.isIncomplete && (
                    <div className="p-2.5 rounded-md border border-[var(--cg-md)]/60 bg-[var(--cg-mdb)] text-[11px] text-[var(--cg-md)] space-y-1">
                      <div className="font-semibold flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {t('upload.incompleteDraftLabel')} ({translateStatus(previewData.completenessReport.completenessStatus, t)} ·{' '}
                          {previewData.completenessReport.completenessScore}/100)
                        </span>
                      </div>
                      {previewData.completenessReport.summaryNotes.length > 0 && (
                        <p className="text-[var(--cg-fg)]">
                          {previewData.completenessReport.summaryNotes.join(' ')}
                        </p>
                      )}
                    </div>
                  )}

                  {previewData.preRouting.crossClauseConflicts.length > 0 && (
                    <div className="p-2.5 rounded-md border border-[var(--cg-hi)]/50 bg-[var(--cg-hib)] text-[11px] text-[var(--cg-hi)] flex items-start gap-2">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>
                        {t('upload.contradictionsBeforeLlm', {
                          count: previewData.preRouting.crossClauseConflicts.length,
                        })}
                      </span>
                    </div>
                  )}

                  {previewData.routing.manualOverrideWarning && (
                    <div className="p-2.5 rounded-md border border-[var(--cg-md)]/60 bg-[var(--cg-mdb)] text-[11px] text-[var(--cg-md)] flex items-start gap-2">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>{previewData.routing.manualOverrideWarning}</span>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* Independent Verification Notice (OpenRouter Only) */}
          <div className="rounded-lg border border-[var(--cg-ac)]/40 bg-[var(--cg-bg)] p-3 space-y-1 text-[11px]">
            <div className="flex items-center justify-between gap-2 font-semibold text-[var(--cg-ac)]">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                <span>{t('upload.independentVerifierTitle')}</span>
              </span>
              <span className="font-mono">
                {translateStatus(verifierInfo?.configured ? 'READY' : 'UNAVAILABLE', t)}
              </span>
            </div>
            <div className="font-mono text-[var(--cg-fg)] truncate">
              {verifierInfo ? `${verifierInfo.provider} · ${verifierInfo.modelId}` : 'openrouter · openai/gpt-4o-mini'}
            </div>
            <p className="text-[var(--cg-mu)]">
              {t('upload.dualVerificationDesc')}
            </p>
          </div>

          <label className="flex items-start gap-2 pt-2 border-t border-[var(--cg-bd)] text-xs text-[var(--cg-mu)] cursor-pointer">
            <input
              type="checkbox"
              checked={skipClarification}
              onChange={(e) => setSkipClarification(e.target.checked)}
              className="mt-0.5 rounded border-[var(--cg-bd)]"
            />
            <span>{t('upload.skipClarification')}</span>
          </label>
        </div>
      </div>

      {/* Upload History Table */}
      <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-[var(--cg-bd)] flex items-center justify-between">
          <h3 className="text-sm font-display font-bold text-[var(--cg-fg)]">
            {t('upload.uploadedDocsTitle')}
          </h3>
          <span className="text-xs text-[var(--cg-mu)] tabular-nums">
            {t('upload.docsCount', { count: docsData?.documents.length || 0 })}
          </span>
        </div>

        {docsLoading ? (
          <TableSkeleton rows={4} />
        ) : !docsData?.documents.length ? (
          <div className="p-8 text-center text-sm text-[var(--cg-mu)]">
            {t('upload.noUploadedDocs')}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start text-sm">
              <thead className="border-b border-[var(--cg-bd)] bg-[var(--cg-bg)] text-xs text-[var(--cg-mu)]">
                <tr>
                  <th className="px-5 py-3 font-medium">{t('upload.colFile')}</th>
                  <th className="px-4 py-3 font-medium">{t('upload.colCategory')}</th>
                  <th className="px-4 py-3 font-medium">{t('contracts.hashLabel')}</th>
                  <th className="px-4 py-3 font-medium text-end">{t('upload.colPagesWords')}</th>
                  <th className="px-4 py-3 font-medium">{t('common.status')}</th>
                  <th className="px-5 py-3 font-medium text-end">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--cg-bd)]">
                {docsData.documents.map((doc) => (
                  <tr
                    key={doc.id}
                    onClick={() => setPreviewDocId(doc.id)}
                    className="hover:bg-[var(--cg-bg)] transition-colors cursor-pointer"
                  >
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-2">
                        <FileText className="w-4 h-4 text-[var(--cg-ac)] shrink-0" />
                        <span className="font-medium text-[var(--cg-fg)]">
                          {doc.originalName}
                        </span>
                      </div>
                      <div className="text-xs text-[var(--cg-mu)] tabular-nums">
                        {(doc.sizeBytes / 1024).toFixed(1)} KB · {formatDateTime(doc.createdAt, i18n.language)}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-[var(--cg-mu)]">
                      {getLegalDocumentTypeLabel(doc.category)}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-[var(--cg-mu)]">
                      {doc.sha256.slice(0, 12)}...
                    </td>
                    <td className="px-4 py-3 text-end font-mono text-xs tabular-nums">
                      {doc.pageCount}p · {formatNumber(doc.wordCount, i18n.language)}w
                    </td>
                    <td className="px-4 py-3 font-mono text-xs">{translateStatus(doc.status, t)}</td>
                    <td className="px-5 py-3 text-end" onClick={(e) => e.stopPropagation()}>
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          disabled={analyzingId === doc.id || manualNeedsConfirmation}
                          onClick={() => triggerAnalysis(doc.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50 whitespace-nowrap"
                        >
                          <Play className="w-3 h-3" />
                          <span>{analyzingId === doc.id ? t('contracts.running') : t('common.analyze')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(doc)}
                          className="p-1.5 rounded-md text-[var(--cg-mu)] hover:text-[var(--cg-hi)] hover:bg-[var(--cg-hib)]"
                          aria-label={`${t('common.delete')} ${doc.originalName}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={t('contracts.deleteConfirmTitle')}
        description={t('contracts.deleteConfirmDesc', { name: deleteTarget?.originalName || '' })}
        confirmLabel={t('contracts.deleteBtn')}
        destructive
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
