import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'framer-motion';
import { AuthProvider, useAuth } from '@/hooks/useAuth';
import { ThemeProvider } from '@/hooks/useTheme';
import { ToastProvider } from '@/hooks/useToast';
import { ShopDisplayKiosk } from '@/pages/ShopDisplayKiosk';
import { CustomerLanding } from '@/pages/customer/CustomerLanding';
import { PrintWizard } from '@/pages/customer/PrintWizard';
import { JobTracker } from '@/pages/customer/JobTracker';
import { CustomerHelp } from '@/pages/customer/CustomerHelp';
import { AdminLogin } from '@/pages/admin/AdminLogin';
import { AdminDashboard } from '@/pages/admin/AdminDashboard';
import { JobReviewDetail } from '@/pages/admin/JobReviewDetail';
import { PrintQueuePage } from '@/pages/admin/PrintQueuePage';
import { PrintersPage } from '@/pages/admin/PrintersPage';
import { QrManagementPage } from '@/pages/admin/QrManagementPage';
import { ServicesConfigPage } from '@/pages/admin/ServicesConfigPage';
import { UsersStaffPage } from '@/pages/admin/UsersStaffPage';
import { ReportsPage } from '@/pages/admin/ReportsPage';
import { SettingsPage } from '@/pages/admin/SettingsPage';
import { SuperAdminPanel } from '@/pages/admin/SuperAdminPanel';
import { AdminSubscriptionsPage } from '@/pages/admin/AdminSubscriptionsPage';
import { AdminRetentionPage } from '@/pages/admin/AdminRetentionPage';
import { PricingPage } from '@/pages/PricingPage';
import { SubscriptionDashboardPage } from '@/pages/SubscriptionDashboardPage';
import { ProWorkspacePage } from '@/pages/ProWorkspacePage';
import { AccountLoginPage } from '@/pages/AccountLoginPage';
import { useSubscription } from '@/hooks/useSubscription';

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
            <ToastProvider>
              <BrowserRouter>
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
                  <RequireOperator>
                    <QrManagementPage />
                  </RequireOperator>
                }
              />
              <Route
                path="/admin/services"
                element={
                  <RequireOperator>
                    <ServicesConfigPage />
                  </RequireOperator>
                }
              />
              <Route
                path="/admin/users"
                element={
                  <RequireOperator>
                    <UsersStaffPage />
                  </RequireOperator>
                }
              />
              <Route
                path="/admin/reports"
                element={
                  <RequireOperator>
                    <ReportsPage />
                  </RequireOperator>
                }
              />
              <Route
                path="/admin/settings"
                element={
                  <RequireOperator>
                    <SettingsPage />
                  </RequireOperator>
                }
              />
              <Route
                path="/admin/subscriptions"
                element={
                  <RequireOperator>
                    <AdminSubscriptionsPage />
                  </RequireOperator>
                }
              />
              <Route
                path="/admin/retention"
                element={
                  <RequireOperator>
                    <AdminRetentionPage />
                  </RequireOperator>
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
              </BrowserRouter>
            </ToastProvider>
          </AuthProvider>
        </ThemeProvider>
      </MotionConfig>
    </QueryClientProvider>
  );
}

export default App;
