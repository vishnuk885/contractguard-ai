import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  Cpu,
  CreditCard,
  Download,
  Globe2,
  KeyRound,
  Monitor,
  Palette,
  Save,
  Shield,
  Sliders,
  Trash2,
} from 'lucide-react';
import { SUPPORTED_LANGUAGES, getLanguageDefinition } from '../../../shared/languages.ts';
import { hasPermission, toCanonicalRole } from '../../../shared/rbac.ts';
import {
  LoginHistoryRecord,
  SelectionMode,
  SupportedLanguageCode,
  UserEntitlements,
  UserSessionRecord,
} from '../../../shared/types.ts';
import { ConfirmDialog, PageHeader, useToast } from '../components/UIPrimitives.tsx';
import { useAuth } from '../contexts/AuthContext.tsx';
import {
  AccentColor,
  AppearanceDensity,
  FontSizeScale,
  ThemeMode,
  useTheme,
} from '../contexts/ThemeContext.tsx';
import { applyDocumentLocale } from '../i18n/index.ts';
import {
  formatDateTime,
  formatNumber,
  translateApiError,
  translateRole,
  translateStatus,
} from '../i18n/formatters.ts';
import {
  apiRequest,
  downloadAuthenticatedFile,
  resendVerification,
  verifyEmail,
} from '../services/api.ts';

type SettingsTab = 'profile' | 'languages' | 'appearance' | 'ai' | 'sessions' | 'privacy';

