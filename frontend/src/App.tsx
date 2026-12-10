import React, { Suspense, lazy } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ShieldAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router-dom';
import { Permission, ThreeAppRole, hasPermission, toThreeAppRole } from '../../shared/rbac.ts';
import { UserRole } from '../../shared/types.ts';
import { BrandLogo } from './components/branding/BrandLogo.tsx';
import { ToastProvider } from './components/UIPrimitives.tsx';
import { AuthProvider, useAuth } from './contexts/AuthContext.tsx';
import { ThemeProvider } from './contexts/ThemeContext.tsx';
import { AppLayout } from './layouts/AppLayout.tsx';
import { AuthPage } from './pages/AuthPage.tsx';

const DashboardPage = lazy(() =>
  import('./pages/DashboardPage.tsx').then((m) => ({ default: m.DashboardPage }))
);
const ContractsPage = lazy(() =>
  import('./pages/ContractsPage.tsx').then((m) => ({ default: m.ContractsPage }))
);
const UploadPage = lazy(() =>
  import('./pages/UploadPage.tsx').then((m) => ({ default: m.UploadPage }))
);
const WorkflowPage = lazy(() =>
  import('./pages/WorkflowPage.tsx').then((m) => ({ default: m.WorkflowPage }))
);
const AnalysisWorkspacePage = lazy(() =>
  import('./pages/AnalysisWorkspacePage.tsx').then((m) => ({ default: m.AnalysisWorkspacePage }))
);
const RiskAssessmentPage = lazy(() =>
  import('./pages/RiskAssessmentPage.tsx').then((m) => ({ default: m.RiskAssessmentPage }))
);
const VerificationPage = lazy(() =>
  import('./pages/VerificationPage.tsx').then((m) => ({ default: m.VerificationPage }))
);
const HumanReviewPage = lazy(() =>
  import('./pages/HumanReviewPage.tsx').then((m) => ({ default: m.HumanReviewPage }))
);
const ModelsPage = lazy(() =>
  import('./pages/ModelsPage.tsx').then((m) => ({ default: m.ModelsPage }))
);
const ModelComparisonPage = lazy(() =>
  import('./pages/ModelComparisonPage.tsx').then((m) => ({ default: m.ModelComparisonPage }))
);
const ReportsPage = lazy(() =>
  import('./pages/ReportsPage.tsx').then((m) => ({ default: m.ReportsPage }))
);
const UsagePage = lazy(() =>
  import('./pages/UsagePage.tsx').then((m) => ({ default: m.UsagePage }))
);
const EvaluationPage = lazy(() =>
  import('./pages/EvaluationPage.tsx').then((m) => ({ default: m.EvaluationPage }))
);
const AuditLogsPage = lazy(() =>
  import('./pages/AuditLogsPage.tsx').then((m) => ({ default: m.AuditLogsPage }))
);
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage.tsx').then((m) => ({ default: m.SettingsPage }))
);
const AssistantPage = lazy(() =>
  import('./pages/AssistantPage.tsx').then((m) => ({ default: m.AssistantPage }))
);
const AdminPage = lazy(() =>
  import('./pages/AdminPage.tsx').then((m) => ({ default: m.AdminPage }))
);
const BillingPage = lazy(() =>
  import('./pages/BillingPage.tsx').then((m) => ({ default: m.BillingPage }))
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

function WorkspaceLoader({ fullScreen = false }: { fullScreen?: boolean }) {
  const { t } = useTranslation();
  return (
    <div
      className={`${
        fullScreen ? 'min-h-screen bg-[var(--cg-bg)]' : 'min-h-[50vh]'
      } flex flex-col items-center justify-center gap-3 text-xs text-[var(--cg-mu)]`}
    >
      <BrandLogo size="lg" />
      <span className="font-mono tracking-wide">{t('app.loading')}</span>
    </div>
  );
}

function AccessDeniedView() {
  const { t } = useTranslation();
  return (
    <div className="min-h-[60vh] flex items-center justify-center p-6">
      <div className="max-w-md w-full rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-8 text-center space-y-4">
        <div className="w-11 h-11 mx-auto rounded-[var(--cg-radius)] bg-[var(--cg-hib)] text-[var(--cg-hi)] flex items-center justify-center">
          <ShieldAlert className="w-5 h-5" />
        </div>
        <h2 className="text-base font-display font-semibold text-[var(--cg-fg)]">
          {t('accessDenied.title')}
        </h2>
        <p className="text-xs text-[var(--cg-mu)] leading-relaxed">
          {t('accessDenied.description')}
        </p>
        <Link
          to="/dashboard"
          className="inline-flex items-center justify-center px-4 py-2 text-xs font-semibold rounded-[var(--cg-radius)] bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105"
        >
          {t('accessDenied.backToDashboard')}
        </Link>
      </div>
    </div>
  );
}

function ProtectedRoute({
  children,
  allowedRoles,
  requiredPermission,
}: {
  children: React.ReactNode;
  allowedRoles?: UserRole[];
  requiredPermission?: Permission;
}) {
  const { user, loading } = useAuth();
  if (loading) {
    return <WorkspaceLoader fullScreen />;
  }
  if (!user) {
    return <Navigate to="/auth" replace />;
  }
  if (allowedRoles && !allowedRoles.includes(user.role)) {
    return <AccessDeniedView />;
  }
  if (requiredPermission && !hasPermission(user.role, requiredPermission)) {
    return <AccessDeniedView />;
  }
  return <>{children}</>;
}

function PublicOnlyAuth({ portalRole }: { portalRole?: ThreeAppRole }) {
  const { user, loading } = useAuth();
  if (loading) return <WorkspaceLoader fullScreen />;
  if (user) {
    const role = toThreeAppRole(user.role);
    if (role === 'ORGANIZATION_ADMIN') return <Navigate to="/admin/dashboard" replace />;
    if (role === 'LEGAL_REVIEWER') return <Navigate to="/reviewer/dashboard" replace />;
    return <Navigate to="/user/dashboard" replace />;
  }
  return <AuthPage portalRole={portalRole} />;
}

function DashboardRedirect() {
  const { user } = useAuth();
  if (!user) return <Navigate to="/auth" replace />;
  const role = toThreeAppRole(user.role);
  if (role === 'ORGANIZATION_ADMIN') return <Navigate to="/admin/dashboard" replace />;
  if (role === 'LEGAL_REVIEWER') return <Navigate to="/reviewer/dashboard" replace />;
  return <Navigate to="/user/dashboard" replace />;
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <ToastProvider>
          <AuthProvider>
            <BrowserRouter>
              <Suspense fallback={<WorkspaceLoader />}>
                <Routes>
                  <Route path="/auth" element={<PublicOnlyAuth />} />
                  <Route path="/login" element={<PublicOnlyAuth />} />
                  <Route path="/login/user" element={<PublicOnlyAuth portalRole="STANDARD_USER" />} />
                  <Route path="/login/reviewer" element={<PublicOnlyAuth portalRole="LEGAL_REVIEWER" />} />
                  <Route path="/login/admin" element={<PublicOnlyAuth portalRole="ORGANIZATION_ADMIN" />} />
                  <Route
                    path="/"
                    element={
                      <ProtectedRoute>
                        <AppLayout />
                      </ProtectedRoute>
                    }
                  >
                    <Route index element={<Navigate to="/dashboard" replace />} />
                    <Route path="dashboard" element={<DashboardRedirect />} />
                    <Route path="user/dashboard" element={<DashboardPage roleView="STANDARD_USER" />} />
                    <Route
                      path="reviewer/dashboard"
                      element={
                        <ProtectedRoute requiredPermission="contracts:read_org">
                          <DashboardPage roleView="LEGAL_REVIEWER" />
                        </ProtectedRoute>
                      }
                    />
                    <Route
                      path="admin/dashboard"
                      element={
                        <ProtectedRoute requiredPermission="admin:users">
                          <DashboardPage roleView="ORGANIZATION_ADMIN" />
                        </ProtectedRoute>
                      }
                    />
                    <Route path="contracts" element={<ContractsPage />} />
                    <Route path="contracts/:contractId" element={<AnalysisWorkspacePage />} />
                    <Route
                      path="upload"
                      element={
                        <ProtectedRoute requiredPermission="contracts:upload">
                          <UploadPage />
                        </ProtectedRoute>
                      }
                    />
                    <Route
                      path="assistant"
                      element={
                        <ProtectedRoute requiredPermission="assistant:chat">
                          <AssistantPage />
                        </ProtectedRoute>
                      }
                    />
                    <Route path="workflow" element={<WorkflowPage />} />
                    <Route path="workflow/:analysisId" element={<WorkflowPage />} />
                    <Route path="analysis" element={<AnalysisWorkspacePage />} />
                    <Route path="analysis/:id" element={<AnalysisWorkspacePage />} />
                    <Route path="risks" element={<RiskAssessmentPage />} />
                    <Route path="risks/:analysisId" element={<RiskAssessmentPage />} />
                    <Route path="verification" element={<VerificationPage />} />
                    <Route path="verification/:analysisId" element={<VerificationPage />} />
                    <Route
                      path="review"
                      element={
                        <ProtectedRoute requiredPermission="reviews:read">
                          <HumanReviewPage />
                        </ProtectedRoute>
                      }
                    />
                    <Route
                      path="models"
                      element={
                        <ProtectedRoute requiredPermission="models:read">
                          <ModelsPage />
                        </ProtectedRoute>
                      }
                    />
                    <Route
                      path="models/compare"
                      element={
                        <ProtectedRoute requiredPermission="models:read">
                          <ModelComparisonPage />
                        </ProtectedRoute>
                      }
                    />
                    <Route path="reports" element={<ReportsPage />} />
                    <Route path="usage" element={<UsagePage />} />
                    <Route
                      path="evaluation"
                      element={
                        <ProtectedRoute requiredPermission="evaluation:read">
                          <EvaluationPage />
                        </ProtectedRoute>
                      }
                    />
                    <Route
                      path="audit"
                      element={
                        <ProtectedRoute requiredPermission="audit:read_own">
                          <AuditLogsPage />
                        </ProtectedRoute>
                      }
                    />
                    <Route
                      path="admin"
                      element={
                        <ProtectedRoute requiredPermission="admin:users">
                          <AdminPage />
                        </ProtectedRoute>
                      }
                    />
                    <Route
                      path="billing"
                      element={
                        <ProtectedRoute requiredPermission="billing:read">
                          <BillingPage />
                        </ProtectedRoute>
                      }
                    />
                    <Route path="settings" element={<SettingsPage />} />
                  </Route>
                  <Route path="*" element={<Navigate to="/dashboard" replace />} />
                </Routes>
              </Suspense>
            </BrowserRouter>
          </AuthProvider>
        </ToastProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
