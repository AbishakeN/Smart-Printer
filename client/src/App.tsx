import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'framer-motion';
import { AuthProvider, useAuth } from '@/hooks/useAuth';
import { ActivePrinterProvider } from '@/hooks/useActivePrinter';
import { ThemeProvider } from '@/hooks/useTheme';
import { ToastProvider } from '@/hooks/useToast';
import { ShopDisplayKiosk } from '@/pages/ShopDisplayKiosk';
import { CustomerLanding } from '@/pages/customer/CustomerLanding';
import { PrintWizard } from '@/pages/customer/PrintWizard';
import { JobTracker } from '@/pages/customer/JobTracker';
import { CustomerHelp } from '@/pages/customer/CustomerHelp';
import { useSubscription } from '@/hooks/useSubscription';

const AdminLogin = lazy(() => import('@/pages/admin/AdminLogin').then((m) => ({ default: m.AdminLogin })));
const AdminDashboard = lazy(() => import('@/pages/admin/AdminDashboard').then((m) => ({ default: m.AdminDashboard })));
const JobReviewDetail = lazy(() => import('@/pages/admin/JobReviewDetail').then((m) => ({ default: m.JobReviewDetail })));
const PrintQueuePage = lazy(() => import('@/pages/admin/PrintQueuePage').then((m) => ({ default: m.PrintQueuePage })));
const PrintersPage = lazy(() => import('@/pages/admin/PrintersPage').then((m) => ({ default: m.PrintersPage })));
const QrManagementPage = lazy(() => import('@/pages/admin/QrManagementPage').then((m) => ({ default: m.QrManagementPage })));
const ServicesConfigPage = lazy(() => import('@/pages/admin/ServicesConfigPage').then((m) => ({ default: m.ServicesConfigPage })));
const UsersStaffPage = lazy(() => import('@/pages/admin/UsersStaffPage').then((m) => ({ default: m.UsersStaffPage })));
const ReportsPage = lazy(() => import('@/pages/admin/ReportsPage').then((m) => ({ default: m.ReportsPage })));
const SettingsPage = lazy(() => import('@/pages/admin/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const SuperAdminPanel = lazy(() => import('@/pages/admin/SuperAdminPanel').then((m) => ({ default: m.SuperAdminPanel })));
const AdminSubscriptionsPage = lazy(() =>
  import('@/pages/admin/AdminSubscriptionsPage').then((m) => ({ default: m.AdminSubscriptionsPage }))
);
const AdminRetentionPage = lazy(() =>
  import('@/pages/admin/AdminRetentionPage').then((m) => ({ default: m.AdminRetentionPage }))
);
const PricingPage = lazy(() => import('@/pages/PricingPage').then((m) => ({ default: m.PricingPage })));
const SubscriptionDashboardPage = lazy(() =>
  import('@/pages/SubscriptionDashboardPage').then((m) => ({ default: m.SubscriptionDashboardPage }))
);
const ProWorkspacePage = lazy(() => import('@/pages/ProWorkspacePage').then((m) => ({ default: m.ProWorkspacePage })));
const AccountLoginPage = lazy(() => import('@/pages/AccountLoginPage').then((m) => ({ default: m.AccountLoginPage })));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 20_000,
      refetchOnWindowFocus: false,
    },
  },
});

function RequireOperator({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-slate-500">
        Verifying admin session...
      </div>
    );
  }
  if (!user || !['super_admin', 'admin', 'staff'].includes(user.role)) {
    return <Navigate to="/admin/login" replace />;
  }
  return <>{children}</>;
}

function RequireShopAdmin({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-slate-500">
        Verifying admin session...
      </div>
    );
  }
  if (!user || !['super_admin', 'admin', 'staff'].includes(user.role)) {
    return <Navigate to="/admin/login" replace />;
  }
  if (!['super_admin', 'admin'].includes(user.role)) {
    return <Navigate to="/admin" replace />;
  }
  return <>{children}</>;
}

function RequireSuperAdmin({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-slate-500">
        Verifying super admin session...
      </div>
    );
  }
  if (!user || user.role !== 'super_admin') {
    return <Navigate to="/admin" replace />;
  }
  return <>{children}</>;
}

