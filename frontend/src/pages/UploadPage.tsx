import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { motion, useReducedMotion } from 'motion/react';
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
import { getLegalDocumentTypeLabel } from '../../../shared/legalDocumentTypes.ts';
import {
  AnalysisStreamEvent,
  ComplexityLevel,
  ContractCategory,
  ModelMetadata,
  PreRoutingSummary,
  ProviderId,
  RoutingMode,
  SelectionMode,
} from '../../../shared/types.ts';
import { ContractInput, ContractInputMode } from '../components/ContractInput.tsx';
import { DocumentTypeSearchSelect } from '../components/DocumentTypeSearchSelect.tsx';
import { ConfirmDialog, TableSkeleton, useToast } from '../components/UIPrimitives.tsx';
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
    fallbackLabel: 'Fallback: Gemini (gemini-4-hydrogen)',
  },
  {
    key: 'gemini:gemini-4-hydrogen',
    provider: 'gemini',
    modelId: 'gemini-4-hydrogen',
    label: 'Gemini – 4 Hydrogen (gemini-4-hydrogen)',
    description: 'Deeper multi-clause reasoning suited for complex or high-risk contracts.',
    fallbackLabel: 'Fallback: Groq (openai/gpt-oss-120b)',
  },
];

export function UploadPage() {
  const { pushToast } = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const reduced = useReducedMotion();
  const abortMapRef = useRef<Map<string, AbortController>>(new Map());

  const [intakeMode, setIntakeMode] = useState<IntakeMode>('file');
  const [textTitle, setTextTitle] = useState('');
  const [textBody, setTextBody] = useState('');

  const [queue, setQueue] = useState<QueuedFileItem[]>([]);
  const [category, setCategory] = useState<ContractCategory>('MSA');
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
    return MANUAL_PRIMARY_OPTIONS.map((opt) => {
      const reg = models.find((m) => m.provider === opt.provider && m.modelId === opt.modelId) ||
        models.find((m) => m.provider === opt.provider);
      const lowTier = routingConfig?.fixedRouting?.find((r) => r.level === 'LOW');
      const highTier = routingConfig?.fixedRouting?.find((r) => r.level === 'HIGH');
      const resolvedModelId =
        opt.provider === 'groq'
          ? lowTier?.modelId || reg?.modelId || opt.modelId
          : highTier?.modelId || reg?.modelId || opt.modelId;
      const configured = reg ? reg.configured && reg.availability !== 'UNREACHABLE' && reg.availability !== 'ERROR' : true;
      return {
        ...opt,
        key: `${opt.provider}:${resolvedModelId}`,
        modelId: resolvedModelId,
        configured,
      };
    });
  }, [modelsData?.models, routingConfig?.fixedRouting]);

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
      if (!ext || !['pdf', 'docx', 'txt'].includes(ext)) {
        pushToast('error', `${file.name}: Only PDF, DOCX, and TXT contracts are supported.`);
        continue;
      }
      if (file.size === 0) {
        pushToast('error', `${file.name}: Document is empty.`);
        continue;
      }
      if (file.size > 20 * 1024 * 1024) {
        pushToast('error', `${file.name}: Exceeds the 20 MB maximum upload limit.`);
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
      pushToast('error', 'Select Groq or Gemini as your primary model for Manual Routing.');
      return false;
    }
    if (!manualOverrideConfirmed) {
      pushToast('warning', 'Please confirm your manual primary model selection before running analysis.');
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

      const res = await uploadFileWithProgress<{ document: DocumentSummary }>(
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
            ? { ...q, status: 'UPLOADED', progress: 100, uploadedDoc: res.document }
            : q
        )
      );
      setPreviewDocId(res.document.id);
      pushToast('success', `Uploaded & indexed ${res.document.originalName} (${res.document.pageCount} pages)`);
      return res.document;
    } catch (err) {
      const isCancelled = err instanceof ApiError && err.data?.aborted;
      const msg = err instanceof Error ? err.message : 'Upload failed';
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
      pushToast('error', 'Contract text must be at least 20 characters.');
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
      pushToast('success', `Saved & indexed ${res.document.originalName}`);
      setTextTitle('');
      setTextBody('');
      await queryClient.invalidateQueries({ queryKey: ['documents'] });
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    } catch (err) {
      setPipelineStep(0);
      pushToast('error', err instanceof Error ? err.message : 'Failed to submit contract text');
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
    setLiveStatusText('Starting concurrent analysis pipeline...');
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
            manualPrimary: parsedManualPrimary,
            manualOverrideConfirmed: selectionMode === 'manual' ? manualOverrideConfirmed : undefined,
            skipClarification,
          }),
        },
        (evt) => {
          if (evt.type === 'node_update' && evt.node) {
            setLiveStatusText(`${evt.node.label} (${evt.node.status.toLowerCase()})`);
          } else if (evt.type === 'chunk_progress' && evt.chunkProgress) {
            setLiveStatusText(
              `Extracting chunks (${evt.chunkProgress.completedChunks}/${evt.chunkProgress.totalChunks})`
            );
          } else if (evt.type === 'partial_findings' && evt.partialCounts) {
            setLiveStatusText(
              `Live findings: ${evt.partialCounts.clauses} clauses · ${evt.partialCounts.findings} risks`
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
        throw new Error(terminalEvent?.error || 'Analysis did not return a valid result');
      }

      if (terminalEvent?.type === 'budget_required' || analysis.status === 'AWAITING_BUDGET_AUTHORIZATION') {
        pushToast('info', 'Monthly budget threshold reached. Review workflow or authorize run.');
        navigate(`/workflow/${analysis.id}`);
      } else if (analysis.status === 'FAILED' || terminalEvent?.type === 'error') {
        pushToast(
          'error',
          analysis.errorMessage ||
            terminalEvent?.error ||
            'Analysis failed. Your document has been preserved.'
        );
        navigate(`/workflow/${analysis.id}`);
      } else if (analysis.status === 'AWAITING_CLARIFICATION' || terminalEvent?.type === 'clarification_required') {
        pushToast('info', 'Clarification requested before proceeding. Complete questions in Workflow Orchestration.');
        navigate(`/workflow/${analysis.id}`);
      } else {
        pushToast('success', `Analysis ${analysis.status.toLowerCase()}`);
        navigate(`/analysis/${analysis.id}`);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 402 && err.data?.analysis?.id) {
        pushToast('info', 'Monthly budget threshold reached. Review workflow or authorize run.');
        navigate(`/workflow/${err.data.analysis.id}`);
      } else if (err instanceof ApiError && err.status === 503 && err.data?.analysis?.id) {
        pushToast('error', err.message || 'AI analysis is temporarily unavailable. Your document has been preserved.');
        navigate(`/workflow/${err.data.analysis.id}`);
      } else {
        pushToast('error', err instanceof Error ? err.message : 'Analysis failed');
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
      pushToast('success', `Deleted ${deleteTarget.originalName}`);
      setDeleteTarget(null);
      await queryClient.invalidateQueries({ queryKey: ['documents'] });
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Deletion failed');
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
    intakeMode === 'text' ? 'Text Received' : 'File Received',
    intakeMode === 'text' ? 'Input Validation' : 'File Validation',
    'Text Extraction',
    'Document Preprocessing',
    'Ready for Analysis',
  ];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Contract Intake Card */}
        <div className="lg:col-span-2 rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] p-6 space-y-5 shadow-xs">
          <ContractInput
            mode={intakeMode}
            onModeChange={(nextMode) => {
              setIntakeMode(nextMode);
              setPipelineStep(0);
            }}
            disabled={uploading || Boolean(analyzingId)}
            onFilesSelected={addFilesToQueue}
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
                      className="p-3.5 rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0 flex-1">
                          <div className="font-medium text-[#0B1230] dark:text-[#F1F5FD] truncate">
                            {item.file.name}
                          </div>
                          <div className="text-[#5A6786] dark:text-[#96A7CC] tabular-nums">
                            {(item.file.size / 1024).toFixed(1)} KB · {item.status}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {item.status === 'UPLOADING' && (
                            <button
                              type="button"
                              onClick={() => cancelItemUpload(item.localId)}
                              className="px-2 py-1 rounded border border-[#E2E8F4] dark:border-[#1E2A4A] text-[#E5484D] hover:bg-white dark:hover:bg-[#0F1738]"
                            >
                              Cancel
                            </button>
                          )}
                          {item.status === 'FAILED' && (
                            <button
                              type="button"
                              onClick={() => uploadSingleItem(item)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#E2E8F4] dark:border-[#1E2A4A] text-[#246BFD] dark:text-[#19D5E8] hover:bg-white dark:hover:bg-[#0F1738]"
                            >
                              <RefreshCw className="w-3 h-3" />
                              <span>Retry</span>
                            </button>
                          )}
                          {item.uploadedDoc && (
                            <button
                              type="button"
                              disabled={analyzingId === item.uploadedDoc.id || manualNeedsConfirmation}
                              onClick={() => triggerAnalysis(item.uploadedDoc!.id)}
                              className="px-2.5 py-1 rounded bg-gradient-to-r from-[#246BFD] to-[#19D5E8] disabled:opacity-50 text-white font-semibold"
                            >
                              {analyzingId === item.uploadedDoc.id ? 'Running...' : 'Analyze'}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => removeQueueItem(item.localId)}
                            aria-label={`Remove ${item.file.name}`}
                            className="p-1 text-[#5A6786] hover:text-[#0B1230] dark:hover:text-white"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {(item.status === 'UPLOADING' || item.progress > 0) && (
                        <div className="h-1.5 w-full bg-[#E2E8F4] dark:bg-[#1E2A4A] rounded-full overflow-hidden">
                          <div
                            className={`h-full transition-all duration-200 ${
                              item.status === 'FAILED'
                                ? 'bg-[#E5484D]'
                                : item.status === 'UPLOADED'
                                  ? 'bg-[#13C7A5]'
                                  : 'bg-gradient-to-r from-[#246BFD] to-[#19D5E8]'
                            }`}
                            style={{ width: `${item.progress}%` }}
                          />
                        </div>
                      )}

                      {item.error && (
                        <div className="flex items-start gap-1.5 text-xs text-[#E5484D] dark:text-[#F87171]">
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
          <div className="pt-2 border-t border-[#E2E8F4] dark:border-[#1E2A4A]">
            <div className="text-[11px] font-semibold text-[#5A6786] dark:text-[#96A7CC] mb-2.5">
              Document Processing Pipeline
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
                        ? 'border-[#13C7A5]/45 bg-[#13C7A5]/10 text-[#13A878] dark:text-[#2DD4BF]'
                        : active
                          ? 'border-[#246BFD]/50 bg-[#246BFD]/10 text-[#246BFD] dark:text-[#19D5E8]'
                          : 'border-[#E2E8F4] dark:border-[#1E2A4A] text-[#5A6786] dark:text-[#96A7CC]'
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
            <div className="rounded-lg border border-[#246BFD]/30 bg-[#246BFD]/8 dark:bg-[#19D5E8]/10 px-3.5 py-2.5 text-xs text-[#246BFD] dark:text-[#19D5E8] flex items-center gap-2 font-medium">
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
                className="px-4 py-2 text-sm font-semibold rounded-lg bg-gradient-to-r from-[#246BFD] to-[#19D5E8] hover:brightness-105 disabled:opacity-50 text-white whitespace-nowrap shadow-xs transition-all"
              >
                {uploading ? 'Processing...' : 'Upload & Run AI Analysis'}
              </button>
              <button
                type="button"
                disabled={pendingUploadCount === 0 || uploading || Boolean(analyzingId)}
                onClick={() => uploadAndOptionallyAnalyze(false)}
                className="px-4 py-2 text-sm font-medium rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] text-[#0B1230] dark:text-[#F1F5FD] hover:bg-[#F5F7FC] dark:hover:bg-[#15204B] disabled:opacity-50 whitespace-nowrap transition-colors"
              >
                Upload Only
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={textStats.chars < 20 || uploading || Boolean(analyzingId) || manualNeedsConfirmation}
                onClick={() => submitTextAndOptionallyAnalyze(true)}
                className="px-4 py-2 text-sm font-semibold rounded-lg bg-gradient-to-r from-[#246BFD] to-[#19D5E8] hover:brightness-105 disabled:opacity-50 text-white whitespace-nowrap shadow-xs transition-all"
              >
                {analyzingId === 'raw-text' ? 'Analyzing...' : 'Submit & Run AI Analysis'}
              </button>
              <button
                type="button"
                disabled={textStats.chars < 20 || uploading || Boolean(analyzingId)}
                onClick={() => submitTextAndOptionallyAnalyze(false)}
                className="px-4 py-2 text-sm font-medium rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] text-[#0B1230] dark:text-[#F1F5FD] hover:bg-[#F5F7FC] dark:hover:bg-[#15204B] disabled:opacity-50 whitespace-nowrap transition-colors"
              >
                Save Text Only
              </button>
            </div>
          )}
        </div>

        {/* Configuration Panel */}
        <div className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] p-6 space-y-4 shadow-xs">
          <h3 className="text-sm font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
            Analysis &amp; Routing Configuration
          </h3>

          <div>
            <label className="block text-xs font-medium text-[#5A6786] dark:text-[#96A7CC] mb-1.5">
              Document Type
            </label>
            <DocumentTypeSearchSelect value={category} onChange={(val) => setCategory(val)} />
          </div>

          {/* Routing Mode Selector */}
          <div>
            <label className="block text-xs font-medium text-[#5A6786] dark:text-[#96A7CC] mb-1.5">
              AI Routing Mode
            </label>
            <div className="flex items-center gap-1 p-1 bg-[#F5F7FC] dark:bg-[#070B1E] border border-[#E2E8F4] dark:border-[#1E2A4A] rounded-lg">
              <button
                type="button"
                onClick={() => {
                  setSelectionMode('auto');
                  setManualOverrideConfirmed(false);
                }}
                className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  selectionMode === 'auto'
                    ? 'bg-white dark:bg-[#0F1738] text-[#246BFD] dark:text-[#19D5E8] shadow-xs font-semibold'
                    : 'text-[#5A6786] dark:text-[#96A7CC]'
                }`}
              >
                Automatic Routing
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
                    ? 'bg-white dark:bg-[#0F1738] text-[#246BFD] dark:text-[#19D5E8] shadow-xs font-semibold'
                    : 'text-[#5A6786] dark:text-[#96A7CC]'
                }`}
              >
                Manual Routing
              </button>
            </div>
          </div>

          {/* Mode A — Automatic Routing Policy */}
          {selectionMode === 'auto' ? (
            <div className="rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] p-3 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-[#0B1230] dark:text-[#F1F5FD]">
                <span>Automatic Complexity Routing</span>
                <span className="font-mono text-[11px] text-[#246BFD] dark:text-[#19D5E8]">2-Model Auto</span>
              </div>
              <p className="text-[11px] text-[#5A6786] dark:text-[#96A7CC] leading-relaxed">
                Selects Groq or Gemini automatically from contract complexity with mutual failover if the selected provider fails.
              </p>
              <div className="space-y-1.5 text-[11px] font-mono text-[#5A6786] dark:text-[#96A7CC]">
                <div className="flex items-center justify-between gap-2">
                  <span>LOW (0–{lowMax})</span>
                  <span className="text-[#0B1230] dark:text-[#F1F5FD] truncate">
                    {lowTier ? `${lowTier.provider} · ${lowTier.modelId}` : 'groq · openai/gpt-oss-120b'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span>HIGH ({highMin}–100)</span>
                  <span className="text-[#0B1230] dark:text-[#F1F5FD] truncate">
                    {highTier ? `${highTier.provider} · ${highTier.modelId}` : 'gemini · gemini-4-hydrogen'}
                  </span>
                </div>
              </div>
            </div>
          ) : (
            /* Mode B — Manual Model Selection */
            <div className="rounded-lg border border-[#246BFD]/35 bg-[#F5F7FC] dark:bg-[#070B1E] p-3.5 space-y-3">
              <div>
                <label className="block text-xs font-semibold text-[#0B1230] dark:text-[#F1F5FD] mb-1.5">
                  Select Primary Model
                </label>
                <select
                  value={selectedManualOption?.key || ''}
                  onChange={(e) => {
                    setManualModelKey(e.target.value);
                    setManualOverrideConfirmed(false);
                  }}
                  aria-label="Manual primary AI model"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] text-[#0B1230] dark:text-[#F1F5FD] font-medium"
                >
                  {manualOptions.map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      {opt.label}
                      {!opt.configured ? ' [Not Configured]' : ''}
                    </option>
                  ))}
                </select>
                {selectedManualOption && (
                  <div className="mt-2 space-y-1 text-[11px] text-[#5A6786] dark:text-[#96A7CC]">
                    <p>{selectedManualOption.description}</p>
                    <p className="font-mono text-[#246BFD] dark:text-[#19D5E8]">
                      {selectedManualOption.fallbackLabel}
                    </p>
                  </div>
                )}
              </div>

              <label className="flex items-start gap-2 pt-2 border-t border-[#E2E8F4] dark:border-[#1E2A4A] text-xs text-[#0B1230] dark:text-[#F1F5FD] cursor-pointer">
                <input
                  type="checkbox"
                  checked={manualOverrideConfirmed}
                  onChange={(e) => setManualOverrideConfirmed(e.target.checked)}
                  className="mt-0.5 accent-[#246BFD]"
                />
                <span className="font-medium">
                  Confirm manual model selection
                </span>
              </label>
            </div>
          )}

          {/* Live Complexity & Override Preview */}
          {(previewLoading || previewData) && (
            <div className="rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] p-3 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[#0B1230] dark:text-[#F1F5FD]">
                  Pre-Analysis Complexity Preview
                </span>
                {previewLoading ? (
                  <span className="font-mono text-[11px] text-[#5A6786]">Calculating...</span>
                ) : previewData ? (
                  <span className="font-mono text-[11px] font-bold text-[#246BFD] dark:text-[#19D5E8]">
                    {previewData.routing.complexityScore}/100 · {previewData.routing.complexityLevel}
                  </span>
                ) : null}
              </div>

              {previewData && (
                <>
                  <div className="space-y-1 text-[11px] font-mono text-[#5A6786] dark:text-[#96A7CC]">
                    <div className="flex items-center justify-between gap-2">
                      <span>Recommended:</span>
                      <span className="text-[#0B1230] dark:text-[#F1F5FD] truncate">
                        {previewData.routing.recommendedProvider}:{previewData.routing.recommendedModel}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span>Selected Primary:</span>
                      <span className="text-[#0B1230] dark:text-[#F1F5FD] truncate">
                        {previewData.routing.selectedPrimaryProvider || '—'}:
                        {previewData.routing.selectedPrimaryModel || '—'}
                      </span>
                    </div>
                    {previewData.routing.fallbackProvider && (
                      <div className="flex items-center justify-between gap-2">
                        <span>Auto Failover:</span>
                        <span className="truncate">
                          {previewData.routing.fallbackProvider}:{previewData.routing.fallbackModel}
                        </span>
                      </div>
                    )}
                  </div>

                  {previewData.routing.manualOverrideWarning && (
                    <div className="p-2.5 rounded-md border border-[#F5B942]/60 bg-[#F5B942]/12 text-[11px] text-[#C4820A] dark:text-[#FBBF24] flex items-start gap-2">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>{previewData.routing.manualOverrideWarning}</span>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* Independent Verification Notice (OpenRouter Only) */}
          <div className="rounded-lg border border-[#7957FF]/30 bg-[#7957FF]/6 dark:bg-[#7957FF]/12 p-3 space-y-1 text-[11px]">
            <div className="flex items-center justify-between gap-2 font-semibold text-[#7957FF] dark:text-[#A78BFA]">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                <span>Independent Verification Only</span>
              </span>
              <span className="font-mono">
                {verifierInfo?.configured ? 'READY' : 'UNAVAILABLE'}
              </span>
            </div>
            <div className="font-mono text-[#0B1230] dark:text-[#F1F5FD] truncate">
              {verifierInfo ? `${verifierInfo.provider} · ${verifierInfo.modelId}` : 'openrouter · openai/gpt-4o-mini'}
            </div>
            <p className="text-[#5A6786] dark:text-[#96A7CC]">
              Audits primary findings independently after primary analysis; never selectable as a primary model.
            </p>
          </div>

          <label className="flex items-start gap-2 pt-2 border-t border-[#E2E8F4] dark:border-[#1E2A4A] text-xs text-[#5A6786] dark:text-[#96A7CC] cursor-pointer">
            <input
              type="checkbox"
              checked={skipClarification}
              onChange={(e) => setSkipClarification(e.target.checked)}
              className="mt-0.5 rounded border-[#E2E8F4] dark:border-[#1E2A4A]"
            />
            <span>Skip clarification gate for drafts</span>
          </label>
        </div>
      </div>

      {/* Upload History Table */}
      <div className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-[#E2E8F4] dark:border-[#1E2A4A] flex items-center justify-between">
          <h3 className="text-sm font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
            Uploaded Documents
          </h3>
          <span className="text-xs text-[#5A6786] dark:text-[#96A7CC] tabular-nums">
            {docsData?.documents.length || 0} document(s)
          </span>
        </div>

        {docsLoading ? (
          <TableSkeleton rows={4} />
        ) : !docsData?.documents.length ? (
          <div className="p-8 text-center text-sm text-[#5A6786] dark:text-[#96A7CC]">
            No uploaded contracts yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC]/70 dark:bg-[#070B1E]/60 text-xs text-[#5A6786] dark:text-[#96A7CC]">
                <tr>
                  <th className="px-5 py-3 font-medium">File</th>
                  <th className="px-4 py-3 font-medium">Category</th>
                  <th className="px-4 py-3 font-medium">SHA-256</th>
                  <th className="px-4 py-3 font-medium text-right">Pages / Words</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-5 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F4] dark:divide-[#1E2A4A]">
                {docsData.documents.map((doc) => (
                  <tr
                    key={doc.id}
                    onClick={() => setPreviewDocId(doc.id)}
                    className="hover:bg-[#F5F7FC] dark:hover:bg-[#15204B] transition-colors cursor-pointer"
                  >
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-2">
                        <FileText className="w-4 h-4 text-[#246BFD] dark:text-[#19D5E8] shrink-0" />
                        <span className="font-medium text-[#0B1230] dark:text-[#F1F5FD]">
                          {doc.originalName}
                        </span>
                      </div>
                      <div className="text-xs text-[#5A6786] dark:text-[#96A7CC] tabular-nums">
                        {(doc.sizeBytes / 1024).toFixed(1)} KB · {new Date(doc.createdAt).toLocaleString()}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-[#5A6786] dark:text-[#96A7CC]">
                      {getLegalDocumentTypeLabel(doc.category)}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-[#5A6786] dark:text-[#96A7CC]">
                      {doc.sha256.slice(0, 12)}...
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                      {doc.pageCount}p · {doc.wordCount.toLocaleString()}w
                    </td>
                    <td className="px-4 py-3 font-mono text-xs">{doc.status}</td>
                    <td className="px-5 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          disabled={analyzingId === doc.id || manualNeedsConfirmation}
                          onClick={() => triggerAnalysis(doc.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md bg-gradient-to-r from-[#246BFD] to-[#19D5E8] hover:brightness-105 disabled:opacity-50 text-white whitespace-nowrap"
                        >
                          <Play className="w-3 h-3" />
                          <span>{analyzingId === doc.id ? 'Running...' : 'Analyze'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(doc)}
                          className="p-1.5 rounded-md text-[#5A6786] hover:text-[#E5484D] hover:bg-[#E5484D]/10"
                          aria-label={`Delete ${doc.originalName}`}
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
        title="Confirm Contract Deletion"
        description={`Deleting "${deleteTarget?.originalName}" removes the stored document permanently. This action is recorded in the audit log.`}
        confirmLabel="Delete Contract"
        destructive
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
