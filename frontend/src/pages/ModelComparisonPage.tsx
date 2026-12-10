import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  History,
  Play,
  Radar as RadarIcon,
  Scale,
  XCircle,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { isModelRoutableStatus, ModelMetadata, ProviderId } from '../../../shared/types.ts';
import { PageHeader, TableSkeleton, useToast } from '../components/UIPrimitives.tsx';
import {
  formatCurrency,
  formatDateTime,
  formatNumber,
  translateApiError,
  translateStatus,
} from '../i18n/formatters.ts';
import { apiRequest } from '../services/api.ts';

type FocusType =
  | 'Risk Detection'
  | 'Clause Extraction'
  | 'Obligation Extraction'
  | 'Contract Classification';

const FOCUS_LABEL_KEYS: Record<FocusType, string> = {
  'Risk Detection': 'compare.focusRiskDetection',
  'Clause Extraction': 'compare.focusClauseExtraction',
  'Obligation Extraction': 'compare.focusObligationExtraction',
  'Contract Classification': 'compare.focusContractClassification',
};

const SAMPLE_CLAUSES: Record<FocusType, string> = {
  'Risk Detection':
    'Section 10. Limitation of Liability. In no event shall Vendor aggregate liability exceed the fees paid by Customer during the three (3) months immediately preceding the claim, even in the event of data breach, IP infringement, or gross negligence.',
  'Clause Extraction':
    'Section 14.2 Auto-Renewal & Notice. This Agreement shall automatically renew for successive twelve (12) month terms unless either party provides written notice of non-renewal at least ninety (90) days prior to the end of the then-current term.',
  'Obligation Extraction':
    'Section 6.4 Security Incident Notification. Processor shall notify Controller within twenty-four (24) hours of becoming aware of any confirmed unauthorized access to Personal Data and provide weekly remediation updates until resolved.',
  'Contract Classification':
    'MASTER SOFTWARE AS A SERVICE AND DATA PROCESSING ADDENDUM entered into between Acme Enterprise Holdings Inc. ("Customer") and Meridian Cloud Systems LLC ("Vendor") governing enterprise subscription access, SLA uptime credits, and GDPR subprocessor obligations.',
};

interface CompareResultItem {
  provider: ProviderId;
  model: string;
  status: 'SUCCESS' | 'FAILED';
  latencyMs: number;
  output: string | null;
  error: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  estimatedCostUsd: number | null;
}

interface SavedComparison {
  id: string;
  promptExcerpt: string;
  results: CompareResultItem[];
  createdAt: string;
}

const SERIES_COLORS = ['#C2A15F', '#6FB88C', '#D9A94E', '#D9A94E'];

const PROVIDER_ACCENT: Record<ProviderId, string> = {
  gemini: 'text-[var(--cg-ac)]',
  groq: 'text-[var(--cg-hi)]',
  openrouter: 'text-[var(--cg-ac)]',
  ollama: 'text-[var(--cg-lo)]',
};

function tryFormatJson(raw: string | null): { parsed: Record<string, unknown> | null; text: string } {
  if (!raw) return { parsed: null, text: '' };
  try {
    const obj = JSON.parse(raw);
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      return { parsed: obj as Record<string, unknown>, text: JSON.stringify(obj, null, 2) };
    }
    return { parsed: null, text: raw };
  } catch {
    return { parsed: null, text: raw };
  }
}

