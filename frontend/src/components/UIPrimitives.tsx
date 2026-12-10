import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useTranslation } from 'react-i18next';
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
import { isRtlLanguage } from '../../../shared/languages.ts';
import { translateSeverity, translateVerificationStatus } from '../i18n/formatters.ts';

interface ToastItem {
  id: string;
  type: 'success' | 'error' | 'info' | 'warning';
  message: string;
}

const ToastContext = createContext<{
  pushToast: (type: ToastItem['type'], message: string) => void;
} | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const { t: tr } = useTranslation();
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
        className="fixed bottom-4 end-4 z-[60] flex flex-col gap-2 max-w-sm w-full pointer-events-none px-4 sm:px-0"
      >
        <AnimatePresence initial={false}>
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              initial={reduced ? { opacity: 1 } : { opacity: 0, y: 14, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={reduced ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.98 }}
              transition={{ duration: 0.18 }}
              className="pointer-events-auto flex items-start gap-3 p-3.5 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] text-[var(--cg-fg)] shadow-lg text-sm"
            >
              {t.type === 'success' && (
                <CheckCircle2 className="w-4 h-4 text-[var(--cg-lo)] shrink-0 mt-0.5" />
              )}
              {t.type === 'error' && (
                <AlertCircle className="w-4 h-4 text-[var(--cg-hi)] shrink-0 mt-0.5" />
              )}
              {t.type === 'warning' && (
                <AlertTriangle className="w-4 h-4 text-[var(--cg-md)] shrink-0 mt-0.5" />
              )}
              {t.type === 'info' && (
                <Info className="w-4 h-4 text-[var(--cg-ac)] shrink-0 mt-0.5" />
              )}
              <span className="flex-1 leading-snug text-xs sm:text-sm">{t.message}</span>
              <button
                type="button"
                onClick={() => setToasts((prev) => prev.filter((item) => item.id !== t.id))}
                className="text-[var(--cg-mu)] hover:text-[var(--cg-fg)] p-0.5 rounded"
                aria-label={tr('common.dismissNotification')}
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
    variant === 'primary' || variant === 'accent'
      ? 'bg-[var(--cg-ac)] hover:brightness-105 text-[var(--cg-acfg)]'
      : variant === 'danger'
        ? 'bg-[var(--cg-hib)] border border-[var(--cg-hi)]/40 text-[var(--cg-hi)] hover:brightness-110'
        : variant === 'ghost'
          ? 'text-[var(--cg-mu)] hover:text-[var(--cg-fg)] hover:bg-[var(--cg-bg)]'
          : 'border border-[var(--cg-bd)] bg-[var(--cg-bg2)] text-[var(--cg-fg)] hover:border-[var(--cg-ac)]/60';

  return (
    <button
      {...props}
      className={`inline-flex items-center justify-center gap-1.5 font-semibold rounded-[var(--cg-radius)] whitespace-nowrap shrink-0 transition-colors disabled:opacity-50 ${sizeCls} ${variantCls} ${className}`}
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
      className={`rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] ${className}`}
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
    <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-5 flex flex-wrap items-center justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-xl sm:text-2xl font-display font-semibold text-[var(--cg-fg)]">
          {title}
        </h1>
        {subtitle && (
          <p className="mt-1 text-xs sm:text-sm text-[var(--cg-mu)] max-w-3xl">
            {subtitle}
          </p>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2.5 shrink-0">{actions}</div>}
    </div>
  );
}

export function ErrorState({
  title,
  message,
  onRetry,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="rounded-[var(--cg-radius)] border border-[var(--cg-hi)]/40 bg-[var(--cg-hib)] p-6 flex flex-wrap items-center justify-between gap-4">
      <div className="flex items-start gap-3">
        <AlertCircle className="w-5 h-5 text-[var(--cg-hi)] shrink-0 mt-0.5" />
        <div>
          <h3 className="text-sm font-semibold text-[var(--cg-fg)]">
            {title || t('common.errorTitle')}
          </h3>
          <p className="mt-1 text-xs text-[var(--cg-hi)]">{message}</p>
        </div>
      </div>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          {t('common.retry')}
        </Button>
      )}
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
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
  const { t } = useTranslation();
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-[2px] p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) onCancel();
          }}
        >
          <motion.div
            initial={reduced ? { opacity: 1 } : { opacity: 0, scale: 0.96, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 6 }}
            transition={{ duration: reduced ? 0 : 0.18 }}
            className="w-full max-w-md rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-6 shadow-2xl"
          >
            <h3
              id="confirm-dialog-title"
              className="text-base font-display font-semibold text-[var(--cg-fg)]"
            >
              {title}
            </h3>
            <p className="mt-2 text-sm text-[var(--cg-mu)] leading-relaxed">
              {description}
            </p>
            <div className="mt-6 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={onCancel}
                className="px-4 py-2 text-sm font-medium rounded-[var(--cg-radius)] border border-[var(--cg-bd)] text-[var(--cg-fg)] hover:bg-[var(--cg-bg)] whitespace-nowrap transition-colors"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                onClick={onConfirm}
                className={`px-4 py-2 text-sm font-semibold rounded-[var(--cg-radius)] whitespace-nowrap transition-colors ${
                  destructive
                    ? 'bg-[var(--cg-hi)] text-[#1A1710] hover:brightness-105'
                    : 'bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105'
                }`}
              >
                {confirmLabel || t('common.confirm')}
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
  const { t, i18n } = useTranslation();
  const isRtl = isRtlLanguage(i18n.language);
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
            className="fixed inset-0 bg-black/65 backdrop-blur-[2px]"
          />
          <motion.aside
            initial={reduced ? { opacity: 1 } : { x: isRtl ? '-100%' : '100%' }}
            animate={{ x: 0 }}
            exit={reduced ? { opacity: 0 } : { x: isRtl ? '-100%' : '100%' }}
            transition={{ duration: reduced ? 0 : 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 w-full max-w-2xl bg-[var(--cg-bg2)] border-s border-[var(--cg-bd)] flex flex-col h-full shadow-2xl"
          >
            <div className="px-6 py-4 border-b border-[var(--cg-bd)] flex items-start justify-between gap-4 shrink-0">
              <div className="min-w-0">
                <h2 className="text-xl font-display font-semibold text-[var(--cg-fg)] truncate">
                  {title}
                </h2>
                {subtitle && (
                  <p className="text-xs text-[var(--cg-mu)] mt-0.5 truncate">
                    {subtitle}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={onClose}
                className="p-2 rounded-[var(--cg-radius)] text-[var(--cg-mu)] hover:text-[var(--cg-fg)] hover:bg-[var(--cg-bg)] shrink-0"
                aria-label={t('common.close')}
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
    <div className="border border-[var(--cg-bd)] rounded-[var(--cg-radius)] bg-[var(--cg-bg2)] p-10 text-center">
      <div className="mx-auto w-11 h-11 rounded-[var(--cg-radius)] bg-[var(--cg-bg)] border border-[var(--cg-bd)] flex items-center justify-center text-[var(--cg-ac)]">
        <Icon className="w-5 h-5" />
      </div>
      <h3 className="mt-4 text-base font-display font-semibold text-[var(--cg-fg)]">
        {title}
      </h3>
      <p className="mt-1.5 text-sm text-[var(--cg-mu)] max-w-md mx-auto">
        {description}
      </p>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="mt-5 px-4 py-2 text-sm font-semibold rounded-[var(--cg-radius)] bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 whitespace-nowrap transition-colors"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

export function TableSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="border border-[var(--cg-bd)] rounded-[var(--cg-radius)] bg-[var(--cg-bg2)] divide-y divide-[var(--cg-bd)] animate-pulse">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="px-5 py-4 flex items-center justify-between gap-4">
          <div className="h-4 w-48 bg-[var(--cg-bd)] rounded" />
          <div className="h-4 w-28 bg-[var(--cg-bg)] rounded" />
          <div className="h-4 w-20 bg-[var(--cg-bg)] rounded" />
        </div>
      ))}
    </div>
  );
}

