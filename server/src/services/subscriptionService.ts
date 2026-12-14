import crypto from 'node:crypto';
import type { Request } from 'express';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import {
  DEFAULT_SUBSCRIPTION_PLANS,
  type AdminSubscriptionStats,
  type SubscriptionPaymentStatus,
  type SubscriptionPlan,
  type SubscriptionPlanId,
  type SubscriptionStatus,
  type SubscriptionTransaction,
  type UserSubscription,
} from '@smartprint/shared';
import { env } from '../config/env.js';
import { resolvePublicAppBaseUrl } from '../config/origin.js';
import { getSupabaseAdmin } from '../config/supabase.js';
import type { AuthUser } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { recordAuditLog } from './auditService.js';
import {
  createCashfreeOrder,
  fetchCashfreeOrder,
  fetchCashfreeOrderPayments,
  verifyCashfreeWebhookSignature,
  type CashfreeOrderResponse,
  type CashfreePaymentAttempt,
} from './cashfreeService.js';

function addMonthsClamped(base: Date, months: number): Date {
  const result = new Date(base.getTime());
  const targetMonth = result.getUTCMonth() + months;
  const origDay = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(targetMonth);
  const maxDayInMonth = new Date(
    Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)
  ).getUTCDate();
  result.setUTCDate(Math.min(origDay, maxDayInMonth));
  return result;
}

export function computeRemainingDays(sub: {
  is_lifetime?: boolean;
  expiry_date?: string | null;
  status?: string;
}): number | null {
  if (sub.is_lifetime || !sub.expiry_date) return null;
  const diff = new Date(sub.expiry_date).getTime() - Date.now();
  return Math.max(0, Math.ceil(diff / 86400_000));
}

function enrichSubscription(row: UserSubscription): UserSubscription {
  return {
    ...row,
    price: Number(row.price),
    amount_paid: Number(row.amount_paid),
    is_lifetime: Boolean(row.is_lifetime),
    remaining_days: computeRemainingDays(row),
  };
}

export async function ensureSeedPlans(): Promise<SubscriptionPlan[]> {
  const supabase = getSupabaseAdmin();
  const { data } = await supabase
    .from('subscription_plans')
    .select('*')
    .order('sort_order', { ascending: true });

  if (data && data.length >= 3) {
    return (data as SubscriptionPlan[]).map((p) => ({
      ...p,
      price_inr: Number(p.price_inr),
      is_lifetime: Boolean(p.is_lifetime),
      active: Boolean(p.active),
      features: Array.isArray(p.features) ? p.features : [],
    }));
  }

  for (const plan of DEFAULT_SUBSCRIPTION_PLANS) {
    await supabase.from('subscription_plans').upsert(plan, { onConflict: 'id' });
  }

  return DEFAULT_SUBSCRIPTION_PLANS;
}

export async function getSubscriptionPlans(): Promise<SubscriptionPlan[]> {
  const plans = await ensureSeedPlans();
  return plans.filter((p) => p.active).sort((a, b) => a.sort_order - b.sort_order);
}

export async function getPlanById(planId: SubscriptionPlanId): Promise<SubscriptionPlan> {
  const plans = await ensureSeedPlans();
  const found = plans.find((p) => p.id === planId && p.active);
  if (!found) {
    throw new AppError(`Subscription plan "${planId}" not found`, 404);
  }
  return found;
}

export async function reconcileExpiredSubscriptionsForUser(userId: string): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { data: activeRows } = await supabase
    .from('user_subscriptions')
    .select('*')
    .eq('user_id', userId)
    .eq('status', 'active');

  const nowMs = Date.now();
  for (const row of (activeRows ?? []) as UserSubscription[]) {
    if (!row.is_lifetime && row.expiry_date && new Date(row.expiry_date).getTime() <= nowMs) {
      await supabase
        .from('user_subscriptions')
        .update({ status: 'expired' })
        .eq('id', row.id);
    }
  }
}

export async function reconcileAllExpiredSubscriptions(): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { data: activeRows } = await supabase
    .from('user_subscriptions')
    .select('*')
    .eq('status', 'active');

  const nowMs = Date.now();
  for (const row of (activeRows ?? []) as UserSubscription[]) {
    if (!row.is_lifetime && row.expiry_date && new Date(row.expiry_date).getTime() <= nowMs) {
      await supabase
        .from('user_subscriptions')
        .update({ status: 'expired' })
        .eq('id', row.id);
    }
  }
}

