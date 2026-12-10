import React, { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Archive,
  ArchiveRestore,
  BarChart3,
  Bot,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  FolderOpen,
  GitCompare,
  LayoutGrid,
  List,
  Play,
  Plus,
  Search,
  ShieldCheck,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { SUPPORTED_LANGUAGES, getLanguageDefinition } from '../../../shared/languages.ts';
import { getLegalDocumentTypeLabel } from '../../../shared/legalDocumentTypes.ts';
import { hasPermission } from '../../../shared/rbac.ts';
import { ContractAnalysisRecord, DocumentRecord } from '../../../shared/types.ts';
import {
  ConfirmDialog,
  EmptyState,
  RiskBandBadge,
  SlideOverDrawer,
  TableSkeleton,
  useToast,
} from '../components/UIPrimitives.tsx';
import { useAuth } from '../contexts/AuthContext.tsx';
import {
  formatDate,
  formatDateTime,
  formatNumber,
  translateApiError,
  translateSeverity,
  translateStatus,
} from '../i18n/formatters.ts';
import {
  apiRequest,
  ApiError,
  archiveContract,
  compareContracts,
  downloadAuthenticatedFile,
  restoreContract,
  updateContractTags,
} from '../services/api.ts';

type DocumentSummary = Omit<DocumentRecord, 'extractedText' | 'pages'> & {
  overallQualityScore?: number | null;
};

export function ContractsPage() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const canUpload = hasPermission(user?.role, 'contracts:upload');
  const canDelete = hasPermission(user?.role, 'contracts:delete');
  const canAnalyze = hasPermission(user?.role, 'nlp:analyze');

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [riskFilter, setRiskFilter] = useState(searchParams.get('risk') || 'ALL');
  const [languageFilter, setLanguageFilter] = useState('ALL');
  const [tagFilter, setTagFilter] = useState('ALL');
  const [includeArchived, setIncludeArchived] = useState(false);
  const [sortBy, setSortBy] = useState<'newest' | 'oldest' | 'name' | 'risk'>('newest');
  const [viewMode, setViewMode] = useState<'table' | 'grid'>('table');
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [activeDoc, setActiveDoc] = useState<DocumentSummary | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DocumentSummary | null>(null);
  const [analyzingId, setAnalyzingId] = useState<string | null>(null);

  const [newTagInput, setNewTagInput] = useState('');
  const [savingTags, setSavingTags] = useState(false);
  const [archivingId, setArchivingId] = useState<string | null>(null);

  const [compareOpen, setCompareOpen] = useState(false);
  const [compareIdA, setCompareIdA] = useState('');
  const [compareIdB, setCompareIdB] = useState('');
  const [comparing, setComparing] = useState(false);
  const [compareResult, setCompareResult] = useState<any | null>(null);

  useEffect(() => {
    const r = searchParams.get('risk');
    if (r) setRiskFilter(r.toUpperCase());
  }, [searchParams]);

  const { data: docsData, isLoading: docsLoading } = useQuery({
    queryKey: ['contracts-enriched', includeArchived],
    queryFn: async () => {
      try {
        const res = await apiRequest<{ contracts: DocumentSummary[] }>(
          `/contracts${includeArchived ? '?includeArchived=true' : ''}`
        );
        return { documents: res.contracts };
      } catch {
        return apiRequest<{ documents: DocumentSummary[] }>('/documents');
      }
    },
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

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const d of docsData?.documents || []) {
      for (const tg of d.tags || []) set.add(tg);
    }
    return Array.from(set).sort();
  }, [docsData]);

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
          const hay = `${doc.originalName} ${doc.ownerName} ${doc.sha256} ${(doc.tags || []).join(' ')} ${getLegalDocumentTypeLabel(doc.category)}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        if (statusFilter !== 'ALL' && doc.status !== statusFilter) return false;
        if (languageFilter !== 'ALL' && (doc.primaryLanguage || 'en') !== languageFilter) return false;
        if (tagFilter !== 'ALL' && !(doc.tags || []).includes(tagFilter)) return false;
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
  }, [enriched, search, statusFilter, languageFilter, tagFilter, riskFilter, sortBy]);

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
    const header = [
      'Document',
      'Type',
      'Language',
      'Owner',
      'Status',
      'Tags',
      'NLP Score',
      'Pages',
      'Words',
      'Risk Score',
      'Risk Band',
      'Uploaded',
    ];
    const lines = [
      header.join(','),
      ...rows.map(({ doc, analysis }) =>
        [
          `"${doc.originalName.replace(/"/g, '""')}"`,
          `"${getLegalDocumentTypeLabel(doc.category)}"`,
          doc.primaryLanguage || 'en',
          `"${doc.ownerName}"`,
          doc.status,
          `"${(doc.tags || []).join(';')}"`,
          doc.overallQualityScore ?? 'N/A',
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
    pushToast('success', t('contracts.csvExported', { count: rows.length }));
  };

  const runAnalysisForDoc = async (docId: string) => {
    setAnalyzingId(docId);
    try {
      const res = await apiRequest<{ analysis: ContractAnalysisRecord }>('/analysis', {
        method: 'POST',
        body: JSON.stringify({ documentId: docId }),
      });
      await queryClient.invalidateQueries({ queryKey: ['contracts-enriched'] });
      await queryClient.invalidateQueries({ queryKey: ['documents'] });
      await queryClient.invalidateQueries({ queryKey: ['analyses-list'] });
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      if (res.analysis.status === 'FAILED') {
        pushToast('error', res.analysis.errorMessage || t('errors.ANALYSIS_FAILED'));
        navigate(`/workflow/${res.analysis.id}`);
      } else if (res.analysis.status === 'AWAITING_CLARIFICATION') {
        pushToast('info', t('contracts.clarificationToast'));
        navigate(`/workflow/${res.analysis.id}`);
      } else {
        pushToast('success', t('contracts.analysisCompletedToast'));
        navigate(`/analysis/${res.analysis.id}`);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 402 && err.data?.analysis?.id) {
        pushToast('info', t('contracts.budgetToast'));
        navigate(`/workflow/${err.data.analysis.id}`);
      } else {
        pushToast('error', translateApiError(err, t, 'errors.ANALYSIS_FAILED'));
      }
    } finally {
      setAnalyzingId(null);
    }
  };

  const handleSaveTags = async (doc: DocumentSummary, nextTags: string[]) => {
    setSavingTags(true);
    try {
      const res = await updateContractTags(doc.id, nextTags);
      setActiveDoc((prev) => (prev && prev.id === doc.id ? { ...prev, tags: res.contract.tags } : prev));
      await queryClient.invalidateQueries({ queryKey: ['contracts-enriched'] });
      pushToast('success', t('contracts.tagsUpdatedToast'));
    } catch (err) {
      pushToast('error', translateApiError(err, t, 'contracts.tagsUpdateFailedToast'));
    } finally {
      setSavingTags(false);
    }
  };

  const handleArchiveToggle = async (doc: DocumentSummary) => {
    setArchivingId(doc.id);
    try {
      const isArchived = doc.status === 'ARCHIVED';
      const res = isArchived ? await restoreContract(doc.id) : await archiveContract(doc.id);
      setActiveDoc((prev) =>
        prev && prev.id === doc.id
          ? { ...prev, status: res.contract.status, archivedAt: res.contract.archivedAt }
          : prev
      );
      await queryClient.invalidateQueries({ queryKey: ['contracts-enriched'] });
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      pushToast(
        'success',
        isArchived ? t('contracts.restoredToast') : t('contracts.archivedToast')
      );
    } catch (err) {
      pushToast('error', translateApiError(err, t, 'contracts.archiveFailedToast'));
    } finally {
      setArchivingId(null);
    }
  };

  const handleRunCompare = async () => {
    const idA = compareIdA || docsData?.documents[0]?.id || '';
    const idB = compareIdB || docsData?.documents[1]?.id || idA;
    if (!idA || !idB) return;
    setComparing(true);
    try {
      const res = await compareContracts({ contractIdA: idA, contractIdB: idB });
      setCompareResult(res.comparison);
    } catch (err) {
      pushToast('error', translateApiError(err, t, 'contracts.compareFailedToast'));
    } finally {
      setComparing(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await apiRequest(`/documents/${deleteTarget.id}`, {
        method: 'DELETE',
        body: JSON.stringify({ confirmed: true }),
      });
      pushToast('success', t('contracts.deletedToast'));
      if (activeDoc?.id === deleteTarget.id) setActiveDoc(null);
      setDeleteTarget(null);
      await queryClient.invalidateQueries({ queryKey: ['contracts-enriched'] });
      await queryClient.invalidateQueries({ queryKey: ['documents'] });
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    } catch (err) {
      pushToast('error', translateApiError(err, t, 'contracts.deleteFailed'));
    }
  };

  if (docsLoading) return <TableSkeleton rows={6} />;

  const activeAnalysis = activeDoc ? analysisByDoc.get(activeDoc.id) || null : null;
  const allDocsList = docsData?.documents || [];

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[240px]">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-4 h-4 text-[var(--cg-mu)] absolute start-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder={t('contracts.searchPlaceholder')}
                className="w-full ps-9 pe-3 py-2 text-xs rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)] focus:outline-none focus:ring-2 focus:ring-[var(--cg-ac)]"
              />
            </div>

            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              aria-label={t('contracts.tableStatus')}
              className="px-3 py-2 text-xs rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg2)] text-[var(--cg-fg)]"
            >
              <option value="ALL">{t('contracts.allStatuses')}</option>
              <option value="UPLOADED">{translateStatus('UPLOADED', t)}</option>
              <option value="ANALYZED">{translateStatus('ANALYZED', t)}</option>
              <option value="FAILED">{translateStatus('FAILED', t)}</option>
              <option value="ARCHIVED">{translateStatus('ARCHIVED', t)}</option>
            </select>

            <select
              value={languageFilter}
              onChange={(e) => {
                setLanguageFilter(e.target.value);
                setPage(1);
              }}
              aria-label={t('contracts.language')}
              className="px-3 py-2 text-xs rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg2)] text-[var(--cg-fg)]"
            >
              <option value="ALL">{t('contracts.allLanguages')}</option>
              {SUPPORTED_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.nativeName} ({l.code.toUpperCase()})
                </option>
              ))}
            </select>

            <select
              value={riskFilter}
              onChange={(e) => {
                setRiskFilter(e.target.value);
                setPage(1);
              }}
              aria-label={t('contracts.riskBand')}
              className="px-3 py-2 text-xs rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg2)] text-[var(--cg-fg)]"
            >
              <option value="ALL">{t('contracts.allRiskBands')}</option>
              <option value="CRITICAL">{translateSeverity('CRITICAL', t)}</option>
              <option value="HIGH">{t('dashboard.bandCriticalHigh')}</option>
              <option value="MEDIUM">{translateSeverity('MEDIUM', t)}</option>
              <option value="LOW">{translateSeverity('LOW', t)}</option>
            </select>

            {allTags.length > 0 && (
              <select
                value={tagFilter}
                onChange={(e) => {
                  setTagFilter(e.target.value);
                  setPage(1);
                }}
                aria-label={t('contracts.tagFilterLabel')}
                className="px-3 py-2 text-xs rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg2)] text-[var(--cg-fg)]"
              >
                <option value="ALL">{t('contracts.allTags')}</option>
                {allTags.map((tg) => (
                  <option key={tg} value={tg}>
                    #{tg}
                  </option>
                ))}
              </select>
            )}

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
              aria-label={t('common.filter')}
              className="px-3 py-2 text-xs rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg2)] text-[var(--cg-fg)]"
            >
              <option value="newest">{t('contracts.sortNewest')}</option>
              <option value="oldest">{t('contracts.sortOldest')}</option>
              <option value="name">{t('contracts.sortName')}</option>
              <option value="risk">{t('contracts.sortRisk')}</option>
            </select>

            <label className="inline-flex items-center gap-1.5 text-xs text-[var(--cg-mu)] cursor-pointer whitespace-nowrap">
              <input
                type="checkbox"
                checked={includeArchived}
                onChange={(e) => {
                  setIncludeArchived(e.target.checked);
                  setPage(1);
                }}
                className="accent-[var(--cg-ac)]"
              />
              <span>{t('contracts.showArchived')}</span>
            </label>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center p-0.5 rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)]">
              <button
                type="button"
                onClick={() => setViewMode('table')}
                aria-label={t('contracts.tableView')}
                className={`p-1.5 rounded-md transition-colors ${
 viewMode === 'table'
 ? 'bg-[var(--cg-bg2)] text-[var(--cg-ac)] shadow-xs'
 : 'text-[var(--cg-mu)]'
 }`}
              >
                <List className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                aria-label={t('contracts.gridView')}
                className={`p-1.5 rounded-md transition-colors ${
 viewMode === 'grid'
 ? 'bg-[var(--cg-bg2)] text-[var(--cg-ac)] shadow-xs'
 : 'text-[var(--cg-mu)]'
 }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
              </button>
            </div>

            {allDocsList.length >= 1 && (
              <button
                type="button"
                onClick={() => {
                  setCompareIdA(selectedIds[0] || allDocsList[0]?.id || '');
                  setCompareIdB(selectedIds[1] || allDocsList[1]?.id || allDocsList[0]?.id || '');
                  setCompareResult(null);
                  setCompareOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[var(--cg-bd)] hover:bg-[var(--cg-bg)] whitespace-nowrap transition-colors"
              >
                <GitCompare className="w-3.5 h-3.5 text-[var(--cg-ac)]" />
                <span>{t('contracts.compareContractsBtn')}</span>
              </button>
            )}

            {filtered.length > 0 && (
              <button
                type="button"
                onClick={exportSelectedCsv}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[var(--cg-bd)] hover:bg-[var(--cg-bg)] whitespace-nowrap transition-colors"
              >
                <Download className="w-3.5 h-3.5 text-[var(--cg-ac)]" />
                <span>
                  {selectedIds.length > 0
                    ? t('contracts.exportCount', { count: selectedIds.length })
                    : t('common.exportCsv')}
                </span>
              </button>
            )}

            {canUpload && (
              <button
                type="button"
                onClick={() => navigate('/upload')}
                className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50 whitespace-nowrap shadow-xs transition-all"
              >
                {t('contracts.uploadNew')}
              </button>
            )}
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={FolderOpen}
          title={enriched.length === 0 ? t('dashboard.emptyContracts') : t('contracts.emptyTitle')}
          description={
            enriched.length === 0 ? t('contracts.emptyFirstDesc') : t('contracts.emptyDesc')
          }
          actionLabel={enriched.length === 0 && canUpload ? t('contracts.uploadNew') : undefined}
          onAction={enriched.length === 0 && canUpload ? () => navigate('/upload') : undefined}
        />
      ) : viewMode === 'table' ? (
        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-start text-xs">
              <thead className="border-b border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-mu)]">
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
                      aria-label={t('contracts.selectAllPage')}
                      className="accent-[var(--cg-ac)]"
                    />
                  </th>
                  <th className="px-4 py-3 font-medium">{t('contracts.tableDocument')}</th>
                  <th className="px-4 py-3 font-medium">{t('contracts.language')}</th>
                  <th className="px-4 py-3 font-medium">{t('contracts.nlpQuality')}</th>
                  <th className="px-4 py-3 font-medium">{t('contracts.riskBand')}</th>
                  <th className="px-4 py-3 font-medium text-end">{t('contracts.score')}</th>
                  <th className="px-5 py-3 font-medium text-end">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--cg-bd)]">
                {paged.map(({ doc, analysis }) => {
                  const lang = getLanguageDefinition(doc.primaryLanguage);
                  return (
                    <tr
                      key={doc.id}
                      className="hover:bg-[var(--cg-bg)] transition-colors"
                    >
                      <td className="px-4 py-3">
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(doc.id)}
                          onChange={() => toggleSelect(doc.id)}
                          aria-label={t('contracts.selectItem', { name: doc.originalName })}
                          className="accent-[var(--cg-ac)]"
                        />
                      </td>
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => setActiveDoc(doc)}
                          className="text-start font-semibold text-[var(--cg-fg)] hover:text-[var(--cg-ac)] transition-colors"
                        >
                          {doc.originalName}
                        </button>
                        <div className="text-[11px] text-[var(--cg-mu)] tabular-nums">
                          {getLegalDocumentTypeLabel(doc.category)} · {doc.pageCount}p ·{' '}
                          {formatDate(doc.createdAt, i18n.language)}
                          {doc.status === 'ARCHIVED' ? ` · ${translateStatus('ARCHIVED', t)}` : ''}
                          {doc.tags && doc.tags.length > 0
                            ? ` · ${doc.tags.map((tg) => `#${tg}`).join(' ')}`
                            : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-[var(--cg-lo)]">
                        {lang.nativeName} ({lang.code.toUpperCase()})
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums">
                        {doc.overallQualityScore !== null && doc.overallQualityScore !== undefined
                          ? `${doc.overallQualityScore}/100`
                          : '—'}
                      </td>
                      <td className="px-4 py-3">
                        <RiskBandBadge band={analysis?.riskScoring.riskBand} />
                      </td>
                      <td className="px-4 py-3 text-end font-mono tabular-nums">
                        {analysis
                          ? analysis.riskScoring.verifiedRiskScore !== null &&
                            analysis.riskScoring.verifiedRiskScore !== undefined
                            ? `${analysis.riskScoring.verifiedRiskScore}/100`
                            : translateStatus('UNAVAILABLE', t)
                          : '—'}
                      </td>
                      <td className="px-5 py-3 text-end">
                        <div className="inline-flex items-center gap-2.5">
                          <button
                            type="button"
                            onClick={() =>
                              navigate(analysis ? `/analysis/${analysis.id}` : `/contracts/${doc.id}`)
                            }
                            className="text-xs font-semibold text-[var(--cg-ac)] hover:underline whitespace-nowrap"
                          >
                            {t('common.openWorkspace')}
                          </button>
                          <button
                            type="button"
                            onClick={() => navigate(`/contracts/${doc.id}?tab=usage`)}
                            className="text-xs font-medium text-[var(--cg-ac)] hover:underline whitespace-nowrap"
                          >
                            {t('contracts.usageShortcut')}
                          </button>
                          <button
                            type="button"
                            onClick={() => navigate(`/contracts/${doc.id}?tab=assistant`)}
                            className="text-xs font-medium text-[var(--cg-lo)] hover:underline whitespace-nowrap"
                          >
                            {t('contracts.openAssistant')}
                          </button>
                          {!analysis && canAnalyze && (
                            <button
                              type="button"
                              disabled={analyzingId === doc.id}
                              onClick={() => runAnalysisForDoc(doc.id)}
                              className="text-xs font-semibold text-[var(--cg-ac)] hover:underline whitespace-nowrap"
                            >
                              {analyzingId === doc.id ? t('contracts.running') : t('common.analyze')}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {paged.map(({ doc, analysis }) => {
            const lang = getLanguageDefinition(doc.primaryLanguage);
            return (
              <div
                key={doc.id}
                onClick={() => setActiveDoc(doc)}
                className="cursor-pointer rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 space-y-3 hover:border-[var(--cg-ac)]/50 hover:shadow-md transition-all"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[var(--cg-fg)] truncate">
                      {doc.originalName}
                    </div>
                    <div className="text-xs text-[var(--cg-mu)] mt-0.5 truncate">
                      {getLegalDocumentTypeLabel(doc.category)} · {lang.nativeName}
                      {doc.tags && doc.tags.length > 0 ? ` · ${doc.tags.map((tg) => `#${tg}`).join(' ')}` : ''}
                    </div>
                  </div>
                  <RiskBandBadge band={analysis?.riskScoring.riskBand} />
                </div>

                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[var(--cg-bd)] text-xs tabular-nums">
                  <div>
                    <div className="text-[11px] text-[var(--cg-mu)]">{t('contracts.score')}</div>
                    <div className="font-mono font-semibold">
                      {analysis && analysis.riskScoring.verifiedRiskScore !== null
                        ? `${analysis.riskScoring.verifiedRiskScore}/100`
                        : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[var(--cg-mu)]">{t('workspace.nlpTab')}</div>
                    <div className="font-mono font-semibold text-[var(--cg-lo)]">
                      {doc.overallQualityScore !== null && doc.overallQualityScore !== undefined
                        ? `${doc.overallQualityScore}/100`
                        : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[var(--cg-mu)]">{t('common.pages')}</div>
                    <div className="font-mono font-semibold">{doc.pageCount}</div>
                  </div>
                </div>

                <div className="text-[11px] text-[var(--cg-mu)] flex items-center justify-between">
                  <span>{doc.ownerName}</span>
                  <span>{formatDate(doc.createdAt, i18n.language)}</span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between text-xs text-[var(--cg-mu)]">
          <span className="tabular-nums">
            {t('contracts.showingRange', {
              start: (page - 1) * pageSize + 1,
              end: Math.min(page * pageSize, filtered.length),
              total: filtered.length,
            })}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
              className="px-3 py-1.5 rounded-lg border border-[var(--cg-bd)] disabled:opacity-40 whitespace-nowrap"
            >
              {t('common.previous')}
            </button>
            <span className="font-mono tabular-nums">
              {page} / {totalPages}
            </span>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
              className="px-3 py-1.5 rounded-lg border border-[var(--cg-bd)] disabled:opacity-40 whitespace-nowrap"
            >
              {t('common.next')}
            </button>
          </div>
        </div>
      )}

      {/* Slide-over Contract Details Drawer */}
      <SlideOverDrawer
        open={Boolean(activeDoc)}
        title={activeDoc?.originalName || t('contracts.overviewTitle')}
        subtitle={
          activeDoc
            ? `${getLegalDocumentTypeLabel(activeDoc.category)} · ${getLanguageDefinition(activeDoc.primaryLanguage).englishName}`
            : ''
        }
        onClose={() => {
          setActiveDoc(null);
          setNewTagInput('');
        }}
      >
        {activeDoc && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  navigate(activeAnalysis ? `/analysis/${activeAnalysis.id}` : `/contracts/${activeDoc.id}`)
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50 shadow-xs whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>{t('common.openWorkspace')}</span>
              </button>

              <button
                type="button"
                onClick={() => navigate(`/contracts/${activeDoc.id}?tab=usage`)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[var(--cg-bd)] hover:bg-[var(--cg-bg)] whitespace-nowrap"
              >
                <BarChart3 className="w-3.5 h-3.5 text-[var(--cg-ac)]" />
                <span>{t('contracts.usageShortcut')}</span>
              </button>

              <button
                type="button"
                onClick={() => navigate(`/contracts/${activeDoc.id}?tab=assistant`)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[var(--cg-bd)] hover:bg-[var(--cg-bg)] whitespace-nowrap"
              >
                <Bot className="w-3.5 h-3.5 text-[var(--cg-lo)]" />
                <span>{t('contracts.openAssistant')}</span>
              </button>

              {!activeAnalysis && canAnalyze && (
                <button
                  type="button"
                  disabled={analyzingId === activeDoc.id}
                  onClick={() => runAnalysisForDoc(activeDoc.id)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-[var(--cg-ac)]/40 text-[var(--cg-ac)] whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>{analyzingId === activeDoc.id ? t('contracts.analyzing') : t('contracts.runAiAnalysis')}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() =>
                  downloadAuthenticatedFile(`/documents/${activeDoc.id}/download`, activeDoc.originalName).catch((err) =>
                    pushToast('error', translateApiError(err, t, 'reports.downloadFailed'))
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[var(--cg-bd)] hover:bg-[var(--cg-bg)] whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{t('common.download')}</span>
              </button>

              {activeAnalysis && (
                <button
                  type="button"
                  onClick={() => navigate(`/verification/${activeAnalysis.id}`)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[var(--cg-bd)] hover:bg-[var(--cg-bg)] whitespace-nowrap"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-[var(--cg-lo)]" />
                  <span>{t('nav.verification')}</span>
                </button>
              )}

              <button
                type="button"
                disabled={archivingId === activeDoc.id}
                onClick={() => handleArchiveToggle(activeDoc)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[var(--cg-bd)] hover:bg-[var(--cg-bg)] whitespace-nowrap disabled:opacity-50"
              >
                {activeDoc.status === 'ARCHIVED' ? (
                  <>
                    <ArchiveRestore className="w-3.5 h-3.5 text-[var(--cg-lo)]" />
                    <span>{t('contracts.restoreBtn')}</span>
                  </>
                ) : (
                  <>
                    <Archive className="w-3.5 h-3.5 text-[var(--cg-md)]" />
                    <span>{t('contracts.archiveBtn')}</span>
                  </>
                )}
              </button>

              {canDelete && (
                <button
                  type="button"
                  onClick={() => setDeleteTarget(activeDoc)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[var(--cg-hi)]/40 text-[var(--cg-hi)] hover:bg-[var(--cg-hib)] whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{t('common.delete')}</span>
                </button>
              )}
            </div>

            {/* Inline Tags Manager */}
            <div className="p-4 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-doc)] space-y-2.5 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-[var(--cg-fg)]">
                <Tag className="w-3.5 h-3.5 text-[var(--cg-ac)]" />
                <span>{t('contracts.tagsTitle')}</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {(activeDoc.tags || []).length === 0 ? (
                  <span className="text-[var(--cg-mu)]">{t('contracts.noTags')}</span>
                ) : (
                  (activeDoc.tags || []).map((tg) => (
                    <span
                      key={tg}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-[var(--cg-bd)] bg-[var(--cg-bg2)] font-mono text-[var(--cg-fg)]"
                    >
                      <span>#{tg}</span>
                      {canUpload && (
                        <button
                          type="button"
                          disabled={savingTags}
                          onClick={() =>
                            handleSaveTags(
                              activeDoc,
                              (activeDoc.tags || []).filter((x) => x !== tg)
                            )
                          }
                          aria-label={t('contracts.removeTag', { tag: tg })}
                          className="text-[var(--cg-mu)] hover:text-[var(--cg-hi)]"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </span>
                  ))
                )}
              </div>
              {canUpload && (
                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="text"
                    value={newTagInput}
                    onChange={(e) => setNewTagInput(e.target.value)}
                    placeholder={t('contracts.addTagPlaceholder')}
                    className="flex-1 px-2.5 py-1.5 rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg2)] text-[var(--cg-fg)]"
                  />
                  <button
                    type="button"
                    disabled={savingTags || !newTagInput.trim()}
                    onClick={() => {
                      const tag = newTagInput.trim();
                      if (!tag) return;
                      const next = Array.from(new Set([...(activeDoc.tags || []), tag]));
                      setNewTagInput('');
                      handleSaveTags(activeDoc, next);
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[var(--cg-ac)] text-[var(--cg-acfg)] font-semibold disabled:opacity-50 whitespace-nowrap"
                  >
                    <Plus className="w-3 h-3" />
                    <span>{t('contracts.addTagBtn')}</span>
                  </button>
                </div>
              )}
            </div>

            <div className="space-y-2.5">
              <h3 className="text-xs font-semibold text-[var(--cg-mu)]">
                {t('contracts.processingTimeline')}
              </h3>
              <div className="space-y-2">
                {[
                  { label: t('contracts.uploadedHashed'), done: true },
                  {
                    label: t('contracts.languageDetectedStep', {
                      lang: getLanguageDefinition(activeDoc.primaryLanguage).englishName,
                    }),
                    done: true,
                  },
                  {
                    label: t('contracts.textExtractedStep', {
                      pages: activeDoc.pageCount,
                      words: formatNumber(activeDoc.wordCount, i18n.language),
                    }),
                    done: true,
                  },
                  {
                    label: t('contracts.chunkingStep', { count: activeDoc.chunks.length }),
                    done: activeDoc.chunks.length > 0,
                  },
                  {
                    label: activeAnalysis
                      ? t('contracts.analysisStatusStep', { status: translateStatus(activeAnalysis.status, t) })
                      : t('contracts.readyForAiStep'),
                    done: Boolean(activeAnalysis && activeAnalysis.status === 'COMPLETED'),
                  },
                ].map((step) => (
                  <div key={step.label} className="flex items-center gap-2.5 text-xs">
                    {step.done ? (
                      <CheckCircle2 className="w-4 h-4 text-[var(--cg-lo)] shrink-0" />
                    ) : (
                      <Clock className="w-4 h-4 text-[var(--cg-mu)] shrink-0" />
                    )}
                    <span className="text-[var(--cg-fg)]">{step.label}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="border-t border-[var(--cg-bd)] pt-4">
              <h3 className="text-xs font-semibold text-[var(--cg-mu)] mb-3">
                {t('contracts.docMetadata')}
              </h3>
              <dl className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <dt className="text-[var(--cg-mu)]">{t('contracts.hashLabel')}</dt>
                  <dd className="font-mono break-all mt-0.5 text-[var(--cg-fg)]">{activeDoc.sha256}</dd>
                </div>
                <div>
                  <dt className="text-[var(--cg-mu)]">{t('contracts.fileSizeFormat')}</dt>
                  <dd className="font-mono mt-0.5 tabular-nums">
                    {(activeDoc.sizeBytes / 1024).toFixed(1)} KB · {activeDoc.extension.toUpperCase()}
                  </dd>
                </div>
                <div>
                  <dt className="text-[var(--cg-mu)]">{t('contracts.tableUpdated')}</dt>
                  <dd className="mt-0.5 tabular-nums">{formatDateTime(activeDoc.createdAt, i18n.language)}</dd>
                </div>
                <div>
                  <dt className="text-[var(--cg-mu)]">{t('contracts.versions')}</dt>
                  <dd className="font-mono mt-0.5">v{activeDoc.currentVersion ?? 1}</dd>
                </div>
              </dl>
            </div>
          </div>
        )}
      </SlideOverDrawer>

      {/* Contract Comparison Drawer */}
      <SlideOverDrawer
        open={compareOpen}
        title={t('contracts.compareDrawerTitle')}
        subtitle={t('contracts.compareDrawerSubtitle')}
        onClose={() => setCompareOpen(false)}
      >
        <div className="space-y-5 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-[var(--cg-mu)] mb-1">
                {t('contracts.compareContractA')}
              </label>
              <select
                value={compareIdA}
                onChange={(e) => setCompareIdA(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)]"
              >
                {allDocsList.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.originalName} (v{d.currentVersion ?? 1})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-[var(--cg-mu)] mb-1">
                {t('contracts.compareContractB')}
              </label>
              <select
                value={compareIdB}
                onChange={(e) => setCompareIdB(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)]"
              >
                {allDocsList.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.originalName} (v{d.currentVersion ?? 1})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <button
            type="button"
            disabled={comparing || !compareIdA || !compareIdB}
            onClick={handleRunCompare}
            className="w-full py-2 rounded-lg bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50 font-semibold"
          >
            {comparing ? t('contracts.comparingLabel') : t('contracts.runCompareBtn')}
          </button>

          {compareResult && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono tabular-nums">
                <div className="p-3 rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-doc)]">
                  <div className="text-[11px] text-[var(--cg-mu)]">{t('contracts.similarityLabel')}</div>
                  <div className="text-base font-bold text-[var(--cg-ac)]">
                    {compareResult.summary.textSimilarityPercent}%
                  </div>
                </div>
                <div className="p-3 rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-doc)]">
                  <div className="text-[11px] text-[var(--cg-mu)]">{t('contracts.wordDeltaLabel')}</div>
                  <div className="text-base font-bold">
                    {compareResult.summary.wordCountDelta >= 0 ? '+' : ''}
                    {compareResult.summary.wordCountDelta}
                  </div>
                </div>
                <div className="p-3 rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-doc)]">
                  <div className="text-[11px] text-[var(--cg-mu)]">{t('contracts.clausesDiffLabel')}</div>
                  <div className="text-base font-bold">
                    +{compareResult.summary.addedClausesCount} / -{compareResult.summary.removedClausesCount}
                  </div>
                </div>
                <div className="p-3 rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-doc)]">
                  <div className="text-[11px] text-[var(--cg-mu)]">{t('contracts.findingsDiffLabel')}</div>
                  <div className="text-base font-bold">
                    +{compareResult.summary.addedFindingsCount} / -{compareResult.summary.resolvedFindingsCount}
                  </div>
                </div>
              </div>

              {Array.isArray(compareResult.metadataDiffs) && (
                <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] overflow-hidden">
                  <div className="px-3.5 py-2 bg-[var(--cg-bg)] font-semibold">
                    {t('contracts.metadataDiffsTitle')}
                  </div>
                  <div className="divide-y divide-[var(--cg-bd)]">
                    {compareResult.metadataDiffs.map((m: any) => (
                      <div key={m.field} className="p-2.5 grid grid-cols-3 gap-2">
                        <span className={`font-medium ${m.changed ? 'text-[var(--cg-md)]' : 'text-[var(--cg-mu)]'}`}>
                          {m.label}
                        </span>
                        <span className="truncate">{m.leftValue}</span>
                        <span className="truncate">{m.rightValue}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {compareResult.lineDiff && (compareResult.lineDiff.sampleAdded.length > 0 || compareResult.lineDiff.sampleRemoved.length > 0) && (
                <div className="space-y-2">
                  <div className="font-semibold">{t('contracts.textDiffsTitle')}</div>
                  {compareResult.lineDiff.sampleAdded.map((ln: string, i: number) => (
                    <div key={`add-${i}`} className="p-2 rounded bg-[var(--cg-lob)] text-[var(--cg-lo)] font-mono">
                      + {ln}
                    </div>
                  ))}
                  {compareResult.lineDiff.sampleRemoved.map((ln: string, i: number) => (
                    <div key={`rem-${i}`} className="p-2 rounded bg-[var(--cg-hib)] text-[var(--cg-hi)] font-mono">
                      - {ln}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </SlideOverDrawer>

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
