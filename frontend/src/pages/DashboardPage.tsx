import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Coins,
  Cpu,
  FileCheck2,
  FileText,
  Play,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Upload,
  UserCheck,
} from 'lucide-react';
import { getLegalDocumentTypeLabel } from '../../../shared/legalDocumentTypes.ts';
import { AnimatedNumber, InteractiveCard } from '../animations/motion.tsx';
import { EmptyState, ErrorState, RiskBandBadge, TableSkeleton } from '../components/UIPrimitives.tsx';
import { useAuth } from '../contexts/AuthContext.tsx';
import { apiRequest } from '../services/api.ts';
import { ContractAnalysisRecord } from '../../../shared/types.ts';

interface DashboardData {
  metrics: {
    totalUploadedContracts: number;
    totalContractsAnalyzed: number;
    highRiskContracts: number;
    mediumRiskContracts: number;
    lowRiskContracts: number;
    pendingReviews: number;
    verifiedFindings: number;
    totalTokens: number;
    totalCostUsd: number;
  };
  riskDistribution: Array<{ band: string; count: number }>;
  categoryDistribution: Array<{ category: string; count: number }>;
  severityDistribution: Array<{ severity: string; count: number }>;
  monthlyTrends: Array<{ month: string; analyses: number; highRisk: number }>;
  recentContracts: Array<{
    documentId: string;
    fileName: string;
    category: string;
    status: string;
    pageCount: number;
    createdAt: string;
    analysisId: string | null;
    riskScore: number | null;
    riskBand: string | null;
  }>;
  recentActivity: Array<{
    id: string;
    provider: string;
    model: string;
    operation: string;
    status: string;
    latencyMs: number;
    createdAt: string;
  }>;
  providerHealth: Array<{ provider: string; configured: boolean; status: string }>;
}

interface UsageSummary {
  totals: {
    totalTokens: number;
    reportedCostUsd: number;
  };
  byModel: Array<{ model: string; provider: string; calls: number; totalTokens: number; costUsd: number }>;
  records: Array<{ createdAt: string; reportedCostUsd: number | null; estimatedCostUsd: number | null }>;
}

const DONUT_COLORS: Record<string, string> = {
  'Critical / High': '#F97316',
  Medium: '#F5B942',
  Low: '#13A878',
};

