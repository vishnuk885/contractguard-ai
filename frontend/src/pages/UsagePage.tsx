import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bot,
  Coins,
  Cpu,
  Download,
  FileText,
  Languages,
  RefreshCw,
  Search,
  ShieldCheck,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { hasPermission } from '../../../shared/rbac.ts';
import { UsageCategory } from '../../../shared/types.ts';
import {
  PageHeader,
  SlideOverDrawer,
  TableSkeleton,
  useToast,
} from '../components/UIPrimitives.tsx';
import { useAuth } from '../contexts/AuthContext.tsx';
import {
  formatCurrency,
  formatDateTime,
  formatNumber,
  translateApiError,
  translateStatus,
} from '../i18n/formatters.ts';
import {
  apiRequest,
  buildUsageExportUrl,
  downloadAuthenticatedFile,
  getUsageAnalytics,
} from '../services/api.ts';

type UsageScopeOption = 'organization' | 'user' | 'contract' | 'workspace';
type UsageRangeOption = '7d' | '30d' | '90d' | 'all' | 'custom';

interface UsageAnalyticsResponse {
  scope: UsageScopeOption;
  range: UsageRangeOption;
  fxUsdToInr: number;
  totals: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    estimatedTokens: number;
    unknownTokenCalls: number;
    estimatedTokenCalls: number;
    estimatedCostUsd: number;
    reportedCostUsd: number;
    actualCostUsd: number;
    estimatedCostInr: number;
    actualCostInr: number;
    totalCostInr: number;
    costPerAnalysisUsd: number;
    totalRequests: number;
    totalAttempts: number;
    successfulRequests: number;
    failedRequests: number;
    fallbackRequests: number;
    totalAnalyses: number;
    assistantRequests: number;
    verificationRequests: number;
    translationRequests: number;
  };
  byProvider: Array<{
    provider: string;
    calls: number;
    successfulCalls: number;
    failedCalls: number;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    costUsd: number;
    costInr: number;
  }>;
  byModel: Array<{
    provider: string;
    model: string;
    calls: number;
    successfulCalls: number;
    failedCalls: number;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    costUsd: number;
    costInr: number;
    avgLatencyMs: number;
  }>;
  byContract: Array<{
    contractId: string;
    contractName: string;
    category: string;
    riskBand: string | null;
    status: string;
    calls: number;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    costUsd: number;
    costInr: number;
    lastUsedAt: string;
  }>;
  byOperation: Array<{
    category: UsageCategory | string;
    calls: number;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    costUsd: number;
    costInr: number;
  }>;
  charts: {
    overTime: Array<{
      date: string;
      tokens: number;
      estimatedTokens: number;
      costUsd: number;
      costInr: number;
      requests: number;
      failedRequests: number;
    }>;
    inOutByDay: Array<{ date: string; inputTokens: number; outputTokens: number }>;
    costByProvider: Array<{ provider: string; costUsd: number; costInr: number; tokens: number; requests: number }>;
    costByModel: Array<{ model: string; provider: string; costUsd: number; costInr: number; tokens: number; requests: number }>;
    usageByContract: Array<{ contractId: string; contractName: string; tokens: number; costUsd: number; costInr: number; requests: number }>;
    usageByOperation: Array<{ category: string; tokens: number; costUsd: number; costInr: number; requests: number }>;
    monthlyTrends: Array<{ month: string; tokens: number; costUsd: number; costInr: number; requests: number }>;
  };
  contractOptions: Array<{ id: string; name: string; category: string; status: string }>;
  pagination: { page: number; limit: number; total: number; totalPages: number };
  records: any[];
}

const USAGE_CATEGORIES: UsageCategory[] = [
  'PRIMARY_ANALYSIS',
  'INDEPENDENT_VERIFICATION',
  'THIRD_MODEL_VERIFICATION',
  'DOCUMENT_PROCESSING',
  'TRANSLATION',
  'EVALUATION',
  'COMPARISON',
  'ASSISTANT_CHAT',
];

