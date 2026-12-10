import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  Code2,
  Download,
  Eye,
  FileCheck2,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { ContractAnalysisRecord } from '../../../shared/types.ts';
import {
  EmptyState,
  RiskBandBadge,
  SeverityText,
  TableSkeleton,
  useToast,
} from '../components/UIPrimitives.tsx';
import {
  formatCurrency,
  formatDateTime,
  formatNumber,
  translateApiError,
  translateSeverity,
  translateStatus,
} from '../i18n/formatters.ts';
import { apiRequest, downloadAuthenticatedFile } from '../services/api.ts';

const REPORT_TYPES = [
  'EXECUTIVE_SUMMARY',
  'CONTRACT_ANALYSIS',
  'RISK_REGISTER',
  'CLAUSE_ANALYSIS',
  'OBLIGATION_REPORT',
  'MULTI_MODEL_VERIFICATION',
  'AI_EXECUTION_REPORT',
  'REVIEW_DECISION_REPORT',
  'CONTRACT_COMPARISON_REPORT',
  'USAGE_COST_REPORT',
] as const;

const REPORT_TYPE_SET = new Set<string>(REPORT_TYPES);

export function ReportsPage() {
  const { t, i18n } = useTranslation();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const [analysisId, setAnalysisId] = useState('');
  const [contractIdA, setContractIdA] = useState('');
  const [contractIdB, setContractIdB] = useState('');
  const [usageContractId, setUsageContractId] = useState('');
  const [reportType, setReportType] = useState<string>('EXECUTIVE_SUMMARY');
  const [generating, setGenerating] = useState(false);
  const [previewReport, setPreviewReport] = useState<any | null>(null);
  const [previewMode, setPreviewMode] = useState<'formatted' | 'raw'>('formatted');
  const [searchQuery, setSearchQuery] = useState('');
  const [templateFilter, setTemplateFilter] = useState('ALL');

  const { data: analysesData } = useQuery({
    queryKey: ['analyses-list'],
    queryFn: () =>
      apiRequest<{ analyses: Array<ContractAnalysisRecord & { documentName: string }> }>('/analysis'),
  });

  const { data: contractsData } = useQuery({
    queryKey: ['contracts-enriched', false],
    queryFn: () => apiRequest<{ contracts: Array<{ id: string; originalName: string }> }>('/contracts'),
  });

  const { data: reportsData, isLoading } = useQuery({
    queryKey: ['reports'],
    queryFn: () => apiRequest<{ reports: any[] }>('/reports'),
  });

  const analyses = analysesData?.analyses || [];
  const contracts = contractsData?.contracts || [];
  const reports = reportsData?.reports || [];
  const effectiveAnalysisId = analysisId || analyses[0]?.id || '';
  const effectiveContractA = contractIdA || contracts[0]?.id || '';
  const effectiveContractB = contractIdB || contracts[1]?.id || contracts[0]?.id || '';

  const filteredReports = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return reports.filter((r) => {
      if (templateFilter !== 'ALL' && r.reportType !== templateFilter) return false;
      if (!q) return true;
      return (
        String(r.title || '').toLowerCase().includes(q) ||
        String(r.reportType || '').toLowerCase().includes(q)
      );
    });
  }, [reports, searchQuery, templateFilter]);

  const isComparisonType = reportType === 'CONTRACT_COMPARISON_REPORT';
  const isUsageType = reportType === 'USAGE_COST_REPORT';

  const canGenerate = isComparisonType
    ? Boolean(effectiveContractA && effectiveContractB)
    : isUsageType
      ? true
      : Boolean(effectiveAnalysisId);

  const generateReport = async () => {
    if (!canGenerate) {
      pushToast('error', t('reports.noAnalysisSelected'));
      return;
    }
    setGenerating(true);
    try {
      const bodyPayload = isComparisonType
        ? {
            reportType,
            contractIdA: effectiveContractA,
            contractIdB: effectiveContractB,
          }
        : isUsageType
          ? {
              reportType,
              ...(usageContractId ? { contractId: usageContractId } : {}),
            }
          : {
              analysisId: effectiveAnalysisId,
              reportType,
            };

      const res = await apiRequest<{ report: any }>('/reports', {
        method: 'POST',
        body: JSON.stringify(bodyPayload),
      });
      setPreviewReport(res.report);
      setPreviewMode('formatted');
      await queryClient.invalidateQueries({ queryKey: ['reports'] });
      pushToast('success', t('reports.generatedToast', { title: res.report.title }));
    } catch (err) {
      pushToast('error', translateApiError(err, t, 'reports.generateFailed'));
    } finally {
      setGenerating(false);
    }
  };

  const handleDownload = async (
    id: string,
    title: string,
    format: 'pdf' | 'docx' | 'csv' | 'json'
  ) => {
    try {
      const safeName = title.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 50);
      await downloadAuthenticatedFile(`/reports/${id}/download?format=${format}`, `${safeName}.${format}`);
    } catch (err) {
      pushToast('error', translateApiError(err, t, 'reports.downloadFailed'));
    }
  };

  if (isLoading) return <TableSkeleton rows={5} />;

  const payload = previewReport?.payload || {};
  const previewDocName = payload.documentName || payload.document?.fileName;
  const previewCategory = payload.category || payload.document?.category;
  const previewAgreement =
    payload.agreementPercentage !== undefined
      ? payload.agreementPercentage
      : payload.verification?.agreementPercentage;

  const formatTemplateLabel = (type: string) =>
    REPORT_TYPE_SET.has(type) ? t(`reports.templates.${type}`) : String(type).replace(/_/g, ' ');

  return (
    <div className="space-y-6">
      {/* Header + Generator Bar */}
      <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 space-y-4 shadow-xs">
        <h1 className="text-xl sm:text-2xl font-display font-bold text-[var(--cg-fg)]">
          {t('reports.title')}
        </h1>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end pt-3 border-t border-[var(--cg-bd)]">
          <div>
            <label className="block text-xs font-medium text-[var(--cg-mu)] mb-1.5">
              {t('reports.selectTemplate')}
            </label>
            <select
              value={reportType}
              onChange={(e) => setReportType(e.target.value)}
              className="w-full px-3 py-2 text-xs sm:text-sm rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)] focus:outline-none focus:border-[var(--cg-ac)]"
            >
              {REPORT_TYPES.map((rt) => (
                <option key={rt} value={rt}>
                  {t(`reports.templates.${rt}`)}
                </option>
              ))}
            </select>
          </div>

          {isComparisonType ? (
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-medium text-[var(--cg-mu)] mb-1.5">
                  {t('contracts.compareContractA')}
                </label>
                <select
                  value={effectiveContractA}
                  onChange={(e) => setContractIdA(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs sm:text-sm rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)]"
                >
                  {contracts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.originalName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--cg-mu)] mb-1.5">
                  {t('contracts.compareContractB')}
                </label>
                <select
                  value={effectiveContractB}
                  onChange={(e) => setContractIdB(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs sm:text-sm rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)]"
                >
                  {contracts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.originalName}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          ) : isUsageType ? (
            <div>
              <label className="block text-xs font-medium text-[var(--cg-mu)] mb-1.5">
                {t('reports.usageScopeLabel')}
              </label>
              <select
                value={usageContractId}
                onChange={(e) => setUsageContractId(e.target.value)}
                className="w-full px-3 py-2 text-xs sm:text-sm rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)] focus:outline-none focus:border-[var(--cg-ac)]"
              >
                <option value="">{t('reports.allAccessibleUsage')}</option>
                {contracts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.originalName}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div>
              <label className="block text-xs font-medium text-[var(--cg-mu)] mb-1.5">
                {t('reports.selectContract')}
              </label>
              <select
                value={effectiveAnalysisId}
                onChange={(e) => setAnalysisId(e.target.value)}
                className="w-full px-3 py-2 text-xs sm:text-sm rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)] focus:outline-none focus:border-[var(--cg-ac)]"
              >
                {analyses.length === 0 && <option value="">{t('reports.noAnalyses')}</option>}
                {analyses.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.documentName} · {translateStatus(a.status, t)}
                  </option>
                ))}
              </select>
            </div>
          )}

          <button
            type="button"
            onClick={generateReport}
            disabled={generating || !canGenerate}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs sm:text-sm font-semibold rounded-lg bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50 whitespace-nowrap transition-all shadow-xs"
          >
            <Plus className="w-4 h-4" />
            <span>{generating ? t('reports.generating') : t('reports.generateButton')}</span>
          </button>
        </div>
      </div>

      {/* Reports List */}
      <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-[var(--cg-bd)] flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-display font-bold text-[var(--cg-fg)]">
            {t('reports.savedReportsTitle', { count: formatNumber(filteredReports.length, i18n.language) })}
          </h2>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[var(--cg-mu)] absolute start-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('reports.searchPlaceholder')}
                className="ps-8 pe-3 py-1.5 text-xs rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)] w-48 focus:outline-none focus:border-[var(--cg-ac)]"
              />
            </div>

            <select
              value={templateFilter}
              onChange={(e) => setTemplateFilter(e.target.value)}
              aria-label={t('reports.filterTemplateAria')}
              className="px-2.5 py-1.5 text-xs rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)]"
            >
              <option value="ALL">{t('reports.allTemplates')}</option>
              {REPORT_TYPES.map((rt) => (
                <option key={rt} value={rt}>
                  {t(`reports.templates.${rt}`)}
                </option>
              ))}
            </select>
          </div>
        </div>

        {filteredReports.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={FileCheck2}
              title={reports.length === 0 ? t('reports.noReportsYet') : t('reports.noMatchingReports')}
              description={reports.length === 0 ? t('reports.emptyDesc') : t('reports.emptyFilteredDesc')}
            />
          </div>
        ) : (
          <div className="divide-y divide-[var(--cg-bd)]">
            {filteredReports.map((r) => (
              <div
                key={r.id}
                className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[var(--cg-bg)] transition-colors"
              >
                <div className="min-w-0">
                  <button
                    type="button"
                    onClick={() => setPreviewReport(r)}
                    className="text-sm font-semibold text-[var(--cg-fg)] hover:text-[var(--cg-ac)] text-start transition-colors"
                  >
                    {r.title}
                  </button>
                  <div className="text-xs text-[var(--cg-mu)] mt-0.5 tabular-nums">
                    {formatTemplateLabel(r.reportType)} · {formatDateTime(r.createdAt, i18n.language)}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setPreviewReport(r)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md border border-[var(--cg-ac)]/35 text-[var(--cg-ac)] hover:bg-[var(--cg-ac)]/10 whitespace-nowrap transition-colors"
                  >
                    <Eye className="w-3 h-3" />
                    <span>{t('reports.previewBtn')}</span>
                  </button>
                  {(['pdf', 'docx', 'csv', 'json'] as const).map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => handleDownload(r.id, r.title, fmt)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-mono font-medium uppercase rounded-md border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)] hover:border-[var(--cg-ac)] hover:text-[var(--cg-ac)] whitespace-nowrap transition-colors"
                    >
                      <Download className="w-3 h-3" />
                      <span>{fmt}</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Report Preview */}
      {previewReport && (
        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 space-y-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--cg-bd)] pb-3">
            <div>
              <h3 className="text-base font-display font-bold text-[var(--cg-fg)]">
                {previewReport.title}
              </h3>
              <p className="text-xs text-[var(--cg-mu)] font-mono">
                {formatTemplateLabel(previewReport.reportType)} · {t('reports.generatedPrefix')}{' '}
                {formatDateTime(previewReport.createdAt, i18n.language)}
              </p>
            </div>

            <div className="flex items-center gap-2">
              <div className="flex items-center p-0.5 rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)]">
                <button
                  type="button"
                  onClick={() => setPreviewMode('formatted')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md transition-colors ${
 previewMode === 'formatted'
 ? 'bg-[var(--cg-ac)] text-[var(--cg-acfg)]'
 : 'text-[var(--cg-mu)]'
 }`}
                >
                  <Eye className="w-3 h-3" />
                  <span>{t('reports.formattedTab')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewMode('raw')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md transition-colors ${
 previewMode === 'raw'
 ? 'bg-[var(--cg-ac)] text-[var(--cg-acfg)]'
 : 'text-[var(--cg-mu)]'
 }`}
                >
                  <Code2 className="w-3 h-3" />
                  <span>{t('reports.rawJsonTab')}</span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => setPreviewReport(null)}
                aria-label={t('reports.closePreview')}
                className="p-1.5 rounded-lg text-[var(--cg-mu)] hover:text-[var(--cg-fg)] hover:bg-[var(--cg-bg)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {previewMode === 'raw' ? (
            <pre className="p-4 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)] text-xs font-mono overflow-x-auto max-h-[480px] text-[var(--cg-fg)]">
              {JSON.stringify(payload, null, 2)}
            </pre>
          ) : (
            <div className="space-y-4">
              {/* Top Structured Metadata */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                {previewDocName && (
                  <div className="p-3 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)]">
                    <div className="text-[var(--cg-mu)]">{t('reports.documentCol')}</div>
                    <div className="mt-0.5 font-semibold text-[var(--cg-fg)] truncate">
                      {previewDocName}
                    </div>
                  </div>
                )}
                {previewCategory && (
                  <div className="p-3 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)]">
                    <div className="text-[var(--cg-mu)]">{t('reports.classificationCol')}</div>
                    <div className="mt-0.5 font-semibold text-[var(--cg-fg)] truncate">
                      {String(previewCategory).replace(/_/g, ' ')}
                    </div>
                  </div>
                )}
                {payload.riskScoring && (
                  <div className="p-3 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)]">
                    <div className="text-[var(--cg-mu)]">{t('reports.verifiedRiskScoreCol')}</div>
                    <div className="mt-0.5 flex items-center gap-2 font-mono font-semibold tabular-nums text-[var(--cg-fg)]">
                      <span>
                        {payload.riskScoring.verifiedRiskScore !== null &&
                        payload.riskScoring.verifiedRiskScore !== undefined
                          ? `${formatNumber(payload.riskScoring.verifiedRiskScore, i18n.language)}/100`
                          : t('common.unavailable')}
                      </span>
                      <RiskBandBadge band={payload.riskScoring.riskBand} />
                    </div>
                  </div>
                )}
                {previewAgreement !== undefined && (
                  <div className="p-3 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)]">
                    <div className="text-[var(--cg-mu)]">{t('reports.modelAgreementCol')}</div>
                    <div className="mt-0.5 font-mono font-semibold tabular-nums text-[var(--cg-lo)]">
                      {previewAgreement !== null
                        ? `${formatNumber(previewAgreement, i18n.language)}%`
                        : t('common.na')}
                    </div>
                  </div>
                )}
              </div>

              {payload.legalDisclaimer && (
                <div className="p-3 rounded-lg bg-[var(--cg-mdb)] border border-[var(--cg-md)]/40 text-xs text-[var(--cg-md)]">
                  {payload.legalDisclaimer}
                </div>
              )}

              {/* Comparison Summary if CONTRACT_COMPARISON_REPORT */}
              {payload.comparison && (
                <div className="space-y-2 text-xs">
                  <h4 className="font-semibold text-[var(--cg-fg)]">
                    {t('reports.comparisonSummaryTitle')}
                  </h4>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono tabular-nums">
                    <div className="p-3 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)]">
                      <div className="text-[var(--cg-mu)]">{t('contracts.similarityLabel')}</div>
                      <div className="font-bold text-[var(--cg-ac)]">
                        {payload.comparison.summary?.textSimilarityPercent ?? 0}%
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)]">
                      <div className="text-[var(--cg-mu)]">{t('contracts.wordDeltaLabel')}</div>
                      <div className="font-bold">{payload.comparison.summary?.wordCountDelta ?? 0}</div>
                    </div>
                    <div className="p-3 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)]">
                      <div className="text-[var(--cg-mu)]">{t('contracts.clausesDiffLabel')}</div>
                      <div className="font-bold">
                        +{payload.comparison.summary?.addedClausesCount ?? 0} / -
                        {payload.comparison.summary?.removedClausesCount ?? 0}
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)]">
                      <div className="text-[var(--cg-mu)]">{t('contracts.findingsDiffLabel')}</div>
                      <div className="font-bold">
                        +{payload.comparison.summary?.addedFindingsCount ?? 0} / -
                        {payload.comparison.summary?.resolvedFindingsCount ?? 0}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Usage Cost Summary if USAGE_COST_REPORT */}
              {(payload.usageSummary || payload.totals) && (
                <div className="space-y-2 text-xs">
                  <h4 className="font-semibold text-[var(--cg-fg)]">
                    {t('reports.usageSummaryTitle')}
                  </h4>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono tabular-nums">
                    <div className="p-3 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)]">
                      <div className="text-[var(--cg-mu)]">{t('usage.reportedTotalTokens')}</div>
                      <div className="font-bold">
                        {formatNumber((payload.usageSummary || payload.totals)?.totalTokens ?? 0, i18n.language)}
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)]">
                      <div className="text-[var(--cg-mu)]">{t('usage.colCostUsd')}</div>
                      <div className="font-bold">
                        {formatCurrency((payload.usageSummary || payload.totals)?.reportedCostUsd ?? 0, i18n.language, 'USD', 4)}
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)]">
                      <div className="text-[var(--cg-mu)]">{t('usage.colCostInr')}</div>
                      <div className="font-bold">
                        {formatCurrency((payload.usageSummary || payload.totals)?.totalCostInr ?? 0, i18n.language, 'INR', 2)}
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)]">
                      <div className="text-[var(--cg-mu)]">{t('usage.logicalRequestsLabel')}</div>
                      <div className="font-bold">
                        {formatNumber((payload.usageSummary || payload.totals)?.totalRequests ?? 0, i18n.language)}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Human Review Decisions if REVIEW_DECISION_REPORT */}
              {Array.isArray(payload.humanReviewDecisions) && payload.humanReviewDecisions.length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold text-[var(--cg-fg)]">
                    {t('reports.reviewDecisionsTitle')} ({payload.humanReviewDecisions.length})
                  </h4>
                  <div className="divide-y divide-[var(--cg-bd)] rounded-lg border border-[var(--cg-bd)]">
                    {payload.humanReviewDecisions.map((rv: any, idx: number) => (
                      <div key={rv.id || idx} className="p-3 text-xs space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[var(--cg-fg)]">
                            {rv.reviewerName} · {translateStatus(rv.decision, t)}
                          </span>
                          <span className="font-mono text-[var(--cg-mu)]">
                            {rv.previousSeverity} → {rv.newSeverity}
                          </span>
                        </div>
                        {rv.justification && (
                          <p className="text-[var(--cg-mu)]">{rv.justification}</p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Findings if present */}
              {Array.isArray(payload.findings) && payload.findings.length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold text-[var(--cg-fg)]">
                    {t('reports.riskFindingsCount', {
                      count: formatNumber(payload.findings.length, i18n.language),
                    })}
                  </h4>
                  <div className="divide-y divide-[var(--cg-bd)] rounded-lg border border-[var(--cg-bd)]">
                    {payload.findings.slice(0, 10).map((f: any, idx: number) => (
                      <div key={f.findingId || idx} className="p-3 text-xs space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[var(--cg-fg)]">
                            {f.title}
                          </span>
                          {f.severity && <SeverityText severity={f.severity} />}
                        </div>
                        {f.explanation && (
                          <p className="text-[var(--cg-mu)]">{f.explanation}</p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Clauses if present */}
              {Array.isArray(payload.clauses) && payload.clauses.length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold text-[var(--cg-fg)]">
                    {t('reports.extractedClausesCount', {
                      count: formatNumber(payload.clauses.length, i18n.language),
                    })}
                  </h4>
                  <div className="divide-y divide-[var(--cg-bd)] rounded-lg border border-[var(--cg-bd)]">
                    {payload.clauses.slice(0, 8).map((c: any, idx: number) => (
                      <div key={c.clauseId || idx} className="p-3 text-xs space-y-1">
                        <div className="font-semibold text-[var(--cg-fg)]">
                          {c.sectionRef} · {c.title}
                        </div>
                        <p className="text-[var(--cg-mu)]">{c.summary}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Obligations if present */}
              {Array.isArray(payload.obligations) && payload.obligations.length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold text-[var(--cg-fg)]">
                    {t('reports.obligationsCount', {
                      count: formatNumber(payload.obligations.length, i18n.language),
                    })}
                  </h4>
                  <div className="divide-y divide-[var(--cg-bd)] rounded-lg border border-[var(--cg-bd)]">
                    {payload.obligations.slice(0, 8).map((o: any, idx: number) => (
                      <div key={o.obligationId || idx} className="p-3 text-xs space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[var(--cg-fg)]">
                            {o.party} · {translateSeverity(o.priority, t)}
                          </span>
                          <span className="font-mono text-[var(--cg-mu)]">
                            {o.dueDateOrCadence}
                          </span>
                        </div>
                        <p className="text-[var(--cg-mu)]">{o.description}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Fallback clean key/value overview */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                {Object.entries(payload)
                  .filter(
                    ([k]) =>
                      ![
                        'documentName',
                        'category',
                        'riskScoring',
                        'agreementPercentage',
                        'legalDisclaimer',
                        'findings',
                        'clauses',
                        'obligations',
                        'comparison',
                        'usageSummary',
                        'totals',
                        'humanReviewDecisions',
                      ].includes(k)
                  )
                  .slice(0, 8)
                  .map(([k, v]) => (
                    <div
                      key={k}
                      className="p-3 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)]"
                    >
                      <div className="text-[11px] font-mono uppercase text-[var(--cg-ac)]">
                        {k}
                      </div>
                      <pre className="mt-1 font-mono text-[11px] text-[var(--cg-fg)] whitespace-pre-wrap break-words max-h-36 overflow-y-auto">
                        {typeof v === 'string' ? v : JSON.stringify(v, null, 2)}
                      </pre>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
