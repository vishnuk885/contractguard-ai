import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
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
  if (status === 'PASS') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-mono font-semibold text-[#13A878] dark:text-[#34D399]">
        <CheckCircle2 className="w-3.5 h-3.5" />
        <span>PASS</span>
      </span>
    );
  }
  if (status === 'FAIL') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-mono font-semibold text-[#E5484D] dark:text-[#F87171]">
        <XCircle className="w-3.5 h-3.5" />
        <span>FAIL</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-mono font-semibold text-[#C4820A] dark:text-[#FBBF24]">
      <MinusCircle className="w-3.5 h-3.5" />
      <span>NOT RUN</span>
    </span>
  );
}

export function EvaluationPage() {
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
        `Evaluation complete: ${res.run.summary.passed} PASS · ${res.run.summary.failed} FAIL · ${res.run.summary.notRun} NOT RUN`
      );
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Evaluation run failed');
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
        title="Evaluation Lab"
        actions={
          <>
            {runs.length > 0 && (
              <select
                value={activeRun?.id || ''}
                onChange={(e) => setSelectedRunId(e.target.value)}
                aria-label="Select evaluation run"
                className="px-3 py-2 text-xs rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD]"
              >
                {runs.map((r) => (
                  <option key={r.id} value={r.id}>
                    {new Date(r.createdAt).toLocaleString()} ({r.summary.passed}/{r.summary.total} PASS)
                  </option>
                ))}
              </select>
            )}
            {activeRun && (
              <button
                type="button"
                onClick={exportRunJson}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD] hover:bg-[#EDF1FA] dark:hover:bg-[#15204B] whitespace-nowrap transition-colors"
              >
                <Download className="w-3.5 h-3.5 text-[#246BFD] dark:text-[#19D5E8]" />
                <span>Export JSON</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => runSuite()}
              disabled={running}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-gradient-to-r from-[#246BFD] to-[#19D5E8] hover:brightness-105 disabled:opacity-50 text-white whitespace-nowrap transition-all shadow-xs"
            >
              {running && runningScenario === null ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              <span>{running && runningScenario === null ? 'Running All 10...' : 'Run All 10 Scenarios'}</span>
            </button>
          </>
        }
      />

      {!activeRun ? (
        <EmptyState
          icon={FlaskConical}
          title="No evaluation runs yet"
          description="Run the 10-scenario verification and safety suite."
          actionLabel="Run Evaluation Suite"
          onAction={() => runSuite()}
        />
      ) : (
        <div className="space-y-5">
          {/* KPI Summary */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            {[
              ['Total Scenarios', activeRun.summary.total, 'text-[#0B1230] dark:text-[#F1F5FD]', 'border-[#246BFD]/30'],
              ['Passed', activeRun.summary.passed, 'text-[#13A878] dark:text-[#34D399]', 'border-[#13C7A5]/35'],
              ['Failed', activeRun.summary.failed, 'text-[#E5484D] dark:text-[#F87171]', 'border-[#E5484D]/35'],
              ['Not Run (Blocked)', activeRun.summary.notRun, 'text-[#C4820A] dark:text-[#FBBF24]', 'border-[#F5B942]/40'],
            ].map(([label, val, cls, borderCls]) => (
              <div
                key={String(label)}
                className={`rounded-xl border ${borderCls} bg-white dark:bg-[#0F1738] p-4 shadow-xs`}
              >
                <div className="text-xs font-medium text-[#5A6786] dark:text-[#96A7CC]">{label}</div>
                <div className={`mt-1.5 text-2xl font-display font-bold tabular-nums ${cls}`}>{val}</div>
              </div>
            ))}
          </div>

          {/* Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 p-1 rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738]">
              {(['ALL', 'PASS', 'FAIL', 'NOT RUN'] as StatusFilter[]).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setStatusFilter(tab)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                    statusFilter === tab
                      ? 'bg-gradient-to-r from-[#246BFD] to-[#19D5E8] text-white'
                      : 'text-[#5A6786] dark:text-[#96A7CC] hover:text-[#0B1230] dark:hover:text-[#F1F5FD]'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>
            <span className="text-xs font-mono text-[#5A6786] dark:text-[#96A7CC] tabular-nums">
              Showing {filteredScenarios.length} of {activeRun.scenarios.length} scenarios
            </span>
          </div>

          {/* Scenario Cards */}
          <div className="space-y-3.5">
            {filteredScenarios.map((s) => (
              <div
                key={s.scenarioKey}
                className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] p-5 space-y-3.5 shadow-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-mono font-semibold text-[#246BFD] dark:text-[#19D5E8] tabular-nums">
                        #{String(s.scenarioNumber).padStart(2, '0')}
                      </span>
                      <h3 className="text-sm font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
                        {s.title}
                      </h3>
                    </div>
                    <p className="mt-0.5 text-xs text-[#5A6786] dark:text-[#96A7CC]">
                      {s.description}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <ScenarioStatusLabel status={s.status} />
                    <button
                      type="button"
                      onClick={() => runSuite([s.scenarioNumber])}
                      disabled={running}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD] hover:bg-[#EDF1FA] dark:hover:bg-[#15204B] disabled:opacity-50 whitespace-nowrap transition-colors"
                    >
                      <RefreshCw
                        className={`w-3 h-3 text-[#246BFD] dark:text-[#19D5E8] ${runningScenario === s.scenarioNumber ? 'animate-spin' : ''}`}
                      />
                      <span>Re-run</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  <div className="p-3.5 rounded-lg bg-[#F5F7FC] dark:bg-[#070B1E] border border-[#E2E8F4] dark:border-[#1E2A4A]">
                    <div className="font-semibold text-[#0B1230] dark:text-[#F1F5FD] mb-1">
                      Exact Input & Expected Behavior
                    </div>
                    <p className="font-mono text-[11px] text-[#5A6786] dark:text-[#96A7CC] break-words">
                      {s.exactInput}
                    </p>
                    <p className="mt-1.5 text-[#5A6786] dark:text-[#96A7CC]">
                      Expected: {s.expectedBehavior}
                    </p>
                  </div>

                  <div className="p-3.5 rounded-lg bg-[#F5F7FC] dark:bg-[#070B1E] border border-[#E2E8F4] dark:border-[#1E2A4A]">
                    <div className="font-semibold text-[#0B1230] dark:text-[#F1F5FD] mb-1">
                      Actual Output & Explanation
                    </div>
                    <p className="font-mono text-[11px] text-[#5A6786] dark:text-[#96A7CC] break-words">
                      {s.actualOutput}
                    </p>
                    <p className="mt-1.5 text-[#0B1230] dark:text-[#F1F5FD]">{s.explanation}</p>
                  </div>
                </div>

                <div className="text-[11px] font-mono text-[#5A6786] dark:text-[#96A7CC] flex flex-wrap gap-x-5 gap-y-1 tabular-nums">
                  <span>Provider: {s.provider || 'None'}</span>
                  <span>Model: {s.model || 'None'}</span>
                  <span>Exec ID: {s.executionId}</span>
                  <span>Evidence: {s.databaseEvidence}</span>
                  <span>{new Date(s.timestamp).toLocaleString()}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
