import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bell,
  Bot,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Cpu,
  CreditCard,
  FileCheck2,
  FileSearch,
  FileText,
  FlaskConical,
  FolderOpen,
  GitBranch,
  Globe2,
  HelpCircle,
  LayoutDashboard,
  LogOut,
  Menu,
  Monitor,
  Moon,
  Scale,
  Search,
  Settings,
  ShieldCheck,
  Sun,
  Upload,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { SUPPORTED_LANGUAGES, getLanguageDefinition, isRtlLanguage } from '../../../shared/languages.ts';
import { Permission, hasPermission, toThreeAppRole } from '../../../shared/rbac.ts';
import { ProviderHealthStatus, SupportedLanguageCode, isModelRoutableStatus } from '../../../shared/types.ts';
import { PageTransition } from '../animations/motion.tsx';
import { BrandLogo } from '../components/branding/BrandLogo.tsx';
import { CommandPalette } from '../components/navigation/CommandPalette.tsx';
import { useAuth } from '../contexts/AuthContext.tsx';
import { ThemeMode, useTheme } from '../contexts/ThemeContext.tsx';
import { translateRole, translateSeverity, translateStatus } from '../i18n/formatters.ts';
import { applyDocumentLocale } from '../i18n/index.ts';
import { apiRequest } from '../services/api.ts';

interface NavItem {
  to: string;
  label: string;
  labelKey?: string;
  icon: React.ComponentType<{ className?: string }>;
  requiredPermission?: Permission;
  end?: boolean;
}

interface NavGroup {
  id: string;
  label: string;
  labelKey?: string;
  items: NavItem[];
}

