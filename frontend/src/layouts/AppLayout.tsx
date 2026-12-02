import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bell,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Cpu,
  FileCheck2,
  FileSearch,
  FileText,
  FlaskConical,
  FolderOpen,
  GitBranch,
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
  X,
} from 'lucide-react';
import { PageTransition } from '../animations/motion.tsx';
import { BrandLogo } from '../components/branding/BrandLogo.tsx';
import { CommandPalette } from '../components/navigation/CommandPalette.tsx';
import { useAuth } from '../contexts/AuthContext.tsx';
import { ThemeMode, useTheme } from '../contexts/ThemeContext.tsx';
import { apiRequest } from '../services/api.ts';

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  roles?: Array<'LEGAL_REVIEWER' | 'USER'>;
  end?: boolean;
}

interface NavGroup {
  id: string;
  label: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    id: 'main',
    label: 'Main Navigation',
    items: [
      { to: '/dashboard', label: 'Overview', icon: LayoutDashboard },
      { to: '/contracts', label: 'Contracts', icon: FolderOpen },
      { to: '/upload', label: 'Upload Contract', icon: Upload },
      { to: '/analysis', label: 'AI Analysis', icon: FileText },
      { to: '/verification', label: 'Verification Center', icon: ShieldCheck },
      { to: '/review', label: 'Review & Approvals', icon: UserCheck },
      { to: '/reports', label: 'Reports', icon: FileCheck2 },
    ],
  },
  {
    id: 'intelligence',
    label: 'Intelligence',
    items: [
      { to: '/risks', label: 'Risk Assessment', icon: AlertTriangle },
      { to: '/workflow', label: 'Workflow Trace', icon: GitBranch },
      { to: '/models', label: 'Model Registry', icon: Cpu, end: true },
      { to: '/models/compare', label: 'Model Comparison', icon: Scale },
      { to: '/evaluation', label: 'Evaluation Lab', icon: FlaskConical },
    ],
  },
  {
    id: 'workspace',
    label: 'Workspace',
    items: [
      { to: '/usage', label: 'Usage & Costs', icon: BarChart3 },
      { to: '/audit', label: 'Audit Logs', icon: FileSearch },
      { to: '/settings', label: 'Settings', icon: Settings },
    ],
  },
];

const ROUTE_TITLES: Record<string, string> = {
  '/dashboard': 'Overview',
  '/contracts': 'Contracts',
  '/upload': 'Upload Contract',
  '/workflow': 'Workflow Trace',
  '/analysis': 'AI Analysis',
  '/risks': 'Risk Assessment',
  '/verification': 'Verification Center',
  '/review': 'Review & Approvals',
  '/models': 'Model Registry',
  '/models/compare': 'Model Comparison',
  '/reports': 'Reports',
  '/usage': 'Usage & Costs',
  '/evaluation': 'Evaluation Lab',
  '/audit': 'Audit Logs',
  '/settings': 'Settings',
};