function RequireSubscription({ children }: { children: React.ReactNode }) {
  const { user, loading: authLoading } = useAuth();
  const { hasAccess, isLoading: subLoading } = useSubscription();

  if (authLoading || (user && subLoading)) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-slate-500">
        Checking subscription access...
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/account/login?redirect=/pro" replace />;
  }

  if (user.role === 'super_admin') {
    return <>{children}</>;
  }

  if (!hasAccess) {
    return <Navigate to="/pricing?reason=subscription_required" replace />;
  }

  return <>{children}</>;
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <MotionConfig reducedMotion="user">
        <ThemeProvider>
          <AuthProvider>
            <ActivePrinterProvider>
              <ToastProvider>
              <BrowserRouter>
                <Suspense
                  fallback={
                    <div className="flex min-h-screen items-center justify-center text-sm text-[var(--color-text-secondary)]">
                      Loading Express Print...
                    </div>
                  }
                >
            <Routes>
              {/* First screen at the shop: Large QR display */}
              <Route path="/" element={<ShopDisplayKiosk />} />

              {/* Subscription Plans, Checkout & Protected Pro Workspace */}
              <Route path="/pricing" element={<PricingPage />} />
              <Route path="/account/login" element={<AccountLoginPage />} />
              <Route path="/subscription" element={<SubscriptionDashboardPage />} />
              <Route
                path="/pro"
                element={
                  <RequireSubscription>
                    <ProWorkspacePage />
                  </RequireSubscription>
                }
              />

              {/* Customer QR Landing & 7-step mobile-first print workflow */}
              <Route path="/print/shop/:shopId" element={<CustomerLanding />} />
              <Route path="/print/shop/:shopId/new" element={<PrintWizard />} />
              <Route path="/print/shop/:shopId/edit/:jobId" element={<PrintWizard />} />
              <Route path="/print/shop/:shopId/jobs" element={<JobTracker />} />
              <Route path="/print/shop/:shopId/job/:jobId" element={<JobTracker />} />
              <Route path="/print/shop/:shopId/help" element={<CustomerHelp />} />

              {/* Admin Authentication & Protected Panel */}
              <Route path="/admin/login" element={<AdminLogin />} />
              <Route
                path="/admin"
                element={
                  <RequireOperator>
                    <AdminDashboard title="Admin Dashboard" />
                  </RequireOperator>
                }
              />
              <Route
                path="/admin/pending"
                element={
                  <RequireOperator>
                    <AdminDashboard presetFilter="pending_review" title="Pending Approvals" />
                  </RequireOperator>
                }
              />
              <Route
                path="/admin/jobs"
                element={
                  <RequireOperator>
                    <AdminDashboard presetFilter="all" title="All Print Jobs" />
                  </RequireOperator>
                }
              />
              <Route
                path="/admin/completed"
                element={
                  <RequireOperator>
                    <AdminDashboard presetFilter="completed" title="Completed Jobs" />
                  </RequireOperator>
                }
              />
              <Route
                path="/admin/rejected"
                element={
                  <RequireOperator>
                    <AdminDashboard presetFilter="rejected" title="Rejected Jobs" />
                  </RequireOperator>
                }
              />
              <Route
                path="/admin/jobs/:jobId"
                element={
                  <RequireOperator>
                    <JobReviewDetail />
                  </RequireOperator>
                }
              />
              <Route
                path="/admin/queue"
                element={
                  <RequireOperator>
                    <PrintQueuePage />
                  </RequireOperator>
                }
              />
              <Route
                path="/admin/printers"
                element={
                  <RequireOperator>
                    <PrintersPage />
                  </RequireOperator>
                }
              />
              <Route
                path="/admin/qr"
                element={
                  <RequireShopAdmin>
                    <QrManagementPage />
                  </RequireShopAdmin>
                }
              />
              <Route
                path="/admin/services"
                element={
                  <RequireShopAdmin>
                    <ServicesConfigPage />
                  </RequireShopAdmin>
                }
              />
              <Route
                path="/admin/users"
                element={
                  <RequireShopAdmin>
                    <UsersStaffPage />
                  </RequireShopAdmin>
                }
              />
              <Route
                path="/admin/reports"
                element={
                  <RequireShopAdmin>
                    <ReportsPage />
                  </RequireShopAdmin>
                }
              />
              <Route
                path="/admin/settings"
                element={
                  <RequireShopAdmin>
                    <SettingsPage />
                  </RequireShopAdmin>
                }
              />
              <Route
                path="/admin/subscriptions"
                element={
                  <RequireShopAdmin>
                    <AdminSubscriptionsPage />
                  </RequireShopAdmin>
                }
              />
              <Route
                path="/admin/retention"
                element={
                  <RequireShopAdmin>
                    <AdminRetentionPage />
                  </RequireShopAdmin>
                }
              />
              <Route
                path="/admin/super"
                element={
                  <RequireSuperAdmin>
                    <SuperAdminPanel />
                  </RequireSuperAdmin>
                }
              />
            </Routes>
                </Suspense>
              </BrowserRouter>
              </ToastProvider>
            </ActivePrinterProvider>
          </AuthProvider>
        </ThemeProvider>
      </MotionConfig>
    </QueryClientProvider>
  );
}

export default App;
