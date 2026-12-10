import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  BookOpenCheck,
  Check,
  Edit3,
  Globe2,
  History,
  Languages,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import { SUPPORTED_LANGUAGES, getLanguageDefinition, isRtlLanguage } from '../../../shared/languages.ts';
import { hasPermission } from '../../../shared/rbac.ts';
import {
  ContractAnalysisRecord,
  ContractVersionRecord,
  ExtractedEntityItem,
  NLPAnalysisRecord,
  SupportedLanguageCode,
  TranslationRecord,
} from '../../../shared/types.ts';
import { useAuth } from '../contexts/AuthContext.tsx';
import {
  formatDateTime,
  formatNumber,
  translateApiError,
  translateSeverity,
  translateStatus,
} from '../i18n/formatters.ts';
import { apiRequest } from '../services/api.ts';
import { useToast } from './UIPrimitives.tsx';

export function NlpAnalysisTab({
  contractId,
  nlp,
  loading,
  onLocateText,
  onNavigateAnalysis,
}: {
  contractId: string;
  nlp: NLPAnalysisRecord | null | undefined;
  loading: boolean;
  onLocateText: (quote: string) => void;
  onNavigateAnalysis?: (analysisId: string) => void;
}) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const canVerify = hasPermission(user?.role, 'nlp:verify_entities');
  const canRunNlp = hasPermission(user?.role, 'nlp:analyze');

  const [entityTypeFilter, setEntityTypeFilter] = useState<string>('ALL');
  const [editingEntityId, setEditingEntityId] = useState<string | null>(null);
  const [correctedText, setCorrectedText] = useState<string>('');
  const [runningNlp, setRunningNlp] = useState(false);

  const runNlpAnalysis = async () => {
    setRunningNlp(true);
    try {
      await apiRequest('/nlp/analyze', {
        method: 'POST',
        body: JSON.stringify({ contractId }),
      });
      await queryClient.invalidateQueries({ queryKey: ['nlp-results', contractId] });
      await queryClient.invalidateQueries({ queryKey: ['contract-workspace', contractId] });
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      pushToast('success', t('workspace.nlpSuccessToast'));
    } catch (err) {
      pushToast('error', translateApiError(err, t));
    } finally {
      setRunningNlp(false);
    }
  };

  const entityMutation = useMutation({
    mutationFn: (payload: {
      entityId: string;
      verificationStatus: ExtractedEntityItem['verificationStatus'];
      correctedValue?: string | null;
    }) =>
      apiRequest(`/nlp/entities/${payload.entityId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          contractId,
          verificationStatus: payload.verificationStatus,
          correctedValue: payload.correctedValue,
        }),
      }),
    onSuccess: async () => {
      setEditingEntityId(null);
      setCorrectedText('');
      await queryClient.invalidateQueries({ queryKey: ['nlp-results', contractId] });
      await queryClient.invalidateQueries({ queryKey: ['contract-workspace', contractId] });
      pushToast('success', t('workspace.entityVerifiedToast'));
    },
    onError: (err) => {
      pushToast('error', translateApiError(err, t));
    },
  });

  if (loading) {
    return <div className="p-4 text-xs text-[var(--cg-mu)]">{t('common.loading')}</div>;
  }

  if (!nlp) {
    return (
      <div className="p-6 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-doc)] text-center space-y-3">
        <p className="text-xs text-[var(--cg-mu)]">{t('workspace.noNlpYet')}</p>
        {canRunNlp && (
          <button
            type="button"
            disabled={runningNlp}
            onClick={runNlpAnalysis}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${runningNlp ? 'animate-spin' : ''}`} />
            <span>{runningNlp ? t('upload.analyzing') : t('workspace.runNlpAnalysis')}</span>
          </button>
        )}
      </div>
    );
  }

  const entityTypes = Array.from(new Set(nlp.entities.map((e) => e.entityType)));
  const visibleEntities =
    entityTypeFilter === 'ALL'
      ? nlp.entities
      : nlp.entities.filter((e) => e.entityType === entityTypeFilter);

  return (
    <div className="space-y-4 text-xs">
      {/* Header Controls & Engine Status */}
      <div className="flex flex-wrap items-center justify-between gap-2 p-3.5 rounded-[var(--cg-radius)] bg-[var(--cg-doc)] border border-[var(--cg-bd)]">
        <div className="space-y-0.5">
          <div className="font-semibold text-[var(--cg-fg)]">
            {t('workspace.nlpEngine')}:{' '}
            <span className="font-mono text-[var(--cg-lo)]">{nlp.engine}</span> ·{' '}
            <span className="font-mono">{nlp.processingDurationMs}ms</span>
          </div>
          <div className="text-[11px] text-[var(--cg-mu)]">
            {t('common.language')}: {nlp.languageDetection.primaryLanguageName} (
            {Math.round(nlp.languageDetection.confidence * 100)}% {t('workspace.confidence')})
          </div>
        </div>
        {canRunNlp && (
          <button
            type="button"
            disabled={runningNlp}
            onClick={runNlpAnalysis}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg2)] hover:border-[var(--cg-ac)] text-[var(--cg-fg)]"
          >
            <RefreshCw className={`w-3 h-3 ${runningNlp ? 'animate-spin' : ''}`} />
            <span>{runningNlp ? t('upload.analyzing') : t('workspace.runNlpAnalysis')}</span>
          </button>
        )}
      </div>

      {/* 3 Quality Scores */}
      <div className="grid grid-cols-3 gap-3 font-mono tabular-nums">
        <div className="p-3 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)]">
          <div className="text-[11px] text-[var(--cg-mu)]">{t('workspace.overallQuality')}</div>
          <div className="mt-1 text-xl font-bold text-[var(--cg-lo)]">
            {nlp.overallQualityScore}/100
          </div>
        </div>
        <div className="p-3 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)]">
          <div className="text-[11px] text-[var(--cg-mu)]">{t('workspace.languageHealth')}</div>
          <div className="mt-1 text-xl font-bold text-[var(--cg-ac)]">
            {nlp.languageHealthScore}/100
          </div>
        </div>
        <div className="p-3 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)]">
          <div className="text-[11px] text-[var(--cg-mu)]">{t('workspace.legalStructure')}</div>
          <div className="mt-1 text-xl font-bold text-[var(--cg-fg)]">
            {nlp.legalStructureScore}/100
          </div>
        </div>
      </div>

      {/* Honest NLP Capability Disclosures */}
      {nlp.limitations && nlp.limitations.length > 0 && (
        <div className="p-3 rounded-[var(--cg-radius)] border border-[var(--cg-md)]/45 bg-[var(--cg-mdb)] space-y-1 text-[11px]">
          <div className="font-semibold text-[var(--cg-md)] flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5" />
            <span>{t('workspace.nlpScopeLimitations')}</span>
          </div>
          <ul className="list-disc ps-4 space-y-0.5 text-[var(--cg-mu)]">
            {nlp.limitations.map((lim, idx) => (
              <li key={idx}>{lim}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Readability Card */}
      <div className="p-4 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-[var(--cg-fg)] flex items-center gap-1.5">
            <BookOpenCheck className="w-4 h-4 text-[var(--cg-ac)]" />
            <span>{t('workspace.readabilityTitle')}</span>
          </span>
          <span className="font-mono font-semibold text-[var(--cg-lo)]">
            {nlp.readability.score}/100 · {nlp.readability.complexityLabel.replace(/_/g, ' ')}
          </span>
        </div>
        <div className="text-[11px] text-[var(--cg-mu)]">
          {nlp.readability.metricName} · {nlp.readability.gradeLevel}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-[11px] tabular-nums">
          <div className="p-2 rounded bg-[var(--cg-bg)]">
            <div className="text-[var(--cg-mu)]">{t('workspace.avgSentence')}</div>
            <div className="font-semibold">
              {nlp.readability.avgSentenceLength} {t('common.words')}
            </div>
          </div>
          <div className="p-2 rounded bg-[var(--cg-bg)]">
            <div className="text-[var(--cg-mu)]">{t('workspace.passiveVoice')}</div>
            <div className="font-semibold">{Math.round(nlp.readability.passiveVoiceRatio * 100)}%</div>
          </div>
          <div className="p-2 rounded bg-[var(--cg-bg)]">
            <div className="text-[var(--cg-mu)]">{t('workspace.modalDensity')}</div>
            <div className="font-semibold">{nlp.readability.modalDensityPer100Words}/100w</div>
          </div>
          <div className="p-2 rounded bg-[var(--cg-bg)]">
            <div className="text-[var(--cg-mu)]">{t('workspace.sentencesWords')}</div>
            <div className="font-semibold">
              {nlp.readability.sentenceCount} / {nlp.readability.wordCount}
            </div>
          </div>
        </div>
        <p className="text-[11px] text-[var(--cg-mu)]">{nlp.readability.note}</p>
      </div>

      {/* 13-Type NER with Inline Verification / Correction */}
      <div className="p-4 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-[var(--cg-fg)]">
            {t('workspace.entitiesTitle')} ({nlp.entities.length})
          </span>
          <select
            value={entityTypeFilter}
            onChange={(e) => setEntityTypeFilter(e.target.value)}
            className="px-2 py-1 text-xs rounded-md border border-[var(--cg-bd)] bg-[var(--cg-bg)]"
          >
            <option value="ALL">{t('workspace.allEntityTypes', { count: nlp.entities.length })}</option>
            {entityTypes.map((et) => (
              <option key={et} value={et}>
                {et.replace(/_/g, ' ')}
              </option>
            ))}
          </select>
        </div>

        {visibleEntities.length === 0 ? (
          <p className="text-[var(--cg-mu)]">{t('workspace.noEntitiesFilter')}</p>
        ) : (
          <div className="divide-y divide-[var(--cg-bd)] max-h-72 overflow-y-auto">
            {visibleEntities.slice(0, 50).map((ent) => (
              <div key={ent.id} className="py-2.5 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="font-mono text-[10px] font-semibold text-[var(--cg-ac)]">
                      {ent.entityType}
                    </span>
                    <span className="mx-1.5 text-[var(--cg-mu)]">·</span>
                    <button
                      type="button"
                      onClick={() => onLocateText(ent.text)}
                      className="font-semibold text-[var(--cg-fg)] hover:underline text-start"
                    >
                      {ent.correctedValue || ent.text}
                    </button>
                    {ent.correctedValue && ent.correctedValue !== ent.text && (
                      <span className="ms-1.5 text-[11px] line-through text-[var(--cg-mu)]">{ent.text}</span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0 font-mono text-[10px]">
                    <span className="text-[var(--cg-mu)]">
                      {ent.clauseRef} · {Math.round(ent.confidence * 100)}%
                    </span>
                    <span
                      className={`font-semibold ${
 ent.verificationStatus === 'VERIFIED'
 ? 'text-[var(--cg-lo)]'
 : ent.verificationStatus === 'CORRECTED'
 ? 'text-[var(--cg-ac)]'
 : ent.verificationStatus === 'DISMISSED'
 ? 'text-[var(--cg-hi)]'
 : 'text-[var(--cg-mu)]'
 }`}
                    >
                      {translateStatus(ent.verificationStatus, t)}
                    </span>
                  </div>
                </div>

                {canVerify && (
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    {editingEntityId === ent.id ? (
                      <div className="flex items-center gap-1.5 w-full">
                        <input
                          type="text"
                          value={correctedText}
                          onChange={(e) => setCorrectedText(e.target.value)}
                          placeholder={t('workspace.correctedPlaceholder')}
                          className="flex-1 px-2 py-1 text-xs rounded border border-[var(--cg-bd)] bg-[var(--cg-bg)]"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            entityMutation.mutate({
                              entityId: ent.id,
                              verificationStatus: 'CORRECTED',
                              correctedValue: correctedText.trim() || ent.text,
                            })
                          }
                          className="px-2 py-1 rounded bg-[var(--cg-ac)] text-[var(--cg-acfg)] font-semibold"
                        >
                          {t('common.save')}
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingEntityId(null)}
                          className="px-2 py-1 rounded border border-[var(--cg-bd)]"
                        >
                          {t('common.cancel')}
                        </button>
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            entityMutation.mutate({ entityId: ent.id, verificationStatus: 'VERIFIED' })
                          }
                          className="inline-flex items-center gap-1 text-[var(--cg-lo)] hover:underline"
                        >
                          <Check className="w-3 h-3" />
                          <span>{t('workspace.verifyEntity')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingEntityId(ent.id);
                            setCorrectedText(ent.correctedValue || ent.text);
                          }}
                          className="inline-flex items-center gap-1 text-[var(--cg-ac)] hover:underline"
                        >
                          <Edit3 className="w-3 h-3" />
                          <span>{t('workspace.correctEntity')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            entityMutation.mutate({ entityId: ent.id, verificationStatus: 'DISMISSED' })
                          }
                          className="inline-flex items-center gap-1 text-[var(--cg-hi)] hover:underline"
                        >
                          <X className="w-3 h-3" />
                          <span>{t('workspace.dismissEntity')}</span>
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Semantic Contradictions & Consistency Checks */}
      {(nlp.semantic.contradictions.length > 0 ||
        nlp.semantic.ambiguities.length > 0 ||
        nlp.consistencyChecks.length > 0) && (
        <div className="p-4 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] space-y-3">
          <div className="font-semibold text-[var(--cg-fg)] flex items-center gap-1.5">
            <ShieldAlert className="w-4 h-4 text-[var(--cg-hi)]" />
            <span>{t('workspace.semanticTitle')}</span>
          </div>

          {nlp.semantic.contradictions.map((c, idx) => (
            <div key={idx} className="p-2.5 rounded-lg bg-[var(--cg-hi)]/8 border border-[var(--cg-hi)]/25 space-y-0.5">
              <div className="font-mono text-[11px] font-semibold text-[var(--cg-hi)]">
                {t('workspace.contradictionLabel')} ({translateSeverity(c.severity, t)}) · {c.clauseA} ↔ {c.clauseB} · {c.topic}
              </div>
              <p className="text-[var(--cg-fg)]">{c.explanation}</p>
            </div>
          ))}

          {nlp.consistencyChecks.map((chk) => (
            <div key={chk.id} className="p-2.5 rounded-lg bg-[var(--cg-mdb)] border border-[var(--cg-md)]/30 space-y-0.5">
              <div className="font-mono text-[11px] font-semibold text-[var(--cg-md)]">
                {chk.checkType.replace(/_/g, ' ')} · {translateSeverity(chk.severity, t)}
              </div>
              <div className="font-semibold text-[var(--cg-fg)]">{chk.title}</div>
              <p className="text-[var(--cg-mu)]">{chk.details}</p>
            </div>
          ))}

          {nlp.semantic.ambiguities.slice(0, 6).map((amb, idx) => (
            <div key={idx} className="p-2.5 rounded-lg bg-[var(--cg-bg)] border border-[var(--cg-bd)] space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] font-semibold text-[var(--cg-md)]">
                  {t('workspace.ambiguousPhrase')}: &ldquo;{amb.phrase}&rdquo; ({amb.clauseRef})
                </span>
                <button
                  type="button"
                  onClick={() => onLocateText(amb.sentence)}
                  className="text-[var(--cg-ac)] hover:underline"
                >
                  {t('common.locate')}
                </button>
              </div>
              <p className="text-[var(--cg-mu)]">{amb.reason}</p>
            </div>
          ))}
        </div>
      )}

      {/* Semantic Obligations, Conditions, Deadlines, Coreferences & Similar Clauses */}
      {(nlp.semantic.obligationsExtracted.length > 0 ||
        nlp.semantic.rightsGranted.length > 0 ||
        (nlp.semantic.coreferences && nlp.semantic.coreferences.length > 0) ||
        nlp.semantic.similarClausePairs.length > 0) && (
        <div className="p-4 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] space-y-3">
          <div className="font-semibold text-[var(--cg-fg)]">
            {t('workspace.obligationsRightsTitle')} ({nlp.semantic.obligationsExtracted.length} /{' '}
            {nlp.semantic.rightsGranted.length})
          </div>
          {nlp.semantic.obligationsExtracted.length > 0 && (
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {nlp.semantic.obligationsExtracted.slice(0, 14).map((ob, idx) => (
                <div key={idx} className="p-2.5 rounded-lg bg-[var(--cg-doc)] border border-[var(--cg-bd)] space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px]">
                    <span className="text-[var(--cg-ac)]">
                      {ob.modality}
                      {ob.negated ? ` · ${t('workspace.nlpNegatedLabel')}` : ''} · {ob.obligor} · {ob.clauseRef}
                    </span>
                    <button
                      type="button"
                      onClick={() => onLocateText(ob.sourceQuote)}
                      className="hover:underline text-[var(--cg-lo)] shrink-0"
                    >
                      {t('common.locate')}
                    </button>
                  </div>
                  <p className="text-[var(--cg-fg)]">{ob.action}</p>
                  {(ob.condition || ob.deadline) && (
                    <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[var(--cg-mu)]">
                      {ob.condition && (
                        <span>
                          <strong className="text-[var(--cg-fg)]">{t('workspace.nlpConditionLabel')}:</strong>{' '}
                          {ob.condition}
                        </span>
                      )}
                      {ob.deadline && (
                        <span className="font-mono">
                          <strong className="font-sans text-[var(--cg-fg)]">{t('workspace.nlpDeadlineLabel')}:</strong>{' '}
                          {ob.deadline}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {nlp.semantic.coreferences && nlp.semantic.coreferences.length > 0 && (
            <div className="pt-2 border-t border-[var(--cg-bd)] space-y-1.5">
              <div className="font-semibold text-[11px] text-[var(--cg-mu)]">
                {t('workspace.nlpCoreferencesTitle')} ({nlp.semantic.coreferences.length})
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
                {nlp.semantic.coreferences.slice(0, 8).map((cr, idx) => (
                  <div
                    key={idx}
                    className="p-2 rounded bg-[var(--cg-doc)] border border-[var(--cg-bd)] flex items-center justify-between gap-2"
                  >
                    <span className="truncate text-[var(--cg-fg)]">
                      &ldquo;{cr.pronounOrTerm}&rdquo; → {cr.referent}
                    </span>
                    <span className="font-mono text-[10px] text-[var(--cg-mu)] shrink-0">{cr.clauseRef}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {nlp.semantic.similarClausePairs.length > 0 && (
            <div className="pt-2 border-t border-[var(--cg-bd)] space-y-1.5">
              <div className="font-semibold text-[11px] text-[var(--cg-mu)]">
                {t('workspace.nlpSimilarClausesTitle')} ({nlp.semantic.similarClausePairs.length})
              </div>
              <div className="space-y-1.5 text-[11px]">
                {nlp.semantic.similarClausePairs.slice(0, 6).map((pair, idx) => (
                  <div
                    key={idx}
                    className="p-2 rounded bg-[var(--cg-doc)] border border-[var(--cg-bd)]"
                  >
                    <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-[var(--cg-ac)]">
                      <span>{pair.clauseA} ↔ {pair.clauseB}</span>
                      <span>{Math.round(pair.similarity * 100)}%</span>
                    </div>
                    <p className="text-[var(--cg-mu)] mt-0.5">{pair.note}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function LanguageAnalysisTab({
  contractId,
  nlp,
  translations,
  onLocateText,
}: {
  contractId: string;
  nlp: NLPAnalysisRecord | null | undefined;
  translations: TranslationRecord[];
  onLocateText: (quote: string) => void;
}) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const canTranslate = hasPermission(user?.role, 'language:translate');

  const [targetLang, setTargetLang] = useState<SupportedLanguageCode>('en');
  const [scope, setScope] = useState<'FULL_DOCUMENT' | 'CLAUSES' | 'SUMMARY' | 'ENTITIES'>('FULL_DOCUMENT');
  const [translating, setTranslating] = useState(false);

  const handleTranslate = async () => {
    setTranslating(true);
    try {
      await apiRequest('/language/translate', {
        method: 'POST',
        body: JSON.stringify({ contractId, targetLanguage: targetLang, scope }),
      });
      await queryClient.invalidateQueries({ queryKey: ['contract-workspace', contractId] });
      await queryClient.invalidateQueries({ queryKey: ['translations', contractId] });
      pushToast(
        'success',
        t('workspace.translationSuccessToast', { lang: getLanguageDefinition(targetLang).englishName })
      );
    } catch (err) {
      pushToast('error', translateApiError(err, t));
    } finally {
      setTranslating(false);
    }
  };

  const activeTranslation = translations[0] || null;

  return (
    <div className="space-y-4 text-xs">
      {/* Language Breakdown */}
      {nlp && (
        <div className="p-4 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-[var(--cg-fg)] flex items-center gap-1.5">
              <Globe2 className="w-4 h-4 text-[var(--cg-lo)]" />
              <span>{t('workspace.detectedLangSegments')}</span>
            </span>
            <span className="font-mono text-[11px] text-[var(--cg-ac)]">
              {nlp.languageDetection.primaryLanguageName} ({nlp.languageDetection.script} ·{' '}
              {nlp.languageDetection.direction.toUpperCase()}) ·{' '}
              {Math.round(nlp.languageDetection.confidence * 100)}%
            </span>
          </div>

          {nlp.languageDetection.isMixedLanguage && (
            <div className="text-[11px] text-[var(--cg-md)]">
              {t('workspace.mixedLangDetected')}:{' '}
              {nlp.languageDetection.secondaryLanguages
                .map((s) => `${s.name} (${s.percentage}%)`)
                .join(' · ')}
            </div>
          )}

          {nlp.languageDetection.segmentBreakdown.length > 0 && (
            <div className="space-y-1.5 max-h-40 overflow-y-auto">
              {nlp.languageDetection.segmentBreakdown.map((seg) => (
                <div
                  key={seg.segmentIndex}
                  className="p-2 rounded bg-[var(--cg-doc)] border border-[var(--cg-bd)] flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <span className="font-semibold text-[var(--cg-fg)]">{seg.heading}</span>
                    <span className="ms-2 text-[var(--cg-mu)] truncate">{seg.excerpt}</span>
                  </div>
                  <span className="font-mono text-[10px] text-[var(--cg-lo)] shrink-0">
                    {seg.languageCode.toUpperCase()} ({Math.round(seg.confidence * 100)}%)
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Spelling & Typography */}
      {nlp && (
        <div className="p-4 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] space-y-2.5">
          <div className="font-semibold text-[var(--cg-fg)]">
            {t('workspace.spellingTitle')} ({nlp.spellingIssues.length})
          </div>
          {nlp.spellingIssues.length === 0 ? (
            <p className="text-[var(--cg-mu)]">{t('workspace.noSpellingDefects')}</p>
          ) : (
            <div className="space-y-2 max-h-56 overflow-y-auto">
              {nlp.spellingIssues.map((sp) => (
                <div
                  key={sp.id}
                  className="p-2.5 rounded-lg bg-[var(--cg-doc)] border border-[var(--cg-bd)] space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-[var(--cg-hi)]">
                      &ldquo;{sp.token}&rdquo;
                      {sp.suggestion ? ` -> "${sp.suggestion}"` : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() => onLocateText(sp.sentence)}
                      className="text-[var(--cg-ac)] hover:underline"
                    >
                      {t('common.locate')}
                    </button>
                  </div>
                  <p className="text-[11px] text-[var(--cg-mu)]">
                    {sp.clauseRef} · {sp.explanation}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Grammar & Sentence Formation */}
      {nlp && (
        <div className="p-4 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] space-y-3">
          <div className="font-semibold text-[var(--cg-fg)]">
            {t('workspace.grammarTitle')} ({nlp.grammarIssues.length}) &amp; {t('workspace.sentenceRewriteTitle')} (
            {nlp.sentenceFormations.length})
          </div>

          {nlp.grammarIssues.length === 0 && nlp.sentenceFormations.length === 0 ? (
            <p className="text-[var(--cg-mu)]">{t('workspace.noGrammarDefects')}</p>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {nlp.grammarIssues.map((g) => (
                <div
                  key={g.id}
                  className="p-2.5 rounded-lg bg-[var(--cg-doc)] border border-[var(--cg-bd)] space-y-1"
                >
                  <div className="flex items-center justify-between gap-2 font-mono text-[10px]">
                    <span className="text-[var(--cg-md)]">
                      {g.category.replace(/_/g, ' ')} · {g.clauseRef}
                    </span>
                    <button
                      type="button"
                      onClick={() => onLocateText(g.sentence)}
                      className="text-[var(--cg-ac)] hover:underline"
                    >
                      {t('common.locate')}
                    </button>
                  </div>
                  <div className="font-medium text-[var(--cg-fg)]">{g.explanation}</div>
                  <div className="text-[11px] text-[var(--cg-lo)]">
                    {t('workspace.suggestionLabel')}: {g.suggestion}
                  </div>
                </div>
              ))}

              {nlp.sentenceFormations.map((sf) => (
                <div
                  key={sf.id}
                  className="p-2.5 rounded-lg bg-[var(--cg-doc)] border border-[var(--cg-bd)] space-y-1"
                >
                  <div className="flex items-center justify-between gap-2 font-mono text-[10px]">
                    <span className="text-[var(--cg-ac)]">
                      {sf.issueType.replace(/_/g, ' ')} · {sf.wordCount} {t('common.words')} · {sf.clauseRef}
                    </span>
                    <button
                      type="button"
                      onClick={() => onLocateText(sf.originalSentence)}
                      className="text-[var(--cg-ac)] hover:underline"
                    >
                      {t('common.locate')}
                    </button>
                  </div>
                  <p className="text-[11px] text-[var(--cg-mu)]">{sf.rationale}</p>
                  <p className="text-[11px] text-[var(--cg-fg)] bg-[var(--cg-bg2)] p-2 rounded border border-[var(--cg-bd)]">
                    <strong>{t('workspace.clearerRewrite')}:</strong> {sf.suggestedRewrite}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Side-by-Side Multilingual Translation */}
      <div className="p-4 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-[var(--cg-fg)] flex items-center gap-1.5">
            <Languages className="w-4 h-4 text-[var(--cg-ac)]" />
            <span>{t('workspace.translationTitle')}</span>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={targetLang}
            onChange={(e) => setTargetLang(e.target.value as SupportedLanguageCode)}
            className="px-2.5 py-1.5 text-xs rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)]"
          >
            {SUPPORTED_LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.nativeName} ({l.englishName})
              </option>
            ))}
          </select>

          <select
            value={scope}
            onChange={(e) => setScope(e.target.value as any)}
            className="px-2.5 py-1.5 text-xs rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)]"
          >
            <option value="FULL_DOCUMENT">{t('workspace.translationScopeFull')}</option>
            <option value="CLAUSES">{t('workspace.translationScopeClauses')}</option>
            <option value="SUMMARY">{t('workspace.translationScopeSummary')}</option>
            <option value="ENTITIES">{t('workspace.translationScopeEntities')}</option>
          </select>

          <button
            type="button"
            disabled={!canTranslate || translating}
            onClick={handleTranslate}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{translating ? t('workspace.translating') : t('workspace.translateButton')}</span>
          </button>
        </div>

        {activeTranslation && (
          <div className="space-y-3 pt-2 border-t border-[var(--cg-bd)]">
            <div className="p-2.5 rounded-lg border border-[var(--cg-md)]/50 bg-[var(--cg-mdb)] text-[11px] text-[var(--cg-md)]">
              <strong>
                {t('workspace.authoritativeLang')}: {activeTranslation.authoritativeLanguage}
              </strong>
              <p className="mt-0.5 text-[var(--cg-mu)]">
                {activeTranslation.disclaimers?.[0] || t('workspace.translationDisclaimer')}
              </p>
            </div>

            <div className="space-y-2 max-h-72 overflow-y-auto">
              {activeTranslation.alignedSegments.map((seg) => (
                <div
                  key={seg.segmentIndex}
                  className="grid grid-cols-1 md:grid-cols-2 gap-2 p-2.5 rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-doc)]"
                >
                  <div dir={isRtlLanguage(seg.sourceLanguage) ? 'rtl' : 'ltr'}>
                    <div className="font-mono text-[10px] text-[var(--cg-mu)] mb-0.5">
                      {seg.heading} ({seg.sourceLanguage.toUpperCase()})
                    </div>
                    <p className="text-[var(--cg-fg)] whitespace-pre-wrap">{seg.sourceText}</p>
                  </div>
                  <div
                    dir={isRtlLanguage(seg.targetLanguage) ? 'rtl' : 'ltr'}
                    className="md:border-s md:border-[var(--cg-bd)] md:ps-2"
                  >
                    <div className="font-mono text-[10px] text-[var(--cg-lo)] mb-0.5">
                      {t('workspace.translationLabel')} ({seg.targetLanguage.toUpperCase()})
                    </div>
                    <p className="text-[var(--cg-fg)] whitespace-pre-wrap">{seg.translatedText}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function AnalysisHistoryTab({
  versions,
  analyses,
  onSelectAnalysis,
}: {
  versions: ContractVersionRecord[];
  analyses: ContractAnalysisRecord[];
  onSelectAnalysis: (analysisId: string) => void;
}) {
  const { t, i18n } = useTranslation();
  return (
    <div className="space-y-4 text-xs">
      <div className="p-4 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] space-y-3">
        <div className="font-semibold text-[var(--cg-fg)] flex items-center gap-1.5">
          <History className="w-4 h-4 text-[var(--cg-ac)]" />
          <span>
            {t('workspace.contractVersions')} ({versions.length})
          </span>
        </div>
        {versions.length === 0 ? (
          <p className="text-[var(--cg-mu)]">{t('workspace.versionOneNote')}</p>
        ) : (
          <div className="divide-y divide-[var(--cg-bd)]">
            {versions.map((v) => (
              <div key={v.id} className="py-2 flex items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-[var(--cg-fg)]">
                    {t('workspace.versionNumber', { num: v.versionNumber })} · {v.originalName}
                  </div>
                  <div className="text-[11px] text-[var(--cg-mu)]">
                    {v.changeNote} · {formatNumber(v.wordCount, i18n.language)} {t('common.words')} · {v.pageCount}p
                  </div>
                </div>
                <span className="font-mono text-[11px] text-[var(--cg-mu)]">
                  {formatDateTime(v.createdAt, i18n.language)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="p-4 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] space-y-3">
        <div className="font-semibold text-[var(--cg-fg)]">
          {t('workspace.aiAnalysisRuns')} ({analyses.length})
        </div>
        {analyses.length === 0 ? (
          <p className="text-[var(--cg-mu)]">{t('workspace.noAiRuns')}</p>
        ) : (
          <div className="divide-y divide-[var(--cg-bd)]">
            {analyses.map((a) => (
              <div key={a.id} className="py-2.5 flex items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-[var(--cg-fg)]">
                    {translateStatus(a.status, t)} · {a.actualAnalysisProvider || a.primaryProvider || 'router'}:
                    {a.actualAnalysisModel || a.primaryModel || '—'}
                  </div>
                  <div className="font-mono text-[11px] text-[var(--cg-mu)]">
                    {t('contracts.score')}:{' '}
                    {a.riskScoring.verifiedRiskScore !== null
                      ? `${a.riskScoring.verifiedRiskScore}/100`
                      : t('common.unavailable')}{' '}
                    · {t('workspace.findingCount', { count: a.findings.length })} ·{' '}
                    {formatDateTime(a.createdAt, i18n.language)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onSelectAnalysis(a.id)}
                  className="text-xs font-semibold text-[var(--cg-ac)] hover:underline"
                >
                  {t('workspace.loadRun')}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
