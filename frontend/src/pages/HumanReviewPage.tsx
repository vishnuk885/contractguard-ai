import React, { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Search, UserCheck } from 'lucide-react';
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
import { apiRequest } from '../services/api.ts';

interface ReviewQueueItem {
  analysisId: string;
  documentId: string;
  documentName: string;
  documentOwnerId: string;
  priority?: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  assignedReviewer?: string | null;
  disagreement?: DisagreementRecord | null;
  finding: RiskFinding;
}

function PriorityBadge({ priority }: { priority: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' }) {
  const tone =
    priority === 'CRITICAL'
      ? 'bg-[#EF4444]/12 text-[#DC2626] dark:text-[#F87171] border-[#EF4444]/30'
      : priority === 'HIGH'
        ? 'bg-[#F59E0B]/12 text-[#D97706] dark:text-[#FBBF24] border-[#F59E0B]/30'
        : priority === 'MEDIUM'
          ? 'bg-[#246BFD]/10 text-[#246BFD] dark:text-[#60A5FA] border-[#246BFD]/30'
          : 'bg-[#64748B]/10 text-[#475569] dark:text-[#94A3B8] border-[#64748B]/30';
  return (
    <span className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold uppercase tracking-wide ${tone}`}>
      Priority: {priority}
    </span>
  );
}

export function HumanReviewPage() {
  const { user } = useAuth();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const [selectedItem, setSelectedItem] = useState<ReviewQueueItem | null>(null);
  const [filterTab, setFilterTab] = useState<'ALL' | 'PENDING' | 'DISAGREEMENT'>('ALL');
  const [search, setSearch] = useState('');
  const [decision, setDecision] = useState<
    'APPROVED' | 'REJECTED' | 'SEVERITY_MODIFIED' | 'OVERRIDDEN' | 'REQUEST_MORE_ANALYSIS'
  >('APPROVED');
  const [newSeverity, setNewSeverity] = useState<RiskSeverity>('HIGH');
  const [comment, setComment] = useState('');
  const [justification, setJustification] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['review-queue'],
    queryFn: () => apiRequest<{ queue: ReviewQueueItem[]; history: ReviewRecord[] }>('/review'),
  });

  const canReview = Boolean(user);

  const queue = data?.queue || [];
  const history = data?.history || [];

  const filteredQueue = useMemo(() => {
    const q = search.trim().toLowerCase();
    const priorityRank: Record<string, number> = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };
    return queue
      .filter((item) => {
        if (filterTab === 'PENDING' && item.finding.reviewStatus !== 'PENDING_REVIEW') return false;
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
    }
  }, [filteredQueue, selectedItem]);

  const isSelfUploadedApproval = Boolean(
    selectedItem &&
      user?.id &&
      selectedItem.documentOwnerId === user.id &&
      decision === 'APPROVED'
  );
  const commentTooShort = comment.trim().length < 3;
  const justificationTooShort = justification.trim().length < 5;

  const submitDecision = async (humanConfirmed: boolean) => {
    if (!selectedItem) return;
    setSubmitting(true);
    try {
      await apiRequest(`/review/${selectedItem.finding.findingId}/decision`, {
        method: 'POST',
        body: JSON.stringify({
          analysisId: selectedItem.analysisId,
          decision,
          newSeverity,
          comment,
          justification,
          humanConfirmed,
        }),
      });
      pushToast('success', `Recorded ${decision} for ${selectedItem.finding.title}`);
      setSelectedItem(null);
      setComment('');
      setJustification('');
      setConfirmOpen(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['review-queue'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
        queryClient.invalidateQueries({ queryKey: ['verification'] }),
        queryClient.invalidateQueries({ queryKey: ['analyses-list'] }),
        queryClient.invalidateQueries({ queryKey: ['analysis'] }),
      ]);
    } catch (err: any) {
      if (err?.requiresHumanConfirmation) {
        setConfirmOpen(true);
      } else {
        pushToast('error', err instanceof Error ? err.message : 'Review submission failed');
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (isLoading) return <TableSkeleton rows={5} />;

  const selectedPriority =
    selectedItem?.priority || selectedItem?.finding.reviewPriority || 'MEDIUM';
  const selectedAssignedReviewer =
    selectedItem?.assignedReviewer || selectedItem?.finding.assignedReviewer || 'Legal Review Queue';
  const selectedDisagreement = selectedItem?.disagreement || null;
  const selectedDiffs =
    selectedDisagreement?.fieldDifferences || selectedItem?.finding.fieldDifferences || [];

  return (
    <div className="space-y-6">
      <PageHeader title="Review & Approvals" />

      {/* Filter Bar */}
      <div className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] p-4 flex flex-wrap items-center justify-between gap-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#EDF1FA] dark:bg-[#070B1E]">
          {(
            [
              ['ALL', `All Flagged (${queue.length})`],
              ['PENDING', 'Pending Review'],
              ['DISAGREEMENT', 'Disagreements'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilterTab(key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                filterTab === key
                  ? 'bg-gradient-to-r from-[#246BFD] to-[#19D5E8] text-white shadow-xs font-semibold'
                  : 'text-[#5A6786] dark:text-[#96A7CC] hover:text-[#0B1230] dark:hover:text-[#F1F5FD]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-3.5 h-3.5 text-[#5A6786] dark:text-[#96A7CC] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter queue by contract or title..."
            className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD] focus:outline-none focus:border-[#246BFD]"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Queue List */}
        <div className="lg:col-span-6 rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] overflow-hidden shadow-xs">
          <div className="px-5 py-4 border-b border-[#E2E8F4] dark:border-[#1E2A4A] flex items-center justify-between">
            <h2 className="text-sm font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
              Review Queue ({filteredQueue.length})
            </h2>
          </div>

          {filteredQueue.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={UserCheck}
                title="No findings in queue"
                description="Flagged findings and model disagreements appear here."
              />
            </div>
          ) : (
            <div className="divide-y divide-[#E2E8F4] dark:divide-[#1E2A4A]">
              {filteredQueue.map((item) => {
                const isSelected =
                  selectedItem?.finding.findingId === item.finding.findingId &&
                  selectedItem.analysisId === item.analysisId;
                const itemPriority = item.priority || item.finding.reviewPriority || 'MEDIUM';
                const itemReviewer =
                  item.assignedReviewer || item.finding.assignedReviewer || 'Legal Review Queue';
                return (
                  <button
                    key={`${item.analysisId}:${item.finding.findingId}`}
                    type="button"
                    onClick={() => {
                      setSelectedItem(item);
                      setNewSeverity(item.finding.severity);
                    }}
                    className={`w-full text-left p-4 transition-colors ${
                      isSelected
                        ? 'bg-[#246BFD]/10 dark:bg-[#246BFD]/20'
                        : 'hover:bg-[#F5F7FC] dark:hover:bg-[#15204B]/60'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2">
                        <SeverityText severity={item.finding.severity} />
                        <PriorityBadge priority={itemPriority} />
                      </div>
                      <VerificationText status={item.finding.verificationStatus} />
                    </div>
                    <div className="mt-1.5 text-sm font-semibold text-[#0B1230] dark:text-[#F1F5FD]">
                      {item.finding.title}
                    </div>
                    <div className="mt-1 text-xs text-[#5A6786] dark:text-[#96A7CC]">
                      {item.documentName} · {item.finding.clauseReference} · Review status:{' '}
                      <span className="font-medium text-[#0B1230] dark:text-[#F1F5FD]">
                        {item.finding.reviewStatus}
                      </span>
                    </div>
                    <div className="mt-1 text-[11px] text-[#5A6786] dark:text-[#96A7CC]">
                      Assigned: <span className="font-medium text-[#0B1230] dark:text-[#F1F5FD]">{itemReviewer}</span>
                      {item.disagreement?.thirdModelOutput ? ' · 3rd-model check recorded' : ''}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Reviewer Disposition Form */}
        <div className="lg:col-span-6 rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] p-6 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <h2 className="text-sm font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
              Reviewer Disposition
            </h2>
            {selectedItem && (
              <div className="flex flex-wrap items-center gap-2">
                <PriorityBadge priority={selectedPriority} />
                <span className="text-[11px] text-[#5A6786] dark:text-[#96A7CC]">
                  Assigned: <strong className="text-[#0B1230] dark:text-[#F1F5FD]">{selectedAssignedReviewer}</strong>
                </span>
              </div>
            )}
          </div>

          {!selectedItem ? (
            <p className="text-xs text-[#5A6786] dark:text-[#96A7CC]">
              Select a finding to review evidence and submit a decision.
            </p>
          ) : (
            <div className="space-y-4">
              {/* Finding Header + Quote */}
              <div className="p-3.5 rounded-lg bg-[#F5F7FC] dark:bg-[#070B1E] border border-[#E2E8F4] dark:border-[#1E2A4A] space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#0B1230] dark:text-[#F1F5FD]">
                    {selectedItem.finding.title}
                  </span>
                  <span className="font-mono text-[11px] text-[#5A6786] dark:text-[#96A7CC]">
                    {selectedItem.finding.clauseReference}
                  </span>
                </div>
                <p className="italic text-[#0B1230] dark:text-[#F1F5FD] leading-relaxed">
                  &ldquo;{selectedItem.finding.sourceQuote}&rdquo;
                </p>
              </div>

              {/* Side-by-Side Primary vs Verifier Comparison */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-lg bg-[#F5F7FC] dark:bg-[#070B1E] border border-[#E2E8F4] dark:border-[#1E2A4A] space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#246BFD] dark:text-[#60A5FA]">
                      Primary AI Output
                    </span>
                    <SeverityText
                      severity={
                        selectedDisagreement?.primaryOutput.severity || selectedItem.finding.severity
                      }
                    />
                  </div>
                  <div className="font-mono text-[11px] text-[#5A6786] dark:text-[#96A7CC]">
                    {selectedDisagreement?.primaryOutput.provider || selectedItem.finding.primaryProvider}:
                    {selectedDisagreement?.primaryOutput.model || selectedItem.finding.primaryModel}
                  </div>
                  <p className="text-[#5A6786] dark:text-[#96A7CC] leading-relaxed">
                    {selectedDisagreement?.primaryOutput.explanation || selectedItem.finding.explanation}
                  </p>
                  <div className="text-[11px] text-[#0B1230] dark:text-[#F1F5FD]">
                    <span className="font-medium">Recommendation:</span>{' '}
                    {selectedDisagreement?.primaryOutput.recommendation ||
                      selectedItem.finding.recommendation}
                  </div>
                </div>

                <div className="p-3 rounded-lg bg-[#F5F7FC] dark:bg-[#070B1E] border border-[#E2E8F4] dark:border-[#1E2A4A] space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#19D5E8]">
                      Independent Verifier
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
                      <span className="text-[11px] text-[#5A6786] dark:text-[#96A7CC]">N/A</span>
                    )}
                  </div>
                  <div className="font-mono text-[11px] text-[#5A6786] dark:text-[#96A7CC]">
                    {selectedDisagreement?.secondaryOutput.provider ||
                      selectedItem.finding.verifierProvider ||
                      'unassigned'}
                    :
                    {selectedDisagreement?.secondaryOutput.model ||
                      selectedItem.finding.verifierModel ||
                      'single-model'}
                  </div>
                  <p className="text-[#5A6786] dark:text-[#96A7CC] leading-relaxed">
                    {selectedDisagreement?.secondaryOutput.explanation ||
                      selectedItem.finding.verifierExplanation ||
                      'No secondary explanation recorded.'}
                  </p>
                  {(selectedDisagreement?.secondaryOutput.recommendation ||
                    selectedItem.finding.verifierRecommendation) && (
                    <div className="text-[11px] text-[#0B1230] dark:text-[#F1F5FD]">
                      <span className="font-medium">Recommendation:</span>{' '}
                      {selectedDisagreement?.secondaryOutput.recommendation ||
                        selectedItem.finding.verifierRecommendation}
                    </div>
                  )}
                  {(selectedDisagreement?.secondaryOutput.missingInformation ||
                    selectedItem.finding.verifierMissingInformation) && (
                    <div className="text-[11px] text-[#D97706] dark:text-[#FBBF24]">
                      <span className="font-medium">Missing Context:</span>{' '}
                      {selectedDisagreement?.secondaryOutput.missingInformation ||
                        selectedItem.finding.verifierMissingInformation}
                    </div>
                  )}
                </div>
              </div>

              {/* 3rd-Model Adjudicator Output (if present) */}
              {(selectedDisagreement?.thirdModelOutput || selectedItem.finding.adjudicatorDecision) && (
                <div className="p-3 rounded-lg bg-[#246BFD]/8 dark:bg-[#246BFD]/15 border border-[#246BFD]/25 space-y-1 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#246BFD] dark:text-[#60A5FA]">
                      Third-Model Adjudication
                    </span>
                    {selectedDisagreement?.thirdModelOutput?.assessedSeverity && (
                      <SeverityText severity={selectedDisagreement.thirdModelOutput.assessedSeverity} />
                    )}
                  </div>
                  {selectedDisagreement?.thirdModelOutput ? (
                    <>
                      <div className="font-mono text-[11px] text-[#5A6786] dark:text-[#96A7CC]">
                        {selectedDisagreement.thirdModelOutput.provider}:
                        {selectedDisagreement.thirdModelOutput.model} · Supports Primary:{' '}
                        {selectedDisagreement.thirdModelOutput.supportsPrimary ? 'Yes' : 'No'} ·
                        Supports Secondary:{' '}
                        {selectedDisagreement.thirdModelOutput.supportsSecondary ? 'Yes' : 'No'}
                      </div>
                      <p className="text-[#0B1230] dark:text-[#F1F5FD] leading-relaxed">
                        {selectedDisagreement.thirdModelOutput.summary}
                      </p>
                    </>
                  ) : (
                    <p className="text-[#0B1230] dark:text-[#F1F5FD] leading-relaxed">
                      {selectedItem.finding.adjudicatorDecision}
                    </p>
                  )}
                </div>
              )}

              {/* Field-Level Disagreement Diffs */}
              {selectedDiffs.filter((d) => !d.matches).length > 0 && (
                <div className="rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] overflow-hidden text-xs">
                  <div className="px-3 py-2 bg-[#F5F7FC] dark:bg-[#070B1E] font-semibold text-[#0B1230] dark:text-[#F1F5FD]">
                    Model Field Differences ({selectedDiffs.filter((d) => !d.matches).length})
                  </div>
                  <div className="divide-y divide-[#E2E8F4] dark:divide-[#1E2A4A]">
                    {selectedDiffs
                      .filter((d) => !d.matches)
                      .map((diff) => (
                        <div key={diff.field} className="px-3 py-2 space-y-0.5">
                          <div className="flex items-center justify-between font-mono text-[11px]">
                            <span className="font-semibold text-[#0B1230] dark:text-[#F1F5FD]">
                              {diff.field}
                            </span>
                            <span className="text-[#D97706] dark:text-[#FBBF24]">
                              {diff.significance}
                            </span>
                          </div>
                          <div className="text-[11px] text-[#5A6786] dark:text-[#96A7CC]">
                            Primary: <span className="text-[#0B1230] dark:text-[#F1F5FD]">{diff.primaryValue}</span>{' '}
                            vs Verifier:{' '}
                            <span className="text-[#0B1230] dark:text-[#F1F5FD]">{diff.secondaryValue}</span>
                          </div>
                        </div>
                      ))}
                  </div>
                </div>
              )}


              <div>
                <label className="block text-xs font-medium text-[#5A6786] dark:text-[#96A7CC] mb-1">
                  Decision
                </label>
                <select
                  value={decision}
                  onChange={(e) => setDecision(e.target.value as any)}
                  disabled={!canReview}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD] focus:outline-none focus:border-[#246BFD]"
                >
                  <option value="APPROVED">Approve Finding</option>
                  <option value="REJECTED">Reject Finding</option>
                  <option value="SEVERITY_MODIFIED">Modify Severity</option>
                  <option value="OVERRIDDEN">Override AI Verification</option>
                  <option value="REQUEST_MORE_ANALYSIS">Request Additional Analysis</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#5A6786] dark:text-[#96A7CC] mb-1">
                  Severity
                </label>
                <select
                  value={newSeverity}
                  onChange={(e) => setNewSeverity(e.target.value as RiskSeverity)}
                  disabled={!canReview}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD] focus:outline-none focus:border-[#246BFD]"
                >
                  {(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFORMATIONAL'] as RiskSeverity[]).map((sev) => (
                    <option key={sev} value={sev}>
                      {sev}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#5A6786] dark:text-[#96A7CC] mb-1">
                  Reviewer Comment
                </label>
                <input
                  type="text"
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  disabled={!canReview}
                  placeholder="Concise summary of finding assessment"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD] focus:outline-none focus:border-[#246BFD]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#5A6786] dark:text-[#96A7CC] mb-1">
                  Legal Justification
                </label>
                <textarea
                  rows={3}
                  value={justification}
                  onChange={(e) => setJustification(e.target.value)}
                  disabled={!canReview}
                  placeholder="Explain contractual clause basis or override rationale..."
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD] focus:outline-none focus:border-[#246BFD]"
                />
              </div>

              {isSelfUploadedApproval && (
                <div className="p-3 rounded-lg border border-[#F5B942]/50 bg-[#F5B942]/10 text-xs text-[#C4820A] dark:text-[#FBBF24] flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Separation of duties: cannot approve findings on contracts you uploaded. Modify, override, or assign another reviewer.
                  </span>
                </div>
              )}

              <div className="space-y-2">
                <button
                  type="button"
                  disabled={
                    !canReview ||
                    submitting ||
                    commentTooShort ||
                    justificationTooShort ||
                    isSelfUploadedApproval
                  }
                  onClick={() => submitDecision(false)}
                  className="w-full py-2.5 px-4 text-sm font-semibold rounded-lg bg-gradient-to-r from-[#246BFD] to-[#19D5E8] hover:brightness-105 disabled:opacity-50 text-white whitespace-nowrap transition-all shadow-xs"
                >
                  {submitting ? 'Recording...' : 'Submit Decision'}
                </button>
                {canReview && (commentTooShort || justificationTooShort) && !isSelfUploadedApproval && (
                  <p className="text-[11px] text-[#5A6786] dark:text-[#96A7CC]">
                    Comment (3+ chars) and justification (5+ chars) required.
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Review History */}
      <div className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-[#E2E8F4] dark:border-[#1E2A4A]">
          <h2 className="text-sm font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
            Review Decision History ({history.length})
          </h2>
        </div>
        {history.length === 0 ? (
          <div className="p-5 text-xs text-[#5A6786] dark:text-[#96A7CC]">
            No human review decisions recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#5A6786] dark:text-[#96A7CC]">
                <tr>
                  <th className="px-5 py-3 font-medium">Finding ID</th>
                  <th className="px-4 py-3 font-medium">Decision</th>
                  <th className="px-4 py-3 font-medium">Severity Change</th>
                  <th className="px-4 py-3 font-medium">Reviewer</th>
                  <th className="px-5 py-3 font-medium">Justification</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F4] dark:divide-[#1E2A4A]">
                {history.map((h) => (
                  <tr key={h.id} className="hover:bg-[#F5F7FC]/70 dark:hover:bg-[#15204B]/50 transition-colors">
                    <td className="px-5 py-3 font-mono text-[#0B1230] dark:text-[#F1F5FD]">{h.findingId}</td>
                    <td className="px-4 py-3 font-semibold text-[#246BFD] dark:text-[#19D5E8]">{h.decision}</td>
                    <td className="px-4 py-3 font-mono tabular-nums text-[#0B1230] dark:text-[#F1F5FD]">
                      {h.previousSeverity} -&gt; {h.newSeverity}
                    </td>
                    <td className="px-4 py-3 text-[#0B1230] dark:text-[#F1F5FD]">{h.reviewerName}</td>
                    <td className="px-5 py-3 text-[#5A6786] dark:text-[#96A7CC]">{h.justification}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirmOpen}
        title="Confirm Critical Governance Action"
        description="Approving critical findings or overriding disputed findings requires explicit human confirmation and is logged permanently."
        confirmLabel="Confirm & Record Decision"
        onConfirm={() => submitDecision(true)}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