function getGreeting(): string {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

function MiniSparkline({ values, color }: { values: number[]; color: string }) {
  if (values.length < 2) return null;
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const span = Math.max(1, max - min);
  const w = 72;
  const h = 24;
  const pts = values
    .map((v, idx) => {
      const x = (idx / (values.length - 1)) * w;
      const y = h - ((v - min) / span) * (h - 4) - 2;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" className="shrink-0">
      <polyline fill="none" stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" points={pts} />
    </svg>
  );
}

export function DashboardPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [dateRange, setDateRange] = useState<'30D' | '90D' | 'ALL'>('ALL');

  const rangeParam = dateRange.toLowerCase();

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['dashboard', rangeParam],
    queryFn: () => apiRequest<DashboardData>(`/dashboard?range=${rangeParam}`),
  });

  const { data: analysesData } = useQuery({
    queryKey: ['analyses-list'],
    queryFn: () => apiRequest<{ analyses: Array<ContractAnalysisRecord & { documentName: string }> }>('/analysis'),
  });

  const { data: usageData } = useQuery({
    queryKey: ['usage', rangeParam],
    queryFn: () => apiRequest<UsageSummary>(`/usage?range=${rangeParam}`),
  });

  const { data: budgetData } = useQuery({
    queryKey: ['usage-budget'],
    queryFn: () => apiRequest<{ monthlyBudgetUsd: number; currentSpendUsd: number }>('/usage/budget'),
  });

  const filteredAnalyses = useMemo(() => {
    const all = analysesData?.analyses || [];
    if (dateRange === 'ALL') return all;
    const days = dateRange === '30D' ? 30 : 90;
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
    return all.filter((a) => new Date(a.createdAt).getTime() >= cutoff);
  }, [analysesData, dateRange]);

  const timelineSeries = useMemo(() => {
    const buckets = new Map<string, { label: string; analyzed: number; highRisk: number }>();
    for (const a of [...filteredAnalyses].reverse()) {
      const label = a.createdAt.slice(0, 10);
      const cur = buckets.get(label) || { label, analyzed: 0, highRisk: 0 };
      cur.analyzed += 1;
      if (a.riskScoring.riskBand === 'HIGH' || a.riskScoring.riskBand === 'CRITICAL') {
        cur.highRisk += 1;
      }
      buckets.set(label, cur);
    }
    return Array.from(buckets.values());
  }, [filteredAnalyses]);

  const categoryBreakdown = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of data?.recentContracts || []) {
      const label = getLegalDocumentTypeLabel(c.category as any);
      map.set(label, (map.get(label) || 0) + 1);
    }
    return Array.from(map.entries())
      .map(([name, count]) => ({ name: name.length > 22 ? `${name.slice(0, 20)}...` : name, count }))
      .slice(0, 6);
  }, [data]);

  const verificationStats = useMemo(() => {
    const completed = filteredAnalyses.filter(
      (a) => a.status === 'COMPLETED' || a.status === 'PARTIAL'
    );
    let totalFindings = 0;
    let agreedFindings = 0;
    for (const a of completed) {
      for (const f of a.findings) {
        totalFindings += 1;
        if (
          f.verificationStatus === 'FULL_AGREEMENT' ||
          f.verificationStatus === 'PARTIAL_AGREEMENT' ||
          f.reviewStatus === 'APPROVED'
        ) {
          agreedFindings += 1;
        }
      }
    }
    const rate = totalFindings > 0 ? Math.round((agreedFindings / totalFindings) * 100) : null;
    return { totalFindings, agreedFindings, rate };
  }, [filteredAnalyses]);

  if (isLoading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className="h-28 rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] animate-pulse"
            />
          ))}
        </div>
        <TableSkeleton rows={5} />
      </div>
    );
  }

  if (error || !data || !data.metrics) {
    return (
      <ErrorState
        message={
          (error instanceof Error && error.message) ||
          (typeof (data as any)?.error === 'string' && (data as any).error) ||
          "Failed to load dashboard telemetry from backend. Check API connectivity and retry."
        }
        onRetry={() => refetch()}
      />
    );
  }

  const m = data.metrics;
  const analyzedPct =
    m.totalUploadedContracts > 0
      ? Math.round((m.totalContractsAnalyzed / m.totalUploadedContracts) * 100)
      : 0;
  const donutData = (data.riskDistribution || []).filter((d) => d.count > 0);
  const sevMap = Object.fromEntries((data.severityDistribution || []).map((s) => [s.severity, s.count]));
  const recentContracts = data.recentContracts || [];
  const recentActivity = data.recentActivity || [];
  const providerHealth = data.providerHealth || [];
  const todayLabel = new Date().toLocaleDateString(undefined, {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  const sparkUploads = timelineSeries.map((t) => t.analyzed);
  const sparkHighRisk = timelineSeries.map((t) => t.highRisk);

  const quickActions = [
    {
      label: 'Upload Contract',
      sub: 'PDF, DOCX, TXT',
      path: '/upload',
      Icon: Upload,
      accent: 'text-[#246BFD] dark:text-[#19D5E8] bg-[#246BFD]/10 dark:bg-[#246BFD]/20',
    },
    {
      label: 'Analyze Contract',
      sub: 'Split-screen workspace',
      path: '/analysis',
      Icon: FileText,
      accent: 'text-[#7957FF] dark:text-[#A78BFA] bg-[#7957FF]/10 dark:bg-[#7957FF]/20',
    },
    {
      label: 'Compare Models',
      sub: 'Benchmark providers',
      path: '/models/compare',
      Icon: Scale,
      accent: 'text-[#13C7A5] dark:text-[#2DD4BF] bg-[#13C7A5]/10 dark:bg-[#13C7A5]/20',
    },
    {
      label: 'Review Queue',
      sub: `${m.pendingReviews} pending`,
      path: '/review',
      Icon: UserCheck,
      accent: 'text-[#F97316] dark:text-[#FB923C] bg-[#F97316]/10 dark:bg-[#F97316]/20',
    },
    {
      label: 'Generate Report',
      sub: 'PDF, DOCX, CSV, JSON',
      path: '/reports',
      Icon: FileCheck2,
      accent: 'text-[#19D5E8] dark:text-[#22D3EE] bg-[#19D5E8]/12 dark:bg-[#19D5E8]/20',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Welcome & Header */}
      <section className="rounded-2xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-gradient-to-br from-white via-white to-[#EDF3FF] dark:from-[#0F1738] dark:via-[#0F1738] dark:to-[#162252] p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4 shadow-xs">
        <div>
          <div className="text-xs text-[#5A6786] dark:text-[#96A7CC] font-medium">
            {todayLabel}
          </div>
          <h2 className="mt-1 text-2xl sm:text-3xl font-display font-extrabold text-[#0B1230] dark:text-[#F1F5FD]">
            {getGreeting()}, {user?.name || 'Counsel'}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#F5F7FC] dark:bg-[#070B1E] border border-[#E2E8F4] dark:border-[#1E2A4A]">
            {(['30D', '90D', 'ALL'] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setDateRange(r)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  dateRange === r
                    ? 'bg-white dark:bg-[#0F1738] text-[#246BFD] dark:text-[#19D5E8] shadow-xs font-semibold'
                    : 'text-[#5A6786] dark:text-[#96A7CC]'
                }`}
              >
                {r === 'ALL' ? 'All Time' : r}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => navigate('/upload')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-gradient-to-r from-[#246BFD] to-[#19D5E8] hover:brightness-105 text-white whitespace-nowrap shadow-xs transition-all"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Upload Contract</span>
          </button>
          <button
            type="button"
            onClick={() => navigate('/contracts')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] hover:bg-[#F5F7FC] dark:hover:bg-[#15204B] text-[#0B1230] dark:text-[#F1F5FD] whitespace-nowrap transition-colors"
          >
            <Play className="w-3.5 h-3.5 text-[#246BFD] dark:text-[#19D5E8]" />
            <span>Contracts</span>
          </button>
          <button
            type="button"
            onClick={() => navigate('/reports')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] hover:bg-[#F5F7FC] dark:hover:bg-[#15204B] text-[#0B1230] dark:text-[#F1F5FD] whitespace-nowrap transition-colors"
          >
            <FileCheck2 className="w-3.5 h-3.5 text-[#13C7A5]" />
            <span>View Reports</span>
          </button>
        </div>
      </section>

      {/* 6 Colorful KPI Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
        {/* 1. Total Contracts */}
        <InteractiveCard delay={0.02} onClick={() => navigate('/contracts')} className="p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-xs font-medium text-[#5A6786] dark:text-[#96A7CC]">
                <span className="w-7 h-7 rounded-lg bg-[#246BFD]/10 dark:bg-[#246BFD]/20 text-[#246BFD] dark:text-[#19D5E8] flex items-center justify-center shrink-0">
                  <FileText className="w-3.5 h-3.5" />
                </span>
                <span>Total Contracts</span>
              </div>
              <div className="mt-2.5 text-3xl font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
                <AnimatedNumber value={m.totalUploadedContracts} />
              </div>
              <div className="mt-1 text-xs text-[#5A6786] dark:text-[#96A7CC]">
                Indexed documents
              </div>
            </div>
            <MiniSparkline values={sparkUploads} color="#246BFD" />
          </div>
        </InteractiveCard>

        {/* 2. Contracts Analyzed */}
        <InteractiveCard delay={0.05} onClick={() => navigate('/analysis')} className="p-5">
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 text-xs font-medium text-[#5A6786] dark:text-[#96A7CC]">
                <span className="w-7 h-7 rounded-lg bg-[#7957FF]/12 dark:bg-[#7957FF]/22 text-[#7957FF] dark:text-[#A78BFA] flex items-center justify-center shrink-0">
                  <Cpu className="w-3.5 h-3.5" />
                </span>
                <span>Contracts Analyzed</span>
              </div>
              <div className="mt-2.5 text-3xl font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
                <AnimatedNumber value={m.totalContractsAnalyzed} />
              </div>
              <div className="mt-1 text-xs font-medium text-[#7957FF] dark:text-[#A78BFA] tabular-nums">
                {analyzedPct}% of uploaded portfolio
              </div>
            </div>
            <div className="relative w-14 h-14 flex items-center justify-center shrink-0">
              <svg width="56" height="56" viewBox="0 0 56 56" className="-rotate-90">
                <circle
                  cx="28"
                  cy="28"
                  r="22"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="5"
                  className="text-[#E2E8F4] dark:text-[#1E2A4A]"
                />
                <circle
                  cx="28"
                  cy="28"
                  r="22"
                  fill="none"
                  stroke="#7957FF"
                  strokeWidth="5"
                  strokeLinecap="round"
                  strokeDasharray={138.2}
                  strokeDashoffset={138.2 - (138.2 * analyzedPct) / 100}
                  className="transition-all duration-500"
                />
              </svg>
              <span className="absolute text-[11px] font-mono font-semibold tabular-nums text-[#0B1230] dark:text-[#F1F5FD]">
                {analyzedPct}%
              </span>
            </div>
          </div>
        </InteractiveCard>

        {/* 3. High-Risk Contracts */}
        <InteractiveCard delay={0.08} onClick={() => navigate('/risks')} className="p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-xs font-medium text-[#5A6786] dark:text-[#96A7CC]">
                <span className="w-7 h-7 rounded-lg bg-[#F97316]/12 dark:bg-[#F97316]/20 text-[#F97316] dark:text-[#FB923C] flex items-center justify-center shrink-0">
                  <ShieldAlert className="w-3.5 h-3.5" />
                </span>
                <span>High-Risk Contracts</span>
              </div>
              <div className="mt-2.5 text-3xl font-display font-bold text-[#F97316] dark:text-[#FB923C]">
                <AnimatedNumber value={m.highRiskContracts} />
              </div>
              <div className="mt-1 text-xs text-[#5A6786] dark:text-[#96A7CC] tabular-nums">
                {m.mediumRiskContracts} medium · {m.lowRiskContracts} low risk
              </div>
            </div>
            <MiniSparkline values={sparkHighRisk} color="#F97316" />
          </div>
        </InteractiveCard>

        {/* 4. Pending Reviews */}
        <InteractiveCard delay={0.11} onClick={() => navigate('/review')} className="p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-xs font-medium text-[#5A6786] dark:text-[#96A7CC]">
                <span className="w-7 h-7 rounded-lg bg-[#FF9F43]/15 dark:bg-[#FF9F43]/22 text-[#C4820A] dark:text-[#FFB060] flex items-center justify-center shrink-0">
                  <UserCheck className="w-3.5 h-3.5" />
                </span>
                <span>Pending Reviews</span>
              </div>
              <div className="mt-2.5 text-3xl font-display font-bold text-[#C4820A] dark:text-[#FFB060]">
                <AnimatedNumber value={m.pendingReviews} />
              </div>
              <div className="mt-1 text-xs text-[#5A6786] dark:text-[#96A7CC]">
                Awaiting sign-off
              </div>
            </div>
            <div
              className={`px-2.5 py-1 rounded-md border text-[11px] font-mono font-semibold ${
                m.pendingReviews === 0
                  ? 'border-[#13C7A5]/35 bg-[#13C7A5]/10 text-[#13A878] dark:text-[#2DD4BF]'
                  : 'border-[#FF9F43]/40 bg-[#FF9F43]/12 text-[#C4820A] dark:text-[#FFB060]'
              }`}
            >
              {m.pendingReviews === 0 ? 'CLEAR' : 'ACTION REQ'}
            </div>
          </div>
        </InteractiveCard>

        {/* 5. Verification Agreement Rate */}
        <InteractiveCard delay={0.14} onClick={() => navigate('/verification')} className="p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-xs font-medium text-[#5A6786] dark:text-[#96A7CC]">
                <span className="w-7 h-7 rounded-lg bg-[#13C7A5]/12 dark:bg-[#13C7A5]/22 text-[#13A878] dark:text-[#2DD4BF] flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-3.5 h-3.5" />
                </span>
                <span>Verification Agreement Rate</span>
              </div>
              <div className="mt-2.5 text-3xl font-display font-bold text-[#13A878] dark:text-[#2DD4BF]">
                {verificationStats.rate !== null ? (
                  <AnimatedNumber value={verificationStats.rate} suffix="%" />
                ) : (
                  <span className="text-xl text-[#5A6786] dark:text-[#96A7CC]">No findings yet</span>
                )}
              </div>
              <div className="mt-1 text-xs text-[#5A6786] dark:text-[#96A7CC] tabular-nums">
                {verificationStats.agreedFindings} of {verificationStats.totalFindings} verified findings
              </div>
            </div>
          </div>
        </InteractiveCard>

        {/* 6. AI Usage This Month */}
        <InteractiveCard delay={0.17} onClick={() => navigate('/usage')} className="p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="w-full">
              <div className="flex items-center gap-2 text-xs font-medium text-[#5A6786] dark:text-[#96A7CC]">
                <span className="w-7 h-7 rounded-lg bg-[#19D5E8]/14 dark:bg-[#19D5E8]/22 text-[#0E9DB0] dark:text-[#22D3EE] flex items-center justify-center shrink-0">
                  <Coins className="w-3.5 h-3.5" />
                </span>
                <span>AI Usage & Cost</span>
              </div>
              <div className="mt-2.5 text-3xl font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
                <AnimatedNumber value={m.totalCostUsd} decimals={4} prefix="$" />
              </div>
              <div className="mt-1 text-xs text-[#5A6786] dark:text-[#96A7CC] font-mono tabular-nums">
                {m.totalTokens.toLocaleString()} reported tok · Cap ${budgetData?.monthlyBudgetUsd ?? 50}
              </div>
            </div>
          </div>
        </InteractiveCard>
      </section>

      {/* Quick Actions Strip */}
      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {quickActions.map((act) => {
          const Icon = act.Icon;
          return (
            <button
              key={act.path}
              type="button"
              onClick={() => navigate(act.path)}
              className="group text-left p-3.5 rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] hover:border-[#246BFD]/50 dark:hover:border-[#19D5E8]/50 hover:shadow-sm transition-all flex items-center gap-3"
            >
              <div className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${act.accent}`}>
                <Icon className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#0B1230] dark:text-[#F1F5FD] group-hover:text-[#246BFD] dark:group-hover:text-[#19D5E8] truncate transition-colors">
                  {act.label}
                </div>
                <div className="text-[11px] text-[#5A6786] dark:text-[#96A7CC] truncate">{act.sub}</div>
              </div>
            </button>
          );
        })}
      </section>

      {/* Risk Exposure Overview */}
      <section className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <h3 className="text-sm font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
            Risk Exposure
          </h3>
          <button
            type="button"
            onClick={() => navigate('/risks')}
            className="text-xs font-semibold text-[#246BFD] dark:text-[#19D5E8] hover:underline flex items-center gap-1"
          >
            <span>Inspect Risk Register</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[
            {
              label: 'Critical',
              count: sevMap.CRITICAL || 0,
              color: 'text-[#E5484D] dark:text-[#F87171]',
              surface: 'bg-[#E5484D]/8 dark:bg-[#E5484D]/12 border-[#E5484D]/20',
              Icon: ShieldAlert,
            },
            {
              label: 'High',
              count: sevMap.HIGH || 0,
              color: 'text-[#F97316] dark:text-[#FB923C]',
              surface: 'bg-[#F97316]/8 dark:bg-[#F97316]/12 border-[#F97316]/20',
              Icon: AlertTriangle,
            },
            {
              label: 'Medium',
              count: sevMap.MEDIUM || 0,
              color: 'text-[#C4820A] dark:text-[#FBBF24]',
              surface: 'bg-[#F5B942]/10 dark:bg-[#F5B942]/12 border-[#F5B942]/25',
              Icon: AlertCircle,
            },
            {
              label: 'Low',
              count: sevMap.LOW || 0,
              color: 'text-[#13A878] dark:text-[#34D399]',
              surface: 'bg-[#13A878]/8 dark:bg-[#13A878]/12 border-[#13A878]/20',
              Icon: CheckCircle2,
            },
          ].map((item) => {
            const Icon = item.Icon;
            return (
              <div
                key={item.label}
                className={`p-3.5 rounded-xl border flex items-center justify-between ${item.surface}`}
              >
                <div>
                  <div className={`text-xs font-semibold flex items-center gap-1.5 ${item.color}`}>
                    <Icon className="w-3.5 h-3.5" />
                    <span>{item.label}</span>
                  </div>
                  <div className="mt-1 text-xl font-bold font-mono tabular-nums text-[#0B1230] dark:text-[#F1F5FD]">
                    {item.count}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Main Analytics Charts Row */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Activity Over Time */}
        <div className="lg:col-span-7 rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] p-5 shadow-xs">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
              Analysis Activity
            </h3>
            <span className="text-xs font-mono text-[#5A6786] dark:text-[#96A7CC]">
              {filteredAnalyses.length} runs
            </span>
          </div>
          {timelineSeries.length === 0 ? (
            <div className="h-60 flex items-center justify-center text-xs text-[#5A6786] dark:text-[#96A7CC]">
              No analysis activity recorded in this window yet.
            </div>
          ) : (
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={timelineSeries}>
                  <defs>
                    <linearGradient id="cgAreaBlue" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#246BFD" stopOpacity={0.32} />
                      <stop offset="95%" stopColor="#19D5E8" stopOpacity={0.02} />
                    </linearGradient>
                    <linearGradient id="cgAreaRisk" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#F97316" stopOpacity={0.3} />
                      <stop offset="95%" stopColor="#F97316" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F4" strokeOpacity={0.5} vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#5A6786' }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#5A6786' }} />
                  <Tooltip />
                  <Area
                    type="monotone"
                    dataKey="analyzed"
                    name="Analyses"
                    stroke="#246BFD"
                    fill="url(#cgAreaBlue)"
                    strokeWidth={2.2}
                  />
                  <Area
                    type="monotone"
                    dataKey="highRisk"
                    name="High / Critical"
                    stroke="#F97316"
                    fill="url(#cgAreaRisk)"
                    strokeWidth={2.2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Risk Distribution Donut */}
        <div className="lg:col-span-5 rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] p-5 shadow-xs">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
              Risk Distribution
            </h3>
          </div>

          {donutData.length === 0 ? (
            <div className="h-60 flex items-center justify-center text-xs text-[#5A6786] dark:text-[#96A7CC]">
              Complete an analysis to populate risk distribution.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 items-center gap-4">
              <div className="h-52 relative">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={donutData}
                      dataKey="count"
                      nameKey="band"
                      cx="50%"
                      cy="50%"
                      innerRadius={52}
                      outerRadius={76}
                      paddingAngle={3}
                      onClick={(entry) => {
                        const band = String(
                          (entry as { band?: string; name?: string; payload?: { band?: string } })?.band ||
                            (entry as { payload?: { band?: string } })?.payload?.band ||
                            entry?.name ||
                            ''
                        );
                        const q = band === 'Low' ? 'LOW' : band === 'Medium' ? 'MEDIUM' : 'HIGH';
                        navigate(`/contracts?risk=${q}`);
                      }}
                      className="cursor-pointer"
                    >
                      {donutData.map((entry) => (
                        <Cell key={entry.band} fill={DONUT_COLORS[entry.band] || '#246BFD'} />
                      ))}
                    </Pie>
                    <Tooltip />
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-lg font-bold tabular-nums text-[#0B1230] dark:text-[#F1F5FD]">
                    {m.totalContractsAnalyzed}
                  </span>
                  <span className="text-[11px] text-[#5A6786] dark:text-[#96A7CC]">Analyzed</span>
                </div>
              </div>

              <div className="space-y-2.5 text-xs">
                {(data.riskDistribution || []).map((d) => (
                  <button
                    key={d.band}
                    type="button"
                    onClick={() => {
                      const q = d.band === 'Low' ? 'LOW' : d.band === 'Medium' ? 'MEDIUM' : 'HIGH';
                      navigate(`/contracts?risk=${q}`);
                    }}
                    className="w-full flex items-center justify-between p-2 rounded-lg hover:bg-[#F5F7FC] dark:hover:bg-[#15204B] transition-colors"
                  >
                    <span className="flex items-center gap-2 font-medium text-[#0B1230] dark:text-[#F1F5FD]">
                      <span
                        className="w-2.5 h-2.5 rounded-sm shrink-0"
                        style={{ backgroundColor: DONUT_COLORS[d.band] || '#246BFD' }}
                      />
                      {d.band}
                    </span>
                    <span className="font-mono tabular-nums text-[#5A6786] dark:text-[#96A7CC]">
                      {d.count}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Secondary Charts: Categories & Model Usage */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] p-5 shadow-xs">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
              Contract Category Breakdown
            </h3>
            <span className="text-xs text-[#5A6786] dark:text-[#96A7CC]">By document type</span>
          </div>
          {categoryBreakdown.length === 0 ? (
            <div className="h-48 flex items-center justify-center text-xs text-[#5A6786] dark:text-[#96A7CC]">
              Upload contracts to see document category distribution.
            </div>
          ) : (
            <div className="h-48">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={categoryBreakdown} layout="vertical">
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F4" strokeOpacity={0.5} horizontal={false} />
                  <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#5A6786' }} />
                  <YAxis type="category" dataKey="name" width={130} tick={{ fontSize: 11, fill: '#5A6786' }} />
                  <Tooltip />
                  <Bar dataKey="count" name="Contracts" fill="#246BFD" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] p-5 shadow-xs">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
              Model Usage Comparison
            </h3>
            <button
              type="button"
              onClick={() => navigate('/usage')}
              className="text-xs font-semibold text-[#246BFD] dark:text-[#19D5E8] hover:underline"
            >
              Cost & Budget
            </button>
          </div>
          {!usageData?.byModel.length ? (
            <div className="h-48 flex items-center justify-center text-xs text-[#5A6786] dark:text-[#96A7CC]">
              No model calls logged yet.
            </div>
          ) : (
            <div className="h-48">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={usageData.byModel}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F4" strokeOpacity={0.5} vertical={false} />
                  <XAxis dataKey="model" tick={{ fontSize: 11, fill: '#5A6786' }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#5A6786' }} />
                  <Tooltip />
                  <Bar dataKey="calls" name="Gateway Calls" fill="#7957FF" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </section>

      {/* Recent Contracts & Live Activity */}
      <section className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <div className="xl:col-span-2 rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] overflow-hidden shadow-xs">
          <div className="px-5 py-4 border-b border-[#E2E8F4] dark:border-[#1E2A4A] flex items-center justify-between">
            <h3 className="text-sm font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
              Recent Contracts
            </h3>
            <button
              type="button"
              onClick={() => navigate('/contracts')}
              className="text-xs font-semibold text-[#246BFD] dark:text-[#19D5E8] hover:underline flex items-center gap-1"
            >
              <span>All contracts</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {recentContracts.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={FileText}
                title="No contracts uploaded yet"
                description="Upload a PDF, DOCX, or TXT contract to run extraction, multi-model risk analysis, and verification."
                actionLabel="Upload First Contract"
                onAction={() => navigate('/upload')}
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC]/70 dark:bg-[#070B1E]/60 text-xs text-[#5A6786] dark:text-[#96A7CC]">
                  <tr>
                    <th className="px-5 py-3 font-medium">Document</th>
                    <th className="px-4 py-3 font-medium">Document Type</th>
                    <th className="px-4 py-3 font-medium text-right">Pages</th>
                    <th className="px-4 py-3 font-medium">Risk Band</th>
                    <th className="px-5 py-3 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F4] dark:divide-[#1E2A4A]">
                  {recentContracts.map((c) => (
                    <tr
                      key={c.documentId}
                      className="hover:bg-[#F5F7FC] dark:hover:bg-[#15204B] transition-colors"
                    >
                      <td className="px-5 py-3">
                        <div className="font-medium text-[#0B1230] dark:text-[#F1F5FD] truncate max-w-[240px]">
                          {c.fileName}
                        </div>
                        <div className="text-xs text-[#5A6786] dark:text-[#96A7CC]">
                          {c.status} · {new Date(c.createdAt).toLocaleDateString()}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-[#5A6786] dark:text-[#96A7CC]">
                        {getLegalDocumentTypeLabel(c.category as any)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                        {c.pageCount}
                      </td>
                      <td className="px-4 py-3">
                        <RiskBandBadge band={c.riskBand} />
                      </td>
                      <td className="px-5 py-3 text-right">
                        {c.analysisId ? (
                          <button
                            type="button"
                            onClick={() => navigate(`/analysis/${c.analysisId}`)}
                            className="text-xs font-semibold text-[#246BFD] dark:text-[#19D5E8] hover:underline whitespace-nowrap"
                          >
                            Open Workspace
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => navigate('/upload')}
                            className="text-xs font-medium text-[#5A6786] dark:text-[#96A7CC] hover:underline whitespace-nowrap"
                          >
                            Analyze
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Provider Config & Recent Gateway Activity */}
        <div className="space-y-6">
          <div className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] p-5 shadow-xs">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
                AI Gateway Providers
              </h3>
              <button
                type="button"
                onClick={() => navigate('/models')}
                className="text-xs font-semibold text-[#246BFD] dark:text-[#19D5E8] hover:underline"
              >
                Inspect
              </button>
            </div>
            <div className="divide-y divide-[#E2E8F4] dark:divide-[#1E2A4A]">
              {providerHealth.map((p) => (
                <div key={p.provider} className="py-2.5 flex items-center justify-between text-xs">
                  <span className="font-medium capitalize text-[#0B1230] dark:text-[#F1F5FD]">
                    {p.provider}
                  </span>
                  <span
                    className={`font-mono ${
                      p.configured
                        ? 'text-[#13A878] dark:text-[#2DD4BF]'
                        : 'text-[#5A6786] dark:text-[#96A7CC]'
                    }`}
                  >
                    {p.configured ? 'CONFIGURED' : 'NOT CONFIGURED'}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] p-5 shadow-xs">
            <h3 className="text-sm font-display font-bold text-[#0B1230] dark:text-[#F1F5FD] mb-3">
              Recent Activity Feed
            </h3>
            {recentActivity.length === 0 ? (
              <p className="text-xs text-[#5A6786] dark:text-[#96A7CC]">
                No AI gateway calls recorded yet.
              </p>
            ) : (
              <div className="divide-y divide-[#E2E8F4] dark:divide-[#1E2A4A]">
                {recentActivity.slice(0, 6).map((act) => (
                  <button
                    key={act.id}
                    type="button"
                    onClick={() => navigate('/workflow')}
                    className="w-full py-2.5 text-xs flex items-center justify-between gap-2 text-left hover:bg-[#F5F7FC] dark:hover:bg-[#15204B] px-1.5 -mx-1.5 rounded transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-[#0B1230] dark:text-[#F1F5FD] truncate">
                        {act.provider} · {(act.operation || 'execution').replace(/_/g, ' ')}
                      </div>
                      <div className="text-[#5A6786] dark:text-[#96A7CC] font-mono truncate text-[11px]">
                        {act.model} · {new Date(act.createdAt).toLocaleTimeString()}
                      </div>
                    </div>
                    <span
                      className={`font-mono shrink-0 ${
                        act.status === 'SUCCESS'
                          ? 'text-[#13A878] dark:text-[#2DD4BF]'
                          : 'text-[#E5484D] dark:text-[#F87171]'
                      }`}
                    >
                      {act.latencyMs}ms
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
