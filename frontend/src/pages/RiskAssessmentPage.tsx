import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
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
import { formatNumber, translateSeverity, translateStatus } from '../i18n/formatters.ts';
import { apiRequest } from '../services/api.ts';

export function RiskAssessmentPage() {
  const { t, i18n } = useTranslation();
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
        title={t('risks.emptyTitle')}
        description={t('risks.emptyDesc')}
        actionLabel={t('contracts.uploadNew')}
        onAction={() => navigate('/upload')}
      />
    );
  }

  const categoryLabels: Record<string, string> = {
    ALL: t('risks.catAll'),
    'Legal Risk': t('risks.catLegal'),
    'Financial Risk': t('risks.catFinancial'),
    'Operational Risk': t('risks.catOperational'),
    'Compliance Risk': t('risks.catCompliance'),
    'Privacy Risk': t('risks.catPrivacy'),
    'Contractual Risk': t('risks.catContractual'),
  };

  const current = analyses.find((a) => a.id === selectedId) || analyses[0];
  const categoryData = Object.entries(current.riskScoring.categoryScores).map(([category, score]) => ({
    category: categoryLabels[category] || category.replace(' Risk', ''),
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
    ? '#8E938D'
    : current.riskScoring.riskBand === 'CRITICAL'
      ? '#E07A70'
      : current.riskScoring.riskBand === 'HIGH'
        ? '#E07A70'
        : current.riskScoring.riskBand === 'MEDIUM'
          ? '#D9A94E'
          : '#6FB88C';

  return (
    <div className="space-y-6">
      <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-4 flex flex-wrap items-center justify-between gap-4 shadow-xs">
        <div className="flex items-center gap-3">
          <span className="text-xs font-medium text-[var(--cg-mu)]">
            {t('risks.contractLabel')}
          </span>
          <select
            value={current.id}
            onChange={(e) => {
              setSelectedId(e.target.value);
              navigate(`/risks/${e.target.value}`);
            }}
            className="px-3 py-1.5 text-sm rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)]"
          >
            {analyses.map((a) => (
              <option key={a.id} value={a.id}>
                {a.documentName} ·{' '}
                {a.riskScoring.verifiedRiskScore !== null && a.riskScoring.verifiedRiskScore !== undefined
                  ? `${formatNumber(a.riskScoring.verifiedRiskScore, i18n.language)}/100`
                  : translateStatus('UNAVAILABLE', t)}{' '}
                ({translateSeverity(a.riskScoring.riskBand, t)})
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={() => navigate(`/analysis/${current.id}`)}
          className="text-xs font-semibold text-[var(--cg-ac)] hover:underline"
        >
          {t('risks.openWorkspace')}
        </button>
      </div>

      {/* Deterministic Score Dial & Category Chart */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-6 space-y-4 shadow-xs">
          <div className="text-xs font-medium text-[var(--cg-mu)]">
            {t('risks.deterministicScore')}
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
                  className="text-[var(--cg-bd)]"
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
                <div className="text-xl font-bold font-mono tabular-nums text-[var(--cg-fg)]">
                  {hasEvaluatedScore ? formatNumber(scorePct, i18n.language) : t('common.na')}
                </div>
                <div className="text-[10px] font-mono text-[var(--cg-mu)]">
                  {translateSeverity(current.riskScoring.riskBand, t)}
                </div>
              </div>
            </div>

            <div className="text-xs text-[var(--cg-mu)] space-y-1.5">
              <p className="leading-relaxed">{current.riskScoring.formulaDescription}</p>
              <div className="font-mono tabular-nums">
                {t('risks.excludedRawSummary', {
                  excluded: formatNumber(current.riskScoring.excludedFindingCount, i18n.language),
                  raw:
                    current.riskScoring.unverifiedRiskScore !== null &&
                    current.riskScoring.unverifiedRiskScore !== undefined
                      ? `${formatNumber(current.riskScoring.unverifiedRiskScore, i18n.language)}/100`
                      : translateStatus('UNAVAILABLE', t),
                })}
              </div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-2 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-6 shadow-xs">
          <h2 className="text-sm font-display font-bold text-[var(--cg-fg)] mb-4">
            {t('risks.exposureByCategory')}
          </h2>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={categoryData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#303432" strokeOpacity={0.5} vertical={false} />
                <XAxis dataKey="category" tick={{ fontSize: 12, fill: '#8E938D' }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 12, fill: '#8E938D' }} />
                <Tooltip />
                <Bar dataKey="score" fill="#C2A15F" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Category Filter & Findings */}
      <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-[var(--cg-bd)] flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-display font-bold text-[var(--cg-fg)]">
            {t('risks.findingsCountTitle', { count: filteredFindings.length })}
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
 ? 'bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50'
 : 'text-[var(--cg-mu)] hover:bg-[var(--cg-bg)]'
 }`}
              >
                {categoryLabels[cat] || cat.replace(' Risk', '')}
              </button>
            ))}
          </div>
        </div>

        <div className="divide-y divide-[var(--cg-bd)]">
          {filteredFindings.length === 0 ? (
            <div className="p-6 text-sm text-[var(--cg-mu)]">{t('risks.noFindingsCategory')}</div>
          ) : (
            filteredFindings.map((f) => (
              <div key={f.findingId} className="p-5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs">
                    <SeverityText severity={f.severity} />
                    <span className="text-[var(--cg-mu)]">·</span>
                    <span>{categoryLabels[f.category] || f.category}</span>
                    <span className="text-[var(--cg-mu)]">·</span>
                    <span className="font-mono text-[var(--cg-mu)]">{f.clauseReference}</span>
                  </div>
                  <VerificationText status={f.verificationStatus} />
                </div>
                <h3 className="text-sm font-semibold text-[var(--cg-fg)]">{f.title}</h3>
                <p className="text-xs text-[var(--cg-mu)]">{f.explanation}</p>
                <p className="text-xs italic text-[var(--cg-fg)]">
                  {t('risks.evidencePrefix')}: &ldquo;{f.sourceQuote}&rdquo;
                </p>
                <p className="text-xs text-[var(--cg-fg)]">
                  <strong>{t('workspace.recommendation')}:</strong> {f.recommendation}
                </p>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Missing Clauses */}
      <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-[var(--cg-bd)]">
          <h2 className="text-sm font-display font-bold text-[var(--cg-fg)]">
            {t('risks.missingClausesTitle', { count: current.missingClauses.length })}
          </h2>
        </div>
        {current.missingClauses.length === 0 ? (
          <div className="p-5 text-xs text-[var(--cg-mu)]">{t('risks.noMissingClauses')}</div>
        ) : (
          <div className="divide-y divide-[var(--cg-bd)]">
            {current.missingClauses.map((mc, idx) => (
              <div key={idx} className="p-5 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-[var(--cg-fg)]">
                    {mc.clauseName}
                  </span>
                  <span className="text-xs font-mono font-semibold text-[var(--cg-md)]">
                    {translateSeverity(mc.importance, t)}
                  </span>
                </div>
                <p className="text-xs text-[var(--cg-mu)]">{mc.rationale}</p>
                <p className="text-xs font-mono text-[var(--cg-fg)] bg-[var(--cg-bg)] p-2.5 rounded border border-[var(--cg-bd)]">
                  {t('risks.suggestedLanguagePrefix')}: {mc.suggestedLanguage}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
