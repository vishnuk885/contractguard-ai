import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, BarChart3, Coins, Cpu, Search } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { PageHeader, TableSkeleton } from '../components/UIPrimitives.tsx';
import { apiRequest } from '../services/api.ts';

interface UsageResponse {
  totals: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    estimatedTokens: number;
    unknownTokenCalls: number;
    estimatedCostUsd: number;
    reportedCostUsd: number;
    costPerAnalysisUsd: number;
  };
  byProvider: Array<{ provider: string; calls: number; totalTokens: number; costUsd: number }>;
  byModel: Array<{ model: string; provider: string; calls: number; totalTokens: number; costUsd: number }>;
  records: any[];
}

export function UsagePage() {
  const [searchQuery, setSearchQuery] = useState('');
  const [providerFilter, setProviderFilter] = useState('ALL');

  const { data: usage, isLoading } = useQuery({
    queryKey: ['usage'],
    queryFn: () => apiRequest<UsageResponse>('/usage'),
  });

  const { data: budget } = useQuery({
    queryKey: ['usage-budget'],
    queryFn: () =>
      apiRequest<{
        currentSpendUsd: number;
        monthlyBudgetUsd: number;
        remainingUsd: number;
      }>('/usage/budget'),
  });

  const filteredRecords = useMemo(() => {
    const recs = usage?.records || [];
    const q = searchQuery.trim().toLowerCase();
    return recs.filter((r) => {
      if (providerFilter !== 'ALL' && r.provider !== providerFilter) return false;
      if (!q) return true;
      return (
        String(r.model || '').toLowerCase().includes(q) ||
        String(r.operation || '').toLowerCase().includes(q) ||
        String(r.provider || '').toLowerCase().includes(q)
      );
    });
  }, [usage, searchQuery, providerFilter]);

  if (isLoading || !usage) return <TableSkeleton rows={5} />;

  const pctUsed =
    budget && budget.monthlyBudgetUsd > 0
      ? Math.min(100, Math.round((budget.currentSpendUsd / budget.monthlyBudgetUsd) * 100))
      : 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Usage & Costs"
        actions={
          <span className="text-xs font-mono text-[#5A6786] dark:text-[#96A7CC] tabular-nums">
            {usage.records.length} entries
          </span>
        }
      />

      {/* Budget Alert Banner when >= 80% */}
      {pctUsed >= 80 && (
        <div className="rounded-xl border border-[#F97316]/45 bg-[#F97316]/10 p-4 flex items-start gap-3 text-xs text-[#C2410C] dark:text-[#FB923C]">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <span className="font-semibold">Budget Warning ({pctUsed}% used): </span>
            <span>
              ${budget?.currentSpendUsd.toFixed(4)} of ${budget?.monthlyBudgetUsd.toFixed(2)} monthly limit.
            </span>
          </div>
        </div>
      )}

      {/* Top KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-xl border border-[#246BFD]/30 bg-white dark:bg-[#0F1738] p-5 shadow-xs">
          <div className="flex items-center justify-between text-xs font-medium text-[#5A6786] dark:text-[#96A7CC]">
            <span>Reported Total Tokens</span>
            <div className="w-8 h-8 rounded-lg bg-[#246BFD]/12 text-[#246BFD] dark:text-[#19D5E8] flex items-center justify-center">
              <Cpu className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2 text-2xl font-display font-bold tabular-nums text-[#0B1230] dark:text-[#F1F5FD]">
            {usage.totals.totalTokens.toLocaleString()}
          </div>
          <div className="mt-1 text-xs text-[#5A6786] dark:text-[#96A7CC] tabular-nums">
            In: {usage.totals.inputTokens.toLocaleString()} · Out: {usage.totals.outputTokens.toLocaleString()} · Est: {usage.totals.estimatedTokens.toLocaleString()}
          </div>
        </div>

        <div className="rounded-xl border border-[#7957FF]/30 bg-white dark:bg-[#0F1738] p-5 shadow-xs">
          <div className="flex items-center justify-between text-xs font-medium text-[#5A6786] dark:text-[#96A7CC]">
            <span>Reported / Estimated Cost</span>
            <div className="w-8 h-8 rounded-lg bg-[#7957FF]/12 text-[#7957FF] dark:text-[#A78BFA] flex items-center justify-center">
              <Coins className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2 text-2xl font-display font-bold tabular-nums text-[#0B1230] dark:text-[#F1F5FD]">
            ${usage.totals.reportedCostUsd.toFixed(4)}
          </div>
          <div className="mt-1 text-xs text-[#5A6786] dark:text-[#96A7CC] tabular-nums">
            Est: ${usage.totals.estimatedCostUsd.toFixed(4)} · Avg/analysis: ${usage.totals.costPerAnalysisUsd.toFixed(4)}
          </div>
        </div>

        <div className="rounded-xl border border-[#13C7A5]/35 bg-white dark:bg-[#0F1738] p-5 shadow-xs">
          <div className="flex items-center justify-between text-xs font-medium text-[#5A6786] dark:text-[#96A7CC]">
            <span>Monthly Budget</span>
            <div className="w-8 h-8 rounded-lg bg-[#13C7A5]/12 text-[#13A878] dark:text-[#13C7A5] flex items-center justify-center">
              <BarChart3 className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2 text-2xl font-display font-bold tabular-nums text-[#0B1230] dark:text-[#F1F5FD]">
            ${budget?.monthlyBudgetUsd.toFixed(2) ?? '0.00'}
          </div>
          <div className="mt-1 text-xs text-[#5A6786] dark:text-[#96A7CC] tabular-nums">
            Remaining: ${budget?.remainingUsd.toFixed(4) ?? '0.00'} ({pctUsed}% used)
          </div>
        </div>

        <div className="rounded-xl border border-[#F97316]/30 bg-white dark:bg-[#0F1738] p-5 shadow-xs">
          <div className="flex items-center justify-between text-xs font-medium text-[#5A6786] dark:text-[#96A7CC]">
            <span>Unknown Token Calls</span>
            <div className="w-8 h-8 rounded-lg bg-[#F97316]/12 text-[#F97316] dark:text-[#FF9F43] flex items-center justify-center">
              <AlertTriangle className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2 text-2xl font-display font-bold tabular-nums text-[#0B1230] dark:text-[#F1F5FD]">
            {usage.totals.unknownTokenCalls}
          </div>
          <div className="mt-1 text-xs text-[#5A6786] dark:text-[#96A7CC]">
            Calls where upstream omitted token telemetry
          </div>
        </div>
      </div>

      {/* Budget Progress & Chart */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] p-5 space-y-4 shadow-xs">
          <h2 className="text-sm font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
            Monthly Budget Utilization
          </h2>
          <div className="space-y-2">
            <div className="flex justify-between text-xs tabular-nums text-[#5A6786] dark:text-[#96A7CC]">
              <span>Current Spend: ${budget?.currentSpendUsd.toFixed(4) ?? '0.0000'}</span>
              <span>Limit: ${budget?.monthlyBudgetUsd.toFixed(2) ?? '0.00'}</span>
            </div>
            <div className="h-3 w-full bg-[#EDF1FA] dark:bg-[#070B1E] rounded-full overflow-hidden border border-[#E2E8F4] dark:border-[#1E2A4A]">
              <div
                className={`h-full transition-all duration-500 rounded-full ${
                  pctUsed >= 90
                    ? 'bg-[#E5484D]'
                    : pctUsed >= 75
                      ? 'bg-[#F97316]'
                      : 'bg-gradient-to-r from-[#246BFD] to-[#19D5E8]'
                }`}
                style={{ width: `${pctUsed}%` }}
              />
            </div>
          </div>

          <h3 className="text-xs font-semibold text-[#5A6786] dark:text-[#96A7CC] pt-2">
            Usage by Provider
          </h3>
          {usage.byProvider.length === 0 ? (
            <p className="text-xs text-[#5A6786] dark:text-[#96A7CC]">
              No provider usage recorded yet.
            </p>
          ) : (
            <div className="divide-y divide-[#E2E8F4] dark:divide-[#1E2A4A] text-xs">
              {usage.byProvider.map((p) => (
                <div key={p.provider} className="py-2.5 flex items-center justify-between tabular-nums">
                  <span className="capitalize font-semibold text-[#0B1230] dark:text-[#F1F5FD]">
                    {p.provider} ({p.calls} calls)
                  </span>
                  <span className="font-mono text-[#5A6786] dark:text-[#96A7CC]">
                    {p.totalTokens.toLocaleString()} tok · ${p.costUsd.toFixed(4)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] p-5 shadow-xs">
          <h2 className="text-sm font-display font-bold text-[#0B1230] dark:text-[#F1F5FD] mb-4">
            Token Consumption by Model
          </h2>
          {usage.byModel.length === 0 ? (
            <div className="h-52 flex items-center justify-center text-xs text-[#5A6786] dark:text-[#96A7CC]">
              No model usage telemetry recorded yet.
            </div>
          ) : (
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={usage.byModel}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F4" vertical={false} />
                  <XAxis dataKey="model" tick={{ fontSize: 11, fill: '#5A6786' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#5A6786' }} />
                  <Tooltip />
                  <Bar dataKey="totalTokens" name="Tokens" fill="#7957FF" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Ledger */}
      <div className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-[#E2E8F4] dark:border-[#1E2A4A] flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
            Usage Telemetry Ledger ({filteredRecords.length})
          </h2>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#5A6786] dark:text-[#96A7CC] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search model or operation..."
                className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD] w-52 focus:outline-none focus:border-[#246BFD]"
              />
            </div>

            <select
              value={providerFilter}
              onChange={(e) => setProviderFilter(e.target.value)}
              aria-label="Filter ledger by provider"
              className="px-2.5 py-1.5 text-xs rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD]"
            >
              <option value="ALL">All Providers</option>
              <option value="gemini">Gemini</option>
              <option value="groq">Groq</option>
              <option value="openrouter">OpenRouter</option>
              <option value="ollama">Ollama</option>
            </select>
          </div>
        </div>

        {filteredRecords.length === 0 ? (
          <div className="p-6 text-xs text-[#5A6786] dark:text-[#96A7CC]">
            No usage ledger entries match the current filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#5A6786] dark:text-[#96A7CC]">
                <tr>
                  <th className="px-5 py-3 font-medium">Timestamp</th>
                  <th className="px-4 py-3 font-medium">Provider / Model</th>
                  <th className="px-4 py-3 font-medium">Operation</th>
                  <th className="px-4 py-3 font-medium text-right">In / Out / Total</th>
                  <th className="px-4 py-3 font-medium">Source</th>
                  <th className="px-5 py-3 font-medium text-right">Cost (USD)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F4] dark:divide-[#1E2A4A]">
                {filteredRecords.map((r) => (
                  <tr
                    key={r.id}
                    className="hover:bg-[#F5F7FC]/70 dark:hover:bg-[#15204B]/50 transition-colors"
                  >
                    <td className="px-5 py-2.5 tabular-nums text-[#5A6786] dark:text-[#96A7CC]">
                      {new Date(r.createdAt).toLocaleString()}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[#0B1230] dark:text-[#F1F5FD]">
                      {r.provider}:{r.model}
                    </td>
                    <td className="px-4 py-2.5 text-[#0B1230] dark:text-[#F1F5FD]">{r.operation}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#0B1230] dark:text-[#F1F5FD]">
                      {r.inputTokens ?? '—'} / {r.outputTokens ?? '—'} / {r.totalTokens ?? 'UNKNOWN'}
                    </td>
                    <td className="px-4 py-2.5 font-mono font-semibold">
                      <span
                        className={
                          r.tokenSource === 'REPORTED'
                            ? 'text-[#13A878] dark:text-[#34D399]'
                            : 'text-[#C4820A] dark:text-[#FBBF24]'
                        }
                      >
                        {r.tokenSource}
                      </span>
                    </td>
                    <td className="px-5 py-2.5 text-right font-mono tabular-nums text-[#0B1230] dark:text-[#F1F5FD]">
                      {r.reportedCostUsd !== null
                        ? `$${r.reportedCostUsd.toFixed(6)}`
                        : r.estimatedCostUsd !== null
                          ? `~$${r.estimatedCostUsd.toFixed(6)}`
                          : 'Unknown'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
