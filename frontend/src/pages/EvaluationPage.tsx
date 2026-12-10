import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  CheckCircle2,
  Download,
  FlaskConical,
  MinusCircle,
  Play,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import { EvaluationScenarioResult } from '../../../shared/types.ts';
import { EmptyState, PageHeader, TableSkeleton, useToast } from '../components/UIPrimitives.tsx';
import { formatDateTime, formatNumber, translateApiError } from '../i18n/formatters.ts';
import { apiRequest } from '../services/api.ts';

interface EvaluationRun {
  id: string;
  runByUserId: string;
  scenarios: EvaluationScenarioResult[];
  summary: {
    total: number;
    passed: number;
    failed: number;
    notRun: number;
  };
  createdAt: string;
}

type StatusFilter = 'ALL' | 'PASS' | 'FAIL' | 'NOT RUN';

function ScenarioStatusLabel({ status }: { status: EvaluationScenarioResult['status'] }) {
  const { t } = useTranslation();
  if (status === 'PASS') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-mono font-semibold text-[var(--cg-lo)]">
        <CheckCircle2 className="w-3.5 h-3.5" />
        <span>{t('statuses.PASS')}</span>
      </span>
    );
  }
  if (status === 'FAIL') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-mono font-semibold text-[var(--cg-hi)]">
        <XCircle className="w-3.5 h-3.5" />
        <span>{t('statuses.FAIL')}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-mono font-semibold text-[var(--cg-md)]">
      <MinusCircle className="w-3.5 h-3.5" />
      <span>{t('statuses.NOT_RUN')}</span>
    </span>
  );
}

