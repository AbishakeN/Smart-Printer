import React from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, CreditCard, Lock, LogOut, Printer, ShieldCheck, Sparkles } from 'lucide-react';
import type { UserSubscription } from '@smartprint/shared';
import { Button } from '@/components/ui/Button';
import { Badge, Card, CardContent, CardHeader, CardTitle, Skeleton } from '@/components/ui/Primitives';
import { useAuth } from '@/hooks/useAuth';
import { ThemeToggle } from '@/hooks/useTheme';
import { apiFetch } from '@/lib/api';

interface ProFeaturesResponse {
  unlocked: boolean;
  subscription: UserSubscription | null;
  features: Array<{ id: string; name: string; description: string; status: string }>;
  note: string;
}

export function ProWorkspacePage() {
  const { user, signOut } = useAuth();
  const { data, isLoading, error } = useQuery({
    queryKey: ['pro-features', user?.id ?? null],
    queryFn: () => apiFetch<ProFeaturesResponse>('/subscriptions/pro-features'),
    enabled: Boolean(user),
    retry: false,
  });

  return (
    <div className="min-h-screen bg-[var(--color-bg)] text-[var(--color-text-primary)]">
      <header className="sticky top-0 z-30 border-b border-[var(--color-border)] bg-[var(--color-surface)]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Link to="/" className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-[10px] bg-[var(--color-primary)] text-white shadow-sm">
              <Printer className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-semibold">Express Print Pro Studio</p>
              <p className="text-xs text-[var(--color-text-secondary)]">Subscriber Software Features</p>
            </div>
          </Link>

          <div className="flex flex-wrap items-center gap-2">
            <Link to="/subscription">
              <Button variant="outline" size="sm">
                <CreditCard className="h-3.5 w-3.5" /> My Subscription
              </Button>
            </Link>
            <Link to="/pricing">
              <Button variant="ghost" size="sm">Pricing</Button>
            </Link>
            <ThemeToggle />
            {user && (
              <Button variant="ghost" size="sm" onClick={() => void signOut()}>
                <LogOut className="h-3.5 w-3.5" /> Log Out
              </Button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1100px] space-y-6 px-4 py-8 sm:px-6">
        {isLoading ? (
          <Skeleton className="h-64 w-full" />
        ) : error ? (
          <Card className="p-8 text-center">
            <Lock className="mx-auto mb-3 h-10 w-10 text-[var(--color-warning)]" />
            <h2 className="text-lg font-semibold">Subscription Required</h2>
            <p className="mx-auto mt-1 max-w-md text-xs text-[var(--color-text-secondary)]">
              {(error as Error).message}
            </p>
            <div className="mt-4">
              <Link to="/pricing?reason=subscription_required">
                <Button>View Subscription Plans</Button>
              </Link>
            </div>
          </Card>
        ) : (
          <>
            <Card className="border-[var(--color-primary)]/30 bg-[var(--color-surface)]">
              <CardContent className="flex flex-wrap items-center justify-between gap-4 p-6">
                <div className="space-y-1">
                  <Badge tone="success">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    {data?.subscription?.is_lifetime
                      ? 'Lifetime Software Access Unlocked'
                      : `${data?.subscription?.plan_name || 'Admin'} Access Active`}
                  </Badge>
                  <h1 className="text-2xl font-semibold tracking-tight">
                    Welcome to Pro Print Studio, {user?.name}
                  </h1>
                  <p className="text-xs text-[var(--color-text-secondary)]">{data?.note}</p>
                </div>
                <Link to="/subscription">
                  <Button variant="outline">Manage Subscription</Button>
                </Link>
              </CardContent>
            </Card>

            <div className="grid gap-4 md:grid-cols-3">
              {(data?.features ?? []).map((f) => (
                <Card key={f.id}>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base">
                      <Sparkles className="h-4 w-4 text-[var(--color-primary)]" />
                      {f.name}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <p className="text-xs leading-relaxed text-[var(--color-text-secondary)]">
                      {f.description}
                    </p>
                    <Badge tone="success">
                      <CheckCircle2 className="h-3 w-3" /> Unlocked
                    </Badge>
                  </CardContent>
                </Card>
              ))}
            </div>
          </>
        )}
      </main>
    </div>
  );
}
