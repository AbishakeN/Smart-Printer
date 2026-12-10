import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { AppError } from '../middleware/errorHandler.js';

export interface CashfreeCreateOrderInput {
  orderId: string;
  amount: number;
  currency: 'INR';
  customerId: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  returnUrl: string;
  notifyUrl?: string;
  orderNote?: string;
}

export interface CashfreeOrderResponse {
  cf_order_id?: string | number;
  order_id: string;
  order_amount: number;
  order_currency: string;
  order_status: string;
  payment_session_id?: string;
  order_expiry_time?: string;
  created_at?: string;
}

export interface CashfreePaymentAttempt {
  cf_payment_id: string | number;
  order_id: string;
  payment_status: string;
  payment_amount: number;
  payment_currency: string;
  payment_group?: string;
  payment_message?: string;
  payment_time?: string;
  payment_completion_time?: string;
  error_details?: {
    error_code?: string;
    error_description?: string;
    error_reason?: string;
  } | null;
}

export function getCashfreeBaseUrl(): string {
  return env.CASHFREE_ENVIRONMENT === 'PRODUCTION'
    ? 'https://api.cashfree.com/pg'
    : 'https://sandbox.cashfree.com/pg';
}

export function isCashfreeConfigured(): boolean {
  return Boolean(
    env.CASHFREE_CLIENT_ID &&
      env.CASHFREE_CLIENT_SECRET &&
      !env.CASHFREE_CLIENT_ID.includes('your-cashfree') &&
      !env.CASHFREE_CLIENT_SECRET.includes('your-cashfree')
  );
}

export function assertCashfreeConfigured(): void {
  if (!isCashfreeConfigured()) {
    throw new AppError(
      'Cashfree Payment Gateway is not configured. Set CASHFREE_CLIENT_ID and CASHFREE_CLIENT_SECRET in server environment.',
      503,
      'CASHFREE_NOT_CONFIGURED'
    );
  }
}

function cashfreeHeaders(): Record<string, string> {
  assertCashfreeConfigured();
  return {
    'Content-Type': 'application/json',
    'x-api-version': env.CASHFREE_API_VERSION,
    'x-client-id': env.CASHFREE_CLIENT_ID,
    'x-client-secret': env.CASHFREE_CLIENT_SECRET,
  };
}

export async function createCashfreeOrder(
  input: CashfreeCreateOrderInput
): Promise<CashfreeOrderResponse> {
  const payload: Record<string, unknown> = {
    order_id: input.orderId,
    order_amount: Number(input.amount.toFixed(2)),
    order_currency: input.currency,
    customer_details: {
      customer_id: input.customerId,
      customer_name: input.customerName.slice(0, 90) || 'Express Print User',
      customer_email: input.customerEmail,
      customer_phone: input.customerPhone,
    },
    order_meta: {
      return_url: input.returnUrl,
      ...(input.notifyUrl ? { notify_url: input.notifyUrl } : {}),
    },
    order_note: input.orderNote ?? 'Express Print Subscription Plan',
  };

  const res = await fetch(`${getCashfreeBaseUrl()}/orders`, {
    method: 'POST',
    headers: cashfreeHeaders(),
    body: JSON.stringify(payload),
  });

  const data = (await res.json().catch(() => ({}))) as CashfreeOrderResponse & { message?: string };
  if (!res.ok || !data.payment_session_id) {
    throw new AppError(
      data.message || `Cashfree order creation failed (HTTP ${res.status})`,
      res.status >= 400 && res.status < 500 ? 400 : 502,
      'CASHFREE_ORDER_ERROR'
    );
  }

  return data;
}

export async function fetchCashfreeOrder(orderId: string): Promise<CashfreeOrderResponse> {
  const res = await fetch(`${getCashfreeBaseUrl()}/orders/${encodeURIComponent(orderId)}`, {
    method: 'GET',
    headers: cashfreeHeaders(),
  });
  const data = (await res.json().catch(() => ({}))) as CashfreeOrderResponse & { message?: string };
  if (!res.ok || !data.order_id) {
    throw new AppError(
      data.message || `Failed to fetch Cashfree order (${res.status})`,
      res.status === 404 ? 404 : 502,
      'CASHFREE_VERIFY_ERROR'
    );
  }
  return data;
}

export async function fetchCashfreeOrderPayments(orderId: string): Promise<CashfreePaymentAttempt[]> {
  const res = await fetch(`${getCashfreeBaseUrl()}/orders/${encodeURIComponent(orderId)}/payments`, {
    method: 'GET',
    headers: cashfreeHeaders(),
  });
  const data = (await res.json().catch(() => [])) as CashfreePaymentAttempt[] | { message?: string };
  if (!res.ok) {
    const msg = !Array.isArray(data) ? data.message : undefined;
    throw new AppError(
      msg || `Failed to fetch Cashfree payments (${res.status})`,
      502,
      'CASHFREE_VERIFY_ERROR'
    );
  }
  return Array.isArray(data) ? data : [];
}

/**
 * Verifies Cashfree Webhook HMAC-SHA256 signature (`timestamp + rawBody`).
 * Uses CASHFREE_WEBHOOK_SECRET when provided, or falls back to CASHFREE_CLIENT_SECRET per Cashfree docs.
 */
export function verifyCashfreeWebhookSignature(params: {
  signature: string | undefined;
  timestamp: string | undefined;
  rawBody: string | undefined;
  secretOverride?: string;
}): boolean {
  const secret = (params.secretOverride ?? env.CASHFREE_WEBHOOK_SECRET) || env.CASHFREE_CLIENT_SECRET;
  const { signature, timestamp, rawBody } = params;
  if (!secret || !signature || !timestamp || !rawBody) {
    return false;
  }

  const tsNum = Number(timestamp);
  if (!Number.isFinite(tsNum)) return false;
  // Support millisecond epoch (standard) or second epoch within a 15-minute replay tolerance
  const tsMs = tsNum < 1e12 ? tsNum * 1000 : tsNum;
  if (Math.abs(Date.now() - tsMs) > 15 * 60 * 1000) {
    return false;
  }

  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}${rawBody}`)
    .digest('base64');

  const sigBuf = Buffer.from(signature.trim(), 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}
