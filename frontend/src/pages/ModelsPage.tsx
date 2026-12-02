import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Cpu,
  MinusCircle,
  Scale,
  Search,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { ComplexityLevel, ModelMetadata, ProviderId } from '../../../shared/types.ts';
import { PageHeader, TableSkeleton, useToast } from '../components/UIPrimitives.tsx';
import { apiRequest } from '../services/api.ts';

interface ProviderHealthItem {
  provider: ProviderId;
  configured: boolean;
  healthy: boolean;
  status: string;
  latencyMs: number | null;
  message: string;
}

const PROVIDER_META: Record<
  ProviderId,
  { accentText: string; accentBorder: string; accentDot: string; label: string }
> = {
  gemini: {
    label: 'Google Gemini',
    accentText: 'text-[#246BFD] dark:text-[#19D5E8]',
    accentBorder: 'border-[#246BFD]/30 dark:border-[#246BFD]/40',
    accentDot: 'bg-[#246BFD]',
  },
  groq: {
    label: 'Groq Cloud',
    accentText: 'text-[#F97316] dark:text-[#FF9F43]',
    accentBorder: 'border-[#F97316]/30 dark:border-[#F97316]/40',
    accentDot: 'bg-[#F97316]',
  },
  openrouter: {
    label: 'OpenRouter',
    accentText: 'text-[#7957FF] dark:text-[#A78BFA]',
    accentBorder: 'border-[#7957FF]/30 dark:border-[#7957FF]/40',
    accentDot: 'bg-[#7957FF]',
  },
  ollama: {
    label: 'Ollama Local',
    accentText: 'text-[#13A878] dark:text-[#13C7A5]',
    accentBorder: 'border-[#13C7A5]/30 dark:border-[#13C7A5]/40',
    accentDot: 'bg-[#13C7A5]',
  },
};

function ProviderStatusLabel({ status, isOllama }: { status: string; isOllama?: boolean }) {
  if (status === 'READY') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-mono text-[#13A878] dark:text-[#34D399]">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        <span>READY</span>
      </span>
    );
  }
  if (status === 'CONFIGURED') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-mono text-[#246BFD] dark:text-[#19D5E8]">
        <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
        <span>CONFIGURED</span>
      </span>
    );
  }
  if (status === 'NOT_CONFIGURED') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-mono text-[#5A6786] dark:text-[#96A7CC]">
        <MinusCircle className="w-3.5 h-3.5 shrink-0" />
        <span>NOT CONFIGURED</span>
      </span>
    );
  }
  if (status === 'UNREACHABLE' && isOllama) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-mono text-[#C4820A] dark:text-[#FBBF24]">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
        <span>UNREACHABLE</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-mono text-[#E5484D] dark:text-[#F87171]">
      <XCircle className="w-3.5 h-3.5 shrink-0" />
      <span>{status}</span>
    </span>
  );
}

interface FixedTierRow {
  level: ComplexityLevel;
  provider: ProviderId;
  modelId: string;
  configured: boolean;
  scoreRange: string;
  fallbackProvider?: ProviderId;
  fallbackModel?: string;
}