export function ModelComparisonPage() {
  const { t, i18n } = useTranslation();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const [focus, setFocus] = useState<FocusType>('Risk Detection');
  const [clauseInput, setClauseInput] = useState<string>(SAMPLE_CLAUSES['Risk Detection']);
  const [selectedTargets, setSelectedTargets] = useState<string[]>([]);
  const [comparing, setComparing] = useState(false);
  const [compareResults, setCompareResults] = useState<CompareResultItem[] | null>(null);
  const [lastRunSignature, setLastRunSignature] = useState<string | null>(null);
  const didAutoSelectRef = useRef(false);

  const { data: modelsData, isLoading } = useQuery({
    queryKey: ['models'],
    queryFn: () =>
      apiRequest<{
        models: ModelMetadata[];
        recentExecutions: any[];
        recentComparisons?: SavedComparison[];
      }>('/models'),
  });

  const models = modelsData?.models || [];
  const recentComparisons = modelsData?.recentComparisons || [];

  const selectableModels = useMemo(
    () => models.filter((m) => m.configured && isModelRoutableStatus(m.availability)),
    [models]
  );

  // Auto-select up to 2 distinct-provider healthy models on initial load
  useEffect(() => {
    if (didAutoSelectRef.current || selectableModels.length === 0) return;
    const picked: string[] = [];
    const seenProviders = new Set<ProviderId>();
    for (const m of selectableModels) {
      if (!seenProviders.has(m.provider)) {
        picked.push(`${m.provider}:${m.modelId}`);
        seenProviders.add(m.provider);
        if (picked.length >= 2) break;
      }
    }
    if (picked.length < 2) {
      for (const m of selectableModels) {
        const key = `${m.provider}:${m.modelId}`;
        if (!picked.includes(key)) {
          picked.push(key);
          if (picked.length >= 2) break;
        }
      }
    }
    if (picked.length > 0) {
      setSelectedTargets(picked);
      didAutoSelectRef.current = true;
    }
  }, [selectableModels]);

  const currentSignature = useMemo(
    () =>
      JSON.stringify({
        targets: [...selectedTargets].sort(),
        focus,
        clause: clauseInput.trim(),
      }),
    [selectedTargets, focus, clauseInput]
  );

  const hasUnsavedChanges =
    Boolean(compareResults) &&
    lastRunSignature !== null &&
    lastRunSignature !== currentSignature;

  const toggleTarget = (key: string) => {
    setSelectedTargets((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : prev.length < 4 ? [...prev, key] : prev
    );
  };

  const selectAllReady = () => {
    const keys = selectableModels.slice(0, 4).map((m) => `${m.provider}:${m.modelId}`);
    setSelectedTargets(keys);
  };

  const handleFocusChange = (nextFocus: FocusType) => {
    setFocus(nextFocus);
    setClauseInput(SAMPLE_CLAUSES[nextFocus]);
  };

  const runComparison = async () => {
    if (selectedTargets.length === 0) {
      pushToast('warning', t('compare.selectModelsWarning'));
      return;
    }
    const trimmed = clauseInput.trim();
    if (trimmed.length < 20) {
      pushToast('error', t('compare.clauseTooShort'));
      return;
    }

    setComparing(true);
    try {
      const targets = selectedTargets.map((key) => {
        const [provider, ...rest] = key.split(':');
        return { provider: provider as ProviderId, model: rest.join(':') };
      });
      const promptWithFocus = `[Evaluation Focus: ${focus}]\n${trimmed}`;
      const res = await apiRequest<{ comparison: { results: CompareResultItem[] } }>(
        '/models/compare',
        {
          method: 'POST',
          body: JSON.stringify({ clauseText: promptWithFocus.slice(0, 8000), targets }),
        }
      );
      setCompareResults(res.comparison.results);
      setLastRunSignature(currentSignature);
      await queryClient.invalidateQueries({ queryKey: ['models'] });
      pushToast('success', t('compare.compareSuccess', { count: targets.length }));
    } catch (err) {
      pushToast('error', translateApiError(err, t, 'compare.compareFailed'));
    } finally {
      setComparing(false);
    }
  };

  const chartData = (compareResults || []).map((r) => ({
    label: `${r.provider}:${r.model.split('/').pop()}`,
    latencyMs: r.latencyMs,
    tokens: (r.inputTokens ?? 0) + (r.outputTokens ?? 0),
  }));

  const radarModelLabels = (compareResults || []).map(
    (r) => `${r.provider}:${r.model.split('/').pop()}`
  );

  const radarData = useMemo(() => {
    if (!compareResults || compareResults.length === 0) return [];
    const maxLatency = Math.max(100, ...compareResults.map((r) => r.latencyMs || 0));
    const tokenCounts = compareResults.map((r) => (r.inputTokens ?? 0) + (r.outputTokens ?? 0));
    const maxTokens = Math.max(100, ...tokenCounts);
    const costs = compareResults.map((r) => r.estimatedCostUsd ?? 0);
    const maxCost = Math.max(0.00001, ...costs);

    const dimensions = [
      { id: 'speed', metric: t('compare.radarSpeed') },
      { id: 'tokens', metric: t('compare.radarTokenEff') },
      { id: 'availability', metric: t('compare.radarAvailability') },
      { id: 'cost', metric: t('compare.radarCostEff') },
      { id: 'structured', metric: t('compare.radarStructured') },
    ];

    return dimensions.map(({ id, metric }) => {
      const row: Record<string, string | number> = { metric };
      compareResults.forEach((r, idx) => {
        const key = radarModelLabels[idx];
        const totalTok = (r.inputTokens ?? 0) + (r.outputTokens ?? 0);
        const parsedOk = Boolean(tryFormatJson(r.output).parsed);

        if (id === 'speed') {
          row[key] = r.status === 'SUCCESS' ? Math.max(15, Math.round((1 - r.latencyMs / (maxLatency * 1.25)) * 100)) : 5;
        } else if (id === 'tokens') {
          row[key] =
            r.status === 'SUCCESS'
              ? totalTok > 0
                ? Math.max(20, Math.round((1 - totalTok / (maxTokens * 1.35)) * 100))
                : 60
              : 10;
        } else if (id === 'availability') {
          row[key] = r.status === 'SUCCESS' ? 100 : 0;
        } else if (id === 'cost') {
          row[key] =
            r.status === 'SUCCESS'
              ? r.estimatedCostUsd !== null
                ? Math.max(20, Math.round((1 - r.estimatedCostUsd / (maxCost * 1.25)) * 100))
                : 75
              : 10;
        } else {
          row[key] = r.status === 'SUCCESS' ? (parsedOk ? 100 : 70) : 0;
        }
      });
      return row;
    });
  }, [compareResults, radarModelLabels, t]);

  if (isLoading) return <TableSkeleton rows={5} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('compare.title')}
        actions={
          <button
            type="button"
            onClick={runComparison}
            disabled={comparing || selectedTargets.length === 0}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50 whitespace-nowrap transition-all shadow-xs"
          >
            <Play className="w-3.5 h-3.5" />
            <span>
              {comparing
                ? t('compare.running')
                : t('compare.runComparison', { count: selectedTargets.length })}
            </span>
          </button>
        }
      />

      {/* Model Selector + Clause Prompt */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Select up to 4 Models */}
        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 space-y-3 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-display font-bold text-[var(--cg-fg)]">
              {t('compare.selectTargetModels')}
            </h2>
            <span className="text-xs font-mono text-[var(--cg-ac)] tabular-nums">
              {t('compare.selectedCount', { count: selectedTargets.length })}
            </span>
          </div>

          <div className="flex items-center justify-between text-[11px]">
            <button
              type="button"
              onClick={selectAllReady}
              disabled={selectableModels.length === 0}
              className="text-[var(--cg-ac)] font-semibold hover:underline disabled:opacity-50 whitespace-nowrap"
            >
              {t('compare.selectReady')}
            </button>
            <button
              type="button"
              onClick={() => setSelectedTargets([])}
              disabled={selectedTargets.length === 0}
              className="text-[var(--cg-mu)] hover:underline disabled:opacity-50 whitespace-nowrap"
            >
              {t('compare.clear')}
            </button>
          </div>

          {selectableModels.length === 0 ? (
            <div className="p-4 rounded-lg border border-[var(--cg-md)]/45 bg-[var(--cg-mdb)] text-xs text-[var(--cg-md)] flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{t('compare.noReachableModels')}</span>
            </div>
          ) : null}

          <div className="space-y-2 max-h-80 overflow-y-auto pe-1">
            {models.map((m) => {
              const key = `${m.provider}:${m.modelId}`;
              const selectable = m.configured && isModelRoutableStatus(m.availability);
              const checked = selectable && selectedTargets.includes(key);
              const disabledBecauseMax = !checked && selectedTargets.length >= 4;
              const roleBadge =
                m.provider === 'openrouter'
                  ? t('compare.roleVerifierOnly')
                  : m.routingLevel
                    ? t('compare.rolePrimaryTier', { level: m.routingLevel })
                    : m.roleSuitability.includes('PRIMARY')
                      ? t('compare.rolePrimary')
                      : t('compare.roleAuxiliary');

              return (
                <label
                  key={key}
                  className={`flex items-start gap-2.5 p-2.5 rounded-lg border text-xs transition-colors ${
 !selectable || disabledBecauseMax
 ? 'border-[var(--cg-bd)]/60 opacity-55 cursor-not-allowed'
 : checked
 ? 'border-[var(--cg-ac)] bg-[var(--cg-ac)]/15 cursor-pointer'
 : 'border-[var(--cg-bd)] hover:bg-[var(--cg-bg)] cursor-pointer'
 }`}
                >
                  <input
                    type="checkbox"
                    disabled={!selectable || disabledBecauseMax}
                    checked={checked}
                    onChange={() => selectable && toggleTarget(key)}
                    className="mt-0.5 accent-[var(--cg-ac)]"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[var(--cg-fg)] truncate">
                        {m.displayName}
                      </span>
                      <span className="font-mono text-[10px] text-[var(--cg-mu)] shrink-0">
                        {roleBadge}
                      </span>
                    </div>
                    <div className="font-mono text-[11px] flex items-center justify-between gap-2">
                      <span className={`truncate capitalize font-medium ${PROVIDER_ACCENT[m.provider]}`}>
                        {m.provider}
                      </span>
                      <span className="text-[var(--cg-mu)]">
                        {translateStatus(m.availability, t)}
                      </span>
                    </div>
                  </div>
                </label>
              );
            })}
          </div>
        </div>

        {/* Prompt Configuration */}
        <div className="lg:col-span-2 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 space-y-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-display font-bold text-[var(--cg-fg)]">
              {t('compare.benchmarkPromptTitle')}
            </h2>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  'Risk Detection',
                  'Clause Extraction',
                  'Obligation Extraction',
                  'Contract Classification',
                ] as FocusType[]
              ).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => handleFocusChange(f)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
 focus === f
 ? 'border-[var(--cg-ac)] bg-[var(--cg-ac)] text-[var(--cg-acfg)]'
 : 'border-[var(--cg-bd)] text-[var(--cg-mu)] hover:text-[var(--cg-fg)]'
 }`}
                >
                  {t(FOCUS_LABEL_KEYS[f])}
                </button>
              ))}
            </div>
          </div>

          <textarea
            rows={7}
            value={clauseInput}
            onChange={(e) => setClauseInput(e.target.value)}
            placeholder={t('compare.textareaPlaceholder')}
            className="w-full p-3.5 text-xs font-mono leading-relaxed rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)] focus:outline-none focus:border-[var(--cg-ac)]"
          />

          <div className="flex items-center justify-between text-[11px] text-[var(--cg-mu)] font-mono tabular-nums">
            <span>{t('compare.focusPrefix', { focus: t(FOCUS_LABEL_KEYS[focus]) })}</span>
            <span>{t('compare.charsCount', { count: clauseInput.trim().length })}</span>
          </div>
        </div>
      </div>

      {/* Results Change Prompt */}
      {hasUnsavedChanges && (
        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-md)]/50 bg-[var(--cg-mdb)] p-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-[var(--cg-md)]">
            {t('compare.selectionChangedWarning')}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setCompareResults(null);
                setLastRunSignature(null);
              }}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg2)] text-[var(--cg-mu)] whitespace-nowrap"
            >
              {t('compare.clearResults')}
            </button>
            <button
              type="button"
              onClick={runComparison}
              disabled={comparing || selectedTargets.length === 0}
              className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50 whitespace-nowrap"
            >
              {comparing ? t('compare.runningSimple') : t('compare.runUpdatedComparison')}
            </button>
          </div>
        </div>
      )}

      {/* Results & Telemetry Comparison */}
      {compareResults && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 space-y-4 shadow-xs">
              <div className="flex items-center gap-2">
                <Scale className="w-4 h-4 text-[var(--cg-ac)]" />
                <h2 className="text-sm font-display font-bold text-[var(--cg-fg)]">
                  {t('compare.latencyChartTitle')}
                </h2>
              </div>
              <div className="h-60">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#303432" vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#8E938D' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#8E938D' }} />
                    <Tooltip />
                    <Bar dataKey="latencyMs" name={t('compare.latencyMs')} fill="#C2A15F" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 space-y-4 shadow-xs">
              <div className="flex items-center gap-2">
                <RadarIcon className="w-4 h-4 text-[var(--cg-ac)]" />
                <h2 className="text-sm font-display font-bold text-[var(--cg-fg)]">
                  {t('compare.radarChartTitle')}
                </h2>
              </div>
              <div className="h-60">
                <ResponsiveContainer width="100%" height="100%">
                  <RadarChart data={radarData}>
                    <PolarGrid stroke="#303432" />
                    <PolarAngleAxis dataKey="metric" tick={{ fontSize: 11, fill: '#8E938D' }} />
                    <PolarRadiusAxis angle={30} domain={[0, 100]} tick={{ fontSize: 9, fill: '#8E938D' }} />
                    {radarModelLabels.map((label, idx) => (
                      <Radar
                        key={label}
                        name={label}
                        dataKey={label}
                        stroke={SERIES_COLORS[idx % SERIES_COLORS.length]}
                        fill={SERIES_COLORS[idx % SERIES_COLORS.length]}
                        fillOpacity={0.18}
                        strokeWidth={2}
                      />
                    ))}
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Tooltip />
                  </RadarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {compareResults.map((r, idx) => {
              const formatted = tryFormatJson(r.output);
              return (
                <div
                  key={`${r.provider}:${r.model}:${idx}`}
                  className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 space-y-3 shadow-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm font-display font-bold text-[var(--cg-fg)] truncate">
                        {r.model}
                      </div>
                      <div className={`text-xs font-mono capitalize font-semibold ${PROVIDER_ACCENT[r.provider]}`}>
                        {r.provider}
                      </div>
                    </div>

                    {r.status === 'SUCCESS' ? (
                      <span className="inline-flex items-center gap-1 text-xs font-mono font-semibold text-[var(--cg-lo)]">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{translateStatus('SUCCESS', t)}</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs font-mono font-semibold text-[var(--cg-hi)]">
                        <XCircle className="w-3.5 h-3.5" />
                        <span>{translateStatus('FAILED', t)}</span>
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-3 gap-2 p-2.5 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)] text-[11px] font-mono tabular-nums">
                    <div>
                      <div className="text-[var(--cg-mu)]">{t('compare.latencyLabel')}</div>
                      <div className="font-semibold text-[var(--cg-fg)] inline-flex items-center gap-1">
                        <Clock className="w-3 h-3 text-[var(--cg-ac)]" />
                        {formatNumber(r.latencyMs, i18n.language)}ms
                      </div>
                    </div>
                    <div>
                      <div className="text-[var(--cg-mu)]">{t('compare.tokensInOut')}</div>
                      <div className="font-semibold text-[var(--cg-fg)]">
                        {r.inputTokens !== null && r.inputTokens !== undefined
                          ? formatNumber(r.inputTokens, i18n.language)
                          : '—'}{' '}
                        /{' '}
                        {r.outputTokens !== null && r.outputTokens !== undefined
                          ? formatNumber(r.outputTokens, i18n.language)
                          : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[var(--cg-mu)]">{t('compare.estCost')}</div>
                      <div className="font-semibold text-[var(--cg-fg)]">
                        {r.estimatedCostUsd !== null
                          ? formatCurrency(r.estimatedCostUsd, i18n.language, 'USD', 6)
                          : t('common.unknown')}
                      </div>
                    </div>
                  </div>

                  {r.error ? (
                    <div className="p-3 rounded-lg bg-[var(--cg-hib)] border border-[var(--cg-hi)]/30 text-xs text-[var(--cg-hi)]">
                      {r.error}
                    </div>
                  ) : formatted.parsed ? (
                    <div className="space-y-2 text-xs">
                      {Object.entries(formatted.parsed).map(([k, v]) => (
                        <div
                          key={k}
                          className="p-2.5 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)]"
                        >
                          <div className="text-[11px] font-mono uppercase text-[var(--cg-ac)]">
                            {k}
                          </div>
                          <div className="mt-0.5 text-[var(--cg-fg)] leading-relaxed">
                            {typeof v === 'string' ? v : JSON.stringify(v)}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <pre className="p-3 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)] overflow-x-auto text-[11px] text-[var(--cg-fg)]">
                      {formatted.text}
                    </pre>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Recent Saved Comparisons */}
      {recentComparisons.length > 0 && (
        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 space-y-3 shadow-xs">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-[var(--cg-ac)]" />
            <h2 className="text-sm font-display font-bold text-[var(--cg-fg)]">
              {t('compare.historyTitle', { count: recentComparisons.length })}
            </h2>
          </div>
          <div className="divide-y divide-[var(--cg-bd)]">
            {recentComparisons.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  setCompareResults(c.results);
                  setLastRunSignature(null);
                }}
                className="w-full text-start py-2.5 px-3 rounded-lg hover:bg-[var(--cg-bg)] flex flex-wrap items-center justify-between gap-3 transition-colors"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium text-[var(--cg-fg)] truncate">
                    {c.promptExcerpt}
                  </div>
                  <div className="text-[11px] font-mono text-[var(--cg-mu)] mt-0.5">
                    {c.results.map((r) => `${r.provider}:${r.model}`).join(' · ')}
                  </div>
                </div>
                <span className="text-[11px] font-mono text-[var(--cg-mu)] whitespace-nowrap">
                  {formatDateTime(c.createdAt, i18n.language)}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
