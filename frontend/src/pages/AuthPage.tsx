import React, { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Building2, Eye, EyeOff, Globe2, KeyRound, Lock, Mail, Scale, Shield, ShieldCheck, User } from 'lucide-react';
import { SUPPORTED_LANGUAGES } from '../../../shared/languages.ts';
import { ThreeAppRole, toThreeAppRole } from '../../../shared/rbac.ts';
import { BrandLogo } from '../components/branding/BrandLogo.tsx';
import { useToast } from '../components/UIPrimitives.tsx';
import { useAuth } from '../contexts/AuthContext.tsx';
import { applyDocumentLocale } from '../i18n/index.ts';
import { translateApiError } from '../i18n/formatters.ts';
import { apiRequest, resendVerification, verifyEmail } from '../services/api.ts';

type AuthMode = 'login' | 'register' | 'forgot' | 'reset' | 'verify';

interface AuthPageProps {
  portalRole?: ThreeAppRole;
}

export function AuthPage({ portalRole }: AuthPageProps) {
  const { t, i18n } = useTranslation();
  const { login, register, setUser } = useAuth();
  const { pushToast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const reduced = useReducedMotion();

  const activePortalRole: ThreeAppRole | undefined =
    portalRole ||
    (location.pathname.includes('/reviewer')
      ? 'LEGAL_REVIEWER'
      : location.pathname.includes('/admin')
        ? 'ORGANIZATION_ADMIN'
        : location.pathname.includes('/user')
          ? 'STANDARD_USER'
          : undefined);

  const [mode, setMode] = useState<AuthMode>('login');
  const [registerRole, setRegisterRole] = useState<ThreeAppRole>(activePortalRole || 'STANDARD_USER');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [accessCode, setAccessCode] = useState('');
  const [organizationName, setOrganizationName] = useState('');
  const [regPolicy, setRegPolicy] = useState<{ requiresAdminCode: boolean; requiresReviewerCode: boolean }>({
    requiresAdminCode: false,
    requiresReviewerCode: false,
  });
  const [resetToken, setResetToken] = useState('');
  const [verificationToken, setVerificationToken] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [resendingVerify, setResendingVerify] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [forgotNotice, setForgotNotice] = useState<string | null>(null);

  const sessionExpiredReason = searchParams.get('reason') === 'expired';

  useEffect(() => {
    if (activePortalRole) {
      setRegisterRole(activePortalRole);
    }
  }, [activePortalRole]);

  useEffect(() => {
    let active = true;
    apiRequest<{ requiresAdminCode: boolean; requiresReviewerCode: boolean }>('/auth/registration-policy')
      .then((policy) => {
        if (active && policy) {
          setRegPolicy(policy);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const qMode = searchParams.get('mode');
    const qEmail = searchParams.get('email');
    const qToken = searchParams.get('token');
    if (qMode === 'verify') {
      setMode('verify');
      if (qEmail) setEmail(qEmail);
      if (qToken) setVerificationToken(qToken);
    } else if (qMode === 'reset') {
      setMode('reset');
      if (qEmail) setEmail(qEmail);
      if (qToken) setResetToken(qToken);
    }
  }, [searchParams]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setForgotNotice(null);
    setSubmitting(true);

    try {
      if (mode === 'login') {
        const loggedInUser = await login(email, password, activePortalRole);
        pushToast('success', t('auth.signedInToast'));
        const targetRole = toThreeAppRole(loggedInUser.role);
        if (targetRole === 'ORGANIZATION_ADMIN') {
          navigate('/admin/dashboard');
        } else if (targetRole === 'LEGAL_REVIEWER') {
          navigate('/reviewer/dashboard');
        } else {
          navigate('/user/dashboard');
        }
      } else if (mode === 'register') {
        if (password.length < 8) {
          throw new Error(t('auth.passwordMinError'));
        }
        const selectedRole = activePortalRole || registerRole;
        const created = await register(
          name,
          email,
          password,
          i18n.language || 'en',
          selectedRole,
          accessCode,
          selectedRole === 'ORGANIZATION_ADMIN' ? organizationName : undefined
        );
        pushToast('success', t('auth.accountCreatedToast'));
        if (created && !created.emailVerified) {
          pushToast('info', t('auth.verificationNoticeToast'));
        }
        const createdPortalRole = toThreeAppRole(created.role);
        if (createdPortalRole === 'ORGANIZATION_ADMIN') {
          navigate('/admin/dashboard');
        } else if (createdPortalRole === 'LEGAL_REVIEWER') {
          navigate('/reviewer/dashboard');
        } else {
          navigate('/user/dashboard');
        }
      } else if (mode === 'forgot') {
        const res = await apiRequest<{ messageCode?: string; message?: string }>('/auth/forgot-password', {
          method: 'POST',
          body: JSON.stringify({ email }),
        });
        const noticeKey = res.messageCode ? `errors.${res.messageCode}` : '';
        const localizedNotice = noticeKey ? t(noticeKey, { defaultValue: '' }) : '';
        setForgotNotice(localizedNotice || t('auth.resetRequestedNotice'));
      } else if (mode === 'reset') {
        if (password.length < 8) {
          throw new Error(t('auth.passwordMinError'));
        }
        await apiRequest<{ ok: boolean }>('/auth/reset-password', {
          method: 'POST',
          body: JSON.stringify({
            email,
            resetToken,
            newPassword: password,
          }),
        });
        pushToast('success', t('auth.passwordResetSuccessToast'));
        setPassword('');
        setResetToken('');
        setMode('login');
      } else if (mode === 'verify') {
        const res = await verifyEmail({ email: email.trim() || undefined, token: verificationToken.trim() });
        if (res.user) {
          setUser(res.user);
        }
        pushToast('success', t('settings.emailVerifiedToast'));
        setVerificationToken('');
        setMode('login');
      }
    } catch (err) {
      setErrorMsg(translateApiError(err, t, 'auth.loginFailed'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendVerification = async () => {
    setErrorMsg(null);
    setForgotNotice(null);
    setResendingVerify(true);
    try {
      const res = await resendVerification({ email: email.trim() || undefined });
      if (res.testVerificationToken) {
        setVerificationToken(res.testVerificationToken);
      }
      setForgotNotice(t('settings.verificationResentToast'));
    } catch (err) {
      setErrorMsg(translateApiError(err, t, 'settings.verificationFailedToast'));
    } finally {
      setResendingVerify(false);
    }
  };

  return (
    <div className="min-h-screen relative overflow-hidden bg-[var(--cg-bg)] flex flex-col justify-center py-12 px-4 sm:px-6 lg:px-8">
      {/* Quick UI Language Selector */}
      <div className="absolute top-4 end-4 z-10 flex items-center gap-1.5 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] px-2.5 py-1.5">
        <Globe2 className="w-3.5 h-3.5 text-[var(--cg-ac)]" />
        <select
          value={i18n.language || 'en'}
          onChange={(e) => {
            const code = e.target.value;
            window.localStorage.setItem('cg_ui_language', code);
            applyDocumentLocale(code);
          }}
          aria-label={t('auth.languageSelectAria')}
          className="text-xs bg-[var(--cg-bg2)] text-[var(--cg-fg)] focus:outline-none"
        >
          {SUPPORTED_LANGUAGES.map((l) => (
            <option key={l.code} value={l.code}>
              {l.nativeName} ({l.englishName})
            </option>
          ))}
        </select>
      </div>

      <motion.div
        initial={reduced ? false : { opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: reduced ? 0 : 0.25 }}
        className="relative sm:mx-auto sm:w-full sm:max-w-md text-center"
      >
        <BrandLogo mode="stacked" size="xl" />
      </motion.div>

      <motion.div
        initial={reduced ? false : { opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: reduced ? 0 : 0.28, delay: reduced ? 0 : 0.05 }}
        className="relative mt-8 sm:mx-auto sm:w-full sm:max-w-md"
      >
        <div className="bg-[var(--cg-bg2)] border border-[var(--cg-bd)] rounded-[var(--cg-radius)] p-6 sm:p-8 shadow-xl">
          {sessionExpiredReason && (
            <div className="mb-4 p-3 rounded-[var(--cg-radius)] border border-[var(--cg-md)]/40 bg-[var(--cg-mdb)] text-xs text-[var(--cg-md)]">
              {t('errors.AUTH_TOKEN_EXPIRED')}
            </div>
          )}

          {/* Role Portal Banner */}
          {activePortalRole && (
            <div
              className={`mb-5 p-3 rounded-[var(--cg-radius)] border flex items-center gap-3 ${
                activePortalRole === 'ORGANIZATION_ADMIN'
                  ? 'border-[var(--cg-hi)]/30 bg-[var(--cg-hib)] text-[var(--cg-hi)]'
                  : activePortalRole === 'LEGAL_REVIEWER'
                    ? 'border-[var(--cg-md)]/30 bg-[var(--cg-mdb)] text-[var(--cg-md)]'
                    : 'border-[var(--cg-ac)]/30 bg-[var(--cg-bg)] text-[var(--cg-ac)]'
              }`}
            >
              {activePortalRole === 'ORGANIZATION_ADMIN' ? (
                <Shield className="w-5 h-5 shrink-0" />
              ) : activePortalRole === 'LEGAL_REVIEWER' ? (
                <Scale className="w-5 h-5 shrink-0" />
              ) : (
                <ShieldCheck className="w-5 h-5 shrink-0" />
              )}
              <div className="min-w-0">
                <div className="text-xs font-bold font-display tracking-wide uppercase">
                  {activePortalRole === 'ORGANIZATION_ADMIN'
                    ? 'Organization Admin Portal'
                    : activePortalRole === 'LEGAL_REVIEWER'
                      ? 'Legal Reviewer Portal'
                      : 'Standard User Portal'}
                </div>
                <div className="text-[11px] text-[var(--cg-mu)] truncate">
                  {activePortalRole === 'ORGANIZATION_ADMIN'
                    ? 'Administrative governance, member provisioning & AI model registry'
                    : activePortalRole === 'LEGAL_REVIEWER'
                      ? 'Compliance verification, finding adjudication & risk sign-off'
                      : 'Document intelligence, risk detection & AI contract assistant'}
                </div>
              </div>
            </div>
          )}

          <div className="flex items-center gap-1 p-1 bg-[var(--cg-bg)] border border-[var(--cg-bd)] rounded-[var(--cg-radius)] mb-6">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setErrorMsg(null);
                setForgotNotice(null);
              }}
              className={`flex-1 py-1.5 px-2.5 text-xs font-medium rounded-[6px] transition-colors whitespace-nowrap ${
                mode === 'login'
                  ? 'bg-[var(--cg-bg2)] text-[var(--cg-ac)] border border-[var(--cg-bd)] font-semibold'
                  : 'text-[var(--cg-mu)] hover:text-[var(--cg-fg)]'
              }`}
            >
              {t('auth.signIn')}
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setErrorMsg(null);
                setForgotNotice(null);
              }}
              className={`flex-1 py-1.5 px-2.5 text-xs font-medium rounded-[6px] transition-colors whitespace-nowrap ${
                mode === 'register'
                  ? 'bg-[var(--cg-bg2)] text-[var(--cg-ac)] border border-[var(--cg-bd)] font-semibold'
                  : 'text-[var(--cg-mu)] hover:text-[var(--cg-fg)]'
              }`}
            >
              {t('auth.register')}
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <>
                <div>
                  <label className="block text-xs font-medium text-[var(--cg-fg)] mb-1.5">
                    Account Role
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        { id: 'STANDARD_USER', label: 'Standard User', Icon: ShieldCheck },
                        { id: 'LEGAL_REVIEWER', label: 'Legal Reviewer', Icon: Scale },
                        { id: 'ORGANIZATION_ADMIN', label: 'Org Admin', Icon: Shield },
                      ] as const
                    ).map((opt) => {
                      const selected = (activePortalRole || registerRole) === opt.id;
                      const Icon = opt.Icon;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setRegisterRole(opt.id);
                            setErrorMsg(null);
                            if (activePortalRole) {
                              navigate(
                                opt.id === 'ORGANIZATION_ADMIN'
                                  ? '/login/admin'
                                  : opt.id === 'LEGAL_REVIEWER'
                                    ? '/login/reviewer'
                                    : '/login/user'
                              );
                            }
                          }}
                          className={`flex items-center justify-center gap-1.5 py-2 px-2 text-[11px] font-medium rounded-[var(--cg-radius)] border transition-all ${
                            selected
                              ? 'border-[var(--cg-ac)] bg-[var(--cg-ac)]/12 text-[var(--cg-ac)] font-semibold'
                              : 'border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-mu)] hover:text-[var(--cg-fg)]'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[var(--cg-fg)] mb-1.5">
                    {t('auth.fullName')}
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-[var(--cg-mu)] absolute start-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder={t('auth.namePlaceholder')}
                      className="w-full ps-9 pe-3 py-2 text-sm rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)] focus:outline-none focus:ring-1 focus:ring-[var(--cg-ac)] focus:border-[var(--cg-ac)]"
                    />
                  </div>
                </div>

                {(activePortalRole || registerRole) === 'ORGANIZATION_ADMIN' && (
                  <div>
                    <label className="block text-xs font-medium text-[var(--cg-fg)] mb-1.5">
                      Organization Name <span className="text-[var(--cg-mu)]">({t('common.optional')})</span>
                    </label>
                    <div className="relative">
                      <Building2 className="w-4 h-4 text-[var(--cg-mu)] absolute start-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={organizationName}
                        onChange={(e) => setOrganizationName(e.target.value)}
                        placeholder="ContractGuard Enterprise"
                        className="w-full ps-9 pe-3 py-2 text-sm rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)] focus:outline-none focus:ring-1 focus:ring-[var(--cg-ac)] focus:border-[var(--cg-ac)]"
                      />
                    </div>
                  </div>
                )}

                {(((activePortalRole || registerRole) === 'ORGANIZATION_ADMIN' && regPolicy.requiresAdminCode) ||
                  ((activePortalRole || registerRole) === 'LEGAL_REVIEWER' && regPolicy.requiresReviewerCode)) && (
                  <div>
                    <label className="block text-xs font-medium text-[var(--cg-fg)] mb-1.5">
                      {(activePortalRole || registerRole) === 'ORGANIZATION_ADMIN'
                        ? 'Organization Admin Authorization Code'
                        : 'Legal Reviewer Authorization Code'}
                    </label>
                    <div className="relative">
                      <KeyRound className="w-4 h-4 text-[var(--cg-mu)] absolute start-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="password"
                        required
                        value={accessCode}
                        onChange={(e) => setAccessCode(e.target.value)}
                        placeholder="Enter role authorization code"
                        className="w-full ps-9 pe-3 py-2 text-sm rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)] focus:outline-none focus:ring-1 focus:ring-[var(--cg-ac)] focus:border-[var(--cg-ac)]"
                      />
                    </div>
                  </div>
                )}
              </>
            )}

            <div>
              <label className="block text-xs font-medium text-[var(--cg-fg)] mb-1.5">
                {t('auth.email')}
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-[var(--cg-mu)] absolute start-3 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={t('auth.emailPlaceholder')}
                  className="w-full ps-9 pe-3 py-2 text-sm rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)] focus:outline-none focus:ring-1 focus:ring-[var(--cg-ac)] focus:border-[var(--cg-ac)]"
                />
              </div>
            </div>

            {mode === 'reset' && (
              <div>
                <label className="block text-xs font-medium text-[var(--cg-fg)] mb-1.5">
                  {t('auth.resetTokenLabel')}
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-[var(--cg-mu)] absolute start-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    value={resetToken}
                    onChange={(e) => setResetToken(e.target.value)}
                    placeholder={t('auth.resetTokenPlaceholder')}
                    className="w-full ps-9 pe-3 py-2 text-sm font-mono rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)] focus:outline-none focus:ring-1 focus:ring-[var(--cg-ac)]"
                  />
                </div>
              </div>
            )}

            {mode === 'verify' && (
              <div>
                <label className="block text-xs font-medium text-[var(--cg-fg)] mb-1.5">
                  {t('auth.verificationTokenLabel')}
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-[var(--cg-mu)] absolute start-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    value={verificationToken}
                    onChange={(e) => setVerificationToken(e.target.value)}
                    placeholder={t('auth.verificationTokenPlaceholder')}
                    className="w-full ps-9 pe-3 py-2 text-sm font-mono rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)] focus:outline-none focus:ring-1 focus:ring-[var(--cg-ac)]"
                  />
                </div>
              </div>
            )}

            {mode !== 'forgot' && mode !== 'verify' && (
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-medium text-[var(--cg-fg)]">
                    {mode === 'reset' ? t('settings.newPasswordLabel') : t('auth.password')}
                  </label>
                  {mode === 'login' && (
                    <button
                      type="button"
                      onClick={() => {
                        setMode('forgot');
                        setErrorMsg(null);
                        setForgotNotice(null);
                      }}
                      className="text-xs text-[var(--cg-ac)] hover:underline"
                    >
                      {t('auth.forgotPassword')}
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[var(--cg-mu)] absolute start-3 top-1/2 -translate-y-1/2" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={
                      mode === 'login' ? t('auth.enterPasswordPlaceholder') : t('auth.passwordMinHint')
                    }
                    className="w-full ps-9 pe-10 py-2 text-sm rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)] focus:outline-none focus:ring-1 focus:ring-[var(--cg-ac)]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    className="absolute end-3 top-1/2 -translate-y-1/2 text-[var(--cg-mu)] hover:text-[var(--cg-fg)]"
                    aria-label={showPassword ? t('auth.hidePassword') : t('auth.showPassword')}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}

            {errorMsg && (
              <div className="p-3 rounded-[var(--cg-radius)] border border-[var(--cg-hi)]/40 bg-[var(--cg-hib)] text-xs text-[var(--cg-hi)]">
                {errorMsg}
              </div>
            )}

            {forgotNotice && (
              <div className="p-3 rounded-[var(--cg-radius)] border border-[var(--cg-lo)]/40 bg-[var(--cg-lob)] text-xs text-[var(--cg-lo)]">
                {forgotNotice}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 px-4 text-sm font-semibold rounded-[var(--cg-radius)] bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-60 transition-all whitespace-nowrap"
            >
              {submitting
                ? t('auth.pleaseWait')
                : mode === 'register'
                  ? t('auth.createAccount')
                  : mode === 'forgot'
                    ? t('auth.submitResetInquiry')
                    : mode === 'reset'
                      ? t('auth.resetPasswordSubmit')
                      : mode === 'verify'
                        ? t('settings.verifyEmailBtn')
                        : t('auth.signIn')}
            </button>

            {(mode === 'login' || mode === 'register') && (
              <div className="flex items-center justify-end pt-1 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setMode('verify');
                    setErrorMsg(null);
                    setForgotNotice(null);
                  }}
                  className="text-[var(--cg-ac)] hover:underline"
                >
                  {t('auth.verifyEmailLink')}
                </button>
              </div>
            )}

            {(mode === 'forgot' || mode === 'reset' || mode === 'verify') && (
              <div className="flex items-center justify-between gap-3 pt-1 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setErrorMsg(null);
                  }}
                  className="text-[var(--cg-mu)] hover:text-[var(--cg-fg)]"
                >
                  {t('common.back')}
                </button>
                {mode === 'forgot' ? (
                  <button
                    type="button"
                    onClick={() => {
                      setMode('reset');
                      setErrorMsg(null);
                      setPassword('');
                    }}
                    className="text-[var(--cg-ac)] hover:underline"
                  >
                    {t('auth.haveResetToken')}
                  </button>
                ) : mode === 'reset' ? (
                  <button
                    type="button"
                    onClick={() => {
                      setMode('forgot');
                      setErrorMsg(null);
                    }}
                    className="text-[var(--cg-ac)] hover:underline"
                  >
                    {t('auth.submitResetInquiry')}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={resendingVerify || !email.trim()}
                    onClick={handleResendVerification}
                    className="text-[var(--cg-ac)] hover:underline disabled:opacity-50"
                  >
                    {resendingVerify ? t('auth.pleaseWait') : t('settings.resendVerificationBtn')}
                  </button>
                )}
              </div>
            )}
          </form>

          {/* Role Login Portals Quick Navigation */}
          <div className="mt-6 pt-5 border-t border-[var(--cg-bd)]">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--cg-mu)] mb-2 text-center">
              Dedicated Role Login Portals
            </div>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                  navigate('/login/user');
                }}
                className={`py-1.5 px-2 text-[11px] font-medium rounded-md border transition-all truncate text-center ${
                  activePortalRole === 'STANDARD_USER'
                    ? 'bg-[var(--cg-ac)]/15 border-[var(--cg-ac)] text-[var(--cg-ac)] font-semibold'
                    : 'border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-mu)] hover:text-[var(--cg-fg)]'
                }`}
              >
                Standard User
              </button>
              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                  navigate('/login/reviewer');
                }}
                className={`py-1.5 px-2 text-[11px] font-medium rounded-md border transition-all truncate text-center ${
                  activePortalRole === 'LEGAL_REVIEWER'
                    ? 'bg-[var(--cg-md)]/15 border-[var(--cg-md)] text-[var(--cg-md)] font-semibold'
                    : 'border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-mu)] hover:text-[var(--cg-fg)]'
                }`}
              >
                Legal Reviewer
              </button>
              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                  navigate('/login/admin');
                }}
                className={`py-1.5 px-2 text-[11px] font-medium rounded-md border transition-all truncate text-center ${
                  activePortalRole === 'ORGANIZATION_ADMIN'
                    ? 'bg-[var(--cg-hi)]/15 border-[var(--cg-hi)] text-[var(--cg-hi)] font-semibold'
                    : 'border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-mu)] hover:text-[var(--cg-fg)]'
                }`}
              >
                Org Admin
              </button>
            </div>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