export function SeverityText({ severity }: { severity: RiskSeverity }) {
  const { t } = useTranslation();
  const styles: Record<RiskSeverity, { cls: string; Icon: React.ComponentType<{ className?: string }> }> = {
    CRITICAL: { cls: 'text-[var(--cg-hi)] font-semibold', Icon: ShieldAlert },
    HIGH: { cls: 'text-[var(--cg-hi)] font-semibold', Icon: AlertTriangle },
    MEDIUM: { cls: 'text-[var(--cg-md)] font-semibold', Icon: AlertCircle },
    LOW: { cls: 'text-[var(--cg-lo)] font-medium', Icon: CheckCircle2 },
    INFORMATIONAL: { cls: 'text-[var(--cg-mu)] font-medium', Icon: Info },
  };
  const { cls, Icon } = styles[severity];
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-mono tracking-wide whitespace-nowrap ${cls}`}>
      <Icon className="w-3.5 h-3.5 shrink-0" />
      <span>{translateSeverity(severity, t)}</span>
    </span>
  );
}

export function VerificationText({ status }: { status: VerificationStatus }) {
  const { t } = useTranslation();
  const styles: Record<VerificationStatus, { cls: string; Icon: React.ComponentType<{ className?: string }> }> = {
    FULL_AGREEMENT: { cls: 'text-[var(--cg-lo)]', Icon: ShieldCheck },
    PARTIAL_AGREEMENT: { cls: 'text-[var(--cg-md)]', Icon: AlertCircle },
    DISAGREEMENT: { cls: 'text-[var(--cg-hi)]', Icon: ShieldAlert },
    EVIDENCE_MISMATCH: { cls: 'text-[var(--cg-hi)]', Icon: AlertTriangle },
    UNVERIFIABLE: { cls: 'text-[var(--cg-mu)]', Icon: HelpCircle },
    UNVERIFIED_UNIQUE: { cls: 'text-[var(--cg-ac)]', Icon: Info },
    UNSUPPORTED: { cls: 'text-[var(--cg-hi)]', Icon: AlertTriangle },
    PRIMARY_ONLY: { cls: 'text-[var(--cg-ac)]', Icon: Info },
  };
  const { cls, Icon } = styles[status];
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-mono whitespace-nowrap ${cls}`}>
      <Icon className="w-3.5 h-3.5 shrink-0" />
      <span>{translateVerificationStatus(status, t)}</span>
    </span>
  );
}

export function RiskBandBadge({ band }: { band: string | null | undefined }) {
  const { t } = useTranslation();
  if (!band) {
    return <span className="text-xs text-[var(--cg-mu)]">{t('severities.UNSCORED')}</span>;
  }
  const normalized = band.toUpperCase();
  if (normalized === 'NOT_EVALUATED' || normalized === 'NOT EVALUATED' || normalized === 'UNAVAILABLE') {
    return (
      <span className="text-xs font-mono font-semibold text-[var(--cg-mu)] whitespace-nowrap">
        {t('severities.UNSCORED')}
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
    <span className="text-xs font-mono text-[var(--cg-mu)] whitespace-nowrap">
      {translateSeverity(normalized, t)}
    </span>
  );
}
