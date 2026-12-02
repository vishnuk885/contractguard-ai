import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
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
import { apiRequest, downloadAuthenticatedFile } from '../services/api.ts';

const REPORT_TYPES = [
  { value: 'EXECUTIVE_SUMMARY', label: 'Executive Summary' },
  { value: 'CONTRACT_ANALYSIS', label: 'Contract Analysis Report' },
  { value: 'RISK_REGISTER', label: 'Risk Register' },
  { value: 'CLAUSE_ANALYSIS', label: 'Clause Analysis Report' },
  { value: 'OBLIGATION_REPORT', label: 'Obligation Report' },
  { value: 'MULTI_MODEL_VERIFICATION', label: 'Multi-Model Verification Report' },
  { value: 'AI_EXECUTION_REPORT', label: 'AI Execution Report' },
] as const;

export function ReportsPage() {
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const [analysisId, setAnalysisId] = useState('');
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

  const { data: reportsData, isLoading } = useQuery({
    queryKey: ['reports'],
    queryFn: () => apiRequest<{ reports: any[] }>('/reports'),
  });

  const analyses = analysesData?.analyses || [];
  const reports = reportsData?.reports || [];
  const effectiveAnalysisId = analysisId || analyses[0]?.id || '';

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

  const generateReport = async () => {
    if (!effectiveAnalysisId) {
      pushToast('error', 'No completed analysis selected.');
      return;
    }
    setGenerating(true);
    try {
      const res = await apiRequest<{ report: any }>('/reports', {
        method: 'POST',
        body: JSON.stringify({ analysisId: effectiveAnalysisId, reportType }),
      });
      setPreviewReport(res.report);
      setPreviewMode('formatted');
      await queryClient.invalidateQueries({ queryKey: ['reports'] });
      pushToast('success', `Generated ${res.report.title}`);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Report generation failed');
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
      pushToast('error', err instanceof Error ? err.message : 'Download failed');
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

  return (
    <div className="space-y-6">
      {/* Header + Generator Bar */}
      <div className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] p-5 space-y-4 shadow-xs">
        <h1 className="text-xl sm:text-2xl font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
          Reports & Exports
        </h1>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end pt-3 border-t border-[#E2E8F4] dark:border-[#1E2A4A]">
          <div>
            <label className="block text-xs font-medium text-[#5A6786] dark:text-[#96A7CC] mb-1.5">
              Source Analysis
            </label>
            <select
              value={effectiveAnalysisId}
              onChange={(e) => setAnalysisId(e.target.value)}
              className="w-full px-3 py-2 text-xs sm:text-sm rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD] focus:outline-none focus:border-[#246BFD]"
            >
              {analyses.length === 0 && <option value="">No analyses available</option>}
              {analyses.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.documentName} · {a.status}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#5A6786] dark:text-[#96A7CC] mb-1.5">
              Report Template
            </label>
            <select
              value={reportType}
              onChange={(e) => setReportType(e.target.value)}
              className="w-full px-3 py-2 text-xs sm:text-sm rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD] focus:outline-none focus:border-[#246BFD]"
            >
              {REPORT_TYPES.map((rt) => (
                <option key={rt.value} value={rt.value}>
                  {rt.label}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={generateReport}
            disabled={generating || !effectiveAnalysisId}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs sm:text-sm font-semibold rounded-lg bg-gradient-to-r from-[#246BFD] to-[#19D5E8] hover:brightness-105 disabled:opacity-50 text-white whitespace-nowrap transition-all shadow-xs"
          >
            <Plus className="w-4 h-4" />
            <span>{generating ? 'Generating...' : 'Generate Report'}</span>
          </button>
        </div>
      </div>

      {/* Reports List */}
      <div className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-[#E2E8F4] dark:border-[#1E2A4A] flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
            Generated Reports ({filteredReports.length})
          </h2>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#5A6786] dark:text-[#96A7CC] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search reports..."
                className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD] w-48 focus:outline-none focus:border-[#246BFD]"
              />
            </div>

            <select
              value={templateFilter}
              onChange={(e) => setTemplateFilter(e.target.value)}
              aria-label="Filter by report template"
              className="px-2.5 py-1.5 text-xs rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD]"
            >
              <option value="ALL">All Templates</option>
              {REPORT_TYPES.map((rt) => (
                <option key={rt.value} value={rt.value}>
                  {rt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {filteredReports.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={FileCheck2}
              title={reports.length === 0 ? 'No reports generated yet' : 'No matching reports'}
              description={
                reports.length === 0
                  ? 'Select an analysis above to export PDF, DOCX, CSV, or JSON reports.'
                  : 'Clear filters to view all reports.'
              }
            />
          </div>
        ) : (
          <div className="divide-y divide-[#E2E8F4] dark:divide-[#1E2A4A]">
            {filteredReports.map((r) => (
              <div
                key={r.id}
                className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#F5F7FC]/70 dark:hover:bg-[#15204B]/50 transition-colors"
              >
                <div className="min-w-0">
                  <button
                    type="button"
                    onClick={() => setPreviewReport(r)}
                    className="text-sm font-semibold text-[#0B1230] dark:text-[#F1F5FD] hover:text-[#246BFD] dark:hover:text-[#19D5E8] text-left transition-colors"
                  >
                    {r.title}
                  </button>
                  <div className="text-xs text-[#5A6786] dark:text-[#96A7CC] mt-0.5 tabular-nums">
                    {String(r.reportType).replace(/_/g, ' ')} · {new Date(r.createdAt).toLocaleString()}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setPreviewReport(r)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md border border-[#246BFD]/35 text-[#246BFD] dark:text-[#19D5E8] hover:bg-[#246BFD]/10 whitespace-nowrap transition-colors"
                  >
                    <Eye className="w-3 h-3" />
                    <span>Preview</span>
                  </button>
                  {(['pdf', 'docx', 'csv', 'json'] as const).map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => handleDownload(r.id, r.title, fmt)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-mono font-medium uppercase rounded-md border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD] hover:border-[#246BFD] hover:text-[#246BFD] dark:hover:text-[#19D5E8] whitespace-nowrap transition-colors"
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
        <div className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] p-5 space-y-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F4] dark:border-[#1E2A4A] pb-3">
            <div>
              <h3 className="text-base font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
                {previewReport.title}
              </h3>
              <p className="text-xs text-[#5A6786] dark:text-[#96A7CC] font-mono">
                {String(previewReport.reportType).replace(/_/g, ' ')} · Generated{' '}
                {new Date(previewReport.createdAt).toLocaleString()}
              </p>
            </div>

            <div className="flex items-center gap-2">
              <div className="flex items-center p-0.5 rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E]">
                <button
                  type="button"
                  onClick={() => setPreviewMode('formatted')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md transition-colors ${
                    previewMode === 'formatted'
                      ? 'bg-[#246BFD] text-white'
                      : 'text-[#5A6786] dark:text-[#96A7CC]'
                  }`}
                >
                  <Eye className="w-3 h-3" />
                  <span>Formatted</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewMode('raw')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md transition-colors ${
                    previewMode === 'raw'
                      ? 'bg-[#246BFD] text-white'
                      : 'text-[#5A6786] dark:text-[#96A7CC]'
                  }`}
                >
                  <Code2 className="w-3 h-3" />
                  <span>Raw JSON</span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => setPreviewReport(null)}
                aria-label="Close report preview"
                className="p-1.5 rounded-lg text-[#5A6786] hover:text-[#0B1230] dark:text-[#96A7CC] dark:hover:text-[#F1F5FD] hover:bg-[#F5F7FC] dark:hover:bg-[#15204B]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {previewMode === 'raw' ? (
            <pre className="p-4 rounded-lg bg-[#F5F7FC] dark:bg-[#070B1E] border border-[#E2E8F4] dark:border-[#1E2A4A] text-xs font-mono overflow-x-auto max-h-[480px] text-[#0B1230] dark:text-[#F1F5FD]">
              {JSON.stringify(payload, null, 2)}
            </pre>
          ) : (
            <div className="space-y-4">
              {/* Top Structured Metadata */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                {previewDocName && (
                  <div className="p-3 rounded-lg bg-[#F5F7FC] dark:bg-[#070B1E] border border-[#E2E8F4] dark:border-[#1E2A4A]">
                    <div className="text-[#5A6786] dark:text-[#96A7CC]">Document</div>
                    <div className="mt-0.5 font-semibold text-[#0B1230] dark:text-[#F1F5FD] truncate">
                      {previewDocName}
                    </div>
                  </div>
                )}
                {previewCategory && (
                  <div className="p-3 rounded-lg bg-[#F5F7FC] dark:bg-[#070B1E] border border-[#E2E8F4] dark:border-[#1E2A4A]">
                    <div className="text-[#5A6786] dark:text-[#96A7CC]">Classification</div>
                    <div className="mt-0.5 font-semibold text-[#0B1230] dark:text-[#F1F5FD] truncate">
                      {String(previewCategory).replace(/_/g, ' ')}
                    </div>
                  </div>
                )}
                {payload.riskScoring && (
                  <div className="p-3 rounded-lg bg-[#F5F7FC] dark:bg-[#070B1E] border border-[#E2E8F4] dark:border-[#1E2A4A]">
                    <div className="text-[#5A6786] dark:text-[#96A7CC]">Verified Risk Score</div>
                    <div className="mt-0.5 flex items-center gap-2 font-mono font-semibold tabular-nums text-[#0B1230] dark:text-[#F1F5FD]">
                      <span>
                        {payload.riskScoring.verifiedRiskScore !== null &&
                        payload.riskScoring.verifiedRiskScore !== undefined
                          ? `${payload.riskScoring.verifiedRiskScore}/100`
                          : 'UNAVAILABLE'}
                      </span>
                      <RiskBandBadge band={payload.riskScoring.riskBand} />
                    </div>
                  </div>
                )}
                {previewAgreement !== undefined && (
                  <div className="p-3 rounded-lg bg-[#F5F7FC] dark:bg-[#070B1E] border border-[#E2E8F4] dark:border-[#1E2A4A]">
                    <div className="text-[#5A6786] dark:text-[#96A7CC]">Model Agreement</div>
                    <div className="mt-0.5 font-mono font-semibold tabular-nums text-[#13A878] dark:text-[#13C7A5]">
                      {previewAgreement !== null ? `${previewAgreement}%` : 'N/A'}
                    </div>
                  </div>
                )}
              </div>

              {payload.legalDisclaimer && (
                <div className="p-3 rounded-lg bg-[#F5B942]/10 border border-[#F5B942]/40 text-xs text-[#C4820A] dark:text-[#FBBF24]">
                  {payload.legalDisclaimer}
                </div>
              )}

              {/* Findings if present */}
              {Array.isArray(payload.findings) && payload.findings.length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold text-[#0B1230] dark:text-[#F1F5FD]">
                    Risk Findings ({payload.findings.length})
                  </h4>
                  <div className="divide-y divide-[#E2E8F4] dark:divide-[#1E2A4A] rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A]">
                    {payload.findings.slice(0, 10).map((f: any, idx: number) => (
                      <div key={f.findingId || idx} className="p-3 text-xs space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#0B1230] dark:text-[#F1F5FD]">
                            {f.title}
                          </span>
                          {f.severity && <SeverityText severity={f.severity} />}
                        </div>
                        {f.explanation && (
                          <p className="text-[#5A6786] dark:text-[#96A7CC]">{f.explanation}</p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Clauses if present */}
              {Array.isArray(payload.clauses) && payload.clauses.length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold text-[#0B1230] dark:text-[#F1F5FD]">
                    Extracted Clauses ({payload.clauses.length})
                  </h4>
                  <div className="divide-y divide-[#E2E8F4] dark:divide-[#1E2A4A] rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A]">
                    {payload.clauses.slice(0, 8).map((c: any, idx: number) => (
                      <div key={c.clauseId || idx} className="p-3 text-xs space-y-1">
                        <div className="font-semibold text-[#0B1230] dark:text-[#F1F5FD]">
                          {c.sectionRef} · {c.title}
                        </div>
                        <p className="text-[#5A6786] dark:text-[#96A7CC]">{c.summary}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Obligations if present */}
              {Array.isArray(payload.obligations) && payload.obligations.length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold text-[#0B1230] dark:text-[#F1F5FD]">
                    Contractual Obligations ({payload.obligations.length})
                  </h4>
                  <div className="divide-y divide-[#E2E8F4] dark:divide-[#1E2A4A] rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A]">
                    {payload.obligations.slice(0, 8).map((o: any, idx: number) => (
                      <div key={o.obligationId || idx} className="p-3 text-xs space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#0B1230] dark:text-[#F1F5FD]">
                            {o.party} · {o.priority}
                          </span>
                          <span className="font-mono text-[#5A6786] dark:text-[#96A7CC]">
                            {o.dueDateOrCadence}
                          </span>
                        </div>
                        <p className="text-[#5A6786] dark:text-[#96A7CC]">{o.description}</p>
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
                      ].includes(k)
                  )
                  .slice(0, 8)
                  .map(([k, v]) => (
                    <div
                      key={k}
                      className="p-3 rounded-lg bg-[#F5F7FC] dark:bg-[#070B1E] border border-[#E2E8F4] dark:border-[#1E2A4A]"
                    >
                      <div className="text-[11px] font-mono uppercase text-[#246BFD] dark:text-[#19D5E8]">
                        {k}
                      </div>
                      <pre className="mt-1 font-mono text-[11px] text-[#0B1230] dark:text-[#F1F5FD] whitespace-pre-wrap break-words max-h-36 overflow-y-auto">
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
