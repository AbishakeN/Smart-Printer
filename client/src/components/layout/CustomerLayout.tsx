import React from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { Home, Upload, Clock, HelpCircle, Printer, LogOut } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { ThemeToggle } from '@/hooks/useTheme';
import { cn } from '@/lib/utils';

export function CustomerLayout({
  shopName,
  logoUrl,
  children,
}: {
  shopName?: string;
  logoUrl?: string | null;
  children: React.ReactNode;
}) {
  const { shopId } = useParams();
  const location = useLocation();
  const { user, signOut } = useAuth();
  const base = `/print/shop/${shopId || 'zeony-main'}`;

  const navItems = [
    { label: 'Home', to: base, icon: Home },
    { label: 'Print Now', to: `${base}/new?service=document_printing`, icon: Upload },
    { label: 'My Jobs', to: `${base}/jobs`, icon: Clock },
    { label: 'Help', to: `${base}/help`, icon: HelpCircle },
  ];

  return (
    <div className="min-h-screen bg-[var(--color-bg)] pb-20 text-[var(--color-text-primary)] md:pb-8">
      <header className="sticky top-0 z-30 border-b border-[var(--color-border)] bg-[var(--color-surface)]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1280px] items-center justify-between px-4 py-3 sm:px-6">
          <Link to={base} className="flex items-center gap-3">
            {logoUrl ? (
              <img src={logoUrl} alt={shopName} className="h-10 w-10 rounded-[10px] object-cover" />
            ) : (
              <div className="flex h-10 w-10 items-center justify-center rounded-[10px] bg-[var(--color-primary)] text-white shadow-sm">
                <Printer className="h-5 w-5" />
              </div>
            )}
            <div>
              <p className="text-sm font-semibold leading-tight text-[var(--color-text-primary)]">
                {shopName && shopName !== 'Express Print' ? `Express Print · ${shopName}` : 'Express Print'}
              </p>
              <p className="text-xs text-[var(--color-text-secondary)]">Easy Mobile Printing</p>
            </div>
          </Link>

          <div className="flex items-center gap-2">
            <nav className="hidden items-center gap-1 md:flex">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = location.pathname === item.to.split('?')[0];
                return (
                  <Link
                    key={item.label}
                    to={item.to}
                    className={cn(
                      'flex items-center gap-1.5 rounded-[10px] px-3.5 py-2 text-sm font-medium transition-colors duration-150',
                      active
                        ? 'bg-[var(--color-primary-soft)] font-semibold text-[var(--color-primary)]'
                        : 'text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-subtle)] hover:text-[var(--color-text-primary)]'
                    )}
                  >
                    <Icon className="h-4 w-4" />
                    {item.label}
                  </Link>
                );
              })}
            </nav>
            <ThemeToggle />
            <Link
              to="/pricing"
              className="hidden sm:inline-flex h-10 items-center rounded-[10px] border border-[var(--color-border)] px-3 text-xs font-semibold text-[var(--color-text-primary)] transition hover:bg-[var(--color-surface-subtle)]"
            >
              Plans
            </Link>
            {user && (
              <Link
                to="/subscription"
                className="hidden sm:inline-flex h-10 items-center rounded-[10px] border border-[var(--color-border)] px-3 text-xs font-semibold text-[var(--color-primary)] transition hover:bg-[var(--color-primary-soft)]"
              >
                My Plan
              </Link>
            )}
            {user && (
              <button
                type="button"
                onClick={() => void signOut()}
                className="inline-flex h-10 items-center gap-1.5 rounded-[10px] border border-[var(--color-error)]/25 bg-[var(--color-error-soft)] px-3 text-xs font-semibold text-[var(--color-error-text)] transition duration-150 hover:opacity-90"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Log Out</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1280px] px-4 py-6 sm:px-6">{children}</main>

      {/* Mobile Bottom Tab Bar */}
      <nav className="fixed bottom-0 left-0 right-0 z-40 grid grid-cols-4 border-t border-[var(--color-border)] bg-[var(--color-surface)]/95 py-2 backdrop-blur-md md:hidden">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = location.pathname === item.to.split('?')[0];
          return (
            <Link
              key={item.label}
              to={item.to}
              className={cn(
                'flex flex-col items-center justify-center gap-0.5 py-0.5 text-xs font-medium',
                active ? 'text-[var(--color-primary)]' : 'text-[var(--color-text-secondary)]'
              )}
            >
              <Icon className="h-5 w-5" />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
