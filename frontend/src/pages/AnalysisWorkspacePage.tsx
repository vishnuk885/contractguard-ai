import React, { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import {
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Download,
  FileText,
  GitBranch,
  Search,
  ShieldCheck,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  AIWorkflowRecord,
  ContractAnalysisRecord,
  DocumentRecord,
  RiskSeverity,
  VerificationResultRecord,
} from '../../../shared/types.ts';
import {
  EmptyState,
  SeverityText,
  TableSkeleton,
  VerificationText,
  useToast,
} from '../components/UIPrimitives.tsx';
import { apiRequest, downloadAuthenticatedFile } from '../services/api.ts';

function HighlightedText({
  text,
  needle,
  fontSizePx,
}: {
  text: string;
  needle: string;
  fontSizePx: number;
}) {
  const style = { fontSize: `${fontSizePx}px`, lineHeight: 1.65 };
  if (!needle || needle.trim().length < 3) {
    return (
      <span className="whitespace-pre-wrap" style={style}>
        {text}
      </span>
    );
  }
  const cleanNeedle = needle.trim();
  const idx = text.toLowerCase().indexOf(cleanNeedle.toLowerCase());
  if (idx === -1) {
    return (
      <span className="whitespace-pre-wrap" style={style}>
        {text}
      </span>
    );
  }
  const before = text.slice(0, idx);
  const match = text.slice(idx, idx + cleanNeedle.length);
  const after = text.slice(idx + cleanNeedle.length);
  return (
    <span className="whitespace-pre-wrap" style={style}>
      {before}
      <mark className="bg-[#F5B942]/45 dark:bg-[#246BFD]/35 text-[#0B1230] dark:text-white px-0.5 rounded">
        {match}
      </mark>
      {after}
    </span>
  );
}

type WorkspaceTab =
  | 'summary'
  | 'findings'
  | 'clauses'
  | 'obligations'
  | 'missing'
  | 'recommendations'
  | 'verification';

export function AnalysisWorkspacePage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const [selectedId, setSelectedId] = useState<string>(id || '');
  const [activePage, setActivePage] = useState(1);
  const [zoomPct, setZoomPct] = useState(100);
  const [searchTerm, setSearchTerm] = useState('');
  const [activeQuote, setActiveQuote] = useState('');
  const [rightTab, setRightTab] = useState<WorkspaceTab>('summary');
  const [severityFilter, setSeverityFilter] = useState<'ALL' | RiskSeverity>('ALL');
  const [findingQuery, setFindingQuery] = useState('');
  const [expandedFindings, setExpandedFindings] = useState<Record<string, boolean>>({});
  const [resumingDraft, setResumingDraft] = useState(false);
  const [retryingAnalysis, setRetryingAnalysis] = useState(false);

  const { data: listData, isLoading: listLoading } = useQuery({
    queryKey: ['analyses-list'],
    queryFn: () =>
      apiRequest<{ analyses: Array<ContractAnalysisRecord & { documentName: string }> }>('/analysis'),
  });

  useEffect(() => {
    if (id) setSelectedId(id);
    else if (!selectedId && listData?.analyses.length) setSelectedId(listData.analyses[0].id);
  }, [id, listData, selectedId]);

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

  const analysis = detail?.analysis;
  const doc = detail?.document;
  const workflow = detail?.workflow;
  const verification = detail?.verification;
  const pages = doc?.pages || [];
  const currentPageObj = pages.find((p) => p.pageNumber === activePage) || pages[0];
  const highlightTarget = activeQuote || searchTerm;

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

  if (listLoading) return <TableSkeleton rows={6} />;

  if (!listData?.analyses.length) {
    return (
      <EmptyState
        icon={FileText}
        title="No contract analyses available"
        description="Upload and analyze a contract document to inspect extracted clauses, risks, and source evidence side-by-side."
        actionLabel="Upload Contract"
        onAction={() => navigate('/upload')}
      />
    );
  }

  const jumpToEvidence = (quote: string, pageNumber: number | null) => {
    setActiveQuote(quote);
    if (pageNumber && pageNumber >= 1 && pageNumber <= pages.length) {
      setActivePage(pageNumber);
    } else if (pages.length > 0) {
      const needle = quote.slice(0, 32).toLowerCase();
      const found = pages.find((p) => p.text.toLowerCase().includes(needle));
      if (found) setActivePage(found.pageNumber);
    }
  };

  const exportFindingsCsv = () => {
    if (!analysis) return;
    const header = ['Finding ID', 'Severity', 'Category', 'Title', 'Confidence', 'Clause Ref', 'Verification', 'Recommendation'];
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
    pushToast('success', 'Exported findings CSV');
  };

  const pipelineMilestones = [
    { label: 'Classification', stage: 'PREPROCESSING' },
    { label: 'Model Selection', stage: 'MODEL_SELECTION' },
    { label: 'LLM Extraction', stage: 'LLM_PROCESSING' },
    { label: 'Schema Validation', stage: 'SCHEMA_VALIDATION' },
    { label: 'Verification', stage: 'MULTI_MODEL_VERIFICATION' },
    { label: 'Business Rules', stage: 'BUSINESS_RULES' },
    { label: 'Audit & Save', stage: 'AUDIT_LOG' },
  ];

  const docFontSizePx = Math.round((14 * zoomPct) / 100);

  const formatScoreLabel = (a: ContractAnalysisRecord) =>
    a.riskScoring.verifiedRiskScore !== null && a.riskScoring.verifiedRiskScore !== undefined
      ? `${a.riskScoring.verifiedRiskScore}/100`
      : 'UNAVAILABLE';

  const avgConfidencePct =
    analysis && analysis.findings.length > 0
      ? Math.round(
          (analysis.findings.reduce((sum, f) => sum + f.confidence, 0) / analysis.findings.length) * 100
        )
      : null;

  return (
    <div className="space-y-4">
      {/* Selector & Metadata Bar */}
      <div className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-xs">
        <div className="flex items-center gap-3">
          <span className="text-xs font-medium text-[#5A6786] dark:text-[#96A7CC]">Analysis</span>
          <select
            value={selectedId}
            onChange={(e) => {
              setSelectedId(e.target.value);
              setActivePage(1);
              setActiveQuote('');
              navigate(`/analysis/${e.target.value}`);
            }}
            className="px-3 py-1.5 text-sm rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD]"
          >
            {listData.analyses.map((a) => (
              <option key={a.id} value={a.id}>
                {a.documentName} · {a.status} · Score {formatScoreLabel(a)}
              </option>
            ))}
          </select>
        </div>

        {analysis && (
          <div className="flex flex-wrap items-center gap-3 text-xs text-[#5A6786] dark:text-[#96A7CC] tabular-nums">
            <span>
              Mode:{' '}
              <strong className="font-mono text-[#246BFD] dark:text-[#19D5E8]">
                {analysis.routingMode || (analysis.selectionMode === 'manual' ? 'MANUAL' : 'AUTO')}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Primary:{' '}
              <strong className="font-mono text-[#0B1230] dark:text-[#F1F5FD]">
                {analysis.actualAnalysisProvider || analysis.primaryProvider || 'unassigned'}:
                {analysis.actualAnalysisModel || analysis.primaryModel || '—'}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Verified Score:{' '}
              <strong className="font-mono text-[#246BFD] dark:text-[#19D5E8]">
                {formatScoreLabel(analysis)} ({analysis.riskScoring.riskBand.replace(/_/g, ' ')})
              </strong>
            </span>
            <button
              type="button"
              onClick={() => navigate(`/verification/${analysis.id}`)}
              className="inline-flex items-center gap-1 text-[#13A878] dark:text-[#2DD4BF] hover:underline font-semibold"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Verification Center</span>
            </button>
            <button
              type="button"
              onClick={() => navigate(`/workflow/${analysis.id}`)}
              className="inline-flex items-center gap-1 text-[#246BFD] dark:text-[#19D5E8] hover:underline font-semibold"
            >
              <GitBranch className="w-3.5 h-3.5" />
              <span>Workflow Trace</span>
            </button>
          </div>
        )}
      </div>

      {analysis && doc && (
        <div className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] px-4 py-3 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs shadow-xs tabular-nums">
          <div>
            <div className="text-[11px] text-[#5A6786] dark:text-[#96A7CC]">Input &amp; Routing Mode</div>
            <div className="font-mono font-semibold text-[#0B1230] dark:text-[#F1F5FD] mt-0.5">
              {doc.inputType === 'text' ? 'Paste' : 'File'} ({doc.extension.toUpperCase()}) ·{' '}
              <span className="text-[#246BFD] dark:text-[#19D5E8]">
                {analysis.routingMode || (analysis.selectionMode === 'manual' ? 'MANUAL' : 'AUTO')}
              </span>
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[#5A6786] dark:text-[#96A7CC]">Estimated Tokens</div>
            <div className="font-mono font-semibold text-[#0B1230] dark:text-[#F1F5FD] mt-0.5">
              {analysis.preRoutingSummary?.tokens.estimatedInputTokens?.toLocaleString() ?? '—'}
              {analysis.preRoutingSummary?.tokens.totalRequiredTokens ? (
                <span className="text-[10px] font-normal text-[#5A6786] dark:text-[#96A7CC] ml-1">
                  (Budget: {analysis.preRoutingSummary.tokens.totalRequiredTokens.toLocaleString()})
                </span>
              ) : null}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[#5A6786] dark:text-[#96A7CC]">Clauses Count</div>
            <div className="font-mono font-semibold text-[#0B1230] dark:text-[#F1F5FD] mt-0.5">
              {analysis.clauses.length > 0
                ? analysis.clauses.length
                : (analysis.preRoutingSummary?.clauseCount ?? 0)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[#5A6786] dark:text-[#96A7CC]">Complexity &amp; Level</div>
            <div className="font-mono font-semibold text-[#246BFD] dark:text-[#19D5E8] mt-0.5">
              {analysis.complexityScore ?? analysis.preRoutingSummary?.complexityBreakdown.complexityScore ?? '—'}/100 ·{' '}
              {analysis.complexityLevel || analysis.routingLevel || analysis.preRoutingSummary?.routingLevel || '—'}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[#5A6786] dark:text-[#96A7CC]">Actual / Primary Model</div>
            <div className="font-mono font-semibold text-[#0B1230] dark:text-[#F1F5FD] mt-0.5 truncate">
              {(analysis.actualAnalysisProvider || analysis.primaryProvider)
                ? `${analysis.actualAnalysisProvider || analysis.primaryProvider}:${analysis.actualAnalysisModel || analysis.primaryModel}`
                : 'UNASSIGNED'}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[#5A6786] dark:text-[#96A7CC]">Analysis Status</div>
            <div
              className={`font-mono font-semibold mt-0.5 ${
                analysis.status === 'COMPLETED'
                  ? 'text-[#13A878] dark:text-[#34D399]'
                  : analysis.status === 'FAILED'
                    ? 'text-[#E5484D] dark:text-[#F87171]'
                    : 'text-[#C4820A] dark:text-[#FBBF24]'
              }`}
            >
              {analysis.status}
            </div>
          </div>
        </div>
      )}

      {analysis?.manualOverrideWarning && (
        <div className="rounded-xl border border-[#246BFD]/40 bg-[#246BFD]/8 dark:bg-[#19D5E8]/10 px-4 py-3 text-xs text-[#0B1230] dark:text-[#F1F5FD] flex flex-wrap items-center justify-between gap-2">
          <span>
            <strong className="text-[#246BFD] dark:text-[#19D5E8]">Manual Override Active:</strong>{' '}
            {analysis.manualOverrideWarning}
          </span>
          {analysis.recommendedProvider && (
            <span className="font-mono text-[11px] text-[#5A6786] dark:text-[#96A7CC]">
              Recommended: {analysis.recommendedProvider}:{analysis.recommendedModel}
            </span>
          )}
        </div>
      )}

      {(analysis?.fallbackUsed || analysis?.fallbackAttempted) && (
        <div className="rounded-xl border border-[#F5B942]/50 bg-[#F5B942]/12 dark:bg-[#F5B942]/15 px-4 py-3 text-xs text-[#C4820A] dark:text-[#FBBF24] flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold">
            Mutual Failover Activated ({analysis.fallbackExecutionStatus || 'SUCCESS'}):{' '}
            {analysis.fallbackDetails?.fallbackFromProvider
              ? `${analysis.fallbackDetails.fallbackFromProvider}:${analysis.fallbackDetails.fallbackFromModel} -> ${analysis.fallbackDetails.fallbackToProvider}:${analysis.fallbackDetails.fallbackToModel}`
              : analysis.selectedPrimaryProvider && analysis.actualAnalysisProvider
                ? `${analysis.selectedPrimaryProvider}:${analysis.selectedPrimaryModel} -> ${analysis.actualAnalysisProvider}:${analysis.actualAnalysisModel}`
                : 'Secondary provider served execution.'}
          </span>
          {(analysis.fallbackDetails?.fallbackReason || analysis.primaryFailureReason) && (
            <span className="font-mono text-[11px]">
              {analysis.fallbackDetails?.fallbackReason || analysis.primaryFailureReason}
            </span>
          )}
        </div>
      )}

      {analysis?.status === 'AWAITING_CLARIFICATION' && (
        <div className="rounded-xl border border-[#F5B942]/50 bg-[#F5B942]/12 dark:bg-[#F5B942]/15 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="min-w-0 flex-1">
            <span className="font-semibold text-[#C4820A] dark:text-[#FBBF24]">
              Clarification Required
            </span>
            <p className="text-[#5A6786] dark:text-[#96A7CC] mt-0.5">
              {analysis.clarificationRequest?.reason ||
                'Incomplete or ambiguous contract terms detected.'}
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
                  pushToast('success', 'Draft analysis completed.');
                } catch (err) {
                  pushToast('error', err instanceof Error ? err.message : 'Failed to resume analysis');
                } finally {
                  setResumingDraft(false);
                }
              }}
              className="px-3.5 py-2 rounded-lg bg-gradient-to-r from-[#246BFD] to-[#19D5E8] text-white font-semibold whitespace-nowrap disabled:opacity-50"
            >
              {resumingDraft ? 'Analyzing...' : 'Analyze Anyway'}
            </button>
            <button
              type="button"
              onClick={() => navigate(`/workflow/${analysis.id}`)}
              className="px-3.5 py-2 rounded-lg bg-[#C4820A] hover:bg-[#A66C07] text-white font-semibold whitespace-nowrap"
            >
              Clarify &amp; Resume
            </button>
          </div>
        </div>
      )}

      {/* Real-time 7-Milestone Pipeline Bar */}
      {workflow && (
        <div className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] px-4 py-3 shadow-xs">
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 text-xs">
            {pipelineMilestones.map((m) => {
              const st = workflow.stages.find((s) => s.stage === m.stage);
              const status = st?.status || 'PENDING';
              const tone =
                status === 'COMPLETED'
                  ? 'border-[#13C7A5]/35 bg-[#13C7A5]/10 text-[#13A878] dark:text-[#2DD4BF]'
                  : status === 'FAILED'
                    ? 'border-[#E5484D]/40 bg-[#E5484D]/10 text-[#E5484D] dark:text-[#F87171]'
                    : 'border-[#E2E8F4] dark:border-[#1E2A4A] text-[#5A6786] dark:text-[#96A7CC]';
              return (
                <div key={m.stage} className={`px-2.5 py-2 rounded-lg border flex items-center gap-2 ${tone}`}>
                  {status === 'COMPLETED' ? (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <Clock className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="font-medium truncate">{m.label}</div>
                    <div className="font-mono text-[10px] opacity-80">{status}</div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {detailLoading || !analysis || !doc ? (
        <TableSkeleton rows={6} />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left Panel: Document Viewer */}
          <div className="lg:col-span-6 rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] flex flex-col h-[720px] shadow-xs">
            <div className="px-4 py-3 border-b border-[#E2E8F4] dark:border-[#1E2A4A] flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-semibold text-[#0B1230] dark:text-[#F1F5FD] truncate max-w-[180px]">
                {doc.originalName}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#5A6786] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchTerm}
                    onChange={(e) => {
                      setSearchTerm(e.target.value);
                      setActiveQuote('');
                    }}
                    placeholder="Find in page..."
                    className="pl-8 pr-2 py-1 text-xs rounded-md border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] w-32"
                  />
                </div>

                {/* Zoom controls */}
                <div className="flex items-center gap-0.5 text-xs font-mono border border-[#E2E8F4] dark:border-[#1E2A4A] rounded-md px-1 py-0.5">
                  <button
                    type="button"
                    onClick={() => setZoomPct((z) => Math.max(75, z - 10))}
                    aria-label="Zoom out"
                    className="p-1 hover:bg-[#F5F7FC] dark:hover:bg-[#15204B] rounded"
                  >
                    <ZoomOut className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoomPct(100)}
                    className="px-1 text-[11px] tabular-nums"
                    title="Reset zoom"
                  >
                    {zoomPct}%
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoomPct((z) => Math.min(150, z + 10))}
                    aria-label="Zoom in"
                    className="p-1 hover:bg-[#F5F7FC] dark:hover:bg-[#15204B] rounded"
                  >
                    <ZoomIn className="w-3 h-3" />
                  </button>
                </div>

                {/* Page Navigation */}
                <div className="flex items-center gap-1 text-xs font-mono tabular-nums">
                  <button
                    type="button"
                    onClick={() => setActivePage((p) => Math.max(1, p - 1))}
                    disabled={activePage <= 1}
                    className="p-1 rounded border border-[#E2E8F4] dark:border-[#1E2A4A] disabled:opacity-40"
                    aria-label="Previous page"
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
                    className="p-1 rounded border border-[#E2E8F4] dark:border-[#1E2A4A] disabled:opacity-40"
                    aria-label="Next page"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    downloadAuthenticatedFile(`/documents/${doc.id}/download`, doc.originalName).catch((err) =>
                      pushToast('error', err instanceof Error ? err.message : 'Download failed')
                    )
                  }
                  aria-label="Download source contract"
                  className="p-1.5 rounded border border-[#E2E8F4] dark:border-[#1E2A4A] hover:bg-[#F5F7FC] dark:hover:bg-[#15204B]"
                >
                  <Download className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {activeQuote && (
              <div className="px-4 py-2 bg-[#246BFD]/10 border-b border-[#246BFD]/25 flex items-center justify-between gap-2 text-xs">
                <span className="truncate text-[#246BFD] dark:text-[#19D5E8] font-medium">
                  Highlighting cited evidence on Page {activePage}
                </span>
                <button
                  type="button"
                  onClick={() => setActiveQuote('')}
                  className="text-[#246BFD] dark:text-[#19D5E8] underline shrink-0"
                >
                  Clear
                </button>
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-5 text-[#0B1230] dark:text-[#F1F5FD]/90">
              {currentPageObj ? (
                <HighlightedText
                  text={currentPageObj.text}
                  needle={highlightTarget}
                  fontSizePx={docFontSizePx}
                />
              ) : (
                <p className="text-[#5A6786]">No text extracted for this page.</p>
              )}
            </div>
          </div>

          {/* Right Panel: 7 Analysis Tabs */}
          <div className="lg:col-span-6 rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] flex flex-col h-[720px] shadow-xs">
            <div className="px-3 py-2.5 border-b border-[#E2E8F4] dark:border-[#1E2A4A] flex items-center gap-1 overflow-x-auto shrink-0">
              {(
                [
                  { id: 'summary', label: 'Summary' },
                  { id: 'findings', label: `Findings (${analysis.findings.length})` },
                  { id: 'clauses', label: `Clauses (${analysis.clauses.length})` },
                  { id: 'obligations', label: `Obligations (${analysis.obligations.length})` },
                  { id: 'missing', label: `Missing (${analysis.missingClauses.length})` },
                  { id: 'recommendations', label: 'Recommendations' },
                  { id: 'verification', label: 'Verification' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setRightTab(tab.id)}
                  className={`px-2.5 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap transition-all ${
                    rightTab === tab.id
                      ? 'bg-gradient-to-r from-[#246BFD] to-[#19D5E8] text-white shadow-xs'
                      : 'text-[#5A6786] dark:text-[#96A7CC] hover:bg-[#F5F7FC] dark:hover:bg-[#15204B]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {analysis.status === 'FAILED' && (
                <div className="p-4 rounded-lg border border-[#E5484D]/40 bg-[#E5484D]/10 text-xs text-[#E5484D] dark:text-[#F87171] space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold">
                      {analysis.errorCode === 'AI_ANALYSIS_UNAVAILABLE'
                        ? 'AI Analysis Temporarily Unavailable (Document Preserved)'
                        : 'Analysis Failed Before Completion'}
                    </span>
                    {analysis.errorCode && (
                      <span className="font-mono text-[11px]">{analysis.errorCode}</span>
                    )}
                  </div>
                  <p className="text-[#0B1230] dark:text-[#F1F5FD]">
                    {analysis.errorMessage || 'Analysis failed before completion.'}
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
                          pushToast('success', 'Analysis re-run completed with mutual failover enabled.');
                          setSelectedId(res.analysis.id);
                          navigate(`/analysis/${res.analysis.id}`);
                        } catch (err: any) {
                          if (err?.data?.analysis?.id) {
                            setSelectedId(err.data.analysis.id);
                            navigate(`/analysis/${err.data.analysis.id}`);
                          }
                          pushToast('error', err instanceof Error ? err.message : 'Retry failed');
                        } finally {
                          setRetryingAnalysis(false);
                        }
                      }}
                      className="px-3 py-1.5 rounded-md bg-gradient-to-r from-[#246BFD] to-[#19D5E8] text-white font-semibold whitespace-nowrap disabled:opacity-50"
                    >
                      {retryingAnalysis ? 'Retrying...' : 'Re-run with Mutual Failover'}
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
                          pushToast('success', 'Analysis re-run triggered.');
                          setSelectedId(res.analysis.id);
                          navigate(`/analysis/${res.analysis.id}`);
                        } catch (err: any) {
                          if (err?.data?.analysis?.id) {
                            setSelectedId(err.data.analysis.id);
                            navigate(`/analysis/${err.data.analysis.id}`);
                          }
                          pushToast('error', err instanceof Error ? err.message : 'Retry failed');
                        } finally {
                          setRetryingAnalysis(false);
                        }
                      }}
                      className="px-3 py-1.5 rounded-md bg-[#E5484D] text-white font-semibold whitespace-nowrap disabled:opacity-50"
                    >
                      {retryingAnalysis ? 'Retrying...' : 'Retry Analysis'}
                    </button>
                  </div>
                </div>
              )}

              {rightTab === 'summary' && (
                <div className="space-y-4">
                  {/* 4 Distinct Evaluation Metrics */}
                  <div className="grid grid-cols-2 gap-3">
                    <div className="p-3.5 rounded-xl bg-[#F5F7FC] dark:bg-[#070B1E] border border-[#E2E8F4] dark:border-[#1E2A4A]">
                      <div className="text-[11px] text-[#5A6786] dark:text-[#96A7CC]">
                        Verified Risk Score
                      </div>
                      <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-[#0B1230] dark:text-[#F1F5FD]">
                        {formatScoreLabel(analysis)}
                      </div>
                      <div className="mt-0.5 text-[11px] font-mono text-[#5A6786] dark:text-[#96A7CC] tabular-nums">
                        {analysis.riskScoring.riskBand.replace(/_/g, ' ')} · Raw:{' '}
                        {analysis.riskScoring.unverifiedRiskScore !== null
                          ? `${analysis.riskScoring.unverifiedRiskScore}/100`
                          : 'UNAVAILABLE'}
                      </div>
                    </div>

                    <div className="p-3.5 rounded-xl bg-[#F5F7FC] dark:bg-[#070B1E] border border-[#E2E8F4] dark:border-[#1E2A4A]">
                      <div className="text-[11px] text-[#5A6786] dark:text-[#96A7CC]">
                        Contract Complexity
                      </div>
                      <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-[#246BFD] dark:text-[#19D5E8]">
                        {analysis.complexityScore ?? analysis.preRoutingSummary?.complexityBreakdown.complexityScore ?? '—'}
                        <span className="text-xs font-normal text-[#5A6786] dark:text-[#96A7CC]"> / 100</span>
                      </div>
                      <div className="mt-0.5 text-[11px] font-mono text-[#5A6786] dark:text-[#96A7CC]">
                        Tier: {analysis.routingLevel || analysis.preRoutingSummary?.routingLevel || '—'}
                      </div>
                    </div>

                    <div className="p-3.5 rounded-xl bg-[#F5F7FC] dark:bg-[#070B1E] border border-[#E2E8F4] dark:border-[#1E2A4A]">
                      <div className="text-[11px] text-[#5A6786] dark:text-[#96A7CC]">
                        Verification Status
                      </div>
                      <div className="mt-1 text-base font-bold font-mono tabular-nums text-[#0B1230] dark:text-[#F1F5FD]">
                        {analysis.status === 'FAILED'
                          ? 'NOT STARTED'
                          : verification?.agreementPercentage !== null &&
                              verification?.agreementPercentage !== undefined
                            ? `${verification.agreementPercentage}% Agreement`
                            : 'SINGLE-MODEL'}
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#5A6786] dark:text-[#96A7CC] truncate">
                        {analysis.verificationNotice}
                      </div>
                    </div>

                    <div className="p-3.5 rounded-xl bg-[#F5F7FC] dark:bg-[#070B1E] border border-[#E2E8F4] dark:border-[#1E2A4A]">
                      <div className="text-[11px] text-[#5A6786] dark:text-[#96A7CC]">
                        Mean Finding Confidence
                      </div>
                      <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-[#0B1230] dark:text-[#F1F5FD]">
                        {avgConfidencePct !== null ? `${avgConfidencePct}%` : 'N/A'}
                      </div>
                      <div className="mt-0.5 text-[11px] font-mono text-[#5A6786] dark:text-[#96A7CC] tabular-nums">
                        Excluded unverified: {analysis.riskScoring.excludedFindingCount}
                      </div>
                    </div>
                  </div>

                  {/* Why This Model Was Selected */}
                  {analysis.preRoutingSummary && (
                    <div className="p-4 rounded-xl border border-[#246BFD]/30 dark:border-[#246BFD]/40 bg-[#F5F7FC] dark:bg-[#070B1E] space-y-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-[#0B1230] dark:text-[#F1F5FD]">
                          Routing &amp; Model Audit ({analysis.routingMode || (analysis.selectionMode === 'manual' ? 'MANUAL' : 'AUTO')})
                        </span>
                        <span className="font-mono text-[11px] text-[#246BFD] dark:text-[#19D5E8]">
                          {analysis.actualAnalysisProvider || analysis.primaryProvider || analysis.preRoutingSummary.selectedProvider}:
                          {analysis.actualAnalysisModel || analysis.primaryModel || analysis.preRoutingSummary.selectedModel}
                        </span>
                      </div>
                      <p className="text-[#5A6786] dark:text-[#96A7CC] leading-relaxed">
                        {analysis.routingReason || analysis.preRoutingSummary.selectionExplanation}
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 font-mono text-[11px] text-[#5A6786] dark:text-[#96A7CC]">
                        <div className="p-2 rounded border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738]">
                          <div>Recommended</div>
                          <div className="font-semibold text-[#0B1230] dark:text-[#F1F5FD] truncate">
                            {analysis.recommendedProvider || analysis.preRoutingSummary.selectedProvider}:
                            {analysis.recommendedModel || analysis.preRoutingSummary.selectedModel}
                          </div>
                        </div>
                        <div className="p-2 rounded border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738]">
                          <div>Selected Primary</div>
                          <div className="font-semibold text-[#0B1230] dark:text-[#F1F5FD] truncate">
                            {(analysis.selectedPrimaryProvider || analysis.primaryProvider || '—')}:
                            {(analysis.selectedPrimaryModel || analysis.primaryModel || '—')}
                          </div>
                        </div>
                        <div className="p-2 rounded border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738]">
                          <div>Failover Target</div>
                          <div className="font-semibold text-[#0B1230] dark:text-[#F1F5FD] truncate">
                            {analysis.fallbackProvider
                              ? `${analysis.fallbackProvider}:${analysis.fallbackModel}`
                              : 'Mutual Failover Off'}
                          </div>
                        </div>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 font-mono text-[11px] tabular-nums">
                        <div className="p-2 rounded border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738]">
                          <div className="text-[#5A6786] dark:text-[#96A7CC]">Tokens (20%)</div>
                          <div className="font-semibold text-[#0B1230] dark:text-[#F1F5FD]">
                            {analysis.preRoutingSummary.complexityBreakdown.tokenScore}/100
                          </div>
                        </div>
                        <div className="p-2 rounded border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738]">
                          <div className="text-[#5A6786] dark:text-[#96A7CC]">Clauses (25%)</div>
                          <div className="font-semibold text-[#0B1230] dark:text-[#F1F5FD]">
                            {analysis.preRoutingSummary.complexityBreakdown.clauseScore}/100
                          </div>
                        </div>
                        <div className="p-2 rounded border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738]">
                          <div className="text-[#5A6786] dark:text-[#96A7CC]">Risk Signals (35%)</div>
                          <div className="font-semibold text-[#0B1230] dark:text-[#F1F5FD]">
                            {analysis.preRoutingSummary.complexityBreakdown.riskScore}/100
                          </div>
                        </div>
                        <div className="p-2 rounded border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738]">
                          <div className="text-[#5A6786] dark:text-[#96A7CC]">Dependencies (20%)</div>
                          <div className="font-semibold text-[#0B1230] dark:text-[#F1F5FD]">
                            {analysis.preRoutingSummary.complexityBreakdown.dependencyScore}/100
                          </div>
                        </div>
                      </div>
                      {(analysis.preRoutingSummary.complexityBreakdown.escalationTriggered ||
                        analysis.preRoutingSummary.complexityBreakdown.repetitiveDampeningApplied) && (
                        <div className="text-[11px] text-[#C4820A] dark:text-[#FBBF24] space-y-0.5">
                          {analysis.preRoutingSummary.complexityBreakdown.escalationTriggered && (
                            <div>
                              Escalation Applied:{' '}
                              {analysis.preRoutingSummary.complexityBreakdown.escalationReasons.join(' | ')}
                            </div>
                          )}
                          {analysis.preRoutingSummary.complexityBreakdown.repetitiveDampeningApplied && (
                            <div>
                              Repetitive-text dampening applied to prevent length inflation of boilerplate clauses.
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Cross-Clause Dependencies & Conflicts */}
                  {analysis.crossClauseConflicts && analysis.crossClauseConflicts.length > 0 && (
                    <div className="p-4 rounded-xl border border-[#F97316]/35 bg-[#F97316]/8 dark:bg-[#F97316]/10 space-y-2 text-xs">
                      <div className="font-semibold text-[#0B1230] dark:text-[#F1F5FD]">
                        Cross-Clause Dependencies &amp; Conflicts ({analysis.crossClauseConflicts.length})
                      </div>
                      <div className="space-y-2">
                        {analysis.crossClauseConflicts.map((c) => (
                          <div
                            key={c.conflictId}
                            className="p-2.5 rounded-lg bg-white dark:bg-[#0F1738] border border-[#E2E8F4] dark:border-[#1E2A4A] space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono font-semibold text-[#0B1230] dark:text-[#F1F5FD]">
                                {c.conflictId}
                              </span>
                              <SeverityText severity={c.severity} />
                            </div>
                            <p className="text-[#0B1230] dark:text-[#F1F5FD]">{c.description}</p>
                            <p className="text-[11px] text-[#5A6786] dark:text-[#96A7CC]">
                              Impact: {c.impact}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {analysis.extractedMetadata ? (
                    <dl className="divide-y divide-[#E2E8F4] dark:divide-[#1E2A4A] text-xs">
                      {[
                        ['Contract Title', analysis.extractedMetadata.contractTitle],
                        ['Type', analysis.extractedMetadata.contractType],
                        ['Parties', analysis.extractedMetadata.parties.join(', ') || 'Not specified'],
                        ['Effective Date', analysis.extractedMetadata.effectiveDate || 'Not specified'],
                        ['Expiration Date', analysis.extractedMetadata.expirationDate || 'Not specified'],
                        ['Contract Duration', analysis.extractedMetadata.contractDuration || 'Not specified'],
                        ['Payment Terms', analysis.extractedMetadata.paymentTerms || 'Not specified'],
                        ['Payment Frequency', analysis.extractedMetadata.paymentFrequency || 'Not specified'],
                        ['Payment Timing', analysis.extractedMetadata.paymentTiming || 'Not specified'],
                        ['Late Payment Interest', analysis.extractedMetadata.latePaymentInterest || 'Not specified'],
                        ['Renewal Terms', analysis.extractedMetadata.renewalTerms || 'Not specified'],
                        ['SLA / Service Levels', analysis.extractedMetadata.slaSummary || 'Not specified'],
                        ['Data Protection', analysis.extractedMetadata.dataProtectionSummary || 'Not specified'],
                        ['Jurisdiction', analysis.extractedMetadata.jurisdiction || 'Not specified'],
                        ['Termination', analysis.extractedMetadata.terminationConditions || 'Not specified'],
                        ['Confidentiality', analysis.extractedMetadata.confidentialitySummary || 'Not specified'],
                        ['Indemnification', analysis.extractedMetadata.indemnificationSummary || 'Not specified'],
                        ['Limitation of Liability', analysis.extractedMetadata.limitationOfLiabilitySummary || 'Not specified'],
                        ['Dispute Resolution', analysis.extractedMetadata.disputeResolutionSummary || 'Not specified'],
                      ].map(([label, val]) => (
                        <div key={label} className="py-2.5 grid grid-cols-3 gap-3">
                          <dt className="font-medium text-[#5A6786] dark:text-[#96A7CC]">{label}</dt>
                          <dd className="col-span-2 text-[#0B1230] dark:text-[#F1F5FD]">{val}</dd>
                        </div>
                      ))}
                    </dl>
                  ) : (
                    <p className="text-xs text-[#5A6786]">No metadata extracted.</p>
                  )}
                </div>
              )}

              {rightTab === 'findings' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <input
                        type="text"
                        value={findingQuery}
                        onChange={(e) => setFindingQuery(e.target.value)}
                        placeholder="Search findings..."
                        className="px-2.5 py-1 text-xs rounded-md border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] w-40"
                      />
                      <select
                        value={severityFilter}
                        onChange={(e) => setSeverityFilter(e.target.value as any)}
                        className="px-2 py-1 text-xs rounded-md border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#070B1E]"
                      >
                        <option value="ALL">All Severities</option>
                        <option value="CRITICAL">Critical</option>
                        <option value="HIGH">High</option>
                        <option value="MEDIUM">Medium</option>
                        <option value="LOW">Low</option>
                      </select>
                    </div>
                    {analysis.findings.length > 0 && (
                      <button
                        type="button"
                        onClick={exportFindingsCsv}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-md border border-[#E2E8F4] dark:border-[#1E2A4A] hover:bg-[#F5F7FC] dark:hover:bg-[#15204B]"
                      >
                        <Download className="w-3 h-3" />
                        <span>Export CSV</span>
                      </button>
                    )}
                  </div>

                  {filteredFindings.length === 0 ? (
                    <p className="text-sm text-[#5A6786] dark:text-[#96A7CC]">
                      No matching findings.
                    </p>
                  ) : (
                    filteredFindings.map((f) => {
                      const isExpanded = expandedFindings[f.findingId] ?? true;
                      return (
                        <div
                          key={f.findingId}
                          className="p-4 rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] space-y-2.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <SeverityText severity={f.severity} />
                              <span className="text-[#5A6786]">·</span>
                              <span className="text-[#0B1230] dark:text-[#F1F5FD]">{f.category}</span>
                              <span className="text-[#5A6786]">·</span>
                              <span className="font-mono text-[#5A6786] dark:text-[#96A7CC]">
                                {f.findingId} · Conf {Math.round(f.confidence * 100)}%
                              </span>
                            </div>
                            <div className="flex items-center gap-2">
                              <VerificationText status={f.verificationStatus} />
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedFindings((prev) => ({ ...prev, [f.findingId]: !isExpanded }))
                                }
                                aria-label="Toggle finding details"
                                className="p-1 text-[#5A6786] hover:text-[#0B1230] dark:hover:text-white"
                              >
                                {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                              </button>
                            </div>
                          </div>

                          <h3 className="text-sm font-semibold text-[#0B1230] dark:text-[#F1F5FD]">
                            {f.title}
                          </h3>

                          {isExpanded && (
                            <>
                              <p className="text-xs text-[#5A6786] dark:text-[#96A7CC] leading-relaxed">
                                {f.explanation}
                              </p>

                              <div className="p-3 rounded-lg bg-[#F5F7FC] dark:bg-[#070B1E] border border-[#E2E8F4] dark:border-[#1E2A4A] text-xs space-y-1.5">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-mono text-[11px] text-[#5A6786] dark:text-[#96A7CC]">
                                    {f.clauseReference} · {f.pageNumber ? `Page ${f.pageNumber}` : 'Page N/A'} ·{' '}
                                    {f.evidenceVerified ? 'Quote Verified' : 'Quote Unverified'}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => jumpToEvidence(f.sourceQuote, f.pageNumber)}
                                    className="text-[#246BFD] dark:text-[#19D5E8] hover:underline font-semibold shrink-0"
                                  >
                                    Highlight in Document
                                  </button>
                                </div>
                                <p className="italic text-[#0B1230] dark:text-[#F1F5FD]">
                                  &ldquo;{f.sourceQuote}&rdquo;
                                </p>
                              </div>

                              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                                <span className="text-[#0B1230] dark:text-[#F1F5FD]">
                                  <strong>Action:</strong> {f.recommendation}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => navigate('/review')}
                                  className="text-[#246BFD] dark:text-[#19D5E8] hover:underline font-semibold shrink-0"
                                >
                                  Review Queue ({f.reviewStatus})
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

              {rightTab === 'clauses' && (
                <div className="space-y-3">
                  {analysis.clauses.length === 0 ? (
                    <p className="text-xs text-[#5A6786]">No extracted clauses recorded.</p>
                  ) : (
                    analysis.clauses.map((c) => (
                      <div
                        key={c.clauseId}
                        className="p-3.5 rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] space-y-1.5"
                      >
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-[#0B1230] dark:text-[#F1F5FD]">
                            {c.sectionRef} · {c.title}
                          </span>
                          <button
                            type="button"
                            onClick={() => jumpToEvidence(c.sourceQuote, c.pageNumber)}
                            className="text-[#246BFD] dark:text-[#19D5E8] font-medium hover:underline"
                          >
                            Locate
                          </button>
                        </div>
                        <p className="text-xs text-[#5A6786] dark:text-[#96A7CC]">{c.summary}</p>
                      </div>
                    ))
                  )}
                </div>
              )}

              {rightTab === 'obligations' && (
                <div className="space-y-3">
                  {analysis.obligations.length === 0 ? (
                    <p className="text-xs text-[#5A6786]">No obligations extracted.</p>
                  ) : (
                    analysis.obligations.map((o) => (
                      <div
                        key={o.obligationId}
                        className="p-3.5 rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] space-y-1"
                      >
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-[#0B1230] dark:text-[#F1F5FD]">
                            {o.party} · {o.priority}
                          </span>
                          <span className="font-mono text-[#5A6786] dark:text-[#96A7CC]">
                            {o.dueDateOrCadence}
                          </span>
                        </div>
                        <p className="text-xs text-[#5A6786] dark:text-[#96A7CC]">{o.description}</p>
                        <button
                          type="button"
                          onClick={() => jumpToEvidence(o.sourceQuote, null)}
                          className="text-xs text-[#246BFD] dark:text-[#19D5E8] font-medium hover:underline"
                        >
                          Locate quote ({o.clauseReference})
                        </button>
                      </div>
                    ))
                  )}
                </div>
              )}

              {rightTab === 'missing' && (
                <div className="space-y-3">
                  {analysis.missingClauses.length === 0 ? (
                    <p className="text-xs text-[#5A6786]">No missing protective clauses flagged.</p>
                  ) : (
                    analysis.missingClauses.map((mc, idx) => (
                      <div
                        key={idx}
                        className="p-4 rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] space-y-2"
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-semibold text-[#0B1230] dark:text-[#F1F5FD]">
                            {mc.clauseName}
                          </span>
                          <span className="text-xs font-mono font-semibold text-[#C4820A] dark:text-[#FBBF24]">
                            {mc.importance}
                          </span>
                        </div>
                        <p className="text-xs text-[#5A6786] dark:text-[#96A7CC]">{mc.rationale}</p>
                        <p className="text-xs font-mono text-[#0B1230] dark:text-[#F1F5FD] bg-[#F5F7FC] dark:bg-[#070B1E] p-2.5 rounded border border-[#E2E8F4] dark:border-[#1E2A4A]">
                          Suggested Clause Language: {mc.suggestedLanguage}
                        </p>
                      </div>
                    ))
                  )}
                </div>
              )}

              {rightTab === 'recommendations' && (
                <div className="space-y-3">
                  {analysis.findings.length === 0 && analysis.missingClauses.length === 0 ? (
                    <p className="text-xs text-[#5A6786]">No remediation actions generated.</p>
                  ) : (
                    <>
                      {analysis.findings.map((f) => (
                        <div
                          key={`rec-${f.findingId}`}
                          className="p-3.5 rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] space-y-1 text-xs"
                        >
                          <div className="flex items-center justify-between">
                            <SeverityText severity={f.severity} />
                            <span className="font-mono text-[#5A6786]">{f.clauseReference}</span>
                          </div>
                          <div className="font-semibold text-[#0B1230] dark:text-[#F1F5FD]">{f.title}</div>
                          <p className="text-[#5A6786] dark:text-[#96A7CC]">{f.recommendation}</p>
                        </div>
                      ))}
                      {analysis.missingClauses.map((mc, idx) => (
                        <div
                          key={`mc-rec-${idx}`}
                          className="p-3.5 rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] space-y-1 text-xs"
                        >
                          <div className="font-mono font-semibold text-[#C4820A] dark:text-[#FBBF24]">
                            ADD CLAUSE · {mc.importance}
                          </div>
                          <div className="font-semibold text-[#0B1230] dark:text-[#F1F5FD]">{mc.clauseName}</div>
                          <p className="text-[#5A6786] dark:text-[#96A7CC]">{mc.suggestedLanguage}</p>
                        </div>
                      ))}
                    </>
                  )}
                </div>
              )}

              {rightTab === 'verification' && (
                <div className="space-y-4 text-xs">
                  <div className="p-4 rounded-lg bg-[#F5F7FC] dark:bg-[#070B1E] border border-[#E2E8F4] dark:border-[#1E2A4A] space-y-1.5">
                    <div className="font-semibold text-[#0B1230] dark:text-[#F1F5FD]">
                      {analysis.status === 'FAILED'
                        ? 'Verification: NOT STARTED (Primary Analysis Incomplete)'
                        : verification?.independentVerificationAvailable
                          ? 'Independent Cross-Provider Verification Active'
                          : 'Single-Model / Deterministic Evidence Verification'}
                    </div>
                    <p className="text-[#5A6786] dark:text-[#96A7CC]">{analysis.verificationNotice}</p>
                    <p className="text-[#C4820A] dark:text-[#FBBF24] font-medium">
                      {analysis.legalDisclaimer}
                    </p>
                  </div>

                  {verification && (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                      <div className="p-3 rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A]">
                        <div className="text-[#5A6786]">Agreement Rate</div>
                        <div className="text-lg font-bold font-mono mt-0.5 tabular-nums text-[#13A878] dark:text-[#2DD4BF]">
                          {verification.agreementPercentage !== null ? `${verification.agreementPercentage}%` : 'N/A'}
                        </div>
                      </div>
                      <div className="p-3 rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A]">
                        <div className="text-[#5A6786]">Disagreements</div>
                        <div className="text-lg font-bold font-mono text-[#E5484D] dark:text-[#F87171] mt-0.5 tabular-nums">
                          {verification.counts.disagreement}
                        </div>
                      </div>
                      <div className="p-3 rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A]">
                        <div className="text-[#5A6786]">Unsupported</div>
                        <div className="text-lg font-bold font-mono text-[#F97316] mt-0.5 tabular-nums">
                          {verification.counts.unsupported}
                        </div>
                      </div>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => navigate(`/verification/${analysis.id}`)}
                    className="px-4 py-2 rounded-lg bg-gradient-to-r from-[#246BFD] to-[#19D5E8] text-white font-semibold shadow-xs"
                  >
                    Open Full Verification Center
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
