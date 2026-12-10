import React, { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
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
import {
  formatNumber,
  translateApiError,
  translateSeverity,
  translateStatus,
  translateVerificationStatus,
} from '../i18n/formatters.ts';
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
  const { t, i18n } = useTranslation();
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
          t('verification.rerunSuccessToast', {
            target: `${res.verification.verifierProvider}:${res.verification.verifierModel}`,
          })
        );
      } else {
        pushToast('warning', res.verification.notice);
      }
      await refreshAll();
    } catch (err) {
      pushToast('error', translateApiError(err, t, 'verification.rerunFailed'));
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
        t('verification.thirdModelSuccessToast', {
          target: `${res.disagreement.thirdModelOutput?.provider}:${res.disagreement.thirdModelOutput?.model}`,
        })
      );
      await refreshAll();
    } catch (err) {
      pushToast('error', translateApiError(err, t, 'verification.thirdModelFailedToast'));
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
      pushToast(
        'success',
        t('verification.resolveSuccessToast', {
          action: action.replace(/_/g, ' '),
          id: selectedFinding.findingId,
        })
      );
      setResolutionNotes('');
      setShowModifyFields(false);
      await refreshAll();
    } catch (err) {
      pushToast('error', translateApiError(err, t, 'verification.actionFailedToast'));
    } finally {
      setResolvingAction(null);
    }
  };

  if (isLoading) return <TableSkeleton rows={5} />;

  if (!listData?.analyses.length) {
    return (
      <EmptyState
        icon={ShieldCheck}
        title={t('verification.emptyTitle')}
        description={t('verification.emptyDesc')}
        actionLabel={t('contracts.uploadNew')}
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
      ? t('verification.notStarted')
      : v?.verifierProvider
        ? `${v.verifierProvider}:${v.verifierModel}`
        : configuredCloudProviders >= 2
          ? t('verification.verifierAvailable')
          : t('verification.singleModelMode');

  const verifierSubtitle =
    analysis?.status === 'FAILED'
      ? t('verification.primaryFailedBeforeVerif')
      : verifierExec
        ? `${translateStatus(verifierExec.status, t)} · ${formatNumber(verifierExec.latencyMs, i18n.language)}ms · ${
            verifierExec.totalTokens !== null && verifierExec.totalTokens !== undefined
              ? formatNumber(verifierExec.totalTokens, i18n.language)
              : t('common.unknown')
          } ${t('verification.tokensUnit')}`
        : v?.verifierProvider
          ? t('verification.openrouterAuditDesc')
          : t('verification.verifierUnavailableDesc');

  const matrixItems = v
    ? [
        { label: t('verificationStatuses.FULL_AGREEMENT'), val: v.counts.fullAgreement, color: 'text-[var(--cg-lo)]' },
        { label: t('verificationStatuses.PARTIAL_AGREEMENT'), val: v.counts.partialAgreement, color: 'text-[var(--cg-md)]' },
        { label: t('verificationStatuses.DISAGREEMENT'), val: v.counts.disagreement, color: 'text-[var(--cg-hi)]' },
        { label: t('verificationStatuses.EVIDENCE_MISMATCH'), val: v.counts.evidenceMismatch, color: 'text-[var(--cg-hi)]' },
        { label: t('verificationStatuses.UNVERIFIABLE'), val: v.counts.unverifiable, color: 'text-[var(--cg-mu)]' },
        { label: t('verificationStatuses.UNVERIFIED_UNIQUE'), val: v.counts.unverifiedUnique, color: 'text-[var(--cg-ac)]' },
        { label: t('verificationStatuses.UNSUPPORTED'), val: v.counts.unsupported, color: 'text-[var(--cg-hi)]' },
      ]
    : [];

  return (
    <div className="space-y-6">
      {/* Selector Header */}
      <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 flex flex-wrap items-center justify-between gap-4 shadow-xs">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-display font-bold text-[var(--cg-fg)]">
            {t('verification.pageTitle')}
          </h1>
          <select
            value={selectedId}
            onChange={(e) => {
              setSelectedId(e.target.value);
              navigate(`/verification/${e.target.value}`);
            }}
            aria-label={t('verification.selectContractAnalysis')}
            className="px-3 py-2 text-xs sm:text-sm rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)] focus:outline-none focus:border-[var(--cg-ac)]"
          >
            {listData.analyses.map((a) => (
              <option key={a.id} value={a.id}>
                {a.documentName} · {translateStatus(a.status, t)}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={rerunning || !selectedId || analysis?.status === 'FAILED'}
            onClick={handleRerunVerification}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] hover:bg-[var(--cg-bg)] disabled:opacity-50 text-[var(--cg-fg)] whitespace-nowrap transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[var(--cg-ac)] ${rerunning ? 'animate-spin' : ''}`} />
            <span>{rerunning ? t('verification.rerunning') : t('verification.rerunBtn')}</span>
          </button>

          <button
            type="button"
            onClick={() => navigate('/review')}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50 whitespace-nowrap transition-all shadow-xs"
          >
            {t('verification.reviewQueueBtn', { count: humanReviewNeededCount })}
          </button>
        </div>
      </div>

      {/* Transparency & Legal Notice */}
      <div className="rounded-[var(--cg-radius)] border border-[var(--cg-md)]/45 bg-[var(--cg-mdb)] p-4 space-y-1">
        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--cg-md)]">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{v?.legalWarning || t('verification.legalWarningFallback')}</span>
        </div>
        <p className="text-xs text-[var(--cg-fg)]/90">
          {v?.notice || analysis?.verificationNotice || t('verification.unavailableFallback')}
        </p>
      </div>

      {/* Model Comparison Cards */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-ac)]/45 bg-[var(--cg-bg2)] p-5 space-y-2 shadow-xs">
          <div className="text-xs font-semibold text-[var(--cg-ac)]">
            {t('verification.primaryAnalyzer')}
          </div>
          <div className="text-sm font-semibold font-mono text-[var(--cg-fg)] truncate">
            {v?.primaryProvider
              ? `${v.primaryProvider}:${v.primaryModel}`
              : analysis?.primaryProvider
                ? `${analysis.primaryProvider}:${analysis.primaryModel}`
                : t('verification.notAssigned')}
          </div>
          <div className="text-xs text-[var(--cg-mu)] font-mono tabular-nums">
            {primaryExec
              ? `${translateStatus(primaryExec.status, t)} · ${formatNumber(primaryAvgLatency, i18n.language)}ms · ${
                  primaryTotalTokens || primaryExec.totalTokens
                    ? formatNumber(primaryTotalTokens || primaryExec.totalTokens, i18n.language)
                    : t('common.unknown')
                } ${t('verification.tokensUnit')}`
              : analysis?.primaryProvider
                ? t('verification.metricsRecordedHistory')
                : t('verification.metricsPending')}
          </div>
        </div>

        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-ac)]/40 bg-[var(--cg-bg2)] p-5 space-y-2 shadow-xs">
          <div className="text-xs font-semibold text-[var(--cg-ac)]">
            {t('verification.independentVerifier')}
          </div>
          <div className="text-sm font-semibold font-mono text-[var(--cg-fg)] truncate">
            {verifierTitle}
          </div>
          <div className="text-xs text-[var(--cg-mu)] font-mono tabular-nums">
            {verifierSubtitle}
          </div>
        </div>

        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-lo)]/40 bg-[var(--cg-bg2)] p-5 space-y-2 shadow-xs">
          <div className="text-xs font-semibold text-[var(--cg-lo)]">
            {t('verification.agreementRate')}
          </div>
          <div className="text-3xl font-display font-bold font-mono tabular-nums text-[var(--cg-lo)]">
            {v?.agreementPercentage !== null && v?.agreementPercentage !== undefined
              ? `${formatNumber(v.agreementPercentage, i18n.language)}%`
              : t('common.na')}
          </div>
          <div className="text-xs text-[var(--cg-mu)] tabular-nums">
            {t('verification.humanReviewRequiredCount', { count: humanReviewNeededCount })}
          </div>
        </div>

        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-hi)]/40 bg-[var(--cg-bg2)] p-5 space-y-2 shadow-xs">
          <div className="text-xs font-semibold text-[var(--cg-hi)]">
            {t('verification.trackedDisagreements')}
          </div>
          <div className="text-3xl font-display font-bold font-mono tabular-nums text-[var(--cg-hi)]">
            {formatNumber(disagreements.length, i18n.language)}
          </div>
          <div className="text-xs text-[var(--cg-mu)] tabular-nums">
            {t('verification.openUnresolvedCount', {
              count: disagreements.filter((d) => d.resolutionStatus === 'OPEN' || d.resolutionStatus === 'UNRESOLVED').length,
            })}
          </div>
        </div>
      </div>

      {/* Outcome Matrix */}
      {v && (
        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 shadow-xs">
          <h2 className="text-sm font-display font-bold text-[var(--cg-fg)] mb-4">
            {t('verification.outcomeMatrix')}
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 text-center">
            {matrixItems.map(({ label, val, color }) => (
              <div
                key={label}
                className="p-3 rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)]"
              >
                <div className={`text-xl font-bold font-mono tabular-nums ${color}`}>
                  {formatNumber(val, i18n.language)}
                </div>
                <div className="text-[11px] text-[var(--cg-mu)] mt-0.5">{label}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Interactive Disagreement Review Panel */}
      {selectedFinding && (
        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 space-y-5 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--cg-bd)] pb-3">
            <div>
              <div className="text-xs font-mono text-[var(--cg-mu)] flex items-center gap-2">
                <GitCompare className="w-3.5 h-3.5 text-[var(--cg-ac)]" />
                <span>{t('verification.disagreementVerificationPrefix', { id: selectedFinding.findingId })}</span>
                {activeDisagreement && (
                  <span className="text-[var(--cg-ac)] font-semibold">
                    · {translateVerificationStatus(activeDisagreement.resolutionStatus, t)}
                  </span>
                )}
              </div>
              <h3 className="text-base font-display font-bold text-[var(--cg-fg)] mt-0.5">
                {selectedFinding.title}
              </h3>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <VerificationText status={selectedFinding.verificationStatus} />
              <button
                type="button"
                disabled={recheckingFinding}
                onClick={handleThirdModelRecheck}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-[var(--cg-ac)]/40 bg-[var(--cg-ac)]/15 hover:bg-[var(--cg-ac)]/15 text-[var(--cg-ac)] disabled:opacity-50"
              >
                <Scale className="w-3.5 h-3.5" />
                <span>
                  {recheckingFinding ? t('verification.runningThirdModel') : t('verification.runThirdModel')}
                </span>
              </button>
            </div>
          </div>

          {/* Side-by-Side Model Outputs */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
            {/* Primary */}
            <div className="p-4 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-ac)]/45 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[var(--cg-ac)]">
                  {t('verification.primaryLabel', {
                    target: `${selectedFinding.primaryProvider}:${selectedFinding.primaryModel}`,
                  })}
                </span>
                <SeverityText severity={selectedFinding.severity} />
              </div>
              <div className="font-mono text-[11px] text-[var(--cg-mu)]">
                {t('verification.categoryConf', {
                  category: selectedFinding.category,
                  pct: Math.round(selectedFinding.confidence * 100),
                })}
              </div>
              <p className="text-[var(--cg-mu)] leading-relaxed">{selectedFinding.explanation}</p>
              <div className="pt-1 text-[var(--cg-fg)]">
                <strong>{t('workspace.recommendation')}:</strong> {selectedFinding.recommendation}
              </div>
            </div>

            {/* Secondary Verifier */}
            <div className="p-4 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-ac)]/40 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[var(--cg-ac)]">
                  {t('verification.verifierLabel', {
                    target: selectedFinding.verifierProvider
                      ? `${selectedFinding.verifierProvider}:${selectedFinding.verifierModel}`
                      : t('verification.deterministic'),
                  })}
                </span>
                {selectedFinding.verifierSeverity ? (
                  <SeverityText severity={selectedFinding.verifierSeverity} />
                ) : (
                  <span className="font-mono text-[var(--cg-mu)]">{t('common.na')}</span>
                )}
              </div>
              <div className="font-mono text-[11px] text-[var(--cg-mu)]">
                {selectedFinding.verifierCategory || selectedFinding.category} ·{' '}
                {selectedFinding.evidenceVerified ? t('verification.quoteVerified') : t('verification.quoteUnverified')}
              </div>
              <p className="text-[var(--cg-mu)] leading-relaxed">
                {selectedFinding.verifierExplanation ||
                  (selectedFinding.evidenceVerified
                    ? t('verification.verbatimVerifiedDesc')
                    : t('verification.verbatimUnverifiedDesc'))}
              </p>
              {selectedFinding.verifierRecommendation && (
                <div className="pt-1 text-[var(--cg-fg)]">
                  <strong>{t('verification.verifierRec')}:</strong> {selectedFinding.verifierRecommendation}
                </div>
              )}
              {selectedFinding.verifierMissingInformation && (
                <div className="pt-1 text-[var(--cg-md)]">
                  <strong>{t('verification.missingContext')}:</strong> {selectedFinding.verifierMissingInformation}
                </div>
              )}
            </div>

            {/* Third Model & Original Clause Quote */}
            <div className="p-4 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-lo)]/40 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[var(--cg-lo)]">
                  {t('verification.thirdModelAndEvidence')}
                </span>
                {activeDisagreement?.thirdModelOutput && (
                  <SeverityText severity={activeDisagreement.thirdModelOutput.assessedSeverity} />
                )}
              </div>
              <div className="p-2.5 rounded border border-[var(--cg-bd)] bg-[var(--cg-bg2)] italic text-[var(--cg-fg)]">
                &ldquo;{selectedFinding.sourceQuote}&rdquo;
              </div>
              {activeDisagreement?.thirdModelOutput ? (
                <div className="space-y-1 text-[var(--cg-mu)]">
                  <div className="font-mono text-[11px] text-[var(--cg-fg)]">
                    {activeDisagreement.thirdModelOutput.provider}:{activeDisagreement.thirdModelOutput.model}
                  </div>
                  <p>{activeDisagreement.thirdModelOutput.summary}</p>
                </div>
              ) : selectedFinding.adjudicatorDecision ? (
                <p className="text-[var(--cg-mu)]">{selectedFinding.adjudicatorDecision}</p>
              ) : (
                <p className="text-[var(--cg-mu)]">
                  {t('verification.thirdModelHint')}
                </p>
              )}
            </div>
          </div>

          {/* Highlighted Field Differences */}
          {selectedFinding.fieldDifferences && selectedFinding.fieldDifferences.length > 0 && (
            <div className="rounded-lg border border-[var(--cg-bd)] overflow-hidden">
              <div className="px-4 py-2.5 bg-[var(--cg-bg)] border-b border-[var(--cg-bd)] text-xs font-semibold text-[var(--cg-fg)]">
                {t('verification.fieldComparisonTitle')}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-start text-xs">
                  <thead className="border-b border-[var(--cg-bd)] text-[var(--cg-mu)]">
                    <tr>
                      <th className="px-4 py-2 font-medium">{t('verification.colField')}</th>
                      <th className="px-4 py-2 font-medium">{t('verification.colPrimaryOutput')}</th>
                      <th className="px-4 py-2 font-medium">{t('verification.colSecondaryOutput')}</th>
                      <th className="px-4 py-2 font-medium">{t('verification.colAlignment')}</th>
                      <th className="px-4 py-2 font-medium">{t('verification.colNote')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--cg-bd)]">
                    {selectedFinding.fieldDifferences.map((diff) => (
                      <tr
                        key={diff.field}
                        className={diff.matches ? '' : 'bg-[var(--cg-hib)] '}
                      >
                        <td className="px-4 py-2 font-mono font-semibold text-[var(--cg-fg)]">
                          {diff.field}
                        </td>
                        <td className="px-4 py-2 text-[var(--cg-mu)]">{diff.primaryValue}</td>
                        <td className="px-4 py-2 text-[var(--cg-mu)]">{diff.secondaryValue}</td>
                        <td className="px-4 py-2 font-mono font-semibold">
                          {diff.matches ? (
                            <span className="text-[var(--cg-lo)] inline-flex items-center gap-1">
                              <CheckCircle2 className="w-3 h-3" /> {t('verification.matchLabel')}
                            </span>
                          ) : (
                            <span className="text-[var(--cg-hi)]">
                              {t('verification.divergesLabel', { significance: diff.significance })}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2 text-[var(--cg-mu)]">{diff.note}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Resolution Action Controls */}
          <div className="pt-3 border-t border-[var(--cg-bd)] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-[var(--cg-fg)]">
                {t('verification.resolutionControls')}
              </span>
              <span className="font-mono text-[var(--cg-mu)]">
                {t('verification.reviewStatusLabel', {
                  status: translateVerificationStatus(selectedFinding.reviewStatus, t),
                })}
              </span>
            </div>

            {showModifyFields && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 p-3.5 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)] text-xs">
                <div>
                  <label className="block font-medium text-[var(--cg-mu)] mb-1">
                    {t('verification.finalSeverity')}
                  </label>
                  <select
                    value={customSeverity}
                    onChange={(e) => setCustomSeverity(e.target.value as RiskSeverity)}
                    className="w-full px-2.5 py-1.5 rounded border border-[var(--cg-bd)] bg-[var(--cg-bg2)]"
                  >
                    {(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFORMATIONAL'] as RiskSeverity[]).map((s) => (
                      <option key={s} value={s}>
                        {translateSeverity(s, t)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-[var(--cg-mu)] mb-1">
                    {t('verification.finalExplanation')}
                  </label>
                  <input
                    type="text"
                    value={customExplanation}
                    onChange={(e) => setCustomExplanation(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-[var(--cg-bd)] bg-[var(--cg-bg2)]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[var(--cg-mu)] mb-1">
                    {t('verification.finalRecommendation')}
                  </label>
                  <input
                    type="text"
                    value={customRecommendation}
                    onChange={(e) => setCustomRecommendation(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-[var(--cg-bd)] bg-[var(--cg-bg2)]"
                  />
                </div>
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="text"
                value={resolutionNotes}
                onChange={(e) => setResolutionNotes(e.target.value)}
                placeholder={t('verification.reviewerNotesPlaceholder')}
                className="flex-1 px-3 py-2 text-xs rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)]"
              />
              <label className="inline-flex items-center gap-1.5 text-xs text-[var(--cg-mu)] shrink-0">
                <input
                  type="checkbox"
                  checked={humanConfirmed}
                  onChange={(e) => setHumanConfirmed(e.target.checked)}
                />
                <span>{t('verification.humanConfirmed')}</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!canResolveDirectly || Boolean(resolvingAction)}
                onClick={() => handleResolveAction('APPROVE_PRIMARY')}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[var(--cg-lo)] hover:brightness-105 disabled:opacity-45 text-[var(--cg-acfg)]"
              >
                {t('verification.approvePrimary')}
              </button>
              <button
                type="button"
                disabled={!canResolveDirectly || Boolean(resolvingAction) || !selectedFinding.verifierSeverity}
                onClick={() => handleResolveAction('APPROVE_SECONDARY')}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[var(--cg-ac)] hover:brightness-105 disabled:opacity-45 text-[var(--cg-acfg)]"
              >
                {t('verification.approveSecondary')}
              </button>
              {!showModifyFields ? (
                <button
                  type="button"
                  disabled={!canResolveDirectly}
                  onClick={() => setShowModifyFields(true)}
                  className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-[var(--cg-ac)] text-[var(--cg-ac)] hover:bg-[var(--cg-ac)]/10 disabled:opacity-45"
                >
                  {t('verification.modifyFinal')}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!canResolveDirectly || Boolean(resolvingAction)}
                  onClick={() => handleResolveAction('MODIFY_FINAL')}
                  className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-45"
                >
                  {t('verification.saveModified')}
                </button>
              )}
              <button
                type="button"
                disabled={Boolean(resolvingAction)}
                onClick={() => handleResolveAction('MARK_UNRESOLVED')}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-[var(--cg-hi)]/50 text-[var(--cg-hi)] hover:bg-[var(--cg-hib)] disabled:opacity-45"
              >
                {t('verification.markUnresolved')}
              </button>
              <button
                type="button"
                disabled={Boolean(resolvingAction)}
                onClick={() => handleResolveAction('SEND_HUMAN_REVIEW')}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg border border-[var(--cg-bd)] text-[var(--cg-fg)] hover:bg-[var(--cg-bg)] disabled:opacity-45"
              >
                <UserCheck className="w-3.5 h-3.5 text-[var(--cg-ac)]" />
                <span>{t('verification.sendHumanReview')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Findings Verification Table */}
      <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-[var(--cg-bd)]">
          <h2 className="text-sm font-display font-bold text-[var(--cg-fg)]">
            {t('verification.auditedFindings')}
          </h2>
        </div>

        {!analysis?.findings.length ? (
          <div className="p-6 text-xs text-[var(--cg-mu)]">
            {t('review.noFindings')}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start text-sm">
              <thead className="border-b border-[var(--cg-bd)] bg-[var(--cg-bg)] text-xs text-[var(--cg-mu)]">
                <tr>
                  <th className="px-5 py-3 font-medium">{t('verification.colFinding')}</th>
                  <th className="px-4 py-3 font-medium">{t('verification.colPrimarySeverity')}</th>
                  <th className="px-4 py-3 font-medium">{t('verification.colVerifierSeverity')}</th>
                  <th className="px-4 py-3 font-medium">{t('verification.colVerificationStatus')}</th>
                  <th className="px-5 py-3 font-medium">{t('verification.colAdjudicatorEvidence')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--cg-bd)]">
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
 ? 'bg-[var(--cg-ac)]/15'
 : 'hover:bg-[var(--cg-bg)]'
 }`}
                    >
                      <td className="px-5 py-3">
                        <div className="font-medium text-[var(--cg-fg)]">{f.title}</div>
                        <div className="text-xs text-[var(--cg-mu)]">{f.clauseReference}</div>
                      </td>
                      <td className="px-4 py-3">
                        <SeverityText severity={f.severity} />
                      </td>
                      <td className="px-4 py-3">
                        {f.verifierSeverity ? (
                          <SeverityText severity={f.verifierSeverity} />
                        ) : (
                          <span className="text-xs text-[var(--cg-mu)]">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <VerificationText status={f.verificationStatus} />
                      </td>
                      <td className="px-5 py-3 text-xs text-[var(--cg-mu)] max-w-xs">
                        {f.adjudicatorDecision ||
                          (f.evidenceVerified ? t('verification.sourceQuoteMatched') : t('verification.noVerbatimQuote'))}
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