export async function getUserSubscriptionAccess(userId: string): Promise<{
  hasAccess: boolean;
  activeSubscription: UserSubscription | null;
  latestSubscription: UserSubscription | null;
}> {
  await reconcileExpiredSubscriptionsForUser(userId);
  const supabase = getSupabaseAdmin();
  const { data: subs } = await supabase
    .from('user_subscriptions')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });

  const list = ((subs ?? []) as UserSubscription[]).map(enrichSubscription);
  const nowMs = Date.now();
  const active =
    list.find(
      (s) =>
        s.status === 'active' &&
        (s.is_lifetime || !s.expiry_date || new Date(s.expiry_date).getTime() > nowMs)
    ) ?? null;

  return {
    hasAccess: Boolean(active),
    activeSubscription: active,
    latestSubscription: active ?? list[0] ?? null,
  };
}

export async function getUserSubscriptionHistory(userId: string): Promise<{
  subscriptions: UserSubscription[];
  transactions: SubscriptionTransaction[];
}> {
  await reconcileExpiredSubscriptionsForUser(userId);
  const supabase = getSupabaseAdmin();
  const [{ data: subs }, { data: txs }] = await Promise.all([
    supabase
      .from('user_subscriptions')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false }),
    supabase
      .from('subscription_transactions')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false }),
  ]);

  return {
    subscriptions: ((subs ?? []) as UserSubscription[]).map(enrichSubscription),
    transactions: ((txs ?? []) as SubscriptionTransaction[]).map((t) => ({
      ...t,
      amount: Number(t.amount),
      refund_amount: t.refund_amount !== null && t.refund_amount !== undefined ? Number(t.refund_amount) : null,
    })),
  };
}

export interface OrderGatewayHooks {
  createOrderFn?: typeof createCashfreeOrder;
  fetchOrderFn?: typeof fetchCashfreeOrder;
  fetchPaymentsFn?: typeof fetchCashfreeOrderPayments;
}

