import React, { Suspense, lazy } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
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

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

function WorkspaceLoader({ fullScreen = false }: { fullScreen?: boolean }) {
  return (
    <div
      className={`${
        fullScreen ? 'min-h-screen bg-[#F5F7FC] dark:bg-[#070B1E]' : 'min-h-[50vh]'
      } flex flex-col items-center justify-center gap-3 text-xs text-[#5A6786] dark:text-[#96A7CC]`}
    >
      <BrandLogo mode="icon" size="lg" />
      <span className="font-mono tracking-wide">Loading ContractGuardAI workspace...</span>
    </div>
  );
}

function ProtectedRoute({
  children,
  allowedRoles,
}: {
  children: React.ReactNode;
  allowedRoles?: UserRole[];
}) {
  const { user, loading } = useAuth();
  if (loading) {
    return <WorkspaceLoader fullScreen />;
  }
  if (!user) {
    return <Navigate to="/auth" replace />;
  }
  if (allowedRoles && !allowedRoles.includes(user.role)) {
    return <Navigate to="/dashboard" replace />;
  }
  return <>{children}</>;
}

function PublicOnlyAuth() {
  const { user, loading } = useAuth();
  if (loading) return <WorkspaceLoader fullScreen />;
  if (user) return <Navigate to="/dashboard" replace />;
  return <AuthPage />;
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
                  <Route
                    path="/"
                    element={
                      <ProtectedRoute>
                        <AppLayout />
                      </ProtectedRoute>
                    }
                  >
                    <Route index element={<Navigate to="/dashboard" replace />} />
                    <Route path="dashboard" element={<DashboardPage />} />
                    <Route path="contracts" element={<ContractsPage />} />
                    <Route path="upload" element={<UploadPage />} />
                    <Route path="workflow" element={<WorkflowPage />} />
                    <Route path="workflow/:analysisId" element={<WorkflowPage />} />
                    <Route path="analysis" element={<AnalysisWorkspacePage />} />
                    <Route path="analysis/:id" element={<AnalysisWorkspacePage />} />
                    <Route path="risks" element={<RiskAssessmentPage />} />
                    <Route path="risks/:analysisId" element={<RiskAssessmentPage />} />
                    <Route path="verification" element={<VerificationPage />} />
                    <Route path="verification/:analysisId" element={<VerificationPage />} />
                    <Route path="review" element={<HumanReviewPage />} />
                    <Route path="models" element={<ModelsPage />} />
                    <Route path="models/compare" element={<ModelComparisonPage />} />
                    <Route path="reports" element={<ReportsPage />} />
                    <Route path="usage" element={<UsagePage />} />
                    <Route path="evaluation" element={<EvaluationPage />} />
                    <Route path="audit" element={<AuditLogsPage />} />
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
