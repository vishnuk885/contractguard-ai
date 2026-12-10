import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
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
  Bot,
  CheckCircle2,
  Coins,
  Cpu,
  FileCheck2,
  FileText,
  Globe2,
  Languages,
  Play,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Upload,
  UserCheck,
  Users,
  CreditCard,
  FileSearch,
} from 'lucide-react';
import { getLanguageDefinition } from '../../../shared/languages.ts';
import { getLegalDocumentTypeLabel } from '../../../shared/legalDocumentTypes.ts';
import { ThreeAppRole, toThreeAppRole } from '../../../shared/rbac.ts';
import { ContractAnalysisRecord, ConversationRecord } from '../../../shared/types.ts';
import { AnimatedNumber, InteractiveCard } from '../animations/motion.tsx';
import { EmptyState, ErrorState, RiskBandBadge, TableSkeleton } from '../components/UIPrimitives.tsx';
import { useAuth } from '../contexts/AuthContext.tsx';
import {
  formatCurrency,
  formatDate,
  formatNumber,
  formatTime,
  translateApiError,
  translateSeverity,
  translateStatus,
} from '../i18n/formatters.ts';
import { apiRequest } from '../services/api.ts';

interface DashboardData {
  metrics: {
    totalUploadedContracts: number;
    totalContractsAnalyzed: number;
    awaitingAnalysis?: number;
    highRiskContracts: number;
    mediumRiskContracts: number;
    lowRiskContracts: number;
    pendingReviews: number;
    verifiedFindings: number;
    contractsWithLanguageIssues?: number;
    contractsRequiringReview?: number;
    recentAssistantCount?: number;
    totalTokens: number;
    totalCostUsd: number;
  };
  nlpIntelligence?: {
    analyzedNlpCount: number;
    spellingTotal: number;
    grammarTotal: number;
    readabilityAvg: number;
    entityTotal: number;
    clausesTotal: number;
    semanticContradictions: number;
  };
  languageDistribution?: Array<{ code: string; count: number }>;
  recentConversations?: ConversationRecord[];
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
    primaryLanguage?: string;
    overallQualityScore?: number | null;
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
  'Critical / High': '#E07A70',
  Medium: '#D9A94E',
  Low: '#6FB88C',
};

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

interface DashboardPageProps {
  roleView?: ThreeAppRole;
}