export function EvaluationPage() {
  const { t, i18n } = useTranslation();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const [running, setRunning] = useState(false);
  const [runningScenario, setRunningScenario] = useState<number | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');

  const { data, isLoading } = useQuery({
    queryKey: ['evaluation-runs'],
    queryFn: () => apiRequest<{ runs: EvaluationRun[] }>('/evaluation'),
  });

  const runSuite = async (scenarioNumbers?: number[]) => {
    setRunning(true);
    setRunningScenario(scenarioNumbers?.length === 1 ? scenarioNumbers[0] : null);
    try {
      const res = await apiRequest<{ run: EvaluationRun }>('/evaluation/run', {
        method: 'POST',
        body: JSON.stringify({ scenarioNumbers }),
      });
      setSelectedRunId(res.run.id);
      await queryClient.invalidateQueries({ queryKey: ['evaluation-runs'] });
      pushToast(
        'info',
        t('evaluation.suiteCompletedToast', {
          passed: formatNumber(res.run.summary.passed, i18n.language),
          failed: formatNumber(res.run.summary.failed, i18n.language),
          notRun: formatNumber(res.run.summary.notRun, i18n.language),
        })
      );
    } catch (err) {
      pushToast('error', translateApiError(err, t, 'evaluation.suiteFailedToast'));
    } finally {
      setRunning(false);
      setRunningScenario(null);
    }
  };

  const runs = data?.runs || [];
  const activeRun = runs.find((r) => r.id === selectedRunId) || runs[0];

  const filteredScenarios = useMemo(() => {
    if (!activeRun) return [];
    if (statusFilter === 'ALL') return activeRun.scenarios;
    return activeRun.scenarios.filter((s) => s.status === statusFilter);
  }, [activeRun, statusFilter]);

  const exportRunJson = () => {
    if (!activeRun) return;
    const blob = new Blob([JSON.stringify(activeRun, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `contractguard-eval-${activeRun.id.slice(0, 8)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (isLoading) return <TableSkeleton rows={6} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('evaluation.title')}
        actions={
          <>
            {runs.length > 0 && (
              <select
                value={activeRun?.id || ''}
                onChange={(e) => setSelectedRunId(e.target.value)}
                aria-label={t('evaluation.selectRun')}
                className="px-3 py-2 text-xs rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)]"
              >
                {runs.map((r) => (
                  <option key={r.id} value={r.id}>
                    {t('evaluation.runOptionSummary', {
                      date: formatDateTime(r.createdAt, i18n.language),
                      passed: formatNumber(r.summary.passed, i18n.language),
                      total: formatNumber(r.summary.total, i18n.language),
                    })}
                  </option>
                ))}
              </select>
            )}
            {activeRun && (
              <button
                type="button"
                onClick={exportRunJson}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)] hover:bg-[var(--cg-bg)] whitespace-nowrap transition-colors"
              >
                <Download className="w-3.5 h-3.5 text-[var(--cg-ac)]" />
                <span>{t('common.exportJson')}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => runSuite()}
              disabled={running}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50 whitespace-nowrap transition-all shadow-xs"
            >
              {running && runningScenario === null ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              <span>{running && runningScenario === null ? t('evaluation.runningAll') : t('evaluation.runAll')}</span>
            </button>
          </>
        }
      />

      {!activeRun ? (
        <EmptyState
          icon={FlaskConical}
          title={t('evaluation.emptyTitle')}
          description={t('evaluation.emptyDesc')}
          actionLabel={t('evaluation.runSuiteBtn')}
          onAction={() => runSuite()}
        />
      ) : (
        <div className="space-y-5">
          {/* KPI Summary */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            {[
              [t('evaluation.totalScenarios'), activeRun.summary.total, 'text-[var(--cg-fg)]', 'border-[var(--cg-ac)]/30'],
              [t('evaluation.passedCount'), activeRun.summary.passed, 'text-[var(--cg-lo)]', 'border-[var(--cg-lo)]/35'],
              [t('evaluation.failedCount'), activeRun.summary.failed, 'text-[var(--cg-hi)]', 'border-[var(--cg-hi)]/35'],
              [t('evaluation.notRunBlocked'), activeRun.summary.notRun, 'text-[var(--cg-md)]', 'border-[var(--cg-md)]/40'],
            ].map(([label, val, cls, borderCls]) => (
              <div
                key={String(label)}
                className={`rounded-[var(--cg-radius)] border ${borderCls} bg-[var(--cg-bg2)] p-4 shadow-xs`}
              >
                <div className="text-xs font-medium text-[var(--cg-mu)]">{label}</div>
                <div className={`mt-1.5 text-2xl font-display font-bold tabular-nums ${cls}`}>
                  {formatNumber(Number(val), i18n.language)}
                </div>
              </div>
            ))}
          </div>

          {/* Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 p-1 rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg2)]">
              {(['ALL', 'PASS', 'FAIL', 'NOT RUN'] as StatusFilter[]).map((tab) => {
                const label =
                  tab === 'ALL'
                    ? t('evaluation.filterAll')
                    : tab === 'PASS'
                      ? t('evaluation.filterPass')
                      : tab === 'FAIL'
                        ? t('evaluation.filterFail')
                        : t('evaluation.filterNotRun');
                return (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setStatusFilter(tab)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
 statusFilter === tab
 ? 'bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50'
 : 'text-[var(--cg-mu)] hover:text-[var(--cg-fg)]'
 }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
            <span className="text-xs font-mono text-[var(--cg-mu)] tabular-nums">
              {t('evaluation.showingCount', {
                shown: formatNumber(filteredScenarios.length, i18n.language),
                total: formatNumber(activeRun.scenarios.length, i18n.language),
              })}
            </span>
          </div>

          {/* Scenario Cards */}
          <div className="space-y-3.5">
            {filteredScenarios.map((s) => (
              <div
                key={s.scenarioKey}
                className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 space-y-3.5 shadow-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-mono font-semibold text-[var(--cg-ac)] tabular-nums">
                        #{String(s.scenarioNumber).padStart(2, '0')}
                      </span>
                      <h3 className="text-sm font-display font-bold text-[var(--cg-fg)]">
                        {s.title}
                      </h3>
                    </div>
                    <p className="mt-0.5 text-xs text-[var(--cg-mu)]">
                      {s.description}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <ScenarioStatusLabel status={s.status} />
                    <button
                      type="button"
                      onClick={() => runSuite([s.scenarioNumber])}
                      disabled={running}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)] hover:bg-[var(--cg-bg)] disabled:opacity-50 whitespace-nowrap transition-colors"
                    >
                      <RefreshCw
                        className={`w-3 h-3 text-[var(--cg-ac)] ${runningScenario === s.scenarioNumber ? 'animate-spin' : ''}`}
                      />
                      <span>{t('evaluation.rerunBtn')}</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  <div className="p-3.5 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)]">
                    <div className="font-semibold text-[var(--cg-fg)] mb-1">
                      {t('evaluation.exactInputExpected')}
                    </div>
                    <p className="font-mono text-[11px] text-[var(--cg-mu)] break-words">
                      {s.exactInput}
                    </p>
                    <p className="mt-1.5 text-[var(--cg-mu)]">
                      {t('evaluation.expectedPrefix', { text: s.expectedBehavior })}
                    </p>
                  </div>

                  <div className="p-3.5 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)]">
                    <div className="font-semibold text-[var(--cg-fg)] mb-1">
                      {t('evaluation.actualOutputExplanation')}
                    </div>
                    <p className="font-mono text-[11px] text-[var(--cg-mu)] break-words">
                      {s.actualOutput}
                    </p>
                    <p className="mt-1.5 text-[var(--cg-fg)]">{s.explanation}</p>
                  </div>
                </div>

                <div className="text-[11px] font-mono text-[var(--cg-mu)] flex flex-wrap gap-x-5 gap-y-1 tabular-nums">
                  <span>{t('evaluation.providerPrefix', { value: s.provider || t('common.none') })}</span>
                  <span>{t('evaluation.modelPrefix', { value: s.model || t('common.none') })}</span>
                  <span>{t('evaluation.execIdPrefix', { id: s.executionId })}</span>
                  <span>{t('evaluation.evidencePrefix', { text: s.databaseEvidence })}</span>
                  <span>{formatDateTime(s.timestamp, i18n.language)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
