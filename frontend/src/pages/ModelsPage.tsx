import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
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
import { formatNumber, translateApiError, translateStatus } from '../i18n/formatters.ts';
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
  { accentText: string; accentBorder: string; accentDot: string }
> = {
  gemini: {
    accentText: 'text-[var(--cg-ac)]',
    accentBorder: 'border-[var(--cg-ac)]/45',
    accentDot: 'bg-[var(--cg-ac)]',
  },
  groq: {
    accentText: 'text-[var(--cg-hi)]',
    accentBorder: 'border-[var(--cg-hi)]/40',
    accentDot: 'bg-[var(--cg-hib)]',
  },
  openrouter: {
    accentText: 'text-[var(--cg-ac)]',
    accentBorder: 'border-[var(--cg-ac)]/40',
    accentDot: 'bg-[var(--cg-ac)]/15',
  },
  ollama: {
    accentText: 'text-[var(--cg-lo)]',
    accentBorder: 'border-[var(--cg-lo)]/40',
    accentDot: 'bg-[var(--cg-lob)]',
  },
};

function ProviderStatusLabel({ status, isOllama }: { status: string; isOllama?: boolean }) {
  const { t } = useTranslation();
  const label = translateStatus(status, t);
  if (status === 'READY') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-mono text-[var(--cg-lo)]">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        <span>{label}</span>
      </span>
    );
  }
  if (status === 'CONFIGURED') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-mono text-[var(--cg-ac)]">
        <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
        <span>{label}</span>
      </span>
    );
  }
  if (status === 'NOT_CONFIGURED') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-mono text-[var(--cg-mu)]">
        <MinusCircle className="w-3.5 h-3.5 shrink-0" />
        <span>{label}</span>
      </span>
    );
  }
  if (status === 'UNREACHABLE' && isOllama) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-mono text-[var(--cg-md)]">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
        <span>{label}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-mono text-[var(--cg-hi)]">
      <XCircle className="w-3.5 h-3.5 shrink-0" />
      <span>{label}</span>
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
  const { t, i18n } = useTranslation();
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
      pushToast('info', t('models.healthUpdatedToast'));
    } catch (err) {
      pushToast('error', translateApiError(err, t, 'models.healthFailedToast'));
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
        title={t('nav.models')}
        actions={
          <>
            <button
              type="button"
              onClick={runHealthChecks}
              disabled={checkingHealth}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)] hover:bg-[var(--cg-bg)] disabled:opacity-50 whitespace-nowrap transition-colors"
            >
              <Activity className="w-3.5 h-3.5 text-[var(--cg-ac)]" />
              <span>{checkingHealth ? t('models.checking') : t('models.runHealthCheck')}</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/models/compare')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50 whitespace-nowrap transition-all shadow-xs"
            >
              <Scale className="w-3.5 h-3.5" />
              <span>{t('models.compareModels')}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </>
        }
      />

      {/* Provider Health & Routing Policy */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 space-y-4 shadow-xs">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-display font-bold text-[var(--cg-fg)]">
              {t('models.gatewayProviders')}
            </h2>
            <span className="text-xs font-mono text-[var(--cg-mu)] tabular-nums">
              {t('models.modelsActiveCount', {
                active: models.filter((m) => m.configured).length,
                total: models.length,
              })}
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
                  ? t('models.setOpenRouterSecret')
                  : hr.message
                : !configured
                  ? pid === 'openrouter'
                    ? t('models.setOpenRouterSecret')
                    : t('models.setApiKeySecret')
                  : initialUnreachable
                    ? t('models.ollamaUnreachableHint')
                    : t('models.runCheckHint');

              return (
                <div
                  key={pid}
                  className={`p-4 rounded-lg border ${meta.accentBorder} bg-[var(--cg-bg)] space-y-1.5`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={`inline-flex items-center gap-2 text-xs font-bold ${meta.accentText}`}>
                      <span className={`w-2 h-2 rounded-[2px] ${meta.accentDot}`} />
                      {t(`models.providerLabels.${pid}`)}
                    </span>
                    <ProviderStatusLabel status={statusText} isOllama={pid === 'ollama'} />
                  </div>
                  <p className="text-xs text-[var(--cg-mu)] leading-relaxed">
                    {statusDescription}
                  </p>
                  {hr?.latencyMs !== null && hr?.latencyMs !== undefined && (
                    <div className="text-[11px] font-mono text-[var(--cg-mu)] tabular-nums">
                      {t('models.probeLatency', { ms: formatNumber(hr.latencyMs, i18n.language) })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Two-Primary + Independent Verification Routing */}
        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 space-y-4 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-display font-bold text-[var(--cg-fg)]">
              {t('models.twoModelRoutingTitle')}
            </h2>
            <span className="text-[11px] font-mono text-[var(--cg-ac)]">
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
                fallbackModel: 'gemini-2.5-flash',
              },
              {
                level: 'HIGH' as ComplexityLevel,
                provider: 'gemini' as ProviderId,
                modelId: 'gemini-2.5-flash',
                configured: models.some((m) => m.provider === 'gemini' && m.configured),
                scoreRange: '36–100',
                fallbackProvider: 'groq' as ProviderId,
                fallbackModel: 'openai/gpt-oss-120b',
              },
            ]).map((tier) => (
              <div
                key={tier.level}
                className="px-3.5 py-2.5 rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] space-y-1"
              >
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span className="font-mono text-[var(--cg-fg)]">
                    {t('models.primaryTierLabel', { level: tier.level, range: tier.scoreRange })}
                  </span>
                  <span
                    className={`font-mono text-[11px] ${
 tier.configured
 ? 'text-[var(--cg-lo)]'
 : 'text-[var(--cg-hi)]'
 }`}
                  >
                    {translateStatus(tier.configured ? 'CONFIGURED' : 'UNCONFIGURED', t)}
                  </span>
                </div>
                <div className="font-mono text-[11px] text-[var(--cg-fg)] truncate">
                  {tier.provider} · {tier.modelId}
                </div>
                {tier.fallbackProvider && (
                  <div className="font-mono text-[10px] text-[var(--cg-mu)] truncate">
                    {t('models.autoFailoverPrefix', {
                      provider: tier.fallbackProvider,
                      model: tier.fallbackModel,
                    })}
                  </div>
                )}
              </div>
            ))}

            {/* Dedicated Independent Verification Card */}
            <div className="px-3.5 py-2.5 rounded-lg border border-[var(--cg-ac)]/40 bg-[var(--cg-bg)] space-y-1">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span className="font-mono text-[var(--cg-ac)]">
                  {t('models.verifierOnlyBadge')}
                </span>
                <span
                  className={`font-mono text-[11px] ${
 (routingData?.verificationModel?.configured ??
 models.some((m) => m.provider === 'openrouter' && m.configured))
 ? 'text-[var(--cg-lo)]'
 : 'text-[var(--cg-md)]'
 }`}
                >
                  {translateStatus(
                    (routingData?.verificationModel?.configured ??
                      models.some((m) => m.provider === 'openrouter' && m.configured))
                      ? 'CONFIGURED'
                      : 'UNAVAILABLE',
                    t
                  )}
                </span>
              </div>
              <div className="font-mono text-[11px] text-[var(--cg-fg)] truncate">
                {routingData?.verificationModel
                  ? `${routingData.verificationModel.provider} · ${routingData.verificationModel.modelId}`
                  : 'openrouter · openai/gpt-4o-mini'}
              </div>
              <div className="text-[10px] text-[var(--cg-mu)]">
                {t('models.verifierCardDesc')}
              </div>
            </div>
          </div>
          <div className="pt-2 border-t border-[var(--cg-bd)] flex items-center justify-between text-xs text-[var(--cg-mu)]">
            <span>{t('models.mutualFailoverLabel')}</span>
            <span
              className={`font-mono font-semibold ${
 routingData?.fallbackEnabled
 ? 'text-[var(--cg-lo)]'
 : 'text-[var(--cg-mu)]'
 }`}
            >
              {routingData?.fallbackEnabled ? t('models.enabled') : t('models.disabled')}
            </span>
          </div>
        </div>
      </div>

      {/* Model Registry Table */}
      <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-[var(--cg-bd)] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Cpu className="w-4 h-4 text-[var(--cg-ac)]" />
            <h2 className="text-sm font-display font-bold text-[var(--cg-fg)]">
              {t('models.registryCapabilitiesTitle', { count: filteredModels.length })}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[var(--cg-mu)] absolute start-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('models.searchPlaceholder')}
                className="ps-8 pe-3 py-1.5 text-xs rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)] w-52 focus:outline-none focus:border-[var(--cg-ac)]"
              />
            </div>

            <select
              value={familyFilter}
              onChange={(e) => setFamilyFilter(e.target.value)}
              aria-label={t('models.filterFamilyAria')}
              className="px-2.5 py-1.5 text-xs rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)]"
            >
              {families.map((fam) => (
                <option key={fam} value={fam}>
                  {fam === 'ALL' ? t('models.allFamilies') : fam}
                </option>
              ))}
            </select>

            <select
              value={privacyFilter}
              onChange={(e) =>
                setPrivacyFilter(e.target.value as 'ALL' | 'CLOUD_API' | 'SELF_HOSTED_LOCAL')
              }
              aria-label={t('models.filterPrivacyAria')}
              className="px-2.5 py-1.5 text-xs rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)]"
            >
              <option value="ALL">{t('models.allEnvironments')}</option>
              <option value="CLOUD_API">{t('models.cloudApi')}</option>
              <option value="SELF_HOSTED_LOCAL">{t('models.selfHostedLocal')}</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-start text-xs">
            <thead className="border-b border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-mu)]">
              <tr>
                <th className="px-5 py-3 font-medium">{t('models.colModel')}</th>
                <th className="px-4 py-3 font-medium">{t('models.colProviderPrivacy')}</th>
                <th className="px-4 py-3 font-medium">{t('models.colFamily')}</th>
                <th className="px-4 py-3 font-medium text-end">{t('models.colContextWindow')}</th>
                <th className="px-4 py-3 font-medium text-end">{t('models.colPricing')}</th>
                <th className="px-4 py-3 font-medium">{t('models.colRoles')}</th>
                <th className="px-5 py-3 font-medium text-end">{t('models.colStatus')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--cg-bd)]">
              {filteredModels.map((m) => {
                const key = `${m.provider}:${m.modelId}`;
                const pMeta = PROVIDER_META[m.provider];
                return (
                  <tr
                    key={key}
                    className="hover:bg-[var(--cg-bg)] transition-colors"
                  >
                    <td className="px-5 py-3">
                      <div className="font-semibold text-[var(--cg-fg)]">
                        {m.displayName}
                      </div>
                      <div className="font-mono text-[11px] text-[var(--cg-mu)]">
                        {m.modelId}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className={`capitalize font-semibold ${pMeta?.accentText || 'text-[var(--cg-fg)]'}`}>
                        {m.provider}
                      </div>
                      <div className="text-[11px] text-[var(--cg-mu)]">
                        {m.privacyClassification === 'SELF_HOSTED_LOCAL'
                          ? t('models.selfHostedLocal')
                          : t('models.cloudApi')}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono text-[var(--cg-mu)]">
                      {m.family}
                    </td>
                    <td className="px-4 py-3 text-end font-mono tabular-nums text-[var(--cg-fg)]">
                      {formatNumber(m.contextWindow, i18n.language)}
                    </td>
                    <td className="px-4 py-3 text-end font-mono tabular-nums text-[var(--cg-fg)]">
                      {m.pricingKnown && m.inputCostPer1MTokensUsd !== null
                        ? `$${m.inputCostPer1MTokensUsd} / $${m.outputCostPer1MTokensUsd}`
                        : t('models.pricingUnknown')}
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-[var(--cg-mu)]">
                      {m.roleSuitability.join(', ')}
                    </td>
                    <td className="px-5 py-3 text-end">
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
      <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-[var(--cg-bd)]">
          <h2 className="text-sm font-display font-bold text-[var(--cg-fg)]">
            {t('models.recentExecutionsTitle', { count: executions.length })}
          </h2>
        </div>
        {executions.length === 0 ? (
          <div className="p-6 text-xs text-[var(--cg-mu)]">
            {t('models.noExecutions')}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start text-xs">
              <thead className="border-b border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-mu)]">
                <tr>
                  <th className="px-5 py-3 font-medium">{t('models.colOperation')}</th>
                  <th className="px-4 py-3 font-medium">{t('models.colProviderModel')}</th>
                  <th className="px-4 py-3 font-medium">{t('models.colRole')}</th>
                  <th className="px-4 py-3 font-medium text-end">{t('models.colTokens')}</th>
                  <th className="px-4 py-3 font-medium text-end">{t('models.colLatency')}</th>
                  <th className="px-5 py-3 font-medium text-end">{t('models.colStatus')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--cg-bd)]">
                {executions.map((e) => (
                  <tr
                    key={e.id}
                    className="hover:bg-[var(--cg-bg)] transition-colors"
                  >
                    <td className="px-5 py-2.5 font-mono text-[var(--cg-fg)]">
                      {e.operation}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[var(--cg-mu)]">
                      {e.provider}:{e.model}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[var(--cg-mu)]">
                      {e.role}
                    </td>
                    <td className="px-4 py-2.5 text-end font-mono tabular-nums text-[var(--cg-fg)]">
                      {e.totalTokens !== null && e.totalTokens !== undefined
                        ? formatNumber(e.totalTokens, i18n.language)
                        : t('common.unknown')}
                    </td>
                    <td className="px-4 py-2.5 text-end font-mono tabular-nums text-[var(--cg-fg)]">
                      {formatNumber(e.latencyMs, i18n.language)}ms
                    </td>
                    <td className="px-5 py-2.5 text-end font-mono font-semibold">
                      <span
                        className={
                          e.status === 'SUCCESS'
                            ? 'text-[var(--cg-lo)]'
                            : 'text-[var(--cg-hi)]'
                        }
                      >
                        {translateStatus(e.status, t)}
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