export function UsagePage() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const { pushToast } = useToast();

  const canReadOrg = hasPermission(user?.role, 'usage:read_org');

  const [scope, setScope] = useState<UsageScopeOption>(canReadOrg ? 'organization' : 'user');
  const [contractId, setContractId] = useState<string>('');
  const [range, setRange] = useState<UsageRangeOption>('30d');
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');
  const [providerFilter, setProviderFilter] = useState<string>('all');
  const [modelFilter, setModelFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [includeEvaluations, setIncludeEvaluations] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [page, setPage] = useState<number>(1);
  const [selectedRecord, setSelectedRecord] = useState<any | null>(null);
  const [exportingFmt, setExportingFmt] = useState<'csv' | 'json' | null>(null);

  const filters = useMemo(
    () => ({
      scope: contractId ? 'contract' : scope,
      contractId: contractId || undefined,
      range,
      from: range === 'custom' ? fromDate || undefined : undefined,
      to: range === 'custom' ? toDate || undefined : undefined,
      provider: providerFilter,
      model: modelFilter,
      usageCategory: categoryFilter,
      status: statusFilter,
      search: searchQuery,
      includeEvaluations,
      page,
      limit: 25,
    }),
    [
      scope,
      contractId,
      range,
      fromDate,
      toDate,
      providerFilter,
      modelFilter,
      categoryFilter,
      statusFilter,
      searchQuery,
      includeEvaluations,
      page,
    ]
  );

  const {
    data: usage,
    isLoading,
    isFetching,
    refetch,
  } = useQuery({
    queryKey: ['usage-analytics', filters],
    queryFn: () => getUsageAnalytics<UsageAnalyticsResponse>(filters),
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

  const availableModels = useMemo(() => {
    const models = usage?.byModel?.map((m) => m.model) || [];
    return Array.from(new Set(models));
  }, [usage]);

  const handleExport = async (fmt: 'csv' | 'json') => {
    setExportingFmt(fmt);
    try {
      const slug = new Date().toISOString().slice(0, 10);
      await downloadAuthenticatedFile(
        buildUsageExportUrl(fmt, filters),
        `contractguard-usage-${slug}.${fmt}`
      );
      pushToast('success', t('usage.exportSuccessToast', { format: fmt.toUpperCase() }));
    } catch (err) {
      pushToast('error', translateApiError(err, t, 'usage.exportFailedToast'));
    } finally {
      setExportingFmt(null);
    }
  };

  if (isLoading || !usage) return <TableSkeleton rows={6} />;

  const fxRate = usage.fxUsdToInr || 85;
  const pctUsed =
    budget && budget.monthlyBudgetUsd > 0
      ? Math.min(100, Math.round((budget.currentSpendUsd / budget.monthlyBudgetUsd) * 100))
      : 0;

  const budgetInr = Number(((budget?.monthlyBudgetUsd ?? 0) * fxRate).toFixed(2));
  const remainingInr = Number(((budget?.remainingUsd ?? 0) * fxRate).toFixed(2));
  const avgAnalysisInr = Number((usage.totals.costPerAnalysisUsd * fxRate).toFixed(4));

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('usage.title')}
        subtitle={t('usage.subtitle')}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => refetch()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg2)] text-[var(--cg-fg)] hover:bg-[var(--cg-bg)] whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-[var(--cg-ac)] ${isFetching ? 'animate-spin' : ''}`} />
              <span>{t('common.refresh')}</span>
            </button>
            <button
              type="button"
              disabled={exportingFmt !== null}
              onClick={() => handleExport('csv')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg2)] text-[var(--cg-fg)] hover:border-[var(--cg-ac)] whitespace-nowrap disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5 text-[var(--cg-lo)]" />
              <span>{t('common.exportCsv')}</span>
            </button>
            <button
              type="button"
              disabled={exportingFmt !== null}
              onClick={() => handleExport('json')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg2)] text-[var(--cg-fg)] hover:border-[var(--cg-ac)] whitespace-nowrap disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5 text-[var(--cg-ac)]" />
              <span>{t('usage.exportJson')}</span>
            </button>
          </div>
        }
      />

      {/* Budget Alert Banner when >= 80% */}
      {pctUsed >= 80 && (
        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-hi)]/45 bg-[var(--cg-hib)] p-4 flex items-start gap-3 text-xs text-[var(--cg-hi)]">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <span className="font-semibold">
              {t('usage.budgetWarningTitle', { pct: formatNumber(pctUsed, i18n.language) })}{' '}
            </span>
            <span>
              {t('usage.budgetWarningDetail', {
                spent: formatCurrency(budget?.currentSpendUsd ?? 0, i18n.language),
                limit: formatCurrency(budget?.monthlyBudgetUsd ?? 0, i18n.language, 'USD', 2),
              })}
            </span>
          </div>
        </div>
      )}

      {/* Interactive Scope & Filter Toolbar */}
      <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-4 shadow-xs space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6 gap-2.5 text-xs">
          <select
            value={scope}
            onChange={(e) => {
              const nextScope = e.target.value as UsageScopeOption;
              setScope(nextScope);
              if (nextScope !== 'contract') setContractId('');
              setPage(1);
            }}
            aria-label={t('usage.scopeLabel')}
            className="px-2.5 py-2 rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)]"
          >
            {canReadOrg && <option value="organization">{t('usage.scopeOrganization')}</option>}
            <option value="user">{t('usage.scopeUser')}</option>
            <option value="contract">{t('usage.scopeContract')}</option>
            <option value="workspace">{t('usage.scopeWorkspace')}</option>
          </select>

          <select
            value={contractId}
            onChange={(e) => {
              setContractId(e.target.value);
              if (e.target.value) setScope('contract');
              setPage(1);
            }}
            aria-label={t('usage.contractFilterLabel')}
            className="px-2.5 py-2 rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)]"
          >
            <option value="">{t('usage.allContracts')}</option>
            {(usage.contractOptions || []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <select
            value={range}
            onChange={(e) => {
              setRange(e.target.value as UsageRangeOption);
              setPage(1);
            }}
            aria-label={t('usage.dateRangeLabel')}
            className="px-2.5 py-2 rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)]"
          >
            <option value="7d">{t('usage.range7d')}</option>
            <option value="30d">{t('usage.range30d')}</option>
            <option value="90d">{t('usage.range90d')}</option>
            <option value="all">{t('usage.rangeAll')}</option>
            <option value="custom">{t('usage.rangeCustom')}</option>
          </select>

          <select
            value={providerFilter}
            onChange={(e) => {
              setProviderFilter(e.target.value);
              setModelFilter('all');
              setPage(1);
            }}
            aria-label={t('usage.filterProviderAria')}
            className="px-2.5 py-2 rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)]"
          >
            <option value="all">{t('usage.allProviders')}</option>
            <option value="gemini">{t('models.providerLabels.gemini')}</option>
            <option value="groq">{t('models.providerLabels.groq')}</option>
            <option value="openrouter">{t('models.providerLabels.openrouter')}</option>
            <option value="ollama">{t('models.providerLabels.ollama')}</option>
          </select>

          <select
            value={modelFilter}
            onChange={(e) => {
              setModelFilter(e.target.value);
              setPage(1);
            }}
            aria-label={t('usage.modelFilterLabel')}
            className="px-2.5 py-2 rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)]"
          >
            <option value="all">{t('usage.allModels')}</option>
            {availableModels.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>

          <select
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value);
              setPage(1);
            }}
            aria-label={t('usage.categoryFilterLabel')}
            className="px-2.5 py-2 rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)]"
          >
            <option value="all">{t('usage.allCategories')}</option>
            {USAGE_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {t(`usage.categories.${cat}`, { defaultValue: cat.replace(/_/g, ' ') })}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2.5">
            {range === 'custom' && (
              <>
                <input
                  type="date"
                  value={fromDate}
                  onChange={(e) => {
                    setFromDate(e.target.value);
                    setPage(1);
                  }}
                  aria-label={t('usage.fromDateLabel')}
                  className="px-2.5 py-1.5 rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)]"
                />
                <input
                  type="date"
                  value={toDate}
                  onChange={(e) => {
                    setToDate(e.target.value);
                    setPage(1);
                  }}
                  aria-label={t('usage.toDateLabel')}
                  className="px-2.5 py-1.5 rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)]"
                />
              </>
            )}

            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              aria-label={t('usage.statusFilterLabel')}
              className="px-2.5 py-1.5 rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)]"
            >
              <option value="all">{t('usage.allStatuses')}</option>
              <option value="SUCCESS">{translateStatus('SUCCESS', t)}</option>
              <option value="FAILED">{translateStatus('FAILED', t)}</option>
            </select>

            <label className="inline-flex items-center gap-1.5 cursor-pointer text-[var(--cg-mu)]">
              <input
                type="checkbox"
                checked={includeEvaluations}
                onChange={(e) => {
                  setIncludeEvaluations(e.target.checked);
                  setPage(1);
                }}
                className="accent-[var(--cg-ac)]"
              />
              <span>{t('usage.includeEvaluations')}</span>
            </label>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[var(--cg-mu)] absolute start-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPage(1);
              }}
              placeholder={t('usage.searchPlaceholder')}
              className="ps-8 pe-3 py-1.5 text-xs rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)] w-60 focus:outline-none focus:border-[var(--cg-ac)]"
            />
          </div>
        </div>
      </div>

      {/* 10 Metric Tiles */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3.5">
        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-ac)]/30 bg-[var(--cg-bg2)] p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--cg-mu)]">
            <span>{t('usage.reportedTotalTokens')}</span>
            <Cpu className="w-4 h-4 text-[var(--cg-ac)]" />
          </div>
          <div className="mt-2 text-xl font-display font-bold tabular-nums text-[var(--cg-fg)]">
            {formatNumber(usage.totals.totalTokens, i18n.language)}
          </div>
          <div className="mt-1 text-[11px] text-[var(--cg-mu)] tabular-nums">
            {t('usage.tokensBreakdown', {
              input: formatNumber(usage.totals.inputTokens, i18n.language),
              output: formatNumber(usage.totals.outputTokens, i18n.language),
              est: formatNumber(usage.totals.estimatedTokens, i18n.language),
            })}
          </div>
        </div>

        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-ac)]/40 bg-[var(--cg-bg2)] p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--cg-mu)]">
            <span>{t('usage.reportedEstimatedCost')}</span>
            <Coins className="w-4 h-4 text-[var(--cg-ac)]" />
          </div>
          <div className="mt-2 text-xl font-display font-bold tabular-nums text-[var(--cg-fg)]">
            {formatCurrency(usage.totals.reportedCostUsd, i18n.language, 'USD', 6)}
          </div>
          <div className="mt-1 text-[11px] font-mono text-[var(--cg-lo)] tabular-nums">
            {formatCurrency(usage.totals.totalCostInr, i18n.language, 'INR', 2)} ·{' '}
            {t('usage.estLabel')}: {formatCurrency(usage.totals.estimatedCostUsd, i18n.language, 'USD', 4)}
          </div>
        </div>

        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-lo)]/35 bg-[var(--cg-bg2)] p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--cg-mu)]">
            <span>{t('usage.monthlyBudget')}</span>
            <BarChart3 className="w-4 h-4 text-[var(--cg-lo)]" />
          </div>
          <div className="mt-2 text-xl font-display font-bold tabular-nums text-[var(--cg-fg)]">
            {formatCurrency(budget?.monthlyBudgetUsd ?? 0, i18n.language, 'USD', 2)}
          </div>
          <div className="mt-1 text-[11px] text-[var(--cg-mu)] tabular-nums">
            {formatCurrency(budgetInr, i18n.language, 'INR', 0)} · {t('usage.remainingShort')}:{' '}
            {formatCurrency(budget?.remainingUsd ?? 0, i18n.language, 'USD', 2)} (
            {formatCurrency(remainingInr, i18n.language, 'INR', 0)})
          </div>
        </div>

        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--cg-mu)]">
            <span>{t('usage.logicalRequestsLabel')}</span>
            <Activity className="w-4 h-4 text-[var(--cg-ac)]" />
          </div>
          <div className="mt-2 text-xl font-display font-bold tabular-nums text-[var(--cg-fg)]">
            {formatNumber(usage.totals.totalRequests, i18n.language)}
          </div>
          <div className="mt-1 text-[11px] text-[var(--cg-mu)] tabular-nums">
            {formatNumber(usage.totals.successfulRequests, i18n.language)} {t('usage.okLabel')} ·{' '}
            {formatNumber(usage.totals.failedRequests, i18n.language)} {t('usage.failedLabel')} ·{' '}
            {formatNumber(usage.totals.fallbackRequests, i18n.language)} {t('usage.fallbackLabel')}
          </div>
        </div>

        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--cg-mu)]">
            <span>{t('usage.contractAnalysesLabel')}</span>
            <FileText className="w-4 h-4 text-[var(--cg-lo)]" />
          </div>
          <div className="mt-2 text-xl font-display font-bold tabular-nums text-[var(--cg-fg)]">
            {formatNumber(usage.totals.totalAnalyses, i18n.language)}
          </div>
          <div className="mt-1 text-[11px] text-[var(--cg-mu)] tabular-nums">
            {t('usage.avgCostLabel')}: {formatCurrency(usage.totals.costPerAnalysisUsd, i18n.language, 'USD', 4)} (
            {formatCurrency(avgAnalysisInr, i18n.language, 'INR', 2)})
          </div>
        </div>

        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--cg-mu)]">
            <span>{t('usage.assistantRequestsLabel')}</span>
            <Bot className="w-4 h-4 text-[var(--cg-ac)]" />
          </div>
          <div className="mt-2 text-xl font-display font-bold tabular-nums text-[var(--cg-fg)]">
            {formatNumber(usage.totals.assistantRequests, i18n.language)}
          </div>
          <div className="mt-1 text-[11px] text-[var(--cg-mu)]">
            {t('usage.assistantRequestsDesc')}
          </div>
        </div>

        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--cg-mu)]">
            <span>{t('usage.verificationRequestsLabel')}</span>
            <ShieldCheck className="w-4 h-4 text-[var(--cg-lo)]" />
          </div>
          <div className="mt-2 text-xl font-display font-bold tabular-nums text-[var(--cg-fg)]">
            {formatNumber(usage.totals.verificationRequests, i18n.language)}
          </div>
          <div className="mt-1 text-[11px] text-[var(--cg-mu)]">
            {t('usage.verificationRequestsDesc')}
          </div>
        </div>

        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--cg-mu)]">
            <span>{t('usage.translationRequestsLabel')}</span>
            <Languages className="w-4 h-4 text-[var(--cg-ac)]" />
          </div>
          <div className="mt-2 text-xl font-display font-bold tabular-nums text-[var(--cg-fg)]">
            {formatNumber(usage.totals.translationRequests, i18n.language)}
          </div>
          <div className="mt-1 text-[11px] text-[var(--cg-mu)]">
            {t('usage.translationRequestsDesc')}
          </div>
        </div>

        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--cg-mu)]">
            <span>{t('usage.avgCostAnalysisTile')}</span>
            <Coins className="w-4 h-4 text-[var(--cg-lo)]" />
          </div>
          <div className="mt-2 text-xl font-display font-bold tabular-nums text-[var(--cg-fg)]">
            {formatCurrency(usage.totals.costPerAnalysisUsd, i18n.language, 'USD', 4)}
          </div>
          <div className="mt-1 text-[11px] font-mono text-[var(--cg-mu)] tabular-nums">
            {formatCurrency(avgAnalysisInr, i18n.language, 'INR', 2)} · FX 1 USD = ₹{fxRate}
          </div>
        </div>

        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-hi)]/30 bg-[var(--cg-bg2)] p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--cg-mu)]">
            <span>{t('usage.unknownTokenCalls')}</span>
            <AlertTriangle className="w-4 h-4 text-[var(--cg-hi)]" />
          </div>
          <div className="mt-2 text-xl font-display font-bold tabular-nums text-[var(--cg-fg)]">
            {formatNumber(usage.totals.unknownTokenCalls, i18n.language)} /{' '}
            {formatNumber(usage.totals.estimatedTokenCalls, i18n.language)}
          </div>
          <div className="mt-1 text-[11px] text-[var(--cg-mu)]">
            {t('usage.unknownEstimatedDesc')}
          </div>
        </div>
      </div>

      {/* Budget Progress Bar */}
      <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 space-y-2.5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-display font-bold text-[var(--cg-fg)]">
            {t('usage.budgetStatus')}
          </span>
          <span className="font-mono tabular-nums text-[var(--cg-mu)]">
            {t('usage.currentSpend', {
              amount: `${formatCurrency(budget?.currentSpendUsd ?? 0, i18n.language, 'USD', 4)} (${formatCurrency((budget?.currentSpendUsd ?? 0) * fxRate, i18n.language, 'INR', 2)})`,
            })}{' '}
            /{' '}
            {t('usage.limitLabel', {
              amount: `${formatCurrency(budget?.monthlyBudgetUsd ?? 0, i18n.language, 'USD', 2)} (${formatCurrency(budgetInr, i18n.language, 'INR', 0)})`,
            })}{' '}
            ({formatNumber(pctUsed, i18n.language)}%)
          </span>
        </div>
        <div className="h-3 w-full bg-[var(--cg-bg)] rounded-[4px] overflow-hidden border border-[var(--cg-bd)]">
          <div
            className={`h-full transition-all duration-500 rounded-[4px] ${
              pctUsed >= 90
                ? 'bg-[var(--cg-hi)]'
                : pctUsed >= 75
                  ? 'bg-[var(--cg-md)]'
                  : 'bg-[var(--cg-ac)]'
            }`}
            style={{ width: `${pctUsed}%` }}
          />
        </div>
      </div>

      {/* 7 Interactive Analytics Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Chart 1: Token Usage Over Time */}
        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 shadow-xs">
          <h2 className="text-sm font-display font-bold text-[var(--cg-fg)] mb-3">
            {t('usage.chartOverTime')}
          </h2>
          {usage.charts.overTime.length === 0 ? (
            <div className="h-52 flex items-center justify-center text-xs text-[var(--cg-mu)]">
              {t('usage.noModelTelemetry')}
            </div>
          ) : (
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={usage.charts.overTime}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#303432" vertical={false} />
                  <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#8E938D' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#8E938D' }} />
                  <Tooltip />
                  <Area
                    type="monotone"
                    dataKey="tokens"
                    name={t('usage.chartTokensName')}
                    stroke="#C2A15F"
                    fill="#C2A15F"
                    fillOpacity={0.2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Chart 2: Input vs Output Tokens */}
        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 shadow-xs">
          <h2 className="text-sm font-display font-bold text-[var(--cg-fg)] mb-3">
            {t('usage.chartInOutTokens')}
          </h2>
          {usage.charts.inOutByDay.length === 0 ? (
            <div className="h-52 flex items-center justify-center text-xs text-[var(--cg-mu)]">
              {t('usage.noModelTelemetry')}
            </div>
          ) : (
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={usage.charts.inOutByDay}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#303432" vertical={false} />
                  <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#8E938D' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#8E938D' }} />
                  <Tooltip />
                  <Bar
                    dataKey="inputTokens"
                    name={t('usage.inputTokensName')}
                    stackId="io"
                    fill="#C2A15F"
                  />
                  <Bar
                    dataKey="outputTokens"
                    name={t('usage.outputTokensName')}
                    stackId="io"
                    fill="#6FB88C"
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Chart 3: Cost by Provider */}
        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 shadow-xs">
          <h2 className="text-sm font-display font-bold text-[var(--cg-fg)] mb-3">
            {t('usage.chartCostByProvider')}
          </h2>
          {usage.charts.costByProvider.length === 0 ? (
            <div className="h-52 flex items-center justify-center text-xs text-[var(--cg-mu)]">
              {t('usage.noProviderUsage')}
            </div>
          ) : (
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={usage.charts.costByProvider}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#303432" vertical={false} />
                  <XAxis dataKey="provider" tick={{ fontSize: 11, fill: '#8E938D' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#8E938D' }} />
                  <Tooltip />
                  <Bar
                    dataKey="costUsd"
                    name={t('usage.colCostUsd')}
                    fill="#6FB88C"
                    radius={[6, 6, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Chart 4: Cost by Model */}
        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 shadow-xs">
          <h2 className="text-sm font-display font-bold text-[var(--cg-fg)] mb-3">
            {t('usage.chartCostByModel')}
          </h2>
          {usage.charts.costByModel.length === 0 ? (
            <div className="h-52 flex items-center justify-center text-xs text-[var(--cg-mu)]">
              {t('usage.noModelTelemetry')}
            </div>
          ) : (
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={usage.charts.costByModel}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#303432" vertical={false} />
                  <XAxis dataKey="model" tick={{ fontSize: 10, fill: '#8E938D' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#8E938D' }} />
                  <Tooltip />
                  <Bar
                    dataKey="costUsd"
                    name={t('usage.colCostUsd')}
                    fill="#D9A94E"
                    radius={[6, 6, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Chart 5: Top Contracts by AI Usage & Cost */}
        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 shadow-xs">
          <h2 className="text-sm font-display font-bold text-[var(--cg-fg)] mb-3">
            {t('usage.chartUsageByContract')}
          </h2>
          {usage.charts.usageByContract.length === 0 ? (
            <div className="h-52 flex items-center justify-center text-xs text-[var(--cg-mu)]">
              {t('usage.noContractUsage')}
            </div>
          ) : (
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={usage.charts.usageByContract}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#303432" vertical={false} />
                  <XAxis dataKey="contractName" tick={{ fontSize: 10, fill: '#8E938D' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#8E938D' }} />
                  <Tooltip />
                  <Bar
                    dataKey="tokens"
                    name={t('usage.chartTokensName')}
                    fill="#6FB88C"
                    radius={[6, 6, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Chart 6: Usage by Operation Category */}
        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 shadow-xs">
          <h2 className="text-sm font-display font-bold text-[var(--cg-fg)] mb-3">
            {t('usage.chartUsageByOperation')}
          </h2>
          {usage.charts.usageByOperation.length === 0 ? (
            <div className="h-52 flex items-center justify-center text-xs text-[var(--cg-mu)]">
              {t('usage.noModelTelemetry')}
            </div>
          ) : (
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={usage.charts.usageByOperation}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#303432" vertical={false} />
                  <XAxis dataKey="category" tick={{ fontSize: 10, fill: '#8E938D' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#8E938D' }} />
                  <Tooltip />
                  <Bar
                    dataKey="tokens"
                    name={t('usage.chartTokensName')}
                    fill="#E07A70"
                    radius={[6, 6, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Chart 7: Monthly Spend Trends */}
      <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 shadow-xs">
        <h2 className="text-sm font-display font-bold text-[var(--cg-fg)] mb-3">
          {t('usage.chartMonthlyTrends')}
        </h2>
        {usage.charts.monthlyTrends.length === 0 ? (
          <div className="h-44 flex items-center justify-center text-xs text-[var(--cg-mu)]">
            {t('usage.noModelTelemetry')}
          </div>
        ) : (
          <div className="h-48">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={usage.charts.monthlyTrends}>
                <CartesianGrid strokeDasharray="3 3" stroke="#303432" vertical={false} />
                <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#8E938D' }} />
                <YAxis tick={{ fontSize: 11, fill: '#8E938D' }} />
                <Tooltip />
                <Line
                  type="monotone"
                  dataKey="costUsd"
                  name={t('usage.colCostUsd')}
                  stroke="#C2A15F"
                  strokeWidth={2}
                  dot={{ r: 3 }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Breakdown Tables: Provider, Model, Operation & Contracts AI Spend */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 shadow-xs space-y-3">
          <h2 className="text-sm font-display font-bold text-[var(--cg-fg)]">
            {t('usage.byProvider')} &amp; {t('usage.byOperationTitle')}
          </h2>
          <div className="divide-y divide-[var(--cg-bd)] text-xs">
            {usage.byProvider.length === 0 ? (
              <p className="py-2 text-[var(--cg-mu)]">{t('usage.noProviderUsage')}</p>
            ) : (
              usage.byProvider.map((p) => (
                <div key={p.provider} className="py-2 flex items-center justify-between gap-2 tabular-nums">
                  <span className="capitalize font-semibold text-[var(--cg-fg)]">
                    {p.provider} · {formatNumber(p.calls, i18n.language)} {t('usage.callsUnit')}
                    {p.failedCalls > 0 ? ` (${p.failedCalls} ${t('usage.failedLabel')})` : ''}
                  </span>
                  <span className="font-mono text-[var(--cg-mu)]">
                    {formatNumber(p.totalTokens, i18n.language)} tok ·{' '}
                    {formatCurrency(p.costUsd, i18n.language, 'USD', 4)} (
                    {formatCurrency(p.costInr, i18n.language, 'INR', 2)})
                  </span>
                </div>
              ))
            )}
          </div>
          {usage.byOperation.length > 0 && (
            <div className="pt-2 border-t border-[var(--cg-bd)] divide-y divide-[var(--cg-bd)] text-xs">
              {usage.byOperation.map((op) => (
                <div key={op.category} className="py-2 flex items-center justify-between gap-2 tabular-nums">
                  <span className="font-medium text-[var(--cg-fg)]">
                    {t(`usage.categories.${op.category}`, { defaultValue: op.category })} ·{' '}
                    {formatNumber(op.calls, i18n.language)}
                  </span>
                  <span className="font-mono text-[var(--cg-mu)]">
                    {formatNumber(op.totalTokens, i18n.language)} tok ·{' '}
                    {formatCurrency(op.costUsd, i18n.language, 'USD', 4)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 shadow-xs space-y-3">
          <h2 className="text-sm font-display font-bold text-[var(--cg-fg)]">
            {t('usage.contractSpendTitle')}
          </h2>
          {usage.byContract.length === 0 ? (
            <p className="text-xs text-[var(--cg-mu)]">{t('usage.noContractUsage')}</p>
          ) : (
            <div className="divide-y divide-[var(--cg-bd)] text-xs max-h-72 overflow-y-auto">
              {usage.byContract.map((c) => {
                const isWorkspaceBucket = c.contractId === '__WORKSPACE__';
                return (
                  <div key={c.contractId} className="py-2.5 flex items-center justify-between gap-2 tabular-nums">
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => {
                          if (isWorkspaceBucket) {
                            setScope('workspace');
                            setContractId('');
                          } else {
                            navigate(`/contracts/${c.contractId}?tab=usage`);
                          }
                        }}
                        className="font-semibold text-[var(--cg-ac)] hover:underline truncate block max-w-xs text-start"
                      >
                        {c.contractName}
                      </button>
                      <div className="text-[11px] text-[var(--cg-mu)]">
                        {c.category} · {formatNumber(c.calls, i18n.language)} {t('usage.callsUnit')}
                      </div>
                    </div>
                    <div className="text-end font-mono shrink-0">
                      <div className="text-[var(--cg-fg)]">
                        {formatCurrency(c.costUsd, i18n.language, 'USD', 4)} ·{' '}
                        {formatCurrency(c.costInr, i18n.language, 'INR', 2)}
                      </div>
                      <div className="text-[11px] text-[var(--cg-mu)]">
                        {formatNumber(c.totalTokens, i18n.language)} tok
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Paginated Execution History Ledger */}
      <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-[var(--cg-bd)] flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-display font-bold text-[var(--cg-fg)]">
            {t('usage.ledgerTitle', { count: formatNumber(usage.pagination.total, i18n.language) })}
          </h2>
          <span className="text-xs font-mono text-[var(--cg-mu)]">
            {t('usage.clickRowHint')}
          </span>
        </div>

        {usage.records.length === 0 ? (
          <div className="p-6 text-xs text-[var(--cg-mu)]">
            {t('usage.noLedgerMatches')}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start text-xs">
              <thead className="border-b border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-mu)]">
                <tr>
                  <th className="px-4 py-3 font-medium">{t('usage.colTimestamp')}</th>
                  <th className="px-4 py-3 font-medium">{t('usage.colContract')}</th>
                  <th className="px-4 py-3 font-medium">{t('usage.colProviderModel')}</th>
                  <th className="px-4 py-3 font-medium">{t('usage.colOperation')}</th>
                  <th className="px-4 py-3 font-medium">{t('usage.colStatus')}</th>
                  <th className="px-4 py-3 font-medium text-end">{t('usage.colInOutTotal')}</th>
                  <th className="px-4 py-3 font-medium">{t('usage.colSource')}</th>
                  <th className="px-4 py-3 font-medium text-end">{t('usage.colCostUsdInr')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--cg-bd)]">
                {usage.records.map((r) => (
                  <tr
                    key={r.id}
                    onClick={() => setSelectedRecord(r)}
                    className="cursor-pointer hover:bg-[var(--cg-bg)] transition-colors"
                  >
                    <td className="px-4 py-2.5 tabular-nums text-[var(--cg-mu)] whitespace-nowrap">
                      {formatDateTime(r.createdAt, i18n.language)}
                    </td>
                    <td className="px-4 py-2.5 max-w-[160px] truncate text-[var(--cg-fg)]">
                      {r.contractName || t('usage.workspaceOnlyTag')}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[var(--cg-fg)]">
                      {r.actualProvider || r.provider}:{r.actualModel || r.model}
                      {r.fallbackUsed && (
                        <span className="ms-1.5 text-[10px] font-semibold text-[var(--cg-md)]">
                          ({t('usage.fallbackLabel')})
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-[var(--cg-fg)]">
                      {r.operation}
                      <div className="text-[10px] font-mono text-[var(--cg-mu)]">{r.usageCategory}</div>
                    </td>
                    <td className="px-4 py-2.5 font-mono font-semibold">
                      <span
                        className={
                          r.status === 'FAILED' || r.status === 'TIMEOUT'
                            ? 'text-[var(--cg-hi)]'
                            : 'text-[var(--cg-lo)]'
                        }
                      >
                        {translateStatus(r.status || 'SUCCESS', t)}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-end font-mono tabular-nums text-[var(--cg-fg)]">
                      {r.inputTokens !== null && r.inputTokens !== undefined
                        ? formatNumber(r.inputTokens, i18n.language)
                        : '—'}{' '}
                      /{' '}
                      {r.outputTokens !== null && r.outputTokens !== undefined
                        ? formatNumber(r.outputTokens, i18n.language)
                        : '—'}{' '}
                      /{' '}
                      {r.totalTokens !== null && r.totalTokens !== undefined
                        ? formatNumber(r.totalTokens, i18n.language)
                        : t('common.unknown')}
                    </td>
                    <td className="px-4 py-2.5 font-mono font-semibold">
                      <span
                        className={
                          r.tokenSource === 'REPORTED'
                            ? 'text-[var(--cg-lo)]'
                            : 'text-[var(--cg-md)]'
                        }
                      >
                        {translateStatus(r.tokenSource, t)}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-end font-mono tabular-nums text-[var(--cg-fg)] whitespace-nowrap">
                      {formatCurrency(r.effectiveCostUsd ?? 0, i18n.language, 'USD', 6)}
                      <div className="text-[10px] text-[var(--cg-mu)]">
                        {formatCurrency(r.effectiveCostInr ?? 0, i18n.language, 'INR', 2)}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {usage.pagination.totalPages > 1 && (
          <div className="px-5 py-3 border-t border-[var(--cg-bd)] flex items-center justify-between text-xs text-[var(--cg-mu)]">
            <span className="tabular-nums">
              {t('usage.pageIndicator', {
                page: usage.pagination.page,
                totalPages: usage.pagination.totalPages,
              })}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1.5 rounded-lg border border-[var(--cg-bd)] disabled:opacity-40 whitespace-nowrap"
              >
                {t('common.previous')}
              </button>
              <button
                type="button"
                disabled={page >= usage.pagination.totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="px-3 py-1.5 rounded-lg border border-[var(--cg-bd)] disabled:opacity-40 whitespace-nowrap"
              >
                {t('common.next')}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Record Inspection Drawer */}
      <SlideOverDrawer
        open={Boolean(selectedRecord)}
        title={selectedRecord ? `${selectedRecord.operation} (${selectedRecord.usageCategory})` : ''}
        subtitle={
          selectedRecord
            ? `${selectedRecord.contractName || t('usage.workspaceOnlyTag')} · ${formatDateTime(selectedRecord.createdAt, i18n.language)}`
            : undefined
        }
        onClose={() => setSelectedRecord(null)}
      >
        {selectedRecord && (
          <div className="space-y-5 text-xs">
            <dl className="grid grid-cols-2 gap-3 p-4 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-doc)] tabular-nums">
              <div>
                <dt className="text-[var(--cg-mu)]">{t('usage.requestedModelLabel')}</dt>
                <dd className="font-mono font-semibold text-[var(--cg-fg)] mt-0.5">
                  {selectedRecord.requestedProvider || selectedRecord.provider}:
                  {selectedRecord.requestedModel || selectedRecord.model}
                </dd>
              </div>
              <div>
                <dt className="text-[var(--cg-mu)]">{t('usage.actualModelLabel')}</dt>
                <dd className="font-mono font-semibold text-[var(--cg-fg)] mt-0.5">
                  {selectedRecord.actualProvider || selectedRecord.provider}:
                  {selectedRecord.actualModel || selectedRecord.model}
                </dd>
              </div>
              <div>
                <dt className="text-[var(--cg-mu)]">{t('usage.colStatus')}</dt>
                <dd className="font-mono font-semibold mt-0.5">
                  {translateStatus(selectedRecord.status || 'SUCCESS', t)}
                  {selectedRecord.latencyMs ? ` · ${selectedRecord.latencyMs}ms` : ''}
                </dd>
              </div>
              <div>
                <dt className="text-[var(--cg-mu)]">{t('usage.fallbackFlagLabel')}</dt>
                <dd className="font-mono mt-0.5">
                  {selectedRecord.fallbackUsed ? t('common.yes') : t('common.no')}
                </dd>
              </div>
              <div>
                <dt className="text-[var(--cg-mu)]">{t('usage.colInOutTotal')}</dt>
                <dd className="font-mono mt-0.5">
                  {selectedRecord.inputTokens ?? '—'} / {selectedRecord.outputTokens ?? '—'} /{' '}
                  {selectedRecord.totalTokens ?? '—'} ({t('usage.estLabel')}:{' '}
                  {selectedRecord.estimatedTokens ?? 0} · {selectedRecord.tokenSource})
                </dd>
              </div>
              <div>
                <dt className="text-[var(--cg-mu)]">{t('usage.colCostUsdInr')}</dt>
                <dd className="font-mono mt-0.5">
                  {formatCurrency(selectedRecord.effectiveCostUsd ?? 0, i18n.language, 'USD', 6)} ·{' '}
                  {formatCurrency(selectedRecord.effectiveCostInr ?? 0, i18n.language, 'INR', 4)}
                </dd>
              </div>
            </dl>

            {selectedRecord.pricingSnapshot && (
              <div className="p-3.5 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] space-y-1 tabular-nums">
                <div className="font-semibold text-[var(--cg-fg)]">
                  {t('usage.pricingSnapshotLabel')}
                </div>
                <div className="font-mono text-[var(--cg-mu)]">
                  In: ${selectedRecord.pricingSnapshot.inputCostPer1MTokensUsd ?? '0'} / 1M · Out: $
                  {selectedRecord.pricingSnapshot.outputCostPer1MTokensUsd ?? '0'} / 1M · FX 1 USD = ₹
                  {selectedRecord.pricingSnapshot.fxUsdToInr}
                </div>
              </div>
            )}

            {(selectedRecord.errorCode || selectedRecord.errorMessage) && (
              <div className="p-3.5 rounded-[var(--cg-radius)] border border-[var(--cg-hi)]/40 bg-[var(--cg-hib)] text-[var(--cg-hi)] space-y-1">
                <div className="font-mono font-semibold">{selectedRecord.errorCode || 'ERROR'}</div>
                <div>{selectedRecord.errorMessage}</div>
              </div>
            )}

            {Array.isArray(selectedRecord.retryChain) && selectedRecord.retryChain.length > 0 && (
              <div className="space-y-2">
                <div className="font-semibold text-[var(--cg-fg)]">
                  {t('usage.retryChainLabel')} ({selectedRecord.retryChain.length})
                </div>
                <div className="divide-y divide-[var(--cg-bd)] rounded-[var(--cg-radius)] border border-[var(--cg-bd)]">
                  {selectedRecord.retryChain.map((attempt: any) => (
                    <div key={attempt.id} className="p-3 flex items-center justify-between gap-2 tabular-nums">
                      <div>
                        <div className="font-mono font-semibold text-[var(--cg-fg)]">
                          {attempt.provider}:{attempt.model}
                        </div>
                        <div className="text-[11px] text-[var(--cg-mu)]">
                          {formatDateTime(attempt.createdAt, i18n.language)}
                          {attempt.errorMessage ? ` · ${attempt.errorMessage}` : ''}
                        </div>
                      </div>
                      <span
                        className={`font-mono font-semibold ${
 attempt.status === 'FAILED'
 ? 'text-[var(--cg-hi)]'
 : 'text-[var(--cg-lo)]'
 }`}
                      >
                        {translateStatus(attempt.status, t)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {selectedRecord.contractId && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    const cid = selectedRecord.contractId;
                    setSelectedRecord(null);
                    navigate(`/contracts/${cid}?tab=usage`);
                  }}
                  className="px-4 py-2 rounded-lg bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50 font-semibold"
                >
                  {t('usage.openContractUsageTab')}
                </button>
              </div>
            )}
          </div>
        )}
      </SlideOverDrawer>
    </div>
  );
}
