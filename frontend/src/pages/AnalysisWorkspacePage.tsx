import React, { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Download,
  FileText,
  GitBranch,
  Globe2,
  Highlighter,
  Play,
  Search,
  ShieldCheck,
  Sparkles,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { SUPPORTED_LANGUAGES, getLanguageDefinition, isRtlLanguage } from '../../../shared/languages.ts';
import { getLegalDocumentTypeLabel } from '../../../shared/legalDocumentTypes.ts';
import { hasPermission } from '../../../shared/rbac.ts';
import {
  AIWorkflowRecord,
  AuditLogRecord,
  ContractAnalysisRecord,
  ContractVersionRecord,
  DisagreementRecord,
  DocumentRecord,
  ExtractedEntityItem,
  NLPAnalysisRecord,
  ReviewRecord,
  RiskSeverity,
  TranslationRecord,
  VerificationResultRecord,
} from '../../../shared/types.ts';
import { ContractAssistantPanel } from '../components/ContractAssistantPanel.tsx';
import {
  AnalysisHistoryTab,
  LanguageAnalysisTab,
  NlpAnalysisTab,
} from '../components/ContractNlpTabs.tsx';
import {
  EmptyState,
  SeverityText,
  TableSkeleton,
  VerificationText,
  useToast,
} from '../components/UIPrimitives.tsx';
import { useAuth } from '../contexts/AuthContext.tsx';
import {
  formatCurrency,
  formatDateTime,
  formatNumber,
  translateApiError,
  translateSeverity,
  translateStatus,
  translateVerificationStatus,
} from '../i18n/formatters.ts';
import { apiRequest, downloadAuthenticatedFile, getContractUsage } from '../services/api.ts';

function HighlightedText({
  text,
  needle,
  fontSizePx,
  entities,
  showEntities,
}: {
  text: string;
  needle: string;
  fontSizePx: number;
  entities: ExtractedEntityItem[];
  showEntities: boolean;
}) {
  const style = { fontSize: `${fontSizePx}px`, lineHeight: 1.65 };

  const cleanNeedle = needle.trim();
  if (cleanNeedle.length >= 3) {
    const idx = text.toLowerCase().indexOf(cleanNeedle.toLowerCase());
    if (idx !== -1) {
      const before = text.slice(0, idx);
      const match = text.slice(idx, idx + cleanNeedle.length);
      const after = text.slice(idx + cleanNeedle.length);
      return (
        <span className="whitespace-pre-wrap" style={style}>
          {before}
          <mark className="bg-[var(--cg-mdb)] text-[var(--cg-fg)] px-0.5 rounded">
            {match}
          </mark>
          {after}
        </span>
      );
    }
  }

  if (showEntities && entities.length > 0) {
    const entityTerms = Array.from(
      new Set(
        entities
          .filter((e) => e.verificationStatus !== 'DISMISSED' && e.text.trim().length >= 3)
          .map((e) => e.text.trim())
      )
    )
      .sort((a, b) => b.length - a.length)
      .slice(0, 30);

    if (entityTerms.length > 0) {
      const escaped = entityTerms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      const regex = new RegExp(`(${escaped.join('|')})`, 'gi');
      const parts = text.split(regex);
      return (
        <span className="whitespace-pre-wrap" style={style}>
          {parts.map((part, idx) => {
            const matched = entities.find(
              (e) => e.text.trim().toLowerCase() === part.toLowerCase()
            );
            if (!matched) return <React.Fragment key={idx}>{part}</React.Fragment>;
            return (
              <mark
                key={idx}
                title={`${matched.entityType}: ${matched.normalizedValue}`}
                className="bg-[var(--cg-lob)] text-[var(--cg-fg)] border-b border-[var(--cg-lo)] px-0.5 rounded-xs"
              >
                {part}
              </mark>
            );
          })}
        </span>
      );
    }
  }

  return (
    <span className="whitespace-pre-wrap" style={style}>
      {text}
    </span>
  );
}

type WorkspaceTab =
  | 'overview'
  | 'original'
  | 'nlp'
  | 'clauses'
  | 'obligations'
  | 'language'
  | 'risk'
  | 'verification'
  | 'reviews'
  | 'usage'
  | 'assistant'
  | 'history';

const VALID_TABS: WorkspaceTab[] = [
  'overview',
  'original',
  'nlp',
  'clauses',
  'obligations',
  'language',
  'risk',
  'verification',
  'reviews',
  'usage',
  'assistant',
  'history',
];

export function AnalysisWorkspacePage() {
  const { id, contractId } = useParams<{ id?: string; contractId?: string }>();
  const [searchParams] = useSearchParams();
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const canRunAnalysis = hasPermission(user?.role, 'nlp:analyze');
  const initialTab = searchParams.get('tab') as WorkspaceTab | null;

  const [selectedId, setSelectedId] = useState<string>(id || '');
  const [activePage, setActivePage] = useState<number>(() => {
    const p = Number(searchParams.get('page'));
    return Number.isFinite(p) && p >= 1 ? p : 1;
  });
  const [zoomPct, setZoomPct] = useState(100);
  const [searchTerm, setSearchTerm] = useState('');
  const [activeQuote, setActiveQuote] = useState('');
  const [highlightEntities, setHighlightEntities] = useState(true);
  const [rightTab, setRightTab] = useState<WorkspaceTab>(
    initialTab && VALID_TABS.includes(initialTab) ? initialTab : 'overview'
  );
  const [severityFilter, setSeverityFilter] = useState<'ALL' | RiskSeverity>('ALL');
  const [findingQuery, setFindingQuery] = useState('');
  const [expandedFindings, setExpandedFindings] = useState<Record<string, boolean>>({});
  const [resumingDraft, setResumingDraft] = useState(false);
  const [retryingAnalysis, setRetryingAnalysis] = useState(false);
  const [startingAnalysis, setStartingAnalysis] = useState(false);
  const [updatingLanguage, setUpdatingLanguage] = useState(false);
  const [semanticQuery, setSemanticQuery] = useState('');
  const [semanticSearching, setSemanticSearching] = useState(false);
  const [semanticMatches, setSemanticMatches] = useState<Array<{
    chunkIndex: number;
    heading: string;
    pageNumber: number;
    score: number;
    excerpt: string;
    quote: string;
    matchedConcepts: string[];
    language: string;
  }> | null>(null);
  const [askClausePrompt, setAskClausePrompt] = useState<{ id: number; text: string } | null>(null);

  const { data: listData, isLoading: listLoading } = useQuery({
    queryKey: ['analyses-list'],
    queryFn: () =>
      apiRequest<{ analyses: Array<ContractAnalysisRecord & { documentName: string }> }>('/analysis'),
  });

  useEffect(() => {
    if (id) {
      setSelectedId(id);
    } else if (contractId && listData?.analyses) {
      const match = listData.analyses.find((a) => a.documentId === contractId);
      setSelectedId(match ? match.id : '');
    } else if (!contractId && !selectedId && listData?.analyses.length) {
      setSelectedId(listData.analyses[0].id);
    }
  }, [id, contractId, listData, selectedId]);

  useEffect(() => {
    const requestedTab = searchParams.get('tab') as WorkspaceTab | null;
    if (requestedTab && VALID_TABS.includes(requestedTab)) {
      setRightTab(requestedTab);
    }
  }, [searchParams]);

  const { data: detail, isLoading: detailLoading } = useQuery({
    queryKey: ['analysis-detail', selectedId],
    enabled: Boolean(selectedId),
    queryFn: () =>
      apiRequest<{
        analysis: ContractAnalysisRecord;
        document: DocumentRecord;
        workflow: AIWorkflowRecord | null;
        verification: VerificationResultRecord | null;
      }>(`/analysis/${selectedId}`),
  });

  const resolvedContractId = contractId || detail?.document?.id || '';

  const { data: contractWorkspace, isLoading: contractLoading } = useQuery({
    queryKey: ['contract-workspace', resolvedContractId],
    enabled: Boolean(resolvedContractId),
    queryFn: () =>
      apiRequest<{
        contract: DocumentRecord;
        versions: ContractVersionRecord[];
        nlpAnalysis: NLPAnalysisRecord | null;
        analyses: ContractAnalysisRecord[];
        translations: TranslationRecord[];
        reviews?: ReviewRecord[];
        disagreements?: DisagreementRecord[];
        auditLogs?: AuditLogRecord[];
        usageSummary?: any;
      }>(`/contracts/${resolvedContractId}`),
  });

  const analysis = detail?.analysis || contractWorkspace?.analyses?.[0] || null;
  const doc = detail?.document || contractWorkspace?.contract || null;
  const workflow = detail?.workflow || null;
  const verification = detail?.verification || null;
  const nlp = contractWorkspace?.nlpAnalysis || null;
  const versions = contractWorkspace?.versions || [];
  const docAnalyses = contractWorkspace?.analyses || (analysis ? [analysis] : []);
  const translations = contractWorkspace?.translations || [];
  const contractReviews = contractWorkspace?.reviews || [];
  const contractDisagreements = contractWorkspace?.disagreements || [];
  const contractAuditLogs = contractWorkspace?.auditLogs || [];

  const { data: contractUsageData, isLoading: contractUsageLoading } = useQuery({
    queryKey: ['contract-usage', doc?.id],
    enabled: Boolean(doc?.id) && rightTab === 'usage',
    queryFn: () => getContractUsage(doc!.id),
    initialData: contractWorkspace?.usageSummary || undefined,
  });

  const resolvedUsage = contractUsageData || contractWorkspace?.usageSummary || null;

  const pages = doc?.pages || [];
  const currentPageObj = pages.find((p) => p.pageNumber === activePage) || pages[0];
  const highlightTarget = activeQuote || searchTerm;
  const docLanguageCode = nlp?.languageDetection.primaryLanguage || doc?.primaryLanguage || 'en';
  const docRtl = isRtlLanguage(docLanguageCode);

  const filteredFindings = useMemo(() => {
    const list = analysis?.findings || [];
    const q = findingQuery.trim().toLowerCase();
    return list.filter((f) => {
      if (severityFilter !== 'ALL' && f.severity !== severityFilter) return false;
      if (q) {
        const hay = `${f.title} ${f.category} ${f.explanation} ${f.clauseReference} ${f.sourceQuote}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [analysis, severityFilter, findingQuery]);

  if (listLoading && !resolvedContractId) return <TableSkeleton rows={6} />;

  if (!doc && !detailLoading && !contractLoading && !listData?.analyses.length) {
    return (
      <EmptyState
        icon={FileText}
        title={t('workspace.emptyTitle')}
        description={t('workspace.emptyDesc')}
        actionLabel={t('contracts.uploadNew')}
        onAction={() => navigate('/upload')}
      />
    );
  }

  const jumpToEvidence = (quote: string, pageNumber: number | null) => {
    setActiveQuote(quote);
    if (pageNumber && pageNumber >= 1 && pageNumber <= pages.length) {
      setActivePage(pageNumber);
    } else if (pages.length > 0 && quote) {
      const needle = quote.slice(0, 32).toLowerCase();
      const found = pages.find((p) => p.text.toLowerCase().includes(needle));
      if (found) setActivePage(found.pageNumber);
    }
  };

  const triggerContractAnalysis = async () => {
    if (!doc) return;
    setStartingAnalysis(true);
    try {
      const res = await apiRequest<{ analysis: ContractAnalysisRecord }>('/analysis', {
        method: 'POST',
        body: JSON.stringify({ documentId: doc.id }),
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['analyses-list'] }),
        queryClient.invalidateQueries({ queryKey: ['contract-workspace', doc.id] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
      ]);
      setSelectedId(res.analysis.id);
      navigate(`/analysis/${res.analysis.id}`);
      pushToast('success', t('contracts.analysisCompletedToast'));
    } catch (err) {
      pushToast('error', translateApiError(err, t, 'errors.ANALYSIS_FAILED'));
    } finally {
      setStartingAnalysis(false);
    }
  };

  const handleOverrideLanguage = async (nextLang: string) => {
    if (!doc || !nextLang) return;
    setUpdatingLanguage(true);
    try {
      await apiRequest(`/contracts/${doc.id}/language`, {
        method: 'PATCH',
        body: JSON.stringify({ primaryLanguage: nextLang }),
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['contract-workspace', doc.id] }),
        queryClient.invalidateQueries({ queryKey: ['contracts-list'] }),
        queryClient.invalidateQueries({ queryKey: ['analysis-detail', selectedId] }),
      ]);
      pushToast(
        'success',
        t('workspace.languageUpdatedToast', { lang: getLanguageDefinition(nextLang).nativeName })
      );
    } catch (err) {
      pushToast('error', translateApiError(err, t, 'settings.langUpdateFailedToast'));
    } finally {
      setUpdatingLanguage(false);
    }
  };

  const handleSemanticSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!doc || !semanticQuery.trim()) return;
    setSemanticSearching(true);
    try {
      const res = await apiRequest<{
        matches: Array<{
          chunkIndex: number;
          heading: string;
          pageNumber: number;
          score: number;
          excerpt: string;
          quote: string;
          matchedConcepts: string[];
          language: string;
        }>;
      }>(`/contracts/${doc.id}/semantic-search`, {
        method: 'POST',
        body: JSON.stringify({ query: semanticQuery.trim(), topK: 6 }),
      });
      setSemanticMatches(res.matches || []);
    } catch (err) {
      pushToast('error', translateApiError(err, t, 'errors.INTERNAL_ERROR'));
    } finally {
      setSemanticSearching(false);
    }
  };

  const handleAskAiAboutClause = (ref: string, title: string, quote: string) => {
    setAskClausePrompt({
      id: Date.now(),
      text: t('workspace.askAiClausePrompt', {
        ref,
        title,
        quote: quote.slice(0, 260).replace(/\s+/g, ' ').trim(),
      }),
    });
    setRightTab('assistant');
  };

  const exportFindingsCsv = () => {
    if (!analysis) return;
    const header = [
      'Finding ID',
      'Severity',
      'Category',
      'Title',
      'Confidence',
      'Clause Ref',
      'Verification',
      'Recommendation',
    ];
    const lines = [
      header.join(','),
      ...analysis.findings.map((f) =>
        [
          f.findingId,
          f.severity,
          f.category,
          `"${f.title.replace(/"/g, '""')}"`,
          `${Math.round(f.confidence * 100)}%`,
          `"${f.clauseReference.replace(/"/g, '""')}"`,
          f.verificationStatus,
          `"${f.recommendation.replace(/"/g, '""')}"`,
        ].join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `findings-${analysis.id.slice(0, 8)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    pushToast('success', t('common.exportCsv'));
  };

  const pipelineMilestones = [
    { label: t('dag.documentIntake'), stage: 'PREPROCESSING' },
    { label: t('dag.complexityRouting'), stage: 'MODEL_SELECTION' },
    { label: t('dag.primaryExtraction'), stage: 'LLM_PROCESSING' },
    { label: t('workflow.validationPrefix', { status: '' }).replace(/:\s*$/, ''), stage: 'SCHEMA_VALIDATION' },
    { label: t('nav.verification'), stage: 'MULTI_MODEL_VERIFICATION' },
    { label: t('dag.riskScoring'), stage: 'BUSINESS_RULES' },
    { label: t('nav.audit'), stage: 'AUDIT_LOG' },
  ];

  const docFontSizePx = Math.round((14 * zoomPct) / 100);

  const formatScoreLabel = (a: ContractAnalysisRecord) =>
    a.riskScoring.verifiedRiskScore !== null && a.riskScoring.verifiedRiskScore !== undefined
      ? `${a.riskScoring.verifiedRiskScore}/100`
      : translateStatus('UNAVAILABLE', t);

  const avgConfidencePct =
    analysis && analysis.findings.length > 0
      ? Math.round(
          (analysis.findings.reduce((sum, f) => sum + f.confidence, 0) / analysis.findings.length) * 100
        )
      : null;

  const potentialContractRisksNlp = (nlp?.nlpRisks || []).filter(
    (r) => r.kind === 'POTENTIAL_CONTRACT_RISK'
  );
  const draftingDefectsNlp = (nlp?.nlpRisks || []).filter(
    (r) => r.kind === 'LEGAL_OR_DRAFTING_DEFECT'
  );

  return (
    <div className="space-y-4">
      {/* Selector & Metadata Bar */}
      <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-3">
          {listData && listData.analyses.length > 0 && (
            <>
              <span className="text-xs font-medium text-[var(--cg-mu)]">
                {t('workspace.workspaceLabel')}
              </span>
              <select
                value={selectedId}
                onChange={(e) => {
                  setSelectedId(e.target.value);
                  setActivePage(1);
                  setActiveQuote('');
                  navigate(`/analysis/${e.target.value}`);
                }}
                className="px-3 py-1.5 text-sm rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)]"
              >
                {!selectedId && <option value="">{doc?.originalName || t('nav.analysis')}</option>}
                {listData.analyses.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.documentName} · {translateStatus(a.status, t)} · {t('contracts.score')} {formatScoreLabel(a)}
                  </option>
                ))}
              </select>
            </>
          )}
          {doc && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-mono text-[var(--cg-lo)]">
                {getLanguageDefinition(analysis?.sourceLanguage || docLanguageCode).nativeName} (
                {(analysis?.sourceLanguage || docLanguageCode).toUpperCase()})
                {analysis?.analysisOutputLanguage &&
                analysis.analysisOutputLanguage !== 'auto' &&
                analysis.analysisOutputLanguage !== (analysis.sourceLanguage || docLanguageCode)
                  ? ` → ${getLanguageDefinition(analysis.analysisOutputLanguage).nativeName} (${analysis.analysisOutputLanguage.toUpperCase()})`
                  : ''}
                {nlp ? ` · ${t('workspace.nlpTab')} ${nlp.overallQualityScore}/100` : ''}
              </span>
              {canRunAnalysis && (
                <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--cg-mu)]">
                  <Globe2 className="w-3.5 h-3.5 text-[var(--cg-ac)] shrink-0" />
                  <span className="sr-only">{t('workspace.overrideLanguageLabel')}</span>
                  <select
                    aria-label={t('workspace.overrideLanguageLabel')}
                    disabled={updatingLanguage}
                    value={docLanguageCode}
                    onChange={(e) => handleOverrideLanguage(e.target.value)}
                    className="px-2 py-1 text-[11px] rounded-md border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)] disabled:opacity-50"
                  >
                    {SUPPORTED_LANGUAGES.map((l) => (
                      <option key={l.code} value={l.code}>
                        {l.nativeName} ({l.code.toUpperCase()})
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          )}
        </div>

        {analysis ? (
          <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--cg-mu)] tabular-nums">
            <span>
              {t('workspace.modeLabel')}:{' '}
              <strong className="font-mono text-[var(--cg-ac)]">
                {analysis.routingMode || (analysis.selectionMode === 'manual' ? 'MANUAL' : 'AUTO')}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {t('workspace.primaryModel')}:{' '}
              <strong className="font-mono text-[var(--cg-fg)]">
                {analysis.actualAnalysisProvider || analysis.primaryProvider || t('verification.notAssigned')}:
                {analysis.actualAnalysisModel || analysis.primaryModel || '—'}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {t('workspace.verifiedScoreLabel')}:{' '}
              <strong className="font-mono text-[var(--cg-ac)]">
                {formatScoreLabel(analysis)} ({translateSeverity(analysis.riskScoring.riskBand, t)})
              </strong>
            </span>
            <button
              type="button"
              onClick={() => navigate(`/verification/${analysis.id}`)}
              className="inline-flex items-center gap-1 text-[var(--cg-lo)] hover:underline font-semibold"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{t('nav.verification')}</span>
            </button>
            <button
              type="button"
              onClick={() => navigate(`/workflow/${analysis.id}`)}
              className="inline-flex items-center gap-1 text-[var(--cg-ac)] hover:underline font-semibold"
            >
              <GitBranch className="w-3.5 h-3.5" />
              <span>{t('nav.workflow')}</span>
            </button>
          </div>
        ) : (
          doc &&
          canRunAnalysis && (
            <button
              type="button"
              disabled={startingAnalysis}
              onClick={triggerContractAnalysis}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{startingAnalysis ? t('workspace.rerunningAi') : t('workspace.runAiAnalysis')}</span>
            </button>
          )
        )}
      </div>

      {analysis && doc && (
        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] px-4 py-3 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs shadow-xs tabular-nums">
          <div>
            <div className="text-[11px] text-[var(--cg-mu)]">{t('workspace.inputRoutingMode')}</div>
            <div className="font-mono font-semibold text-[var(--cg-fg)] mt-0.5">
              {doc.inputType === 'text' ? t('workspace.pasteLabel') : t('workspace.fileLabel')} ({doc.extension.toUpperCase()}) ·{' '}
              <span className="text-[var(--cg-ac)]">
                {analysis.routingMode || (analysis.selectionMode === 'manual' ? 'MANUAL' : 'AUTO')}
              </span>
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[var(--cg-mu)]">{t('workspace.estimatedTokens')}</div>
            <div className="font-mono font-semibold text-[var(--cg-fg)] mt-0.5">
              {formatNumber(analysis.preRoutingSummary?.tokens.estimatedInputTokens, i18n.language)}
              {analysis.preRoutingSummary?.tokens.totalRequiredTokens ? (
                <span className="text-[10px] font-normal text-[var(--cg-mu)] ms-1">
                  ({t('workspace.budgetLabel')}:{' '}
                  {formatNumber(analysis.preRoutingSummary.tokens.totalRequiredTokens, i18n.language)})
                </span>
              ) : null}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[var(--cg-mu)]">{t('workspace.clausesCountLabel')}</div>
            <div className="font-mono font-semibold text-[var(--cg-fg)] mt-0.5">
              {analysis.clauses.length > 0
                ? analysis.clauses.length
                : (analysis.preRoutingSummary?.clauseCount ?? nlp?.clauses.length ?? 0)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[var(--cg-mu)]">{t('workspace.complexityLevelLabel')}</div>
            <div className="font-mono font-semibold text-[var(--cg-ac)] mt-0.5">
              {analysis.complexityScore ?? analysis.preRoutingSummary?.complexityBreakdown.complexityScore ?? '—'}/100 ·{' '}
              {analysis.complexityLevel || analysis.routingLevel || analysis.preRoutingSummary?.routingLevel || '—'}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[var(--cg-mu)]">{t('workspace.actualPrimaryModel')}</div>
            <div className="font-mono font-semibold text-[var(--cg-fg)] mt-0.5 truncate">
              {(analysis.actualAnalysisProvider || analysis.primaryProvider)
                ? `${analysis.actualAnalysisProvider || analysis.primaryProvider}:${analysis.actualAnalysisModel || analysis.primaryModel}`
                : t('verification.notAssigned')}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[var(--cg-mu)]">{t('workspace.analysisStatusLabel')}</div>
            <div
              className={`font-mono font-semibold mt-0.5 ${
 analysis.status === 'COMPLETED'
 ? 'text-[var(--cg-lo)]'
 : analysis.status === 'FAILED'
 ? 'text-[var(--cg-hi)]'
 : 'text-[var(--cg-md)]'
 }`}
            >
              {translateStatus(analysis.status, t)}
            </div>
          </div>
        </div>
      )}

      {analysis?.manualOverrideWarning && (
        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-ac)]/40 bg-[var(--cg-bg)] px-4 py-3 text-xs text-[var(--cg-fg)] flex flex-wrap items-center justify-between gap-2">
          <span>
            <strong className="text-[var(--cg-ac)]">{t('workspace.manualOverrideActive')}:</strong>{' '}
            {analysis.manualOverrideWarning}
          </span>
          {analysis.recommendedProvider && (
            <span className="font-mono text-[11px] text-[var(--cg-mu)]">
              {t('upload.recommendedLabel')}: {analysis.recommendedProvider}:{analysis.recommendedModel}
            </span>
          )}
        </div>
      )}

      {(analysis?.fallbackUsed || analysis?.fallbackAttempted) && (
        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-md)]/50 bg-[var(--cg-mdb)] px-4 py-3 text-xs text-[var(--cg-md)] flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold">
            {t('workspace.failoverActivated')} ({translateStatus(analysis.fallbackExecutionStatus || 'SUCCESS', t)}):{' '}
            {analysis.fallbackDetails?.fallbackFromProvider
              ? `${analysis.fallbackDetails.fallbackFromProvider}:${analysis.fallbackDetails.fallbackFromModel} -> ${analysis.fallbackDetails.fallbackToProvider}:${analysis.fallbackDetails.fallbackToModel}`
              : analysis.selectedPrimaryProvider && analysis.actualAnalysisProvider
                ? `${analysis.selectedPrimaryProvider}:${analysis.selectedPrimaryModel} -> ${analysis.actualAnalysisProvider}:${analysis.actualAnalysisModel}`
                : t('workspace.failoverActivated')}
          </span>
          {(analysis.fallbackDetails?.fallbackReason || analysis.primaryFailureReason) && (
            <span className="font-mono text-[11px]">
              {analysis.fallbackDetails?.fallbackReason || analysis.primaryFailureReason}
            </span>
          )}
        </div>
      )}

      {analysis?.humanReviewRecommended && (
        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-md)]/50 bg-[var(--cg-mdb)] px-4 py-3 text-xs text-[var(--cg-fg)] flex flex-wrap items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-[var(--cg-md)] shrink-0 mt-0.5" />
          <div className="min-w-0 flex-1 space-y-1">
            <div className="font-semibold text-[var(--cg-md)]">
              {t('workspace.humanReviewRecommended')}
            </div>
            {analysis.humanReviewReasons && analysis.humanReviewReasons.length > 0 && (
              <ul className="list-disc ps-4 space-y-0.5 text-[var(--cg-mu)]">
                {analysis.humanReviewReasons.map((reason, idx) => (
                  <li key={idx}>{reason}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {analysis?.status === 'AWAITING_CLARIFICATION' && (
        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-md)]/50 bg-[var(--cg-mdb)] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="min-w-0 flex-1">
            <span className="font-semibold text-[var(--cg-md)]">
              {t('workspace.clarificationRequired')}
            </span>
            <p className="text-[var(--cg-mu)] mt-0.5">
              {analysis.clarificationRequest?.reason || t('workspace.clarificationRequired')}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={resumingDraft}
              onClick={async () => {
                setResumingDraft(true);
                try {
                  await apiRequest(`/analysis/${analysis.id}/clarify`, {
                    method: 'POST',
                    body: JSON.stringify({ answers: {}, proceedAnyway: true }),
                  });
                  await Promise.all([
                    queryClient.invalidateQueries({ queryKey: ['analysis-detail', analysis.id] }),
                    queryClient.invalidateQueries({ queryKey: ['analyses-list'] }),
                    queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
                  ]);
                  pushToast('success', t('contracts.analysisCompletedToast'));
                } catch (err) {
                  pushToast('error', translateApiError(err, t, 'errors.ANALYSIS_FAILED'));
                } finally {
                  setResumingDraft(false);
                }
              }}
              className="px-3.5 py-2 rounded-lg bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50 font-semibold whitespace-nowrap"
            >
              {resumingDraft ? t('contracts.analyzing') : t('workspace.analyzeAnyway')}
            </button>
            <button
              type="button"
              onClick={() => navigate(`/workflow/${analysis.id}`)}
              className="px-3.5 py-2 rounded-lg bg-[var(--cg-md)] text-[var(--cg-acfg)] hover:brightness-105 font-semibold whitespace-nowrap"
            >
              {t('workspace.clarifyResume')}
            </button>
          </div>
        </div>
      )}

      {/* Real-time 7-Milestone Pipeline Bar */}
      {workflow && (
        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] px-4 py-3 shadow-xs">
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 text-xs">
            {pipelineMilestones.map((m) => {
              const st = workflow.stages.find((s) => s.stage === m.stage);
              const status = st?.status || 'PENDING';
              const tone =
                status === 'COMPLETED'
                  ? 'border-[var(--cg-lo)]/35 bg-[var(--cg-lob)] text-[var(--cg-lo)]'
                  : status === 'FAILED'
                    ? 'border-[var(--cg-hi)]/40 bg-[var(--cg-hib)] text-[var(--cg-hi)]'
                    : 'border-[var(--cg-bd)] text-[var(--cg-mu)]';
              return (
                <div key={m.stage} className={`px-2.5 py-2 rounded-lg border flex items-center gap-2 ${tone}`}>
                  {status === 'COMPLETED' ? (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <Clock className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="font-medium truncate">{m.label}</div>
                    <div className="font-mono text-[10px] opacity-80">{translateStatus(status, t)}</div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {((detailLoading && Boolean(selectedId)) || contractLoading) && !doc ? (
        <TableSkeleton rows={6} />
      ) : doc ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left Panel: Original Document Viewer */}
          <div
            className={`${
 rightTab === 'original' ? 'lg:col-span-12' : 'lg:col-span-5'
 } rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] flex flex-col h-[740px] shadow-xs`}
          >
            <div className="px-4 py-3 border-b border-[var(--cg-bd)] flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-semibold text-[var(--cg-fg)] truncate max-w-[180px]">
                {doc.originalName}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[var(--cg-mu)] absolute start-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchTerm}
                    onChange={(e) => {
                      setSearchTerm(e.target.value);
                      setActiveQuote('');
                    }}
                    placeholder={t('workspace.findInPage')}
                    className="ps-8 pe-2 py-1 text-xs rounded-md border border-[var(--cg-bd)] bg-[var(--cg-bg)] w-32"
                  />
                </div>

                {nlp && nlp.entities.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setHighlightEntities((v) => !v)}
                    title={t('workspace.toggleNer')}
                    className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded-md border transition-colors ${
 highlightEntities
 ? 'border-[var(--cg-lo)] bg-[var(--cg-lob)] text-[var(--cg-lo)] font-semibold'
 : 'border-[var(--cg-bd)] text-[var(--cg-mu)]'
 }`}
                  >
                    <Highlighter className="w-3 h-3" />
                    <span>NER</span>
                  </button>
                )}

                <div className="flex items-center gap-0.5 text-xs font-mono border border-[var(--cg-bd)] rounded-md px-1 py-0.5">
                  <button
                    type="button"
                    onClick={() => setZoomPct((z) => Math.max(75, z - 10))}
                    aria-label={t('workspace.zoomOut')}
                    className="p-1 hover:bg-[var(--cg-bg)] rounded"
                  >
                    <ZoomOut className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoomPct(100)}
                    className="px-1 text-[11px] tabular-nums"
                    title={t('workspace.resetZoom')}
                  >
                    {zoomPct}%
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoomPct((z) => Math.min(150, z + 10))}
                    aria-label={t('workspace.zoomIn')}
                    className="p-1 hover:bg-[var(--cg-bg)] rounded"
                  >
                    <ZoomIn className="w-3 h-3" />
                  </button>
                </div>

                <div className="flex items-center gap-1 text-xs font-mono tabular-nums">
                  <button
                    type="button"
                    onClick={() => setActivePage((p) => Math.max(1, p - 1))}
                    disabled={activePage <= 1}
                    className="p-1 rounded border border-[var(--cg-bd)] disabled:opacity-40"
                    aria-label={t('workspace.prevPage')}
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <span className="px-1.5">
                    {activePage}/{pages.length || 1}
                  </span>
                  <button
                    type="button"
                    onClick={() => setActivePage((p) => Math.min(pages.length, p + 1))}
                    disabled={activePage >= pages.length}
                    className="p-1 rounded border border-[var(--cg-bd)] disabled:opacity-40"
                    aria-label={t('workspace.nextPage')}
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    downloadAuthenticatedFile(`/documents/${doc.id}/download`, doc.originalName).catch((err) =>
                      pushToast('error', translateApiError(err, t, 'reports.downloadFailed'))
                    )
                  }
                  aria-label={t('common.download')}
                  className="p-1.5 rounded border border-[var(--cg-bd)] hover:bg-[var(--cg-bg)]"
                >
                  <Download className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Cross-Language Semantic Search Bar */}
            <form
              onSubmit={handleSemanticSearch}
              className="px-4 py-2 border-b border-[var(--cg-bd)] bg-[var(--cg-bg)]/50 flex items-center gap-2 text-xs"
            >
              <Sparkles className="w-3.5 h-3.5 text-[var(--cg-ac)] shrink-0" />
              <input
                type="text"
                value={semanticQuery}
                onChange={(e) => setSemanticQuery(e.target.value)}
                placeholder={t('workspace.semanticSearchPlaceholder')}
                className="flex-1 px-2.5 py-1 rounded-md border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)] placeholder:text-[var(--cg-mu)]"
              />
              <button
                type="submit"
                disabled={semanticSearching || !semanticQuery.trim()}
                className="px-2.5 py-1 rounded-md bg-[var(--cg-ac)] text-[var(--cg-acfg)] font-semibold hover:brightness-105 disabled:opacity-50 whitespace-nowrap"
              >
                {semanticSearching ? t('workspace.semanticSearching') : t('workspace.semanticSearchBtn')}
              </button>
              {semanticMatches && (
                <button
                  type="button"
                  onClick={() => {
                    setSemanticMatches(null);
                    setSemanticQuery('');
                  }}
                  className="text-[var(--cg-mu)] hover:text-[var(--cg-fg)] text-[11px] underline shrink-0"
                >
                  {t('common.close')}
                </button>
              )}
            </form>

            {semanticMatches && (
              <div className="px-4 py-2.5 border-b border-[var(--cg-bd)] bg-[var(--cg-doc)] max-h-44 overflow-y-auto space-y-1.5 text-xs">
                <div className="font-semibold text-[var(--cg-ac)] flex items-center justify-between">
                  <span>{t('workspace.semanticMatchesTitle', { count: semanticMatches.length })}</span>
                </div>
                {semanticMatches.length === 0 ? (
                  <p className="text-[var(--cg-mu)]">{t('workspace.noSemanticMatches')}</p>
                ) : (
                  semanticMatches.map((m) => (
                    <button
                      key={`${m.chunkIndex}-${m.pageNumber}`}
                      type="button"
                      onClick={() => jumpToEvidence(m.quote, m.pageNumber)}
                      className="w-full text-start p-2 rounded-md border border-[var(--cg-bd)] bg-[var(--cg-bg2)] hover:border-[var(--cg-ac)] transition-colors space-y-0.5"
                    >
                      <div className="flex items-center justify-between gap-2 font-mono text-[10px]">
                        <span className="font-semibold text-[var(--cg-fg)] truncate">{m.heading}</span>
                        <span className="text-[var(--cg-lo)] shrink-0">
                          {t('workspace.pageLabel', { page: m.pageNumber })} · {Math.round(m.score * 100)}%
                        </span>
                      </div>
                      {m.matchedConcepts.length > 0 && (
                        <div className="text-[10px] font-mono text-[var(--cg-ac)]">
                          {m.matchedConcepts.join(' · ')}
                        </div>
                      )}
                      <div className="text-[11px] text-[var(--cg-mu)] line-clamp-2">{m.excerpt}</div>
                    </button>
                  ))
                )}
              </div>
            )}

            {activeQuote && (
              <div className="px-4 py-2 bg-[var(--cg-ac)]/10 border-b border-[var(--cg-ac)]/25 flex items-center justify-between gap-2 text-xs">
                <span className="truncate text-[var(--cg-ac)] font-medium">
                  {t('workspace.highlightingEvidence', { page: activePage })}
                </span>
                <button
                  type="button"
                  onClick={() => setActiveQuote('')}
                  className="text-[var(--cg-ac)] underline shrink-0"
                >
                  {t('compare.clear')}
                </button>
              </div>
            )}

            <div
              dir={docRtl ? 'rtl' : 'ltr'}
              className="flex-1 overflow-y-auto p-5 text-[var(--cg-fg)]/90"
            >
              {currentPageObj ? (
                <HighlightedText
                  text={currentPageObj.text}
                  needle={highlightTarget}
                  fontSizePx={docFontSizePx}
                  entities={nlp?.entities || []}
                  showEntities={highlightEntities}
                />
              ) : (
                <p className="text-[var(--cg-mu)]">{t('workspace.noPageText')}</p>
              )}
            </div>
          </div>

          {/* Right Panel: 8-Tab Contract Intelligence Workspace */}
          <div
            className={`${
 rightTab === 'original' ? 'lg:col-span-12' : 'lg:col-span-7'
 } rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] flex flex-col min-h-[740px] lg:h-[740px] shadow-xs`}
          >
            <div className="px-3 py-2.5 border-b border-[var(--cg-bd)] flex items-center gap-1 overflow-x-auto shrink-0">
              {(
                [
                  { id: 'overview', label: t('workspace.overviewTab') },
                  { id: 'original', label: t('workspace.originalTab') },
                  { id: 'nlp', label: `${t('workspace.nlpTab')}${nlp ? ` (${nlp.overallQualityScore})` : ''}` },
                  {
                    id: 'clauses',
                    label: `${t('workspace.clausesTab')} (${analysis?.clauses.length || nlp?.clauses.length || 0})`,
                  },
                  {
                    id: 'obligations',
                    label: `${t('workspace.obligationsTab')} (${analysis?.obligations.length || nlp?.semantic.obligationsExtracted.length || 0})`,
                  },
                  { id: 'language', label: t('workspace.languageTab') },
                  {
                    id: 'risk',
                    label: `${t('workspace.riskTab')} (${(analysis?.findings.length || 0) + (nlp?.nlpRisks.length || 0)})`,
                  },
                  { id: 'verification', label: t('workspace.verificationTab') },
                  {
                    id: 'reviews',
                    label: `${t('workspace.reviewsTab')} (${contractReviews.length})`,
                  },
                  { id: 'usage', label: t('workspace.usageTab') },
                  { id: 'assistant', label: t('workspace.assistantTab') },
                  { id: 'history', label: t('workspace.historyTab') },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setRightTab(tab.id)}
                  className={`px-2.5 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap transition-all ${
 rightTab === tab.id
 ? 'bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50 shadow-xs'
 : 'text-[var(--cg-mu)] hover:bg-[var(--cg-bg)]'
 }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {analysis?.status === 'FAILED' && (
                <div className="p-4 rounded-lg border border-[var(--cg-hi)]/40 bg-[var(--cg-hib)] text-xs text-[var(--cg-hi)] space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold">
                      {analysis.errorCode === 'AI_ANALYSIS_UNAVAILABLE'
                        ? t('workspace.failedUnavailableTitle')
                        : t('workspace.failedBeforeCompletion')}
                    </span>
                    {analysis.errorCode && (
                      <span className="font-mono text-[11px]">{analysis.errorCode}</span>
                    )}
                  </div>
                  <p className="text-[var(--cg-fg)]">
                    {analysis.errorMessage || t('workspace.failedBeforeCompletion')}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={retryingAnalysis}
                      onClick={async () => {
                        setRetryingAnalysis(true);
                        try {
                          const res = await apiRequest<{ analysis: { id: string } }>(
                            `/analysis/${analysis.id}/retry`,
                            {
                              method: 'POST',
                              body: JSON.stringify({ budgetAuthorized: true, allowFallback: true }),
                            }
                          );
                          await queryClient.invalidateQueries({ queryKey: ['analyses-list'] });
                          pushToast('success', t('contracts.analysisCompletedToast'));
                          setSelectedId(res.analysis.id);
                          navigate(`/analysis/${res.analysis.id}`);
                        } catch (err: any) {
                          if (err?.data?.analysis?.id) {
                            setSelectedId(err.data.analysis.id);
                            navigate(`/analysis/${err.data.analysis.id}`);
                          }
                          pushToast('error', translateApiError(err, t, 'workflow.retryFailedToast'));
                        } finally {
                          setRetryingAnalysis(false);
                        }
                      }}
                      className="px-3 py-1.5 rounded-md bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50 font-semibold whitespace-nowrap"
                    >
                      {retryingAnalysis ? t('workspace.retrying') : t('workspace.rerunFailover')}
                    </button>
                    <button
                      type="button"
                      disabled={retryingAnalysis}
                      onClick={async () => {
                        setRetryingAnalysis(true);
                        try {
                          const res = await apiRequest<{ analysis: { id: string } }>(
                            `/analysis/${analysis.id}/retry`,
                            { method: 'POST', body: JSON.stringify({ budgetAuthorized: true }) }
                          );
                          await queryClient.invalidateQueries({ queryKey: ['analyses-list'] });
                          pushToast('success', t('contracts.analysisCompletedToast'));
                          setSelectedId(res.analysis.id);
                          navigate(`/analysis/${res.analysis.id}`);
                        } catch (err: any) {
                          if (err?.data?.analysis?.id) {
                            setSelectedId(err.data.analysis.id);
                            navigate(`/analysis/${err.data.analysis.id}`);
                          }
                          pushToast('error', translateApiError(err, t, 'workflow.retryFailedToast'));
                        } finally {
                          setRetryingAnalysis(false);
                        }
                      }}
                      className="px-3 py-1.5 rounded-md bg-[var(--cg-hi)] text-[var(--cg-acfg)] font-semibold whitespace-nowrap disabled:opacity-50"
                    >
                      {retryingAnalysis ? t('workspace.retrying') : t('workspace.retryAnalysis')}
                    </button>
                  </div>
                </div>
              )}

              {/* TAB 1: OVERVIEW */}
              {rightTab === 'overview' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="p-3.5 rounded-[var(--cg-radius)] bg-[var(--cg-doc)] border border-[var(--cg-bd)]">
                      <div className="text-[11px] text-[var(--cg-mu)]">
                        {t('workspace.verifiedRiskScore')}
                      </div>
                      <div className="mt-1 text-xl font-bold font-mono tabular-nums text-[var(--cg-fg)]">
                        {analysis ? formatScoreLabel(analysis) : translateStatus('UNANALYZED', t)}
                      </div>
                    </div>

                    <div className="p-3.5 rounded-[var(--cg-radius)] bg-[var(--cg-doc)] border border-[var(--cg-bd)]">
                      <div className="text-[11px] text-[var(--cg-mu)]">
                        {t('workspace.nlpQualityScore')}
                      </div>
                      <div className="mt-1 text-xl font-bold font-mono tabular-nums text-[var(--cg-lo)]">
                        {nlp ? `${nlp.overallQualityScore}/100` : translateStatus('PENDING', t)}
                      </div>
                    </div>

                    <div className="p-3.5 rounded-[var(--cg-radius)] bg-[var(--cg-doc)] border border-[var(--cg-bd)]">
                      <div className="text-[11px] text-[var(--cg-mu)]">
                        {t('workspace.detectedLanguage')}
                      </div>
                      <div className="mt-1 text-sm font-bold font-mono text-[var(--cg-fg)] truncate">
                        {getLanguageDefinition(docLanguageCode).nativeName}
                      </div>
                    </div>

                    <div className="p-3.5 rounded-[var(--cg-radius)] bg-[var(--cg-doc)] border border-[var(--cg-bd)]">
                      <div className="text-[11px] text-[var(--cg-mu)]">
                        {t('workspace.meanConfidence')}
                      </div>
                      <div className="mt-1 text-xl font-bold font-mono tabular-nums text-[var(--cg-fg)]">
                        {avgConfidencePct !== null ? `${avgConfidencePct}%` : t('common.na')}
                      </div>
                    </div>
                  </div>

                  {analysis?.languageCapabilitiesNote && (
                    <div className="p-3.5 rounded-[var(--cg-radius)] border border-[var(--cg-ac)]/30 bg-[var(--cg-bg)] text-xs text-[var(--cg-fg)] space-y-1">
                      <div className="font-semibold text-[var(--cg-ac)]">
                        {t('workspace.languageCapabilitiesLabel')} (
                        {getLanguageDefinition(analysis.sourceLanguage || docLanguageCode).nativeName})
                      </div>
                      <p className="text-[var(--cg-mu)]">{analysis.languageCapabilitiesNote}</p>
                    </div>
                  )}

                  {!analysis && (
                    <div className="p-4 rounded-[var(--cg-radius)] border border-[var(--cg-ac)]/35 bg-[var(--cg-bg)] text-xs flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="font-semibold text-[var(--cg-fg)]">
                          {t('workspace.readyBannerTitle')}
                        </div>
                        <p className="text-[var(--cg-mu)] mt-0.5">
                          {t('workspace.readyBannerDesc')}
                        </p>
                      </div>
                      {canRunAnalysis && (
                        <button
                          type="button"
                          disabled={startingAnalysis}
                          onClick={triggerContractAnalysis}
                          className="px-3.5 py-2 rounded-lg bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50 font-semibold"
                        >
                          {startingAnalysis ? t('contracts.running') : t('workspace.runAiAnalysis')}
                        </button>
                      )}
                    </div>
                  )}

                  {analysis?.preRoutingSummary && (
                    <div className="p-4 rounded-[var(--cg-radius)] border border-[var(--cg-ac)]/45 bg-[var(--cg-doc)] space-y-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-[var(--cg-fg)]">
                          {t('workspace.routingAuditTitle')} ({analysis.routingMode || (analysis.selectionMode === 'manual' ? 'MANUAL' : 'AUTO')})
                        </span>
                        <span className="font-mono text-[11px] text-[var(--cg-ac)]">
                          {analysis.actualAnalysisProvider || analysis.primaryProvider || analysis.preRoutingSummary.selectedProvider}:
                          {analysis.actualAnalysisModel || analysis.primaryModel || analysis.preRoutingSummary.selectedModel}
                        </span>
                      </div>
                      <p className="text-[var(--cg-mu)] leading-relaxed">
                        {analysis.routingReason || analysis.preRoutingSummary.selectionExplanation}
                      </p>
                    </div>
                  )}

                  {(analysis?.documentTypeDetected || analysis?.completenessReport) && (
                    <div className="p-4 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-doc)] space-y-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-[var(--cg-fg)]">
                          {t('workspace.classificationCompleteness')}
                        </span>
                        {analysis.completenessReport && (
                          <span
                            className={`font-mono text-[11px] font-semibold ${
 analysis.completenessReport.isIncomplete
 ? 'text-[var(--cg-md)]'
 : 'text-[var(--cg-lo)]'
 }`}
                          >
                            {translateStatus(analysis.completenessReport.completenessStatus, t)} ·{' '}
                            {analysis.completenessReport.completenessScore}/100
                          </span>
                        )}
                      </div>
                      {analysis.documentTypeDetected && (
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <span className="text-[var(--cg-mu)]">
                            {t('workspace.detectedDocumentType')}
                          </span>
                          <span className="font-semibold text-[var(--cg-fg)]">
                            {getLegalDocumentTypeLabel(analysis.documentTypeDetected.detectedCategory)} (
                            {Math.round(analysis.documentTypeDetected.confidence * 100)}%)
                          </span>
                        </div>
                      )}
                      {analysis.completenessReport?.summaryNotes.length ? (
                        <p className="text-[var(--cg-mu)]">
                          {analysis.completenessReport.summaryNotes.join(' ')}
                        </p>
                      ) : null}
                    </div>
                  )}

                  {analysis?.extractedMetadata ? (
                    <dl className="divide-y divide-[var(--cg-bd)] text-xs">
                      {[
                        [t('workspace.contractTitleLabel'), analysis.extractedMetadata.contractTitle],
                        [t('workspace.typeLabel'), analysis.extractedMetadata.contractType],
                        [t('workspace.parties'), analysis.extractedMetadata.parties.join(', ') || t('workspace.notSpecified')],
                        [t('workspace.effectiveDate'), analysis.extractedMetadata.effectiveDate || t('workspace.notSpecified')],
                        [t('workspace.expirationDate'), analysis.extractedMetadata.expirationDate || t('workspace.notSpecified')],
                        [t('workspace.paymentTermsLabel'), analysis.extractedMetadata.paymentTerms || t('workspace.notSpecified')],
                        [t('workspace.jurisdictionLabel'), analysis.extractedMetadata.jurisdiction || t('workspace.notSpecified')],
                        [t('workspace.terminationLabel'), analysis.extractedMetadata.terminationConditions || t('workspace.notSpecified')],
                        [t('workspace.liabilityCapLabel'), analysis.extractedMetadata.limitationOfLiabilitySummary || t('workspace.notSpecified')],
                      ].map(([label, val]) => (
                        <div key={label} className="py-2.5 grid grid-cols-3 gap-3">
                          <dt className="font-medium text-[var(--cg-mu)]">{label}</dt>
                          <dd className="col-span-2 text-[var(--cg-fg)]">{val}</dd>
                        </div>
                      ))}
                    </dl>
                  ) : (
                    <dl className="divide-y divide-[var(--cg-bd)] text-xs">
                      <div className="py-2.5 grid grid-cols-3 gap-3">
                        <dt className="font-medium text-[var(--cg-mu)]">{t('workspace.documentLabel')}</dt>
                        <dd className="col-span-2 text-[var(--cg-fg)]">{doc.originalName}</dd>
                      </div>
                      <div className="py-2.5 grid grid-cols-3 gap-3">
                        <dt className="font-medium text-[var(--cg-mu)]">{t('workspace.categoryLabel')}</dt>
                        <dd className="col-span-2 text-[var(--cg-fg)]">
                          {getLegalDocumentTypeLabel(doc.category)}
                        </dd>
                      </div>
                      <div className="py-2.5 grid grid-cols-3 gap-3">
                        <dt className="font-medium text-[var(--cg-mu)]">{t('workspace.pagesWordsLabel')}</dt>
                        <dd className="col-span-2 font-mono text-[var(--cg-fg)]">
                          {doc.pageCount} {t('common.pages')} · {formatNumber(doc.wordCount, i18n.language)} {t('common.words')}
                        </dd>
                      </div>
                      <div className="py-2.5 grid grid-cols-3 gap-3">
                        <dt className="font-medium text-[var(--cg-mu)]">{t('contracts.hashLabel')}</dt>
                        <dd className="col-span-2 font-mono break-all text-[var(--cg-mu)]">
                          {doc.sha256}
                        </dd>
                      </div>
                    </dl>
                  )}

                  {analysis?.fieldProvenance && analysis.fieldProvenance.length > 0 && (
                    <div className="pt-2 space-y-2 text-xs">
                      <div className="font-semibold text-[var(--cg-fg)]">
                        {t('workspace.fieldProvenance', { count: analysis.fieldProvenance.length })}
                      </div>
                      <div className="divide-y divide-[var(--cg-bd)] rounded-[var(--cg-radius)] border border-[var(--cg-bd)] overflow-hidden">
                        {analysis.fieldProvenance.map((fp) => (
                          <div key={fp.fieldName} className="p-2.5 bg-[var(--cg-bg2)] space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium text-[var(--cg-fg)]">
                                {fp.label || fp.fieldName}
                              </span>
                              <span className="font-mono text-[10px] font-semibold text-[var(--cg-mu)]">
                                {translateStatus(fp.status, t)} · {Math.round(fp.confidence * 100)}%
                              </span>
                            </div>
                            {fp.originalText && (
                              <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--cg-mu)]">
                                <span className="truncate italic">&ldquo;{fp.originalText}&rdquo;</span>
                                <button
                                  type="button"
                                  onClick={() => jumpToEvidence(fp.originalText!, fp.pageNumber ?? null)}
                                  className="text-[var(--cg-ac)] hover:underline font-medium shrink-0"
                                >
                                  {t('common.locate')}
                                </button>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 2: ORIGINAL DOCUMENT INFO */}
              {rightTab === 'original' && (
                <div className="space-y-3 text-xs">
                  <div className="p-4 rounded-[var(--cg-radius)] bg-[var(--cg-doc)] border border-[var(--cg-bd)] flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-[var(--cg-fg)]">
                        {t('workspace.focusModeTitle')}
                      </div>
                      <p className="text-[var(--cg-mu)] mt-0.5">
                        {t('workspace.focusModeDesc')}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setRightTab('overview')}
                      className="px-3 py-1.5 rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg2)] font-semibold"
                    >
                      {t('workspace.returnSplitView')}
                    </button>
                  </div>
                </div>
              )}

              {/* TAB 3: NLP ANALYSIS */}
              {rightTab === 'nlp' && (
                <NlpAnalysisTab
                  contractId={doc.id}
                  nlp={nlp}
                  loading={contractLoading}
                  onLocateText={(q) => jumpToEvidence(q, null)}
                  onNavigateAnalysis={(aid) => navigate(`/analysis/${aid}`)}
                />
              )}

              {/* TAB 4: CLAUSE ANALYSIS */}
              {rightTab === 'clauses' && (
                <div className="space-y-3">
                  {analysis && analysis.clauses.length > 0 ? (
                    analysis.clauses.map((c) => {
                      const matchedNlp = nlp?.clauses.find(
                        (nc) =>
                          nc.clauseRef.toLowerCase() === c.sectionRef.toLowerCase() ||
                          nc.heading.toLowerCase().includes(c.title.toLowerCase().slice(0, 12))
                      );
                      return (
                        <div
                          key={c.clauseId}
                          className="p-3.5 rounded-lg border border-[var(--cg-bd)] space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-[var(--cg-fg)]">
                              {c.sectionRef} · {c.title}
                            </span>
                            <div className="flex items-center gap-3 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleAskAiAboutClause(c.sectionRef, c.title, c.sourceQuote || c.summary)}
                                className="inline-flex items-center gap-1 text-[var(--cg-lo)] font-medium hover:underline"
                              >
                                <Bot className="w-3 h-3" />
                                <span>{t('workspace.askAiAboutClause')}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => jumpToEvidence(c.sourceQuote, c.pageNumber)}
                                className="text-[var(--cg-ac)] font-medium hover:underline"
                              >
                                {t('common.locate')}
                              </button>
                            </div>
                          </div>
                          {matchedNlp && matchedNlp.predictedCategories.length > 0 && (
                            <div className="font-mono text-[10px] text-[var(--cg-lo)]">
                              {matchedNlp.predictedCategories
                                .map((cat) => `${cat.category} (${Math.round(cat.confidence * 100)}%)`)
                                .join(' · ')}
                            </div>
                          )}
                          <p className="text-xs text-[var(--cg-mu)]">{c.summary}</p>
                        </div>
                      );
                    })
                  ) : nlp && nlp.clauses.length > 0 ? (
                    nlp.clauses.map((nc) => (
                      <div
                        key={nc.clauseId}
                        className="p-3.5 rounded-lg border border-[var(--cg-bd)] space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-[var(--cg-fg)]">
                            {nc.clauseRef} · {nc.heading}
                          </span>
                          <div className="flex items-center gap-3 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleAskAiAboutClause(nc.clauseRef, nc.heading, nc.text)}
                              className="inline-flex items-center gap-1 text-[var(--cg-lo)] font-medium hover:underline"
                            >
                              <Bot className="w-3 h-3" />
                              <span>{t('workspace.askAiAboutClause')}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => jumpToEvidence(nc.text.slice(0, 80), null)}
                              className="text-[var(--cg-ac)] font-medium hover:underline"
                            >
                              {t('common.locate')}
                            </button>
                          </div>
                        </div>
                        <div className="font-mono text-[10px] text-[var(--cg-lo)]">
                          {nc.predictedCategories
                            .map((cat) => `${cat.category} (${Math.round(cat.confidence * 100)}%)`)
                            .join(' · ')}{' '}
                          · {nc.wordCount} {t('common.words')} · {nc.obligationCount}
                        </div>
                        <p className="text-xs text-[var(--cg-mu)] line-clamp-3">{nc.text}</p>
                      </div>
                    ))
                  ) : (
                    <p className="text-xs text-[var(--cg-mu)]">{t('workspace.noClausesYet')}</p>
                  )}
                </div>
              )}

              {/* TAB 5: LANGUAGE ANALYSIS */}
              {rightTab === 'language' && (
                <LanguageAnalysisTab
                  contractId={doc.id}
                  nlp={nlp}
                  translations={translations}
                  onLocateText={(q) => jumpToEvidence(q, null)}
                />
              )}

              {/* TAB 6: RISK ANALYSIS (Potential Risks vs Legal/Drafting Defects vs Missing Clauses) */}
              {rightTab === 'risk' && (
                <div className="space-y-5 text-xs">
                  {analysis && (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-sm text-[var(--cg-fg)]">
                          {t('workspace.potentialRisksTitle')} ({filteredFindings.length})
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <input
                            type="text"
                            value={findingQuery}
                            onChange={(e) => setFindingQuery(e.target.value)}
                            placeholder={t('workspace.searchFindings')}
                            className="px-2.5 py-1 text-xs rounded-md border border-[var(--cg-bd)] bg-[var(--cg-bg)] w-36"
                          />
                          <select
                            value={severityFilter}
                            onChange={(e) => setSeverityFilter(e.target.value as any)}
                            className="px-2 py-1 text-xs rounded-md border border-[var(--cg-bd)] bg-[var(--cg-bg2)]"
                          >
                            <option value="ALL">{t('workspace.allSeverities')}</option>
                            <option value="CRITICAL">{translateSeverity('CRITICAL', t)}</option>
                            <option value="HIGH">{translateSeverity('HIGH', t)}</option>
                            <option value="MEDIUM">{translateSeverity('MEDIUM', t)}</option>
                            <option value="LOW">{translateSeverity('LOW', t)}</option>
                          </select>
                          {analysis.findings.length > 0 && (
                            <button
                              type="button"
                              onClick={exportFindingsCsv}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-md border border-[var(--cg-bd)] hover:bg-[var(--cg-bg)]"
                            >
                              <Download className="w-3 h-3" />
                              <span>{t('common.exportCsv')}</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {filteredFindings.length === 0 ? (
                        <p className="text-[var(--cg-mu)]">{t('workspace.noMatchingFindings')}</p>
                      ) : (
                        filteredFindings.map((f) => {
                          const isExpanded = expandedFindings[f.findingId] ?? true;
                          return (
                            <div
                              key={f.findingId}
                              className="p-4 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] space-y-2.5"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <SeverityText severity={f.severity} />
                                  <span className="text-[var(--cg-mu)]">·</span>
                                  <span className="text-[var(--cg-fg)]">{f.category}</span>
                                  <span className="text-[var(--cg-mu)]">·</span>
                                  <span className="font-mono text-[var(--cg-mu)]">
                                    {f.findingId} · {Math.round(f.confidence * 100)}%
                                  </span>
                                </div>
                                <div className="flex items-center gap-2">
                                  <VerificationText status={f.verificationStatus} />
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedFindings((prev) => ({
                                        ...prev,
                                        [f.findingId]: !isExpanded,
                                      }))
                                    }
                                    aria-label={isExpanded ? t('common.showLess') : t('common.showMore')}
                                    className="p-1 text-[var(--cg-mu)]"
                                  >
                                    {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                                  </button>
                                </div>
                              </div>

                              <h3 className="text-sm font-semibold text-[var(--cg-fg)]">
                                {f.title}
                              </h3>

                              {isExpanded && (
                                <>
                                  <p className="text-[var(--cg-mu)] leading-relaxed">
                                    {f.explanation}
                                  </p>
                                  <div className="p-3 rounded-lg bg-[var(--cg-doc)] border border-[var(--cg-bd)] space-y-1.5">
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="font-mono text-[11px] text-[var(--cg-mu)]">
                                        {f.clauseReference} ·{' '}
                                        {f.pageNumber ? t('workspace.pageLabel', { page: f.pageNumber }) : t('common.na')} ·{' '}
                                        {f.evidenceVerified ? t('workspace.quoteVerified') : t('workspace.quoteUnverified')}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => jumpToEvidence(f.sourceQuote, f.pageNumber)}
                                        className="text-[var(--cg-ac)] hover:underline font-semibold shrink-0"
                                      >
                                        {t('workspace.highlightInDocument')}
                                      </button>
                                    </div>
                                    <p className="italic text-[var(--cg-fg)]">
                                      &ldquo;{f.sourceQuote}&rdquo;
                                    </p>
                                  </div>
                                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                                    <span className="text-[var(--cg-fg)]">
                                      <strong>{t('workspace.actionLabel')}:</strong> {f.recommendation}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => navigate('/review')}
                                      className="text-[var(--cg-ac)] hover:underline font-semibold shrink-0"
                                    >
                                      {t('workspace.reviewQueueLabel')} ({translateStatus(f.reviewStatus, t)})
                                    </button>
                                  </div>
                                </>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}

                  {/* NLP Potential Risks + Legal & Drafting Defects */}
                  {(potentialContractRisksNlp.length > 0 || draftingDefectsNlp.length > 0) && (
                    <div className="space-y-3 pt-3 border-t border-[var(--cg-bd)]">
                      {potentialContractRisksNlp.length > 0 && (
                        <div className="space-y-2">
                          <div className="font-semibold text-[var(--cg-fg)]">
                            {t('workspace.nlpRiskSignals', { count: potentialContractRisksNlp.length })}
                          </div>
                          {potentialContractRisksNlp.map((nr) => (
                            <div
                              key={nr.id}
                              className="p-3 rounded-lg border border-[var(--cg-hi)]/35 bg-[var(--cg-hib)] space-y-1"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-[var(--cg-fg)]">
                                  {nr.title}
                                </span>
                                <span className="font-mono text-[11px] font-semibold text-[var(--cg-hi)]">
                                  {translateSeverity(nr.severity, t)} · {nr.clauseRef}
                                </span>
                              </div>
                              <p className="text-[var(--cg-mu)]">{nr.description}</p>
                            </div>
                          ))}
                        </div>
                      )}

                      {draftingDefectsNlp.length > 0 && (
                        <div className="space-y-2">
                          <div className="font-semibold text-[var(--cg-fg)]">
                            {t('workspace.draftingDefectsTitle')} ({draftingDefectsNlp.length})
                          </div>
                          {draftingDefectsNlp.map((nr) => (
                            <div
                              key={nr.id}
                              className="p-3 rounded-lg border border-[var(--cg-md)]/45 bg-[var(--cg-mdb)] space-y-1"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-[var(--cg-fg)]">
                                  {nr.title}
                                </span>
                                <span className="font-mono text-[11px] font-semibold text-[var(--cg-md)]">
                                  {translateSeverity(nr.severity, t)} · {nr.clauseRef}
                                </span>
                              </div>
                              <p className="text-[var(--cg-mu)]">{nr.description}</p>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Missing Protective Clauses */}
                  {(analysis?.missingClauses.length || nlp?.missingClauses.length) ? (
                    <div className="space-y-2 pt-3 border-t border-[var(--cg-bd)]">
                      <div className="font-semibold text-[var(--cg-fg)]">
                        {t('workspace.missingClausesTitle')}
                      </div>
                      {(analysis?.missingClauses || []).map((mc, idx) => (
                        <div
                          key={idx}
                          className="p-3 rounded-lg border border-[var(--cg-bd)] space-y-1"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-[var(--cg-fg)]">
                              {mc.clauseName}
                            </span>
                            <span className="font-mono text-[var(--cg-md)]">
                              {translateSeverity(mc.importance, t)}
                            </span>
                          </div>
                          <p className="text-[var(--cg-mu)]">{mc.rationale}</p>
                        </div>
                      ))}
                      {(!analysis || analysis.missingClauses.length === 0) &&
                        (nlp?.missingClauses || []).map((mc, idx) => (
                          <div
                            key={`nlp-mc-${idx}`}
                            className="p-3 rounded-lg border border-[var(--cg-bd)] space-y-1"
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-semibold text-[var(--cg-fg)]">
                                {mc.clauseName}
                              </span>
                              <span className="font-mono text-[var(--cg-md)]">
                                {translateSeverity(mc.importance, t)}
                              </span>
                            </div>
                            <p className="text-[var(--cg-mu)]">{mc.rationale}</p>
                          </div>
                        ))}
                    </div>
                  ) : null}

                  {/* Verification Summary Link */}
                  {analysis && (
                    <div className="p-3.5 rounded-[var(--cg-radius)] bg-[var(--cg-doc)] border border-[var(--cg-bd)] flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-[var(--cg-fg)]">
                          {verification?.independentVerificationAvailable
                            ? t('workspace.crossProviderAgreement', {
                                pct: verification.agreementPercentage ?? '—',
                              })
                            : t('nav.verification')}
                        </div>
                        <p className="text-[var(--cg-mu)] text-[11px]">
                          {analysis.verificationNotice}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => navigate(`/verification/${analysis.id}`)}
                        className="px-3.5 py-1.5 rounded-lg bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50 font-semibold"
                      >
                        {t('workspace.openVerificationCenter')}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* TAB: OBLIGATIONS */}
              {rightTab === 'obligations' && (
                <div className="space-y-3 text-xs">
                  {analysis && analysis.obligations.length > 0 ? (
                    analysis.obligations.map((ob) => (
                      <div
                        key={ob.obligationId}
                        className="p-3.5 rounded-lg border border-[var(--cg-bd)] space-y-1.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-[var(--cg-fg)]">
                            {ob.party} · {ob.clauseReference}
                          </span>
                          <div className="flex items-center gap-2 font-mono text-[11px]">
                            <span
                              className={
                                ob.priority === 'HIGH'
                                  ? 'text-[var(--cg-hi)] font-semibold'
                                  : ob.priority === 'MEDIUM'
                                    ? 'text-[var(--cg-md)] font-semibold'
                                    : 'text-[var(--cg-lo)]'
                              }
                            >
                              {translateSeverity(ob.priority, t)}
                            </span>
                            <button
                              type="button"
                              onClick={() => jumpToEvidence(ob.sourceQuote, ob.pageNumber ?? null)}
                              className="text-[var(--cg-ac)] hover:underline font-medium"
                            >
                              {t('common.locate')}
                            </button>
                          </div>
                        </div>
                        <p className="text-[var(--cg-fg)] leading-relaxed">{ob.description}</p>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[var(--cg-mu)]">
                          <span>
                            <strong>{t('workspace.obligationCadenceLabel')}:</strong> {ob.dueDateOrCadence}
                          </span>
                          {ob.conditions && (
                            <span>
                              <strong>{t('workspace.nlpConditionLabel')}:</strong> {ob.conditions}
                            </span>
                          )}
                          <span className="font-mono">
                            {ob.evidenceVerified ? t('workspace.quoteVerified') : t('workspace.quoteUnverified')}
                          </span>
                        </div>
                      </div>
                    ))
                  ) : nlp && nlp.semantic.obligationsExtracted.length > 0 ? (
                    nlp.semantic.obligationsExtracted.map((ob, idx) => (
                      <div
                        key={idx}
                        className="p-3.5 rounded-lg border border-[var(--cg-bd)] space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                          <span className="font-semibold text-[var(--cg-ac)]">
                            {ob.modality} · {ob.obligor} · {ob.clauseRef}
                          </span>
                          <button
                            type="button"
                            onClick={() => jumpToEvidence(ob.sourceQuote, null)}
                            className="text-[var(--cg-lo)] hover:underline"
                          >
                            {t('common.locate')}
                          </button>
                        </div>
                        <p className="text-[var(--cg-fg)]">{ob.action}</p>
                        {(ob.condition || ob.deadline) && (
                          <div className="flex flex-wrap gap-3 text-[11px] text-[var(--cg-mu)]">
                            {ob.condition && (
                              <span>
                                <strong>{t('workspace.nlpConditionLabel')}:</strong> {ob.condition}
                              </span>
                            )}
                            {ob.deadline && (
                              <span>
                                <strong>{t('workspace.nlpDeadlineLabel')}:</strong> {ob.deadline}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    ))
                  ) : (
                    <p className="text-[var(--cg-mu)]">{t('workspace.noObligations')}</p>
                  )}
                </div>
              )}

              {/* TAB: VERIFICATION SUMMARY */}
              {rightTab === 'verification' && (
                <div className="space-y-4 text-xs">
                  {verification ? (
                    <>
                      <div className="p-4 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-doc)] space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-sm text-[var(--cg-fg)]">
                            {verification.independentVerificationAvailable
                              ? t('workspace.crossProviderAgreement', {
                                  pct: verification.agreementPercentage ?? '—',
                                })
                              : t('verification.singleModelMode')}
                          </span>
                          {analysis && (
                            <button
                              type="button"
                              onClick={() => navigate(`/verification/${analysis.id}`)}
                              className="px-3 py-1.5 rounded-lg bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50 font-semibold whitespace-nowrap"
                            >
                              {t('workspace.openVerificationCenter')}
                            </button>
                          )}
                        </div>
                        <p className="text-[var(--cg-mu)]">{verification.notice}</p>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 font-mono tabular-nums">
                          <div className="p-2.5 rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg2)]">
                            <div className="text-[10px] text-[var(--cg-mu)]">
                              {t('verification.summaryVerified')}
                            </div>
                            <div className="text-base font-bold text-[var(--cg-lo)]">
                              {verification.counts.fullAgreement + verification.counts.partialAgreement}
                            </div>
                          </div>
                          <div className="p-2.5 rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg2)]">
                            <div className="text-[10px] text-[var(--cg-mu)]">
                              {t('verification.summaryDisputed')}
                            </div>
                            <div className="text-base font-bold text-[var(--cg-hi)]">
                              {verification.counts.disagreement + verification.counts.evidenceMismatch}
                            </div>
                          </div>
                          <div className="p-2.5 rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg2)]">
                            <div className="text-[10px] text-[var(--cg-mu)]">
                              {t('verification.summaryPrimaryOnly')}
                            </div>
                            <div className="text-base font-bold text-[var(--cg-ac)]">
                              {verification.counts.unverifiedUnique + verification.counts.unverifiable}
                            </div>
                          </div>
                          <div className="p-2.5 rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg2)]">
                            <div className="text-[10px] text-[var(--cg-mu)]">
                              {t('verification.verifierLabel', {
                                target: verification.verifierModel || t('verification.notAssigned'),
                              })}
                            </div>
                            <div className="text-xs font-semibold truncate text-[var(--cg-fg)]">
                              {verification.verifierProvider || '—'}
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="space-y-2">
                        <div className="font-semibold text-[var(--cg-fg)]">
                          {t('verification.trackedDisagreements')} ({verification.disputes.length})
                        </div>
                        {verification.disputes.length === 0 ? (
                          <p className="text-[var(--cg-mu)]">{t('workspace.noVerificationDisputes')}</p>
                        ) : (
                          verification.disputes.map((d) => (
                            <div
                              key={d.findingId}
                              className="p-3 rounded-lg border border-[var(--cg-bd)] space-y-1"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-semibold text-[var(--cg-fg)]">
                                  {d.findingId} · {d.title}
                                </span>
                                <span className="font-mono text-[11px] text-[var(--cg-md)]">
                                  {translateVerificationStatus(d.status, t)}
                                </span>
                              </div>
                              <div className="text-[11px] font-mono text-[var(--cg-mu)]">
                                {t('review.primaryVsVerifier', {
                                  primary: translateSeverity(d.primarySeverity, t),
                                  secondary: d.verifierSeverity ? translateSeverity(d.verifierSeverity, t) : t('common.na'),
                                })}
                              </div>
                              <p className="text-[var(--cg-mu)]">{d.reason}</p>
                              {d.adjudicatorResolution && (
                                <p className="text-[11px] text-[var(--cg-lo)]">
                                  {t('workspace.adjudicatorModel')}: {d.adjudicatorResolution}
                                </p>
                              )}
                            </div>
                          ))
                        )}
                      </div>
                    </>
                  ) : (
                    <div className="p-5 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-doc)] space-y-2">
                      <p className="text-[var(--cg-mu)]">{t('verification.emptyDesc')}</p>
                      {analysis && (
                        <button
                          type="button"
                          onClick={() => navigate(`/verification/${analysis.id}`)}
                          className="px-3 py-1.5 rounded-lg bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50 font-semibold"
                        >
                          {t('workspace.openVerificationCenter')}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* TAB: REVIEWS & APPROVALS */}
              {rightTab === 'reviews' && (
                <div className="space-y-4 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-sm text-[var(--cg-fg)]">
                      {t('review.historyCountTitle', { count: contractReviews.length })}
                    </span>
                    <button
                      type="button"
                      onClick={() => navigate('/review')}
                      className="px-3 py-1.5 rounded-lg bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50 font-semibold whitespace-nowrap"
                    >
                      {t('nav.review')}
                    </button>
                  </div>

                  {contractReviews.length === 0 ? (
                    <p className="text-[var(--cg-mu)]">{t('review.noDecisionsYet')}</p>
                  ) : (
                    <div className="space-y-2">
                      {contractReviews.map((rev) => (
                        <div
                          key={rev.id}
                          className="p-3 rounded-lg border border-[var(--cg-bd)] space-y-1"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-[var(--cg-fg)]">
                              {rev.findingId} · {translateVerificationStatus(rev.decision, t)}
                            </span>
                            <span className="font-mono text-[11px] text-[var(--cg-mu)] tabular-nums">
                              {formatDateTime(rev.createdAt, i18n.language)}
                            </span>
                          </div>
                          <div className="text-[11px] font-mono text-[var(--cg-mu)]">
                            {rev.reviewerName} · {translateSeverity(rev.previousSeverity, t)} →{' '}
                            {translateSeverity(rev.newSeverity, t)}
                          </div>
                          <p className="text-[var(--cg-fg)]">{rev.comment}</p>
                          <p className="text-[var(--cg-mu)] italic">{rev.justification}</p>
                        </div>
                      ))}
                    </div>
                  )}

                  {contractDisagreements.length > 0 && (
                    <div className="pt-3 border-t border-[var(--cg-bd)] space-y-2">
                      <div className="font-semibold text-[var(--cg-fg)]">
                        {t('verification.trackedDisagreements')} ({contractDisagreements.length})
                      </div>
                      {contractDisagreements.map((dis) => (
                        <div
                          key={dis.id}
                          className="p-3 rounded-lg border border-[var(--cg-bd)] space-y-1"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-[var(--cg-fg)]">
                              {dis.findingId} · {dis.title}
                            </span>
                            <span className="font-mono text-[11px] text-[var(--cg-ac)]">
                              {translateStatus(dis.resolutionStatus, t)}
                            </span>
                          </div>
                          <p className="text-[var(--cg-mu)]">
                            {dis.finalExplanation || dis.primaryOutput.explanation}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* TAB: CONTRACT USAGE & COSTS */}
              {rightTab === 'usage' && (
                <div className="space-y-4 text-xs">
                  {contractUsageLoading && !resolvedUsage ? (
                    <TableSkeleton rows={4} />
                  ) : resolvedUsage ? (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-sm text-[var(--cg-fg)]">
                          {t('usage.contractSpendTitle')}
                        </span>
                        <button
                          type="button"
                          onClick={() => navigate('/usage')}
                          className="text-xs font-semibold text-[var(--cg-ac)] hover:underline"
                        >
                          {t('usage.title')}
                        </button>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono tabular-nums">
                        <div className="p-3 rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-doc)]">
                          <div className="text-[10px] font-sans text-[var(--cg-mu)]">
                            {t('usage.reportedTotalTokens')}
                          </div>
                          <div className="text-base font-bold text-[var(--cg-fg)] mt-0.5">
                            {formatNumber(resolvedUsage.totals?.totalTokens ?? 0, i18n.language)}
                          </div>
                        </div>
                        <div className="p-3 rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-doc)]">
                          <div className="text-[10px] font-sans text-[var(--cg-mu)]">
                            {t('usage.colCostUsd')}
                          </div>
                          <div className="text-base font-bold text-[var(--cg-lo)] mt-0.5">
                            {formatCurrency(resolvedUsage.totals?.reportedCostUsd ?? 0, i18n.language, 'USD', 4)}
                          </div>
                        </div>
                        <div className="p-3 rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-doc)]">
                          <div className="text-[10px] font-sans text-[var(--cg-mu)]">
                            {t('usage.colCostInr')}
                          </div>
                          <div className="text-base font-bold text-[var(--cg-ac)] mt-0.5">
                            {formatCurrency(resolvedUsage.totals?.totalCostInr ?? 0, i18n.language, 'INR', 2)}
                          </div>
                        </div>
                        <div className="p-3 rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-doc)]">
                          <div className="text-[10px] font-sans text-[var(--cg-mu)]">
                            {t('usage.logicalRequestsLabel')}
                          </div>
                          <div className="text-base font-bold text-[var(--cg-fg)] mt-0.5">
                            {formatNumber(resolvedUsage.totals?.totalRequests ?? 0, i18n.language)}
                          </div>
                        </div>
                      </div>

                      {Array.isArray(resolvedUsage.byModel) && resolvedUsage.byModel.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="font-semibold text-[var(--cg-fg)]">
                            {t('usage.byModel')}
                          </div>
                          <div className="divide-y divide-[var(--cg-bd)] rounded-lg border border-[var(--cg-bd)]">
                            {resolvedUsage.byModel.map((m: any) => (
                              <div
                                key={`${m.provider}:${m.model}`}
                                className="px-3 py-2 flex items-center justify-between gap-2 font-mono text-[11px] tabular-nums"
                              >
                                <span className="truncate text-[var(--cg-fg)]">
                                  {m.provider}:{m.model}
                                </span>
                                <span className="text-[var(--cg-mu)] shrink-0">
                                  {formatNumber(m.totalTokens, i18n.language)} tok ·{' '}
                                  {formatCurrency(m.costUsd, i18n.language, 'USD', 4)} (
                                  {formatCurrency(m.costInr, i18n.language, 'INR', 2)})
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {Array.isArray(resolvedUsage.records) && resolvedUsage.records.length > 0 && (
                        <div className="overflow-x-auto rounded-lg border border-[var(--cg-bd)]">
                          <table className="w-full text-[11px] text-start">
                            <thead className="bg-[var(--cg-doc)] text-[var(--cg-mu)] border-b border-[var(--cg-bd)]">
                              <tr>
                                <th className="py-2 px-3 text-start">{t('usage.colTimestamp')}</th>
                                <th className="py-2 px-3 text-start">{t('usage.requestedModelLabel')}</th>
                                <th className="py-2 px-3 text-start">{t('usage.actualModelLabel')}</th>
                                <th className="py-2 px-3 text-start">{t('usage.colOperation')}</th>
                                <th className="py-2 px-3 text-end">{t('usage.colCostUsdInr')}</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[var(--cg-bd)] font-mono tabular-nums">
                              {resolvedUsage.records.map((r: any) => (
                                <tr key={r.id}>
                                  <td className="py-2 px-3 text-[var(--cg-mu)]">
                                    {formatDateTime(r.createdAt, i18n.language)}
                                  </td>
                                  <td className="py-2 px-3">
                                    {r.requestedProvider || r.provider}:{r.requestedModel || r.model}
                                  </td>
                                  <td className="py-2 px-3">
                                    {r.actualProvider || r.provider}:{r.actualModel || r.model}
                                  </td>
                                  <td className="py-2 px-3 font-sans">{r.usageCategory}</td>
                                  <td className="py-2 px-3 text-end">
                                    {formatCurrency(r.effectiveCostUsd ?? 0, i18n.language, 'USD', 4)} /{' '}
                                    {formatCurrency(r.effectiveCostInr ?? 0, i18n.language, 'INR', 2)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </>
                  ) : (
                    <p className="text-[var(--cg-mu)]">{t('usage.noExecutionsYet')}</p>
                  )}
                </div>
              )}

              {/* TAB 7: AI ASSISTANT */}
              {rightTab === 'assistant' && (
                <ContractAssistantPanel
                  mode="embedded"
                  fixedContractId={doc.id}
                  initialPrompt={askClausePrompt}
                  onJumpToCitation={(cit) => jumpToEvidence(cit.quote, cit.pageNumber)}
                />
              )}

              {/* TAB 8: ANALYSIS HISTORY & AUDIT TIMELINE */}
              {rightTab === 'history' && (
                <div className="space-y-4">
                  <AnalysisHistoryTab
                    versions={versions}
                    analyses={docAnalyses}
                    onSelectAnalysis={(aid) => {
                      setSelectedId(aid);
                      setRightTab('overview');
                      navigate(`/analysis/${aid}`);
                    }}
                  />

                  <div className="p-4 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] space-y-2.5 text-xs">
                    <div className="font-semibold text-[var(--cg-fg)]">
                      {t('workspace.activityTimelineTitle')} ({contractAuditLogs.length})
                    </div>
                    {contractAuditLogs.length === 0 ? (
                      <p className="text-[var(--cg-mu)]">{t('dashboard.noActivityYet')}</p>
                    ) : (
                      <div className="divide-y divide-[var(--cg-bd)] max-h-64 overflow-y-auto">
                        {contractAuditLogs.map((log) => (
                          <div key={log.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-mono text-[11px] font-semibold text-[var(--cg-fg)]">
                                {log.action} · {translateStatus(log.status, t)}
                              </div>
                              <div className="text-[11px] text-[var(--cg-mu)] truncate">
                                {log.details}
                              </div>
                            </div>
                            <span className="font-mono text-[10px] text-[var(--cg-mu)] tabular-nums shrink-0">
                              {formatDateTime(log.createdAt, i18n.language)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
