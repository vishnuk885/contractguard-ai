import React, { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AlertCircle, Search, UserCheck, UserPlus } from 'lucide-react';
import { hasPermission } from '../../../shared/rbac.ts';
import { DisagreementRecord, ReviewRecord, RiskFinding, RiskSeverity } from '../../../shared/types.ts';
import {
  ConfirmDialog,
  EmptyState,
  PageHeader,
  SeverityText,
  TableSkeleton,
  VerificationText,
  useToast,
} from '../components/UIPrimitives.tsx';
import { useAuth } from '../contexts/AuthContext.tsx';
import {
  translateApiError,
  translateRole,
  translateSeverity,
  translateVerificationStatus,
} from '../i18n/formatters.ts';
import { apiRequest } from '../services/api.ts';

interface EligibleReviewer {
  id: string;
  name: string;
  email: string;
  role: string;
  canonicalRole: string;
}

interface ReviewQueueItem {
  analysisId: string;
  documentId: string;
  documentName: string;
  documentOwnerId: string;
  priority?: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  assignedReviewerId?: string | null;
  assignedReviewer?: string | null;
  disagreement?: DisagreementRecord | null;
  finding: RiskFinding;
}

type ReviewDecisionOption =
  | 'APPROVED'
  | 'REJECTED'
  | 'MODIFIED'
  | 'SEVERITY_MODIFIED'
  | 'OVERRIDDEN'
  | 'REQUEST_EVIDENCE'
  | 'ESCALATED';

type ReviewFilterTab =
  | 'ALL'
  | 'PENDING'
  | 'ASSIGNED'
  | 'REQUIRES_EVIDENCE'
  | 'ESCALATED'
  | 'DISAGREEMENT'
  | 'RESOLVED';

