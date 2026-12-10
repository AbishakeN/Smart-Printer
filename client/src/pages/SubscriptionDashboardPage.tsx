import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowUpRight,
  CalendarClock,
  CheckCircle2,
  CreditCard,
  Download,
  LogOut,
  Printer,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';
import {
  SUBSCRIPTION_STATUS_META,
  type SubscriptionTransaction,
  type UserSubscription,
} from '@smartprint/shared';
import { Button } from '@/components/ui/Button';
import { Badge, Card, CardContent, CardHeader, CardTitle, Input, Skeleton } from '@/components/ui/Primitives';
import { useAuth } from '@/hooks/useAuth';
import { ThemeToggle } from '@/hooks/useTheme';
import { useToast } from '@/hooks/useToast';
import { RetainedDocumentsSection } from '@/components/customer/RetainedDocumentsSection';
import { apiFetch, downloadAuthenticatedFile } from '@/lib/api';
import { launchCashfreeCheckout } from '@/lib/cashfree';
import { formatDateTime } from '@/lib/utils';

interface HistoryResponse {
  subscriptions: UserSubscription[];
  transactions: SubscriptionTransaction[];
}

export function SubscriptionDashboardPage() {
  const { user, loading: authLoading, signOut } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { toast } = useToast();

  const returnOrderId = searchParams.get('order_id');
  const [verifyBanner, setVerifyBanner] = useState<{
    tone: 'success' | 'warning' | 'error';
    message: string;
  } | null>(null);
  const [renewOpen, setRenewOpen] = useState(false);
  const [renewPhone, setRenewPhone] = useState('');
  const [renewing, setRenewing] = useState(false);

  const { data: currentData, isLoading: currentLoading, refetch: refetchCurrent } = useQuery({
    queryKey: ['my-subscription', user?.id ?? null],
    queryFn: () =>
      apiFetch<{
        hasAccess: boolean;
        subscription: UserSubscription | null;
        activeSubscription: UserSubscription | null;
        latestSubscription: UserSubscription | null;
      }>('/subscriptions/current'),
    enabled: Boolean(user),
  });

  const { data: historyData, isLoading: historyLoading, refetch: refetchHistory } = useQuery({
    queryKey: ['my-subscription-history', user?.id ?? null],
    queryFn: () => apiFetch<HistoryResponse>('/subscriptions/history'),
    enabled: Boolean(user),
  });

  useEffect(() => {
    if (!authLoading && !user) {
      navigate(`/account/login?redirect=${encodeURIComponent('/subscription')}`, { replace: true });
    }
  }, [authLoading, user, navigate]);

  useEffect(() => {
    if (!user || !returnOrderId) return;
    let active = true;
    apiFetch<{ verified: boolean; status: string }>(`/subscriptions/verify-payment/${encodeURIComponent(returnOrderId)}`)
      .then(async (res) => {
        if (!active) return;
        await Promise.all([refetchCurrent(), refetchHistory()]);
        setVerifyBanner(
          res.verified
            ? { tone: 'success', message: `Payment verified for order ${returnOrderId}. Subscription is now active!` }
            : {
                tone: 'warning',
                message: `Payment status for order ${returnOrderId}: ${res.status}. Only verified successful payments activate plans.`,
              }
        );
        const next = new URLSearchParams(searchParams);
        next.delete('order_id');
        setSearchParams(next, { replace: true });
      })
      .catch((err) => {
        if (!active) return;
        setVerifyBanner({ tone: 'error', message: (err as Error).message });
      });
    return () => {
      active = false;
    };
  }, [user, returnOrderId]);

  const handleManualRenew = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^[6-9]\d{9}$/.test(renewPhone.trim())) {
      toast({ title: 'Enter a valid 10-digit mobile number', tone: 'warning' });
      return;
    }
    setRenewing(true);
    try {
      const order = await apiFetch<{
        orderId: string;
        paymentSessionId: string;
        environment: 'sandbox' | 'production';
      }>('/subscriptions/renew', {
        method: 'POST',
        body: JSON.stringify({ customerPhone: renewPhone.trim() }),
      });

      await launchCashfreeCheckout({
        paymentSessionId: order.paymentSessionId,
        environment: order.environment,
        redirectTarget: '_modal',
      });

      const verify = await apiFetch<{ verified: boolean; status: string }>(
        `/subscriptions/verify-payment/${encodeURIComponent(order.orderId)}`
      );
      setRenewOpen(false);
      await Promise.all([refetchCurrent(), refetchHistory()]);

      toast({
        title: verify.verified ? 'Subscription Renewed!' : `Payment status: ${verify.status}`,
        tone: verify.verified ? 'success' : 'warning',
      });
    } catch (err) {
      toast({ title: 'Renewal failed', description: (err as Error).message, tone: 'error' });
    } finally {
      setRenewing(false);
    }
  };

  const handleDownloadReceipt = async (id: string, orderId: string) => {
    try {
      await downloadAuthenticatedFile(`/subscriptions/invoice/${encodeURIComponent(id)}`, `ExpressPrint-Receipt-${orderId}.pdf`);
    } catch (err) {
      toast({ title: 'Receipt download failed', description: (err as Error).message, tone: 'error' });
    }
  };

  const sub = currentData?.subscription ?? null;
  const statusMeta = sub ? SUBSCRIPTION_STATUS_META[sub.status] : null;
  const transactions = historyData?.transactions ?? [];
  const latestPaidTx = transactions.find((t) => t.payment_status === 'success') ?? transactions[0];

  return (
    <div className="min-h-screen bg-[var(--color-bg)] text-[var(--color-text-primary)]">
      <header className="sticky top-0 z-30 border-b border-[var(--color-border)] bg-[var(--color-surface)]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Link to="/" className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-[10px] bg-[var(--color-primary)] text-white shadow-sm">
              <Printer className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-semibold">Express Print</p>
              <p className="text-xs text-[var(--color-text-secondary)]">My Subscription & Billing</p>
            </div>
          </Link>

          <div className="flex flex-wrap items-center gap-2">
            <Link to="/pricing">
              <Button variant="outline" size="sm">View Plans</Button>
            </Link>
            <Link to="/pro">
              <Button variant="secondary" size="sm">
                <Sparkles className="h-3.5 w-3.5" /> Pro Studio
              </Button>
            </Link>
            {user && ['super_admin', 'admin', 'staff'].includes(user.role) && (
              <Link to="/admin">
                <Button variant="ghost" size="sm">Admin Panel</Button>
              </Link>
            )}
            <ThemeToggle />
            <Button variant="ghost" size="sm" onClick={() => void signOut()}>
              <LogOut className="h-3.5 w-3.5" /> Log Out
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1100px] space-y-6 px-4 py-8 sm:px-6">
        {verifyBanner && (
          <div
            className={`flex items-center gap-2 rounded-[14px] px-4 py-3 text-xs font-medium ${
              verifyBanner.tone === 'success'
                ? 'bg-[var(--color-success-soft)] text-[var(--color-success-text)]'
                : verifyBanner.tone === 'error'
                ? 'bg-[var(--color-error-soft)] text-[var(--color-error-text)]'
                : 'bg-[var(--color-warning-soft)] text-[var(--color-warning-text)]'
            }`}
          >
            {verifyBanner.tone === 'success' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <XCircle className="h-4 w-4 shrink-0" />
            )}
            <span>{verifyBanner.message}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">My Subscription</h1>
            <p className="text-xs text-[var(--color-text-secondary)]">
              Account: {user?.name} ({user?.email})
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link to="/pricing">
              <Button variant="outline" size="sm">
                <ArrowUpRight className="h-3.5 w-3.5" /> {sub ? 'Upgrade Plan' : 'View Plans'}
              </Button>
            </Link>
            {sub && !sub.is_lifetime && (
              <Button size="sm" onClick={() => setRenewOpen(true)}>
                <RefreshCw className="h-3.5 w-3.5" /> Renew Plan
              </Button>
            )}
            {latestPaidTx && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void handleDownloadReceipt(latestPaidTx.id, latestPaidTx.cashfree_order_id)}
              >
                <Download className="h-3.5 w-3.5" /> Download Receipt
              </Button>
            )}
          </div>
        </div>

        {/* Current Plan Summary */}
        {currentLoading ? (
          <Skeleton className="h-56 w-full" />
        ) : !sub ? (
          <Card className="p-8 text-center">
            <CreditCard className="mx-auto mb-3 h-10 w-10 text-[var(--color-primary)]" />
            <h2 className="text-lg font-semibold">No Active Subscription Yet</h2>
            <p className="mx-auto mt-1 max-w-md text-xs text-[var(--color-text-secondary)]">
              Choose Monthly (₹399), Yearly (₹3,999 — Best Value), or Lifetime (₹9,999 one-time) to unlock Express Print Pro software features.
            </p>
            <div className="mt-4">
              <Link to="/pricing">
                <Button>Browse Subscription Plans</Button>
              </Link>
            </div>
          </Card>
        ) : (
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="h-5 w-5 text-[var(--color-primary)]" />
                <div>
                  <CardTitle className="text-lg">{sub.plan_name}</CardTitle>
                  <p className="text-xs text-[var(--color-text-secondary)]">
                    {sub.is_lifetime ? 'Lifetime Active (Software Features Only)' : `Billing Period: ${sub.billing_period}`}
                  </p>
                </div>
              </div>
              <Badge tone={statusMeta?.tone || 'neutral'}>
                {sub.is_lifetime && sub.status === 'active' ? 'Lifetime Active' : statusMeta?.label || sub.status}
              </Badge>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-[10px] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-3">
                <p className="text-[11px] text-[var(--color-text-secondary)]">Purchase Date</p>
                <p className="mt-1 text-xs font-semibold">{formatDateTime(sub.purchased_at)}</p>
              </div>
              <div className="rounded-[10px] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-3">
                <p className="text-[11px] text-[var(--color-text-secondary)]">Start Date</p>
                <p className="mt-1 text-xs font-semibold">
                  {sub.start_date ? formatDateTime(sub.start_date) : '-'}
                </p>
              </div>
              <div className="rounded-[10px] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-3">
                <p className="text-[11px] text-[var(--color-text-secondary)]">Expiry Date</p>
                <p className="mt-1 text-xs font-semibold">
                  {sub.is_lifetime ? 'Lifetime Active — No Expiry' : sub.expiry_date ? formatDateTime(sub.expiry_date) : '-'}
                </p>
              </div>
              <div className="rounded-[10px] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-3">
                <p className="text-[11px] text-[var(--color-text-secondary)]">Remaining Days</p>
                <p className="mt-1 flex items-center gap-1.5 text-xs font-semibold">
                  <CalendarClock className="h-3.5 w-3.5 text-[var(--color-primary)]" />
                  {sub.is_lifetime ? 'Unlimited (Lifetime)' : `${sub.remaining_days ?? 0} day(s)`}
                </p>
              </div>
              <div className="rounded-[10px] border border-[var(--color-border)] p-3">
                <p className="text-[11px] text-[var(--color-text-secondary)]">Amount Paid</p>
                <p className="mt-1 text-sm font-bold">₹{Number(sub.amount_paid).toLocaleString('en-IN')}</p>
              </div>
              <div className="rounded-[10px] border border-[var(--color-border)] p-3">
                <p className="text-[11px] text-[var(--color-text-secondary)]">Cashfree Order ID</p>
                <p className="mt-1 break-all font-mono text-[11px] font-semibold">{sub.cashfree_order_id || '-'}</p>
              </div>
              <div className="rounded-[10px] border border-[var(--color-border)] p-3 sm:col-span-2">
                <p className="text-[11px] text-[var(--color-text-secondary)]">Cashfree Payment ID</p>
                <p className="mt-1 break-all font-mono text-[11px] font-semibold">{sub.cashfree_payment_id || '-'}</p>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Payment History */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Payment History</CardTitle>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            {historyLoading ? (
              <div className="p-6">
                <Skeleton className="h-32 w-full" />
              </div>
            ) : transactions.length === 0 ? (
              <div className="p-6 text-center text-xs text-[var(--color-text-secondary)]">
                No payment transactions recorded yet.
              </div>
            ) : (
              <table className="w-full min-w-[700px] text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--color-border)] bg-[var(--color-surface-subtle)] text-[var(--color-text-secondary)]">
                    <th className="px-4 py-3 font-semibold">Date</th>
                    <th className="px-4 py-3 font-semibold">Plan</th>
                    <th className="px-4 py-3 font-semibold">Cashfree Order ID</th>
                    <th className="px-4 py-3 font-semibold">Payment ID</th>
                    <th className="px-4 py-3 font-semibold">Amount</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 font-semibold text-right">Receipt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border)]">
                  {transactions.map((tx) => (
                    <tr key={tx.id}>
                      <td className="px-4 py-3">{formatDateTime(tx.created_at)}</td>
                      <td className="px-4 py-3 font-semibold">
                        {tx.plan_name} <span className="text-[var(--color-text-secondary)]">({tx.action_type})</span>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px]">{tx.cashfree_order_id}</td>
                      <td className="px-4 py-3 font-mono text-[11px]">{tx.cashfree_payment_id || '-'}</td>
                      <td className="px-4 py-3 font-semibold">₹{Number(tx.amount).toLocaleString('en-IN')}</td>
                      <td className="px-4 py-3">
                        <Badge
                          tone={
                            tx.payment_status === 'success'
                              ? 'success'
                              : tx.payment_status === 'pending'
                              ? 'warning'
                              : 'danger'
                          }
                        >
                          {tx.payment_status}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => void handleDownloadReceipt(tx.id, tx.cashfree_order_id)}
                        >
                          <Download className="h-3.5 w-3.5" /> PDF
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>

        <RetainedDocumentsSection />
      </main>

      {renewOpen && sub && !sub.is_lifetime && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4">
          <Card className="w-full max-w-md">
            <CardHeader>
              <CardTitle className="text-base">Manual Plan Renewal — {sub.plan_name}</CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleManualRenew} className="space-y-4">
                <p className="text-xs text-[var(--color-text-secondary)]">
                  Enter your 10-digit mobile number to launch Cashfree Checkout for manual renewal.
                </p>
                <Input
                  type="tel"
                  required
                  maxLength={10}
                  placeholder="9876543210"
                  value={renewPhone}
                  onChange={(e) => setRenewPhone(e.target.value.replace(/\D/g, ''))}
                />
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="ghost" onClick={() => setRenewOpen(false)} disabled={renewing}>
                    Cancel
                  </Button>
                  <Button type="submit" disabled={renewing}>
                    {renewing ? 'Starting Checkout...' : `Renew ₹${sub.price.toLocaleString('en-IN')}`}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
