import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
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
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext.tsx';
import { apiRequest } from '../../services/api.ts';
import { ContractAnalysisRecord } from '../../../../shared/types.ts';

interface CommandItem {
  id: string;
  group: 'Navigation' | 'Contracts' | 'Analyses' | 'Actions';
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
    const navItems: CommandItem[] = [
      { id: 'nav-dash', group: 'Navigation', label: 'Overview Dashboard', subtitle: 'Executive risk metrics & contract telemetry', path: '/dashboard', icon: LayoutDashboard },
      { id: 'nav-contracts', group: 'Navigation', label: 'Contracts Repository', subtitle: 'Browse, filter, export & manage uploaded contracts', path: '/contracts', icon: FolderOpen },
      { id: 'nav-upload', group: 'Actions', label: 'Upload or Paste Contract', subtitle: 'Upload PDF, DOCX, TXT, or paste contract text', path: '/upload', icon: Upload },
      { id: 'nav-analysis', group: 'Navigation', label: 'AI Analysis Workspace', subtitle: 'Split-screen document viewer, clauses & findings', path: '/analysis', icon: FileText },
      { id: 'nav-verification', group: 'Navigation', label: 'Verification Center', subtitle: 'Primary vs Independent Verifier comparison & disputes', path: '/verification', icon: ShieldCheck },
      { id: 'nav-review', group: 'Navigation', label: 'Review & Approvals', subtitle: 'Human legal governance queue & disposition history', path: '/review', icon: UserCheck },
      { id: 'nav-risks', group: 'Navigation', label: 'Risk Assessment', subtitle: 'Deterministic risk scores & missing protective clauses', path: '/risks', icon: AlertTriangle },
      { id: 'nav-workflow', group: 'Navigation', label: '13-Stage Workflow Trace', subtitle: 'Inspect stage execution, routing & retries', path: '/workflow', icon: GitBranch },
      { id: 'nav-models', group: 'Navigation', label: 'Model Registry', subtitle: 'Gemini, Groq, OpenRouter & Ollama provider health', path: '/models', icon: Cpu },
      { id: 'nav-compare', group: 'Navigation', label: 'Model Comparison Lab', subtitle: 'Side-by-side live clause benchmarking across providers', path: '/models/compare', icon: Scale },
      { id: 'nav-eval', group: 'Navigation', label: 'Evaluation Lab', subtitle: 'Run the 10 mandatory safety & validation scenarios', path: '/evaluation', icon: FlaskConical },
      { id: 'nav-reports', group: 'Navigation', label: 'Reports & Exports', subtitle: 'Generate & download PDF, DOCX, CSV & JSON reports', path: '/reports', icon: FileCheck2 },
      { id: 'nav-usage', group: 'Navigation', label: 'Usage & Costs', subtitle: 'Token telemetry & monthly AI budget cap tracking', path: '/usage', icon: BarChart3 },
      { id: 'nav-audit', group: 'Navigation', label: 'Audit Logs', subtitle: 'Activity & governance log', path: '/audit', icon: ShieldAlert },
      { id: 'nav-settings', group: 'Navigation', label: 'Settings & Preferences', subtitle: 'Profile, theme, routing policy & password security', path: '/settings', icon: Settings },
    ];

    const docItems: CommandItem[] = (docsData?.documents || []).slice(0, 12).map((d) => {
      const matchingAnalysis = analysesData?.analyses.find((a) => a.documentId === d.id);
      return {
        id: `doc-${d.id}`,
        group: 'Contracts',
        label: d.originalName,
        subtitle: `${d.category.replace(/_/g, ' ')} · ${d.status}`,
        path: matchingAnalysis ? `/analysis/${matchingAnalysis.id}` : '/contracts',
        icon: FolderOpen,
      };
    });

    const analysisItems: CommandItem[] = (analysesData?.analyses || []).slice(0, 10).map((a) => ({
      id: `ana-${a.id}`,
      group: 'Analyses',
      label: `${a.documentName} (${
        a.riskScoring.verifiedRiskScore !== null && a.riskScoring.verifiedRiskScore !== undefined
          ? `${a.riskScoring.verifiedRiskScore}/100`
          : 'UNAVAILABLE'
      })`,
      subtitle: `${a.status} · ${a.findings.length} findings · ${a.primaryProvider || 'router'}`,
      path: `/analysis/${a.id}`,
      icon: FileText,
    }));

    return [...navItems, ...docItems, ...analysisItems];
  }, [user, docsData, analysesData]);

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
          aria-label="Global Command Palette"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduced ? 0 : 0.15 }}
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
          className="fixed inset-0 z-[70] flex items-start justify-center pt-[12vh] px-4 bg-[#0B1230]/60 backdrop-blur-[2px]"
        >
          <motion.div
            initial={reduced ? { opacity: 1 } : { opacity: 0, scale: 0.97, y: -8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.97, y: -8 }}
            transition={{ duration: reduced ? 0 : 0.18 }}
            onKeyDown={handleKeyDown}
            className="w-full max-w-xl rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] shadow-2xl overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-[#E2E8F4] dark:border-[#1E2A4A] flex items-center gap-3 bg-[#F5F7FC] dark:bg-[#15204B]">
              <Search className="w-4 h-4 text-[#246BFD] dark:text-[#19D5E8] shrink-0" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search contracts, analyses, models, or jump to any module..."
                className="flex-1 bg-transparent text-sm text-[#0B1230] dark:text-[#F1F5FD] placeholder:text-[#5A6786] focus:outline-none"
              />
              <span className="hidden sm:inline font-mono text-[11px] px-1.5 py-0.5 rounded border border-[#E2E8F4] dark:border-[#1E2A4A] text-[#5A6786] dark:text-[#96A7CC]">
                ESC
              </span>
              <button
                type="button"
                onClick={onClose}
                className="p-1 text-[#5A6786] hover:text-[#0B1230] dark:hover:text-white"
                aria-label="Close command palette"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="max-h-[55vh] overflow-y-auto divide-y divide-[#E2E8F4] dark:divide-[#1E2A4A]">
              {filtered.length === 0 ? (
                <div className="p-8 text-center text-sm text-[#5A6786] dark:text-[#96A7CC]">
                  No contracts, analyses, or pages match &ldquo;{query}&rdquo;.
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
                      className={`w-full px-4 py-3 flex items-center justify-between gap-3 text-left transition-colors ${
                        active
                          ? 'bg-[#246BFD]/10 dark:bg-[#246BFD]/20'
                          : 'hover:bg-[#F5F7FC] dark:hover:bg-[#15204B]'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-8 h-8 rounded-lg bg-[#246BFD]/10 dark:bg-[#246BFD]/20 border border-[#246BFD]/20 dark:border-[#246BFD]/30 flex items-center justify-center text-[#246BFD] dark:text-[#19D5E8] shrink-0">
                          <Icon className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-[#0B1230] dark:text-[#F1F5FD] truncate">
                            {item.label}
                          </div>
                          <div className="text-xs text-[#5A6786] dark:text-[#96A7CC] truncate">
                            {item.group} · {item.subtitle}
                          </div>
                        </div>
                      </div>
                      <ArrowRight className="w-3.5 h-3.5 text-[#5A6786] dark:text-[#96A7CC] shrink-0" />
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