export function ModelsPage() {
  const navigate = useNavigate();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const [checkingHealth, setCheckingHealth] = useState(false);
  const [healthResults, setHealthResults] = useState<ProviderHealthItem[] | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [familyFilter, setFamilyFilter] = useState('ALL');
  const [privacyFilter, setPrivacyFilter] = useState<'ALL' | 'CLOUD_API' | 'SELF_HOSTED_LOCAL'>('ALL');

  const { data: modelsData, isLoading } = useQuery({
    queryKey: ['models'],
    queryFn: () => apiRequest<{ models: ModelMetadata[]; recentExecutions: any[] }>('/models'),
  });

  const { data: routingData } = useQuery({
    queryKey: ['routing'],
    queryFn: () =>
      apiRequest<{
        defaultRoutingMode?: string;
        fallbackEnabled: boolean;
        routingPolicyVersion?: string;
        fixedRouting?: FixedTierRow[];
        verificationModel?: {
          role: 'VERIFIER';
          provider: ProviderId;
          modelId: string;
          configured: boolean;
          label: string;
        };
      }>('/routing'),
  });

  const runHealthChecks = async () => {
    setCheckingHealth(true);
    try {
      const res = await apiRequest<{ providers: ProviderHealthItem[]; models: ModelMetadata[] }>(
        '/models/health'
      );
      setHealthResults(res.providers);
      await queryClient.invalidateQueries({ queryKey: ['models'] });
      await queryClient.invalidateQueries({ queryKey: ['routing'] });
      pushToast('info', 'Provider health diagnostics updated');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Health check failed');
    } finally {
      setCheckingHealth(false);
    }
  };

  const models = modelsData?.models || [];
  const executions = modelsData?.recentExecutions || [];

  const families = useMemo(() => {
    const set = new Set(models.map((m) => m.family).filter(Boolean));
    return ['ALL', ...Array.from(set).sort()];
  }, [models]);

  const filteredModels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return models.filter((m) => {
      if (familyFilter !== 'ALL' && m.family !== familyFilter) return false;
      if (privacyFilter !== 'ALL' && m.privacyClassification !== privacyFilter) return false;
      if (!q) return true;
      return (
        m.displayName.toLowerCase().includes(q) ||
        m.modelId.toLowerCase().includes(q) ||
        m.provider.toLowerCase().includes(q) ||
        m.family.toLowerCase().includes(q)
      );
    });
  }, [models, searchQuery, familyFilter, privacyFilter]);

  if (isLoading) return <TableSkeleton rows={6} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Model Registry"
        actions={
          <>
            <button
              type="button"
              onClick={runHealthChecks}
              disabled={checkingHealth}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD] hover:bg-[#EDF1FA] dark:hover:bg-[#15204B] disabled:opacity-50 whitespace-nowrap transition-colors"
            >
              <Activity className="w-3.5 h-3.5 text-[#246BFD] dark:text-[#19D5E8]" />
              <span>{checkingHealth ? 'Checking...' : 'Run Health Check'}</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/models/compare')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-gradient-to-r from-[#246BFD] to-[#19D5E8] hover:brightness-105 text-white whitespace-nowrap transition-all shadow-xs"
            >
              <Scale className="w-3.5 h-3.5" />
              <span>Compare Models</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </>
        }
      />

      {/* Provider Health & Routing Policy */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] p-5 space-y-4 shadow-xs">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
              AI Gateway Providers
            </h2>
            <span className="text-xs font-mono text-[#5A6786] dark:text-[#96A7CC] tabular-nums">
              {models.filter((m) => m.configured).length} / {models.length} models active
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {(['gemini', 'groq', 'openrouter', 'ollama'] as ProviderId[]).map((pid) => {
              const meta = PROVIDER_META[pid];
              const hr = healthResults?.find((h) => h.provider === pid);
              const configured = models.some((m) => m.provider === pid && m.configured);
              const initialUnreachable = models.some(
                (m) => m.provider === pid && m.availability === 'UNREACHABLE'
              );
              const statusText = hr
                ? hr.status
                : !configured
                  ? 'NOT_CONFIGURED'
                  : initialUnreachable
                    ? 'UNREACHABLE'
                    : 'CONFIGURED';

              const statusDescription = hr
                ? hr.status === 'NOT_CONFIGURED' && pid === 'openrouter'
                  ? 'Set OPENROUTER_API_KEY in Secrets.'
                  : hr.message
                : !configured
                  ? pid === 'openrouter'
                    ? 'Set OPENROUTER_API_KEY in Secrets.'
                    : 'Set API key in Secrets.'
                  : initialUnreachable
                    ? 'Local Ollama unreachable; cloud routing active.'
                    : 'Run health check to verify.';

              return (
                <div
                  key={pid}
                  className={`p-4 rounded-lg border ${meta.accentBorder} bg-[#F5F7FC] dark:bg-[#070B1E] space-y-1.5`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={`inline-flex items-center gap-2 text-xs font-bold ${meta.accentText}`}>
                      <span className={`w-2 h-2 rounded-full ${meta.accentDot}`} />
                      {meta.label}
                    </span>
                    <ProviderStatusLabel status={statusText} isOllama={pid === 'ollama'} />
                  </div>
                  <p className="text-xs text-[#5A6786] dark:text-[#96A7CC] leading-relaxed">
                    {statusDescription}
                  </p>
                  {hr?.latencyMs !== null && hr?.latencyMs !== undefined && (
                    <div className="text-[11px] font-mono text-[#5A6786] dark:text-[#96A7CC] tabular-nums">
                      Probe latency: {hr.latencyMs}ms
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Two-Primary + Independent Verification Routing */}
        <div className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] p-5 space-y-4 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
              Two-Model Routing &amp; Verification
            </h2>
            <span className="text-[11px] font-mono text-[#246BFD] dark:text-[#19D5E8]">
              {routingData?.routingPolicyVersion || '2026-12-two-model-v4'}
            </span>
          </div>
          <div className="space-y-2.5">
            {(routingData?.fixedRouting || [
              {
                level: 'LOW' as ComplexityLevel,
                provider: 'groq' as ProviderId,
                modelId: 'openai/gpt-oss-120b',
                configured: models.some((m) => m.provider === 'groq' && m.configured),
                scoreRange: '0–35',
                fallbackProvider: 'gemini' as ProviderId,
                fallbackModel: 'gemini-4-hydrogen',
              },
              {
                level: 'HIGH' as ComplexityLevel,
                provider: 'gemini' as ProviderId,
                modelId: 'gemini-4-hydrogen',
                configured: models.some((m) => m.provider === 'gemini' && m.configured),
                scoreRange: '36–100',
                fallbackProvider: 'groq' as ProviderId,
                fallbackModel: 'openai/gpt-oss-120b',
              },
            ]).map((tier) => (
              <div
                key={tier.level}
                className="px-3.5 py-2.5 rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] space-y-1"
              >
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span className="font-mono text-[#0B1230] dark:text-[#F1F5FD]">
                    PRIMARY · {tier.level} ({tier.scoreRange})
                  </span>
                  <span
                    className={`font-mono text-[11px] ${
                      tier.configured
                        ? 'text-[#13A878] dark:text-[#34D399]'
                        : 'text-[#E5484D] dark:text-[#F87171]'
                    }`}
                  >
                    {tier.configured ? 'CONFIGURED' : 'UNCONFIGURED'}
                  </span>
                </div>
                <div className="font-mono text-[11px] text-[#0B1230] dark:text-[#F1F5FD] truncate">
                  {tier.provider} · {tier.modelId}
                </div>
                {tier.fallbackProvider && (
                  <div className="font-mono text-[10px] text-[#5A6786] dark:text-[#96A7CC] truncate">
                    Auto Failover: {tier.fallbackProvider} · {tier.fallbackModel}
                  </div>
                )}
              </div>
            ))}

            {/* Dedicated Independent Verification Card */}
            <div className="px-3.5 py-2.5 rounded-lg border border-[#7957FF]/35 bg-[#7957FF]/6 dark:bg-[#7957FF]/12 space-y-1">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span className="font-mono text-[#7957FF] dark:text-[#A78BFA]">
                  INDEPENDENT VERIFICATION ONLY
                </span>
                <span
                  className={`font-mono text-[11px] ${
                    (routingData?.verificationModel?.configured ??
                      models.some((m) => m.provider === 'openrouter' && m.configured))
                      ? 'text-[#13A878] dark:text-[#34D399]'
                      : 'text-[#C4820A] dark:text-[#FBBF24]'
                  }`}
                >
                  {(routingData?.verificationModel?.configured ??
                    models.some((m) => m.provider === 'openrouter' && m.configured))
                    ? 'CONFIGURED'
                    : 'UNAVAILABLE'}
                </span>
              </div>
              <div className="font-mono text-[11px] text-[#0B1230] dark:text-[#F1F5FD] truncate">
                {routingData?.verificationModel
                  ? `${routingData.verificationModel.provider} · ${routingData.verificationModel.modelId}`
                  : 'openrouter · openai/gpt-4o-mini'}
              </div>
              <div className="text-[10px] text-[#5A6786] dark:text-[#96A7CC]">
                Audits primary analysis findings; excluded from primary routing &amp; manual primary selection.
              </div>
            </div>
          </div>
          <div className="pt-2 border-t border-[#E2E8F4] dark:border-[#1E2A4A] flex items-center justify-between text-xs text-[#5A6786] dark:text-[#96A7CC]">
            <span>Mutual Failover (Groq ↔ Gemini)</span>
            <span
              className={`font-mono font-semibold ${
                routingData?.fallbackEnabled
                  ? 'text-[#13A878] dark:text-[#34D399]'
                  : 'text-[#5A6786] dark:text-[#96A7CC]'
              }`}
            >
              {routingData?.fallbackEnabled ? 'ENABLED' : 'DISABLED'}
            </span>
          </div>
        </div>
      </div>

      {/* Model Registry Table */}
      <div className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-[#E2E8F4] dark:border-[#1E2A4A] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Cpu className="w-4 h-4 text-[#246BFD] dark:text-[#19D5E8]" />
            <h2 className="text-sm font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
              Model Registry & Capabilities ({filteredModels.length})
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#5A6786] dark:text-[#96A7CC] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search model or provider..."
                className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD] w-52 focus:outline-none focus:border-[#246BFD]"
              />
            </div>

            <select
              value={familyFilter}
              onChange={(e) => setFamilyFilter(e.target.value)}
              aria-label="Filter by model family"
              className="px-2.5 py-1.5 text-xs rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD]"
            >
              {families.map((fam) => (
                <option key={fam} value={fam}>
                  {fam === 'ALL' ? 'All Families' : fam}
                </option>
              ))}
            </select>

            <select
              value={privacyFilter}
              onChange={(e) =>
                setPrivacyFilter(e.target.value as 'ALL' | 'CLOUD_API' | 'SELF_HOSTED_LOCAL')
              }
              aria-label="Filter by privacy classification"
              className="px-2.5 py-1.5 text-xs rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD]"
            >
              <option value="ALL">All Environments</option>
              <option value="CLOUD_API">Cloud API</option>
              <option value="SELF_HOSTED_LOCAL">Self-Hosted Local</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#5A6786] dark:text-[#96A7CC]">
              <tr>
                <th className="px-5 py-3 font-medium">Model</th>
                <th className="px-4 py-3 font-medium">Provider / Privacy</th>
                <th className="px-4 py-3 font-medium">Family</th>
                <th className="px-4 py-3 font-medium text-right">Context Window</th>
                <th className="px-4 py-3 font-medium text-right">Pricing / 1M Tok</th>
                <th className="px-4 py-3 font-medium">Roles</th>
                <th className="px-5 py-3 font-medium text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F4] dark:divide-[#1E2A4A]">
              {filteredModels.map((m) => {
                const key = `${m.provider}:${m.modelId}`;
                const pMeta = PROVIDER_META[m.provider];
                return (
                  <tr
                    key={key}
                    className="hover:bg-[#F5F7FC]/70 dark:hover:bg-[#15204B]/60 transition-colors"
                  >
                    <td className="px-5 py-3">
                      <div className="font-semibold text-[#0B1230] dark:text-[#F1F5FD]">
                        {m.displayName}
                      </div>
                      <div className="font-mono text-[11px] text-[#5A6786] dark:text-[#96A7CC]">
                        {m.modelId}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className={`capitalize font-semibold ${pMeta?.accentText || 'text-[#0B1230] dark:text-[#F1F5FD]'}`}>
                        {m.provider}
                      </div>
                      <div className="text-[11px] text-[#5A6786] dark:text-[#96A7CC]">
                        {m.privacyClassification === 'SELF_HOSTED_LOCAL'
                          ? 'Self-Hosted Local'
                          : 'Cloud API'}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono text-[#5A6786] dark:text-[#96A7CC]">
                      {m.family}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#0B1230] dark:text-[#F1F5FD]">
                      {m.contextWindow.toLocaleString()}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#0B1230] dark:text-[#F1F5FD]">
                      {m.pricingKnown && m.inputCostPer1MTokensUsd !== null
                        ? `$${m.inputCostPer1MTokensUsd} / $${m.outputCostPer1MTokensUsd}`
                        : 'Unknown'}
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-[#5A6786] dark:text-[#96A7CC]">
                      {m.roleSuitability.join(', ')}
                    </td>
                    <td className="px-5 py-3 text-right">
                      <div className="inline-flex justify-end">
                        <ProviderStatusLabel
                          status={m.availability}
                          isOllama={m.provider === 'ollama'}
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Recent Gateway Executions */}
      <div className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-[#E2E8F4] dark:border-[#1E2A4A]">
          <h2 className="text-sm font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
            Recent Gateway Executions ({executions.length})
          </h2>
        </div>
        {executions.length === 0 ? (
          <div className="p-6 text-xs text-[#5A6786] dark:text-[#96A7CC]">
            No gateway executions recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#5A6786] dark:text-[#96A7CC]">
                <tr>
                  <th className="px-5 py-3 font-medium">Operation</th>
                  <th className="px-4 py-3 font-medium">Provider / Model</th>
                  <th className="px-4 py-3 font-medium">Role</th>
                  <th className="px-4 py-3 font-medium text-right">Tokens</th>
                  <th className="px-4 py-3 font-medium text-right">Latency</th>
                  <th className="px-5 py-3 font-medium text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F4] dark:divide-[#1E2A4A]">
                {executions.map((e) => (
                  <tr
                    key={e.id}
                    className="hover:bg-[#F5F7FC]/60 dark:hover:bg-[#15204B]/50 transition-colors"
                  >
                    <td className="px-5 py-2.5 font-mono text-[#0B1230] dark:text-[#F1F5FD]">
                      {e.operation}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[#5A6786] dark:text-[#96A7CC]">
                      {e.provider}:{e.model}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[#5A6786] dark:text-[#96A7CC]">
                      {e.role}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#0B1230] dark:text-[#F1F5FD]">
                      {e.totalTokens ?? 'UNKNOWN'}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#0B1230] dark:text-[#F1F5FD]">
                      {e.latencyMs}ms
                    </td>
                    <td className="px-5 py-2.5 text-right font-mono font-semibold">
                      <span
                        className={
                          e.status === 'SUCCESS'
                            ? 'text-[#13A878] dark:text-[#34D399]'
                            : 'text-[#E5484D] dark:text-[#F87171]'
                        }
                      >
                        {e.status}
                      </span>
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
