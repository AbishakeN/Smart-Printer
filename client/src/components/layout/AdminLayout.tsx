import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  LayoutDashboard,
  Clock,
  Printer,
  ListChecks,
  CheckCircle2,
  XCircle,
  QrCode,
  Layers,
  Users,
  BarChart3,
  Settings,
  LogOut,
  Menu,
  X,
  MonitorPlay,
  ShieldCheck,
  Search,
  Bell,
  ChevronDown,
  CreditCard,
} from 'lucide-react';
import type { NotificationItem } from '@smartprint/shared';
import { useActivePrinter } from '@/hooks/useActivePrinter';
import { useAuth } from '@/hooks/useAuth';
import { ThemeToggle } from '@/hooks/useTheme';
import { apiFetch } from '@/lib/api';
import { cn } from '@/lib/utils';

const adminNav: Array<{ label: string; to: string; icon: React.ComponentType<{ className?: string }>; adminOnly?: boolean }> = [
  { label: 'Dashboard', to: '/admin', icon: LayoutDashboard },
  { label: 'Pending Approvals', to: '/admin/pending', icon: Clock },
  { label: 'Print Queue', to: '/admin/queue', icon: Printer },
  { label: 'All Jobs', to: '/admin/jobs', icon: ListChecks },
  { label: 'Completed Jobs', to: '/admin/completed', icon: CheckCircle2 },
  { label: 'Rejected Jobs', to: '/admin/rejected', icon: XCircle },
  { label: 'Printers', to: '/admin/printers', icon: Printer },
  { label: 'QR Code Management', to: '/admin/qr', icon: QrCode, adminOnly: true },
  { label: 'Printing Services', to: '/admin/services', icon: Layers, adminOnly: true },
  { label: 'Users & Staff', to: '/admin/users', icon: Users, adminOnly: true },
  { label: 'Subscriptions', to: '/admin/subscriptions', icon: CreditCard, adminOnly: true },
  { label: 'Retention & WhatsApp', to: '/admin/retention', icon: ShieldCheck, adminOnly: true },
  { label: 'Reports', to: '/admin/reports', icon: BarChart3, adminOnly: true },
  { label: 'Settings', to: '/admin/settings', icon: Settings, adminOnly: true },
];

function resolvePageTitle(pathname: string): string {
  if (pathname.startsWith('/admin/super')) return 'Super Admin Panel';
  if (pathname.startsWith('/admin/jobs/')) return 'Job Review & Editor';
  const found = adminNav.find((n) =>
    n.to === '/admin' ? pathname === '/admin' : pathname.startsWith(n.to)
  );
  return found?.label ?? 'Admin Workspace';
}

