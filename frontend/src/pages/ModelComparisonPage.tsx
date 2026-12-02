import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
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
import { ModelMetadata, ProviderId } from '../../../shared/types.ts';
import { PageHeader, TableSkeleton, useToast } from '../components/UIPrimitives.tsx';
import { apiRequest } from '../services/api.ts';

type FocusType =
  | 'Risk Detection'
  | 'Clause Extraction'
  | 'Obligation Extraction'
  | 'Contract Classification';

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

const SERIES_COLORS = ['#246BFD', '#13C7A5', '#7957FF', '#FF9F43'];

const PROVIDER_ACCENT: Record<ProviderId, string> = {
  gemini: 'text-[#246BFD] dark:text-[#19D5E8]',
  groq: 'text-[#F97316] dark:text-[#FF9F43]',
  openrouter: 'text-[#7957FF] dark:text-[#A78BFA]',
  ollama: 'text-[#13A878] dark:text-[#13C7A5]',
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
    () =>
      models.filter(
        (m) => m.configured && m.availability !== 'UNREACHABLE' && m.availability !== 'ERROR'
      ),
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
      pushToast('warning', 'Select 1 to 4 healthy models to run a side-by-side comparison.');
      return;
    }
    const trimmed = clauseInput.trim();
    if (trimmed.length < 20) {
      pushToast('error', 'Clause text must be at least 20 characters.');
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
      pushToast('success', `Executed comparison across ${targets.length} model(s)`);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Model comparison failed');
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
      'Speed Score',
      'Token Efficiency',
      'Availability',
      'Cost Efficiency',
      'Structured Output',
    ];

    return dimensions.map((metric) => {
      const row: Record<string, string | number> = { metric };
      compareResults.forEach((r, idx) => {
        const key = radarModelLabels[idx];
        const totalTok = (r.inputTokens ?? 0) + (r.outputTokens ?? 0);
        const parsedOk = Boolean(tryFormatJson(r.output).parsed);

        if (metric === 'Speed Score') {
          row[key] = r.status === 'SUCCESS' ? Math.max(15, Math.round((1 - r.latencyMs / (maxLatency * 1.25)) * 100)) : 5;
        } else if (metric === 'Token Efficiency') {
          row[key] =
            r.status === 'SUCCESS'
              ? totalTok > 0
                ? Math.max(20, Math.round((1 - totalTok / (maxTokens * 1.35)) * 100))
                : 60
              : 10;
        } else if (metric === 'Availability') {
          row[key] = r.status === 'SUCCESS' ? 100 : 0;
        } else if (metric === 'Cost Efficiency') {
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
  }, [compareResults, radarModelLabels]);

  if (isLoading) return <TableSkeleton rows={5} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Model Comparison"
        actions={
          <button
            type="button"
            onClick={runComparison}
            disabled={comparing || selectedTargets.length === 0}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-gradient-to-r from-[#246BFD] to-[#19D5E8] hover:brightness-105 disabled:opacity-50 text-white whitespace-nowrap transition-all shadow-xs"
          >
            <Play className="w-3.5 h-3.5" />
            <span>
              {comparing ? 'Executing Benchmark...' : `Run Comparison (${selectedTargets.length}/4)`}
            </span>
          </button>
        }
      />

      {/* Model Selector + Clause Prompt */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Select up to 4 Models */}
        <div className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] p-5 space-y-3 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
              Select Target Models (1–4)
            </h2>
            <span className="text-xs font-mono text-[#246BFD] dark:text-[#19D5E8] tabular-nums">
              {selectedTargets.length} selected
            </span>
          </div>

          <div className="flex items-center justify-between text-[11px]">
            <button
              type="button"
              onClick={selectAllReady}
              disabled={selectableModels.length === 0}
              className="text-[#246BFD] dark:text-[#19D5E8] font-semibold hover:underline disabled:opacity-50 whitespace-nowrap"
            >
              Select Ready (up to 4)
            </button>
            <button
              type="button"
              onClick={() => setSelectedTargets([])}
              disabled={selectedTargets.length === 0}
              className="text-[#5A6786] dark:text-[#96A7CC] hover:underline disabled:opacity-50 whitespace-nowrap"
            >
              Clear
            </button>
          </div>

          {selectableModels.length === 0 ? (
            <div className="p-4 rounded-lg border border-[#F5B942]/45 bg-[#F5B942]/10 text-xs text-[#C4820A] dark:text-[#FBBF24] flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                No reachable models available. Check Secrets or Model Registry.
              </span>
            </div>
          ) : null}

          <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
            {models.map((m) => {
              const key = `${m.provider}:${m.modelId}`;
              const selectable =
                m.configured && m.availability !== 'UNREACHABLE' && m.availability !== 'ERROR';
              const checked = selectable && selectedTargets.includes(key);
              const disabledBecauseMax = !checked && selectedTargets.length >= 4;
              const roleBadge =
                m.provider === 'openrouter'
                  ? 'VERIFIER ONLY'
                  : m.routingLevel
                    ? `PRIMARY · ${m.routingLevel}`
                    : m.roleSuitability.includes('PRIMARY')
                      ? 'PRIMARY'
                      : 'AUXILIARY';

              return (
                <label
                  key={key}
                  className={`flex items-start gap-2.5 p-2.5 rounded-lg border text-xs transition-colors ${
                    !selectable || disabledBecauseMax
                      ? 'border-[#E2E8F4]/60 dark:border-[#1E2A4A]/60 opacity-55 cursor-not-allowed'
                      : checked
                        ? 'border-[#246BFD] bg-[#246BFD]/10 dark:bg-[#246BFD]/20 cursor-pointer'
                        : 'border-[#E2E8F4] dark:border-[#1E2A4A] hover:bg-[#F5F7FC] dark:hover:bg-[#15204B] cursor-pointer'
                  }`}
                >
                  <input
                    type="checkbox"
                    disabled={!selectable || disabledBecauseMax}
                    checked={checked}
                    onChange={() => selectable && toggleTarget(key)}
                    className="mt-0.5 accent-[#246BFD]"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#0B1230] dark:text-[#F1F5FD] truncate">
                        {m.displayName}
                      </span>
                      <span className="font-mono text-[10px] text-[#5A6786] dark:text-[#96A7CC] shrink-0">
                        {roleBadge}
                      </span>
                    </div>
                    <div className="font-mono text-[11px] flex items-center justify-between gap-2">
                      <span className={`truncate capitalize font-medium ${PROVIDER_ACCENT[m.provider]}`}>
                        {m.provider}
                      </span>
                      <span className="text-[#5A6786] dark:text-[#96A7CC]">{m.availability}</span>
                    </div>
                  </div>
                </label>
              );
            })}
          </div>
        </div>

        {/* Prompt Configuration */}
        <div className="lg:col-span-2 rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] p-5 space-y-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
              Benchmark Prompt & Contract Clause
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
                      ? 'border-[#246BFD] bg-[#246BFD] text-white'
                      : 'border-[#E2E8F4] dark:border-[#1E2A4A] text-[#5A6786] dark:text-[#96A7CC] hover:text-[#0B1230] dark:hover:text-[#F1F5FD]'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
          </div>

          <textarea
            rows={7}
            value={clauseInput}
            onChange={(e) => setClauseInput(e.target.value)}
            placeholder="Paste a contract clause (20–8000 characters) to benchmark across selected models..."
            className="w-full p-3.5 text-xs font-mono leading-relaxed rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD] focus:outline-none focus:border-[#246BFD]"
          />

          <div className="flex items-center justify-between text-[11px] text-[#5A6786] dark:text-[#96A7CC] font-mono tabular-nums">
            <span>Focus: {focus}</span>
            <span>{clauseInput.trim().length} / 8000 chars</span>
          </div>
        </div>
      </div>

      {/* Results Change Prompt */}
      {hasUnsavedChanges && (
        <div className="rounded-xl border border-[#F5B942]/50 bg-[#F5B942]/10 p-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-[#C4820A] dark:text-[#FBBF24]">
            Selection or prompt changed. Run comparison to refresh results.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setCompareResults(null);
                setLastRunSignature(null);
              }}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] text-[#5A6786] dark:text-[#96A7CC] whitespace-nowrap"
            >
              Clear Results
            </button>
            <button
              type="button"
              onClick={runComparison}
              disabled={comparing || selectedTargets.length === 0}
              className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-gradient-to-r from-[#246BFD] to-[#19D5E8] text-white whitespace-nowrap"
            >
              {comparing ? 'Running...' : 'Run Updated Comparison'}
            </button>
          </div>
        </div>
      )}

      {/* Results & Telemetry Comparison */}
      {compareResults && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] p-5 space-y-4 shadow-xs">
              <div className="flex items-center gap-2">
                <Scale className="w-4 h-4 text-[#246BFD] dark:text-[#19D5E8]" />
                <h2 className="text-sm font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
                  Latency Comparison (ms)
                </h2>
              </div>
              <div className="h-60">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F4" vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#5A6786' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#5A6786' }} />
                    <Tooltip />
                    <Bar dataKey="latencyMs" name="Latency (ms)" fill="#246BFD" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] p-5 space-y-4 shadow-xs">
              <div className="flex items-center gap-2">
                <RadarIcon className="w-4 h-4 text-[#7957FF] dark:text-[#A78BFA]" />
                <h2 className="text-sm font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
                  Multi-Axis Performance Profile
                </h2>
              </div>
              <div className="h-60">
                <ResponsiveContainer width="100%" height="100%">
                  <RadarChart data={radarData}>
                    <PolarGrid stroke="#CBD5E1" />
                    <PolarAngleAxis dataKey="metric" tick={{ fontSize: 11, fill: '#5A6786' }} />
                    <PolarRadiusAxis angle={30} domain={[0, 100]} tick={{ fontSize: 9, fill: '#96A7CC' }} />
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
                  className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] p-5 space-y-3 shadow-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm font-display font-bold text-[#0B1230] dark:text-[#F1F5FD] truncate">
                        {r.model}
                      </div>
                      <div className={`text-xs font-mono capitalize font-semibold ${PROVIDER_ACCENT[r.provider]}`}>
                        {r.provider}
                      </div>
                    </div>

                    {r.status === 'SUCCESS' ? (
                      <span className="inline-flex items-center gap-1 text-xs font-mono font-semibold text-[#13A878] dark:text-[#34D399]">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>SUCCESS</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs font-mono font-semibold text-[#E5484D] dark:text-[#F87171]">
                        <XCircle className="w-3.5 h-3.5" />
                        <span>FAILED</span>
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-3 gap-2 p-2.5 rounded-lg bg-[#F5F7FC] dark:bg-[#070B1E] border border-[#E2E8F4] dark:border-[#1E2A4A] text-[11px] font-mono tabular-nums">
                    <div>
                      <div className="text-[#5A6786] dark:text-[#96A7CC]">Latency</div>
                      <div className="font-semibold text-[#0B1230] dark:text-[#F1F5FD] inline-flex items-center gap-1">
                        <Clock className="w-3 h-3 text-[#246BFD] dark:text-[#19D5E8]" />
                        {r.latencyMs}ms
                      </div>
                    </div>
                    <div>
                      <div className="text-[#5A6786] dark:text-[#96A7CC]">Tokens (In/Out)</div>
                      <div className="font-semibold text-[#0B1230] dark:text-[#F1F5FD]">
                        {r.inputTokens ?? '—'} / {r.outputTokens ?? '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#5A6786] dark:text-[#96A7CC]">Est. Cost</div>
                      <div className="font-semibold text-[#0B1230] dark:text-[#F1F5FD]">
                        {r.estimatedCostUsd !== null ? `$${r.estimatedCostUsd.toFixed(6)}` : 'Unknown'}
                      </div>
                    </div>
                  </div>

                  {r.error ? (
                    <div className="p-3 rounded-lg bg-[#E5484D]/8 dark:bg-[#E5484D]/12 border border-[#E5484D]/30 text-xs text-[#E5484D] dark:text-[#F87171]">
                      {r.error}
                    </div>
                  ) : formatted.parsed ? (
                    <div className="space-y-2 text-xs">
                      {Object.entries(formatted.parsed).map(([k, v]) => (
                        <div
                          key={k}
                          className="p-2.5 rounded-lg bg-[#F5F7FC] dark:bg-[#070B1E] border border-[#E2E8F4] dark:border-[#1E2A4A]"
                        >
                          <div className="text-[11px] font-mono uppercase text-[#246BFD] dark:text-[#19D5E8]">
                            {k}
                          </div>
                          <div className="mt-0.5 text-[#0B1230] dark:text-[#F1F5FD] leading-relaxed">
                            {typeof v === 'string' ? v : JSON.stringify(v)}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <pre className="p-3 rounded-lg bg-[#F5F7FC] dark:bg-[#070B1E] border border-[#E2E8F4] dark:border-[#1E2A4A] overflow-x-auto text-[11px] text-[#0B1230] dark:text-[#F1F5FD]">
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
        <div className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] p-5 space-y-3 shadow-xs">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-[#246BFD] dark:text-[#19D5E8]" />
            <h2 className="text-sm font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
              Recent Comparison Runs ({recentComparisons.length})
            </h2>
          </div>
          <div className="divide-y divide-[#E2E8F4] dark:divide-[#1E2A4A]">
            {recentComparisons.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  setCompareResults(c.results);
                  setLastRunSignature(null);
                }}
                className="w-full text-left py-2.5 px-3 rounded-lg hover:bg-[#F5F7FC] dark:hover:bg-[#15204B] flex flex-wrap items-center justify-between gap-3 transition-colors"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium text-[#0B1230] dark:text-[#F1F5FD] truncate">
                    {c.promptExcerpt}
                  </div>
                  <div className="text-[11px] font-mono text-[#5A6786] dark:text-[#96A7CC] mt-0.5">
                    {c.results.map((r) => `${r.provider}:${r.model}`).join(' · ')}
                  </div>
                </div>
                <span className="text-[11px] font-mono text-[#5A6786] dark:text-[#96A7CC] whitespace-nowrap">
                  {new Date(c.createdAt).toLocaleString()}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