function getRoleNavGroups(role?: string | null): NavGroup[] {
  const threeRole = toThreeAppRole(role);
  if (threeRole === 'STANDARD_USER') {
    return [
      {
        id: 'user_main',
        label: 'Standard Workspace',
        labelKey: 'nav.mainGroup',
        items: [
          { to: '/user/dashboard', label: 'Overview Dashboard', labelKey: 'nav.dashboard', icon: LayoutDashboard },
          { to: '/contracts', label: 'My Contracts', labelKey: 'nav.contracts', icon: FolderOpen },
          { to: '/upload', label: 'Upload & Analyze', labelKey: 'nav.upload', icon: Upload, requiredPermission: 'contracts:upload' },
          { to: '/assistant', label: 'ContractGuard AI Assistant', labelKey: 'nav.assistant', icon: Bot, requiredPermission: 'assistant:chat' },
          { to: '/reports', label: 'My Reports', labelKey: 'nav.reports', icon: FileCheck2 },
          { to: '/usage', label: 'Usage & Costs', labelKey: 'nav.usage', icon: BarChart3 },
          { to: '/billing', label: 'Billing & Plans', labelKey: 'nav.billing', icon: CreditCard, requiredPermission: 'billing:read' },
          { to: '/settings', label: 'Profile & Settings', labelKey: 'nav.settings', icon: Settings },
        ],
      },
    ];
  }

  if (threeRole === 'LEGAL_REVIEWER') {
    return [
      {
        id: 'reviewer_main',
        label: 'Reviewer & Verification Console',
        labelKey: 'nav.mainGroup',
        items: [
          { to: '/reviewer/dashboard', label: 'Reviewer Dashboard', labelKey: 'nav.dashboard', icon: LayoutDashboard },
          { to: '/contracts', label: 'Assigned Contracts', labelKey: 'nav.contracts', icon: FolderOpen },
          { to: '/analysis', label: 'Contract Workspace', labelKey: 'nav.analysis', icon: FileText },
          { to: '/verification', label: 'Verification Center', labelKey: 'nav.verification', icon: ShieldCheck },
          { to: '/review', label: 'Review & Approvals', labelKey: 'nav.review', icon: UserCheck, requiredPermission: 'reviews:read' },
          { to: '/risks', label: 'Risk Assessment', labelKey: 'nav.risks', icon: AlertTriangle },
          { to: '/reports', label: 'Review Reports', labelKey: 'nav.reports', icon: FileCheck2 },
          { to: '/usage', label: 'Usage & Costs', labelKey: 'nav.usage', icon: BarChart3 },
          { to: '/settings', label: 'Profile & Settings', labelKey: 'nav.settings', icon: Settings },
        ],
      },
    ];
  }

  // ORGANIZATION_ADMIN
  return [
    {
      id: 'admin_contracts',
      label: 'Organization Overview',
      labelKey: 'nav.mainGroup',
      items: [
        { to: '/admin/dashboard', label: 'Organization Dashboard', labelKey: 'nav.dashboard', icon: LayoutDashboard },
        { to: '/contracts', label: 'All Organization Contracts', labelKey: 'nav.contracts', icon: FolderOpen },
        { to: '/upload', label: 'Upload & Analyze', labelKey: 'nav.upload', icon: Upload, requiredPermission: 'contracts:upload' },
        { to: '/assistant', label: 'ContractGuard AI Assistant', labelKey: 'nav.assistant', icon: Bot, requiredPermission: 'assistant:chat' },
        { to: '/review', label: 'Review & Approvals', labelKey: 'nav.review', icon: UserCheck, requiredPermission: 'reviews:read' },
      ],
    },
    {
      id: 'admin_governance',
      label: 'Administration & Models',
      labelKey: 'nav.intelligenceGroup',
      items: [
        { to: '/admin', label: 'Member Management', labelKey: 'nav.admin', icon: Users, requiredPermission: 'admin:users' },
        { to: '/models', label: 'Model Registry', labelKey: 'nav.models', icon: Cpu, requiredPermission: 'models:read', end: true },
        { to: '/models/compare', label: 'Model Comparison', labelKey: 'nav.compare', icon: Scale, requiredPermission: 'models:read' },
        { to: '/evaluation', label: 'Evaluation Lab', labelKey: 'nav.evaluation', icon: FlaskConical, requiredPermission: 'evaluation:read' },
        { to: '/workflow', label: 'Workflow Trace', labelKey: 'nav.workflow', icon: GitBranch },
      ],
    },
    {
      id: 'admin_ops',
      label: 'Enterprise Operations',
      labelKey: 'nav.workspaceGroup',
      items: [
        { to: '/reports', label: 'Reports & Analytics', labelKey: 'nav.reports', icon: FileCheck2 },
        { to: '/usage', label: 'Usage & Costs', labelKey: 'nav.usage', icon: BarChart3 },
        { to: '/billing', label: 'Billing & Plans', labelKey: 'nav.billing', icon: CreditCard, requiredPermission: 'billing:read' },
        { to: '/audit', label: 'Audit Logs', labelKey: 'nav.audit', icon: FileSearch, requiredPermission: 'audit:read_own' },
        { to: '/settings', label: 'Organization Settings', labelKey: 'nav.settings', icon: Settings },
      ],
    },
  ];
}

const ROUTE_TITLE_KEYS: Record<string, string> = {
  '/dashboard': 'nav.dashboard',
  '/user/dashboard': 'nav.dashboard',
  '/reviewer/dashboard': 'nav.dashboard',
  '/admin/dashboard': 'nav.dashboard',
  '/contracts': 'nav.contracts',
  '/upload': 'nav.upload',
  '/assistant': 'nav.assistant',
  '/workflow': 'nav.workflow',
  '/analysis': 'nav.analysis',
  '/risks': 'nav.risks',
  '/verification': 'nav.verification',
  '/review': 'nav.review',
  '/models': 'nav.models',
  '/models/compare': 'nav.compare',
  '/reports': 'nav.reports',
  '/usage': 'nav.usage',
  '/billing': 'nav.billing',
  '/evaluation': 'nav.evaluation',
  '/audit': 'nav.audit',
  '/admin': 'nav.admin',
  '/settings': 'nav.settings',
};