export async function createSubscriptionOrder(params: {
  user: AuthUser;
  planId: SubscriptionPlanId;
  customerPhone: string;
  actionType?: 'purchase' | 'upgrade' | 'renew';
  req?: Request;
  hooks?: OrderGatewayHooks;
}) {
  const plan = await getPlanById(params.planId);
  const access = await getUserSubscriptionAccess(params.user.id);

  if (access.activeSubscription?.is_lifetime) {
    throw new AppError('You already hold an active Lifetime subscription.', 400, 'ALREADY_LIFETIME');
  }

  let actionType: 'purchase' | 'upgrade' | 'renew' = params.actionType ?? 'purchase';
  if (!params.actionType && access.activeSubscription) {
    actionType = access.activeSubscription.plan_id === plan.id ? 'renew' : 'upgrade';
  }

  const orderId = `SP_${Date.now()}_${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const publicBase = resolvePublicAppBaseUrl(params.req);
  const returnUrl = `${publicBase}/subscription?order_id=${encodeURIComponent(orderId)}`;
  const notifyUrl =
    env.API_BASE_URL.startsWith('https://') && !env.API_BASE_URL.includes('localhost')
      ? `${env.API_BASE_URL}/api/payments/cashfree/webhook`
      : undefined;

  const createOrder = params.hooks?.createOrderFn ?? createCashfreeOrder;
  const cfOrder = await createOrder({
    orderId,
    amount: plan.price_inr,
    currency: 'INR',
    customerId: params.user.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'user',
    customerName: params.user.name,
    customerEmail: params.user.email,
    customerPhone: params.customerPhone,
    returnUrl,
    notifyUrl,
    orderNote: `${plan.name} (${plan.billing_period}) - ${params.user.email}`,
  });

  const supabase = getSupabaseAdmin();
  const { data: tx, error } = await supabase
    .from('subscription_transactions')
    .insert({
      user_id: params.user.id,
      plan_id: plan.id,
      plan_name: plan.name,
      action_type: actionType,
      amount: plan.price_inr,
      currency: 'INR',
      cashfree_order_id: orderId,
      payment_session_id: cfOrder.payment_session_id ?? null,
      payment_status: 'pending',
      webhook_status: 'not_received',
      raw_gateway_payload: cfOrder,
    })
    .select('*')
    .single();

  if (error || !tx) {
    throw new AppError(error?.message ?? 'Failed to record pending transaction', 500);
  }

  return {
    orderId,
    paymentSessionId: cfOrder.payment_session_id,
    environment: env.CASHFREE_ENVIRONMENT === 'PRODUCTION' ? 'production' : 'sandbox',
    amount: plan.price_inr,
    currency: 'INR',
    actionType,
    plan,
    transaction: tx as SubscriptionTransaction,
  };
}

async function activateSubscriptionForTransaction(params: {
  tx: SubscriptionTransaction;
  cfPaymentId: string | null;
  paymentMethod: string | null;
  gatewayMessage: string | null;
  rawPayload: unknown;
  webhookStatus?: string;
}): Promise<{ transaction: SubscriptionTransaction; subscription: UserSubscription; alreadyProcessed: boolean }> {
  const supabase = getSupabaseAdmin();
  const { tx } = params;

  // Idempotent guard: never activate or extend twice for the same successful Cashfree order
  if (tx.payment_status === 'success' && tx.subscription_id) {
    const { data: existingSub } = await supabase
      .from('user_subscriptions')
      .select('*')
      .eq('id', tx.subscription_id)
      .single();
    if (existingSub) {
      return {
        transaction: tx,
        subscription: enrichSubscription(existingSub as UserSubscription),
        alreadyProcessed: true,
      };
    }
  }

  const plan = await getPlanById(tx.plan_id);
  const access = await getUserSubscriptionAccess(tx.user_id);
  const { data: profile } = await supabase
    .from('profiles')
    .select('shop_id, email, name')
    .eq('id', tx.user_id)
    .maybeSingle();

  const now = new Date();
  let startDate = now;
  let expiryDate: string | null = null;
  let activatedSub: UserSubscription | null = null;

  if (plan.is_lifetime) {
    if (access.activeSubscription) {
      await supabase
        .from('user_subscriptions')
        .update({ status: 'cancelled' })
        .eq('id', access.activeSubscription.id);
    }
    const { data: inserted, error } = await supabase
      .from('user_subscriptions')
      .insert({
        user_id: tx.user_id,
        shop_id: profile?.shop_id ?? null,
        plan_id: plan.id,
        plan_name: plan.name,
        price: plan.price_inr,
        currency: 'INR',
        billing_period: 'lifetime',
        status: 'active',
        start_date: now.toISOString(),
        expiry_date: null,
        is_lifetime: true,
        cashfree_order_id: tx.cashfree_order_id,
        cashfree_payment_id: params.cfPaymentId,
        payment_status: 'success',
        webhook_status: params.webhookStatus ?? tx.webhook_status,
        amount_paid: tx.amount,
        purchased_at: now.toISOString(),
      })
      .select('*')
      .single();
    if (error || !inserted) throw new AppError(error?.message ?? 'Failed to activate lifetime subscription', 500);
    activatedSub = inserted as UserSubscription;
  } else if (
    access.activeSubscription &&
    !access.activeSubscription.is_lifetime &&
    access.activeSubscription.plan_id === plan.id &&
    tx.action_type === 'renew'
  ) {
    // Manual renewal on same active plan: extend from current expiry date
    const currentExpiry = access.activeSubscription.expiry_date
      ? new Date(access.activeSubscription.expiry_date)
      : now;
    const anchor = currentExpiry.getTime() > now.getTime() ? currentExpiry : now;
    const nextExpiry = addMonthsClamped(anchor, plan.duration_months ?? 1);
    expiryDate = nextExpiry.toISOString();

    const { data: updated, error } = await supabase
      .from('user_subscriptions')
      .update({
        status: 'active',
        expiry_date: expiryDate,
        cashfree_order_id: tx.cashfree_order_id,
        cashfree_payment_id: params.cfPaymentId,
        payment_status: 'success',
        webhook_status: params.webhookStatus ?? tx.webhook_status,
        amount_paid: Number(access.activeSubscription.amount_paid) + Number(tx.amount),
      })
      .eq('id', access.activeSubscription.id)
      .select('*')
      .single();
    if (error || !updated) throw new AppError(error?.message ?? 'Failed to extend subscription', 500);
    activatedSub = updated as UserSubscription;
  } else {
    // New purchase or plan upgrade (e.g. Monthly -> Yearly)
    if (access.activeSubscription) {
      await supabase
        .from('user_subscriptions')
        .update({ status: 'cancelled' })
        .eq('id', access.activeSubscription.id);
    }
    const nextExpiry = addMonthsClamped(startDate, plan.duration_months ?? 1);
    expiryDate = nextExpiry.toISOString();

    const { data: inserted, error } = await supabase
      .from('user_subscriptions')
      .insert({
        user_id: tx.user_id,
        shop_id: profile?.shop_id ?? null,
        plan_id: plan.id,
        plan_name: plan.name,
        price: plan.price_inr,
        currency: 'INR',
        billing_period: plan.billing_period,
        status: 'active',
        start_date: startDate.toISOString(),
        expiry_date: expiryDate,
        is_lifetime: false,
        cashfree_order_id: tx.cashfree_order_id,
        cashfree_payment_id: params.cfPaymentId,
        payment_status: 'success',
        webhook_status: params.webhookStatus ?? tx.webhook_status,
        amount_paid: tx.amount,
        purchased_at: now.toISOString(),
      })
      .select('*')
      .single();
    if (error || !inserted) throw new AppError(error?.message ?? 'Failed to activate subscription', 500);
    activatedSub = inserted as UserSubscription;
  }

  const { data: updatedTx } = await supabase
    .from('subscription_transactions')
    .update({
      subscription_id: activatedSub.id,
      cashfree_payment_id: params.cfPaymentId,
      payment_status: 'success',
      webhook_status: params.webhookStatus ?? tx.webhook_status,
      payment_method: params.paymentMethod,
      gateway_message: params.gatewayMessage ?? 'Verified payment successful',
      raw_gateway_payload: params.rawPayload,
      verified_at: now.toISOString(),
    })
    .eq('id', tx.id)
    .select('*')
    .single();

  await recordAuditLog({
    shopId: profile?.shop_id ?? null,
    actorId: tx.user_id,
    actorRole: 'customer',
    action: `subscription.${tx.action_type}.activated`,
    targetType: 'user_subscription',
    targetId: activatedSub.id,
    details: {
      planId: plan.id,
      amount: tx.amount,
      cashfreeOrderId: tx.cashfree_order_id,
      cashfreePaymentId: params.cfPaymentId,
    },
  });

  return {
    transaction: (updatedTx ?? tx) as SubscriptionTransaction,
    subscription: enrichSubscription(activatedSub),
    alreadyProcessed: false,
  };
}

function mapGatewayPaymentStatus(status: string | undefined): SubscriptionPaymentStatus {
  const s = (status || '').toUpperCase();
  if (s === 'SUCCESS') return 'success';
  if (s === 'FAILED') return 'failed';
  if (s === 'USER_DROPPED') return 'user_dropped';
  if (s === 'CANCELLED') return 'cancelled';
  if (s === 'REFUNDED') return 'refunded';
  return 'pending';
}

export async function verifyPaymentOrder(params: {
  orderId: string;
  requestingUser: AuthUser;
  hooks?: OrderGatewayHooks;
}) {
  const supabase = getSupabaseAdmin();
  const { data: txRow } = await supabase
    .from('subscription_transactions')
    .select('*')
    .eq('cashfree_order_id', params.orderId)
    .maybeSingle();

  if (!txRow) {
    throw new AppError('Subscription order not found', 404);
  }
  const tx = txRow as SubscriptionTransaction;

  const isSuperAdmin = params.requestingUser.role === 'super_admin';
  if (tx.user_id !== params.requestingUser.id && !isSuperAdmin) {
    throw new AppError('Forbidden', 403);
  }

  // Already verified and activated
  if (tx.payment_status === 'success' && tx.subscription_id) {
    const access = await getUserSubscriptionAccess(tx.user_id);
    return {
      verified: true,
      status: 'success' as SubscriptionPaymentStatus,
      alreadyProcessed: true,
      transaction: tx,
      subscription: access.activeSubscription ?? access.latestSubscription,
    };
  }

  const fetchOrder = params.hooks?.fetchOrderFn ?? fetchCashfreeOrder;
  const fetchPayments = params.hooks?.fetchPaymentsFn ?? fetchCashfreeOrderPayments;

  const [cfOrder, attempts] = await Promise.all([
    fetchOrder(params.orderId),
    fetchPayments(params.orderId),
  ]);

  // Strict server-side order ID, currency, and amount verification
  if (cfOrder.order_id !== tx.cashfree_order_id) {
    throw new AppError('Order ID mismatch during verification', 400, 'ORDER_ID_MISMATCH');
  }
  if (String(cfOrder.order_currency).toUpperCase() !== 'INR') {
    throw new AppError('Currency mismatch during verification', 400, 'CURRENCY_MISMATCH');
  }
  if (Math.abs(Number(cfOrder.order_amount) - Number(tx.amount)) > 0.01) {
    await supabase
      .from('subscription_transactions')
      .update({
        webhook_status: 'amount_mismatch',
        gateway_message: `Expected INR ${tx.amount}, Cashfree reported INR ${cfOrder.order_amount}`,
      })
      .eq('id', tx.id);
    throw new AppError('Payment amount verification mismatch', 400, 'AMOUNT_MISMATCH');
  }

  const successAttempt = attempts.find((a) => a.payment_status?.toUpperCase() === 'SUCCESS');
  const latestAttempt = successAttempt ?? attempts[0];

  if (successAttempt) {
    if (
      String(successAttempt.payment_currency).toUpperCase() !== 'INR' ||
      Math.abs(Number(successAttempt.payment_amount) - Number(tx.amount)) > 0.01
    ) {
      await supabase
        .from('subscription_transactions')
        .update({
          webhook_status: 'amount_mismatch',
          gateway_message: `Attempt amount/currency mismatch: ${successAttempt.payment_amount} ${successAttempt.payment_currency}`,
        })
        .eq('id', tx.id);
      throw new AppError('Payment attempt amount mismatch', 400, 'AMOUNT_MISMATCH');
    }

    const activated = await activateSubscriptionForTransaction({
      tx,
      cfPaymentId: String(successAttempt.cf_payment_id),
      paymentMethod: successAttempt.payment_group ?? null,
      gatewayMessage: successAttempt.payment_message ?? 'Payment verified via Cashfree',
      rawPayload: { order: cfOrder, payment: successAttempt },
    });

    return {
      verified: true,
      status: 'success' as SubscriptionPaymentStatus,
      alreadyProcessed: activated.alreadyProcessed,
      transaction: activated.transaction,
      subscription: activated.subscription,
    };
  }

  const mappedStatus =
    cfOrder.order_status?.toUpperCase() === 'EXPIRED'
      ? 'failed'
      : mapGatewayPaymentStatus(latestAttempt?.payment_status);

  const { data: updatedTx } = await supabase
    .from('subscription_transactions')
    .update({
      cashfree_payment_id: latestAttempt ? String(latestAttempt.cf_payment_id) : tx.cashfree_payment_id,
      payment_status: mappedStatus,
      payment_method: latestAttempt?.payment_group ?? tx.payment_method,
      gateway_message:
        latestAttempt?.error_details?.error_description ||
        latestAttempt?.payment_message ||
        `Order status: ${cfOrder.order_status}`,
      raw_gateway_payload: { order: cfOrder, attempts },
    })
    .eq('id', tx.id)
    .select('*')
    .single();

  return {
    verified: false,
    status: mappedStatus,
    alreadyProcessed: false,
    transaction: (updatedTx ?? tx) as SubscriptionTransaction,
    subscription: null,
  };
}

export async function processCashfreeWebhook(params: {
  signature: string | undefined;
  timestamp: string | undefined;
  rawBody: string | undefined;
  payload: Record<string, unknown>;
  secretOverride?: string;
}) {
  const supabase = getSupabaseAdmin();
  const isValidSig = verifyCashfreeWebhookSignature({
    signature: params.signature,
    timestamp: params.timestamp,
    rawBody: params.rawBody,
    secretOverride: params.secretOverride,
  });

  const eventType = String(params.payload?.type || 'UNKNOWN_WEBHOOK');
  const dataObj = (params.payload?.data ?? {}) as Record<string, unknown>;
  const orderObj = (dataObj.order ?? {}) as Partial<CashfreeOrderResponse>;
  const paymentObj = (dataObj.payment ?? {}) as Partial<CashfreePaymentAttempt>;
  const refundObj = (dataObj.refund ?? {}) as {
    refund_status?: string;
    refund_amount?: number;
    cf_refund_id?: string;
  };

  const orderId = orderObj.order_id ? String(orderObj.order_id) : '';
  const cfPaymentId = paymentObj.cf_payment_id ? String(paymentObj.cf_payment_id) : '';

  if (!isValidSig) {
    await supabase.from('webhook_events').insert({
      provider: 'cashfree',
      event_key: `invalid:${Date.now()}:${crypto.randomBytes(4).toString('hex')}`,
      order_id: orderId || null,
      event_type: eventType,
      signature_valid: false,
      processing_status: 'invalid_signature',
      payload: params.payload,
    });
    throw new AppError('Invalid Cashfree webhook signature', 401, 'INVALID_WEBHOOK_SIGNATURE');
  }

  const eventKey = `${eventType}:${orderId}:${cfPaymentId || params.timestamp || ''}`;
  const { data: existingEvent } = await supabase
    .from('webhook_events')
    .select('id, processing_status')
    .eq('event_key', eventKey)
    .maybeSingle();

  if (existingEvent) {
    if (orderId) {
      await supabase
        .from('subscription_transactions')
        .update({ webhook_status: 'duplicate_ignored' })
        .eq('cashfree_order_id', orderId)
        .eq('webhook_status', 'not_received');
    }
    return { ok: true, duplicate: true, eventKey };
  }

  await supabase.from('webhook_events').insert({
    provider: 'cashfree',
    event_key: eventKey,
    order_id: orderId || null,
    event_type: eventType,
    signature_valid: true,
    processing_status: 'processing',
    payload: params.payload,
  });

  if (!orderId) {
    await supabase
      .from('webhook_events')
      .update({ processing_status: 'ignored_no_order_id' })
      .eq('event_key', eventKey);
    return { ok: true, duplicate: false, ignored: true };
  }

  const { data: txRow } = await supabase
    .from('subscription_transactions')
    .select('*')
    .eq('cashfree_order_id', orderId)
    .maybeSingle();

  if (!txRow) {
    await supabase
      .from('webhook_events')
      .update({ processing_status: 'order_not_found' })
      .eq('event_key', eventKey);
    return { ok: true, duplicate: false, orderFound: false };
  }

  const tx = txRow as SubscriptionTransaction;

  // Validate amount & currency against stored DB transaction
  const reportedAmount = Number(paymentObj.payment_amount ?? orderObj.order_amount ?? tx.amount);
  const reportedCurrency = String(paymentObj.payment_currency ?? orderObj.order_currency ?? 'INR').toUpperCase();
  if (reportedCurrency !== 'INR' || Math.abs(reportedAmount - Number(tx.amount)) > 0.01) {
    await supabase
      .from('subscription_transactions')
      .update({
        webhook_status: 'amount_mismatch',
        gateway_message: `Webhook mismatch: reported ${reportedCurrency} ${reportedAmount}, expected INR ${tx.amount}`,
      })
      .eq('id', tx.id);
    await supabase
      .from('webhook_events')
      .update({ processing_status: 'amount_mismatch' })
      .eq('event_key', eventKey);
    throw new AppError('Webhook amount/currency mismatch', 400, 'AMOUNT_MISMATCH');
  }

  if (eventType.includes('REFUND') || refundObj.refund_status) {
    await supabase
      .from('subscription_transactions')
      .update({
        refund_status: refundObj.refund_status ?? 'PROCESSED',
        refund_amount: refundObj.refund_amount ?? tx.amount,
        payment_status: 'refunded',
        webhook_status: 'processed',
        raw_gateway_payload: params.payload,
      })
      .eq('id', tx.id);

    if (tx.subscription_id) {
      await supabase
        .from('user_subscriptions')
        .update({ status: 'cancelled', payment_status: 'refunded', webhook_status: 'processed' })
        .eq('id', tx.subscription_id);
    }

    await supabase
      .from('webhook_events')
      .update({ processing_status: 'processed' })
      .eq('event_key', eventKey);
    return { ok: true, duplicate: false, status: 'refunded' };
  }

  const mappedStatus = mapGatewayPaymentStatus(paymentObj.payment_status);
  if (mappedStatus === 'success') {
    await activateSubscriptionForTransaction({
      tx,
      cfPaymentId: cfPaymentId || tx.cashfree_payment_id,
      paymentMethod: paymentObj.payment_group ?? tx.payment_method,
      gatewayMessage: paymentObj.payment_message ?? 'Verified via Cashfree webhook',
      rawPayload: params.payload,
      webhookStatus: 'processed',
    });
  } else if (tx.payment_status !== 'success') {
    await supabase
      .from('subscription_transactions')
      .update({
        cashfree_payment_id: cfPaymentId || tx.cashfree_payment_id,
        payment_status: mappedStatus,
        webhook_status: 'processed',
        payment_method: paymentObj.payment_group ?? tx.payment_method,
        gateway_message:
          paymentObj.error_details?.error_description ||
          paymentObj.payment_message ||
          `Webhook event: ${eventType}`,
        raw_gateway_payload: params.payload,
      })
      .eq('id', tx.id);
  }

  await supabase
    .from('webhook_events')
    .update({ processing_status: 'processed' })
    .eq('event_key', eventKey);

  return { ok: true, duplicate: false, status: mappedStatus };
}

export async function generateSubscriptionInvoicePdf(params: {
  idOrOrderId: string;
  requestingUser: AuthUser;
}): Promise<{ pdfBuffer: Buffer; filename: string }> {
  const supabase = getSupabaseAdmin();
  const key = params.idOrOrderId;

  let tx: SubscriptionTransaction | null = null;
  const { data: byId } = await supabase
    .from('subscription_transactions')
    .select('*')
    .eq('id', key)
    .maybeSingle();

  if (byId) {
    tx = byId as SubscriptionTransaction;
  } else {
    const { data: byOrder } = await supabase
      .from('subscription_transactions')
      .select('*')
      .eq('cashfree_order_id', key)
      .maybeSingle();
    if (byOrder) tx = byOrder as SubscriptionTransaction;
    else {
      const { data: bySub } = await supabase
        .from('subscription_transactions')
        .select('*')
        .eq('subscription_id', key)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (bySub) tx = bySub as SubscriptionTransaction;
    }
  }

  if (!tx) throw new AppError('Payment receipt not found', 404);
  const isSuperAdmin = params.requestingUser.role === 'super_admin';
  if (tx.user_id !== params.requestingUser.id && !isSuperAdmin) {
    throw new AppError('Forbidden', 403);
  }

  const [{ data: profile }, { data: sub }] = await Promise.all([
    supabase.from('profiles').select('name, email').eq('id', tx.user_id).maybeSingle(),
    tx.subscription_id
      ? supabase.from('user_subscriptions').select('*').eq('id', tx.subscription_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const doc = await PDFDocument.create();
  const page = doc.addPage([595.28, 841.89]); // A4
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const fontReg = await doc.embedFont(StandardFonts.Helvetica);

  // Header bar
  page.drawRectangle({ x: 0, y: 760, width: 595.28, height: 82, color: rgb(0.145, 0.388, 0.922) });
  page.drawText('Express Print - Subscription Receipt', {
    x: 44,
    y: 798,
    size: 20,
    font: fontBold,
    color: rgb(1, 1, 1),
  });
  page.drawText('Official Verified Payment Receipt (Cashfree Payments)', {
    x: 44,
    y: 778,
    size: 10,
    font: fontReg,
    color: rgb(0.9, 0.95, 1),
  });

  const rows: Array<[string, string]> = [
    ['Receipt Reference', tx.id],
    ['Cashfree Order ID', tx.cashfree_order_id],
    ['Cashfree Payment ID', tx.cashfree_payment_id || 'Pending / N/A'],
    ['Payment Status', tx.payment_status.toUpperCase()],
    ['Payment Method', tx.payment_method ? tx.payment_method.toUpperCase() : 'Cashfree Checkout'],
    ['Customer Name', profile?.name || 'Express Print Subscriber'],
    ['Customer Email', profile?.email || '-'],
    ['Subscription Plan', tx.plan_name],
    ['Billing Action', tx.action_type.toUpperCase()],
    ['Amount Paid', `INR ${Number(tx.amount).toFixed(2)}`],
    ['Currency', tx.currency],
    ['Purchase Date', new Date(tx.created_at).toISOString()],
    [
      'Plan Start Date',
      sub?.start_date ? new Date(sub.start_date as string).toISOString() : 'Upon Payment Verification',
    ],
    [
      'Expiry / Validity',
      sub?.is_lifetime
        ? 'Lifetime Active (No Expiry - Software Features Only)'
        : sub?.expiry_date
        ? new Date(sub.expiry_date as string).toISOString()
        : 'Pending Activation',
    ],
  ];

  let y = 710;
  for (const [label, value] of rows) {
    page.drawText(label, { x: 44, y, size: 10, font: fontBold, color: rgb(0.28, 0.33, 0.41) });
    page.drawText(String(value).slice(0, 68), {
      x: 210,
      y,
      size: 10,
      font: fontReg,
      color: rgb(0.07, 0.09, 0.15),
    });
    page.drawLine({
      start: { x: 44, y: y - 8 },
      end: { x: 551, y: y - 8 },
      thickness: 0.5,
      color: rgb(0.88, 0.91, 0.94),
    });
    y -= 28;
  }

  page.drawText(
    'Note: Subscription covers Express Print software features only. Physical printing, paper, ink, and delivery charges remain separate.',
    { x: 44, y: Math.max(80, y - 30), size: 9, font: fontReg, color: rgb(0.39, 0.45, 0.54) }
  );

  const bytes = await doc.save();
  return {
    pdfBuffer: Buffer.from(bytes),
    filename: `ExpressPrint-Receipt-${tx.cashfree_order_id}.pdf`,
  };
}

export async function getAdminSubscriptionsOverview(params: {
  search?: string;
  status?: string;
  planId?: string;
  scopedUserId?: string;
}): Promise<{
  stats: AdminSubscriptionStats;
  subscriptions: Array<UserSubscription & { user_name: string; user_email: string }>;
  transactions: Array<SubscriptionTransaction & { user_name: string; user_email: string }>;
}> {
  await reconcileAllExpiredSubscriptions();
  const supabase = getSupabaseAdmin();

  let subsQuery = supabase.from('user_subscriptions').select('*').order('created_at', { ascending: false });
  let txsQuery = supabase.from('subscription_transactions').select('*').order('created_at', { ascending: false });
  let profilesQuery = supabase.from('profiles').select('id, name, email');

  if (params.scopedUserId) {
    subsQuery = subsQuery.eq('user_id', params.scopedUserId);
    txsQuery = txsQuery.eq('user_id', params.scopedUserId);
    profilesQuery = profilesQuery.eq('id', params.scopedUserId);
  }

  const [{ data: subs }, { data: txs }, { data: profiles }] = await Promise.all([
    subsQuery,
    txsQuery,
    profilesQuery,
  ]);

  const profileMap = new Map(
    ((profiles ?? []) as Array<{ id: string; name: string; email: string }>).map((p) => [p.id, p])
  );

  const allSubs = ((subs ?? []) as UserSubscription[]).map((s) => {
    const enriched = enrichSubscription(s);
    const p = profileMap.get(s.user_id);
    return {
      ...enriched,
      user_name: p?.name ?? 'User',
      user_email: p?.email ?? '-',
    };
  });

  const allTxs = ((txs ?? []) as SubscriptionTransaction[]).map((t) => {
    const p = profileMap.get(t.user_id);
    return {
      ...t,
      amount: Number(t.amount),
      refund_amount: t.refund_amount !== null && t.refund_amount !== undefined ? Number(t.refund_amount) : null,
      user_name: p?.name ?? 'User',
      user_email: p?.email ?? '-',
    };
  });

  const activeSubscribers = new Set<string>();
  let monthlySubscribers = 0;
  let yearlySubscribers = 0;
  let lifetimeSubscribers = 0;
  let activeSubscriptions = 0;
  let expiredSubscriptions = 0;

  for (const s of allSubs) {
    if (s.status === 'active') {
      activeSubscriptions += 1;
      activeSubscribers.add(s.user_id);
      if (s.plan_id === 'monthly') monthlySubscribers += 1;
      if (s.plan_id === 'yearly') yearlySubscribers += 1;
      if (s.plan_id === 'lifetime') lifetimeSubscribers += 1;
    } else if (s.status === 'expired') {
      expiredSubscriptions += 1;
    }
  }

  let verifiedRevenueInr = 0;
  let failedPayments = 0;
  let pendingPayments = 0;

  for (const t of allTxs) {
    if (t.payment_status === 'success') verifiedRevenueInr += Number(t.amount);
    else if (t.payment_status === 'failed' || t.payment_status === 'user_dropped' || t.payment_status === 'cancelled') {
      failedPayments += 1;
    } else if (t.payment_status === 'pending') {
      pendingPayments += 1;
    }
  }

  const q = (params.search || '').trim().toLowerCase();
  const filteredSubs = allSubs.filter((s) => {
    if (params.status && params.status !== 'all' && s.status !== params.status) return false;
    if (params.planId && params.planId !== 'all' && s.plan_id !== params.planId) return false;
    if (!q) return true;
    return (
      s.user_email.toLowerCase().includes(q) ||
      s.user_name.toLowerCase().includes(q) ||
      (s.cashfree_order_id || '').toLowerCase().includes(q) ||
      (s.cashfree_payment_id || '').toLowerCase().includes(q) ||
      s.plan_name.toLowerCase().includes(q)
    );
  });

  const filteredTxs = allTxs.filter((t) => {
    if (params.planId && params.planId !== 'all' && t.plan_id !== params.planId) return false;
    if (!q) return true;
    return (
      t.user_email.toLowerCase().includes(q) ||
      t.user_name.toLowerCase().includes(q) ||
      t.cashfree_order_id.toLowerCase().includes(q) ||
      (t.cashfree_payment_id || '').toLowerCase().includes(q) ||
      t.plan_name.toLowerCase().includes(q)
    );
  });

  return {
    stats: {
      totalSubscribers: new Set(allSubs.map((s) => s.user_id)).size,
      monthlySubscribers,
      yearlySubscribers,
      lifetimeSubscribers,
      activeSubscriptions,
      expiredSubscriptions,
      verifiedRevenueInr,
      failedPayments,
      pendingPayments,
    },
    subscriptions: filteredSubs,
    transactions: filteredTxs,
  };
}

export async function adminUpdateSubscriptionStatus(params: {
  subscriptionId: string;
  status: SubscriptionStatus;
  reason: string;
  actor: AuthUser;
  ipAddress?: string;
}): Promise<UserSubscription> {
  const supabase = getSupabaseAdmin();
  const { data: existing } = await supabase
    .from('user_subscriptions')
    .select('*')
    .eq('id', params.subscriptionId)
    .maybeSingle();

  if (!existing) {
    throw new AppError('Subscription record not found', 404);
  }

  const patch: Record<string, unknown> = { status: params.status };
  if (params.status === 'active' && !existing.start_date) {
    patch.start_date = new Date().toISOString();
  }

  const { data: updated, error } = await supabase
    .from('user_subscriptions')
    .update(patch)
    .eq('id', params.subscriptionId)
    .select('*')
    .single();

  if (error || !updated) {
    throw new AppError(error?.message ?? 'Failed to update subscription status', 400);
  }

  await recordAuditLog({
    shopId: existing.shop_id ?? params.actor.shopId,
    actorId: params.actor.id,
    actorRole: params.actor.role,
    action: 'admin.subscription.status_updated',
    targetType: 'user_subscription',
    targetId: params.subscriptionId,
    details: {
      previousStatus: existing.status,
      newStatus: params.status,
      reason: params.reason,
    },
    ipAddress: params.ipAddress,
  });

  return enrichSubscription(updated as UserSubscription);
}
