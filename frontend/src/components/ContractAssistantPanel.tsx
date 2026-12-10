import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { motion, useReducedMotion } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Database,
  Download,
  Eraser,
  FileText,
  Globe2,
  Pin,
  Plus,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  ThumbsDown,
  ThumbsUp,
  Trash2,
} from 'lucide-react';
import { SUPPORTED_LANGUAGES, getLanguageDefinition, isRtlLanguage } from '../../../shared/languages.ts';
import { hasPermission } from '../../../shared/rbac.ts';
import {
  ChatMessageRecord,
  ConversationRecord,
  DocumentRecord,
  MessageCitation,
  SupportedLanguageCode,
} from '../../../shared/types.ts';
import { useAuth } from '../contexts/AuthContext.tsx';
import { apiRequest, downloadAuthenticatedFile, streamApiEvents } from '../services/api.ts';
import { ConfirmDialog, useToast } from './UIPrimitives.tsx';

type DocumentSummary = Omit<DocumentRecord, 'extractedText' | 'pages'>;

interface ContractAssistantPanelProps {
  mode?: 'full' | 'embedded';
  fixedContractId?: string | null;
  onJumpToCitation?: (citation: MessageCitation) => void;
  initialPrompt?: { id: number; text: string } | null;
}

export function ContractAssistantPanel({
  mode = 'full',
  fixedContractId = null,
  onJumpToCitation,
  initialPrompt = null,
}: ContractAssistantPanelProps) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { pushToast } = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const reduced = useReducedMotion();

  const canChat = hasPermission(user?.role, 'assistant:chat');

  const [selectedContractIds, setSelectedContractIds] = useState<string[]>(
    fixedContractId ? [fixedContractId] : []
  );
  const [activeConversationId, setActiveConversationId] = useState<string>('');
  const [responseLanguage, setResponseLanguage] = useState<'auto' | SupportedLanguageCode>(
    user?.assistantResponseLanguage || 'auto'
  );
  const [promptInput, setPromptInput] = useState('');
  const [streamingContent, setStreamingContent] = useState('');
  const [sending, setSending] = useState(false);
  const [indexingRag, setIndexingRag] = useState(false);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [collapsedCitations, setCollapsedCitations] = useState<Record<string, boolean>>({});
  const [lastFailedQuery, setLastFailedQuery] = useState<{ prompt: string; error: string } | null>(null);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [clearingMessages, setClearingMessages] = useState(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const defaultSuggestions = useMemo(
    () => [
      t('assistant.defaultSuggestions.obligations'),
      t('assistant.defaultSuggestions.liability'),
      t('assistant.defaultSuggestions.missing'),
      t('assistant.defaultSuggestions.parties'),
    ],
    [t]
  );

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (fixedContractId) {
      setSelectedContractIds([fixedContractId]);
    }
  }, [fixedContractId]);

  useEffect(() => {
    if (initialPrompt?.text) {
      setPromptInput(initialPrompt.text);
    }
  }, [initialPrompt?.id, initialPrompt?.text]);

  const { data: docsData } = useQuery({
    queryKey: ['documents'],
    enabled: mode === 'full' && Boolean(user),
    queryFn: () => apiRequest<{ documents: DocumentSummary[] }>('/documents'),
  });

  // Strictly only contracts owned by the authenticated user for Assistant scope
  const ownDocs = useMemo(
    () => (docsData?.documents || []).filter((d) => !user?.id || d.ownerId === user.id),
    [docsData?.documents, user?.id]
  );

  const convQueryKey = ['assistant-conversations', fixedContractId || 'all'];
  const { data: convListData, isLoading: convListLoading } = useQuery({
    queryKey: convQueryKey,
    enabled: Boolean(user),
    queryFn: () =>
      apiRequest<{ conversations: ConversationRecord[] }>(
        fixedContractId
          ? `/assistant/conversations?contractId=${encodeURIComponent(fixedContractId)}`
          : '/assistant/conversations'
      ),
  });

  const conversations = convListData?.conversations || [];

  useEffect(() => {
    if (conversations.length === 0) {
      setActiveConversationId('');
      return;
    }
    const exists = conversations.some((c) => c.id === activeConversationId);
    if (!exists) {
      setActiveConversationId(conversations[0].id);
    }
  }, [conversations, activeConversationId]);

  const { data: activeConvData, isLoading: messagesLoading } = useQuery({
    queryKey: ['assistant-conversation', activeConversationId],
    enabled: Boolean(activeConversationId),
    queryFn: () =>
      apiRequest<{ conversation: ConversationRecord; messages: ChatMessageRecord[] }>(
        `/assistant/conversations/${activeConversationId}`
      ),
  });

  const activeConversation = activeConvData?.conversation || null;
  const messages = activeConvData?.messages || [];

  useEffect(() => {
    if (activeConversation?.responseLanguage) {
      setResponseLanguage(activeConversation.responseLanguage);
    }
  }, [activeConversation?.id, activeConversation?.responseLanguage]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, streamingContent, sending]);

  const activeConvScopeIds = useMemo(() => {
    if (!activeConversation) return [] as string[];
    if (Array.isArray(activeConversation.contractIds) && activeConversation.contractIds.length > 0) {
      return activeConversation.contractIds;
    }
    return activeConversation.contractId ? [activeConversation.contractId] : [];
  }, [activeConversation]);

  const scopesMatch = (a: string[], b: string[]) => {
    if (a.length !== b.length) return false;
    const setB = new Set(b);
    return a.every((id) => setB.has(id));
  };

  const syncEmptyConversationScope = async (nextIds: string[]) => {
    if (mode !== 'full' || fixedContractId || !activeConversationId || messages.length > 0) return;
    try {
      await apiRequest(`/assistant/conversations/${activeConversationId}`, {
        method: 'PATCH',
        body: JSON.stringify({ contractIds: nextIds }),
      });
      await queryClient.invalidateQueries({ queryKey: ['assistant-conversation', activeConversationId] });
      await queryClient.invalidateQueries({ queryKey: convQueryKey });
    } catch {
      // Non-fatal: send path will create a scoped conversation if needed
    }
  };

  const toggleScopeContract = (contractId: string) => {
    setSelectedContractIds((prev) => {
      const next = prev.includes(contractId)
        ? prev.filter((id) => id !== contractId)
        : [...prev, contractId];
      void syncEmptyConversationScope(next);
      return next;
    });
  };

  const createNewConversation = async (overrideContractId?: string | null): Promise<ConversationRecord | null> => {
    if (!canChat) {
      pushToast('error', t('assistant.readOnlyBlocked'));
      return null;
    }
    const targetIds =
      overrideContractId !== undefined
        ? overrideContractId
          ? [overrideContractId]
          : []
        : fixedContractId
          ? [fixedContractId]
          : selectedContractIds;

    try {
      const res = await apiRequest<{ conversation: ConversationRecord }>('/assistant/conversations', {
        method: 'POST',
        body: JSON.stringify({
          contractId: targetIds.length === 1 ? targetIds[0] : null,
          contractIds: targetIds,
          responseLanguage,
        }),
      });
      await queryClient.invalidateQueries({ queryKey: convQueryKey });
      setActiveConversationId(res.conversation.id);
      setLastFailedQuery(null);
      return res.conversation;
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('assistant.createFailed'));
      return null;
    }
  };

  const handleTogglePin = async (conv: ConversationRecord) => {
    try {
      await apiRequest(`/assistant/conversations/${conv.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ pinned: !conv.pinned }),
      });
      await queryClient.invalidateQueries({ queryKey: convQueryKey });
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('assistant.updateFailed'));
    }
  };

  const handleDeleteConversation = async (convId: string) => {
    try {
      await apiRequest(`/assistant/conversations/${convId}`, { method: 'DELETE' });
      if (activeConversationId === convId) setActiveConversationId('');
      await queryClient.invalidateQueries({ queryKey: convQueryKey });
      pushToast('info', t('assistant.deletedNotice'));
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('assistant.deleteFailed'));
    }
  };

  const handleClearMessages = async () => {
    if (!activeConversationId) return;
    setClearingMessages(true);
    try {
      await apiRequest(`/assistant/conversations/${activeConversationId}/messages`, {
        method: 'DELETE',
      });
      setLastFailedQuery(null);
      await queryClient.invalidateQueries({ queryKey: ['assistant-conversation', activeConversationId] });
      await queryClient.invalidateQueries({ queryKey: convQueryKey });
      pushToast('info', t('assistant.clearedNotice'));
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('assistant.clearFailed'));
    } finally {
      setClearingMessages(false);
      setClearConfirmOpen(false);
    }
  };

  const handleReindexRag = async () => {
    const cid =
      activeConversation?.contractId ||
      activeConversation?.contractIds?.[0] ||
      selectedContractIds[0] ||
      fixedContractId;
    if (!cid) return;
    setIndexingRag(true);
    try {
      const res = await apiRequest<{ indexedChunkCount: number; embeddingModel: string }>(
        `/assistant/rag/index/${cid}`,
        { method: 'POST' }
      );
      pushToast(
        'success',
        t('assistant.ragIndexedToast', { count: res.indexedChunkCount, model: res.embeddingModel })
      );
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('assistant.ragIndexFailed'));
    } finally {
      setIndexingRag(false);
    }
  };

  const handleStopGeneration = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setSending(false);
    setStreamingContent('');
    pushToast('info', t('assistant.generationStopped'));
  };

  const handleCopyMessage = async (msgId: string, content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedMsgId(msgId);
      pushToast('success', t('assistant.copiedNotice'));
      setTimeout(() => {
        setCopiedMsgId((prev) => (prev === msgId ? null : prev));
      }, 2000);
    } catch {
      pushToast('error', t('assistant.copyFailed'));
    }
  };

  const handleSend = async (textOverride?: string) => {
    const text = (textOverride ?? promptInput).trim();
    if (!text || sending) return;
    if (!canChat) {
      pushToast('error', t('assistant.readOnlyBlocked'));
      return;
    }

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setSending(true);
    setStreamingContent('');
    setLastFailedQuery(null);
    if (!textOverride) setPromptInput('');

    try {
      let targetConvId = activeConversationId;
      const scopeChangedWithHistory =
        mode === 'full' &&
        !fixedContractId &&
        Boolean(activeConversation) &&
        !scopesMatch(selectedContractIds, activeConvScopeIds);

      if (!targetConvId || scopeChangedWithHistory) {
        const created = await createNewConversation();
        if (!created) {
          if (!textOverride) setPromptInput(text);
          setSending(false);
          return;
        }
        targetConvId = created.id;
      }

      const terminal = await streamApiEvents<{ delta?: string; message?: ChatMessageRecord; error?: string }>(
        `/assistant/conversations/${targetConvId}/stream`,
        {
          method: 'POST',
          signal: controller.signal,
          body: JSON.stringify({
            content: text,
            responseLanguage,
          }),
        },
        (evt) => {
          if (evt.delta) {
            setStreamingContent((prev) => prev + evt.delta);
          }
        }
      );

      setStreamingContent('');
      await queryClient.invalidateQueries({ queryKey: ['assistant-conversation', targetConvId] });
      await queryClient.invalidateQueries({ queryKey: convQueryKey });
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] });

      if (terminal?.error) {
        setLastFailedQuery({ prompt: text, error: terminal.error });
        if (!textOverride) setPromptInput(text);
        pushToast('error', terminal.error);
      }
    } catch (err) {
      setStreamingContent('');
      const isAbort =
        (err instanceof DOMException && err.name === 'AbortError') ||
        (err instanceof Error && err.name === 'AbortError');
      if (isAbort) {
        if (!textOverride && !promptInput.trim()) setPromptInput(text);
      } else {
        const msg = err instanceof Error ? err.message : t('assistant.requestFailed');
        setLastFailedQuery({ prompt: text, error: msg });
        if (!textOverride) setPromptInput(text);
        pushToast('error', msg);
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setSending(false);
    }
  };

  const handleFeedback = async (msgId: string, feedback: 'HELPFUL' | 'NOT_HELPFUL') => {
    if (!activeConversationId) return;
    try {
      await apiRequest(`/assistant/conversations/${activeConversationId}/messages/${msgId}/feedback`, {
        method: 'POST',
        body: JSON.stringify({ feedback }),
      });
      await queryClient.invalidateQueries({ queryKey: ['assistant-conversation', activeConversationId] });
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('assistant.feedbackFailed'));
    }
  };

  const handleCitationClick = (c: MessageCitation) => {
    if (onJumpToCitation) {
      onJumpToCitation(c);
      return;
    }
    navigate(`/contracts/${c.contractId}?page=${c.pageNumber ?? 1}`);
  };

  const lastUserPrompt = useMemo(() => {
    return [...messages].reverse().find((m) => m.role === 'user')?.content || '';
  }, [messages]);

  const lastSuggestions = useMemo(() => {
    const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant');
    return lastAssistant?.suggestedFollowUps?.length ? lastAssistant.suggestedFollowUps : defaultSuggestions;
  }, [messages, defaultSuggestions]);

  const effectiveScopeId =
    activeConversation?.contractId ??
    activeConversation?.contractIds?.[0] ??
    (fixedContractId || selectedContractIds[0] || null);

  return (
    <div
      className={`grid grid-cols-1 ${
        mode === 'full' ? 'lg:grid-cols-12 h-[calc(100vh-11rem)] min-h-[600px]' : 'h-[610px]'
      } gap-4`}
    >
      {/* Left Conversation Sidebar (Full Mode) */}
      {mode === 'full' && (
        <aside className="lg:col-span-4 xl:col-span-3 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] flex flex-col overflow-hidden shadow-xs">
          <div className="p-4 border-b border-[var(--cg-bd)] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Bot className="w-4 h-4 text-[var(--cg-ac)]" />
                <span className="text-xs font-display font-bold text-[var(--cg-fg)]">
                  {t('assistant.title')}
                </span>
              </div>
              <button
                type="button"
                disabled={!canChat}
                onClick={() => createNewConversation()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-[var(--cg-radius)] bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t('assistant.newChat')}</span>
              </button>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="block text-[11px] font-medium text-[var(--cg-mu)]">
                  {t('assistant.scope')}
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedContractIds([]);
                    void syncEmptyConversationScope([]);
                  }}
                  className="text-[10px] font-medium text-[var(--cg-ac)] hover:underline whitespace-nowrap shrink-0"
                >
                  {selectedContractIds.length === 0
                    ? t('assistant.scopeAllPortfolio')
                    : t('assistant.scopeSelectedCount', { count: selectedContractIds.length })}
                </button>
              </div>
              <div className="max-h-32 overflow-y-auto rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg)] p-1.5 space-y-1">
                {ownDocs.length === 0 ? (
                  <div className="px-2 py-1 text-[11px] text-[var(--cg-mu)]">
                    {t('assistant.portfolioScope')}
                  </div>
                ) : (
                  ownDocs.map((d) => {
                    const checked = selectedContractIds.includes(d.id);
                    return (
                      <label
                        key={d.id}
                        className={`flex items-center gap-2 px-2 py-1 rounded text-[11px] cursor-pointer transition-colors ${
                          checked
                            ? 'bg-[var(--cg-mdb)] text-[var(--cg-fg)] font-semibold'
                            : 'text-[var(--cg-mu)] hover:bg-[var(--cg-bg2)]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleScopeContract(d.id)}
                          className="accent-[var(--cg-ac)] shrink-0"
                        />
                        <span className="truncate flex-1">{d.originalName}</span>
                        <span className="font-mono text-[10px] uppercase shrink-0">
                          {d.primaryLanguage || 'en'}
                        </span>
                      </label>
                    );
                  })
                )}
              </div>
              <p className="text-[10px] text-[var(--cg-mu)] leading-tight">
                {t('assistant.multiSelectHint')}
              </p>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-[var(--cg-bd)]">
            {convListLoading ? (
              <div className="p-4 text-xs text-[var(--cg-mu)]">{t('common.loading')}</div>
            ) : conversations.length === 0 ? (
              <div className="p-5 text-center text-xs text-[var(--cg-mu)] space-y-2">
                <p>{t('assistant.noConversations')}</p>
                <p>{t('assistant.noConversationsHint')}</p>
              </div>
            ) : (
              conversations.map((conv) => {
                const isActive = conv.id === activeConversationId;
                return (
                  <div
                    key={conv.id}
                    className={`p-3 flex items-start justify-between gap-2 cursor-pointer transition-colors ${
                      isActive
                        ? 'bg-[var(--cg-mdb)]/60 border-s-2 border-[var(--cg-ac)]'
                        : 'hover:bg-[var(--cg-bg)]'
                    }`}
                    onClick={() => setActiveConversationId(conv.id)}
                  >
                    <div className="min-w-0 flex-1 text-start">
                      <div className="flex items-center gap-1.5">
                        {conv.pinned && <Pin className="w-3 h-3 text-[var(--cg-ac)] shrink-0" />}
                        <span className="text-xs font-semibold text-[var(--cg-fg)] truncate">
                          {conv.title}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-[var(--cg-mu)] truncate">
                        {conv.contractName || t('assistant.portfolioShort')} · {conv.messageCount}{' '}
                        {t('assistant.msgs')}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => handleTogglePin(conv)}
                        aria-label={t('assistant.pinConversation')}
                        className={`p-1 rounded hover:bg-[var(--cg-bg2)] ${
                          conv.pinned ? 'text-[var(--cg-ac)]' : 'text-[var(--cg-mu)]'
                        }`}
                      >
                        <Pin className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteConversation(conv.id)}
                        aria-label={t('assistant.deleteConversation')}
                        className="p-1 rounded text-[var(--cg-mu)] hover:text-[var(--cg-hi)]"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </aside>
      )}

      {/* Main Conversation Stream */}
      <section
        className={`${
          mode === 'full' ? 'lg:col-span-8 xl:col-span-9' : ''
        } rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] flex flex-col overflow-hidden shadow-xs`}
      >
        {/* Top Bar */}
        <div className="px-4 py-3 border-b border-[var(--cg-bd)] flex flex-wrap items-center justify-between gap-2 bg-[var(--cg-bg)]">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="w-4 h-4 text-[var(--cg-ac)] shrink-0" />
            <div className="min-w-0">
              <div className="text-xs font-display font-bold text-[var(--cg-fg)] truncate">
                {activeConversation?.title || t('assistant.title')}
              </div>
              <div className="text-[11px] text-[var(--cg-mu)] truncate">
                {activeConversation?.contractName ||
                  (fixedContractId ? t('assistant.contractScopedSession') : t('assistant.portfolioScope'))}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {/* Response Language Selector (15 + Auto) */}
            <div className="flex items-center gap-1.5">
              <Globe2 className="w-3.5 h-3.5 text-[var(--cg-mu)]" />
              <select
                value={responseLanguage}
                onChange={async (e) => {
                  const next = e.target.value as 'auto' | SupportedLanguageCode;
                  setResponseLanguage(next);
                  if (activeConversationId) {
                    await apiRequest(`/assistant/conversations/${activeConversationId}`, {
                      method: 'PATCH',
                      body: JSON.stringify({ responseLanguage: next }),
                    }).catch(() => {});
                  }
                }}
                aria-label={t('assistant.responseLanguage')}
                className="px-2 py-1 text-xs rounded-md border border-[var(--cg-bd)] bg-[var(--cg-bg2)] text-[var(--cg-fg)]"
              >
                <option value="auto">{t('assistant.autoLanguage')}</option>
                {SUPPORTED_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.nativeName} ({l.englishName})
                  </option>
                ))}
              </select>
            </div>

            {effectiveScopeId && (
              <button
                type="button"
                disabled={indexingRag}
                onClick={handleReindexRag}
                title={t('assistant.refreshRagTitle')}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-md border border-[var(--cg-bd)] hover:bg-[var(--cg-bg2)] text-[var(--cg-fg)] whitespace-nowrap shrink-0"
              >
                <Database className="w-3 h-3 text-[var(--cg-ac)]" />
                <span>{indexingRag ? t('assistant.indexing') : t('assistant.refreshRag')}</span>
              </button>
            )}

            {activeConversationId && (
              <>
                {messages.length > 0 && canChat && (
                  <button
                    type="button"
                    disabled={sending || clearingMessages}
                    onClick={() => setClearConfirmOpen(true)}
                    className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded-md border border-[var(--cg-bd)] hover:bg-[var(--cg-hib)] text-[var(--cg-mu)] hover:text-[var(--cg-hi)] disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <Eraser className="w-3 h-3" />
                    <span>{t('assistant.clearChat')}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    downloadAuthenticatedFile(
                      `/assistant/conversations/${activeConversationId}/export?format=markdown`,
                      `assistant-${activeConversationId.slice(0, 8)}.md`
                    ).catch((err) =>
                      pushToast('error', err instanceof Error ? err.message : t('assistant.exportFailed'))
                    )
                  }
                  className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded-md border border-[var(--cg-bd)] text-[var(--cg-fg)] hover:bg-[var(--cg-bg2)] whitespace-nowrap shrink-0"
                >
                  <Download className="w-3 h-3" />
                  <span>{t('assistant.exportMd')}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadAuthenticatedFile(
                      `/assistant/conversations/${activeConversationId}/export?format=json`,
                      `assistant-${activeConversationId.slice(0, 8)}.json`
                    ).catch((err) =>
                      pushToast('error', err instanceof Error ? err.message : t('assistant.exportFailed'))
                    )
                  }
                  className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded-md border border-[var(--cg-bd)] text-[var(--cg-fg)] hover:bg-[var(--cg-bg2)] whitespace-nowrap shrink-0"
                >
                  <Download className="w-3 h-3" />
                  <span>{t('assistant.exportJson')}</span>
                </button>
              </>
            )}

            {mode === 'embedded' && (
              <button
                type="button"
                disabled={!canChat}
                onClick={() => createNewConversation(fixedContractId)}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md bg-[var(--cg-mdb)] text-[var(--cg-ac)] border border-[var(--cg-bd)] hover:brightness-110 whitespace-nowrap shrink-0"
              >
                <Plus className="w-3 h-3" />
                <span>{t('assistant.newShort')}</span>
              </button>
            )}
          </div>
        </div>

        {/* Messages Feed */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {messagesLoading ? (
            <div className="text-xs text-[var(--cg-mu)]">{t('common.loading')}</div>
          ) : messages.length === 0 && !streamingContent && !sending ? (
            <div className="h-full flex flex-col items-center justify-center text-center max-w-lg mx-auto space-y-4 py-8">
              <div className="w-11 h-11 rounded-[var(--cg-radius)] bg-[var(--cg-mdb)] border border-[var(--cg-bd)] flex items-center justify-center text-[var(--cg-ac)]">
                <Bot className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-display font-bold text-[var(--cg-fg)]">
                  {t('assistant.title')}
                </h3>
                <p className="mt-1 text-xs text-[var(--cg-mu)] leading-relaxed">
                  {t('assistant.emptyDescription')}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                {defaultSuggestions.map((s) => (
                  <button
                    key={s}
                    type="button"
                    disabled={!canChat || sending}
                    onClick={() => handleSend(s)}
                    className="text-start px-3 py-1.5 text-xs rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg)] hover:border-[var(--cg-ac)] text-[var(--cg-fg)] transition-colors"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <>
              {messages.map((msg) => {
                const isUser = msg.role === 'user';
                const rtl = isRtlLanguage(msg.responseLanguage);
                const citationsOpen = collapsedCitations[msg.id] !== true;
                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      dir={rtl ? 'rtl' : 'ltr'}
                      className={`max-w-[90%] rounded-[var(--cg-radius)] px-4 py-3 text-xs sm:text-sm leading-relaxed space-y-2.5 ${
                        isUser
                          ? 'bg-[var(--cg-ac)] text-[var(--cg-acfg)] font-medium'
                          : 'bg-[var(--cg-bg)] border border-[var(--cg-bd)] text-[var(--cg-fg)]'
                      }`}
                    >
                      <div className="whitespace-pre-wrap">{msg.content}</div>

                      {!isUser && (
                        <div className="pt-2 border-t border-[var(--cg-bd)] space-y-2 text-[11px]">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[var(--cg-mu)] font-mono">
                            <span className="inline-flex items-center gap-1.5">
                              <ShieldCheck
                                className={`w-3.5 h-3.5 ${
                                  msg.evidenceVerified ? 'text-[var(--cg-lo)]' : 'text-[var(--cg-md)]'
                                }`}
                              />
                              <span>
                                {msg.evidenceVerified
                                  ? t('assistant.evidenceGrounded')
                                  : t('assistant.verifyManually')}{' '}
                                · {getLanguageDefinition(msg.responseLanguage).englishName}
                                {msg.model ? ` · ${msg.provider}:${msg.model}` : ''}
                              </span>
                            </span>

                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleCopyMessage(msg.id, msg.content)}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-[var(--cg-bg2)] text-[var(--cg-mu)] hover:text-[var(--cg-fg)] whitespace-nowrap shrink-0"
                              >
                                {copiedMsgId === msg.id ? (
                                  <Check className="w-3 h-3 text-[var(--cg-lo)]" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                                <span>
                                  {copiedMsgId === msg.id ? t('assistant.copied') : t('assistant.copy')}
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleFeedback(msg.id, 'HELPFUL')}
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-[var(--cg-bg2)] whitespace-nowrap shrink-0 ${
                                  msg.feedback === 'HELPFUL'
                                    ? 'text-[var(--cg-lo)] font-semibold'
                                    : 'text-[var(--cg-mu)]'
                                }`}
                              >
                                <ThumbsUp className="w-3 h-3" />
                                <span>{t('assistant.helpful')}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleFeedback(msg.id, 'NOT_HELPFUL')}
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-[var(--cg-bg2)] whitespace-nowrap shrink-0 ${
                                  msg.feedback === 'NOT_HELPFUL'
                                    ? 'text-[var(--cg-hi)] font-semibold'
                                    : 'text-[var(--cg-mu)]'
                                }`}
                              >
                                <ThumbsDown className="w-3 h-3" />
                                <span>{t('assistant.notHelpful')}</span>
                              </button>
                            </div>
                          </div>

                          {msg.citations && msg.citations.length > 0 && (
                            <div className="space-y-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  setCollapsedCitations((prev) => ({
                                    ...prev,
                                    [msg.id]: citationsOpen,
                                  }))
                                }
                                className="inline-flex items-center gap-1.5 font-semibold text-[var(--cg-fg)] hover:text-[var(--cg-ac)]"
                              >
                                {citationsOpen ? (
                                  <ChevronUp className="w-3.5 h-3.5" />
                                ) : (
                                  <ChevronDown className="w-3.5 h-3.5" />
                                )}
                                <span>
                                  {citationsOpen ? t('assistant.hideCitations') : t('assistant.showCitations')} (
                                  {msg.citations.length})
                                </span>
                              </button>
                              {citationsOpen && (
                                <div className="grid grid-cols-1 gap-1.5">
                                  {msg.citations.map((cit, idx) => (
                                    <button
                                      key={`${cit.contractId}-${idx}`}
                                      type="button"
                                      onClick={() => handleCitationClick(cit)}
                                      className="text-start p-2 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] hover:border-[var(--cg-ac)] transition-colors"
                                    >
                                      <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-[var(--cg-ac)]">
                                        <span className="inline-flex items-center gap-1 truncate">
                                          <FileText className="w-3 h-3 shrink-0" />
                                          <span className="truncate">
                                            {cit.contractName} · {cit.clauseRef}
                                            {cit.pageNumber ? ` · p.${cit.pageNumber}` : ''}
                                          </span>
                                        </span>
                                        <span className="shrink-0 tabular-nums">
                                          {t('assistant.matchPct', {
                                            pct: Math.round(cit.relevanceScore * 100),
                                          })}
                                        </span>
                                      </div>
                                      <p className="mt-0.5 text-[11px] italic text-[var(--cg-mu)] line-clamp-2">
                                        &ldquo;{cit.quote}&rdquo;
                                      </p>
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}

              {sending && !streamingContent && (
                <div className="flex flex-col items-start">
                  <div className="rounded-[var(--cg-radius)] px-4 py-3 text-xs bg-[var(--cg-bg)] border border-[var(--cg-ac)]/40 text-[var(--cg-mu)] flex items-center gap-2">
                    <span className="flex items-center gap-1">
                      {[0, 1, 2].map((dot) => (
                        <motion.span
                          key={dot}
                          className="w-1.5 h-1.5 bg-[var(--cg-ac)]"
                          animate={reduced ? { opacity: 1 } : { opacity: [0.3, 1, 0.3], y: [0, -3, 0] }}
                          transition={{
                            duration: 0.9,
                            repeat: Infinity,
                            delay: dot * 0.18,
                          }}
                        />
                      ))}
                    </span>
                    <span>{t('assistant.thinkingDots')}</span>
                  </div>
                </div>
              )}

              {streamingContent && (
                <div className="flex flex-col items-start">
                  <div className="max-w-[90%] rounded-[var(--cg-radius)] px-4 py-3 text-xs sm:text-sm leading-relaxed bg-[var(--cg-bg)] border border-[var(--cg-ac)]/45 text-[var(--cg-fg)] whitespace-pre-wrap">
                    {streamingContent}
                    <span className="inline-block w-1.5 h-3.5 ms-1 bg-[var(--cg-ac)] animate-pulse align-middle" />
                  </div>
                </div>
              )}
              <div ref={messagesEndRef} />
            </>
          )}
        </div>

        {/* Inline Failed Query Recovery Banner */}
        {lastFailedQuery && !sending && (
          <div className="px-4 py-2 border-t border-[var(--cg-hi)]/40 bg-[var(--cg-hib)] flex items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 min-w-0 text-[var(--cg-hi)]">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span className="truncate">{lastFailedQuery.error}</span>
            </div>
            <button
              type="button"
              onClick={() => handleSend(lastFailedQuery.prompt)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--cg-hi)]/40 bg-[var(--cg-bg2)] text-[var(--cg-fg)] hover:bg-[var(--cg-bg)] font-semibold whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3 h-3" />
              <span>{t('assistant.retryLast')}</span>
            </button>
          </div>
        )}

        {/* Suggested Follow-Ups */}
        {messages.length > 0 && !sending && canChat && (
          <div className="px-4 py-2 border-t border-[var(--cg-bd)] flex items-center gap-1.5 overflow-x-auto bg-[var(--cg-bg)]">
            <span className="text-[11px] text-[var(--cg-mu)] shrink-0">
              {t('assistant.suggestedQuestions')}:
            </span>
            {lastSuggestions.slice(0, 3).map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => handleSend(q)}
                className="px-2.5 py-1 text-[11px] rounded-md border border-[var(--cg-bd)] bg-[var(--cg-bg2)] hover:border-[var(--cg-ac)] text-[var(--cg-fg)] whitespace-nowrap shrink-0"
              >
                {q}
              </button>
            ))}
            {lastUserPrompt && (
              <button
                type="button"
                onClick={() => handleSend(lastUserPrompt)}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] rounded-md border border-[var(--cg-bd)] bg-[var(--cg-mdb)] text-[var(--cg-ac)] whitespace-nowrap shrink-0 ms-auto"
              >
                <RotateCcw className="w-3 h-3" />
                <span>{t('assistant.retryLast')}</span>
              </button>
            )}
          </div>
        )}

        {/* Composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSend();
          }}
          className="p-3 border-t border-[var(--cg-bd)] bg-[var(--cg-bg2)] flex items-end gap-2"
        >
          <textarea
            rows={2}
            disabled={!canChat || sending}
            value={promptInput}
            onChange={(e) => setPromptInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
            placeholder={canChat ? t('assistant.placeholder') : t('assistant.readOnlyPlaceholder')}
            className="flex-1 px-3 py-2 text-xs sm:text-sm rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)] resize-none focus:outline-none focus:ring-2 focus:ring-[var(--cg-ac)]"
          />
          {sending ? (
            <button
              type="button"
              onClick={handleStopGeneration}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-[var(--cg-radius)] bg-[var(--cg-hib)] border border-[var(--cg-hi)] text-[var(--cg-hi)] whitespace-nowrap shrink-0"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              <span>{t('assistant.stopGeneration')}</span>
            </button>
          ) : (
            <button
              type="submit"
              disabled={!canChat || !promptInput.trim()}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-[var(--cg-radius)] bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{t('assistant.send')}</span>
            </button>
          )}
        </form>
      </section>

      <ConfirmDialog
        open={clearConfirmOpen}
        title={t('assistant.clearConfirmTitle')}
        description={t('assistant.clearConfirmDescription')}
        confirmLabel={t('assistant.clearChat')}
        destructive
        onConfirm={handleClearMessages}
        onCancel={() => setClearConfirmOpen(false)}
      />
    </div>
  );
}