export function AdminLayout({
  pageTitle,
  children,
}: {
  pageTitle?: string;
  children: React.ReactNode;
}) {
  const { user, signOut } = useAuth();
  const { activePrinter, disconnectActivePrinter } = useActivePrinter();
  const location = useLocation();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [topSearch, setTopSearch] = useState('');

  const isAdminOrSuper = user?.role === 'super_admin' || user?.role === 'admin';
  const visibleNav = adminNav.filter((item) => !item.adminOnly || isAdminOrSuper);

  const { data: notifData, refetch: refetchNotifs } = useQuery({
    queryKey: ['admin-notifications', user?.id ?? null, user?.shopId ?? null],
    queryFn: () => apiFetch<{ notifications: NotificationItem[] }>('/notifications'),
    refetchInterval: 15000,
    enabled: Boolean(user),
  });

  const notifications = notifData?.notifications ?? [];
  const unreadCount = notifications.filter((n) => !n.read).length;

  const handleSignOut = async () => {
    await signOut();
    navigate('/admin/login');
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!topSearch.trim()) return;
    navigate(`/admin/jobs?q=${encodeURIComponent(topSearch.trim())}`);
  };

  const title = pageTitle || resolvePageTitle(location.pathname);

  return (
    <div className="flex min-h-screen bg-[var(--color-bg)] text-[var(--color-text-primary)]">
      {/* Left Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-[var(--color-border)] bg-[var(--color-surface)] lg:flex">
        <div className="flex items-center gap-3 border-b border-[var(--color-border)] px-5 py-4">
          <div className="flex h-10 w-10 items-center justify-center rounded-[10px] bg-[var(--color-primary)] text-white shadow-sm">
            <Printer className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm font-semibold leading-tight">Express Print</p>
            <p className="text-xs capitalize text-[var(--color-text-secondary)]">
              {user?.role.replace('_', ' ') ?? 'Operator'}
            </p>
          </div>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto p-3">
          {user?.role === 'super_admin' && (
            <Link
              to="/admin/super"
              className={cn(
                'mb-2 flex items-center gap-2.5 rounded-[10px] px-3 py-2.5 text-sm font-semibold transition-colors duration-150',
                location.pathname.startsWith('/admin/super')
                  ? 'bg-[var(--color-primary)] text-white shadow-sm'
                  : 'bg-[var(--color-primary-soft)] text-[var(--color-primary)] hover:opacity-90'
              )}
            >
              <ShieldCheck className="h-4 w-4 shrink-0" />
              Super Admin Panel
            </Link>
          )}
          {visibleNav.map((item) => {
            const Icon = item.icon;
            const active =
              item.to === '/admin'
                ? location.pathname === '/admin'
                : location.pathname.startsWith(item.to);
            return (
              <Link
                key={item.to}
                to={item.to}
                className={cn(
                  'flex items-center gap-2.5 rounded-[10px] px-3 py-2.5 text-sm font-medium transition-colors duration-150',
                  active
                    ? 'bg-[var(--color-primary-soft)] font-semibold text-[var(--color-primary)]'
                    : 'text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-subtle)] hover:text-[var(--color-text-primary)]'
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="space-y-2 border-t border-[var(--color-border)] p-3">
          <Link
            to="/subscription"
            className="flex items-center gap-2 rounded-[10px] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-xs font-semibold text-[var(--color-text-primary)] transition hover:bg-[var(--color-surface-subtle)]"
          >
            <CreditCard className="h-4 w-4 text-[var(--color-primary)]" />
            My Subscription
          </Link>
          <Link
            to={user?.shopId ? `/?shop=${encodeURIComponent(user.shopId)}` : '/'}
            className="flex items-center gap-2 rounded-[10px] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-3 py-2 text-xs font-semibold text-[var(--color-text-primary)] transition hover:opacity-90"
          >
            <MonitorPlay className="h-4 w-4 text-[var(--color-accent)]" />
            Shop QR Kiosk Display
          </Link>
          <button
            type="button"
            onClick={handleSignOut}
            className="flex w-full items-center justify-center gap-2 rounded-[10px] border border-[var(--color-error)]/20 bg-[var(--color-error-soft)] px-3 py-2 text-xs font-semibold text-[var(--color-error-text)] transition hover:opacity-90"
          >
            <LogOut className="h-4 w-4" />
            Log Out
          </button>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative z-10 flex w-72 flex-col border-r border-[var(--color-border)] bg-[var(--color-surface)] p-4 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <span className="text-base font-semibold">Express Print Menu</span>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                className="rounded-lg p-1.5 text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-subtle)]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex-1 space-y-1 overflow-y-auto">
              {user?.role === 'super_admin' && (
                <Link
                  to="/admin/super"
                  onClick={() => setMobileOpen(false)}
                  className="mb-2 flex items-center gap-2.5 rounded-[10px] bg-[var(--color-primary)] px-3 py-2.5 text-sm font-semibold text-white"
                >
                  <ShieldCheck className="h-4 w-4" />
                  Super Admin Panel
                </Link>
              )}
              {visibleNav.map((item) => {
                const Icon = item.icon;
                const active =
                  item.to === '/admin'
                    ? location.pathname === '/admin'
                    : location.pathname.startsWith(item.to);
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    onClick={() => setMobileOpen(false)}
                    className={cn(
                      'flex items-center gap-2.5 rounded-[10px] px-3 py-2.5 text-sm font-medium',
                      active
                        ? 'bg-[var(--color-primary-soft)] font-semibold text-[var(--color-primary)]'
                        : 'text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-subtle)]'
                    )}
                  >
                    <Icon className="h-4 w-4" />
                    {item.label}
                  </Link>
                );
              })}
            </nav>
            <button
              type="button"
              onClick={handleSignOut}
              className="mt-4 flex items-center justify-center gap-2 rounded-[10px] bg-[var(--color-error-soft)] px-3 py-2.5 text-sm font-semibold text-[var(--color-error-text)]"
            >
              <LogOut className="h-4 w-4" /> Log Out
            </button>
          </div>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex min-w-0 flex-1 flex-col pb-20 lg:pb-0">
        {/* Top Bar (Page Title, Search, Notifications, Theme Toggle, Profile Menu) */}
        <header className="sticky top-0 z-20 border-b border-[var(--color-border)] bg-[var(--color-surface)]/95 backdrop-blur-md">
          <div className="mx-auto flex max-w-[1280px] items-center justify-between gap-3 px-4 py-3 sm:px-6">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                aria-label="Open menu"
                className="inline-flex h-10 w-10 items-center justify-center rounded-[10px] border border-[var(--color-border)] text-[var(--color-text-primary)] lg:hidden"
              >
                <Menu className="h-5 w-5" />
              </button>
              <h2 className="truncate text-base font-semibold sm:text-xl">{title}</h2>
            </div>

            <div className="flex items-center gap-2 sm:gap-3">
              {/* Global Active Printer Status Indicator & Disconnect */}
              <div className="hidden items-center gap-1.5 rounded-[10px] border border-[var(--color-border)] bg-[var(--color-bg)] px-2.5 py-1.5 text-xs sm:flex">
                <span
                  className={cn(
                    'h-2 w-2 rounded-full',
                    activePrinter ? 'bg-emerald-500' : 'bg-amber-500'
                  )}
                />
                {activePrinter ? (
                  <>
                    <Link
                      to="/admin/printers"
                      className="max-w-[140px] truncate font-semibold text-[var(--color-text-primary)] hover:underline"
                      title={`${activePrinter.name} (${activePrinter.connection_type})`}
                    >
                      {activePrinter.name}
                    </Link>
                    <button
                      type="button"
                      onClick={() => void disconnectActivePrinter()}
                      className="ml-1 rounded px-1.5 py-0.5 text-[10px] font-semibold text-[var(--color-error-text)] hover:bg-[var(--color-error-soft)]"
                    >
                      Disconnect
                    </button>
                  </>
                ) : (
                  <Link
                    to="/admin/printers"
                    className="font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-primary)]"
                  >
                    No printer connected
                  </Link>
                )}
              </div>

              {/* Top Search */}
              <form onSubmit={handleSearchSubmit} className="relative hidden md:block">
                <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-[var(--color-text-secondary)]" />
                <input
                  type="search"
                  placeholder="Search jobs..."
                  value={topSearch}
                  onChange={(e) => setTopSearch(e.target.value)}
                  className="h-10 w-56 rounded-[10px] border border-[var(--color-border)] bg-[var(--color-bg)] pl-9 pr-3 text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-secondary)] transition focus:w-64 focus:border-[var(--color-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--color-primary)]/25"
                />
              </form>

              <ThemeToggle />

              {/* Notifications Dropdown */}
              <div className="relative">
                <button
                  type="button"
                  aria-label="Notifications"
                  onClick={() => {
                    setNotifOpen((v) => !v);
                    setProfileOpen(false);
                  }}
                  className="relative inline-flex h-10 w-10 items-center justify-center rounded-[10px] border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text-secondary)] transition hover:bg-[var(--color-surface-subtle)] hover:text-[var(--color-text-primary)]"
                >
                  <Bell className="h-4 w-4" />
                  {unreadCount > 0 && (
                    <span className="absolute right-1.5 top-1.5 flex h-2 w-2 rounded-full bg-[var(--color-accent)]" />
                  )}
                </button>

                {notifOpen && (
                  <div className="absolute right-0 mt-2 w-80 rounded-[14px] border border-[var(--color-border)] bg-[var(--color-surface)] p-3 shadow-xl">
                    <div className="mb-2 flex items-center justify-between px-1">
                      <span className="text-xs font-semibold">Notifications ({unreadCount})</span>
                      <button
                        type="button"
                        onClick={() => setNotifOpen(false)}
                        className="text-xs text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
                      >
                        Close
                      </button>
                    </div>
                    <div className="max-h-64 space-y-1.5 overflow-y-auto">
                      {notifications.length === 0 ? (
                        <p className="py-4 text-center text-xs text-[var(--color-text-secondary)]">
                          No notifications yet.
                        </p>
                      ) : (
                        notifications.slice(0, 8).map((n) => (
                          <button
                            key={n.id}
                            type="button"
                            onClick={async () => {
                              await apiFetch(`/notifications/${n.id}/read`, { method: 'POST' }).catch(
                                () => {}
                              );
                              refetchNotifs();
                              if (n.job_id) navigate(`/admin/jobs/${n.job_id}`);
                              setNotifOpen(false);
                            }}
                            className={cn(
                              'block w-full rounded-[10px] p-2.5 text-left text-xs transition hover:bg-[var(--color-surface-subtle)]',
                              !n.read && 'bg-[var(--color-primary-soft)]'
                            )}
                          >
                            <p className="font-semibold text-[var(--color-text-primary)]">{n.title}</p>
                            <p className="mt-0.5 line-clamp-2 text-[var(--color-text-secondary)]">
                              {n.message}
                            </p>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Profile Menu */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setProfileOpen((v) => !v);
                    setNotifOpen(false);
                  }}
                  className="inline-flex h-10 items-center gap-2 rounded-[10px] border border-[var(--color-border)] bg-[var(--color-surface)] px-2.5 text-xs font-semibold transition hover:bg-[var(--color-surface-subtle)]"
                >
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--color-primary-soft)] text-[11px] font-bold text-[var(--color-primary)]">
                    {(user?.name || 'A').charAt(0).toUpperCase()}
                  </span>
                  <span className="hidden max-w-[110px] truncate sm:inline">{user?.name}</span>
                  <ChevronDown className="h-3.5 w-3.5 text-[var(--color-text-secondary)]" />
                </button>

                {profileOpen && (
                  <div className="absolute right-0 mt-2 w-56 rounded-[14px] border border-[var(--color-border)] bg-[var(--color-surface)] p-2 shadow-xl">
                    <div className="border-b border-[var(--color-border)] px-3 py-2">
                      <p className="truncate text-xs font-semibold">{user?.name}</p>
                      <p className="truncate text-[11px] text-[var(--color-text-secondary)]">
                        {user?.email}
                      </p>
                    </div>
                    <Link
                      to="/admin/settings"
                      onClick={() => setProfileOpen(false)}
                      className="mt-1 flex items-center gap-2 rounded-[10px] px-3 py-2 text-xs font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
                    >
                      <Settings className="h-3.5 w-3.5" /> Settings
                    </Link>
                    <button
                      type="button"
                      onClick={handleSignOut}
                      className="flex w-full items-center gap-2 rounded-[10px] px-3 py-2 text-xs font-semibold text-[var(--color-error-text)] hover:bg-[var(--color-error-soft)]"
                    >
                      <LogOut className="h-3.5 w-3.5" /> Log Out
                    </button>
                  </div>
                )}
              </div>

              {/* Direct Top-Bar Log Out Button */}
              <button
                type="button"
                onClick={handleSignOut}
                aria-label="Log Out"
                title="Log Out"
                className="inline-flex h-10 items-center gap-1.5 rounded-[10px] border border-[var(--color-error)]/25 bg-[var(--color-error-soft)] px-3 text-xs font-semibold text-[var(--color-error-text)] transition duration-150 hover:opacity-90"
              >
                <LogOut className="h-4 w-4 shrink-0" />
                <span className="hidden sm:inline">Log Out</span>
              </button>
            </div>
          </div>
        </header>

        {/* Main 12-col Content Container (max 1280px, 24px gap) */}
        <main className="mx-auto w-full max-w-[1280px] flex-1 p-4 sm:p-6">{children}</main>
      </div>

      {/* Mobile Bottom Tab Bar */}
      <nav className="fixed bottom-0 left-0 right-0 z-40 grid grid-cols-5 border-t border-[var(--color-border)] bg-[var(--color-surface)]/95 py-1.5 backdrop-blur-md lg:hidden">
        {[
          { label: 'Home', to: '/admin', icon: LayoutDashboard },
          { label: 'Pending', to: '/admin/pending', icon: Clock },
          { label: 'Queue', to: '/admin/queue', icon: Printer },
          { label: 'Printers', to: '/admin/printers', icon: Layers },
        ].map((item) => {
          const Icon = item.icon;
          const active =
            item.to === '/admin'
              ? location.pathname === '/admin'
              : location.pathname.startsWith(item.to);
          return (
            <Link
              key={item.to}
              to={item.to}
              className={cn(
                'flex flex-col items-center justify-center gap-0.5 py-1 text-[11px] font-medium',
                active ? 'text-[var(--color-primary)]' : 'text-[var(--color-text-secondary)]'
              )}
            >
              <Icon className="h-5 w-5" />
              <span>{item.label}</span>
            </Link>
          );
        })}
        <button
          type="button"
          onClick={() => setMobileOpen(true)}
          className="flex flex-col items-center justify-center gap-0.5 py-1 text-[11px] font-medium text-[var(--color-text-secondary)]"
        >
          <Menu className="h-5 w-5" />
          <span>More</span>
        </button>
      </nav>
    </div>
  );
}
