import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Bot,
  Cpu,
  FileCheck2,
  FileText,
  FlaskConical,
  FolderOpen,
  GitBranch,
  LayoutDashboard,
  Scale,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Upload,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { hasPermission } from '../../../../shared/rbac.ts';
import { ContractAnalysisRecord } from '../../../../shared/types.ts';
import { useAuth } from '../../contexts/AuthContext.tsx';
import { translateStatus } from '../../i18n/formatters.ts';
import { apiRequest } from '../../services/api.ts';

interface CommandItem {
  id: string;
  group: 'Navigation' | 'Contracts' | 'Analyses' | 'Actions';
  groupLabel: string;
  label: string;
  subtitle: string;
  path: string;
  icon: React.ComponentType<{ className?: string }>;
}

export function CommandPalette({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const reduced = useReducedMotion();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const { data: docsData } = useQuery({
    queryKey: ['documents'],
    enabled: open && Boolean(user),
    queryFn: () => apiRequest<{ documents: Array<{ id: string; originalName: string; category: string; status: string }> }>('/documents'),
  });

  const { data: analysesData } = useQuery({
    queryKey: ['analyses-list'],
    enabled: open && Boolean(user),
    queryFn: () => apiRequest<{ analyses: Array<ContractAnalysisRecord & { documentName: string }> }>('/analysis'),
  });

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 15);
    }
  }, [open]);

  const items = useMemo<CommandItem[]>(() => {
    const navGroup = t('commandPalette.navigateGroup');
    const actGroup = t('commandPalette.actionsGroup');
    const docGroup = t('commandPalette.contractsGroup');
    const anaGroup = t('nav.analysis');
    const navItems: CommandItem[] = [
      { id: 'nav-dash', group: 'Navigation', groupLabel: navGroup, label: t('nav.dashboard'), subtitle: t('dashboard.subtitle'), path: '/dashboard', icon: LayoutDashboard },
      { id: 'nav-contracts', group: 'Navigation', groupLabel: navGroup, label: t('nav.contracts'), subtitle: t('contracts.subtitle'), path: '/contracts', icon: FolderOpen },
      ...(hasPermission(user?.role, 'assistant:chat')
        ? [{ id: 'nav-assistant', group: 'Navigation' as const, groupLabel: navGroup, label: t('nav.assistant'), subtitle: t('assistant.subtitle'), path: '/assistant', icon: Bot }]
        : []),
      ...(hasPermission(user?.role, 'contracts:upload')
        ? [{ id: 'nav-upload', group: 'Actions' as const, groupLabel: actGroup, label: t('nav.upload'), subtitle: t('upload.subtitle'), path: '/upload', icon: Upload }]
        : []),
      { id: 'nav-analysis', group: 'Navigation', groupLabel: navGroup, label: t('nav.analysis'), subtitle: t('workspace.subtitle'), path: '/analysis', icon: FileText },
      { id: 'nav-verification', group: 'Navigation', groupLabel: navGroup, label: t('nav.verification'), subtitle: t('verification.subtitle'), path: '/verification', icon: ShieldCheck },
      ...(hasPermission(user?.role, 'reviews:read')
        ? [{ id: 'nav-review', group: 'Navigation' as const, groupLabel: navGroup, label: t('nav.review'), subtitle: t('review.subtitle'), path: '/review', icon: UserCheck }]
        : []),
      { id: 'nav-risks', group: 'Navigation', groupLabel: navGroup, label: t('nav.risks'), subtitle: t('risks.subtitle'), path: '/risks', icon: AlertTriangle },
      { id: 'nav-workflow', group: 'Navigation', groupLabel: navGroup, label: t('nav.workflow'), subtitle: t('workflow.subtitle'), path: '/workflow', icon: GitBranch },
      ...(hasPermission(user?.role, 'models:read')
        ? [
            { id: 'nav-models', group: 'Navigation' as const, groupLabel: navGroup, label: t('nav.models'), subtitle: t('models.subtitle'), path: '/models', icon: Cpu },
            { id: 'nav-compare', group: 'Navigation' as const, groupLabel: navGroup, label: t('nav.compare'), subtitle: t('compare.subtitle'), path: '/models/compare', icon: Scale },
          ]
        : []),
      ...(hasPermission(user?.role, 'evaluation:read')
        ? [{ id: 'nav-eval', group: 'Navigation' as const, groupLabel: navGroup, label: t('nav.evaluation'), subtitle: t('evaluation.subtitle'), path: '/evaluation', icon: FlaskConical }]
        : []),
      { id: 'nav-reports', group: 'Navigation', groupLabel: navGroup, label: t('nav.reports'), subtitle: t('reports.subtitle'), path: '/reports', icon: FileCheck2 },
      { id: 'nav-usage', group: 'Navigation', groupLabel: navGroup, label: t('nav.usage'), subtitle: t('usage.subtitle'), path: '/usage', icon: BarChart3 },
      ...(hasPermission(user?.role, 'audit:read_own')
        ? [{ id: 'nav-audit', group: 'Navigation' as const, groupLabel: navGroup, label: t('nav.audit'), subtitle: t('audit.subtitle'), path: '/audit', icon: ShieldAlert }]
        : []),
      ...(hasPermission(user?.role, 'admin:users')
        ? [{ id: 'nav-admin', group: 'Navigation' as const, groupLabel: navGroup, label: t('nav.admin'), subtitle: t('admin.subtitle'), path: '/admin', icon: Users }]
        : []),
      { id: 'nav-settings', group: 'Navigation', groupLabel: navGroup, label: t('nav.settings'), subtitle: t('settings.subtitle'), path: '/settings', icon: Settings },
    ];

    const docItems: CommandItem[] = (docsData?.documents || []).slice(0, 12).map((d) => {
      const matchingAnalysis = analysesData?.analyses.find((a) => a.documentId === d.id);
      return {
        id: `doc-${d.id}`,
        group: 'Contracts',
        groupLabel: docGroup,
        label: d.originalName,
        subtitle: `${d.category.replace(/_/g, ' ')} · ${translateStatus(d.status, t)}`,
        path: matchingAnalysis ? `/analysis/${matchingAnalysis.id}` : `/contracts/${d.id}`,
        icon: FolderOpen,
      };
    });

    const analysisItems: CommandItem[] = (analysesData?.analyses || []).slice(0, 10).map((a) => ({
      id: `ana-${a.id}`,
      group: 'Analyses',
      groupLabel: anaGroup,
      label: `${a.documentName} (${
        a.riskScoring.verifiedRiskScore !== null && a.riskScoring.verifiedRiskScore !== undefined
          ? `${a.riskScoring.verifiedRiskScore}/100`
          : t('common.unavailable')
      })`,
      subtitle: `${translateStatus(a.status, t)} · ${t('workspace.findingCount', { count: a.findings.length })} · ${a.primaryProvider || 'router'}`,
      path: `/analysis/${a.id}`,
      icon: FileText,
    }));

    return [...navItems, ...docItems, ...analysisItems];
  }, [user, docsData, analysesData, t]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items.slice(0, 14);
    const terms = q.split(/\s+/).filter(Boolean);
    return items.filter((item) => {
      const hay = `${item.group} ${item.label} ${item.subtitle}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
  }, [items, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  const handleSelect = (item: CommandItem) => {
    onClose();
    navigate(item.path);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (filtered.length > 0 ? (prev + 1) % filtered.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (filtered.length > 0 ? (prev - 1 + filtered.length) % filtered.length : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = filtered[activeIndex];
      if (target) handleSelect(target);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label={t('commandPalette.title')}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduced ? 0 : 0.15 }}
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
          className="fixed inset-0 z-[70] flex items-start justify-center pt-[12vh] px-4 bg-black/65 backdrop-blur-[2px]"
        >
          <motion.div
            initial={reduced ? { opacity: 1 } : { opacity: 0, scale: 0.97, y: -8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.97, y: -8 }}
            transition={{ duration: reduced ? 0 : 0.18 }}
            onKeyDown={handleKeyDown}
            className="w-full max-w-xl rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] shadow-2xl overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-[var(--cg-bd)] flex items-center gap-3 bg-[var(--cg-bg)]">
              <Search className="w-4 h-4 text-[var(--cg-ac)] shrink-0" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('commandPalette.placeholder')}
                className="flex-1 bg-transparent text-sm text-[var(--cg-fg)] placeholder:text-[var(--cg-mu)] focus:outline-none"
              />
              <span className="hidden sm:inline font-mono text-[11px] px-1.5 py-0.5 rounded border border-[var(--cg-bd)] text-[var(--cg-mu)]">
                {t('commandPalette.escHint')}
              </span>
              <button
                type="button"
                onClick={onClose}
                className="p-1 text-[var(--cg-mu)] hover:text-[var(--cg-fg)]"
                aria-label={t('common.close')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="max-h-[55vh] overflow-y-auto divide-y divide-[var(--cg-bd)]">
              {filtered.length === 0 ? (
                <div className="p-8 text-center text-sm text-[var(--cg-mu)]">
                  {t('commandPalette.noResults')}
                </div>
              ) : (
                filtered.map((item, idx) => {
                  const Icon = item.icon;
                  const active = idx === activeIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => handleSelect(item)}
                      className={`w-full px-4 py-3 flex items-center justify-between gap-3 text-start transition-colors ${
                        active ? 'bg-[var(--cg-bg)]' : 'hover:bg-[var(--cg-bg)]/70'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-8 h-8 rounded-[var(--cg-radius)] bg-[var(--cg-bg)] border border-[var(--cg-bd)] flex items-center justify-center text-[var(--cg-ac)] shrink-0">
                          <Icon className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-[var(--cg-fg)] truncate">
                            {item.label}
                          </div>
                          <div className="text-xs text-[var(--cg-mu)] truncate">
                            {item.groupLabel} · {item.subtitle}
                          </div>
                        </div>
                      </div>
                      <ArrowRight className="w-3.5 h-3.5 text-[var(--cg-mu)] shrink-0" />
                    </button>
                  );
                })
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
