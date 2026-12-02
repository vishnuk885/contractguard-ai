import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ContractAnalysisRecord } from '../../../shared/types.ts';
import {
  EmptyState,
  SeverityText,
  TableSkeleton,
  VerificationText,
} from '../components/UIPrimitives.tsx';
import { apiRequest } from '../services/api.ts';

export function RiskAssessmentPage() {
  const { analysisId } = useParams();
  const navigate = useNavigate();
  const [selectedId, setSelectedId] = useState(analysisId || '');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');

  const { data: listData, isLoading } = useQuery({
    queryKey: ['analyses-list'],
    queryFn: () =>
      apiRequest<{ analyses: Array<ContractAnalysisRecord & { documentName: string }> }>('/analysis'),
  });

  useEffect(() => {
    if (analysisId) setSelectedId(analysisId);
    else if (!selectedId && listData?.analyses.length) setSelectedId(listData.analyses[0].id);
  }, [analysisId, listData, selectedId]);

  if (isLoading) return <TableSkeleton rows={5} />;

  const analyses = listData?.analyses || [];
  if (analyses.length === 0) {
    return (
      <EmptyState
        icon={AlertTriangle}
        title="No risk assessments yet"
        description="Analyze a contract to view risk scores and findings."
        actionLabel="Upload Contract"
        onAction={() => navigate('/upload')}
      />
    );
  }

  const current = analyses.find((a) => a.id === selectedId) || analyses[0];
  const categoryData = Object.entries(current.riskScoring.categoryScores).map(([category, score]) => ({
    category: category.replace(' Risk', ''),
    score,
  }));

  const filteredFindings =
    categoryFilter === 'ALL'
      ? current.findings
      : current.findings.filter((f) => f.category === categoryFilter);

  const hasEvaluatedScore =
    current.riskScoring.verifiedRiskScore !== null &&
    current.riskScoring.verifiedRiskScore !== undefined;
  const scorePct = hasEvaluatedScore
    ? Math.min(100, Math.max(0, current.riskScoring.verifiedRiskScore as number))
    : 0;
  const dialStroke = !hasEvaluatedScore
    ? '#5A6786'
    : current.riskScoring.riskBand === 'CRITICAL'
      ? '#E5484D'
      : current.riskScoring.riskBand === 'HIGH'
        ? '#F97316'
        : current.riskScoring.riskBand === 'MEDIUM'
          ? '#F5B942'
          : '#13A878';

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] p-4 flex flex-wrap items-center justify-between gap-4 shadow-xs">
        <div className="flex items-center gap-3">
          <span className="text-xs font-medium text-[#5A6786] dark:text-[#96A7CC]">Contract</span>
          <select
            value={current.id}
            onChange={(e) => {
              setSelectedId(e.target.value);
              navigate(`/risks/${e.target.value}`);
            }}
            className="px-3 py-1.5 text-sm rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD]"
          >
            {analyses.map((a) => (
              <option key={a.id} value={a.id}>
                {a.documentName} ·{' '}
                {a.riskScoring.verifiedRiskScore !== null && a.riskScoring.verifiedRiskScore !== undefined
                  ? `${a.riskScoring.verifiedRiskScore}/100`
                  : 'UNAVAILABLE'}{' '}
                ({a.riskScoring.riskBand.replace(/_/g, ' ')})
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={() => navigate(`/analysis/${current.id}`)}
          className="text-xs font-semibold text-[#246BFD] dark:text-[#19D5E8] hover:underline"
        >
          Open Document Workspace
        </button>
      </div>

      {/* Deterministic Score Dial & Category Chart */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] p-6 space-y-4 shadow-xs">
          <div className="text-xs font-medium text-[#5A6786] dark:text-[#96A7CC]">
            Deterministic Verified Risk Score
          </div>

          <div className="flex items-center gap-5">
            <div className="relative w-24 h-24 flex items-center justify-center shrink-0">
              <svg width="96" height="96" viewBox="0 0 96 96" className="-rotate-90">
                <circle
                  cx="48"
                  cy="48"
                  r="40"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="8"
                  className="text-[#E2E8F4] dark:text-[#1E2A4A]"
                />
                <circle
                  cx="48"
                  cy="48"
                  r="40"
                  fill="none"
                  stroke={dialStroke}
                  strokeWidth="8"
                  strokeLinecap="round"
                  strokeDasharray={251.2}
                  strokeDashoffset={251.2 - (251.2 * scorePct) / 100}
                  className="transition-all duration-500"
                />
              </svg>
              <div className="absolute text-center">
                <div className="text-xl font-bold font-mono tabular-nums text-[#0B1230] dark:text-[#F1F5FD]">
                  {hasEvaluatedScore ? scorePct : 'N/A'}
                </div>
                <div className="text-[10px] font-mono text-[#5A6786] dark:text-[#96A7CC]">
                  {current.riskScoring.riskBand.replace(/_/g, ' ')}
                </div>
              </div>
            </div>

            <div className="text-xs text-[#5A6786] dark:text-[#96A7CC] space-y-1.5">
              <p className="leading-relaxed">{current.riskScoring.formulaDescription}</p>
              <div className="font-mono tabular-nums">
                Excluded unverified: {current.riskScoring.excludedFindingCount} · Raw score:{' '}
                {current.riskScoring.unverifiedRiskScore !== null &&
                current.riskScoring.unverifiedRiskScore !== undefined
                  ? `${current.riskScoring.unverifiedRiskScore}/100`
                  : 'UNAVAILABLE'}
              </div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-2 rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] p-6 shadow-xs">
          <h2 className="text-sm font-display font-bold text-[#0B1230] dark:text-[#F1F5FD] mb-4">
            Risk Exposure by Category
          </h2>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={categoryData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F4" strokeOpacity={0.5} vertical={false} />
                <XAxis dataKey="category" tick={{ fontSize: 12, fill: '#5A6786' }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 12, fill: '#5A6786' }} />
                <Tooltip />
                <Bar dataKey="score" fill="#246BFD" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Category Filter & Findings */}
      <div className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-[#E2E8F4] dark:border-[#1E2A4A] flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
            Risk Findings ({filteredFindings.length})
          </h2>
          <div className="flex flex-wrap items-center gap-1">
            {[
              'ALL',
              'Legal Risk',
              'Financial Risk',
              'Operational Risk',
              'Compliance Risk',
              'Privacy Risk',
              'Contractual Risk',
            ].map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={`px-2.5 py-1 text-xs rounded-md font-medium transition-colors whitespace-nowrap ${
                  categoryFilter === cat
                    ? 'bg-gradient-to-r from-[#246BFD] to-[#19D5E8] text-white'
                    : 'text-[#5A6786] dark:text-[#96A7CC] hover:bg-[#F5F7FC] dark:hover:bg-[#15204B]'
                }`}
              >
                {cat === 'ALL' ? 'All' : cat.replace(' Risk', '')}
              </button>
            ))}
          </div>
        </div>

        <div className="divide-y divide-[#E2E8F4] dark:divide-[#1E2A4A]">
          {filteredFindings.length === 0 ? (
            <div className="p-6 text-sm text-[#5A6786]">No findings in this category.</div>
          ) : (
            filteredFindings.map((f) => (
              <div key={f.findingId} className="p-5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs">
                    <SeverityText severity={f.severity} />
                    <span className="text-[#5A6786]">·</span>
                    <span>{f.category}</span>
                    <span className="text-[#5A6786]">·</span>
                    <span className="font-mono text-[#5A6786] dark:text-[#96A7CC]">{f.clauseReference}</span>
                  </div>
                  <VerificationText status={f.verificationStatus} />
                </div>
                <h3 className="text-sm font-semibold text-[#0B1230] dark:text-[#F1F5FD]">{f.title}</h3>
                <p className="text-xs text-[#5A6786] dark:text-[#96A7CC]">{f.explanation}</p>
                <p className="text-xs italic text-[#0B1230] dark:text-[#F1F5FD]">
                  Evidence: &ldquo;{f.sourceQuote}&rdquo;
                </p>
                <p className="text-xs text-[#0B1230] dark:text-[#F1F5FD]">
                  <strong>Recommendation:</strong> {f.recommendation}
                </p>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Missing Clauses */}
      <div className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-[#E2E8F4] dark:border-[#1E2A4A]">
          <h2 className="text-sm font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
            Missing Protective Clauses ({current.missingClauses.length})
          </h2>
        </div>
        {current.missingClauses.length === 0 ? (
          <div className="p-5 text-xs text-[#5A6786]">No missing protective clauses flagged.</div>
        ) : (
          <div className="divide-y divide-[#E2E8F4] dark:divide-[#1E2A4A]">
            {current.missingClauses.map((mc, idx) => (
              <div key={idx} className="p-5 space-y-1.5">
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
                  Suggested Language: {mc.suggestedLanguage}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
