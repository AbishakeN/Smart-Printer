import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  IndianRupee,
  Search,
  ShieldAlert,
  Users,
  XCircle,
} from 'lucide-react';
import {
  SUBSCRIPTION_STATUS_META,
  type AdminSubscriptionStats,
  type SubscriptionStatus,
  type SubscriptionTransaction,
  type UserSubscription,
} from '@smartprint/shared';
import { AdminLayout } from '@/components/layout/AdminLayout';
import { Button } from '@/components/ui/Button';
import { Badge, Card, CardContent, CardHeader, CardTitle, Input, Select, Skeleton } from '@/components/ui/Primitives';
import { useToast } from '@/hooks/useToast';
import { apiFetch, downloadAuthenticatedFile } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';

interface AdminSubscriptionsResponse {
  stats: AdminSubscriptionStats;
  subscriptions: Array<UserSubscription & { user_name: string; user_email: string }>;
  transactions: Array<SubscriptionTransaction & { user_name: string; user_email: string }>;
}

export function AdminSubscriptionsPage() {
  const { toast } = useToast();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [planFilter, setPlanFilter] = useState('all');
  const [tab, setTab] = useState<'subscriptions' | 'transactions'>('subscriptions');

  const [editingSub, setEditingSub] = useState<(UserSubscription & { user_email: string }) | null>(null);
  const [nextStatus, setNextStatus] = useState<SubscriptionStatus>('active');
  const [reason, setReason] = useState('');
  const [savingStatus, setSavingStatus] = useState(false);

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['admin-subscriptions', search, statusFilter, planFilter],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (statusFilter !== 'all') qs.set('status', statusFilter);
      if (planFilter !== 'all') qs.set('planId', planFilter);
      return apiFetch<AdminSubscriptionsResponse>(`/admin/subscriptions?${qs.toString()}`);
    },
  });

  const handleExportCsv = async () => {
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (statusFilter !== 'all') qs.set('status', statusFilter);
      if (planFilter !== 'all') qs.set('planId', planFilter);
      await downloadAuthenticatedFile(`/admin/subscriptions/export?${qs.toString()}`, 'expressprint-subscriptions.csv');
    } catch (err) {
      toast({ title: 'Export failed', description: (err as Error).message, tone: 'error' });
    }
  };

  const handleSaveStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSub) return;
    if (reason.trim().length < 3) {
      toast({ title: 'Enter an audit reason (min 3 chars)', tone: 'warning' });
      return;
    }
    setSavingStatus(true);
    try {
      await apiFetch(`/admin/subscriptions/${editingSub.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus, reason: reason.trim() }),
      });
      toast({ title: 'Subscription status updated', tone: 'success' });
      setEditingSub(null);
      setReason('');
      await refetch();
    } catch (err) {
      toast({ title: 'Update failed', description: (err as Error).message, tone: 'error' });
    } finally {
      setSavingStatus(false);
    }
  };

  const stats = data?.stats;
  const subscriptions = data?.subscriptions ?? [];
  const transactions = data?.transactions ?? [];

  return (
    <AdminLayout pageTitle="Subscription Management">
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Subscription & Cashfree Revenue</h1>
            <p className="text-xs text-[var(--color-text-secondary)]">
              Monitor Monthly, Yearly, and Lifetime subscribers, Cashfree orders, refunds, and audit-logged overrides.
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => void handleExportCsv()}>
            <Download className="h-4 w-4" /> Export Subscription CSV
          </Button>
        </div>

        {isLoading ? (
          <Skeleton className="h-40 w-full" />
        ) : (
          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <MetricCard icon={Users} label="Total Subscribers" value={stats?.totalSubscribers ?? 0} />
            <MetricCard icon={CheckCircle2} label="Active Subscriptions" value={stats?.activeSubscriptions ?? 0} />
            <MetricCard icon={Clock} label="Expired Subscriptions" value={stats?.expiredSubscriptions ?? 0} />
            <MetricCard
              icon={IndianRupee}
              label="Verified Revenue"
              value={`₹${(stats?.verifiedRevenueInr ?? 0).toLocaleString('en-IN')}`}
            />
            <MetricCard
              icon={CreditCard}
              label="Plan Mix (M / Y / L)"
              value={`${stats?.monthlySubscribers ?? 0} / ${stats?.yearlySubscribers ?? 0} / ${stats?.lifetimeSubscribers ?? 0}`}
            />
            <MetricCard icon={Users} label="Monthly Subscribers" value={stats?.monthlySubscribers ?? 0} />
            <MetricCard icon={Users} label="Yearly Subscribers" value={stats?.yearlySubscribers ?? 0} />
            <MetricCard icon={Users} label="Lifetime Subscribers" value={stats?.lifetimeSubscribers ?? 0} />
            <MetricCard icon={Clock} label="Pending Payments" value={stats?.pendingPayments ?? 0} />
            <MetricCard icon={XCircle} label="Failed Payments" value={stats?.failedPayments ?? 0} />
          </div>
        )}

        {/* Filters */}
        <Card>
          <CardContent className="flex flex-wrap items-center gap-3 p-4">
            <div className="relative min-w-[220px] flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-text-secondary)]" />
              <Input
                className="pl-9"
                placeholder="Search user email, name, Cashfree Order ID, Payment ID..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <div className="w-40">
              <Select value={planFilter} onChange={(e) => setPlanFilter(e.target.value)}>
                <option value="all">All Plans</option>
                <option value="monthly">Monthly (₹399)</option>
                <option value="yearly">Yearly (₹3,999)</option>
                <option value="lifetime">Lifetime (₹9,999)</option>
              </Select>
            </div>
            <div className="w-40">
              <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="all">All Statuses</option>
                <option value="active">Active</option>
                <option value="expired">Expired</option>
                <option value="pending">Pending</option>
                <option value="cancelled">Cancelled</option>
                <option value="suspended">Suspended</option>
              </Select>
            </div>
            <div className="flex gap-1.5">
              <Button
                size="sm"
                variant={tab === 'subscriptions' ? 'primary' : 'outline'}
                onClick={() => setTab('subscriptions')}
              >
                Subscriptions ({subscriptions.length})
              </Button>
              <Button
                size="sm"
                variant={tab === 'transactions' ? 'primary' : 'outline'}
                onClick={() => setTab('transactions')}
              >
                Transactions & Refunds ({transactions.length})
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Data Table */}
        <Card>
          <CardContent className="p-0 overflow-x-auto">
            {tab === 'subscriptions' ? (
              <table className="w-full min-w-[820px] text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--color-border)] bg-[var(--color-surface-subtle)] text-[var(--color-text-secondary)]">
                    <th className="px-4 py-3 font-semibold">User</th>
                    <th className="px-4 py-3 font-semibold">Plan</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 font-semibold">Amount Paid</th>
                    <th className="px-4 py-3 font-semibold">Cashfree Order ID</th>
                    <th className="px-4 py-3 font-semibold">Validity / Expiry</th>
                    <th className="px-4 py-3 font-semibold text-right">Manage</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border)]">
                  {subscriptions.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-[var(--color-text-secondary)]">
                        No matching subscription records found.
                      </td>
                    </tr>
                  ) : (
                    subscriptions.map((s) => (
                      <tr key={s.id} className="hover:bg-[var(--color-surface-subtle)]/40">
                        <td className="px-4 py-3">
                          <p className="font-semibold">{s.user_name}</p>
                          <p className="text-[11px] text-[var(--color-text-secondary)]">{s.user_email}</p>
                        </td>
                        <td className="px-4 py-3 font-semibold">{s.plan_name}</td>
                        <td className="px-4 py-3">
                          <Badge tone={SUBSCRIPTION_STATUS_META[s.status]?.tone || 'neutral'}>
                            {s.is_lifetime && s.status === 'active'
                              ? 'Lifetime Active'
                              : SUBSCRIPTION_STATUS_META[s.status]?.label || s.status}
                          </Badge>
                        </td>
                        <td className="px-4 py-3 font-semibold">₹{Number(s.amount_paid).toLocaleString('en-IN')}</td>
                        <td className="px-4 py-3 font-mono text-[11px]">{s.cashfree_order_id || '-'}</td>
                        <td className="px-4 py-3">
                          {s.is_lifetime
                            ? 'Lifetime (No Expiry)'
                            : s.expiry_date
                            ? formatDateTime(s.expiry_date)
                            : '-'}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setEditingSub(s);
                              setNextStatus(s.status);
                              setReason('');
                            }}
                          >
                            Update Status
                          </Button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            ) : (
              <table className="w-full min-w-[900px] text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--color-border)] bg-[var(--color-surface-subtle)] text-[var(--color-text-secondary)]">
                    <th className="px-4 py-3 font-semibold">Date</th>
                    <th className="px-4 py-3 font-semibold">User</th>
                    <th className="px-4 py-3 font-semibold">Plan</th>
                    <th className="px-4 py-3 font-semibold">Order ID / Payment ID</th>
                    <th className="px-4 py-3 font-semibold">Amount</th>
                    <th className="px-4 py-3 font-semibold">Payment Status</th>
                    <th className="px-4 py-3 font-semibold">Webhook / Refund</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border)]">
                  {transactions.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-[var(--color-text-secondary)]">
                        No transactions found.
                      </td>
                    </tr>
                  ) : (
                    transactions.map((t) => (
                      <tr key={t.id} className="hover:bg-[var(--color-surface-subtle)]/40">
                        <td className="px-4 py-3">{formatDateTime(t.created_at)}</td>
                        <td className="px-4 py-3">
                          <p className="font-semibold">{t.user_name}</p>
                          <p className="text-[11px] text-[var(--color-text-secondary)]">{t.user_email}</p>
                        </td>
                        <td className="px-4 py-3 font-semibold">{t.plan_name}</td>
                        <td className="px-4 py-3 font-mono text-[11px]">
                          <div>Order: {t.cashfree_order_id}</div>
                          <div className="text-[var(--color-text-secondary)]">
                            Pay: {t.cashfree_payment_id || '-'}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-semibold">₹{Number(t.amount).toLocaleString('en-IN')}</td>
                        <td className="px-4 py-3">
                          <Badge
                            tone={
                              t.payment_status === 'success'
                                ? 'success'
                                : t.payment_status === 'pending'
                                ? 'warning'
                                : 'danger'
                            }
                          >
                            {t.payment_status}
                          </Badge>
                        </td>
                        <td className="px-4 py-3">
                          <span className="font-medium">{t.webhook_status}</span>
                          {t.refund_status && (
                            <div className="text-[11px] text-[var(--color-warning-text)]">
                              Refund: {t.refund_status} (₹{t.refund_amount ?? t.amount})
                            </div>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Audit-logged status update modal */}
      {editingSub && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4">
          <Card className="w-full max-w-md">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <ShieldAlert className="h-4 w-4 text-[var(--color-primary)]" />
                Manage Subscription Status
              </CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSaveStatus} className="space-y-4">
                <p className="text-xs text-[var(--color-text-secondary)]">
                  Subscriber: <strong>{editingSub.user_email}</strong> ({editingSub.plan_name})
                </p>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold">New Status</label>
                  <Select
                    value={nextStatus}
                    onChange={(e) => setNextStatus(e.target.value as SubscriptionStatus)}
                  >
                    <option value="active">Active</option>
                    <option value="expired">Expired</option>
                    <option value="cancelled">Cancelled</option>
                    <option value="suspended">Suspended</option>
                  </Select>
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold">Audit Log Reason</label>
                  <Input
                    required
                    minLength={3}
                    placeholder="e.g. Manual refund verified / Admin adjustment"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="ghost" onClick={() => setEditingSub(null)} disabled={savingStatus}>
                    Cancel
                  </Button>
                  <Button type="submit" disabled={savingStatus}>
                    {savingStatus ? 'Saving...' : 'Update & Log Audit'}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </div>
      )}
    </AdminLayout>
  );
}

function MetricCard({
  icon: Icon,
  label,
  value,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string | number;
}) {
  return (
    <Card>
      <CardContent className="flex items-center gap-3 p-4">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] bg-[var(--color-primary-soft)] text-[var(--color-primary)]">
          <Icon className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <p className="truncate text-[11px] font-medium text-[var(--color-text-secondary)]">{label}</p>
          <p className="truncate text-lg font-bold tracking-tight">{value}</p>
        </div>
      </CardContent>
    </Card>
  );
}
