import React, { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  CheckCircle2,
  Clock,
  Download,
  FileText,
  FolderOpen,
  LayoutGrid,
  List,
  Play,
  Search,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { getLegalDocumentTypeLabel } from '../../../shared/legalDocumentTypes.ts';
import { ContractAnalysisRecord, DocumentRecord } from '../../../shared/types.ts';
import {
  ConfirmDialog,
  EmptyState,
  RiskBandBadge,
  SlideOverDrawer,
  TableSkeleton,
  useToast,
} from '../components/UIPrimitives.tsx';
import { apiRequest, ApiError, downloadAuthenticatedFile } from '../services/api.ts';

type DocumentSummary = Omit<DocumentRecord, 'extractedText' | 'pages'>;

export function ContractsPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [riskFilter, setRiskFilter] = useState(searchParams.get('risk') || 'ALL');
  const [sortBy, setSortBy] = useState<'newest' | 'oldest' | 'name' | 'risk'>('newest');
  const [viewMode, setViewMode] = useState<'table' | 'grid'>('table');
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [activeDoc, setActiveDoc] = useState<DocumentSummary | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DocumentSummary | null>(null);
  const [analyzingId, setAnalyzingId] = useState<string | null>(null);

  useEffect(() => {
    const r = searchParams.get('risk');
    if (r) setRiskFilter(r.toUpperCase());
  }, [searchParams]);

  const { data: docsData, isLoading: docsLoading } = useQuery({
    queryKey: ['documents'],
    queryFn: () => apiRequest<{ documents: DocumentSummary[] }>('/documents'),
  });

  const { data: analysesData } = useQuery({
    queryKey: ['analyses-list'],
    queryFn: () => apiRequest<{ analyses: Array<ContractAnalysisRecord & { documentName: string }> }>('/analysis'),
  });

  const analysisByDoc = useMemo(() => {
    const map = new Map<string, ContractAnalysisRecord>();
    for (const a of analysesData?.analyses || []) {
      if (!map.has(a.documentId)) map.set(a.documentId, a);
    }
    return map;
  }, [analysesData]);

  const enriched = useMemo(() => {
    return (docsData?.documents || []).map((doc) => ({
      doc,
      analysis: analysisByDoc.get(doc.id) || null,
    }));
  }, [docsData, analysisByDoc]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enriched
      .filter(({ doc, analysis }) => {
        if (q) {
          const hay = `${doc.originalName} ${doc.ownerName} ${doc.sha256} ${getLegalDocumentTypeLabel(doc.category)}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        if (statusFilter !== 'ALL' && doc.status !== statusFilter) return false;
        if (riskFilter !== 'ALL') {
          const band = analysis?.riskScoring.riskBand || 'UNANALYZED';
          if (riskFilter === 'HIGH' && band !== 'HIGH' && band !== 'CRITICAL') return false;
          if (riskFilter !== 'HIGH' && band !== riskFilter) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'newest') return b.doc.createdAt.localeCompare(a.doc.createdAt);
        if (sortBy === 'oldest') return a.doc.createdAt.localeCompare(b.doc.createdAt);
        if (sortBy === 'name') return a.doc.originalName.localeCompare(b.doc.originalName);
        const sa = a.analysis?.riskScoring.verifiedRiskScore ?? -1;
        const sb = b.analysis?.riskScoring.verifiedRiskScore ?? -1;
        return sb - sa;
      });
  }, [enriched, search, statusFilter, riskFilter, sortBy]);

  const pageSize = 10;
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const paged = filtered.slice((page - 1) * pageSize, page * pageSize);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const exportSelectedCsv = () => {
    const rows = filtered.filter((item) =>
      selectedIds.length > 0 ? selectedIds.includes(item.doc.id) : true
    );
    const header = ['Document', 'Type', 'Owner', 'Status', 'Pages', 'Words', 'Risk Score', 'Risk Band', 'Uploaded'];
    const lines = [
      header.join(','),
      ...rows.map(({ doc, analysis }) =>
        [
          `"${doc.originalName.replace(/"/g, '""')}"`,
          `"${getLegalDocumentTypeLabel(doc.category)}"`,
          `"${doc.ownerName}"`,
          doc.status,
          doc.pageCount,
          doc.wordCount,
          analysis?.riskScoring.verifiedRiskScore !== null &&
          analysis?.riskScoring.verifiedRiskScore !== undefined
            ? analysis.riskScoring.verifiedRiskScore
            : analysis
              ? 'UNAVAILABLE'
              : 'N/A',
          analysis?.riskScoring.riskBand ?? 'UNANALYZED',
          doc.createdAt,
        ].join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'contractguard-contracts.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    pushToast('success', `Exported ${rows.length} contract record(s) to CSV`);
  };

  const runAnalysisForDoc = async (docId: string) => {
    setAnalyzingId(docId);
    try {
      const res = await apiRequest<{ analysis: ContractAnalysisRecord }>('/analysis', {
        method: 'POST',
        body: JSON.stringify({ documentId: docId }),
      });
      await queryClient.invalidateQueries({ queryKey: ['documents'] });
      await queryClient.invalidateQueries({ queryKey: ['analyses-list'] });
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      if (res.analysis.status === 'FAILED') {
        pushToast('error', res.analysis.errorMessage || 'Analysis failed. Inspect workflow.');
        navigate(`/workflow/${res.analysis.id}`);
      } else if (res.analysis.status === 'AWAITING_CLARIFICATION') {
        pushToast('info', 'Contract draft requires clarification before analysis completes.');
        navigate(`/workflow/${res.analysis.id}`);
      } else {
        pushToast('success', 'Contract analysis completed');
        navigate(`/analysis/${res.analysis.id}`);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 402 && err.data?.analysis?.id) {
        pushToast('info', 'Monthly budget threshold reached. Authorize run in workflow.');
        navigate(`/workflow/${err.data.analysis.id}`);
      } else {
        pushToast('error', err instanceof Error ? err.message : 'Analysis failed');
      }
    } finally {
      setAnalyzingId(null);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await apiRequest(`/documents/${deleteTarget.id}`, {
        method: 'DELETE',
        body: JSON.stringify({ confirmed: true }),
      });
      pushToast('success', `Deleted ${deleteTarget.originalName}`);
      if (activeDoc?.id === deleteTarget.id) setActiveDoc(null);
      setDeleteTarget(null);
      await queryClient.invalidateQueries({ queryKey: ['documents'] });
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Deletion failed');
    }
  };

  if (docsLoading) return <TableSkeleton rows={6} />;

  const activeAnalysis = activeDoc ? analysisByDoc.get(activeDoc.id) || null : null;

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[240px]">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-4 h-4 text-[#5A6786] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search contract name, owner, SHA-256..."
                className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD] focus:outline-none focus:ring-2 focus:ring-[#246BFD]"
              />
            </div>

            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by status"
              className="px-3 py-2 text-xs rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD]"
            >
              <option value="ALL">All Statuses</option>
              <option value="UPLOADED">Uploaded</option>
              <option value="ANALYZED">Analyzed</option>
              <option value="FAILED">Failed</option>
            </select>

            <select
              value={riskFilter}
              onChange={(e) => {
                setRiskFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by risk level"
              className="px-3 py-2 text-xs rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD]"
            >
              <option value="ALL">All Risk Bands</option>
              <option value="CRITICAL">Critical</option>
              <option value="HIGH">High / Critical</option>
              <option value="MEDIUM">Medium</option>
              <option value="LOW">Low</option>
            </select>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
              aria-label="Sort contracts"
              className="px-3 py-2 text-xs rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD]"
            >
              <option value="newest">Newest First</option>
              <option value="oldest">Oldest First</option>
              <option value="name">Name (A-Z)</option>
              <option value="risk">Highest Risk Score</option>
            </select>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center p-0.5 rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E]">
              <button
                type="button"
                onClick={() => setViewMode('table')}
                aria-label="Table view"
                className={`p-1.5 rounded-md transition-colors ${
                  viewMode === 'table'
                    ? 'bg-white dark:bg-[#0F1738] text-[#246BFD] dark:text-[#19D5E8] shadow-xs'
                    : 'text-[#5A6786]'
                }`}
              >
                <List className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                aria-label="Grid view"
                className={`p-1.5 rounded-md transition-colors ${
                  viewMode === 'grid'
                    ? 'bg-white dark:bg-[#0F1738] text-[#246BFD] dark:text-[#19D5E8] shadow-xs'
                    : 'text-[#5A6786]'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
              </button>
            </div>

            {filtered.length > 0 && (
              <button
                type="button"
                onClick={exportSelectedCsv}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] hover:bg-[#F5F7FC] dark:hover:bg-[#15204B] whitespace-nowrap transition-colors"
              >
                <Download className="w-3.5 h-3.5 text-[#246BFD] dark:text-[#19D5E8]" />
                <span>{selectedIds.length > 0 ? `Export (${selectedIds.length})` : 'Export CSV'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => navigate('/upload')}
              className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-gradient-to-r from-[#246BFD] to-[#19D5E8] hover:brightness-105 text-white whitespace-nowrap shadow-xs transition-all"
            >
              Upload Contract
            </button>
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={FolderOpen}
          title={enriched.length === 0 ? 'No contracts uploaded yet' : 'No matching contracts'}
          description={
            enriched.length === 0
              ? 'Upload a PDF, DOCX, or TXT contract to begin.'
              : 'Adjust search or filters.'
          }
          actionLabel={enriched.length === 0 ? 'Upload Contract' : undefined}
          onAction={enriched.length === 0 ? () => navigate('/upload') : undefined}
        />
      ) : viewMode === 'table' ? (
        <div className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC]/70 dark:bg-[#070B1E]/60 text-[#5A6786] dark:text-[#96A7CC]">
                <tr>
                  <th className="px-4 py-3 w-8">
                    <input
                      type="checkbox"
                      checked={paged.length > 0 && paged.every((item) => selectedIds.includes(item.doc.id))}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedIds(Array.from(new Set([...selectedIds, ...paged.map((p) => p.doc.id)])));
                        } else {
                          const pageSet = new Set(paged.map((p) => p.doc.id));
                          setSelectedIds((prev) => prev.filter((id) => !pageSet.has(id)));
                        }
                      }}
                      aria-label="Select all contracts on page"
                      className="accent-[#246BFD]"
                    />
                  </th>
                  <th className="px-4 py-3 font-medium">Contract</th>
                  <th className="px-4 py-3 font-medium">Document Type</th>
                  <th className="px-4 py-3 font-medium">Owner</th>
                  <th className="px-4 py-3 font-medium">Risk Band</th>
                  <th className="px-4 py-3 font-medium text-right">Score</th>
                  <th className="px-4 py-3 font-medium text-right">Findings</th>
                  <th className="px-5 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F4] dark:divide-[#1E2A4A]">
                {paged.map(({ doc, analysis }) => (
                  <tr
                    key={doc.id}
                    className="hover:bg-[#F5F7FC] dark:hover:bg-[#15204B] transition-colors"
                  >
                    <td className="px-4 py-3">
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(doc.id)}
                        onChange={() => toggleSelect(doc.id)}
                        aria-label={`Select ${doc.originalName}`}
                        className="accent-[#246BFD]"
                      />
                    </td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => setActiveDoc(doc)}
                        className="text-left font-semibold text-[#0B1230] dark:text-[#F1F5FD] hover:text-[#246BFD] dark:hover:text-[#19D5E8] transition-colors"
                      >
                        {doc.originalName}
                      </button>
                      <div className="text-[11px] text-[#5A6786] dark:text-[#96A7CC] tabular-nums">
                        {doc.status} · {doc.pageCount}p · {new Date(doc.createdAt).toLocaleDateString()}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-[#5A6786] dark:text-[#96A7CC]">
                      {getLegalDocumentTypeLabel(doc.category)}
                    </td>
                    <td className="px-4 py-3 text-[#0B1230] dark:text-[#F1F5FD]">{doc.ownerName}</td>
                    <td className="px-4 py-3">
                      <RiskBandBadge band={analysis?.riskScoring.riskBand} />
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {analysis
                        ? analysis.riskScoring.verifiedRiskScore !== null &&
                          analysis.riskScoring.verifiedRiskScore !== undefined
                          ? `${analysis.riskScoring.verifiedRiskScore}/100`
                          : 'UNAVAILABLE'
                        : '—'}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {analysis ? analysis.findings.length : 0}
                    </td>
                    <td className="px-5 py-3 text-right">
                      <div className="inline-flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => setActiveDoc(doc)}
                          className="text-xs font-semibold text-[#246BFD] dark:text-[#19D5E8] hover:underline whitespace-nowrap"
                        >
                          Details
                        </button>
                        {analysis ? (
                          <button
                            type="button"
                            onClick={() => navigate(`/analysis/${analysis.id}`)}
                            className="text-xs font-medium text-[#0B1230] dark:text-[#F1F5FD] hover:underline whitespace-nowrap"
                          >
                            Workspace
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={analyzingId === doc.id}
                            onClick={() => runAnalysisForDoc(doc.id)}
                            className="text-xs font-semibold text-[#7957FF] dark:text-[#A78BFA] hover:underline whitespace-nowrap"
                          >
                            {analyzingId === doc.id ? 'Running...' : 'Analyze'}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {paged.map(({ doc, analysis }) => (
            <div
              key={doc.id}
              onClick={() => setActiveDoc(doc)}
              className="cursor-pointer rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] p-5 space-y-3 hover:border-[#246BFD]/50 dark:hover:border-[#19D5E8]/50 hover:shadow-md transition-all"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-[#0B1230] dark:text-[#F1F5FD] truncate">
                    {doc.originalName}
                  </div>
                  <div className="text-xs text-[#5A6786] dark:text-[#96A7CC] mt-0.5 truncate">
                    {getLegalDocumentTypeLabel(doc.category)}
                  </div>
                </div>
                <RiskBandBadge band={analysis?.riskScoring.riskBand} />
              </div>

              <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#E2E8F4] dark:border-[#1E2A4A] text-xs tabular-nums">
                <div>
                  <div className="text-[11px] text-[#5A6786] dark:text-[#96A7CC]">Score</div>
                  <div className="font-mono font-semibold">
                    {analysis
                      ? analysis.riskScoring.verifiedRiskScore !== null &&
                        analysis.riskScoring.verifiedRiskScore !== undefined
                        ? `${analysis.riskScoring.verifiedRiskScore}/100`
                        : 'UNAVAILABLE'
                      : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#5A6786] dark:text-[#96A7CC]">Findings</div>
                  <div className="font-mono font-semibold">{analysis ? analysis.findings.length : 0}</div>
                </div>
                <div>
                  <div className="text-[11px] text-[#5A6786] dark:text-[#96A7CC]">Pages</div>
                  <div className="font-mono font-semibold">{doc.pageCount}</div>
                </div>
              </div>

              <div className="text-[11px] text-[#5A6786] dark:text-[#96A7CC] flex items-center justify-between">
                <span>{doc.ownerName}</span>
                <span>{new Date(doc.createdAt).toLocaleDateString()}</span>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between text-xs text-[#5A6786] dark:text-[#96A7CC]">
          <span className="tabular-nums">
            Showing {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, filtered.length)} of {filtered.length}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
              className="px-3 py-1.5 rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] disabled:opacity-40"
            >
              Previous
            </button>
            <span className="font-mono tabular-nums">
              {page} / {totalPages}
            </span>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
              className="px-3 py-1.5 rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {/* Slide-over Contract Details Drawer */}
      <SlideOverDrawer
        open={Boolean(activeDoc)}
        title={activeDoc?.originalName || 'Contract Overview'}
        subtitle={activeDoc ? `${getLegalDocumentTypeLabel(activeDoc.category)} · Uploaded by ${activeDoc.ownerName}` : ''}
        onClose={() => setActiveDoc(null)}
      >
        {activeDoc && (
          <div className="space-y-6">
            {/* Quick Actions */}
            <div className="flex flex-wrap items-center gap-2">
              {activeAnalysis ? (
                <button
                  type="button"
                  onClick={() => navigate(`/analysis/${activeAnalysis.id}`)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-gradient-to-r from-[#246BFD] to-[#19D5E8] text-white shadow-xs"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Open AI Analysis</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={analyzingId === activeDoc.id}
                  onClick={() => runAnalysisForDoc(activeDoc.id)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-gradient-to-r from-[#246BFD] to-[#19D5E8] text-white shadow-xs"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>{analyzingId === activeDoc.id ? 'Analyzing...' : 'Run AI Analysis'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() =>
                  downloadAuthenticatedFile(`/documents/${activeDoc.id}/download`, activeDoc.originalName).catch((err) =>
                    pushToast('error', err instanceof Error ? err.message : 'Download failed')
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] hover:bg-[#F5F7FC] dark:hover:bg-[#15204B]"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download Original</span>
              </button>

              {activeAnalysis && (
                <button
                  type="button"
                  onClick={() => navigate(`/verification/${activeAnalysis.id}`)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] hover:bg-[#F5F7FC] dark:hover:bg-[#15204B]"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-[#13C7A5]" />
                  <span>Verification</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setDeleteTarget(activeDoc)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#E5484D]/40 text-[#E5484D] dark:text-[#F87171] hover:bg-[#E5484D]/10"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete</span>
              </button>
            </div>

            {/* Document Status Timeline */}
            <div className="space-y-2.5">
              <h3 className="text-xs font-semibold text-[#5A6786] dark:text-[#96A7CC]">
                Document Processing Timeline
              </h3>
              <div className="space-y-2">
                {[
                  { label: 'Uploaded & Integrity Hashed', done: true },
                  { label: 'Format & Signature Validated', done: true },
                  { label: `Text Extracted (${activeDoc.pageCount} pages, ${activeDoc.wordCount.toLocaleString()} words)`, done: true },
                  { label: `Clause Chunking (${activeDoc.chunks.length} chunks)`, done: activeDoc.chunks.length > 0 },
                  { label: activeAnalysis ? `Analysis ${activeAnalysis.status}` : 'Pending AI Analysis', done: Boolean(activeAnalysis && activeAnalysis.status === 'COMPLETED') },
                ].map((step) => (
                  <div key={step.label} className="flex items-center gap-2.5 text-xs">
                    {step.done ? (
                      <CheckCircle2 className="w-4 h-4 text-[#13A878] dark:text-[#2DD4BF] shrink-0" />
                    ) : (
                      <Clock className="w-4 h-4 text-[#5A6786] shrink-0" />
                    )}
                    <span className="text-[#0B1230] dark:text-[#F1F5FD]">{step.label}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Metadata */}
            <div className="border-t border-[#E2E8F4] dark:border-[#1E2A4A] pt-4">
              <h3 className="text-xs font-semibold text-[#5A6786] dark:text-[#96A7CC] mb-3">
                Document Metadata
              </h3>
              <dl className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <dt className="text-[#5A6786] dark:text-[#96A7CC]">SHA-256 Digest</dt>
                  <dd className="font-mono break-all mt-0.5 text-[#0B1230] dark:text-[#F1F5FD]">{activeDoc.sha256}</dd>
                </div>
                <div>
                  <dt className="text-[#5A6786] dark:text-[#96A7CC]">File Size & Format</dt>
                  <dd className="font-mono mt-0.5 tabular-nums">
                    {(activeDoc.sizeBytes / 1024).toFixed(1)} KB · {activeDoc.extension.toUpperCase()}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#5A6786] dark:text-[#96A7CC]">Uploaded</dt>
                  <dd className="mt-0.5 tabular-nums">{new Date(activeDoc.createdAt).toLocaleString()}</dd>
                </div>
                <div>
                  <dt className="text-[#5A6786] dark:text-[#96A7CC]">Status</dt>
                  <dd className="font-mono mt-0.5">{activeDoc.status}</dd>
                </div>
              </dl>
            </div>

            {/* Analysis Snapshot */}
            {activeAnalysis && (
              <div className="border-t border-[#E2E8F4] dark:border-[#1E2A4A] pt-4 space-y-3">
                <h3 className="text-xs font-semibold text-[#5A6786] dark:text-[#96A7CC]">
                  Latest Risk & Verification Summary
                </h3>
                <div className="grid grid-cols-3 gap-3 text-xs">
                  <div className="p-3 rounded-lg bg-[#F5F7FC] dark:bg-[#070B1E] border border-[#E2E8F4] dark:border-[#1E2A4A]">
                    <div className="text-[#5A6786] dark:text-[#96A7CC]">Risk Score</div>
                    <div className="text-lg font-bold font-mono mt-1 tabular-nums text-[#246BFD] dark:text-[#19D5E8]">
                      {activeAnalysis.riskScoring.verifiedRiskScore !== null &&
                      activeAnalysis.riskScoring.verifiedRiskScore !== undefined
                        ? `${activeAnalysis.riskScoring.verifiedRiskScore}/100`
                        : 'UNAVAILABLE'}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-[#F5F7FC] dark:bg-[#070B1E] border border-[#E2E8F4] dark:border-[#1E2A4A]">
                    <div className="text-[#5A6786] dark:text-[#96A7CC]">Findings</div>
                    <div className="text-lg font-bold font-mono mt-1 tabular-nums">
                      {activeAnalysis.findings.length}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-[#F5F7FC] dark:bg-[#070B1E] border border-[#E2E8F4] dark:border-[#1E2A4A]">
                    <div className="text-[#5A6786] dark:text-[#96A7CC]">Obligations</div>
                    <div className="text-lg font-bold font-mono mt-1 tabular-nums">
                      {activeAnalysis.obligations.length}
                    </div>
                  </div>
                </div>
                <p className="text-xs text-[#5A6786] dark:text-[#96A7CC]">
                  {activeAnalysis.verificationNotice}
                </p>
              </div>
            )}
          </div>
        )}
      </SlideOverDrawer>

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