export function AppLayout() {
  const { t, i18n } = useTranslation();
  const { user, setUser, logout } = useAuth();
  const { theme, resolvedTheme, setTheme } = useTheme();
  const reduced = useReducedMotion();
  const [collapsed, setCollapsed] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const [langMenuOpen, setLangMenuOpen] = useState(false);

  const notifRef = useRef<HTMLDivElement | null>(null);
  const profileRef = useRef<HTMLDivElement | null>(null);
  const themeRef = useRef<HTMLDivElement | null>(null);
  const langRef = useRef<HTMLDivElement | null>(null);

  const location = useLocation();
  const navigate = useNavigate();

  const isRtl = isRtlLanguage(i18n.language);
  const canUpload = hasPermission(user?.role, 'contracts:upload');

  const { data: dashSummary } = useQuery({
    queryKey: ['dashboard'],
    enabled: Boolean(user),
    queryFn: () =>
      apiRequest<{
        metrics: { pendingReviews: number };
        recentActivity: Array<{ id: string; provider: string; operation: string; status: string; createdAt: string }>;
        providerHealth: Array<{ provider: string; configured: boolean; status: ProviderHealthStatus }>;
      }>('/dashboard'),
  });

  const { data: reviewSummary } = useQuery({
    queryKey: ['review-queue'],
    enabled: Boolean(user) && hasPermission(user?.role, 'reviews:read'),
    queryFn: () =>
      apiRequest<{
        queue: Array<{ analysisId: string; documentName: string; finding: { findingId: string; title: string; severity: string } }>;
      }>('/review'),
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (e.key === 'Escape') {
        setHelpOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    const onClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (notifRef.current && !notifRef.current.contains(target)) setNotifOpen(false);
      if (profileRef.current && !profileRef.current.contains(target)) setProfileOpen(false);
      if (themeRef.current && !themeRef.current.contains(target)) setThemeMenuOpen(false);
      if (langRef.current && !langRef.current.contains(target)) setLangMenuOpen(false);
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  const segments = location.pathname.split('/').filter(Boolean);
  const exactRoute = '/' + segments.slice(0, 2).join('/');
  const basePath = '/' + (segments[0] || 'dashboard');
  const titleKey = ROUTE_TITLE_KEYS[exactRoute] || ROUTE_TITLE_KEYS[basePath];
  const currentTitle = titleKey ? t(titleKey) : t('nav.analysis');

  const providerHealthList = dashSummary?.providerHealth || [];
  const configuredCount = providerHealthList.filter((p) => p.configured && isModelRoutableStatus(p.status)).length;
  const totalProviders = providerHealthList.length || 4;
  const pendingReviewItems = reviewSummary?.queue || [];
  const failedExecutions = (dashSummary?.recentActivity || []).filter(
    (a) => a.status !== 'SUCCESS' && !(typeof a.operation === 'string' && a.operation.startsWith('eval_'))
  );
  const notificationCount = pendingReviewItems.length + failedExecutions.length;

  const initials = useMemo(() => {
    if (!user?.name) return 'CG';
    return user.name
      .split(/\s+/)
      .map((s) => s[0])
      .join('')
      .toUpperCase()
      .slice(0, 2);
  }, [user?.name]);

  const handleLogout = async () => {
    setProfileOpen(false);
    await logout();
    navigate('/auth');
  };

  const handleSwitchUiLanguage = async (code: SupportedLanguageCode) => {
    setLangMenuOpen(false);
    window.localStorage.setItem('cg_ui_language', code);
    applyDocumentLocale(code);
    if (user) {
      try {
        const res = await apiRequest<{ user: any }>('/language/preferences', {
          method: 'PUT',
          body: JSON.stringify({ uiLanguage: code }),
        });
        if (res.user) setUser(res.user);
      } catch {
        // Keep local language active even if offline
      }
    }
  };

  const toggleGroup = (id: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const activeLangDef = getLanguageDefinition(i18n.language);

  const renderSidebarContent = (isMobile = false) => {
    const compact = collapsed && !isMobile;
    return (
      <div className="flex flex-col h-full bg-[var(--cg-bg2)] text-[var(--cg-fg)]">
        {/* Wordmark */}
        <div className="h-14 px-3.5 flex items-center justify-between border-b border-[var(--cg-bd)] shrink-0">
          <button
            type="button"
            onClick={() => {
              navigate('/dashboard');
              if (isMobile) setMobileOpen(false);
            }}
            className="flex items-center overflow-hidden text-start focus:outline-none"
          >
            <BrandLogo size="sm" mode={compact ? 'icon' : 'full'} />
          </button>
          {!isMobile ? (
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              className="p-1.5 rounded-[var(--cg-radius)] text-[var(--cg-mu)] hover:text-[var(--cg-fg)] hover:bg-[var(--cg-bg)] transition-colors shrink-0"
              aria-label={collapsed ? t('nav.expandSidebar') : t('nav.collapseSidebar')}
              title={collapsed ? t('nav.expandSidebar') : t('nav.collapseSidebar')}
            >
              {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="p-1.5 rounded-[var(--cg-radius)] text-[var(--cg-mu)] hover:text-[var(--cg-fg)]"
              aria-label={t('nav.closeMenu')}
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* Navigation Groups */}
        <nav aria-label="Primary navigation" className="flex-1 overflow-y-auto px-3 py-4 space-y-4">
          {getRoleNavGroups(user?.role).map((group) => {
            const visibleItems = group.items.filter(
              (item) => !item.requiredPermission || hasPermission(user?.role, item.requiredPermission)
            );
            if (visibleItems.length === 0) return null;
            const groupClosed = !compact && Boolean(collapsedGroups[group.id]);

            return (
              <div key={group.id}>
                {!compact && (
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.id)}
                    className="w-full px-2.5 mb-1.5 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[var(--cg-mu)] hover:text-[var(--cg-fg)] transition-colors"
                  >
                    <span>{group.labelKey ? t(group.labelKey, { defaultValue: group.label }) : group.label}</span>
                    <ChevronDown
                      className={`w-3.5 h-3.5 transition-transform ${groupClosed ? '-rotate-90' : ''}`}
                    />
                  </button>
                )}

                {!groupClosed && (
                  <div className="space-y-0.5">
                    {visibleItems.map((item) => {
                      const Icon = item.icon;
                      const label = item.labelKey ? t(item.labelKey, { defaultValue: item.label }) : item.label;
                      return (
                        <NavLink
                          key={item.to}
                          to={item.to}
                          end={item.end}
                          onClick={() => isMobile && setMobileOpen(false)}
                          title={compact ? label : undefined}
                          className={({ isActive }) =>
                            `relative flex items-center ${
                              compact ? 'justify-center px-2' : 'gap-2.5 px-2.5'
                            } py-2 rounded-[var(--cg-radius)] text-[13px] font-medium transition-colors whitespace-nowrap ${
                              isActive
                                ? 'bg-[var(--cg-bg)] text-[var(--cg-fg)] border border-[var(--cg-bd)]'
                                : 'text-[var(--cg-mu)] hover:bg-[var(--cg-bg)]/70 hover:text-[var(--cg-fg)]'
                            }`
                          }
                        >
                          {({ isActive }) => (
                            <>
                              {isActive && (
                                <motion.span
                                  layoutId={isMobile ? 'active-nav-mobile' : 'active-nav-desktop'}
                                  transition={{ duration: reduced ? 0 : 0.18 }}
                                  className="absolute start-0 top-1.5 bottom-1.5 w-[3px] rounded-e bg-[var(--cg-ac)]"
                                />
                              )}
                              <Icon
                                className={`w-4 h-4 shrink-0 ${
                                  isActive ? 'text-[var(--cg-ac)]' : 'text-[var(--cg-mu)]'
                                }`}
                              />
                              {!compact && <span className="truncate">{label}</span>}
                            </>
                          )}
                        </NavLink>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        {/* Bottom User Summary & Sign out */}
        <div className="p-3 border-t border-[var(--cg-bd)] shrink-0">
          {!compact && user && (
            <div className="px-2.5 py-2 mb-1.5 rounded-[var(--cg-radius)] bg-[var(--cg-bg)] border border-[var(--cg-bd)]">
              <div className="text-xs font-semibold text-[var(--cg-fg)] truncate">{user.name}</div>
              <div className="text-[11px] font-mono text-[var(--cg-mu)] truncate">
                {translateRole(user.canonicalRole || user.role, t)} · {user.subscriptionPlan || 'FREE'}
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={handleLogout}
            title={compact ? t('nav.signOut') : undefined}
            className={`w-full flex items-center ${
              compact ? 'justify-center px-2' : 'gap-2.5 px-2.5'
            } py-2 rounded-[var(--cg-radius)] text-xs font-medium text-[var(--cg-mu)] hover:bg-[var(--cg-bg)] hover:text-[var(--cg-fg)] transition-colors whitespace-nowrap`}
          >
            <LogOut className="w-4 h-4 shrink-0 text-[var(--cg-mu)]" />
            {!compact && <span>{t('nav.signOut')}</span>}
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen flex bg-[var(--cg-bg)] text-[var(--cg-fg)]">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:flex flex-col shrink-0 border-e border-[var(--cg-bd)] transition-all duration-200 ${
          collapsed ? 'w-[70px]' : 'w-[252px]'
        }`}
      >
        {renderSidebarContent(false)}
      </aside>

      {/* Mobile Drawer */}
      <AnimatePresence>
        {mobileOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setMobileOpen(false)}
              className="fixed inset-0 bg-black/65 backdrop-blur-[2px]"
            />
            <motion.aside
              initial={reduced ? { opacity: 1 } : { x: isRtl ? '100%' : '-100%' }}
              animate={{ x: 0 }}
              exit={reduced ? { opacity: 0 } : { x: isRtl ? '100%' : '-100%' }}
              transition={{ duration: reduced ? 0 : 0.2 }}
              className="relative w-68 max-w-[82vw] z-10 h-full shadow-2xl border-e border-[var(--cg-bd)]"
            >
              {renderSidebarContent(true)}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-14 px-4 sm:px-6 border-b border-[var(--cg-bd)] bg-[var(--cg-bg2)]/95 backdrop-blur-sm flex items-center justify-between gap-4 shrink-0 sticky top-0 z-30">
          {/* Breadcrumbs + Mobile Toggle */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 rounded-[var(--cg-radius)] text-[var(--cg-fg)] hover:bg-[var(--cg-bg)]"
              aria-label={t('nav.openMenu')}
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-[var(--cg-mu)] hidden sm:inline whitespace-nowrap font-medium">
                {t('app.name')}
              </span>
              <span className="text-[var(--cg-bd)] hidden sm:inline">/</span>
              <h1 className="font-display font-semibold text-base sm:text-lg text-[var(--cg-fg)] truncate">
                {currentTitle}
              </h1>
            </div>
          </div>

          {/* Right Controls */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="flex items-center gap-2 px-3 py-1.5 text-xs rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-mu)] hover:border-[var(--cg-ac)]/60 transition-colors whitespace-nowrap"
              aria-label={t('nav.shortcutsCommandDesc')}
            >
              <Search className="w-3.5 h-3.5 shrink-0 text-[var(--cg-ac)]" />
              <span className="hidden md:inline">{t('nav.searchPlaceholder')}</span>
              <kbd className="hidden sm:inline font-mono text-[10px] px-1.5 py-0.5 rounded border border-[var(--cg-bd)] bg-[var(--cg-bg2)]">
                Ctrl K
              </kbd>
            </button>

            <button
              type="button"
              onClick={() => navigate('/models')}
              className="hidden xl:inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-[var(--cg-radius)] border border-[var(--cg-bd)] text-[var(--cg-fg)] hover:bg-[var(--cg-bg)] whitespace-nowrap transition-colors"
              title={t('models.subtitle')}
            >
              <Activity className="w-3.5 h-3.5 text-[var(--cg-lo)]" />
              <span className="font-mono tabular-nums">
                {t('nav.providersCount', { configured: configuredCount, total: totalProviders })}
              </span>
            </button>

            {/* Quick UI Language Switcher */}
            <div ref={langRef} className="relative">
              <button
                type="button"
                onClick={() => setLangMenuOpen((v) => !v)}
                className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-[var(--cg-radius)] border border-[var(--cg-bd)] text-[var(--cg-fg)] hover:bg-[var(--cg-bg)] transition-colors"
                aria-label="Switch UI Language"
                title={t('common.language')}
              >
                <Globe2 className="w-3.5 h-3.5 text-[var(--cg-ac)]" />
                <span className="font-mono uppercase">{activeLangDef.code}</span>
              </button>
              <AnimatePresence>
                {langMenuOpen && (
                  <motion.div
                    initial={reduced ? { opacity: 1 } : { opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={reduced ? { opacity: 0 } : { opacity: 0, y: 6 }}
                    transition={{ duration: 0.15 }}
                    className="absolute end-0 mt-2 w-56 max-h-80 overflow-y-auto rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] shadow-xl p-1 z-40"
                  >
                    {SUPPORTED_LANGUAGES.map((l) => (
                      <button
                        key={l.code}
                        type="button"
                        onClick={() => handleSwitchUiLanguage(l.code)}
                        className={`w-full flex items-center justify-between px-2.5 py-2 text-xs rounded-[6px] transition-colors ${
                          activeLangDef.code === l.code
                            ? 'bg-[var(--cg-bg)] text-[var(--cg-ac)] font-semibold'
                            : 'text-[var(--cg-fg)] hover:bg-[var(--cg-bg)]'
                        }`}
                      >
                        <span>{l.nativeName}</span>
                        <span className="font-mono text-[10px] text-[var(--cg-mu)]">
                          {l.code.toUpperCase()}
                        </span>
                      </button>
                    ))}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <button
              type="button"
              onClick={() => setHelpOpen(true)}
              className="p-2 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] text-[var(--cg-mu)] hover:text-[var(--cg-ac)] hover:bg-[var(--cg-bg)] transition-colors"
              aria-label={t('nav.helpShortcuts')}
              title={t('nav.helpShortcuts')}
            >
              <HelpCircle className="w-4 h-4" />
            </button>

            {/* Notification Center */}
            <div ref={notifRef} className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((v) => !v)}
                className="relative p-2 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] text-[var(--cg-fg)] hover:bg-[var(--cg-bg)] transition-colors"
                aria-label={t('nav.notifications')}
              >
                <Bell className="w-4 h-4" />
                {notificationCount > 0 && (
                  <span className="absolute -top-1 -end-1 min-w-[17px] h-[17px] px-1 rounded-[4px] bg-[var(--cg-md)] text-[var(--cg-acfg)] text-[10px] font-mono font-bold flex items-center justify-center tabular-nums">
                    {notificationCount > 9 ? '9+' : notificationCount}
                  </span>
                )}
              </button>

              <AnimatePresence>
                {notifOpen && (
                  <motion.div
                    initial={reduced ? { opacity: 1 } : { opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={reduced ? { opacity: 0 } : { opacity: 0, y: 6 }}
                    transition={{ duration: 0.15 }}
                    className="absolute end-0 mt-2 w-80 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] shadow-xl overflow-hidden z-40"
                  >
                    <div className="px-4 py-3 border-b border-[var(--cg-bd)] flex items-center justify-between">
                      <span className="text-xs font-semibold text-[var(--cg-fg)]">
                        {t('nav.notifications')} ({notificationCount})
                      </span>
                      {hasPermission(user?.role, 'reviews:read') && (
                        <button
                          type="button"
                          onClick={() => {
                            setNotifOpen(false);
                            navigate('/review');
                          }}
                          className="text-xs font-medium text-[var(--cg-ac)] hover:underline"
                        >
                          {t('nav.review')}
                        </button>
                      )}
                    </div>
                    <div className="max-h-80 overflow-y-auto divide-y divide-[var(--cg-bd)]">
                      {notificationCount === 0 ? (
                        <div className="p-6 text-center text-xs text-[var(--cg-mu)]">
                          {t('nav.noNotifications')}
                        </div>
                      ) : (
                        <>
                          {pendingReviewItems.slice(0, 5).map((item) => (
                            <button
                              key={`${item.analysisId}:${item.finding.findingId}`}
                              type="button"
                              onClick={() => {
                                setNotifOpen(false);
                                navigate('/review');
                              }}
                              className="w-full px-4 py-3 text-start hover:bg-[var(--cg-bg)] transition-colors"
                            >
                              <div className="text-xs font-semibold font-mono text-[var(--cg-md)]">
                                {translateSeverity(item.finding.severity, t)} · {translateStatus('PENDING', t)}
                              </div>
                              <div className="text-xs font-medium text-[var(--cg-fg)] truncate mt-0.5">
                                {item.finding.title}
                              </div>
                              <div className="text-[11px] text-[var(--cg-mu)] truncate">
                                {item.documentName}
                              </div>
                            </button>
                          ))}
                          {failedExecutions.slice(0, 3).map((ex) => (
                            <button
                              key={ex.id}
                              type="button"
                              onClick={() => {
                                setNotifOpen(false);
                                navigate('/workflow');
                              }}
                              className="w-full px-4 py-3 text-start hover:bg-[var(--cg-bg)] transition-colors"
                            >
                              <div className="text-xs font-semibold text-[var(--cg-hi)] font-mono">
                                {ex.provider} · {translateStatus(ex.status, t)}
                              </div>
                              <div className="text-xs text-[var(--cg-fg)] truncate mt-0.5">
                                {ex.operation}
                              </div>
                            </button>
                          ))}
                        </>
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Theme Selector Dropdown */}
            <div ref={themeRef} className="relative">
              <button
                type="button"
                onClick={() => setThemeMenuOpen((v) => !v)}
                className="p-2 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] text-[var(--cg-fg)] hover:bg-[var(--cg-bg)] transition-colors"
                aria-label={t('settings.appearanceTitle')}
                title={theme === 'dark' ? t('nav.themeDark') : theme === 'light' ? t('nav.themeLight') : t('nav.themeSystem')}
              >
                {resolvedTheme === 'dark' ? (
                  <Moon className="w-4 h-4 text-[var(--cg-ac)]" />
                ) : (
                  <Sun className="w-4 h-4 text-[var(--cg-md)]" />
                )}
              </button>
              <AnimatePresence>
                {themeMenuOpen && (
                  <motion.div
                    initial={reduced ? { opacity: 1 } : { opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={reduced ? { opacity: 0 } : { opacity: 0, y: 6 }}
                    transition={{ duration: 0.15 }}
                    className="absolute end-0 mt-2 w-48 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] shadow-xl p-1 z-40"
                  >
                    {(
                      [
                        ['dark', t('nav.themeDark'), Moon],
                        ['light', t('nav.themeLight'), Sun],
                        ['system', t('nav.themeSystem'), Monitor],
                      ] as Array<[ThemeMode, string, React.ComponentType<{ className?: string }>]>
                    ).map(([mode, label, Icon]) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => {
                          setTheme(mode);
                          setThemeMenuOpen(false);
                        }}
                        className={`w-full flex items-center gap-2 px-2.5 py-2 text-xs rounded-[6px] transition-colors ${
                          theme === mode
                            ? 'bg-[var(--cg-bg)] text-[var(--cg-ac)] font-semibold'
                            : 'text-[var(--cg-fg)] hover:bg-[var(--cg-bg)]'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        <span>{label}</span>
                      </button>
                    ))}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* User Profile Dropdown */}
            <div ref={profileRef} className="relative">
              <button
                type="button"
                onClick={() => setProfileOpen((v) => !v)}
                className="flex items-center gap-2 ps-1.5 pe-2.5 py-1 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] hover:bg-[var(--cg-bg)] transition-colors"
                aria-label="User menu"
              >
                <span className="w-6 h-6 rounded-[4px] bg-[var(--cg-ac)] text-[var(--cg-acfg)] font-mono text-[11px] font-bold flex items-center justify-center">
                  {initials}
                </span>
                <span className="hidden md:inline text-xs font-medium text-[var(--cg-fg)] max-w-[110px] truncate">
                  {user?.name}
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-[var(--cg-mu)]" />
              </button>

              <AnimatePresence>
                {profileOpen && (
                  <motion.div
                    initial={reduced ? { opacity: 1 } : { opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={reduced ? { opacity: 0 } : { opacity: 0, y: 6 }}
                    transition={{ duration: 0.15 }}
                    className="absolute end-0 mt-2 w-56 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] shadow-xl p-1.5 z-40"
                  >
                    {user && (
                      <div className="px-3 py-2 border-b border-[var(--cg-bd)] mb-1">
                        <div className="text-xs font-semibold text-[var(--cg-fg)] truncate">
                          {user.name}
                        </div>
                        <div className="text-[11px] text-[var(--cg-mu)] truncate">
                          {user.email}
                        </div>
                        <div className="mt-0.5 text-[10px] font-mono uppercase tracking-wider text-[var(--cg-ac)]">
                          {translateRole(user.role, t)}
                        </div>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setProfileOpen(false);
                        navigate('/settings');
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs rounded-[6px] text-[var(--cg-fg)] hover:bg-[var(--cg-bg)]"
                    >
                      <Settings className="w-3.5 h-3.5" />
                      <span>{t('nav.settings')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleLogout}
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs rounded-[6px] text-[var(--cg-hi)] hover:bg-[var(--cg-bg)]"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>{t('nav.signOut')}</span>
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">
          <PageTransition key={location.pathname}>
            <Outlet />
          </PageTransition>
        </main>
      </div>

      {/* Help & Shortcuts Modal */}
      <AnimatePresence>
        {helpOpen && (
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="ContractGuardAI Help and Shortcuts"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={(e) => {
              if (e.target === e.currentTarget) setHelpOpen(false);
            }}
            className="fixed inset-0 z-[70] flex items-center justify-center bg-black/65 backdrop-blur-[2px] p-4"
          >
            <motion.div
              initial={reduced ? { opacity: 1 } : { opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 8 }}
              className="w-full max-w-lg rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] shadow-2xl overflow-hidden"
            >
              <div className="px-5 py-4 border-b border-[var(--cg-bd)] flex items-center justify-between">
                <BrandLogo size="sm" />
                <button
                  type="button"
                  onClick={() => setHelpOpen(false)}
                  className="p-1.5 rounded-[var(--cg-radius)] text-[var(--cg-mu)] hover:text-[var(--cg-fg)]"
                  aria-label={t('common.close')}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-5 space-y-4 text-xs text-[var(--cg-mu)]">
                <div>
                  <h3 className="text-sm font-display font-semibold text-[var(--cg-fg)]">
                    {t('nav.helpShortcuts')}
                  </h3>
                  <p className="mt-1 leading-relaxed">{t('nav.shortcutsTip')}</p>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="p-3 rounded-[var(--cg-radius)] bg-[var(--cg-bg)] border border-[var(--cg-bd)]">
                    <div className="font-semibold text-[var(--cg-fg)]">
                      {t('nav.shortcutsCommandDesc')}
                    </div>
                    <div className="mt-1 font-mono text-[var(--cg-ac)]">Ctrl + K / Cmd + K</div>
                  </div>
                  <div className="p-3 rounded-[var(--cg-radius)] bg-[var(--cg-bg)] border border-[var(--cg-bd)]">
                    <div className="font-semibold text-[var(--cg-fg)]">
                      {t('nav.shortcutsCloseDesc')}
                    </div>
                    <div className="mt-1 font-mono text-[var(--cg-ac)]">ESC</div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[var(--cg-bd)]">
                  <button
                    type="button"
                    onClick={() => {
                      setHelpOpen(false);
                      navigate('/assistant');
                    }}
                    className="px-3 py-1.5 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] text-[var(--cg-fg)] hover:bg-[var(--cg-bg)] font-medium"
                  >
                    {t('assistant.title')}
                  </button>
                  {canUpload && (
                    <button
                      type="button"
                      onClick={() => {
                        setHelpOpen(false);
                        navigate('/upload');
                      }}
                      className="px-3.5 py-1.5 rounded-[var(--cg-radius)] bg-[var(--cg-ac)] text-[var(--cg-acfg)] font-semibold hover:brightness-105"
                    >
                      {t('contracts.uploadNew')}
                    </button>
                  )}
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}
