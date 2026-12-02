import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  HelpCircle,
  Info,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { RiskSeverity, VerificationStatus } from '../../../shared/types.ts';

interface ToastItem {
  id: string;
  type: 'success' | 'error' | 'info' | 'warning';
  message: string;
}

const ToastContext = createContext<{
  pushToast: (type: ToastItem['type'], message: string) => void;
} | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const reduced = useReducedMotion();

  const pushToast = useCallback((type: ToastItem['type'], message: string) => {
    const id = Math.random().toString(36).slice(2);
    setToasts((prev) => [...prev.slice(-4), { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  return (
    <ToastContext.Provider value={{ pushToast }}>
      {children}
      <div
        aria-live="polite"
        className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 max-w-sm w-full pointer-events-none px-4 sm:px-0"
      >
        <AnimatePresence initial={false}>
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              initial={reduced ? { opacity: 1 } : { opacity: 0, y: 14, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={reduced ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.98 }}
              transition={{ duration: 0.18 }}
              className="pointer-events-auto flex items-start gap-3 p-3.5 rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] text-[#0B1230] dark:text-[#F1F5FD] shadow-lg text-sm"
            >
              {t.type === 'success' && (
                <CheckCircle2 className="w-4 h-4 text-[#13A878] dark:text-[#34D399] shrink-0 mt-0.5" />
              )}
              {t.type === 'error' && (
                <AlertCircle className="w-4 h-4 text-[#E5484D] dark:text-[#F87171] shrink-0 mt-0.5" />
              )}
              {t.type === 'warning' && (
                <AlertTriangle className="w-4 h-4 text-[#F97316] dark:text-[#FB923C] shrink-0 mt-0.5" />
              )}
              {t.type === 'info' && (
                <Info className="w-4 h-4 text-[#246BFD] dark:text-[#19D5E8] shrink-0 mt-0.5" />
              )}
              <span className="flex-1 leading-snug text-xs sm:text-sm">{t.message}</span>
              <button
                type="button"
                onClick={() => setToasts((prev) => prev.filter((item) => item.id !== t.id))}
                className="text-[#5A6786] hover:text-[#0B1230] dark:text-[#96A7CC] dark:hover:text-white p-0.5 rounded"
                aria-label="Dismiss notification"
              >
                <X className="w-4 h-4" />
              </button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside ToastProvider');
  return ctx;
}

export function Button({
  variant = 'primary',
  size = 'md',
  className = '',
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'accent';
  size?: 'sm' | 'md' | 'lg';
}) {
  const sizeCls =
    size === 'sm'
      ? 'px-3 py-1.5 text-xs'
      : size === 'lg'
        ? 'px-5 py-2.5 text-sm'
        : 'px-4 py-2 text-xs sm:text-sm';

  const variantCls =
    variant === 'primary'
      ? 'bg-gradient-to-r from-[#246BFD] to-[#19D5E8] hover:brightness-105 text-white shadow-xs'
      : variant === 'accent'
        ? 'bg-gradient-to-r from-[#7957FF] to-[#246BFD] hover:brightness-105 text-white shadow-xs'
        : variant === 'danger'
          ? 'bg-[#E5484D] hover:bg-[#D1383D] text-white'
          : variant === 'ghost'
            ? 'text-[#5A6786] dark:text-[#96A7CC] hover:bg-[#EDF1FA] dark:hover:bg-[#15204B]'
            : 'border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] text-[#0B1230] dark:text-[#F1F5FD] hover:bg-[#F5F7FC] dark:hover:bg-[#15204B]';

  return (
    <button
      {...props}
      className={`inline-flex items-center justify-center gap-1.5 font-semibold rounded-lg whitespace-nowrap shrink-0 transition-all disabled:opacity-50 ${sizeCls} ${variantCls} ${className}`}
    >
      {children}
    </button>
  );
}

export function Card({
  className = '',
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={`rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] shadow-xs ${className}`}
    >
      {children}
    </div>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] p-5 flex flex-wrap items-center justify-between gap-4 shadow-xs">
      <div className="min-w-0">
        <h1 className="text-xl sm:text-2xl font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
          {title}
        </h1>
        {subtitle && (
          <p className="mt-1 text-xs sm:text-sm text-[#5A6786] dark:text-[#96A7CC] max-w-3xl">
            {subtitle}
          </p>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2.5 shrink-0">{actions}</div>}
    </div>
  );
}

export function ErrorState({
  title = 'Unable to load workspace data',
  message,
  onRetry,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="rounded-xl border border-[#E5484D]/35 bg-[#E5484D]/8 dark:bg-[#E5484D]/12 p-6 flex flex-wrap items-center justify-between gap-4">
      <div className="flex items-start gap-3">
        <AlertCircle className="w-5 h-5 text-[#E5484D] dark:text-[#F87171] shrink-0 mt-0.5" />
        <div>
          <h3 className="text-sm font-semibold text-[#0B1230] dark:text-[#F1F5FD]">{title}</h3>
          <p className="mt-1 text-xs text-[#E5484D] dark:text-[#F87171]">{message}</p>
        </div>
      </div>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  destructive = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const reduced = useReducedMotion();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onCancel]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-dialog-title"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduced ? 0 : 0.16 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1230]/65 backdrop-blur-[2px] p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) onCancel();
          }}
        >
          <motion.div
            initial={reduced ? { opacity: 1 } : { opacity: 0, scale: 0.96, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 6 }}
            transition={{ duration: reduced ? 0 : 0.18 }}
            className="w-full max-w-md rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] p-6 shadow-2xl"
          >
            <h3
              id="confirm-dialog-title"
              className="text-base font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]"
            >
              {title}
            </h3>
            <p className="mt-2 text-sm text-[#5A6786] dark:text-[#96A7CC] leading-relaxed">
              {description}
            </p>
            <div className="mt-6 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={onCancel}
                className="px-4 py-2 text-sm font-medium rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] text-[#0B1230] dark:text-[#F1F5FD] hover:bg-[#F5F7FC] dark:hover:bg-[#15204B] whitespace-nowrap transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={onConfirm}
                className={`px-4 py-2 text-sm font-semibold rounded-lg text-white whitespace-nowrap transition-all ${
                  destructive
                    ? 'bg-[#E5484D] hover:bg-[#D1383D]'
                    : 'bg-gradient-to-r from-[#246BFD] to-[#19D5E8] hover:brightness-105'
                }`}
              >
                {confirmLabel}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function SlideOverDrawer({
  open,
  title,
  subtitle,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const reduced = useReducedMotion();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduced ? 0 : 0.16 }}
            onClick={onClose}
            className="fixed inset-0 bg-[#0B1230]/55 backdrop-blur-[2px]"
          />
          <motion.aside
            initial={reduced ? { opacity: 1 } : { x: '100%' }}
            animate={{ x: 0 }}
            exit={reduced ? { opacity: 0 } : { x: '100%' }}
            transition={{ duration: reduced ? 0 : 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 w-full max-w-2xl bg-white dark:bg-[#0F1738] border-l border-[#E2E8F4] dark:border-[#1E2A4A] flex flex-col h-full shadow-2xl"
          >
            <div className="px-6 py-4 border-b border-[#E2E8F4] dark:border-[#1E2A4A] flex items-start justify-between gap-4 shrink-0">
              <div className="min-w-0">
                <h2 className="text-xl font-display font-bold text-[#0B1230] dark:text-[#F1F5FD] truncate">
                  {title}
                </h2>
                {subtitle && (
                  <p className="text-xs text-[#5A6786] dark:text-[#96A7CC] mt-0.5 truncate">
                    {subtitle}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={onClose}
                className="p-2 rounded-lg text-[#5A6786] hover:text-[#0B1230] dark:text-[#96A7CC] dark:hover:text-white hover:bg-[#F5F7FC] dark:hover:bg-[#15204B] shrink-0"
                aria-label="Close detail panel"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-6">{children}</div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  actionLabel,
  onAction,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="border border-[#E2E8F4] dark:border-[#1E2A4A] rounded-xl bg-white dark:bg-[#0F1738] p-10 text-center">
      <div className="mx-auto w-12 h-12 rounded-xl bg-[#246BFD]/10 dark:bg-[#246BFD]/20 border border-[#246BFD]/20 dark:border-[#246BFD]/30 flex items-center justify-center text-[#246BFD] dark:text-[#19D5E8]">
        <Icon className="w-5 h-5" />
      </div>
      <h3 className="mt-4 text-base font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
        {title}
      </h3>
      <p className="mt-1.5 text-sm text-[#5A6786] dark:text-[#96A7CC] max-w-md mx-auto">
        {description}
      </p>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="mt-5 px-4 py-2 text-sm font-semibold rounded-lg bg-gradient-to-r from-[#246BFD] to-[#19D5E8] hover:brightness-105 text-white whitespace-nowrap transition-all shadow-xs"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

export function TableSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="border border-[#E2E8F4] dark:border-[#1E2A4A] rounded-xl bg-white dark:bg-[#0F1738] divide-y divide-[#E2E8F4] dark:divide-[#1E2A4A] animate-pulse">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="px-5 py-4 flex items-center justify-between gap-4">
          <div className="h-4 w-48 bg-[#E2E8F4] dark:bg-[#1E2A4A] rounded" />
          <div className="h-4 w-28 bg-[#EDF1FA] dark:bg-[#15204B] rounded" />
          <div className="h-4 w-20 bg-[#EDF1FA] dark:bg-[#15204B] rounded" />
        </div>
      ))}
    </div>
  );
}

export function SeverityText({ severity }: { severity: RiskSeverity }) {
  const styles: Record<RiskSeverity, { cls: string; Icon: React.ComponentType<{ className?: string }> }> = {
    CRITICAL: { cls: 'text-[#E5484D] dark:text-[#F87171] font-semibold', Icon: ShieldAlert },
    HIGH: { cls: 'text-[#F97316] dark:text-[#FB923C] font-semibold', Icon: AlertTriangle },
    MEDIUM: { cls: 'text-[#C4820A] dark:text-[#FBBF24] font-semibold', Icon: AlertCircle },
    LOW: { cls: 'text-[#13A878] dark:text-[#34D399] font-medium', Icon: CheckCircle2 },
    INFORMATIONAL: { cls: 'text-[#3B82F6] dark:text-[#60A5FA] font-medium', Icon: Info },
  };
  const { cls, Icon } = styles[severity];
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-mono tracking-wide whitespace-nowrap ${cls}`}>
      <Icon className="w-3.5 h-3.5 shrink-0" />
      <span>{severity}</span>
    </span>
  );
}

export function VerificationText({ status }: { status: VerificationStatus }) {
  const styles: Record<VerificationStatus, { cls: string; Icon: React.ComponentType<{ className?: string }> }> = {
    FULL_AGREEMENT: { cls: 'text-[#13A878] dark:text-[#34D399]', Icon: ShieldCheck },
    PARTIAL_AGREEMENT: { cls: 'text-[#C4820A] dark:text-[#FBBF24]', Icon: AlertCircle },
    DISAGREEMENT: { cls: 'text-[#E5484D] dark:text-[#F87171]', Icon: ShieldAlert },
    EVIDENCE_MISMATCH: { cls: 'text-[#F97316] dark:text-[#FB923C]', Icon: AlertTriangle },
    UNVERIFIABLE: { cls: 'text-[#5A6786] dark:text-[#96A7CC]', Icon: HelpCircle },
    UNVERIFIED_UNIQUE: { cls: 'text-[#7957FF] dark:text-[#A78BFA]', Icon: Info },
    UNSUPPORTED: { cls: 'text-[#E5484D] dark:text-[#F87171]', Icon: AlertTriangle },
    PRIMARY_ONLY: { cls: 'text-[#246BFD] dark:text-[#19D5E8]', Icon: Info },
  };
  const { cls, Icon } = styles[status];
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-mono whitespace-nowrap ${cls}`}>
      <Icon className="w-3.5 h-3.5 shrink-0" />
      <span>{status.replace(/_/g, ' ')}</span>
    </span>
  );
}

export function RiskBandBadge({ band }: { band: string | null | undefined }) {
  if (!band) {
    return <span className="text-xs text-[#5A6786] dark:text-[#96A7CC]">Not analyzed</span>;
  }
  const normalized = band.toUpperCase();
  if (normalized === 'NOT_EVALUATED' || normalized === 'NOT EVALUATED' || normalized === 'UNAVAILABLE') {
    return (
      <span className="text-xs font-mono font-semibold text-[#5A6786] dark:text-[#96A7CC] whitespace-nowrap">
        NOT EVALUATED
      </span>
    );
  }
  if (normalized === 'CRITICAL' || normalized.includes('CRITICAL')) {
    return <SeverityText severity="CRITICAL" />;
  }
  if (normalized === 'HIGH') return <SeverityText severity="HIGH" />;
  if (normalized === 'MEDIUM') return <SeverityText severity="MEDIUM" />;
  if (normalized === 'LOW') return <SeverityText severity="LOW" />;
  return (
    <span className="text-xs font-mono text-[#5A6786] dark:text-[#96A7CC] whitespace-nowrap">
      {normalized.replace(/_/g, ' ')}
    </span>
  );
}
