import React, { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  GitCompare,
  RefreshCw,
  Scale,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import {
  ContractAnalysisRecord,
  DisagreementRecord,
  RiskFinding,
  RiskSeverity,
  VerificationResultRecord,
} from '../../../shared/types.ts';
import {
  EmptyState,
  SeverityText,
  TableSkeleton,
  VerificationText,
  useToast,
} from '../components/UIPrimitives.tsx';
import { useAuth } from '../contexts/AuthContext.tsx';
import { apiRequest } from '../services/api.ts';

interface ExecutionSummary {
  id: string;
  analysisId?: string | null;
  provider: string;
  model: string;
  role: string;
  status: string;
  latencyMs: number;
  totalTokens: number | null;
}

export function VerificationPage() {
  const { analysisId } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { pushToast } = useToast();

  const [selectedId, setSelectedId] = useState(analysisId || '');
  const [selectedFinding, setSelectedFinding] = useState<RiskFinding | null>(null);
  const [rerunning, setRerunning] = useState(false);
  const [recheckingFinding, setRecheckingFinding] = useState(false);
  const [resolvingAction, setResolvingAction] = useState<string | null>(null);

  // Resolution form state for Interactive Disagreement Review Panel
  const [resolutionNotes, setResolutionNotes] = useState('');
  const [customSeverity, setCustomSeverity] = useState<RiskSeverity>('HIGH');
  const [customExplanation, setCustomExplanation] = useState('');
  const [customRecommendation, setCustomRecommendation] = useState('');
  const [humanConfirmed, setHumanConfirmed] = useState(true);
  const [showModifyFields, setShowModifyFields] = useState(false);

  const canResolveDirectly = Boolean(user);

  const { data: listData, isLoading } = useQuery({
    queryKey: ['analyses-list'],
    queryFn: () =>
      apiRequest<{ analyses: Array<ContractAnalysisRecord & { documentName: string }> }>('/analysis'),
  });

  useEffect(() => {
    if (analysisId) setSelectedId(analysisId);
    else if (!selectedId && listData?.analyses.length) setSelectedId(listData.analyses[0].id);
  }, [analysisId, listData, selectedId]);

  const { data: verData } = useQuery({
    queryKey: ['verification', selectedId],
    enabled: Boolean(selectedId),
    queryFn: () =>
      apiRequest<{
        verification: VerificationResultRecord | null;
        analysis: ContractAnalysisRecord;
        executions?: ExecutionSummary[];
        disagreements?: DisagreementRecord[];
        configuredCloudProviders?: number;
      }>(`/verification/${selectedId}`),
  });

  useEffect(() => {
    const findings = verData?.analysis?.findings || [];
    if (!findings.length) {
      setSelectedFinding(null);
      return;
    }
    const existing = selectedFinding
      ? findings.find((f) => f.findingId === selectedFinding.findingId)
      : null;
    const preferred =
      existing ||
      findings.find(
        (f) =>
          f.verificationStatus === 'DISAGREEMENT' ||
          f.verificationStatus === 'EVIDENCE_MISMATCH' ||
          f.verificationStatus === 'PARTIAL_AGREEMENT'
      ) ||
      findings[0];
    setSelectedFinding(preferred);
    if (preferred) {
      setCustomSeverity(preferred.severity);
      setCustomExplanation(preferred.explanation);
      setCustomRecommendation(preferred.recommendation);
    }
  }, [verData?.analysis?.id, verData?.verification?.id, verData?.analysis?.updatedAt]);

  const activeDisagreement = useMemo(() => {
    if (!selectedFinding || !verData?.disagreements) return null;
    return verData.disagreements.find((d) => d.findingId === selectedFinding.findingId) || null;
  }, [selectedFinding, verData?.disagreements]);

  const refreshAll = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['verification', selectedId] }),
      queryClient.invalidateQueries({ queryKey: ['analyses-list'] }),
      queryClient.invalidateQueries({ queryKey: ['review-queue'] }),
      queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
    ]);
  };

  const handleRerunVerification = async () => {
    if (!selectedId) return;
    setRerunning(true);
    try {
      const res = await apiRequest<{
        verification: VerificationResultRecord;
        analysis: ContractAnalysisRecord;
      }>(`/verification/${selectedId}/rerun`, { method: 'POST' });
      if (res.verification.independentVerificationAvailable) {
        pushToast(
          'success',
          `Cross-model verification completed with ${res.verification.verifierProvider}:${res.verification.verifierModel}`
        );
      } else {
        pushToast('warning', res.verification.notice);
      }
      await refreshAll();
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to re-run verification');
    } finally {
      setRerunning(false);
    }
  };

  const handleThirdModelRecheck = async () => {
    if (!selectedFinding || !selectedId) return;
    setRecheckingFinding(true);
    try {
      const res = await apiRequest<{ disagreement: DisagreementRecord }>(
        `/verification/${selectedFinding.findingId}/recheck`,
        {
          method: 'POST',
          body: JSON.stringify({ analysisId: selectedId }),
        }
      );
      pushToast(
        'success',
        `3rd-model re-check completed via ${res.disagreement.thirdModelOutput?.provider}:${res.disagreement.thirdModelOutput?.model}`
      );
      await refreshAll();
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : '3rd-model re-check failed');
    } finally {
      setRecheckingFinding(false);
    }
  };

  const handleResolveAction = async (
    action: 'APPROVE_PRIMARY' | 'APPROVE_SECONDARY' | 'MODIFY_FINAL' | 'MARK_UNRESOLVED' | 'SEND_HUMAN_REVIEW'
  ) => {
    if (!selectedFinding || !selectedId) return;
    const notes =
      resolutionNotes.trim().length >= 3
        ? resolutionNotes.trim()
        : `Disagreement panel action: ${action.replace(/_/g, ' ')}`;
    setResolvingAction(action);
    try {
      await apiRequest(`/verification/${selectedFinding.findingId}/resolve`, {
        method: 'POST',
        body: JSON.stringify({
          analysisId: selectedId,
          action,
          finalSeverity: action === 'MODIFY_FINAL' ? customSeverity : undefined,
          finalExplanation: action === 'MODIFY_FINAL' ? customExplanation : undefined,
          finalRecommendation: action === 'MODIFY_FINAL' ? customRecommendation : undefined,
          notes,
          humanConfirmed,
        }),
      });
      pushToast('success', `Recorded ${action.replace(/_/g, ' ')} on ${selectedFinding.findingId}`);
      setResolutionNotes('');
      setShowModifyFields(false);
      await refreshAll();
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Action failed');
    } finally {
      setResolvingAction(null);
    }
  };

  if (isLoading) return <TableSkeleton rows={5} />;

  if (!listData?.analyses.length) {
    return (
      <EmptyState
        icon={ShieldCheck}
        title="No verification runs yet"
        description="Analyze a contract to inspect independent multi-model cross-verification and severity disagreement resolution."
        actionLabel="Upload Contract"
        onAction={() => navigate('/upload')}
      />
    );
  }

  const v = verData?.verification;
  const analysis = verData?.analysis;
  const executions = verData?.executions || [];
  const disagreements = verData?.disagreements || [];
  const configuredCloudProviders = verData?.configuredCloudProviders ?? 0;

  const primaryExecs = executions.filter((e) => e.role === 'PRIMARY' && e.status === 'SUCCESS');
  const primaryExec = primaryExecs[0] || executions.find((e) => e.role === 'PRIMARY');
  const primaryTotalTokens = primaryExecs.reduce((sum, e) => sum + (e.totalTokens ?? 0), 0);
  const primaryAvgLatency =
    primaryExecs.length > 0
      ? Math.round(primaryExecs.reduce((sum, e) => sum + e.latencyMs, 0) / primaryExecs.length)
      : primaryExec?.latencyMs;

  const verifierExec =
    executions.find((e) => e.role === 'VERIFIER' && e.status === 'SUCCESS') ||
    executions.find((e) => e.role === 'VERIFIER');

  const humanReviewNeededCount =
    analysis?.findings.filter(
      (f) =>
        f.reviewStatus !== 'NONE' ||
        f.verificationStatus === 'DISAGREEMENT' ||
        f.verificationStatus === 'EVIDENCE_MISMATCH' ||
        f.verificationStatus === 'UNSUPPORTED' ||
        f.severity === 'CRITICAL'
    ).length || 0;

  const verifierTitle =
    analysis?.status === 'FAILED'
      ? 'NOT STARTED'
      : v?.verifierProvider
        ? `${v.verifierProvider}:${v.verifierModel}`
        : configuredCloudProviders >= 2
          ? 'Independent verifier available'
          : 'Single-model mode';

  const verifierSubtitle =
    analysis?.status === 'FAILED'
      ? 'Primary analysis failed before verification.'
      : verifierExec
        ? `${verifierExec.status} · ${verifierExec.latencyMs}ms · ${verifierExec.totalTokens ?? 'Unknown'} tok`
        : v?.verifierProvider
          ? 'OpenRouter independent cross-model audit'
          : 'Independent Verification: UNAVAILABLE (OpenRouter unavailable; primary analysis preserved).';

  const matrixItems = v
    ? [
        { label: 'Full Agreement', val: v.counts.fullAgreement, color: 'text-[#13A878] dark:text-[#34D399]' },
        { label: 'Partial Agreement', val: v.counts.partialAgreement, color: 'text-[#C4820A] dark:text-[#FBBF24]' },
        { label: 'Disagreement', val: v.counts.disagreement, color: 'text-[#E5484D] dark:text-[#F87171]' },
        { label: 'Evidence Mismatch', val: v.counts.evidenceMismatch, color: 'text-[#F97316] dark:text-[#FB923C]' },
        { label: 'Unverifiable', val: v.counts.unverifiable, color: 'text-[#5A6786] dark:text-[#96A7CC]' },
        { label: 'Unique Findings', val: v.counts.unverifiedUnique, color: 'text-[#7957FF] dark:text-[#A78BFA]' },
        { label: 'Unsupported', val: v.counts.unsupported, color: 'text-[#E5484D] dark:text-[#F87171]' },
      ]
    : [];

  return (
    <div className="space-y-6">
      {/* Selector Header */}
      <div className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] p-5 flex flex-wrap items-center justify-between gap-4 shadow-xs">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
            Verification Center
          </h1>
          <select
            value={selectedId}
            onChange={(e) => {
              setSelectedId(e.target.value);
              navigate(`/verification/${e.target.value}`);
            }}
            aria-label="Select contract analysis"
            className="px-3 py-2 text-xs sm:text-sm rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD] focus:outline-none focus:border-[#246BFD]"
          >
            {listData.analyses.map((a) => (
              <option key={a.id} value={a.id}>
                {a.documentName} · {a.status}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={rerunning || !selectedId || analysis?.status === 'FAILED'}
            onClick={handleRerunVerification}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] hover:bg-[#EDF1FA] dark:bg-[#070B1E] dark:hover:bg-[#15204B] disabled:opacity-50 text-[#0B1230] dark:text-[#F1F5FD] whitespace-nowrap transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#246BFD] dark:text-[#19D5E8] ${rerunning ? 'animate-spin' : ''}`} />
            <span>{rerunning ? 'Verifying...' : 'Re-run Verification'}</span>
          </button>

          <button
            type="button"
            onClick={() => navigate('/review')}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-gradient-to-r from-[#246BFD] to-[#19D5E8] hover:brightness-105 text-white whitespace-nowrap transition-all shadow-xs"
          >
            Review Queue ({humanReviewNeededCount})
          </button>
        </div>
      </div>

      {/* Transparency & Legal Notice */}
      <div className="rounded-xl border border-[#F5B942]/45 bg-[#F5B942]/10 dark:bg-[#F5B942]/12 p-4 space-y-1">
        <div className="flex items-center gap-2 text-xs font-semibold text-[#C4820A] dark:text-[#FBBF24]">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{v?.legalWarning || 'AI agreement does not guarantee legal correctness.'}</span>
        </div>
        <p className="text-xs text-[#0B1230] dark:text-[#F1F5FD]/90">
          {v?.notice || analysis?.verificationNotice || 'Independent verification unavailable: only one model configured.'}
        </p>
      </div>

      {/* Model Comparison Cards */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="rounded-xl border border-[#246BFD]/30 dark:border-[#246BFD]/40 bg-white dark:bg-[#0F1738] p-5 space-y-2 shadow-xs">
          <div className="text-xs font-semibold text-[#246BFD] dark:text-[#19D5E8]">Primary Analyzer</div>
          <div className="text-sm font-semibold font-mono text-[#0B1230] dark:text-[#F1F5FD] truncate">
            {v?.primaryProvider
              ? `${v.primaryProvider}:${v.primaryModel}`
              : analysis?.primaryProvider
                ? `${analysis.primaryProvider}:${analysis.primaryModel}`
                : 'Not assigned'}
          </div>
          <div className="text-xs text-[#5A6786] dark:text-[#96A7CC] font-mono tabular-nums">
            {primaryExec
              ? `${primaryExec.status} · ${primaryAvgLatency}ms · ${primaryTotalTokens || primaryExec.totalTokens || 'Unknown'} tok`
              : analysis?.primaryProvider
                ? 'Metrics recorded in analysis history'
                : 'Execution metrics pending'}
          </div>
        </div>

        <div className="rounded-xl border border-[#7957FF]/30 dark:border-[#7957FF]/40 bg-white dark:bg-[#0F1738] p-5 space-y-2 shadow-xs">
          <div className="text-xs font-semibold text-[#7957FF] dark:text-[#A78BFA]">Independent Verifier</div>
          <div className="text-sm font-semibold font-mono text-[#0B1230] dark:text-[#F1F5FD] truncate">
            {verifierTitle}
          </div>
          <div className="text-xs text-[#5A6786] dark:text-[#96A7CC] font-mono tabular-nums">
            {verifierSubtitle}
          </div>
        </div>

        <div className="rounded-xl border border-[#13C7A5]/35 dark:border-[#13C7A5]/40 bg-white dark:bg-[#0F1738] p-5 space-y-2 shadow-xs">
          <div className="text-xs font-semibold text-[#13A878] dark:text-[#13C7A5]">Agreement Rate</div>
          <div className="text-3xl font-display font-bold font-mono tabular-nums text-[#13A878] dark:text-[#13C7A5]">
            {v?.agreementPercentage !== null && v?.agreementPercentage !== undefined
              ? `${v.agreementPercentage}%`
              : 'N/A'}
          </div>
          <div className="text-xs text-[#5A6786] dark:text-[#96A7CC] tabular-nums">
            Human review required: {humanReviewNeededCount} finding(s)
          </div>
        </div>

        <div className="rounded-xl border border-[#F97316]/35 dark:border-[#F97316]/40 bg-white dark:bg-[#0F1738] p-5 space-y-2 shadow-xs">
          <div className="text-xs font-semibold text-[#F97316] dark:text-[#FB923C]">Tracked Disagreements</div>
          <div className="text-3xl font-display font-bold font-mono tabular-nums text-[#F97316] dark:text-[#FB923C]">
            {disagreements.length}
          </div>
          <div className="text-xs text-[#5A6786] dark:text-[#96A7CC] tabular-nums">
            Open/Unresolved:{' '}
            {disagreements.filter((d) => d.resolutionStatus === 'OPEN' || d.resolutionStatus === 'UNRESOLVED').length}
          </div>
        </div>
      </div>

      {/* Outcome Matrix */}
      {v && (
        <div className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] p-5 shadow-xs">
          <h2 className="text-sm font-display font-bold text-[#0B1230] dark:text-[#F1F5FD] mb-4">
            Verification Outcome Matrix
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 text-center">
            {matrixItems.map(({ label, val, color }) => (
              <div
                key={label}
                className="p-3 rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E]"
              >
                <div className={`text-xl font-bold font-mono tabular-nums ${color}`}>{val}</div>
                <div className="text-[11px] text-[#5A6786] dark:text-[#96A7CC] mt-0.5">{label}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Interactive Disagreement Review Panel */}
      {selectedFinding && (
        <div className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] p-5 space-y-5 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F4] dark:border-[#1E2A4A] pb-3">
            <div>
              <div className="text-xs font-mono text-[#5A6786] dark:text-[#96A7CC] flex items-center gap-2">
                <GitCompare className="w-3.5 h-3.5 text-[#246BFD]" />
                <span>Disagreement &amp; Verification · {selectedFinding.findingId}</span>
                {activeDisagreement && (
                  <span className="text-[#7957FF] dark:text-[#A78BFA] font-semibold">
                    · {activeDisagreement.resolutionStatus}
                  </span>
                )}
              </div>
              <h3 className="text-base font-display font-bold text-[#0B1230] dark:text-[#F1F5FD] mt-0.5">
                {selectedFinding.title}
              </h3>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <VerificationText status={selectedFinding.verificationStatus} />
              <button
                type="button"
                disabled={recheckingFinding}
                onClick={handleThirdModelRecheck}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-[#7957FF]/40 bg-[#7957FF]/10 hover:bg-[#7957FF]/18 text-[#7957FF] dark:text-[#A78BFA] disabled:opacity-50"
              >
                <Scale className="w-3.5 h-3.5" />
                <span>
                  {recheckingFinding ? 'Running 3rd Model...' : 'Run 3rd-Model Check'}
                </span>
              </button>
            </div>
          </div>

          {/* Side-by-Side Model Outputs */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
            {/* Primary */}
            <div className="p-4 rounded-lg bg-[#F5F7FC] dark:bg-[#070B1E] border border-[#246BFD]/30 dark:border-[#246BFD]/40 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#246BFD] dark:text-[#19D5E8]">
                  Primary ({selectedFinding.primaryProvider}:{selectedFinding.primaryModel})
                </span>
                <SeverityText severity={selectedFinding.severity} />
              </div>
              <div className="font-mono text-[11px] text-[#5A6786] dark:text-[#96A7CC]">
                Category: {selectedFinding.category} · Conf {Math.round(selectedFinding.confidence * 100)}%
              </div>
              <p className="text-[#5A6786] dark:text-[#96A7CC] leading-relaxed">{selectedFinding.explanation}</p>
              <div className="pt-1 text-[#0B1230] dark:text-[#F1F5FD]">
                <strong>Recommendation:</strong> {selectedFinding.recommendation}
              </div>
            </div>

            {/* Secondary Verifier */}
            <div className="p-4 rounded-lg bg-[#F5F7FC] dark:bg-[#070B1E] border border-[#7957FF]/30 dark:border-[#7957FF]/40 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#7957FF] dark:text-[#A78BFA]">
                  Verifier (
                  {selectedFinding.verifierProvider
                    ? `${selectedFinding.verifierProvider}:${selectedFinding.verifierModel}`
                    : 'Deterministic'}
                  )
                </span>
                {selectedFinding.verifierSeverity ? (
                  <SeverityText severity={selectedFinding.verifierSeverity} />
                ) : (
                  <span className="font-mono text-[#5A6786] dark:text-[#96A7CC]">N/A</span>
                )}
              </div>
              <div className="font-mono text-[11px] text-[#5A6786] dark:text-[#96A7CC]">
                Category: {selectedFinding.verifierCategory || selectedFinding.category} ·{' '}
                {selectedFinding.evidenceVerified ? 'Quote Verified' : 'Quote Unverified'}
              </div>
              <p className="text-[#5A6786] dark:text-[#96A7CC] leading-relaxed">
                {selectedFinding.verifierExplanation ||
                  (selectedFinding.evidenceVerified
                    ? 'Verbatim source quote verified against extracted contract text.'
                    : 'Verbatim source quote could not be confirmed in extracted contract text.')}
              </p>
              {selectedFinding.verifierRecommendation && (
                <div className="pt-1 text-[#0B1230] dark:text-[#F1F5FD]">
                  <strong>Verifier Rec:</strong> {selectedFinding.verifierRecommendation}
                </div>
              )}
              {selectedFinding.verifierMissingInformation && (
                <div className="pt-1 text-[#C4820A] dark:text-[#FBBF24]">
                  <strong>Missing Context:</strong> {selectedFinding.verifierMissingInformation}
                </div>
              )}
            </div>

            {/* Third Model & Original Clause Quote */}
            <div className="p-4 rounded-lg bg-[#F5F7FC] dark:bg-[#070B1E] border border-[#13C7A5]/35 dark:border-[#13C7A5]/40 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#13A878] dark:text-[#34D399]">
                  3rd-Model &amp; Source Evidence
                </span>
                {activeDisagreement?.thirdModelOutput && (
                  <SeverityText severity={activeDisagreement.thirdModelOutput.assessedSeverity} />
                )}
              </div>
              <div className="p-2.5 rounded border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] italic text-[#0B1230] dark:text-[#F1F5FD]">
                &ldquo;{selectedFinding.sourceQuote}&rdquo;
              </div>
              {activeDisagreement?.thirdModelOutput ? (
                <div className="space-y-1 text-[#5A6786] dark:text-[#96A7CC]">
                  <div className="font-mono text-[11px] text-[#0B1230] dark:text-[#F1F5FD]">
                    {activeDisagreement.thirdModelOutput.provider}:{activeDisagreement.thirdModelOutput.model}
                  </div>
                  <p>{activeDisagreement.thirdModelOutput.summary}</p>
                </div>
              ) : selectedFinding.adjudicatorDecision ? (
                <p className="text-[#5A6786] dark:text-[#96A7CC]">{selectedFinding.adjudicatorDecision}</p>
              ) : (
                <p className="text-[#5A6786] dark:text-[#96A7CC]">
                  Run 3rd-model check for an independent tie-break.
                </p>
              )}
            </div>
          </div>

          {/* Highlighted Field Differences */}
          {selectedFinding.fieldDifferences && selectedFinding.fieldDifferences.length > 0 && (
            <div className="rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] overflow-hidden">
              <div className="px-4 py-2.5 bg-[#F5F7FC] dark:bg-[#070B1E] border-b border-[#E2E8F4] dark:border-[#1E2A4A] text-xs font-semibold text-[#0B1230] dark:text-[#F1F5FD]">
                Field-by-Field Model Comparison
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#E2E8F4] dark:border-[#1E2A4A] text-[#5A6786] dark:text-[#96A7CC]">
                    <tr>
                      <th className="px-4 py-2 font-medium">Field</th>
                      <th className="px-4 py-2 font-medium">Primary Output</th>
                      <th className="px-4 py-2 font-medium">Secondary Output</th>
                      <th className="px-4 py-2 font-medium">Alignment</th>
                      <th className="px-4 py-2 font-medium">Note</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F4] dark:divide-[#1E2A4A]">
                    {selectedFinding.fieldDifferences.map((diff) => (
                      <tr
                        key={diff.field}
                        className={diff.matches ? '' : 'bg-[#F97316]/6 dark:bg-[#F97316]/10'}
                      >
                        <td className="px-4 py-2 font-mono font-semibold text-[#0B1230] dark:text-[#F1F5FD]">
                          {diff.field}
                        </td>
                        <td className="px-4 py-2 text-[#5A6786] dark:text-[#96A7CC]">{diff.primaryValue}</td>
                        <td className="px-4 py-2 text-[#5A6786] dark:text-[#96A7CC]">{diff.secondaryValue}</td>
                        <td className="px-4 py-2 font-mono font-semibold">
                          {diff.matches ? (
                            <span className="text-[#13A878] dark:text-[#34D399] inline-flex items-center gap-1">
                              <CheckCircle2 className="w-3 h-3" /> MATCH
                            </span>
                          ) : (
                            <span className="text-[#F97316] dark:text-[#FB923C]">
                              DIVERGES ({diff.significance})
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2 text-[#5A6786] dark:text-[#96A7CC]">{diff.note}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Resolution Action Controls */}
          <div className="pt-3 border-t border-[#E2E8F4] dark:border-[#1E2A4A] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-[#0B1230] dark:text-[#F1F5FD]">
                Resolution Controls
              </span>
              <span className="font-mono text-[#5A6786] dark:text-[#96A7CC]">
                Review Status: {selectedFinding.reviewStatus}
              </span>
            </div>

            {showModifyFields && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 p-3.5 rounded-lg bg-[#F5F7FC] dark:bg-[#070B1E] border border-[#E2E8F4] dark:border-[#1E2A4A] text-xs">
                <div>
                  <label className="block font-medium text-[#5A6786] dark:text-[#96A7CC] mb-1">
                    Final Severity
                  </label>
                  <select
                    value={customSeverity}
                    onChange={(e) => setCustomSeverity(e.target.value as RiskSeverity)}
                    className="w-full px-2.5 py-1.5 rounded border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738]"
                  >
                    {(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFORMATIONAL'] as RiskSeverity[]).map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-[#5A6786] dark:text-[#96A7CC] mb-1">
                    Final Explanation
                  </label>
                  <input
                    type="text"
                    value={customExplanation}
                    onChange={(e) => setCustomExplanation(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#5A6786] dark:text-[#96A7CC] mb-1">
                    Final Recommendation
                  </label>
                  <input
                    type="text"
                    value={customRecommendation}
                    onChange={(e) => setCustomRecommendation(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738]"
                  />
                </div>
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="text"
                value={resolutionNotes}
                onChange={(e) => setResolutionNotes(e.target.value)}
                placeholder="Reviewer notes..."
                className="flex-1 px-3 py-2 text-xs rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD]"
              />
              <label className="inline-flex items-center gap-1.5 text-xs text-[#5A6786] dark:text-[#96A7CC] shrink-0">
                <input
                  type="checkbox"
                  checked={humanConfirmed}
                  onChange={(e) => setHumanConfirmed(e.target.checked)}
                />
                <span>Human Confirmed</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!canResolveDirectly || Boolean(resolvingAction)}
                onClick={() => handleResolveAction('APPROVE_PRIMARY')}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#13A878] hover:bg-[#108F65] disabled:opacity-45 text-white"
              >
                Approve Primary
              </button>
              <button
                type="button"
                disabled={!canResolveDirectly || Boolean(resolvingAction) || !selectedFinding.verifierSeverity}
                onClick={() => handleResolveAction('APPROVE_SECONDARY')}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#7957FF] hover:bg-[#6541F0] disabled:opacity-45 text-white"
              >
                Approve Secondary
              </button>
              {!showModifyFields ? (
                <button
                  type="button"
                  disabled={!canResolveDirectly}
                  onClick={() => setShowModifyFields(true)}
                  className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-[#246BFD] text-[#246BFD] dark:text-[#19D5E8] hover:bg-[#246BFD]/10 disabled:opacity-45"
                >
                  Modify Final Finding
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!canResolveDirectly || Boolean(resolvingAction)}
                  onClick={() => handleResolveAction('MODIFY_FINAL')}
                  className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#246BFD] text-white hover:brightness-105 disabled:opacity-45"
                >
                  Save Modified Finding
                </button>
              )}
              <button
                type="button"
                disabled={Boolean(resolvingAction)}
                onClick={() => handleResolveAction('MARK_UNRESOLVED')}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-[#F97316]/50 text-[#F97316] dark:text-[#FB923C] hover:bg-[#F97316]/10 disabled:opacity-45"
              >
                Mark Unresolved
              </button>
              <button
                type="button"
                disabled={Boolean(resolvingAction)}
                onClick={() => handleResolveAction('SEND_HUMAN_REVIEW')}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] text-[#0B1230] dark:text-[#F1F5FD] hover:bg-[#F5F7FC] dark:hover:bg-[#15204B] disabled:opacity-45"
              >
                <UserCheck className="w-3.5 h-3.5 text-[#246BFD]" />
                <span>Send for Human Review</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Findings Verification Table */}
      <div className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-[#E2E8F4] dark:border-[#1E2A4A]">
          <h2 className="text-sm font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
            Audited Findings
          </h2>
        </div>

        {!analysis?.findings.length ? (
          <div className="p-6 text-xs text-[#5A6786] dark:text-[#96A7CC]">
            No findings recorded for this analysis.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-xs text-[#5A6786] dark:text-[#96A7CC]">
                <tr>
                  <th className="px-5 py-3 font-medium">Finding</th>
                  <th className="px-4 py-3 font-medium">Primary Severity</th>
                  <th className="px-4 py-3 font-medium">Verifier Severity</th>
                  <th className="px-4 py-3 font-medium">Verification Status</th>
                  <th className="px-5 py-3 font-medium">Adjudicator / Evidence</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F4] dark:divide-[#1E2A4A]">
                {analysis.findings.map((f) => {
                  const isActive = selectedFinding?.findingId === f.findingId;
                  return (
                    <tr
                      key={f.findingId}
                      onClick={() => {
                        setSelectedFinding(f);
                        setCustomSeverity(f.severity);
                        setCustomExplanation(f.explanation);
                        setCustomRecommendation(f.recommendation);
                      }}
                      className={`cursor-pointer transition-colors ${
                        isActive
                          ? 'bg-[#246BFD]/10 dark:bg-[#246BFD]/20'
                          : 'hover:bg-[#F5F7FC] dark:hover:bg-[#15204B]/60'
                      }`}
                    >
                      <td className="px-5 py-3">
                        <div className="font-medium text-[#0B1230] dark:text-[#F1F5FD]">{f.title}</div>
                        <div className="text-xs text-[#5A6786] dark:text-[#96A7CC]">{f.clauseReference}</div>
                      </td>
                      <td className="px-4 py-3">
                        <SeverityText severity={f.severity} />
                      </td>
                      <td className="px-4 py-3">
                        {f.verifierSeverity ? (
                          <SeverityText severity={f.verifierSeverity} />
                        ) : (
                          <span className="text-xs text-[#5A6786] dark:text-[#96A7CC]">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <VerificationText status={f.verificationStatus} />
                      </td>
                      <td className="px-5 py-3 text-xs text-[#5A6786] dark:text-[#96A7CC] max-w-xs">
                        {f.adjudicatorDecision || (f.evidenceVerified ? 'Source quote matched' : 'No verbatim quote found')}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