function PriorityBadge({ priority }: { priority: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' }) {
  const { t } = useTranslation();
  const tone =
    priority === 'CRITICAL'
      ? 'bg-[var(--cg-hib)] text-[var(--cg-hi)] border-[var(--cg-hi)]/35'
      : priority === 'HIGH'
        ? 'bg-[var(--cg-md)] text-[var(--cg-md)] border-[var(--cg-md)]/30'
        : priority === 'MEDIUM'
          ? 'bg-[var(--cg-ac)]/10 text-[var(--cg-ac)] border-[var(--cg-ac)]/30'
          : 'bg-[var(--cg-bg)] text-[var(--cg-mu)]  border-[var(--cg-bd)]';
  return (
    <span className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold uppercase tracking-wide ${tone}`}>
      {t('review.priorityPrefix', { priority: translateSeverity(priority, t) })}
    </span>
  );
}

export function HumanReviewPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const canDecide = hasPermission(user?.role, 'reviews:decide');
  const canRequestEvidence = hasPermission(user?.role, 'reviews:request_evidence') || canDecide;
  const canAssign = hasPermission(user?.role, 'reviews:assign') || canDecide;

  const [selectedItem, setSelectedItem] = useState<ReviewQueueItem | null>(null);
  const [filterTab, setFilterTab] = useState<ReviewFilterTab>('ALL');
  const [search, setSearch] = useState('');
  const [decision, setDecision] = useState<ReviewDecisionOption>(
    canDecide ? 'APPROVED' : 'REQUEST_EVIDENCE'
  );
  const [newSeverity, setNewSeverity] = useState<RiskSeverity>('HIGH');
  const [updatedExplanation, setUpdatedExplanation] = useState('');
  const [updatedRecommendation, setUpdatedRecommendation] = useState('');
  const [comment, setComment] = useState('');
  const [justification, setJustification] = useState('');
  const [selectedReviewerId, setSelectedReviewerId] = useState('');
  const [assigning, setAssigning] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['review-queue'],
    queryFn: () =>
      apiRequest<{
        queue: ReviewQueueItem[];
        history: ReviewRecord[];
        eligibleReviewers?: EligibleReviewer[];
        summary?: Record<string, number>;
      }>('/review'),
  });

  const queue = data?.queue || [];
  const history = data?.history || [];
  const eligibleReviewers = data?.eligibleReviewers || [];

  const availableDecisionOptions = useMemo<Array<{ value: ReviewDecisionOption; label: string }>>(() => {
    const opts: Array<{ value: ReviewDecisionOption; label: string }> = [];
    if (canDecide) {
      opts.push(
        { value: 'APPROVED', label: t('review.decisionApproved') },
        { value: 'REJECTED', label: t('review.decisionRejected') },
        { value: 'MODIFIED', label: t('review.decisionModified') },
        { value: 'SEVERITY_MODIFIED', label: t('review.decisionSeverityModified') },
        { value: 'OVERRIDDEN', label: t('review.decisionOverridden') }
      );
    }
    if (canRequestEvidence) {
      opts.push(
        { value: 'REQUEST_EVIDENCE', label: t('review.decisionRequestEvidence') },
        { value: 'ESCALATED', label: t('review.decisionEscalated') }
      );
    }
    return opts;
  }, [canDecide, canRequestEvidence, t]);

  useEffect(() => {
    if (availableDecisionOptions.length > 0 && !availableDecisionOptions.some((o) => o.value === decision)) {
      setDecision(availableDecisionOptions[0].value);
    }
  }, [availableDecisionOptions, decision]);

  const filteredQueue = useMemo(() => {
    const q = search.trim().toLowerCase();
    const priorityRank: Record<string, number> = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };
    return queue
      .filter((item) => {
        const rs = item.finding.reviewStatus;
        if (filterTab === 'PENDING' && rs !== 'PENDING_REVIEW' && rs !== 'NONE') return false;
        if (filterTab === 'ASSIGNED' && rs !== 'ASSIGNED' && rs !== 'IN_REVIEW') return false;
        if (filterTab === 'REQUIRES_EVIDENCE' && rs !== 'REQUIRES_EVIDENCE') return false;
        if (filterTab === 'ESCALATED' && rs !== 'ESCALATED') return false;
        if (
          filterTab === 'RESOLVED' &&
          rs !== 'APPROVED' &&
          rs !== 'REJECTED' &&
          rs !== 'MODIFIED' &&
          rs !== 'SEVERITY_MODIFIED' &&
          rs !== 'OVERRIDDEN'
        ) {
          return false;
        }
        if (
          filterTab === 'DISAGREEMENT' &&
          item.finding.verificationStatus !== 'DISAGREEMENT' &&
          item.finding.verificationStatus !== 'EVIDENCE_MISMATCH'
        ) {
          return false;
        }
        if (q) {
          const hay = `${item.documentName} ${item.finding.title} ${item.finding.clauseReference} ${item.finding.category} ${item.assignedReviewer || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const pa = priorityRank[a.priority || a.finding.reviewPriority || 'MEDIUM'] || 2;
        const pb = priorityRank[b.priority || b.finding.reviewPriority || 'MEDIUM'] || 2;
        return pb - pa;
      });
  }, [queue, filterTab, search]);

  useEffect(() => {
    if (filteredQueue.length === 0) {
      if (selectedItem) setSelectedItem(null);
      return;
    }
    const stillVisible =
      selectedItem &&
      filteredQueue.some(
        (item) =>
          item.analysisId === selectedItem.analysisId &&
          item.finding.findingId === selectedItem.finding.findingId
      );
    if (!stillVisible) {
      const first = filteredQueue[0];
      setSelectedItem(first);
      setNewSeverity(first.finding.severity);
      setUpdatedExplanation(first.finding.explanation);
      setUpdatedRecommendation(first.finding.recommendation);
    }
  }, [filteredQueue, selectedItem]);

  const independentReviewersForSelected = useMemo(() => {
    if (!selectedItem) return [];
    return eligibleReviewers.filter((r) => r.id !== selectedItem.documentOwnerId);
  }, [eligibleReviewers, selectedItem]);

  useEffect(() => {
    if (independentReviewersForSelected.length > 0) {
      if (
        selectedItem?.assignedReviewerId &&
        independentReviewersForSelected.some((r) => r.id === selectedItem.assignedReviewerId)
      ) {
        setSelectedReviewerId(selectedItem.assignedReviewerId);
      } else {
        setSelectedReviewerId(independentReviewersForSelected[0].id);
      }
    } else {
      setSelectedReviewerId('');
    }
  }, [independentReviewersForSelected, selectedItem]);

  const isSelfUploadedApproval = Boolean(
    selectedItem &&
      user?.id &&
      selectedItem.documentOwnerId === user.id &&
      decision === 'APPROVED'
  );
  const canSubmitCurrentDecision =
    availableDecisionOptions.some((o) => o.value === decision) &&
    !isSelfUploadedApproval;
  const commentTooShort = comment.trim().length < 3;
  const justificationTooShort = justification.trim().length < 5;

  const invalidateReviewQueries = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['review-queue'] }),
      queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
      queryClient.invalidateQueries({ queryKey: ['verification'] }),
      queryClient.invalidateQueries({ queryKey: ['analyses-list'] }),
      queryClient.invalidateQueries({ queryKey: ['analysis'] }),
    ]);
  };

  const handleAssignReviewer = async () => {
    if (!selectedItem || !selectedReviewerId) return;
    setAssigning(true);
    try {
      const res = await apiRequest<{ assignedReviewer: { name: string } }>(
        `/review/${selectedItem.finding.findingId}/assign`,
        {
          method: 'POST',
          body: JSON.stringify({
            analysisId: selectedItem.analysisId,
            reviewerId: selectedReviewerId,
          }),
        }
      );
      pushToast(
        'success',
        t('review.assignedToast', {
          reviewer: res.assignedReviewer?.name || selectedReviewerId,
          title: selectedItem.finding.title,
        })
      );
      await invalidateReviewQueries();
    } catch (err) {
      pushToast('error', translateApiError(err, t, 'review.assignFailed'));
    } finally {
      setAssigning(false);
    }
  };

  const submitDecision = async (humanConfirmed: boolean) => {
    if (!selectedItem) return;
    setSubmitting(true);
    try {
      const payload: Record<string, unknown> = {
        analysisId: selectedItem.analysisId,
        decision,
        newSeverity,
        comment,
        justification,
        humanConfirmed,
      };
      if (decision === 'MODIFIED' || decision === 'OVERRIDDEN') {
        if (updatedExplanation.trim()) payload.updatedExplanation = updatedExplanation.trim();
        if (updatedRecommendation.trim()) payload.updatedRecommendation = updatedRecommendation.trim();
      }
      if (decision === 'ESCALATED' && selectedReviewerId) {
        payload.escalateToReviewerId = selectedReviewerId;
      }

      await apiRequest(`/review/${selectedItem.finding.findingId}/decision`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      pushToast(
        'success',
        t('review.recordedToast', {
          decision: translateVerificationStatus(decision, t),
          title: selectedItem.finding.title,
        })
      );
      setComment('');
      setJustification('');
      setConfirmOpen(false);
      await invalidateReviewQueries();
    } catch (err: any) {
      if (err?.requiresHumanConfirmation) {
        setConfirmOpen(true);
      } else {
        pushToast('error', translateApiError(err, t, 'review.decisionFailed'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (isLoading) return <TableSkeleton rows={5} />;

  const selectedPriority =
    selectedItem?.priority || selectedItem?.finding.reviewPriority || 'MEDIUM';
  const selectedAssignedReviewer =
    selectedItem?.assignedReviewer || selectedItem?.finding.assignedReviewer || t('review.defaultQueueName');
  const selectedDisagreement = selectedItem?.disagreement || null;
  const selectedDiffs =
    selectedDisagreement?.fieldDifferences || selectedItem?.finding.fieldDifferences || [];
  const summary = data?.summary;

  return (
    <div className="space-y-6">
      <PageHeader title={t('nav.review')} subtitle={t('review.subtitle')} />

      {/* Filter Bar */}
      <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-4 flex flex-wrap items-center justify-between gap-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[var(--cg-bg)]">
          {(
            [
              ['ALL', t('review.allFlagged', { count: queue.length })],
              ['PENDING', `${t('review.pendingReviewTab')}${summary ? ` (${summary.PENDING_REVIEW ?? 0})` : ''}`],
              ['ASSIGNED', `${t('review.assignedTab')}${summary ? ` (${summary.ASSIGNED ?? 0})` : ''}`],
              ['REQUIRES_EVIDENCE', `${t('review.requiresEvidenceTab')}${summary ? ` (${summary.REQUIRES_EVIDENCE ?? 0})` : ''}`],
              ['ESCALATED', `${t('review.escalatedTab')}${summary ? ` (${summary.ESCALATED ?? 0})` : ''}`],
              ['DISAGREEMENT', t('review.disagreementsTab')],
              ['RESOLVED', `${t('review.resolvedTab')}${summary ? ` (${summary.RESOLVED ?? 0})` : ''}`],
            ] as Array<[ReviewFilterTab, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilterTab(key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
 filterTab === key
 ? 'bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50 shadow-xs font-semibold'
 : 'text-[var(--cg-mu)] hover:text-[var(--cg-fg)]'
 }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-3.5 h-3.5 text-[var(--cg-mu)] absolute start-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('review.searchPlaceholder')}
            className="w-full ps-8 pe-3 py-1.5 text-xs rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)] focus:outline-none focus:border-[var(--cg-ac)]"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Queue List */}
        <div className="lg:col-span-6 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] overflow-hidden shadow-xs">
          <div className="px-5 py-4 border-b border-[var(--cg-bd)] flex items-center justify-between">
            <h2 className="text-sm font-display font-bold text-[var(--cg-fg)]">
              {t('review.queueTitle', { count: filteredQueue.length })}
            </h2>
          </div>

          {filteredQueue.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={UserCheck}
                title={t('review.emptyTitle')}
                description={t('review.emptyDesc')}
              />
            </div>
          ) : (
            <div className="divide-y divide-[var(--cg-bd)]">
              {filteredQueue.map((item) => {
                const isSelected =
                  selectedItem?.finding.findingId === item.finding.findingId &&
                  selectedItem.analysisId === item.analysisId;
                const itemPriority = item.priority || item.finding.reviewPriority || 'MEDIUM';
                const itemReviewer =
                  item.assignedReviewer || item.finding.assignedReviewer || t('review.defaultQueueName');
                return (
                  <button
                    key={`${item.analysisId}:${item.finding.findingId}`}
                    type="button"
                    onClick={() => {
                      setSelectedItem(item);
                      setNewSeverity(item.finding.severity);
                      setUpdatedExplanation(item.finding.explanation);
                      setUpdatedRecommendation(item.finding.recommendation);
                    }}
                    className={`w-full text-start p-4 transition-colors ${
 isSelected
 ? 'bg-[var(--cg-ac)]/15'
 : 'hover:bg-[var(--cg-bg)]'
 }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2">
                        <SeverityText severity={item.finding.severity} />
                        <PriorityBadge priority={itemPriority} />
                      </div>
                      <VerificationText status={item.finding.verificationStatus} />
                    </div>
                    <div className="mt-1.5 text-sm font-semibold text-[var(--cg-fg)]">
                      {item.finding.title}
                    </div>
                    <div className="mt-1 text-xs text-[var(--cg-mu)]">
                      {item.documentName} · {item.finding.clauseReference} · {t('review.reviewStatusInline')}:{' '}
                      <span className="font-medium text-[var(--cg-fg)]">
                        {translateVerificationStatus(item.finding.reviewStatus, t)}
                      </span>
                    </div>
                    <div className="mt-1 text-[11px] text-[var(--cg-mu)]">
                      {t('review.assignedLabel')}:{' '}
                      <span className="font-medium text-[var(--cg-fg)]">{itemReviewer}</span>
                      {item.disagreement?.thirdModelOutput ? ` · ${t('review.thirdModelRecorded')}` : ''}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Reviewer Disposition Form */}
        <div className="lg:col-span-6 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-6 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <h2 className="text-sm font-display font-bold text-[var(--cg-fg)]">
              {t('review.dispositionTitle')}
            </h2>
            {selectedItem && (
              <div className="flex flex-wrap items-center gap-2">
                <PriorityBadge priority={selectedPriority} />
                <span className="text-[11px] text-[var(--cg-mu)]">
                  {t('review.assignedLabel')}:{' '}
                  <strong className="text-[var(--cg-fg)]">{selectedAssignedReviewer}</strong>
                </span>
              </div>
            )}
          </div>

          {!selectedItem ? (
            <p className="text-xs text-[var(--cg-mu)]">
              {t('review.selectPrompt')}
            </p>
          ) : (
            <div className="space-y-4">
              {/* Finding Header + Quote */}
              <div className="p-3.5 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)] space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--cg-fg)]">
                    {selectedItem.finding.title}
                  </span>
                  <span className="font-mono text-[11px] text-[var(--cg-mu)]">
                    {selectedItem.finding.clauseReference}
                  </span>
                </div>
                <p className="italic text-[var(--cg-fg)] leading-relaxed">
                  &ldquo;{selectedItem.finding.sourceQuote}&rdquo;
                </p>
              </div>

              {/* Assign / Reassign Independent Reviewer */}
              {canAssign && (
                <div className="p-3.5 rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] space-y-2">
                  <label className="block text-xs font-semibold text-[var(--cg-fg)]">
                    {t('review.assignReviewerLabel')}
                  </label>
                  {independentReviewersForSelected.length === 0 ? (
                    <p className="text-[11px] text-[var(--cg-mu)]">
                      {t('review.noEligibleReviewers')}
                    </p>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={selectedReviewerId}
                        onChange={(e) => setSelectedReviewerId(e.target.value)}
                        className="flex-1 min-w-[200px] px-3 py-1.5 text-xs rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg2)] text-[var(--cg-fg)]"
                      >
                        {independentReviewersForSelected.map((rev) => (
                          <option key={rev.id} value={rev.id}>
                            {rev.name} ({translateRole(rev.canonicalRole, t)})
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={!selectedReviewerId || assigning}
                        onClick={handleAssignReviewer}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-[var(--cg-ac)]/40 text-[var(--cg-ac)] hover:bg-[var(--cg-ac)]/10 disabled:opacity-50 whitespace-nowrap"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        <span>{assigning ? t('common.saving') : t('review.assignBtn')}</span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Side-by-Side Primary vs Verifier Comparison */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)] space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--cg-ac)]">
                      {t('review.primaryAiOutput')}
                    </span>
                    <SeverityText
                      severity={
                        selectedDisagreement?.primaryOutput.severity || selectedItem.finding.severity
                      }
                    />
                  </div>
                  <div className="font-mono text-[11px] text-[var(--cg-mu)]">
                    {selectedDisagreement?.primaryOutput.provider || selectedItem.finding.primaryProvider}:
                    {selectedDisagreement?.primaryOutput.model || selectedItem.finding.primaryModel}
                  </div>
                  <p className="text-[var(--cg-mu)] leading-relaxed">
                    {selectedDisagreement?.primaryOutput.explanation || selectedItem.finding.explanation}
                  </p>
                  <div className="text-[11px] text-[var(--cg-fg)]">
                    <span className="font-medium">{t('workspace.recommendation')}:</span>{' '}
                    {selectedDisagreement?.primaryOutput.recommendation ||
                      selectedItem.finding.recommendation}
                  </div>
                </div>

                <div className="p-3 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)] space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--cg-ac)]">
                      {t('review.independentVerifier')}
                    </span>
                    {selectedDisagreement?.secondaryOutput.severity ||
                    selectedItem.finding.verifierSeverity ? (
                      <SeverityText
                        severity={
                          (selectedDisagreement?.secondaryOutput.severity ||
                            selectedItem.finding.verifierSeverity)!
                        }
                      />
                    ) : (
                      <span className="text-[11px] text-[var(--cg-mu)]">{t('common.na')}</span>
                    )}
                  </div>
                  <div className="font-mono text-[11px] text-[var(--cg-mu)]">
                    {selectedDisagreement?.secondaryOutput.provider || selectedItem.finding.verifierProvider
                      ? `${selectedDisagreement?.secondaryOutput.provider || selectedItem.finding.verifierProvider}:${
                          selectedDisagreement?.secondaryOutput.model || selectedItem.finding.verifierModel || 'single-model'
                        }`
                      : t('review.unassignedSingleModel')}
                  </div>
                  <p className="text-[var(--cg-mu)] leading-relaxed">
                    {selectedDisagreement?.secondaryOutput.explanation ||
                      selectedItem.finding.verifierExplanation ||
                      t('review.noSecondaryExplanation')}
                  </p>
                  {(selectedDisagreement?.secondaryOutput.recommendation ||
                    selectedItem.finding.verifierRecommendation) && (
                    <div className="text-[11px] text-[var(--cg-fg)]">
                      <span className="font-medium">{t('workspace.recommendation')}:</span>{' '}
                      {selectedDisagreement?.secondaryOutput.recommendation ||
                        selectedItem.finding.verifierRecommendation}
                    </div>
                  )}
                  {(selectedDisagreement?.secondaryOutput.missingInformation ||
                    selectedItem.finding.verifierMissingInformation) && (
                    <div className="text-[11px] text-[var(--cg-md)]">
                      <span className="font-medium">{t('verification.missingContext')}:</span>{' '}
                      {selectedDisagreement?.secondaryOutput.missingInformation ||
                        selectedItem.finding.verifierMissingInformation}
                    </div>
                  )}
                </div>
              </div>

              {/* 3rd-Model Adjudicator Output (if present) */}
              {(selectedDisagreement?.thirdModelOutput || selectedItem.finding.adjudicatorDecision) && (
                <div className="p-3 rounded-lg bg-[var(--cg-ac)]/15 border border-[var(--cg-ac)]/25 space-y-1 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--cg-ac)]">
                      {t('review.thirdModelAdjudication')}
                    </span>
                    {selectedDisagreement?.thirdModelOutput?.assessedSeverity && (
                      <SeverityText severity={selectedDisagreement.thirdModelOutput.assessedSeverity} />
                    )}
                  </div>
                  {selectedDisagreement?.thirdModelOutput ? (
                    <>
                      <div className="font-mono text-[11px] text-[var(--cg-mu)]">
                        {selectedDisagreement.thirdModelOutput.provider}:
                        {selectedDisagreement.thirdModelOutput.model} · {t('review.supportsPrimary')}:{' '}
                        {selectedDisagreement.thirdModelOutput.supportsPrimary ? t('common.yes') : t('common.no')} ·{' '}
                        {t('review.supportsSecondary')}:{' '}
                        {selectedDisagreement.thirdModelOutput.supportsSecondary ? t('common.yes') : t('common.no')}
                      </div>
                      <p className="text-[var(--cg-fg)] leading-relaxed">
                        {selectedDisagreement.thirdModelOutput.summary}
                      </p>
                    </>
                  ) : (
                    <p className="text-[var(--cg-fg)] leading-relaxed">
                      {selectedItem.finding.adjudicatorDecision}
                    </p>
                  )}
                </div>
              )}

              {/* Field-Level Disagreement Diffs */}
              {selectedDiffs.filter((d) => !d.matches).length > 0 && (
                <div className="rounded-lg border border-[var(--cg-bd)] overflow-hidden text-xs">
                  <div className="px-3 py-2 bg-[var(--cg-bg)] font-semibold text-[var(--cg-fg)]">
                    {t('review.modelFieldDifferences', {
                      count: selectedDiffs.filter((d) => !d.matches).length,
                    })}
                  </div>
                  <div className="divide-y divide-[var(--cg-bd)]">
                    {selectedDiffs
                      .filter((d) => !d.matches)
                      .map((diff) => (
                        <div key={diff.field} className="px-3 py-2 space-y-0.5">
                          <div className="flex items-center justify-between font-mono text-[11px]">
                            <span className="font-semibold text-[var(--cg-fg)]">
                              {diff.field}
                            </span>
                            <span className="text-[var(--cg-md)]">
                              {diff.significance}
                            </span>
                          </div>
                          <div className="text-[11px] text-[var(--cg-mu)]">
                            {t('review.primaryVsVerifier', {
                              primary: diff.primaryValue,
                              secondary: diff.secondaryValue,
                            })}
                          </div>
                        </div>
                      ))}
                  </div>
                </div>
              )}

              {!canDecide && (
                <div className="p-3 rounded-lg border border-[var(--cg-ac)]/30 bg-[var(--cg-ac)]/8 text-xs text-[var(--cg-ac)] flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    {canRequestEvidence ? t('review.limitedPermissionHint') : t('review.readOnlyPermissionHint')}
                  </span>
                </div>
              )}

              {availableDecisionOptions.length > 0 && (
                <>
                  <div>
                    <label className="block text-xs font-medium text-[var(--cg-mu)] mb-1">
                      {t('review.decisionLabel')}
                    </label>
                    <select
                      value={decision}
                      onChange={(e) => setDecision(e.target.value as ReviewDecisionOption)}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)] focus:outline-none focus:border-[var(--cg-ac)]"
                    >
                      {availableDecisionOptions.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {canDecide && (
                    <div>
                      <label className="block text-xs font-medium text-[var(--cg-mu)] mb-1">
                        {t('review.severityLabel')}
                      </label>
                      <select
                        value={newSeverity}
                        onChange={(e) => setNewSeverity(e.target.value as RiskSeverity)}
                        className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)] focus:outline-none focus:border-[var(--cg-ac)]"
                      >
                        {(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFORMATIONAL'] as RiskSeverity[]).map((sev) => (
                          <option key={sev} value={sev}>
                            {translateSeverity(sev, t)}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {(decision === 'MODIFIED' || decision === 'OVERRIDDEN') && (
                    <div className="space-y-3 p-3.5 rounded-lg border border-[var(--cg-ac)]/25 bg-[var(--cg-ac)]/5">
                      <div>
                        <label className="block text-xs font-medium text-[var(--cg-mu)] mb-1">
                          {t('review.updatedExplanationLabel')}
                        </label>
                        <textarea
                          rows={2}
                          value={updatedExplanation}
                          onChange={(e) => setUpdatedExplanation(e.target.value)}
                          className="w-full px-3 py-2 text-xs rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg2)] text-[var(--cg-fg)]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-[var(--cg-mu)] mb-1">
                          {t('review.updatedRecommendationLabel')}
                        </label>
                        <textarea
                          rows={2}
                          value={updatedRecommendation}
                          onChange={(e) => setUpdatedRecommendation(e.target.value)}
                          className="w-full px-3 py-2 text-xs rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg2)] text-[var(--cg-fg)]"
                        />
                      </div>
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-medium text-[var(--cg-mu)] mb-1">
                      {t('review.commentLabel')}
                    </label>
                    <input
                      type="text"
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                      placeholder={t('review.shortCommentPlaceholder')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)] focus:outline-none focus:border-[var(--cg-ac)]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[var(--cg-mu)] mb-1">
                      {t('review.justificationLabel')}
                    </label>
                    <textarea
                      rows={3}
                      value={justification}
                      onChange={(e) => setJustification(e.target.value)}
                      placeholder={t('review.shortJustificationPlaceholder')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)] focus:outline-none focus:border-[var(--cg-ac)]"
                    />
                  </div>

                  {isSelfUploadedApproval && (
                    <div className="p-3 rounded-lg border border-[var(--cg-md)]/50 bg-[var(--cg-mdb)] text-xs text-[var(--cg-md)] flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{t('review.selfUploadWarning')}</span>
                    </div>
                  )}

                  <div className="space-y-2">
                    <button
                      type="button"
                      disabled={
                        !canSubmitCurrentDecision ||
                        submitting ||
                        commentTooShort ||
                        justificationTooShort
                      }
                      onClick={() => submitDecision(false)}
                      className="w-full py-2.5 px-4 text-sm font-semibold rounded-lg bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50 whitespace-nowrap transition-all shadow-xs"
                    >
                      {submitting ? t('review.recording') : t('review.submitDecision')}
                    </button>
                    {(commentTooShort || justificationTooShort) && !isSelfUploadedApproval && (
                      <p className="text-[11px] text-[var(--cg-mu)]">
                        {t('review.minCharsHint')}
                      </p>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Review History */}
      <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-[var(--cg-bd)]">
          <h2 className="text-sm font-display font-bold text-[var(--cg-fg)]">
            {t('review.historyCountTitle', { count: history.length })}
          </h2>
        </div>
        {history.length === 0 ? (
          <div className="p-5 text-xs text-[var(--cg-mu)]">
            {t('review.noDecisionsYet')}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start text-xs">
              <thead className="border-b border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-mu)]">
                <tr>
                  <th className="px-5 py-3 font-medium">{t('review.colFindingId')}</th>
                  <th className="px-4 py-3 font-medium">{t('review.colDecision')}</th>
                  <th className="px-4 py-3 font-medium">{t('review.colStatusTransition')}</th>
                  <th className="px-4 py-3 font-medium">{t('review.colSeverityChange')}</th>
                  <th className="px-4 py-3 font-medium">{t('review.colReviewer')}</th>
                  <th className="px-5 py-3 font-medium">{t('review.colJustification')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--cg-bd)]">
                {history.map((h) => (
                  <tr key={h.id} className="hover:bg-[var(--cg-bg)] transition-colors">
                    <td className="px-5 py-3 font-mono text-[var(--cg-fg)]">{h.findingId}</td>
                    <td className="px-4 py-3 font-semibold text-[var(--cg-ac)]">
                      {translateVerificationStatus(h.decision, t)}
                    </td>
                    <td className="px-4 py-3 font-mono text-[var(--cg-mu)]">
                      {h.previousStatus ? translateVerificationStatus(h.previousStatus, t) : t('common.na')} -&gt;{' '}
                      {h.newStatus ? translateVerificationStatus(h.newStatus, t) : translateVerificationStatus(h.decision, t)}
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums text-[var(--cg-fg)]">
                      {translateSeverity(h.previousSeverity, t)} -&gt; {translateSeverity(h.newSeverity, t)}
                    </td>
                    <td className="px-4 py-3 text-[var(--cg-fg)]">{h.reviewerName}</td>
                    <td className="px-5 py-3 text-[var(--cg-mu)]">{h.justification}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirmOpen}
        title={t('review.confirmCriticalTitle')}
        description={t('review.confirmCriticalDesc')}
        confirmLabel={t('review.confirmCriticalBtn')}
        onConfirm={() => submitDecision(true)}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
