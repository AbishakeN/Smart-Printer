import React, { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import {
  Check,
  Crown,
  Infinity as InfinityIcon,
  Info,
  LogOut,
  Printer,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import {
  DEFAULT_SUBSCRIPTION_PLANS,
  type SubscriptionPlan,
  type SubscriptionPlanId,
} from '@smartprint/shared';
import { Button } from '@/components/ui/Button';
import { Badge, Card, CardContent, Input, Skeleton } from '@/components/ui/Primitives';
import { useAuth } from '@/hooks/useAuth';
import { useSubscription } from '@/hooks/useSubscription';
import { ThemeToggle } from '@/hooks/useTheme';
import { useToast } from '@/hooks/useToast';
import { apiFetch } from '@/lib/api';
import { launchCashfreeCheckout } from '@/lib/cashfree';

interface CreateOrderResponse {
  orderId: string;
  paymentSessionId: string;
  environment: 'sandbox' | 'production';
  amount: number;
  currency: string;
  plan: SubscriptionPlan;
}

const COMPARISON_ROWS: Array<{
  feature: string;
  monthly: string | boolean;
  yearly: string | boolean;
  lifetime: string | boolean;
}> = [
  { feature: 'Billing Price (INR)', monthly: '₹399 / month', yearly: '₹3,999 / year', lifetime: '₹9,999 one-time' },
  { feature: 'Access Duration', monthly: '1 Month', yearly: '12 Months', lifetime: 'Permanent (Software)' },
  { feature: 'Pro Print Studio & Saved Presets', monthly: true, yearly: true, lifetime: true },
  { feature: 'Priority Counter Pass & Cloud Archive', monthly: true, yearly: true, lifetime: true },
  { feature: 'Verified Cashfree PDF Invoices', monthly: true, yearly: true, lifetime: true },
  { feature: 'Recurring Renewal Fees', monthly: 'Manual monthly', yearly: 'Manual yearly', lifetime: 'Never (One-time)' },
  { feature: 'Physical Paper, Ink & Delivery Included', monthly: false, yearly: false, lifetime: false },
];

export function PricingPage() {
  const { user, signOut } = useAuth();
  const { activeSubscription, refetch: refetchSub } = useSubscription();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { toast } = useToast();

  const reason = searchParams.get('reason');
  const [checkoutPlan, setCheckoutPlan] = useState<SubscriptionPlan | null>(null);
  const [customerPhone, setCustomerPhone] = useState('');
  const [phoneError, setPhoneError] = useState('');
  const [processingOrder, setProcessingOrder] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['subscription-plans'],
    queryFn: () => apiFetch<{ plans: SubscriptionPlan[] }>('/subscriptions/plans'),
  });

  const plans = data?.plans?.length ? data.plans : DEFAULT_SUBSCRIPTION_PLANS;

  const handleOpenSubscribe = (plan: SubscriptionPlan) => {
    if (!user) {
      navigate(`/account/login?redirect=${encodeURIComponent(`/pricing?plan=${plan.id}`)}`);
      return;
    }
    if (activeSubscription?.is_lifetime) {
      toast({
        title: 'Lifetime Plan Already Active',
        description: 'You already have permanent Lifetime access.',
        tone: 'info',
      });
      return;
    }
    setPhoneError('');
    setCheckoutPlan(plan);
  };

  const handleProceedPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!checkoutPlan) return;
    if (!/^[6-9]\d{9}$/.test(customerPhone.trim())) {
      setPhoneError('Enter a valid 10-digit Indian mobile number');
      return;
    }

    setProcessingOrder(true);
    setPhoneError('');
    try {
      const actionType: 'purchase' | 'upgrade' | 'renew' = !activeSubscription
        ? 'purchase'
        : activeSubscription.plan_id === checkoutPlan.id
        ? 'renew'
        : 'upgrade';

      const order = await apiFetch<CreateOrderResponse>('/subscriptions/create-order', {
        method: 'POST',
        body: JSON.stringify({
          planId: checkoutPlan.id,
          customerPhone: customerPhone.trim(),
          actionType,
        }),
      });

      const checkoutResult = await launchCashfreeCheckout({
        paymentSessionId: order.paymentSessionId,
        environment: order.environment,
        redirectTarget: '_modal',
      });

      if (checkoutResult?.error) {
        toast({
          title: 'Payment not completed',
          description: checkoutResult.error.message || 'Checkout closed before completion.',
          tone: 'warning',
        });
      }

      // Always verify server-side with Cashfree regardless of modal outcome
      const verification = await apiFetch<{ verified: boolean; status: string }>(
        `/subscriptions/verify-payment/${encodeURIComponent(order.orderId)}`
      );

      setCheckoutPlan(null);
      await refetchSub();

      if (verification.verified) {
        toast({
          title: 'Subscription Activated!',
          description: `${checkoutPlan.name} verified with Cashfree.`,
          tone: 'success',
        });
        navigate(`/subscription?order_id=${encodeURIComponent(order.orderId)}`);
      } else {
        toast({
          title: `Payment status: ${verification.status}`,
          description: 'Visit My Subscription to review status or retry verification.',
          tone: 'warning',
        });
        navigate(`/subscription?order_id=${encodeURIComponent(order.orderId)}`);
      }
    } catch (err) {
      const msg = (err as Error).message || 'Could not initiate Cashfree payment';
      toast({ title: 'Checkout Failed', description: msg, tone: 'error' });
    } finally {
      setProcessingOrder(false);
    }
  };

  const getCtaLabel = (planId: SubscriptionPlanId) => {
    if (!activeSubscription) return 'Subscribe Now';
    if (activeSubscription.is_lifetime) return 'Lifetime Active';
    if (activeSubscription.plan_id === planId) return 'Renew Plan';
    return 'Upgrade Plan';
  };

  return (
    <div className="min-h-screen bg-[var(--color-bg)] text-[var(--color-text-primary)]">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-[var(--color-border)] bg-[var(--color-surface)]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Link to="/" className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-[10px] bg-[var(--color-primary)] text-white shadow-sm">
              <Printer className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-semibold">Express Print</p>
              <p className="text-xs text-[var(--color-text-secondary)]">Software Subscription Plans</p>
            </div>
          </Link>

          <div className="flex flex-wrap items-center gap-2">
            <Link to="/">
              <Button variant="ghost" size="sm">Kiosk Home</Button>
            </Link>
            {user && (
              <>
                <Link to="/subscription">
                  <Button variant="outline" size="sm">My Subscription</Button>
                </Link>
                <Link to="/pro">
                  <Button variant="secondary" size="sm">
                    <Sparkles className="h-3.5 w-3.5" /> Pro Studio
                  </Button>
                </Link>
              </>
            )}
            <ThemeToggle />
            {user ? (
              <Button variant="ghost" size="sm" onClick={() => void signOut()}>
                <LogOut className="h-3.5 w-3.5" /> Log Out
              </Button>
            ) : (
              <Link to="/account/login?redirect=/pricing">
                <Button size="sm">Sign In</Button>
              </Link>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1280px] space-y-10 px-4 py-10 sm:px-6">
        {reason === 'subscription_required' && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-[var(--color-warning)]/40 bg-[var(--color-warning-soft)] px-4 py-3 text-xs text-[var(--color-warning-text)]">
            <div className="flex items-center gap-2 font-medium">
              <Info className="h-4 w-4 shrink-0" />
              <span>An active Monthly, Yearly, or Lifetime subscription is required to access Pro Print Studio features.</span>
            </div>
            <Badge tone="warning">Subscription Required</Badge>
          </div>
        )}

        {/* Hero */}
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2 }}
          className="mx-auto max-w-2xl space-y-3 text-center"
        >
          <Badge tone="info">
            <ShieldCheck className="h-3.5 w-3.5" /> Secured by Cashfree Payments
          </Badge>
          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
            Simple, Transparent Software Plans
          </h1>
          <p className="text-sm leading-relaxed text-[var(--color-text-secondary)] sm:text-base">
            Unlock Express Print Pro Studio, saved document presets, priority pass, and verified PDF invoices.
            Walk-in QR scanning stays free — physical paper, ink, and delivery remain separate from software plans.
          </p>
        </motion.div>

        {/* Pricing Cards */}
        {isLoading ? (
          <div className="grid gap-6 md:grid-cols-3">
            <Skeleton className="h-96" />
            <Skeleton className="h-96" />
            <Skeleton className="h-96" />
          </div>
        ) : (
          <div className="grid gap-6 md:grid-cols-3">
            {plans.map((plan, idx) => {
              const isYearly = plan.id === 'yearly';
              const isLifetime = plan.id === 'lifetime';
              const isCurrent = activeSubscription?.plan_id === plan.id && activeSubscription.status === 'active';

              return (
                <motion.div
                  key={plan.id}
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.2, delay: idx * 0.05 }}
                >
                  <Card
                    className={`relative flex h-full flex-col overflow-hidden transition hover:shadow-md ${
                      isYearly ? 'border-2 border-[var(--color-primary)] shadow-md' : ''
                    }`}
                  >
                    {isYearly && (
                      <div className="bg-[var(--color-primary)] py-1.5 text-center text-xs font-semibold text-white">
                        Best Value — Save ₹789/year
                      </div>
                    )}
                    {isLifetime && (
                      <div className="bg-[#0F172A] py-1.5 text-center text-xs font-semibold text-white">
                        One-Time Payment
                      </div>
                    )}

                    <CardContent className="flex flex-1 flex-col justify-between space-y-6 p-6">
                      <div className="space-y-4">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <h2 className="text-xl font-semibold">{plan.name}</h2>
                            <p className="mt-1 text-xs text-[var(--color-text-secondary)]">
                              {plan.description}
                            </p>
                          </div>
                          {isCurrent && <Badge tone="success">Current</Badge>}
                          {!isCurrent && plan.badge && (
                            <Badge tone={isYearly ? 'info' : 'neutral'}>{plan.badge}</Badge>
                          )}
                        </div>

                        <div className="flex items-baseline gap-1.5 border-b border-[var(--color-border)] pb-4">
                          <span className="text-3xl font-bold tracking-tight">
                            ₹{plan.price_inr.toLocaleString('en-IN')}
                          </span>
                          <span className="text-xs font-medium text-[var(--color-text-secondary)]">
                            {plan.billing_period === 'monthly'
                              ? '/ month'
                              : plan.billing_period === 'yearly'
                              ? '/ year (12 months)'
                              : 'one-time (Lifetime)'}
                          </span>
                        </div>

                        <ul className="space-y-2.5">
                          {plan.features.map((feat) => (
                            <li key={feat} className="flex items-start gap-2.5 text-xs leading-relaxed">
                              <Check className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-success)]" />
                              <span>{feat}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      <div className="space-y-2 pt-2">
                        <Button
                          className="w-full"
                          size="lg"
                          variant={isYearly ? 'primary' : isLifetime ? 'secondary' : 'outline'}
                          disabled={Boolean(activeSubscription?.is_lifetime)}
                          onClick={() => handleOpenSubscribe(plan)}
                        >
                          {isLifetime && <InfinityIcon className="h-4 w-4" />}
                          {isYearly && <Crown className="h-4 w-4" />}
                          {getCtaLabel(plan.id)}
                        </Button>
                        <p className="text-center text-[11px] text-[var(--color-text-secondary)]">
                          {isLifetime
                            ? 'Lifetime software access only — excludes paper, ink & printing'
                            : 'Manual renewal only — no hidden auto-debit'}
                        </p>
                      </div>
                    </CardContent>
                  </Card>
                </motion.div>
              );
            })}
          </div>
        )}

        {/* Feature Comparison Table */}
        <Card>
          <CardContent className="p-0 overflow-x-auto">
            <div className="border-b border-[var(--color-border)] px-6 py-4">
              <h3 className="text-base font-semibold">Feature Comparison</h3>
              <p className="text-xs text-[var(--color-text-secondary)]">
                Compare billing duration, renewal terms, and included software capabilities
              </p>
            </div>
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--color-border)] bg-[var(--color-surface-subtle)] text-[var(--color-text-secondary)]">
                  <th className="px-6 py-3 font-semibold">Capability</th>
                  <th className="px-6 py-3 font-semibold">Monthly (₹399)</th>
                  <th className="px-6 py-3 font-semibold text-[var(--color-primary)]">Yearly (₹3,999 · Best Value)</th>
                  <th className="px-6 py-3 font-semibold">Lifetime (₹9,999 · One-Time)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-border)]">
                {COMPARISON_ROWS.map((row) => (
                  <tr key={row.feature} className="hover:bg-[var(--color-surface-subtle)]/50">
                    <td className="px-6 py-3.5 font-medium">{row.feature}</td>
                    {[row.monthly, row.yearly, row.lifetime].map((val, i) => (
                      <td key={i} className="px-6 py-3.5">
                        {typeof val === 'boolean' ? (
                          val ? (
                            <Check className="h-4 w-4 text-[var(--color-success)]" />
                          ) : (
                            <X className="h-4 w-4 text-[var(--color-text-secondary)]" />
                          )
                        ) : (
                          <span className="font-semibold">{val}</span>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      </main>

      {/* Cashfree Phone Confirmation Modal */}
      {checkoutPlan && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4">
          <Card className="w-full max-w-md overflow-hidden">
            <div className="h-1.5 w-full bg-[var(--color-primary)]" />
            <CardContent className="space-y-4 p-6">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-lg font-semibold">Complete Subscription Checkout</h3>
                  <p className="text-xs text-[var(--color-text-secondary)]">
                    {checkoutPlan.name} — ₹{checkoutPlan.price_inr.toLocaleString('en-IN')} INR
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCheckoutPlan(null)}
                  className="rounded-lg p-1 text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-subtle)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <form onSubmit={handleProceedPayment} className="space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold">
                    Mobile Number (Required by Cashfree Gateway)
                  </label>
                  <Input
                    type="tel"
                    required
                    maxLength={10}
                    placeholder="e.g. 9876543210"
                    value={customerPhone}
                    error={phoneError || undefined}
                    onChange={(e) => setCustomerPhone(e.target.value.replace(/\D/g, ''))}
                  />
                </div>

                <div className="rounded-[10px] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-3 text-xs text-[var(--color-text-secondary)]">
                  Subscription grants software access only. Physical paper, ink, and delivery remain separate.
                </div>

                <div className="flex justify-end gap-2">
                  <Button type="button" variant="ghost" onClick={() => setCheckoutPlan(null)} disabled={processingOrder}>
                    Cancel
                  </Button>
                  <Button type="submit" disabled={processingOrder}>
                    {processingOrder ? 'Launching Cashfree...' : `Pay ₹${checkoutPlan.price_inr.toLocaleString('en-IN')}`}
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