export function SettingsPage() {
  const { t, i18n } = useTranslation();
  const { user, setUser, logout } = useAuth();
  const { theme, setTheme, density, setDensity, fontSize, setFontSize, accentColor, setAccentColor } =
    useTheme();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState<SettingsTab>('profile');

  const [name, setName] = useState(user?.name || '');
  const [themePreference, setThemePreference] = useState<ThemeMode>(user?.themePreference || theme);
  const [uiLanguage, setUiLanguage] = useState<SupportedLanguageCode>(user?.uiLanguage || 'en');
  const [contractAnalysisLanguage, setContractAnalysisLanguage] = useState<'auto' | SupportedLanguageCode>(
    user?.contractAnalysisLanguage || 'auto'
  );
  const [assistantResponseLanguage, setAssistantResponseLanguage] = useState<'auto' | SupportedLanguageCode>(
    user?.assistantResponseLanguage || 'auto'
  );

  const [appearanceDensity, setAppearanceDensity] = useState<AppearanceDensity>(
    user?.appearanceDensity || density
  );
  const [fontScale, setFontScale] = useState<FontSizeScale>(user?.fontSize || fontSize);
  const [accent, setAccent] = useState<AccentColor>(user?.accentColor || accentColor);

  const [notificationsEnabled, setNotificationsEnabled] = useState(user?.notificationsEnabled ?? true);
  const [defaultAiMode, setDefaultAiMode] = useState<SelectionMode>(user?.defaultAiMode || 'auto');
  const [monthlyBudgetUsd, setMonthlyBudgetUsd] = useState<number>(user?.monthlyBudgetUsd ?? 50);
  const [systemMonthlyBudgetUsd, setSystemMonthlyBudgetUsd] = useState<number>(50);
  const [fallbackEnabled, setFallbackEnabled] = useState<boolean>(true);
  const [aiDetailLevel, setAiDetailLevel] = useState<'concise' | 'standard' | 'comprehensive'>(
    user?.aiDetailLevel || 'standard'
  );
  const [analysisDepth, setAnalysisDepth] = useState<'fast' | 'balanced' | 'deep'>(
    user?.analysisDepth || 'balanced'
  );
  const [autoVerification, setAutoVerification] = useState<boolean>(user?.autoVerification ?? true);
  const [retentionDays, setRetentionDays] = useState<number>(user?.retentionDays ?? 365);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [verificationToken, setVerificationToken] = useState('');
  const [verifyingEmail, setVerifyingEmail] = useState(false);
  const [resendingVerification, setResendingVerification] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);

  const { data: settingsData } = useQuery({
    queryKey: ['settings'],
    queryFn: () =>
      apiRequest<{
        systemConfig: { monthlyBudgetUsd: number; fallbackEnabled: boolean };
        promptRegistryCount: number;
      }>('/settings'),
  });

  const { data: billingData } = useQuery({
    queryKey: ['billing-status'],
    queryFn: () => apiRequest<{ entitlements: UserEntitlements }>('/billing/status'),
  });

  const { data: sessionsData } = useQuery({
    queryKey: ['auth-sessions'],
    enabled: activeTab === 'sessions',
    queryFn: () =>
      apiRequest<{ sessions: Array<UserSessionRecord & { isCurrent?: boolean }> }>('/auth/sessions'),
  });

  const { data: loginHistoryData } = useQuery({
    queryKey: ['auth-login-history'],
    enabled: activeTab === 'sessions',
    queryFn: () => apiRequest<{ loginHistory: LoginHistoryRecord[] }>('/auth/login-history'),
  });

  useEffect(() => {
    if (settingsData?.systemConfig) {
      setSystemMonthlyBudgetUsd(settingsData.systemConfig.monthlyBudgetUsd);
      setFallbackEnabled(settingsData.systemConfig.fallbackEnabled);
    }
  }, [settingsData]);

  useEffect(() => {
    if (user) {
      setName(user.name);
      setThemePreference(user.themePreference);
      setUiLanguage(user.uiLanguage || 'en');
      setContractAnalysisLanguage(user.contractAnalysisLanguage || 'auto');
      setAssistantResponseLanguage(user.assistantResponseLanguage || 'auto');
      setAppearanceDensity(user.appearanceDensity || 'comfortable');
      setFontScale(user.fontSize || 'md');
      setAccent(user.accentColor || 'teal');
      setNotificationsEnabled(user.notificationsEnabled);
      setDefaultAiMode(user.defaultAiMode);
      setMonthlyBudgetUsd(user.monthlyBudgetUsd);
      setAiDetailLevel(user.aiDetailLevel || 'standard');
      setAnalysisDepth(user.analysisDepth || 'balanced');
      setAutoVerification(user.autoVerification ?? true);
      setRetentionDays(user.retentionDays ?? 365);
    }
  }, [user]);

  const canManageSystem =
    hasPermission(user?.role, 'admin:system') ||
    toCanonicalRole(user?.role) === 'ORG_ADMIN';

  const saveGeneralSettings = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!user) return;
    setSaving(true);
    try {
      const settingsBody: Record<string, unknown> = {
        name,
        themePreference,
        notificationsEnabled,
        defaultAiMode,
        monthlyBudgetUsd: Number(monthlyBudgetUsd),
      };
      if (canManageSystem) {
        settingsBody.systemMonthlyBudgetUsd = Number(systemMonthlyBudgetUsd);
        settingsBody.fallbackEnabled = fallbackEnabled;
      }
      const res = await apiRequest<{ user: any }>('/settings', {
        method: 'PUT',
        body: JSON.stringify(settingsBody),
      });
      const patchRes = await apiRequest<{ user: any }>(`/users/${user.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          appearanceDensity,
          fontSize: fontScale,
          accentColor: accent,
          aiDetailLevel,
          analysisDepth,
          autoVerification,
          retentionDays: Number(retentionDays),
        }),
      });
      setUser(patchRes.user || res.user);
      setTheme(themePreference);
      setDensity(appearanceDensity);
      setFontSize(fontScale);
      setAccentColor(accent);
      pushToast('success', t('settings.settingsSavedToast'));
    } catch (err) {
      pushToast('error', translateApiError(err, t, 'settings.settingsSaveFailedToast'));
    } finally {
      setSaving(false);
    }
  };

  const saveLanguages = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiRequest<{ user: any }>('/language/preferences', {
        method: 'PUT',
        body: JSON.stringify({
          uiLanguage,
          contractAnalysisLanguage,
          assistantResponseLanguage,
        }),
      });
      setUser(res.user);
      window.localStorage.setItem('cg_ui_language', uiLanguage);
      applyDocumentLocale(uiLanguage);
      pushToast('success', t('settings.preferencesSaved'));
    } catch (err) {
      pushToast('error', translateApiError(err, t, 'settings.langUpdateFailedToast'));
    } finally {
      setSaving(false);
    }
  };

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    try {
      await apiRequest(`/users/${user.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      pushToast('success', t('settings.passwordUpdated'));
    } catch (err) {
      pushToast('error', translateApiError(err, t, 'settings.passwordFailedToast'));
    }
  };

  const revokeSession = async (sessionId: string) => {
    try {
      await apiRequest(`/auth/sessions/${sessionId}`, { method: 'DELETE' });
      await queryClient.invalidateQueries({ queryKey: ['auth-sessions'] });
      pushToast('info', t('settings.sessionRevoked'));
    } catch (err) {
      pushToast('error', translateApiError(err, t, 'settings.revokeFailedToast'));
    }
  };

  const handleDeleteAccount = async () => {
    try {
      await apiRequest('/settings/account', {
        method: 'DELETE',
        body: JSON.stringify({ confirmed: true }),
      });
      setDeleteConfirmOpen(false);
      await logout();
      pushToast('info', t('settings.accountDeletedToast'));
    } catch (err) {
      pushToast('error', translateApiError(err, t, 'settings.deleteFailedToast'));
    }
  };

  const handleResendVerification = async () => {
    setResendingVerification(true);
    try {
      const res = await resendVerification({ email: user?.email });
      if (res.testVerificationToken) {
        setVerificationToken(res.testVerificationToken);
      }
      pushToast('success', t('settings.verificationResentToast'));
    } catch (err) {
      pushToast('error', translateApiError(err, t, 'settings.verificationFailedToast'));
    } finally {
      setResendingVerification(false);
    }
  };

  const handleVerifyEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verificationToken.trim()) return;
    setVerifyingEmail(true);
    try {
      const res = await verifyEmail({ email: user?.email, token: verificationToken.trim() });
      if (res.user) {
        setUser(res.user);
      }
      setVerificationToken('');
      pushToast('success', t('settings.emailVerifiedToast'));
    } catch (err) {
      pushToast('error', translateApiError(err, t, 'settings.verificationFailedToast'));
    } finally {
      setVerifyingEmail(false);
    }
  };

  const uiLangDef = getLanguageDefinition(uiLanguage);
  const analysisLangDef =
    contractAnalysisLanguage === 'auto' ? null : getLanguageDefinition(contractAnalysisLanguage);

  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader title={t('settings.title')} subtitle={t('settings.subtitle')} />

      {/* Settings Sub-Navigation */}
      <div className="flex flex-wrap items-center gap-1.5 p-1.5 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] shadow-xs">
        {(
          [
            { id: 'profile', label: t('settings.tabs.profile'), icon: Sliders },
            { id: 'languages', label: t('settings.tabs.languages'), icon: Globe2 },
            { id: 'appearance', label: t('settings.tabs.appearance'), icon: Palette },
            { id: 'ai', label: t('settings.tabs.ai'), icon: Cpu },
            { id: 'sessions', label: t('settings.tabs.sessions'), icon: Monitor },
            { id: 'privacy', label: t('settings.tabs.privacy'), icon: Shield },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
 activeTab === tab.id
 ? 'bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50 shadow-xs'
 : 'text-[var(--cg-mu)] hover:bg-[var(--cg-bg)]'
 }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: PROFILE & SECURITY */}
      {activeTab === 'profile' && (
        <div className="space-y-6">
          <form
            onSubmit={saveGeneralSettings}
            className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-6 space-y-5 shadow-xs"
          >
            <div className="flex items-center gap-2">
              <Sliders className="w-4 h-4 text-[var(--cg-ac)]" />
              <h2 className="text-sm font-display font-bold text-[var(--cg-fg)]">
                {t('settings.profileIdentityTitle')}
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-[var(--cg-mu)] mb-1.5">
                  {t('settings.nameLabel')}
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[var(--cg-mu)] mb-1.5">
                  {t('settings.roleOrgLabel')}
                </label>
                <div className="px-3 py-2 text-sm rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-doc)] font-mono text-xs text-[var(--cg-mu)]">
                  {translateRole(user?.canonicalRole || user?.role, t)} ·{' '}
                  {user?.organizationName || user?.organizationId || t('settings.defaultOrgFallback')}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[var(--cg-mu)] mb-1.5">
                  {t('settings.emailLabel')}
                </label>
                <div className="px-3 py-2 rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-doc)] flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-mono text-[var(--cg-fg)] truncate">
                    {user?.email || '—'}
                  </span>
                  <span
                    className={`font-mono font-semibold whitespace-nowrap ${
 user?.emailVerified
 ? 'text-[var(--cg-lo)]'
 : 'text-[var(--cg-md)]'
 }`}
                  >
                    {user?.emailVerified ? t('statuses.VERIFIED') : t('statuses.UNVERIFIED')}
                  </span>
                </div>
                {user?.emailVerificationSentAt && !user?.emailVerified && (
                  <p className="mt-1 text-[11px] font-mono text-[var(--cg-mu)] tabular-nums">
                    {t('settings.verificationSentAtLabel', {
                      date: formatDateTime(user.emailVerificationSentAt, i18n.language),
                    })}
                  </p>
                )}
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50 whitespace-nowrap"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{saving ? t('common.saving') : t('settings.savePreferences')}</span>
              </button>
            </div>
          </form>

          {!user?.emailVerified && (
            <form
              onSubmit={handleVerifyEmail}
              className="rounded-[var(--cg-radius)] border border-[var(--cg-md)]/45 bg-[var(--cg-mdb)] p-6 space-y-3 shadow-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-display font-bold text-[var(--cg-fg)]">
                    {t('settings.verifyEmailTitle')}
                  </h2>
                  <p className="text-xs text-[var(--cg-mu)] mt-0.5">
                    {t('settings.verifyEmailDesc')}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={resendingVerification}
                  onClick={handleResendVerification}
                  className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg2)] hover:bg-[var(--cg-bg)] whitespace-nowrap disabled:opacity-50"
                >
                  {resendingVerification ? t('auth.pleaseWait') : t('settings.resendVerificationBtn')}
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={verificationToken}
                  onChange={(e) => setVerificationToken(e.target.value)}
                  placeholder={t('auth.verificationTokenPlaceholder')}
                  className="flex-1 min-w-[220px] px-3 py-2 text-xs font-mono rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg2)] text-[var(--cg-fg)]"
                />
                <button
                  type="submit"
                  disabled={verifyingEmail || !verificationToken.trim()}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50 whitespace-nowrap"
                >
                  {verifyingEmail ? t('auth.pleaseWait') : t('settings.verifyEmailBtn')}
                </button>
              </div>
            </form>
          )}

          {billingData?.entitlements && (
            <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-6 flex flex-wrap items-center justify-between gap-4 shadow-xs">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <CreditCard className="w-4 h-4 text-[var(--cg-lo)]" />
                  <h2 className="text-sm font-display font-bold text-[var(--cg-fg)]">
                    {t('billing.currentPlanLabel')}: {billingData.entitlements.planName}
                  </h2>
                </div>
                <p className="text-xs text-[var(--cg-mu)] tabular-nums">
                  {t('billing.quotaDocuments')}: {billingData.entitlements.usage.documentsThisMonth}/
                  {billingData.entitlements.limits.maxDocumentsPerMonth} · {t('billing.quotaAnalyses')}:{' '}
                  {billingData.entitlements.usage.analysesThisMonth}/
                  {billingData.entitlements.limits.maxAnalysesPerMonth} · {t('billing.quotaAssistant')}:{' '}
                  {billingData.entitlements.usage.assistantMessagesThisMonth}/
                  {billingData.entitlements.limits.maxAssistantMessagesPerMonth}
                </p>
              </div>
              <Link
                to="/billing"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <CreditCard className="w-3.5 h-3.5" />
                <span>{t('billing.manageSubscription')}</span>
              </Link>
            </div>
          )}

          <form
            onSubmit={changePassword}
            className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-6 space-y-4 shadow-xs"
          >
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[var(--cg-ac)]" />
              <h2 className="text-sm font-display font-bold text-[var(--cg-fg)]">
                {t('settings.passwordMgmtTitle')}
              </h2>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-[var(--cg-mu)] mb-1.5">
                  {t('settings.currentPasswordLabel')}
                </label>
                <input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--cg-mu)] mb-1.5">
                  {t('settings.newPasswordLabel')}
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)]"
                />
              </div>
            </div>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-semibold rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] hover:bg-[var(--cg-bg)]"
            >
              {t('settings.updatePassword')}
            </button>
          </form>
        </div>
      )}

      {/* TAB 2: 3-LEVEL MULTILINGUAL PREFERENCES */}
      {activeTab === 'languages' && (
        <form
          onSubmit={saveLanguages}
          className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-6 space-y-5 shadow-xs"
        >
          <div className="flex items-center gap-2">
            <Globe2 className="w-4 h-4 text-[var(--cg-lo)]" />
            <h2 className="text-sm font-display font-bold text-[var(--cg-fg)]">
              {t('settings.languagesHeader')}
            </h2>
          </div>

          <div className="space-y-4">
            <div className="p-4 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-doc)] space-y-2">
              <label className="block text-xs font-semibold text-[var(--cg-fg)]">
                1. {t('settings.uiLanguageLabel')}
              </label>
              <p className="text-xs text-[var(--cg-mu)]">{t('settings.uiLanguageHelp')}</p>
              <select
                value={uiLanguage}
                onChange={(e) => {
                  const next = e.target.value as SupportedLanguageCode;
                  setUiLanguage(next);
                  window.localStorage.setItem('cg_ui_language', next);
                  applyDocumentLocale(next);
                }}
                className="w-full sm:max-w-md px-3 py-2 text-sm rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg2)]"
              >
                {SUPPORTED_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.nativeName} — {l.englishName} ({l.direction.toUpperCase()})
                  </option>
                ))}
              </select>
              <div className="text-[11px] font-mono text-[var(--cg-lo)]">
                {t('settings.scriptDirectionLine', {
                  script: uiLangDef.script,
                  direction: uiLangDef.direction.toUpperCase(),
                })}
              </div>
            </div>

            <div className="p-4 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-doc)] space-y-2">
              <label className="block text-xs font-semibold text-[var(--cg-fg)]">
                2. {t('settings.contractLanguageLabel')}
              </label>
              <p className="text-xs text-[var(--cg-mu)]">{t('settings.contractLanguageHelp')}</p>
              <select
                value={contractAnalysisLanguage}
                onChange={(e) =>
                  setContractAnalysisLanguage(e.target.value as 'auto' | SupportedLanguageCode)
                }
                className="w-full sm:max-w-md px-3 py-2 text-sm rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg2)]"
              >
                <option value="auto">{t('settings.autoDetectContractLang')}</option>
                {SUPPORTED_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.nativeName} — {l.englishName}
                  </option>
                ))}
              </select>
              {analysisLangDef && analysisLangDef.capabilities.limitationNote && (
                <p className="text-[11px] text-[var(--cg-md)]">
                  {t('settings.capabilityNote', { note: analysisLangDef.capabilities.limitationNote })}
                </p>
              )}
            </div>

            <div className="p-4 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-doc)] space-y-2">
              <label className="block text-xs font-semibold text-[var(--cg-fg)]">
                3. {t('settings.assistantLanguageLabel')}
              </label>
              <p className="text-xs text-[var(--cg-mu)]">
                {t('settings.assistantLanguageHelp')}
              </p>
              <select
                value={assistantResponseLanguage}
                onChange={(e) =>
                  setAssistantResponseLanguage(e.target.value as 'auto' | SupportedLanguageCode)
                }
                className="w-full sm:max-w-md px-3 py-2 text-sm rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg2)]"
              >
                <option value="auto">{t('settings.autoAssistantLang')}</option>
                {SUPPORTED_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.nativeName} — {l.englishName}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? t('common.saving') : t('settings.savePreferences')}</span>
            </button>
          </div>
        </form>
      )}

      {/* TAB 3: APPEARANCE */}
      {activeTab === 'appearance' && (
        <form
          onSubmit={saveGeneralSettings}
          className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-6 space-y-5 shadow-xs"
        >
          <div className="flex items-center gap-2">
            <Palette className="w-4 h-4 text-[var(--cg-ac)]" />
            <h2 className="text-sm font-display font-bold text-[var(--cg-fg)]">
              {t('settings.appearanceDensityTitle')}
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[var(--cg-mu)] mb-1.5">
                {t('settings.colorThemeLabel')}
              </label>
              <select
                value={themePreference}
                onChange={(e) => {
                  const val = e.target.value as ThemeMode;
                  setThemePreference(val);
                  setTheme(val);
                }}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)]"
              >
                <option value="light">{t('settings.themeLightLabel')}</option>
                <option value="dark">{t('settings.themeDarkLabel')}</option>
                <option value="system">{t('settings.themeSystemLabel')}</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--cg-mu)] mb-1.5">
                {t('settings.appearanceDensityLabel')}
              </label>
              <select
                value={appearanceDensity}
                onChange={(e) => {
                  const val = e.target.value as AppearanceDensity;
                  setAppearanceDensity(val);
                  setDensity(val);
                }}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)]"
              >
                <option value="comfortable">{t('settings.densityComfortable')}</option>
                <option value="compact">{t('settings.densityCompact')}</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--cg-mu)] mb-1.5">
                {t('settings.fontScaleLabel')}
              </label>
              <select
                value={fontScale}
                onChange={(e) => {
                  const val = e.target.value as FontSizeScale;
                  setFontScale(val);
                  setFontSize(val);
                }}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)]"
              >
                <option value="sm">{t('settings.fontSmall')}</option>
                <option value="md">{t('settings.fontStandard')}</option>
                <option value="lg">{t('settings.fontLarge')}</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--cg-mu)] mb-1.5">
                {t('settings.accentPaletteLabel')}
              </label>
              <select
                value={accent}
                onChange={(e) => {
                  const val = e.target.value as AccentColor;
                  setAccent(val);
                  setAccentColor(val);
                }}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)]"
              >
                <option value="teal">{t('settings.accentTeal')}</option>
                <option value="navy">{t('settings.accentNavy')}</option>
                <option value="emerald">{t('settings.accentEmerald')}</option>
                <option value="indigo">{t('settings.accentIndigo')}</option>
              </select>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? t('common.saving') : t('settings.savePreferences')}</span>
            </button>
          </div>
        </form>
      )}

      {/* TAB 4: AI PREFERENCES */}
      {activeTab === 'ai' && (
        <form
          onSubmit={saveGeneralSettings}
          className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-6 space-y-5 shadow-xs"
        >
          <div className="flex items-center gap-2">
            <Cpu className="w-4 h-4 text-[var(--cg-ac)]" />
            <h2 className="text-sm font-display font-bold text-[var(--cg-fg)]">
              {t('settings.aiRoutingPrefsTitle')}
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[var(--cg-mu)] mb-1.5">
                {t('settings.defaultAiModeLabel')}
              </label>
              <select
                value={defaultAiMode}
                onChange={(e) => setDefaultAiMode(e.target.value as SelectionMode)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)]"
              >
                <option value="auto">{t('settings.modeAutoOption')}</option>
                <option value="manual">{t('settings.modeManualOption')}</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--cg-mu)] mb-1.5">
                {t('settings.detailLevelLabel')}
              </label>
              <select
                value={aiDetailLevel}
                onChange={(e) => setAiDetailLevel(e.target.value as any)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)]"
              >
                <option value="concise">{t('settings.detailConcise')}</option>
                <option value="standard">{t('settings.detailStandard')}</option>
                <option value="comprehensive">{t('settings.detailComprehensive')}</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--cg-mu)] mb-1.5">
                {t('settings.analysisDepthLabel')}
              </label>
              <select
                value={analysisDepth}
                onChange={(e) => setAnalysisDepth(e.target.value as any)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)]"
              >
                <option value="fast">{t('settings.depthFast')}</option>
                <option value="balanced">{t('settings.depthBalanced')}</option>
                <option value="deep">{t('settings.depthDeep')}</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--cg-mu)] mb-1.5">
                {t('settings.monthlyBudgetLabel')}
              </label>
              <input
                type="number"
                step="1"
                min="0"
                value={monthlyBudgetUsd}
                onChange={(e) => setMonthlyBudgetUsd(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] font-mono tabular-nums"
              />
            </div>

            {canManageSystem && (
              <div>
                <label className="block text-xs font-medium text-[var(--cg-mu)] mb-1.5">
                  {t('settings.workspaceBudgetLabel')}
                </label>
                <input
                  type="number"
                  step="1"
                  min="0"
                  value={systemMonthlyBudgetUsd}
                  onChange={(e) => setSystemMonthlyBudgetUsd(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] font-mono tabular-nums"
                />
              </div>
            )}
          </div>

          <div className="space-y-2.5 text-sm">
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={autoVerification}
                onChange={(e) => setAutoVerification(e.target.checked)}
                className="accent-[var(--cg-ac)]"
              />
              <span>{t('settings.autoVerifyCheckbox')}</span>
            </label>
            {canManageSystem && (
              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={fallbackEnabled}
                  onChange={(e) => setFallbackEnabled(e.target.checked)}
                  className="accent-[var(--cg-ac)]"
                />
                <span>{t('settings.fallbackCheckbox')}</span>
              </label>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[var(--cg-bd)]">
            <span className="text-xs font-mono text-[var(--cg-mu)]">
              {t('settings.promptTemplatesCount', {
                count: formatNumber(settingsData?.promptRegistryCount ?? 12, i18n.language),
              })}
            </span>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? t('common.saving') : t('settings.savePreferences')}</span>
            </button>
          </div>
        </form>
      )}

      {/* TAB 5: SESSIONS & LOGIN HISTORY */}
      {activeTab === 'sessions' && (
        <div className="space-y-6">
          <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-6 space-y-4 shadow-xs">
            <h2 className="text-sm font-display font-bold text-[var(--cg-fg)]">
              {t('settings.activeSessionsTitle')}
            </h2>
            <div className="divide-y divide-[var(--cg-bd)] text-xs">
              {(sessionsData?.sessions || []).length === 0 ? (
                <p className="text-[var(--cg-mu)]">{t('settings.noSessions')}</p>
              ) : (
                (sessionsData?.sessions || []).map((s) => (
                  <div key={s.id} className="py-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5 min-w-0">
                      <div className="font-semibold text-[var(--cg-fg)]">
                        {s.userAgent || t('settings.browserSession')}{' '}
                        {s.isCurrent ? `· ${t('settings.currentSessionBadge')}` : ''}
                      </div>
                      <div className="font-mono text-[11px] text-[var(--cg-mu)]">
                        {t('settings.lastActivePrefix', {
                          ip: s.ipAddress,
                          date: formatDateTime(s.lastActiveAt, i18n.language),
                        })}
                      </div>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <span
                        className={`font-mono font-semibold ${
 s.revoked ? 'text-[var(--cg-hi)]' : 'text-[var(--cg-lo)]'
 }`}
                      >
                        {s.revoked ? t('statuses.REVOKED') : t('statuses.ACTIVE')}
                      </span>
                      {!s.revoked && !s.isCurrent && (
                        <button
                          type="button"
                          onClick={() => revokeSession(s.id)}
                          className="px-2.5 py-1 rounded border border-[var(--cg-hi)]/40 text-[var(--cg-hi)] hover:bg-[var(--cg-hi)]/10"
                        >
                          {t('settings.revokeSession')}
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-6 space-y-4 shadow-xs">
            <h2 className="text-sm font-display font-bold text-[var(--cg-fg)]">
              {t('settings.loginHistoryTitle')}
            </h2>
            <div className="divide-y divide-[var(--cg-bd)] text-xs">
              {(loginHistoryData?.loginHistory || []).length === 0 ? (
                <p className="text-[var(--cg-mu)]">{t('settings.noLoginHistory')}</p>
              ) : (
                (loginHistoryData?.loginHistory || []).slice(0, 20).map((h) => (
                  <div key={h.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-medium text-[var(--cg-fg)]">
                        {h.reason} · <span className="font-mono">{h.ipAddress}</span>
                      </div>
                      <div className="text-[11px] text-[var(--cg-mu)] truncate max-w-md">
                        {h.userAgent}
                      </div>
                    </div>
                    <div className="text-end font-mono text-[11px]">
                      <div className={h.status === 'SUCCESS' ? 'text-[var(--cg-lo)]' : 'text-[var(--cg-hi)]'}>
                        {translateStatus(h.status, t)}
                      </div>
                      <div className="text-[var(--cg-mu)]">{formatDateTime(h.createdAt, i18n.language)}</div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 6: NOTIFICATIONS & PRIVACY */}
      {activeTab === 'privacy' && (
        <div className="space-y-6">
          <form
            onSubmit={saveGeneralSettings}
            className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-6 space-y-4 shadow-xs"
          >
            <h2 className="text-sm font-display font-bold text-[var(--cg-fg)]">
              {t('settings.notificationsRetentionTitle')}
            </h2>
            <label className="flex items-center gap-2.5 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={notificationsEnabled}
                onChange={(e) => setNotificationsEnabled(e.target.checked)}
                className="accent-[var(--cg-ac)]"
              />
              <span>{t('settings.notificationsCheckbox')}</span>
            </label>
            <div className="max-w-xs">
              <label className="block text-xs font-medium text-[var(--cg-mu)] mb-1.5">
                {t('settings.retentionDaysLabel')}
              </label>
              <input
                type="number"
                min="30"
                max="3650"
                value={retentionDays}
                onChange={(e) => setRetentionDays(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-bg)] font-mono tabular-nums"
              />
            </div>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? t('common.saving') : t('settings.savePreferences')}</span>
            </button>
          </form>

          <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-6 space-y-4 shadow-xs">
            <h2 className="text-sm font-display font-bold text-[var(--cg-fg)]">
              {t('settings.gdprTitle')}
            </h2>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() =>
                  downloadAuthenticatedFile(
                    '/settings/export-data',
                    `contractguard-personal-data-${new Date().toISOString().slice(0, 10)}.json`
                  ).catch((err) =>
                    pushToast('error', translateApiError(err, t, 'settings.exportFailedToast'))
                  )
                }
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg border border-[var(--cg-bd)] hover:bg-[var(--cg-bg)]"
              >
                <Download className="w-3.5 h-3.5 text-[var(--cg-ac)]" />
                <span>{t('settings.exportData')}</span>
              </button>

              <button
                type="button"
                onClick={() => setDeleteConfirmOpen(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg border border-[var(--cg-hi)]/40 text-[var(--cg-hi)] hover:bg-[var(--cg-hi)]/10"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{t('settings.deleteAccount')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={deleteConfirmOpen}
        title={t('settings.deleteConfirmTitle')}
        description={t('settings.deleteConfirmDesc')}
        confirmLabel={t('settings.deleteMyAccountBtn')}
        destructive
        onConfirm={handleDeleteAccount}
        onCancel={() => setDeleteConfirmOpen(false)}
      />
    </div>
  );
}
