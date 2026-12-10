import type { TFunction } from 'i18next';
import { ApiError } from '../services/api.ts';

const INTL_LOCALE_MAP: Record<string, string> = {
  en: 'en-US',
  es: 'es-ES',
  fr: 'fr-FR',
  de: 'de-DE',
  ar: 'ar-AE',
  zh: 'zh-CN',
  ja: 'ja-JP',
  hi: 'hi-IN',
  te: 'te-IN',
  ta: 'ta-IN',
  kn: 'kn-IN',
  ml: 'ml-IN',
  bn: 'bn-IN',
  mr: 'mr-IN',
  pa: 'pa-IN',
};

export function getIntlLocale(language?: string | null): string {
  if (!language) return 'en-US';
  const base = language.split('-')[0].toLowerCase();
  return INTL_LOCALE_MAP[base] || language;
}

export function formatDate(
  value: string | number | Date | null | undefined,
  language?: string | null,
  options?: Intl.DateTimeFormatOptions
): string {
  if (value === null || value === undefined || value === '') return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  try {
    return new Intl.DateTimeFormat(getIntlLocale(language), {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      ...options,
    }).format(date);
  } catch {
    return date.toLocaleDateString();
  }
}

export function formatDateTime(
  value: string | number | Date | null | undefined,
  language?: string | null,
  options?: Intl.DateTimeFormatOptions
): string {
  if (value === null || value === undefined || value === '') return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  try {
    return new Intl.DateTimeFormat(getIntlLocale(language), {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      ...options,
    }).format(date);
  } catch {
    return date.toLocaleString();
  }
}

export function formatTime(
  value: string | number | Date | null | undefined,
  language?: string | null
): string {
  if (value === null || value === undefined || value === '') return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  try {
    return new Intl.DateTimeFormat(getIntlLocale(language), {
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  } catch {
    return date.toLocaleTimeString();
  }
}

export function formatNumber(
  value: number | null | undefined,
  language?: string | null,
  options?: Intl.NumberFormatOptions
): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  try {
    return new Intl.NumberFormat(getIntlLocale(language), options).format(value);
  } catch {
    return value.toLocaleString();
  }
}

export function formatCurrency(
  value: number | null | undefined,
  language?: string | null,
  currency = 'USD',
  maximumFractionDigits = 4
): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  try {
    return new Intl.NumberFormat(getIntlLocale(language), {
      style: 'currency',
      currency,
      minimumFractionDigits: Math.min(2, maximumFractionDigits),
      maximumFractionDigits,
    }).format(value);
  } catch {
    return `$${value.toFixed(Math.min(4, maximumFractionDigits))}`;
  }
}

export function translateStatus(status: string | null | undefined, t: TFunction): string {
  if (!status) return t('common.unknown');
  const norm = status.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
  const translated = t(`statuses.${norm}`, { defaultValue: '' });
  return translated || status.replace(/_/g, ' ');
}

export function translateSeverity(severity: string | null | undefined, t: TFunction): string {
  if (!severity) return t('severities.UNSCORED');
  const norm = severity.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
  const translated = t(`severities.${norm}`, { defaultValue: '' });
  return translated || severity.replace(/_/g, ' ');
}

export function translateVerificationStatus(status: string | null | undefined, t: TFunction): string {
  if (!status) return t('verificationStatuses.UNVERIFIED');
  const norm = status.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
  const translated = t(`verificationStatuses.${norm}`, { defaultValue: '' });
  return translated || status.replace(/_/g, ' ');
}

export function translateRole(role: string | null | undefined, t: TFunction): string {
  if (!role) return t('common.unknown');
  const norm = role.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
  const translated = t(`roles.${norm}`, { defaultValue: '' });
  return translated || role.replace(/_/g, ' ');
}

export function translateApiError(
  err: unknown,
  t: TFunction,
  fallbackKey = 'errors.GENERIC'
): string {
  const errObj = err as { code?: string; errorCode?: string; data?: { errorCode?: string; code?: string }; message?: string };
  const rawCode =
    err instanceof ApiError
      ? err.code
      : errObj?.code || errObj?.errorCode || errObj?.data?.errorCode || errObj?.data?.code;

  if (rawCode && typeof rawCode === 'string') {
    const key = `errors.${rawCode.toUpperCase()}`;
    const localized = t(key, { defaultValue: '' });
    if (localized) return localized;
  }

  if (err instanceof Error && err.message) {
    return err.message;
  }

  return t(fallbackKey);
}