export function DashboardPage({ roleView }: DashboardPageProps = {}) {
  const { user } = useAuth();
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [dateRange, setDateRange] = useState<'30D' | '90D' | 'ALL'>('ALL');

  const effectiveRole: ThreeAppRole = roleView || toThreeAppRole(user?.role);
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
      const label = (a.createdAt || '').slice(0, 10) || 'Unknown';
      const cur = buckets.get(label) || { label, analyzed: 0, highRisk: 0 };
      cur.analyzed += 1;
      const riskBand = a.riskScoring?.riskBand;
      if (riskBand === 'HIGH' || riskBand === 'CRITICAL') {
        cur.highRisk += 1;
      }
      buckets.set(label, cur);
    }
    return Array.from(buckets.values());
  }, [filteredAnalyses]);

  const categoryBreakdown = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of data?.recentContracts || []) {
      const label = getLegalDocumentTypeLabel(c.category || 'Other');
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
      for (const f of a.findings || []) {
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

  const pendingReviewsCount = data?.metrics?.pendingReviews ?? 0;
  const recentAssistantCount = data?.metrics?.recentAssistantCount ?? 0;

  const quickActions = useMemo(() => {
    if (effectiveRole === 'LEGAL_REVIEWER') {
      return [
        {
          label: t('dashboard.pendingReviews'),
          sub: t('dashboard.qaPendingSub', { count: pendingReviewsCount }),
          path: '/review',
          Icon: UserCheck,
          accent: 'text-[var(--cg-hi)] bg-[var(--cg-hib)]',
        },
        {
          label: t('nav.verification'),
          sub: t('dashboard.verificationRate'),
          path: '/verification',
          Icon: ShieldCheck,
          accent: 'text-[var(--cg-lo)] bg-[var(--cg-lob)]',
        },
        {
          label: t('nav.risks'),
          sub: t('dashboard.inspectRiskRegister'),
          path: '/risks',
          Icon: AlertTriangle,
          accent: 'text-[var(--cg-md)] bg-[var(--cg-mdb)]',
        },
        {
          label: t('nav.analysis'),
          sub: t('dashboard.qaWorkspaceSub'),
          path: '/analysis',
          Icon: FileText,
          accent: 'text-[var(--cg-ac)] bg-[var(--cg-bg)]',
        },
        {
          label: t('nav.contracts'),
          sub: t('dashboard.allContractsLink'),
          path: '/contracts',
          Icon: FileText,
          accent: 'text-[var(--cg-ac)] bg-[var(--cg-ac)]/15',
        },
        {
          label: t('nav.reports'),
          sub: t('dashboard.qaReportsSub'),
          path: '/reports',
          Icon: FileCheck2,
          accent: 'text-[var(--cg-ac)] bg-[var(--cg-ac)]/15',
        },
      ];
    }

    if (effectiveRole === 'ORGANIZATION_ADMIN') {
      return [
        {
          label: t('nav.admin'),
          sub: 'Manage members & roles',
          path: '/admin',
          Icon: Users,
          accent: 'text-[var(--cg-ac)] bg-[var(--cg-ac)]/15',
        },
        {
          label: t('nav.models'),
          sub: t('models.subtitle'),
          path: '/models',
          Icon: Cpu,
          accent: 'text-[var(--cg-lo)] bg-[var(--cg-lob)]',
        },
        {
          label: t('nav.compare'),
          sub: t('dashboard.qaCompareSub'),
          path: '/models/compare',
          Icon: Scale,
          accent: 'text-[var(--cg-md)] bg-[var(--cg-mdb)]',
        },
        {
          label: t('nav.evaluation'),
          sub: 'Run benchmark lab',
          path: '/evaluation',
          Icon: Sparkles,
          accent: 'text-[var(--cg-hi)] bg-[var(--cg-hib)]',
        },
        {
          label: t('nav.review'),
          sub: t('dashboard.qaPendingSub', { count: pendingReviewsCount }),
          path: '/review',
          Icon: UserCheck,
          accent: 'text-[var(--cg-hi)] bg-[var(--cg-hib)]',
        },
        {
          label: t('nav.audit'),
          sub: 'View audit trail',
          path: '/audit',
          Icon: FileSearch,
          accent: 'text-[var(--cg-ac)] bg-[var(--cg-bg)]',
        },
      ];
    }

    // Default: STANDARD_USER
    return [
      {
        label: t('contracts.uploadNew'),
        sub: t('dashboard.qaUploadSub'),
        path: '/upload',
        Icon: Upload,
        accent: 'text-[var(--cg-ac)] bg-[var(--cg-ac)]/15',
      },
      {
        label: t('assistant.title'),
        sub: t('dashboard.qaActiveChats', { count: recentAssistantCount }),
        path: '/assistant',
        Icon: Bot,
        accent: 'text-[var(--cg-lo)] bg-[var(--cg-lob)]',
      },
      {
        label: t('nav.analysis'),
        sub: t('dashboard.qaWorkspaceSub'),
        path: '/analysis',
        Icon: FileText,
        accent: 'text-[var(--cg-ac)] bg-[var(--cg-bg)]',
      },
      {
        label: t('nav.reports'),
        sub: t('dashboard.qaReportsSub'),
        path: '/reports',
        Icon: FileCheck2,
        accent: 'text-[var(--cg-ac)] bg-[var(--cg-ac)]/15',
      },
      {
        label: t('nav.usage'),
        sub: t('dashboard.costAndBudget'),
        path: '/usage',
        Icon: Coins,
        accent: 'text-[var(--cg-lo)] bg-[var(--cg-lob)]',
      },
      {
        label: t('nav.billing'),
        sub: 'Manage subscription',
        path: '/billing',
        Icon: CreditCard,
        accent: 'text-[var(--cg-ac)] bg-[var(--cg-bg)]',
      },
    ];
  }, [effectiveRole, pendingReviewsCount, recentAssistantCount, t]);

  if (isLoading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className="h-28 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] animate-pulse"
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
          error
            ? translateApiError(error, t, 'errors.GENERIC')
            : typeof (data as any)?.error === 'string'
              ? (data as any).error
              : t('errors.GENERIC')
        }
        onRetry={() => refetch()}
      />
    );
  }

  const m = {
    totalUploadedContracts: data.metrics.totalUploadedContracts ?? 0,
    totalContractsAnalyzed: data.metrics.totalContractsAnalyzed ?? 0,
    awaitingAnalysis: data.metrics.awaitingAnalysis ?? 0,
    highRiskContracts: data.metrics.highRiskContracts ?? 0,
    mediumRiskContracts: data.metrics.mediumRiskContracts ?? 0,
    lowRiskContracts: data.metrics.lowRiskContracts ?? 0,
    pendingReviews: data.metrics.pendingReviews ?? 0,
    verifiedFindings: data.metrics.verifiedFindings ?? 0,
    contractsWithLanguageIssues: data.metrics.contractsWithLanguageIssues ?? 0,
    contractsRequiringReview: data.metrics.contractsRequiringReview ?? 0,
    recentAssistantCount: data.metrics.recentAssistantCount ?? 0,
    totalTokens: data.metrics.totalTokens ?? 0,
    totalCostUsd: data.metrics.totalCostUsd ?? 0,
  };

  const nlpStats = data.nlpIntelligence || {
    analyzedNlpCount: 0,
    spellingTotal: 0,
    grammarTotal: 0,
    readabilityAvg: 0,
    entityTotal: 0,
    clausesTotal: 0,
    semanticContradictions: 0,
  };

  const analyzedPct =
    m.totalUploadedContracts > 0
      ? Math.round((m.totalContractsAnalyzed / m.totalUploadedContracts) * 100)
      : 0;
  const donutData = (data.riskDistribution || []).filter((d) => d.count > 0);
  const sevMap = Object.fromEntries((data.severityDistribution || []).map((s) => [s.severity, s.count]));
  const recentContracts = data.recentContracts || [];
  const recentActivity = data.recentActivity || [];
  const providerHealth = data.providerHealth || [];
  const languageDistribution = data.languageDistribution || [];
  const recentConversations = data.recentConversations || [];

  const h = new Date().getHours();
  const greeting =
    h < 12 ? t('dashboard.greetingMorning') : h < 18 ? t('dashboard.greetingAfternoon') : t('dashboard.greetingEvening');

  const todayLabel = formatDate(new Date(), i18n.language, {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  const sparkUploads = timelineSeries.map((tItem) => tItem.analyzed);
  const sparkHighRisk = timelineSeries.map((tItem) => tItem.highRisk);

  return (
    <div className="space-y-6">
      {/* Welcome & Header */}
      <section className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4 shadow-xs">
        <div>
          <div className="text-xs text-[var(--cg-mu)] font-medium">
            {todayLabel}
          </div>
          <h2 className="mt-1 text-2xl sm:text-3xl font-display font-extrabold text-[var(--cg-fg)]">
            {greeting}, {user?.name || t('dashboard.counselFallback')}
          </h2>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                effectiveRole === 'ORGANIZATION_ADMIN'
                  ? 'bg-[var(--cg-hi)]/15 border-[var(--cg-hi)]/40 text-[var(--cg-hi)]'
                  : effectiveRole === 'LEGAL_REVIEWER'
                    ? 'bg-[var(--cg-md)]/15 border-[var(--cg-md)]/40 text-[var(--cg-md)]'
                    : 'bg-[var(--cg-ac)]/15 border-[var(--cg-ac)]/40 text-[var(--cg-ac)]'
              }`}
            >
              {effectiveRole === 'ORGANIZATION_ADMIN'
                ? 'Organization Administrator Dashboard'
                : effectiveRole === 'LEGAL_REVIEWER'
                  ? 'Legal Reviewer Dashboard'
                  : 'Standard User Dashboard'}
            </span>
            <span className="text-xs text-[var(--cg-mu)] hidden md:inline">
              {effectiveRole === 'ORGANIZATION_ADMIN'
                ? 'Organization-wide contract governance, member administration, and AI model orchestration'
                : effectiveRole === 'LEGAL_REVIEWER'
                  ? 'Assigned contracts review, multi-model verification, and risk approvals'
                  : 'Contract analysis, evidence verification, and AI question answering'}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)]">
            {(['30D', '90D', 'ALL'] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setDateRange(r)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
 dateRange === r
 ? 'bg-[var(--cg-bg2)] text-[var(--cg-ac)] shadow-xs font-semibold'
 : 'text-[var(--cg-mu)]'
 }`}
              >
                {r === 'ALL' ? t('common.allTime') : r}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => navigate('/upload')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50 whitespace-nowrap shadow-xs transition-all"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{t('contracts.uploadNew')}</span>
          </button>
          <button
            type="button"
            onClick={() => navigate('/assistant')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg2)] hover:bg-[var(--cg-bg)] text-[var(--cg-fg)] whitespace-nowrap transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5 text-[var(--cg-lo)]" />
            <span>{t('assistant.title')}</span>
          </button>
          <button
            type="button"
            onClick={() => navigate('/contracts')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg2)] hover:bg-[var(--cg-bg)] text-[var(--cg-fg)] whitespace-nowrap transition-colors"
          >
            <Play className="w-3.5 h-3.5 text-[var(--cg-ac)]" />
            <span>{t('nav.contracts')}</span>
          </button>
        </div>
      </section>

      {/* Primary KPI Grid */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <InteractiveCard delay={0.02} onClick={() => navigate('/contracts')} className="p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-xs font-medium text-[var(--cg-mu)]">
                <span className="w-7 h-7 rounded-lg bg-[var(--cg-ac)]/15 text-[var(--cg-ac)] flex items-center justify-center shrink-0">
                  <FileText className="w-3.5 h-3.5" />
                </span>
                <span>{t('dashboard.totalContracts')}</span>
              </div>
              <div className="mt-2.5 text-3xl font-display font-bold text-[var(--cg-fg)]">
                <AnimatedNumber value={m.totalUploadedContracts} />
              </div>
              <div className="mt-1 text-xs text-[var(--cg-mu)] tabular-nums">
                {m.awaitingAnalysis} {t('dashboard.awaitingAnalysis').toLowerCase()}
              </div>
            </div>
            <MiniSparkline values={sparkUploads} color="#C2A15F" />
          </div>
        </InteractiveCard>

        <InteractiveCard delay={0.05} onClick={() => navigate('/analysis')} className="p-5">
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 text-xs font-medium text-[var(--cg-mu)]">
                <span className="w-7 h-7 rounded-lg bg-[var(--cg-bg)] text-[var(--cg-ac)] flex items-center justify-center shrink-0">
                  <Cpu className="w-3.5 h-3.5" />
                </span>
                <span>{t('dashboard.analyzedContracts')}</span>
              </div>
              <div className="mt-2.5 text-3xl font-display font-bold text-[var(--cg-fg)]">
                <AnimatedNumber value={m.totalContractsAnalyzed} />
              </div>
              <div className="mt-1 text-xs font-medium text-[var(--cg-ac)] tabular-nums">
                {t('dashboard.ofPortfolio', { pct: analyzedPct })}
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
                  className="text-[var(--cg-bd)]"
                />
                <circle
                  cx="28"
                  cy="28"
                  r="22"
                  fill="none"
                  stroke="#C2A15F"
                  strokeWidth="5"
                  strokeLinecap="round"
                  strokeDasharray={138.2}
                  strokeDashoffset={138.2 - (138.2 * analyzedPct) / 100}
                  className="transition-all duration-500"
                />
              </svg>
              <span className="absolute text-[11px] font-mono font-semibold tabular-nums text-[var(--cg-fg)]">
                {analyzedPct}%
              </span>
            </div>
          </div>
        </InteractiveCard>

        <InteractiveCard delay={0.08} onClick={() => navigate('/risks')} className="p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-xs font-medium text-[var(--cg-mu)]">
                <span className="w-7 h-7 rounded-lg bg-[var(--cg-hib)] text-[var(--cg-hi)] flex items-center justify-center shrink-0">
                  <ShieldAlert className="w-3.5 h-3.5" />
                </span>
                <span>{t('dashboard.highRiskContracts')}</span>
              </div>
              <div className="mt-2.5 text-3xl font-display font-bold text-[var(--cg-hi)]">
                <AnimatedNumber value={m.highRiskContracts} />
              </div>
              <div className="mt-1 text-xs text-[var(--cg-mu)] tabular-nums">
                {t('dashboard.mediumLowSummary', {
                  medium: m.mediumRiskContracts,
                  low: m.lowRiskContracts,
                })}
              </div>
            </div>
            <MiniSparkline values={sparkHighRisk} color="#E07A70" />
          </div>
        </InteractiveCard>

        <InteractiveCard delay={0.11} onClick={() => navigate('/review')} className="p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-xs font-medium text-[var(--cg-mu)]">
                <span className="w-7 h-7 rounded-lg bg-[var(--cg-mdb)] text-[var(--cg-md)] flex items-center justify-center shrink-0">
                  <UserCheck className="w-3.5 h-3.5" />
                </span>
                <span>{t('dashboard.pendingReviews')}</span>
              </div>
              <div className="mt-2.5 text-3xl font-display font-bold text-[var(--cg-md)]">
                <AnimatedNumber value={m.pendingReviews} />
              </div>
              <div className="mt-1 text-xs text-[var(--cg-mu)]">
                {m.contractsRequiringReview} {t('dashboard.requiringReview').toLowerCase()}
              </div>
            </div>
            <span
              className={`font-mono text-[11px] font-semibold ${
 m.pendingReviews === 0
 ? 'text-[var(--cg-lo)]'
 : 'text-[var(--cg-md)] '
 }`}
            >
              {m.pendingReviews === 0 ? t('dashboard.statusClear') : t('dashboard.statusActionReq')}
            </span>
          </div>
        </InteractiveCard>

        <InteractiveCard delay={0.14} onClick={() => navigate('/verification')} className="p-5">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-[var(--cg-mu)]">
              <span className="w-7 h-7 rounded-lg bg-[var(--cg-lob)] text-[var(--cg-lo)] flex items-center justify-center shrink-0">
                <ShieldCheck className="w-3.5 h-3.5" />
              </span>
              <span>{t('dashboard.verificationRate')}</span>
            </div>
            <div className="mt-2.5 text-3xl font-display font-bold text-[var(--cg-lo)]">
              {verificationStats.rate !== null ? (
                <AnimatedNumber value={verificationStats.rate} suffix="%" />
              ) : (
                <span className="text-xl text-[var(--cg-mu)]">{t('dashboard.noFindingsYet')}</span>
              )}
            </div>
            <div className="mt-1 text-xs text-[var(--cg-mu)] tabular-nums">
              {t('dashboard.verifiedOfTotal', {
                agreed: verificationStats.agreedFindings,
                total: verificationStats.totalFindings,
              })}
            </div>
          </div>
        </InteractiveCard>

        <InteractiveCard delay={0.16} onClick={() => navigate('/contracts')} className="p-5">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-[var(--cg-mu)]">
              <span className="w-7 h-7 rounded-lg bg-[var(--cg-lob)] text-[var(--cg-lo)] flex items-center justify-center shrink-0">
                <Languages className="w-3.5 h-3.5" />
              </span>
              <span>{t('dashboard.languageIssues')}</span>
            </div>
            <div className="mt-2.5 text-3xl font-display font-bold text-[var(--cg-fg)]">
              <AnimatedNumber value={m.contractsWithLanguageIssues} />
            </div>
            <div className="mt-1 text-xs text-[var(--cg-mu)] tabular-nums">
              {t('dashboard.nlpAuditedContracts', { count: nlpStats.analyzedNlpCount })}
            </div>
          </div>
        </InteractiveCard>

        <InteractiveCard delay={0.18} onClick={() => navigate('/assistant')} className="p-5">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-[var(--cg-mu)]">
              <span className="w-7 h-7 rounded-lg bg-[var(--cg-ac)]/10 text-[var(--cg-ac)] flex items-center justify-center shrink-0">
                <Bot className="w-3.5 h-3.5" />
              </span>
              <span>{t('dashboard.assistantSessions')}</span>
            </div>
            <div className="mt-2.5 text-3xl font-display font-bold text-[var(--cg-fg)]">
              <AnimatedNumber value={m.recentAssistantCount} />
            </div>
            <div className="mt-1 text-xs text-[var(--cg-mu)]">
              {t('dashboard.evidenceGroundedRag')}
            </div>
          </div>
        </InteractiveCard>

        <InteractiveCard delay={0.2} onClick={() => navigate('/usage')} className="p-5">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-[var(--cg-mu)]">
              <span className="w-7 h-7 rounded-lg bg-[var(--cg-ac)]/15 text-[var(--cg-ac)] flex items-center justify-center shrink-0">
                <Coins className="w-3.5 h-3.5" />
              </span>
              <span>{t('dashboard.aiUsageCost')}</span>
            </div>
            <div className="mt-2.5 text-3xl font-display font-bold text-[var(--cg-fg)]">
              <AnimatedNumber value={m.totalCostUsd} decimals={4} prefix="$" />
            </div>
            <div className="mt-1 text-xs text-[var(--cg-mu)] font-mono tabular-nums">
              {t('dashboard.tokensCap', {
                tokens: formatNumber(m.totalTokens, i18n.language),
                cap: formatCurrency(budgetData?.monthlyBudgetUsd ?? 50, i18n.language, 'USD', 0),
              })}
            </div>
          </div>
        </InteractiveCard>
      </section>

      {/* Quick Actions Strip */}
      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {quickActions.map((act) => {
          const Icon = act.Icon;
          return (
            <button
              key={act.path}
              type="button"
              onClick={() => navigate(act.path)}
              className="group text-start p-3.5 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] hover:border-[var(--cg-ac)]/50 hover:shadow-sm transition-all flex items-center gap-3"
            >
              <div className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${act.accent}`}>
                <Icon className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[var(--cg-fg)] group-hover:text-[var(--cg-ac)] truncate transition-colors">
                  {act.label}
                </div>
                <div className="text-[11px] text-[var(--cg-mu)] truncate">{act.sub}</div>
              </div>
            </button>
          );
        })}
      </section>

      {/* Multilingual & NLP Intelligence + Language Distribution + Assistant Conversations */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-display font-bold text-[var(--cg-fg)]">
              {t('dashboard.nlpIntelligence')}
            </h3>
            <span className="font-mono text-xs text-[var(--cg-lo)]">
              {t('dashboard.nlpAnalyzedCount', { count: nlpStats.analyzedNlpCount })}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-[var(--cg-doc)] border border-[var(--cg-bd)]">
              <div className="text-[var(--cg-mu)]">{t('dashboard.spellingFindings')}</div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums text-[var(--cg-fg)]">
                {nlpStats.spellingTotal}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-[var(--cg-doc)] border border-[var(--cg-bd)]">
              <div className="text-[var(--cg-mu)]">{t('dashboard.grammarFindings')}</div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums text-[var(--cg-fg)]">
                {nlpStats.grammarTotal}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-[var(--cg-doc)] border border-[var(--cg-bd)]">
              <div className="text-[var(--cg-mu)]">{t('dashboard.avgReadability')}</div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums text-[var(--cg-lo)]">
                {nlpStats.readabilityAvg}/100
              </div>
            </div>
            <div className="p-3 rounded-lg bg-[var(--cg-doc)] border border-[var(--cg-bd)]">
              <div className="text-[var(--cg-mu)]">{t('dashboard.extractedEntities')}</div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums text-[var(--cg-ac)]">
                {nlpStats.entityTotal}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-[var(--cg-doc)] border border-[var(--cg-bd)]">
              <div className="text-[var(--cg-mu)]">{t('dashboard.nlpClauses')}</div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums text-[var(--cg-fg)]">
                {nlpStats.clausesTotal}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-[var(--cg-doc)] border border-[var(--cg-bd)]">
              <div className="text-[var(--cg-mu)]">{t('dashboard.semanticContradictions')}</div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums text-[var(--cg-hi)]">
                {nlpStats.semanticContradictions}
              </div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-3 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-display font-bold text-[var(--cg-fg)] flex items-center gap-1.5">
              <Globe2 className="w-4 h-4 text-[var(--cg-lo)]" />
              <span>{t('dashboard.languageDistribution')}</span>
            </h3>
          </div>
          {languageDistribution.length === 0 ? (
            <p className="text-xs text-[var(--cg-mu)]">{t('common.noData')}</p>
          ) : (
            <div className="divide-y divide-[var(--cg-bd)] text-xs">
              {languageDistribution.map((item) => {
                const def = getLanguageDefinition(item.code);
                return (
                  <div key={item.code} className="py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-medium text-[var(--cg-fg)]">{def.nativeName}</span>{' '}
                      <span className="text-[var(--cg-mu)]">({def.englishName})</span>
                    </div>
                    <span className="font-mono font-semibold text-[var(--cg-ac)] tabular-nums">
                      {item.count}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="lg:col-span-4 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-display font-bold text-[var(--cg-fg)]">
              {t('dashboard.recentConversations')}
            </h3>
            <button
              type="button"
              onClick={() => navigate('/assistant')}
              className="text-xs font-semibold text-[var(--cg-ac)] hover:underline"
            >
              {t('dashboard.openLink')}
            </button>
          </div>
          {recentConversations.length === 0 ? (
            <div className="text-xs text-[var(--cg-mu)] space-y-2">
              <p>{t('dashboard.noConversationsYet')}</p>
              <button
                type="button"
                onClick={() => navigate('/assistant')}
                className="text-[var(--cg-lo)] font-semibold hover:underline"
              >
                {t('dashboard.startFirstQa')}
              </button>
            </div>
          ) : (
            <div className="divide-y divide-[var(--cg-bd)] text-xs">
              {recentConversations.map((conv) => (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => navigate('/assistant')}
                  className="w-full py-2.5 text-start hover:bg-[var(--cg-bg)] px-1.5 -mx-1.5 rounded transition-colors flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-[var(--cg-fg)] truncate">
                      {conv.title}
                    </div>
                    <div className="text-[11px] text-[var(--cg-mu)] truncate">
                      {conv.contractName || t('assistant.portfolioShort')} · {conv.messageCount}{' '}
                      {t('assistant.msgs')}
                    </div>
                  </div>
                  <ArrowRight className="w-3.5 h-3.5 text-[var(--cg-mu)] shrink-0" />
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Risk Exposure Overview */}
      <section className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <h3 className="text-sm font-display font-bold text-[var(--cg-fg)]">
            {t('dashboard.riskExposure')}
          </h3>
          <button
            type="button"
            onClick={() => navigate('/risks')}
            className="text-xs font-semibold text-[var(--cg-ac)] hover:underline flex items-center gap-1"
          >
            <span>{t('dashboard.inspectRiskRegister')}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[
            {
              label: translateSeverity('CRITICAL', t),
              count: sevMap.CRITICAL || 0,
              color: 'text-[var(--cg-hi)]',
              surface: 'bg-[var(--cg-hib)] border-[var(--cg-hi)]/20',
              Icon: ShieldAlert,
            },
            {
              label: translateSeverity('HIGH', t),
              count: sevMap.HIGH || 0,
              color: 'text-[var(--cg-hi)]',
              surface: 'bg-[var(--cg-hib)]  border-[var(--cg-hi)]/20',
              Icon: AlertTriangle,
            },
            {
              label: translateSeverity('MEDIUM', t),
              count: sevMap.MEDIUM || 0,
              color: 'text-[var(--cg-md)]',
              surface: 'bg-[var(--cg-mdb)] border-[var(--cg-md)]/25',
              Icon: AlertCircle,
            },
            {
              label: translateSeverity('LOW', t),
              count: sevMap.LOW || 0,
              color: 'text-[var(--cg-lo)]',
              surface: 'bg-[var(--cg-lob)]  border-[var(--cg-lo)]/30',
              Icon: CheckCircle2,
            },
          ].map((item) => {
            const Icon = item.Icon;
            return (
              <div
                key={item.label}
                className={`p-3.5 rounded-[var(--cg-radius)] border flex items-center justify-between ${item.surface}`}
              >
                <div>
                  <div className={`text-xs font-semibold flex items-center gap-1.5 ${item.color}`}>
                    <Icon className="w-3.5 h-3.5" />
                    <span>{item.label}</span>
                  </div>
                  <div className="mt-1 text-xl font-bold font-mono tabular-nums text-[var(--cg-fg)]">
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
        <div className="lg:col-span-7 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 shadow-xs">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-display font-bold text-[var(--cg-fg)]">
              {t('dashboard.analysisActivity')}
            </h3>
            <span className="text-xs font-mono text-[var(--cg-mu)]">
              {t('dashboard.runsCount', { count: filteredAnalyses.length })}
            </span>
          </div>
          {timelineSeries.length === 0 ? (
            <div className="h-60 flex items-center justify-center text-xs text-[var(--cg-mu)]">
              {t('dashboard.noActivityWindow')}
            </div>
          ) : (
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={timelineSeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#303432" strokeOpacity={0.5} vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#8E938D' }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#8E938D' }} />
                  <Tooltip />
                  <Area
                    type="monotone"
                    dataKey="analyzed"
                    name={t('dashboard.analysesSeries')}
                    stroke="#C2A15F"
                    fill="#C2A15F"
                    fillOpacity={0.18}
                    strokeWidth={2.2}
                  />
                  <Area
                    type="monotone"
                    dataKey="highRisk"
                    name={t('dashboard.highCriticalSeries')}
                    stroke="#E07A70"
                    fill="#E07A70"
                    fillOpacity={0.18}
                    strokeWidth={2.2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="lg:col-span-5 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 shadow-xs">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-display font-bold text-[var(--cg-fg)]">
              {t('dashboard.riskDistribution')}
            </h3>
          </div>

          {donutData.length === 0 ? (
            <div className="h-60 flex items-center justify-center text-xs text-[var(--cg-mu)]">
              {t('dashboard.completeAnalysisDonut')}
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
                        <Cell key={entry.band} fill={DONUT_COLORS[entry.band] || '#C2A15F'} />
                      ))}
                    </Pie>
                    <Tooltip />
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-lg font-bold tabular-nums text-[var(--cg-fg)]">
                    {m.totalContractsAnalyzed}
                  </span>
                  <span className="text-[11px] text-[var(--cg-mu)]">
                    {t('dashboard.analyzedBadge')}
                  </span>
                </div>
              </div>

              <div className="space-y-2.5 text-xs">
                {(data.riskDistribution || []).map((d) => {
                  const bandLabel =
                    d.band === 'Critical / High'
                      ? t('dashboard.bandCriticalHigh')
                      : d.band === 'Medium'
                        ? t('dashboard.bandMedium')
                        : d.band === 'Low'
                          ? t('dashboard.bandLow')
                          : d.band;
                  return (
                    <button
                      key={d.band}
                      type="button"
                      onClick={() => {
                        const q = d.band === 'Low' ? 'LOW' : d.band === 'Medium' ? 'MEDIUM' : 'HIGH';
                        navigate(`/contracts?risk=${q}`);
                      }}
                      className="w-full flex items-center justify-between p-2 rounded-lg hover:bg-[var(--cg-bg)] transition-colors"
                    >
                      <span className="flex items-center gap-2 font-medium text-[var(--cg-fg)]">
                        <span
                          className="w-2.5 h-2.5 rounded-sm shrink-0"
                          style={{ backgroundColor: DONUT_COLORS[d.band] || '#C2A15F' }}
                        />
                        {bandLabel}
                      </span>
                      <span className="font-mono tabular-nums text-[var(--cg-mu)]">
                        {d.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Secondary Charts */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 shadow-xs">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-display font-bold text-[var(--cg-fg)]">
              {t('dashboard.categoryBreakdown')}
            </h3>
            <span className="text-xs text-[var(--cg-mu)]">{t('dashboard.byDocType')}</span>
          </div>
          {categoryBreakdown.length === 0 ? (
            <div className="h-48 flex items-center justify-center text-xs text-[var(--cg-mu)]">
              {t('dashboard.uploadCategoryHint')}
            </div>
          ) : (
            <div className="h-48">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={categoryBreakdown} layout="vertical">
                  <CartesianGrid strokeDasharray="3 3" stroke="#303432" strokeOpacity={0.5} horizontal={false} />
                  <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#8E938D' }} />
                  <YAxis type="category" dataKey="name" width={130} tick={{ fontSize: 11, fill: '#8E938D' }} />
                  <Tooltip />
                  <Bar dataKey="count" name={t('nav.contracts')} fill="#C2A15F" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 shadow-xs">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-display font-bold text-[var(--cg-fg)]">
              {t('dashboard.modelUsageComparison')}
            </h3>
            <button
              type="button"
              onClick={() => navigate('/usage')}
              className="text-xs font-semibold text-[var(--cg-ac)] hover:underline"
            >
              {t('dashboard.costAndBudget')}
            </button>
          </div>
          {!usageData?.byModel.length ? (
            <div className="h-48 flex items-center justify-center text-xs text-[var(--cg-mu)]">
              {t('dashboard.noModelCalls')}
            </div>
          ) : (
            <div className="h-48">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={usageData.byModel}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#303432" strokeOpacity={0.5} vertical={false} />
                  <XAxis dataKey="model" tick={{ fontSize: 11, fill: '#8E938D' }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#8E938D' }} />
                  <Tooltip />
                  <Bar dataKey="calls" name={t('dashboard.gatewayCallsSeries')} fill="#D9A94E" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </section>

      {/* Recent Contracts & Live Activity */}
      <section className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <div className="xl:col-span-2 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] overflow-hidden shadow-xs">
          <div className="px-5 py-4 border-b border-[var(--cg-bd)] flex items-center justify-between">
            <h3 className="text-sm font-display font-bold text-[var(--cg-fg)]">
              {t('dashboard.recentContracts')}
            </h3>
            <button
              type="button"
              onClick={() => navigate('/contracts')}
              className="text-xs font-semibold text-[var(--cg-ac)] hover:underline flex items-center gap-1"
            >
              <span>{t('dashboard.allContractsLink')}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {recentContracts.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={FileText}
                title={t('dashboard.emptyContracts')}
                description={t('dashboard.uploadCategoryHint')}
                actionLabel={t('dashboard.uploadFirst')}
                onAction={() => navigate('/upload')}
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-start text-sm">
                <thead className="border-b border-[var(--cg-bd)] bg-[var(--cg-bg)] text-xs text-[var(--cg-mu)]">
                  <tr>
                    <th className="px-5 py-3 font-medium">{t('contracts.tableDocument')}</th>
                    <th className="px-4 py-3 font-medium">{t('contracts.language')}</th>
                    <th className="px-4 py-3 font-medium text-end">{t('contracts.nlpQuality')}</th>
                    <th className="px-4 py-3 font-medium">{t('contracts.riskBand')}</th>
                    <th className="px-5 py-3 font-medium text-end">{t('common.actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--cg-bd)]">
                  {recentContracts.map((c) => {
                    const lang = getLanguageDefinition(c.primaryLanguage);
                    return (
                      <tr
                        key={c.documentId}
                        className="hover:bg-[var(--cg-bg)] transition-colors"
                      >
                        <td className="px-5 py-3">
                          <div className="font-medium text-[var(--cg-fg)] truncate max-w-[240px]">
                            {c.fileName}
                          </div>
                          <div className="text-xs text-[var(--cg-mu)]">
                            {getLegalDocumentTypeLabel(c.category as any)} · {c.pageCount}p
                          </div>
                        </td>
                        <td className="px-4 py-3 text-xs font-mono text-[var(--cg-lo)]">
                          {lang.nativeName} ({lang.code.toUpperCase()})
                        </td>
                        <td className="px-4 py-3 text-end font-mono text-xs tabular-nums">
                          {c.overallQualityScore !== null && c.overallQualityScore !== undefined
                            ? `${c.overallQualityScore}/100`
                            : '—'}
                        </td>
                        <td className="px-4 py-3">
                          <RiskBandBadge band={c.riskBand} />
                        </td>
                        <td className="px-5 py-3 text-end">
                          <button
                            type="button"
                            onClick={() =>
                              navigate(c.analysisId ? `/analysis/${c.analysisId}` : `/contracts/${c.documentId}`)
                            }
                            className="text-xs font-semibold text-[var(--cg-ac)] hover:underline whitespace-nowrap"
                          >
                            {t('common.openWorkspace')}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Provider Config & Recent Gateway Activity */}
        <div className="space-y-6">
          <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 shadow-xs">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-display font-bold text-[var(--cg-fg)]">
                {t('dashboard.providerHealth')}
              </h3>
              <button
                type="button"
                onClick={() => navigate('/models')}
                className="text-xs font-semibold text-[var(--cg-ac)] hover:underline"
              >
                {t('dashboard.inspectLink')}
              </button>
            </div>
            <div className="divide-y divide-[var(--cg-bd)]">
              {providerHealth.map((p) => (
                <div key={p.provider} className="py-2.5 flex items-center justify-between text-xs">
                  <span className="font-medium capitalize text-[var(--cg-fg)]">
                    {p.provider}
                  </span>
                  <span
                    className={`font-mono ${
 p.configured
 ? 'text-[var(--cg-lo)]'
 : 'text-[var(--cg-mu)]'
 }`}
                  >
                    {p.configured ? translateStatus('CONFIGURED', t) : translateStatus('NOT_CONFIGURED', t)}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 shadow-xs">
            <h3 className="text-sm font-display font-bold text-[var(--cg-fg)] mb-3">
              {t('dashboard.recentActivity')}
            </h3>
            {recentActivity.length === 0 ? (
              <p className="text-xs text-[var(--cg-mu)]">
                {t('dashboard.noGatewayCalls')}
              </p>
            ) : (
              <div className="divide-y divide-[var(--cg-bd)]">
                {recentActivity.slice(0, 6).map((act) => (
                  <button
                    key={act.id}
                    type="button"
                    onClick={() => navigate('/workflow')}
                    className="w-full py-2.5 text-xs flex items-center justify-between gap-2 text-start hover:bg-[var(--cg-bg)] px-1.5 -mx-1.5 rounded transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-[var(--cg-fg)] truncate">
                        {act.provider} · {(act.operation || 'execution').replace(/_/g, ' ')}
                      </div>
                      <div className="text-[var(--cg-mu)] font-mono truncate text-[11px]">
                        {act.model} · {formatTime(act.createdAt, i18n.language)}
                      </div>
                    </div>
                    <span
                      className={`font-mono shrink-0 ${
 act.status === 'SUCCESS'
 ? 'text-[var(--cg-lo)]'
 : 'text-[var(--cg-hi)]'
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