export function AppLayout() {
  const { user, logout } = useAuth();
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

  const notifRef = useRef<HTMLDivElement | null>(null);
  const profileRef = useRef<HTMLDivElement | null>(null);
  const themeRef = useRef<HTMLDivElement | null>(null);

  const location = useLocation();
  const navigate = useNavigate();

  const { data: dashSummary } = useQuery({
    queryKey: ['dashboard'],
    enabled: Boolean(user),
    queryFn: () =>
      apiRequest<{
        metrics: { pendingReviews: number };
        recentActivity: Array<{ id: string; provider: string; operation: string; status: string; createdAt: string }>;
        providerHealth: Array<{ provider: string; configured: boolean; status: string }>;
      }>('/dashboard'),
  });

  const { data: reviewSummary } = useQuery({
    queryKey: ['review-queue'],
    enabled: Boolean(user),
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
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  const segments = location.pathname.split('/').filter(Boolean);
  const exactRoute = '/' + segments.slice(0, 2).join('/');
  const basePath = '/' + (segments[0] || 'dashboard');
  const currentTitle = ROUTE_TITLES[exactRoute] || ROUTE_TITLES[basePath] || 'Workspace';

  const configuredCount = (dashSummary?.providerHealth || []).filter((p) => p.configured).length;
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

  const toggleGroup = (id: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const renderSidebarContent = (isMobile = false) => {
    const compact = collapsed && !isMobile;
    return (
      <div className="flex flex-col h-full bg-[#0B1230] text-[#E6EEFF]">
        {/* Brand */}
        <div className="h-16 px-3.5 flex items-center justify-between border-b border-[#1E2A4A] shrink-0">
          <button
            type="button"
            onClick={() => {
              navigate('/dashboard');
              if (isMobile) setMobileOpen(false);
            }}
            className="flex items-center overflow-hidden text-left focus:outline-none"
          >
            <BrandLogo
              size="sm"
              variant="dark"
              mode={compact ? 'icon' : 'full'}
              subtitle={compact ? undefined : 'Contract AI'}
            />
          </button>
          {!isMobile ? (
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              className="p-1.5 rounded-lg text-[#96A7CC] hover:text-white hover:bg-white/10 transition-colors shrink-0"
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              title={collapsed ? 'Expand navigation' : 'Collapse navigation'}
            >
              {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="p-1.5 rounded-lg text-[#96A7CC] hover:text-white"
              aria-label="Close navigation"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* Navigation Groups */}
        <nav aria-label="Primary navigation" className="flex-1 overflow-y-auto px-3 py-4 space-y-4">
          {NAV_GROUPS.map((group) => {
            const visibleItems = group.items.filter(
              (item) => !item.roles || (user?.role && item.roles.includes(user.role))
            );
            if (visibleItems.length === 0) return null;
            const groupClosed = !compact && Boolean(collapsedGroups[group.id]);

            return (
              <div key={group.id}>
                {!compact && (
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.id)}
                    className="w-full px-2.5 mb-1.5 flex items-center justify-between text-[11px] font-semibold tracking-wide text-[#7E92BD] hover:text-[#CFE0FF] transition-colors"
                  >
                    <span>{group.label}</span>
                    <ChevronDown
                      className={`w-3.5 h-3.5 transition-transform ${groupClosed ? '-rotate-90' : ''}`}
                    />
                  </button>
                )}

                {!groupClosed && (
                  <div className="space-y-0.5">
                    {visibleItems.map((item) => {
                      const Icon = item.icon;
                      return (
                        <NavLink
                          key={item.to}
                          to={item.to}
                          end={item.end}
                          onClick={() => isMobile && setMobileOpen(false)}
                          title={compact ? item.label : undefined}
                          className={({ isActive }) =>
                            `relative flex items-center ${
                              compact ? 'justify-center px-2' : 'gap-2.5 px-2.5'
                            } py-2 rounded-lg text-[13px] font-medium transition-all whitespace-nowrap ${
                              isActive
                                ? 'bg-[#246BFD]/20 text-white shadow-xs'
                                : 'text-[#BAC9E8] hover:bg-white/6 hover:text-white'
                            }`
                          }
                        >
                          {({ isActive }) => (
                            <>
                              {isActive && (
                                <motion.span
                                  layoutId={isMobile ? 'active-nav-mobile' : 'active-nav-desktop'}
                                  transition={{ duration: reduced ? 0 : 0.2 }}
                                  className="absolute left-0 top-1.5 bottom-1.5 w-1 rounded-r bg-gradient-to-b from-[#19D5E8] to-[#246BFD]"
                                />
                              )}
                              <Icon
                                className={`w-4 h-4 shrink-0 ${
                                  isActive ? 'text-[#19D5E8]' : 'text-[#8DA2CF]'
                                }`}
                              />
                              {!compact && <span className="truncate">{item.label}</span>}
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
        <div className="p-3 border-t border-[#1E2A4A] shrink-0">
          {!compact && user && (
            <div className="px-2.5 py-2 mb-1.5 rounded-lg bg-[#15204B]/70 border border-[#1E2A4A]">
              <div className="text-xs font-semibold text-white truncate">{user.name}</div>
              <div className="text-[11px] text-[#96A7CC] truncate">
                {user.email}
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={handleLogout}
            title={compact ? 'Sign out' : undefined}
            className={`w-full flex items-center ${
              compact ? 'justify-center px-2' : 'gap-2.5 px-2.5'
            } py-2 rounded-lg text-xs font-medium text-[#BAC9E8] hover:bg-white/8 hover:text-white transition-colors whitespace-nowrap`}
          >
            <LogOut className="w-4 h-4 shrink-0 text-[#8DA2CF]" />
            {!compact && <span>Sign out</span>}
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen flex bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD]">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:flex flex-col shrink-0 border-r border-[#1E2A4A] transition-all duration-200 ${
          collapsed ? 'w-[74px]' : 'w-[260px]'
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
              className="fixed inset-0 bg-[#0B1230]/65 backdrop-blur-[2px]"
            />
            <motion.aside
              initial={reduced ? { opacity: 1 } : { x: '-100%' }}
              animate={{ x: 0 }}
              exit={reduced ? { opacity: 0 } : { x: '-100%' }}
              transition={{ duration: reduced ? 0 : 0.22 }}
              className="relative w-68 max-w-[82vw] z-10 h-full shadow-2xl"
            >
              {renderSidebarContent(true)}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 px-4 sm:px-6 border-b border-[#E2E8F4] dark:border-[#1E2A4A] bg-white/95 dark:bg-[#0F1738]/95 backdrop-blur-sm flex items-center justify-between gap-4 shrink-0 sticky top-0 z-30">
          {/* Breadcrumbs + Mobile Toggle */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 rounded-lg text-[#0B1230] dark:text-[#F1F5FD] hover:bg-[#EDF1FA] dark:hover:bg-[#15204B]"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-[#5A6786] dark:text-[#96A7CC] hidden sm:inline whitespace-nowrap font-medium">
                ContractGuardAI
              </span>
              <span className="text-[#D0D8EA] dark:text-[#2A3960] hidden sm:inline">/</span>
              <h1 className="font-display font-bold text-lg sm:text-xl text-[#0B1230] dark:text-[#F1F5FD] truncate">
                {currentTitle}
              </h1>
            </div>
          </div>

          {/* Right Controls */}
          <div className="flex items-center gap-2 shrink-0">
            {/* Global Search / Command Palette Trigger */}
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="flex items-center gap-2 px-3 py-1.5 text-xs rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#5A6786] dark:text-[#96A7CC] hover:border-[#246BFD] dark:hover:border-[#19D5E8] transition-colors whitespace-nowrap"
              aria-label="Open command palette"
            >
              <Search className="w-3.5 h-3.5 shrink-0 text-[#246BFD] dark:text-[#19D5E8]" />
              <span className="hidden md:inline">Search...</span>
              <kbd className="hidden sm:inline font-mono text-[10px] px-1.5 py-0.5 rounded border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738]">
                Ctrl K
              </kbd>
            </button>

            {/* Provider Health Summary */}
            <button
              type="button"
              onClick={() => navigate('/models')}
              className="hidden xl:inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] text-[#0B1230] dark:text-[#F1F5FD] hover:bg-[#F5F7FC] dark:hover:bg-[#15204B] whitespace-nowrap transition-colors"
              title="Inspect AI provider health and routing"
            >
              <Activity className="w-3.5 h-3.5 text-[#13C7A5]" />
              <span className="font-mono tabular-nums">{configuredCount}/4 Providers</span>
            </button>

            {/* Help & Shortcuts */}
            <button
              type="button"
              onClick={() => setHelpOpen(true)}
              className="p-2 rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] text-[#5A6786] hover:text-[#246BFD] dark:text-[#96A7CC] dark:hover:text-[#19D5E8] hover:bg-[#F5F7FC] dark:hover:bg-[#15204B] transition-colors"
              aria-label="Platform guide and keyboard shortcuts"
              title="Help & Keyboard Shortcuts"
            >
              <HelpCircle className="w-4 h-4" />
            </button>

            {/* Notification Center */}
            <div ref={notifRef} className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((v) => !v)}
                className="relative p-2 rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] text-[#0B1230] dark:text-[#F1F5FD] hover:bg-[#F5F7FC] dark:hover:bg-[#15204B] transition-colors"
                aria-label="Notification center"
              >
                <Bell className="w-4 h-4" />
                {notificationCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#FF9F43] text-[#0B1230] text-[10px] font-mono font-bold flex items-center justify-center tabular-nums">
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
                    className="absolute right-0 mt-2 w-80 rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] shadow-xl overflow-hidden z-40"
                  >
                    <div className="px-4 py-3 border-b border-[#E2E8F4] dark:border-[#1E2A4A] flex items-center justify-between">
                      <span className="text-xs font-semibold text-[#0B1230] dark:text-[#F1F5FD]">
                        Governance Alerts ({notificationCount})
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setNotifOpen(false);
                          navigate('/review');
                        }}
                        className="text-xs font-medium text-[#246BFD] dark:text-[#19D5E8] hover:underline"
                      >
                        Review Queue
                      </button>
                    </div>
                    <div className="max-h-80 overflow-y-auto divide-y divide-[#E2E8F4] dark:divide-[#1E2A4A]">
                      {notificationCount === 0 ? (
                        <div className="p-6 text-center text-xs text-[#5A6786] dark:text-[#96A7CC]">
                          No alerts.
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
                              className="w-full px-4 py-3 text-left hover:bg-[#F5F7FC] dark:hover:bg-[#15204B] transition-colors"
                            >
                              <div
                                className={`text-xs font-semibold font-mono ${
                                  item.finding.severity === 'CRITICAL'
                                    ? 'text-[#E5484D] dark:text-[#F87171]'
                                    : item.finding.severity === 'HIGH'
                                      ? 'text-[#F97316] dark:text-[#FB923C]'
                                      : item.finding.severity === 'MEDIUM'
                                        ? 'text-[#C4820A] dark:text-[#FBBF24]'
                                        : 'text-[#246BFD] dark:text-[#19D5E8]'
                                }`}
                              >
                                {item.finding.severity} · PENDING REVIEW
                              </div>
                              <div className="text-xs font-medium text-[#0B1230] dark:text-[#F1F5FD] truncate mt-0.5">
                                {item.finding.title}
                              </div>
                              <div className="text-[11px] text-[#5A6786] dark:text-[#96A7CC] truncate">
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
                              className="w-full px-4 py-3 text-left hover:bg-[#F5F7FC] dark:hover:bg-[#15204B] transition-colors"
                            >
                              <div className="text-xs font-semibold text-[#E5484D] dark:text-[#F87171] font-mono">
                                {ex.provider} · {ex.status}
                              </div>
                              <div className="text-xs text-[#0B1230] dark:text-[#F1F5FD] truncate mt-0.5">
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
                className="p-2 rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] text-[#0B1230] dark:text-[#F1F5FD] hover:bg-[#F5F7FC] dark:hover:bg-[#15204B] transition-colors"
                aria-label="Theme selector"
                title={`Theme: ${theme}`}
              >
                {resolvedTheme === 'dark' ? (
                  <Moon className="w-4 h-4 text-[#19D5E8]" />
                ) : (
                  <Sun className="w-4 h-4 text-[#FF9F43]" />
                )}
              </button>
              <AnimatePresence>
                {themeMenuOpen && (
                  <motion.div
                    initial={reduced ? { opacity: 1 } : { opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={reduced ? { opacity: 0 } : { opacity: 0, y: 6 }}
                    transition={{ duration: 0.15 }}
                    className="absolute right-0 mt-2 w-48 rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] shadow-xl p-1 z-40"
                  >
                    {(
                      [
                        ['light', 'Soft Daylight (Light)', Sun],
                        ['dark', 'Midnight Navy (Dark)', Moon],
                        ['system', 'System Default', Monitor],
                      ] as Array<[ThemeMode, string, React.ComponentType<{ className?: string }>]>
                    ).map(([mode, label, Icon]) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => {
                          setTheme(mode);
                          setThemeMenuOpen(false);
                        }}
                        className={`w-full flex items-center gap-2 px-2.5 py-2 text-xs rounded-lg transition-colors ${
                          theme === mode
                            ? 'bg-[#246BFD]/12 dark:bg-[#246BFD]/25 text-[#246BFD] dark:text-white font-semibold'
                            : 'text-[#0B1230] dark:text-[#F1F5FD] hover:bg-[#F5F7FC] dark:hover:bg-[#15204B]'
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
                className="flex items-center gap-2 pl-1.5 pr-2.5 py-1 rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] hover:bg-[#F5F7FC] dark:hover:bg-[#15204B] transition-colors"
                aria-label="User menu"
              >
                <span className="w-6 h-6 rounded-md bg-gradient-to-br from-[#246BFD] to-[#7957FF] text-white text-[11px] font-bold flex items-center justify-center">
                  {initials}
                </span>
                <span className="hidden md:inline text-xs font-medium text-[#0B1230] dark:text-[#F1F5FD] max-w-[110px] truncate">
                  {user?.name}
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-[#5A6786] dark:text-[#96A7CC]" />
              </button>

              <AnimatePresence>
                {profileOpen && (
                  <motion.div
                    initial={reduced ? { opacity: 1 } : { opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={reduced ? { opacity: 0 } : { opacity: 0, y: 6 }}
                    transition={{ duration: 0.15 }}
                    className="absolute right-0 mt-2 w-56 rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] shadow-xl p-1.5 z-40"
                  >
                    {user && (
                      <div className="px-3 py-2 border-b border-[#E2E8F4] dark:border-[#1E2A4A] mb-1">
                        <div className="text-xs font-semibold text-[#0B1230] dark:text-[#F1F5FD] truncate">
                          {user.name}
                        </div>
                        <div className="text-[11px] text-[#5A6786] dark:text-[#96A7CC] truncate">
                          {user.email}
                        </div>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setProfileOpen(false);
                        navigate('/settings');
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs rounded-lg text-[#0B1230] dark:text-[#F1F5FD] hover:bg-[#F5F7FC] dark:hover:bg-[#15204B]"
                    >
                      <Settings className="w-3.5 h-3.5" />
                      <span>Settings & Routing</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleLogout}
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs rounded-lg text-[#E5484D] dark:text-[#F87171] hover:bg-[#F5F7FC] dark:hover:bg-[#15204B]"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>Sign out</span>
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
            className="fixed inset-0 z-[70] flex items-center justify-center bg-[#0B1230]/60 backdrop-blur-[2px] p-4"
          >
            <motion.div
              initial={reduced ? { opacity: 1 } : { opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 8 }}
              className="w-full max-w-lg rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] shadow-2xl overflow-hidden"
            >
              <div className="px-5 py-4 border-b border-[#E2E8F4] dark:border-[#1E2A4A] flex items-center justify-between">
                <BrandLogo size="sm" />
                <button
                  type="button"
                  onClick={() => setHelpOpen(false)}
                  className="p-1.5 rounded-lg text-[#5A6786] hover:text-[#0B1230] dark:text-[#96A7CC] dark:hover:text-white"
                  aria-label="Close help dialog"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-5 space-y-4 text-xs text-[#5A6786] dark:text-[#96A7CC]">
                <div>
                  <h3 className="text-sm font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
                    Verification Pipeline
                  </h3>
                  <p className="mt-1 leading-relaxed">
                    Uploaded contracts run through preprocessing, clause extraction, quote grounding, cross-provider verification, and deterministic scoring.
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="p-3 rounded-lg bg-[#F5F7FC] dark:bg-[#15204B] border border-[#E2E8F4] dark:border-[#1E2A4A]">
                    <div className="font-semibold text-[#0B1230] dark:text-[#F1F5FD]">Command Palette</div>
                    <div className="mt-1 font-mono text-[#246BFD] dark:text-[#19D5E8]">Ctrl + K / Cmd + K</div>
                  </div>
                  <div className="p-3 rounded-lg bg-[#F5F7FC] dark:bg-[#15204B] border border-[#E2E8F4] dark:border-[#1E2A4A]">
                    <div className="font-semibold text-[#0B1230] dark:text-[#F1F5FD]">Close Drawers</div>
                    <div className="mt-1 font-mono text-[#246BFD] dark:text-[#19D5E8]">ESC</div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[#E2E8F4] dark:border-[#1E2A4A]">
                  <button
                    type="button"
                    onClick={() => {
                      setHelpOpen(false);
                      navigate('/evaluation');
                    }}
                    className="px-3 py-1.5 rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] text-[#0B1230] dark:text-[#F1F5FD] hover:bg-[#F5F7FC] dark:hover:bg-[#15204B] font-medium"
                  >
                    Open Evaluation Lab
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setHelpOpen(false);
                      navigate('/upload');
                    }}
                    className="px-3.5 py-1.5 rounded-lg bg-gradient-to-r from-[#246BFD] to-[#19D5E8] text-white font-semibold"
                  >
                    Upload Contract
                  </button>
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
