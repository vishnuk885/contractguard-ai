import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Clock,
  GitBranch,
  HelpCircle,
  Layers,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import {
  AIWorkflowRecord,
  AnalysisStreamEvent,
  ClarificationRequest,
  ContractAnalysisRecord,
  OrchestrationNodeRecord,
} from '../../../shared/types.ts';
import { EmptyState, TableSkeleton, useToast } from '../components/UIPrimitives.tsx';
import { WorkflowVisualDAG } from '../components/workflow/WorkflowVisualDAG.tsx';
import {
  formatCurrency,
  formatDateTime,
  formatNumber,
  translateApiError,
  translateStatus,
} from '../i18n/formatters.ts';
import { ApiError, apiRequest, streamApiEvents } from '../services/api.ts';

export function WorkflowPage() {
  const { t, i18n } = useTranslation();
  const { analysisId } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const [selectedAnalysisId, setSelectedAnalysisId] = useState<string>(analysisId || '');
  const [selectedStageId, setSelectedStageId] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [submittingClarification, setSubmittingClarification] = useState(false);
  const [clarifyAnswers, setClarifyAnswers] = useState<Record<string, string>>({});

  const { data: listData, isLoading: listLoading } = useQuery({
    queryKey: ['analyses-list'],
    queryFn: () =>
      apiRequest<{ analyses: Array<ContractAnalysisRecord & { documentName: string }> }>('/analysis'),
  });

  useEffect(() => {
    if (analysisId) {
      setSelectedAnalysisId(analysisId);
    } else if (!selectedAnalysisId && listData?.analyses.length) {
      setSelectedAnalysisId(listData.analyses[0].id);
    }
  }, [analysisId, listData, selectedAnalysisId]);

  const { data: wfData, refetch } = useQuery({
    queryKey: ['workflow', selectedAnalysisId],
    enabled: Boolean(selectedAnalysisId),
    refetchInterval: (query) => {
      const status = query.state.data?.workflow?.overallStatus;
      return status === 'RUNNING' ? 1500 : false;
    },
    queryFn: () =>
      apiRequest<{
        workflow: AIWorkflowRecord;
        analysisStatus: string;
        clarificationRequest?: ClarificationRequest | null;
      }>(`/analysis/${selectedAnalysisId}/workflow`),
  });

  const wf = wfData?.workflow;
  const nodes: OrchestrationNodeRecord[] = wf?.orchestrationNodes || [];
  const activeNode =
    nodes.find((n) => n.stageId === selectedStageId) ||
    nodes.find((n) => n.status === 'AWAITING_CLARIFICATION' || n.status === 'FAILED') ||
    nodes[0] ||
    null;

  useEffect(() => {
    if (nodes.length > 0 && !selectedStageId) {
      const interesting =
        nodes.find((n) => n.status === 'AWAITING_CLARIFICATION' || n.status === 'FAILED') || nodes[0];
      setSelectedStageId(interesting.stageId);
    }
  }, [wf?.id]);

  useEffect(() => {
    if (!selectedAnalysisId || wfData?.analysisStatus !== 'RUNNING') return;
    const controller = new AbortController();

    void streamApiEvents<AnalysisStreamEvent>(
      `/analysis/${selectedAnalysisId}/stream`,
      { method: 'GET', signal: controller.signal },
      (evt) => {
        if (evt.type === 'node_update' && evt.node) {
          queryClient.setQueryData<{
            workflow: AIWorkflowRecord;
            analysisStatus: string;
            clarificationRequest?: ClarificationRequest | null;
          }>(['workflow', selectedAnalysisId], (prev) => {
            if (!prev?.workflow) return prev;
            const nextNodes = (prev.workflow.orchestrationNodes || []).map((n) =>
              n.stageId === evt.node!.stageId ? evt.node! : n
            );
            return {
              ...prev,
              workflow: { ...prev.workflow, orchestrationNodes: nextNodes },
            };
          });
        } else if (
          evt.type === 'completed' ||
          evt.type === 'clarification_required' ||
          evt.type === 'budget_required' ||
          evt.type === 'error'
        ) {
          void Promise.all([
            refetch(),
            queryClient.invalidateQueries({ queryKey: ['analyses-list'] }),
            queryClient.invalidateQueries({ queryKey: ['analysis-detail', selectedAnalysisId] }),
          ]);
        }
      }
    ).catch(() => {
      // Keep polling fallback active if stream disconnects
    });

    return () => {
      controller.abort();
    };
  }, [selectedAnalysisId, wfData?.analysisStatus]);

  const handleRetry = async (authorizeBudget = false, allowFallback?: boolean) => {
    if (!selectedAnalysisId) return;
    setRetrying(true);
    try {
      const res = await apiRequest<{ analysis: ContractAnalysisRecord }>(
        `/analysis/${selectedAnalysisId}/retry`,
        {
          method: 'POST',
          body: JSON.stringify({
            budgetAuthorized: authorizeBudget,
            ...(allowFallback !== undefined ? { allowFallback } : {}),
          }),
        }
      );
      pushToast(
        'info',
        t('workflow.pipelineFinishedToast', { status: translateStatus(res.analysis.status, t) })
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['analyses-list'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
      ]);
      navigate(`/workflow/${res.analysis.id}`);
      await refetch();
    } catch (err) {
      if (err instanceof ApiError && err.status === 402 && err.data?.analysis?.id) {
        pushToast('info', t('workflow.budgetThresholdToast'));
        navigate(`/workflow/${err.data.analysis.id}`);
      } else if (err instanceof ApiError && err.status === 503 && err.data?.analysis?.id) {
        pushToast('error', err.message || t('workflow.providersUnavailableToast'));
        navigate(`/workflow/${err.data.analysis.id}`);
        await refetch();
      } else {
        pushToast('error', translateApiError(err, t, 'workflow.retryFailedToast'));
      }
    } finally {
      setRetrying(false);
    }
  };

  const handleSubmitClarification = async (proceedAnyway = false) => {
    if (!selectedAnalysisId) return;
    setSubmittingClarification(true);
    try {
      const terminalEvent = await streamApiEvents<AnalysisStreamEvent>(
        `/analysis/${selectedAnalysisId}/clarify/stream`,
        {
          method: 'POST',
          body: JSON.stringify({
            answers: clarifyAnswers,
            proceedAnyway,
          }),
        },
        (evt) => {
          if (evt.type === 'node_update' && evt.node) {
            queryClient.setQueryData<{
              workflow: AIWorkflowRecord;
              analysisStatus: string;
              clarificationRequest?: ClarificationRequest | null;
            }>(['workflow', selectedAnalysisId], (prev) => {
              if (!prev?.workflow) return prev;
              const nextNodes = (prev.workflow.orchestrationNodes || []).map((n) =>
                n.stageId === evt.node!.stageId ? evt.node! : n
              );
              return {
                ...prev,
                analysisStatus: 'RUNNING',
                workflow: {
                  ...prev.workflow,
                  overallStatus: 'RUNNING',
                  orchestrationNodes: nextNodes,
                },
              };
            });
          }
        }
      );

      const finalStatus = terminalEvent?.analysis?.status || 'COMPLETED';
      pushToast(
        'success',
        t('workflow.clarificationAppliedToast', { status: translateStatus(finalStatus, t) })
      );
      setClarifyAnswers({});
      await Promise.all([
        refetch(),
        queryClient.invalidateQueries({ queryKey: ['analyses-list'] }),
        queryClient.invalidateQueries({ queryKey: ['analysis-detail', selectedAnalysisId] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
        queryClient.invalidateQueries({ queryKey: ['review-queue'] }),
      ]);
    } catch (err) {
      pushToast('error', translateApiError(err, t, 'workflow.clarificationFailedToast'));
    } finally {
      setSubmittingClarification(false);
    }
  };

  if (listLoading) return <TableSkeleton rows={6} />;

  if (!listData?.analyses.length) {
    return (
      <EmptyState
        icon={GitBranch}
        title={t('workflow.emptyTitle')}
        description={t('workflow.emptyDesc')}
        actionLabel={t('contracts.uploadNew')}
        onAction={() => navigate('/upload')}
      />
    );
  }

  const clarification = wfData?.clarificationRequest ?? wf?.clarificationRequest;
  const metrics = wf?.metrics;
  const selectedAnalysis = listData.analyses.find((a) => a.id === selectedAnalysisId) || null;

  return (
    <div className="space-y-6">
      {/* Header & Selector */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 shadow-xs">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-display font-bold text-[var(--cg-fg)]">
            {t('workflow.title')}
          </h1>
          <select
            value={selectedAnalysisId}
            onChange={(e) => {
              setSelectedStageId(null);
              setSelectedAnalysisId(e.target.value);
              navigate(`/workflow/${e.target.value}`);
            }}
            aria-label={t('workflow.selectRunAria')}
            className="px-3 py-2 text-xs sm:text-sm rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)] focus:outline-none focus:border-[var(--cg-ac)]"
          >
            {listData.analyses.map((a) => (
              <option key={a.id} value={a.id}>
                {a.documentName} · {translateStatus(a.status, t)} · {formatDateTime(a.createdAt, i18n.language)}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {wfData?.analysisStatus === 'AWAITING_BUDGET_AUTHORIZATION' && (
            <button
              type="button"
              onClick={() => handleRetry(true)}
              disabled={retrying}
              className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-[var(--cg-hi)] hover:brightness-105 text-[var(--cg-acfg)] whitespace-nowrap transition-colors"
            >
              {t('workflow.authorizeBudgetRun')}
            </button>
          )}
          {wfData?.analysisStatus === 'FAILED' && (
            <button
              type="button"
              onClick={() => handleRetry(true, true)}
              disabled={retrying}
              className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50 whitespace-nowrap transition-colors"
            >
              {t('workflow.rerunWithFallback')}
            </button>
          )}
          <button
            type="button"
            onClick={() => navigate(`/analysis/${selectedAnalysisId}`)}
            className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg2)] hover:bg-[var(--cg-bg)] text-[var(--cg-fg)] whitespace-nowrap"
          >
            {t('workflow.openAnalysis')}
          </button>
          <button
            type="button"
            onClick={() => handleRetry(false)}
            disabled={retrying}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] hover:bg-[var(--cg-bg)] text-[var(--cg-fg)] whitespace-nowrap transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[var(--cg-ac)] ${retrying ? 'animate-spin' : ''}`} />
            <span>{retrying ? t('workflow.retrying') : t('workflow.rerunPipeline')}</span>
          </button>
        </div>
      </div>

      {/* Interactive Clarification Gate Form (Condition A) */}
      {wfData?.analysisStatus === 'AWAITING_CLARIFICATION' && clarification && (
        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-hi)]/45 bg-[var(--cg-hib)] p-5 space-y-4 shadow-xs">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <HelpCircle className="w-5 h-5 text-[var(--cg-hi)] shrink-0 mt-0.5" />
              <div>
                <h2 className="text-sm font-display font-bold text-[var(--cg-fg)]">
                  {t('workflow.clarificationRequired')}
                </h2>
                <p className="text-xs text-[var(--cg-mu)] mt-0.5">
                  {clarification.reason}
                </p>
              </div>
            </div>
            <span className="text-xs font-mono font-semibold text-[var(--cg-hi)]">
              {t('workflow.awaitingClarification')}
            </span>
          </div>

          <div className="space-y-3">
            {clarification.questions.map((q) => (
              <div key={q.questionId} className="space-y-1">
                <label className="block text-xs font-semibold text-[var(--cg-fg)]">
                  {q.prompt} {q.required && <span className="text-[var(--cg-hi)]">*</span>}
                </label>
                <p className="text-[11px] text-[var(--cg-mu)]">{q.reason}</p>
                <input
                  type="text"
                  value={clarifyAnswers[q.questionId] || ''}
                  onChange={(e) =>
                    setClarifyAnswers((prev) => ({ ...prev, [q.questionId]: e.target.value }))
                  }
                  placeholder={t('workflow.enterMissingTerms')}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg2)] text-[var(--cg-fg)] focus:outline-none focus:border-[var(--cg-ac)]"
                />
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={submittingClarification}
              onClick={() => handleSubmitClarification(false)}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50"
            >
              {submittingClarification ? t('workflow.resuming') : t('workflow.submitResume')}
            </button>
            <button
              type="button"
              disabled={submittingClarification}
              onClick={() => handleSubmitClarification(true)}
              className="px-3.5 py-2 text-xs font-medium rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg2)] text-[var(--cg-fg)] hover:bg-[var(--cg-bg)] disabled:opacity-50"
            >
              {t('workflow.analyzeAnyway')}
            </button>
          </div>
        </div>
      )}

      {/* Telemetry & Routing Summary Strip */}
      {wf && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-4">
            <div className="text-xs text-[var(--cg-mu)] flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-[var(--cg-ac)]" />
              <span>{t('workflow.overallStatus')}</span>
            </div>
            <div className="mt-1 text-base font-bold font-mono text-[var(--cg-fg)]">
              {translateStatus(wf.overallStatus, t)}
            </div>
          </div>
          <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-4">
            <div className="text-xs text-[var(--cg-mu)] flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-[var(--cg-ac)]" />
              <span>{t('workflow.executionPattern')}</span>
            </div>
            <div className="mt-1 text-base font-bold font-mono uppercase text-[var(--cg-fg)]">
              {wf.executionPattern || 'combined'}
            </div>
          </div>
          <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-4">
            <div className="text-xs text-[var(--cg-mu)]">{t('workflow.nodesCompleted')}</div>
            <div className="mt-1 text-base font-bold font-mono tabular-nums text-[var(--cg-lo)]">
              {metrics
                ? `${formatNumber(metrics.completedNodes, i18n.language)}/${formatNumber(metrics.totalNodes, i18n.language)}`
                : `${formatNumber(wf.stages.filter((s) => s.status === 'COMPLETED').length, i18n.language)}/${formatNumber(wf.stages.length, i18n.language)}`}
            </div>
          </div>
          <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-4">
            <div className="text-xs text-[var(--cg-mu)]">{t('workflow.totalTokens')}</div>
            <div className="mt-1 text-base font-bold font-mono tabular-nums text-[var(--cg-fg)]">
              {metrics ? formatNumber(metrics.totalTokens, i18n.language) : '—'}
            </div>
          </div>
          <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-4">
            <div className="text-xs text-[var(--cg-mu)]">{t('workflow.elapsedCost')}</div>
            <div className="mt-1 text-base font-bold font-mono tabular-nums text-[var(--cg-fg)]">
              {metrics
                ? `${formatNumber(metrics.totalDurationMs, i18n.language)}ms · ${formatCurrency(metrics.estimatedCostUsd, i18n.language, 'USD', 4)}`
                : '—'}
            </div>
          </div>
        </div>
      )}

      {/* Visual DAG + Stage Inspector */}
      {nodes.length > 0 && (
        <div className="space-y-6">
          <WorkflowVisualDAG
            nodes={nodes}
            selectedStageId={activeNode?.stageId ?? null}
            onSelectNode={(n) => setSelectedStageId(n.stageId)}
          />

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Stage Inspector */}
            <div className="lg:col-span-7 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 space-y-4 shadow-xs">
              <div className="flex items-center justify-between gap-2 border-b border-[var(--cg-bd)] pb-3">
                <div>
                  <div className="text-xs font-mono text-[var(--cg-ac)]">
                    {t('workflow.stageInspectorPrefix', { type: activeNode?.stageType })}
                  </div>
                  <h3 className="text-base font-display font-bold text-[var(--cg-fg)]">
                    {activeNode?.label || t('workflow.selectDagNode')}
                  </h3>
                </div>
                {activeNode && (
                  <span className="text-xs font-mono font-semibold text-[var(--cg-fg)]">
                    {translateStatus(activeNode.status, t)}
                  </span>
                )}
              </div>

              {activeNode && (
                <div className="space-y-3 text-xs">
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    <div className="p-3 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)]">
                      <div className="text-[var(--cg-mu)]">{t('workflow.executionMode')}</div>
                      <div className="font-mono font-semibold mt-0.5 text-[var(--cg-fg)]">
                        {activeNode.executionType}
                        {activeNode.parallelGroup ? ` (${activeNode.parallelGroup})` : ''}
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)]">
                      <div className="text-[var(--cg-mu)]">{t('workflow.assignedModel')}</div>
                      <div className="font-mono font-semibold mt-0.5 truncate text-[var(--cg-fg)]">
                        {activeNode.selectedProvider
                          ? `${activeNode.selectedProvider}:${activeNode.selectedModel}`
                          : activeNode.selectedModel || t('workflow.deterministicEngine')}
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)]">
                      <div className="text-[var(--cg-mu)]">
                        {t('workflow.validationRetriesTokens')}
                      </div>
                      <div className="font-mono font-semibold mt-0.5 tabular-nums text-[var(--cg-fg)]">
                        {translateStatus(activeNode.validationStatus, t)} · {activeNode.retryCount}{' '}
                        {t('workflow.retryWord')}
                        {activeNode.tokensUsed
                          ? ` · ${formatNumber(activeNode.tokensUsed, i18n.language)} ${t('verification.tokensUnit')}`
                          : ''}
                      </div>
                    </div>
                  </div>

                  <div className="p-3 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)] space-y-1.5">
                    <div className="font-semibold text-[var(--cg-fg)]">
                      {t('workflow.dependencies')}
                    </div>
                    <div className="font-mono text-[var(--cg-mu)]">
                      {activeNode.dependencies.length > 0
                        ? activeNode.dependencies.join(' -> ')
                        : t('workflow.rootIntakeNode')}
                    </div>
                  </div>

                  {activeNode.inputSummary && (
                    <div className="p-3 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)] space-y-1">
                      <div className="font-semibold text-[var(--cg-fg)]">
                        {t('workflow.scopedContextInput')}
                      </div>
                      <p className="text-[var(--cg-mu)]">{activeNode.inputSummary}</p>
                    </div>
                  )}

                  {activeNode.outputSummary && (
                    <div className="p-3 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)] space-y-1">
                      <div className="font-semibold text-[var(--cg-fg)]">
                        {t('workflow.stageOutputSummary')}
                      </div>
                      <p className="text-[var(--cg-mu)]">{activeNode.outputSummary}</p>
                    </div>
                  )}

                  {activeNode.errorDetails && (
                    <div className="p-3 rounded-lg border border-[var(--cg-hi)]/40 bg-[var(--cg-hib)] text-[var(--cg-hi)]">
                      <div className="font-semibold">{t('workflow.failureSkipReason')}</div>
                      <p className="mt-0.5">{activeNode.errorDetails}</p>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Conditional Rules Trace A-F */}
            <div className="lg:col-span-5 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 space-y-3 shadow-xs">
              <div className="flex items-center gap-2 border-b border-[var(--cg-bd)] pb-3">
                <ShieldCheck className="w-4 h-4 text-[var(--cg-lo)]" />
                <h3 className="text-sm font-display font-bold text-[var(--cg-fg)]">
                  {t('workflow.conditionalRulesTitle')}
                </h3>
              </div>

              {!wf?.conditionalTraces?.length ? (
                <p className="text-xs text-[var(--cg-mu)]">
                  {t('workflow.noConditionalTraces')}
                </p>
              ) : (
                <div className="space-y-2.5">
                  {wf.conditionalTraces.map((tr) => (
                    <div
                      key={tr.ruleCode}
                      className="p-3 rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[var(--cg-fg)]">
                          {tr.ruleCode.replace('_', ' ')} · {tr.ruleName}
                        </span>
                        <span
                          className={`font-mono font-semibold ${
 tr.triggered
 ? 'text-[var(--cg-hi)]'
 : 'text-[var(--cg-mu)]'
 }`}
                        >
                          {translateStatus(tr.triggered ? 'TRIGGERED' : 'CLEAR', t)}
                        </span>
                      </div>
                      <p className="text-[var(--cg-mu)]">{tr.reason}</p>
                      <div className="font-mono text-[11px] text-[var(--cg-ac)]">
                        {tr.actionTaken}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {wf?.routingDecision && (
        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-ac)]/45 bg-[var(--cg-bg2)] p-5 space-y-3 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-semibold text-[var(--cg-ac)]">
              {t('workflow.routingDecisionTitle', {
                version: wf.routingDecision.routingPolicyVersion,
                mode:
                  selectedAnalysis?.routingMode ||
                  (selectedAnalysis?.selectionMode === 'manual' ? 'MANUAL' : 'AUTO'),
              })}
            </div>
            {(wf.routingDecision.routingLevel || wf.routingDecision.complexityScore !== undefined) && (
              <div className="text-xs font-mono font-semibold text-[var(--cg-fg)] tabular-nums">
                {t('workflow.complexityLevelSummary', {
                  level: selectedAnalysis?.complexityLevel || wf.routingDecision.routingLevel || '—',
                  score: wf.routingDecision.complexityScore ?? '—',
                  model: `${selectedAnalysis?.actualAnalysisProvider || wf.routingDecision.selectedProvider}:${
                    selectedAnalysis?.actualAnalysisModel || wf.routingDecision.selectedModel
                  }`,
                })}
              </div>
            )}
          </div>
          <p className="text-sm font-semibold text-[var(--cg-fg)]">
            {selectedAnalysis?.routingReason || wf.routingDecision.selectionReason}
          </p>

          {selectedAnalysis?.manualOverrideWarning && (
            <div className="p-2.5 rounded-lg border border-[var(--cg-md)]/50 bg-[var(--cg-mdb)] text-xs text-[var(--cg-md)]">
              <strong>{t('workflow.manualOverridePrefix')}</strong> {selectedAnalysis.manualOverrideWarning}
            </div>
          )}

          {selectedAnalysis && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs font-mono">
              <div className="p-2.5 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)]">
                <div className="text-[10px] text-[var(--cg-mu)]">{t('workflow.recommended')}</div>
                <div className="font-semibold text-[var(--cg-fg)] truncate">
                  {selectedAnalysis.recommendedProvider || wf.routingDecision.selectedProvider}:
                  {selectedAnalysis.recommendedModel || wf.routingDecision.selectedModel}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)]">
                <div className="text-[10px] text-[var(--cg-mu)]">{t('workflow.selectedPrimary')}</div>
                <div className="font-semibold text-[var(--cg-fg)] truncate">
                  {selectedAnalysis.selectedPrimaryProvider || wf.routingDecision.selectedProvider}:
                  {selectedAnalysis.selectedPrimaryModel || wf.routingDecision.selectedModel}
                  {selectedAnalysis.primaryExecutionStatus
                    ? ` (${translateStatus(selectedAnalysis.primaryExecutionStatus, t)})`
                    : ''}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)]">
                <div className="text-[10px] text-[var(--cg-mu)]">{t('workflow.mutualFailover')}</div>
                <div className="font-semibold text-[var(--cg-fg)] truncate">
                  {selectedAnalysis.fallbackProvider
                    ? `${selectedAnalysis.fallbackProvider}:${selectedAnalysis.fallbackModel}`
                    : t('common.none')}
                  {selectedAnalysis.fallbackAttempted
                    ? ` · ${translateStatus(selectedAnalysis.fallbackExecutionStatus || 'ATTEMPTED', t)}`
                    : ''}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)]">
                <div className="text-[10px] text-[var(--cg-mu)]">{t('workflow.independentVerifier')}</div>
                <div className="font-semibold text-[var(--cg-fg)] truncate">
                  {selectedAnalysis.independentVerificationAvailable && selectedAnalysis.verifierProvider
                    ? `${selectedAnalysis.verifierProvider}:${selectedAnalysis.verifierModel}`
                    : selectedAnalysis.verifierProvider
                      ? `${selectedAnalysis.verifierProvider}:${selectedAnalysis.verifierModel} (${translateStatus('SKIPPED', t)})`
                      : `openrouter (${translateStatus('UNAVAILABLE', t)})`}
                </div>
              </div>
            </div>
          )}

          <div className="text-xs font-mono text-[var(--cg-mu)] flex flex-wrap gap-5 tabular-nums">
            <span>
              {t('workflow.estTokenBudget', {
                tokens: formatNumber(wf.routingDecision.estimatedTokens, i18n.language),
              })}
            </span>
            <span>
              {t('workflow.estCost', {
                cost:
                  wf.routingDecision.estimatedCostUsd !== null
                    ? formatCurrency(wf.routingDecision.estimatedCostUsd, i18n.language, 'USD', 6)
                    : t('workflow.unknownPricing'),
              })}
            </span>
            <span>
              {t('workflow.rejectedAlternatives', {
                count: wf.routingDecision.rejectedAlternatives.length,
              })}
            </span>
          </div>
        </div>
      )}

      {/* Classic 13-Stage Execution Trace */}
      {wf && (
        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] overflow-hidden shadow-xs">
          <div className="px-5 py-4 border-b border-[var(--cg-bd)] flex items-center justify-between">
            <h2 className="text-sm font-display font-bold text-[var(--cg-fg)]">
              {t('workflow.stageAuditTrail')}
            </h2>
            <span
              className={`text-xs font-mono font-semibold ${
 wf.overallStatus === 'COMPLETED'
 ? 'text-[var(--cg-lo)]'
 : wf.overallStatus === 'FAILED'
 ? 'text-[var(--cg-hi)]'
 : 'text-[var(--cg-ac)]'
 }`}
            >
              {t('workflow.overallPrefix', { status: translateStatus(wf.overallStatus, t) })}
            </span>
          </div>

          <div className="divide-y divide-[var(--cg-bd)]">
            {wf.stages.map((st) => (
              <div
                key={st.taskId}
                className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[var(--cg-bg)] transition-colors"
              >
                <div className="flex items-start gap-3">
                  <div className="mt-0.5 shrink-0">
                    {st.status === 'COMPLETED' ? (
                      <CheckCircle2 className="w-4 h-4 text-[var(--cg-lo)]" />
                    ) : st.status === 'FAILED' || st.status === 'AWAITING_AUTH' ? (
                      <AlertCircle className="w-4 h-4 text-[var(--cg-hi)]" />
                    ) : (
                      <Clock className="w-4 h-4 text-[var(--cg-ac)]" />
                    )}
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-[var(--cg-fg)]">
                      <span className="font-mono text-[var(--cg-ac)] me-1.5">
                        {String(st.stepNumber).padStart(2, '0')}.
                      </span>
                      {st.stage.replace(/_/g, ' ')}
                    </div>
                    {st.details && (
                      <p className="text-xs text-[var(--cg-mu)] mt-0.5">{st.details}</p>
                    )}
                    {st.errorDetails && (
                      <p className="text-xs text-[var(--cg-hi)] mt-1">{st.errorDetails}</p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-4 text-xs font-mono text-[var(--cg-mu)] shrink-0 tabular-nums">
                  {st.provider && (
                    <span className="text-[var(--cg-ac)]">
                      {st.provider}:{st.model}
                    </span>
                  )}
                  <span>
                    {t('workflow.validationPrefix', { status: translateStatus(st.validationStatus, t) })}
                  </span>
                  <span>
                    {st.durationMs !== null && st.durationMs !== undefined
                      ? `${formatNumber(st.durationMs, i18n.language)}ms`
                      : '—'}
                  </span>
                  <span
                    className={`font-semibold ${
 st.status === 'COMPLETED'
 ? 'text-[var(--cg-lo)]'
 : st.status === 'FAILED' || st.status === 'AWAITING_AUTH'
 ? 'text-[var(--cg-hi)]'
 : 'text-[var(--cg-fg)]'
 }`}
                  >
                    {translateStatus(st.status, t)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
