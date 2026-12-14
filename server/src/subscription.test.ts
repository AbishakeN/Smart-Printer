import crypto from 'node:crypto';
import request from 'supertest';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { getSupabaseAdmin } from './config/supabase.js';

function signWebhookPayload(rawBody: string, timestamp: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(`${timestamp}${rawBody}`).digest('base64');
}

describe('Subscription Plans, Cashfree Verification, Webhooks & Access Control', () => {
  const app = createApp();
  const createdUserIds: string[] = [];
  let adminToken = '';
  let customerToken = '';
  let customerUserId = '';
  let customer2Token = '';
  let customer2UserId = '';
  const testSecret = 'cf_test_webhook_secret_123456';

  beforeAll(async () => {
    env.CASHFREE_CLIENT_ID = 'cf_test_client_id';
    env.CASHFREE_CLIENT_SECRET = 'cf_test_client_secret';
    env.CASHFREE_WEBHOOK_SECRET = testSecret;
    env.CASHFREE_ENVIRONMENT = 'SANDBOX';
    env.CASHFREE_API_VERSION = '2025-01-01';

    const supabase = getSupabaseAdmin();

    // Ensure admin exists
    const adminEmail = `sub-admin-${Date.now()}@test.local`;
    const adminPass = 'AdminPass123!';
    const { data: aAuth } = await supabase.auth.admin.createUser({
      email: adminEmail,
      password: adminPass,
      email_confirm: true,
    });
    createdUserIds.push(aAuth.user!.id);
    await supabase.from('profiles').upsert({
      id: aAuth.user!.id,
      name: 'Subscription Admin',
      email: adminEmail,
      role: 'super_admin',
      shop_id: null,
      active: true,
      can_print_approved: true,
    });
    const adminLogin = await request(app).post('/api/auth/login').send({ email: adminEmail, password: adminPass });
    adminToken = adminLogin.body.accessToken;

    // Register customer #1 via /api/auth/register
    const c1Email = `sub-user1-${Date.now()}@test.local`;
    const c1Reg = await request(app).post('/api/auth/register').send({
      name: 'Subscriber One',
      email: c1Email,
      password: 'UserPass123!',
    });
    expect(c1Reg.status).toBe(201);
    customerToken = c1Reg.body.accessToken;
    customerUserId = c1Reg.body.user.id;
    createdUserIds.push(customerUserId);

    // Register customer #2
    const c2Email = `sub-user2-${Date.now()}@test.local`;
    const c2Reg = await request(app).post('/api/auth/register').send({
      name: 'Subscriber Two',
      email: c2Email,
      password: 'UserPass123!',
    });
    expect(c2Reg.status).toBe(201);
    customer2Token = c2Reg.body.accessToken;
    customer2UserId = c2Reg.body.user.id;
    createdUserIds.push(customer2UserId);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('exposes exactly the 3 configured plans (₹399 Monthly, ₹3,999 Yearly, ₹9,999 Lifetime)', async () => {
    const res = await request(app).get('/api/subscriptions/plans');
    expect(res.status).toBe(200);
    expect(res.body.plans).toHaveLength(3);
    expect(res.body.plans.map((p: { id: string; price_inr: number }) => [p.id, p.price_inr])).toEqual([
      ['monthly', 399],
      ['yearly', 3999],
      ['lifetime', 9999],
    ]);
  });

  it('blocks unauthenticated and unsubscribed users from subscription-protected features', async () => {
    const unauth = await request(app).get('/api/subscriptions/pro-features');
    expect(unauth.status).toBe(401);

    const unsub = await request(app)
      .get('/api/subscriptions/pro-features')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(unsub.status).toBe(403);
    expect(unsub.body.code).toBe('SUBSCRIPTION_REQUIRED');

    const nonAdmin = await request(app)
      .get('/api/admin/subscriptions')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(nonAdmin.status).toBe(403);
  });

  it('handles Cashfree order creation, failed & pending payments without activating, and verified Monthly activation + receipt + renewal', async () => {
    let createdOrderId = '';
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/orders') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        createdOrderId = body.order_id;
        expect(body.order_amount).toBe(399);
        expect(body.order_currency).toBe('INR');
        return new Response(
          JSON.stringify({
            order_id: body.order_id,
            order_amount: 399,
            order_currency: 'INR',
            order_status: 'ACTIVE',
            payment_session_id: `session_${body.order_id}`,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith(`/orders/${createdOrderId}`)) {
        return new Response(
          JSON.stringify({
            order_id: createdOrderId,
            order_amount: 399,
            order_currency: 'INR',
            order_status: 'ACTIVE',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith(`/orders/${createdOrderId}/payments`)) {
        return new Response(
          JSON.stringify([
            {
              cf_payment_id: 'cf_pay_fail_1',
              order_id: createdOrderId,
              payment_status: 'FAILED',
              payment_amount: 399,
              payment_currency: 'INR',
              payment_group: 'upi',
              payment_message: 'Insufficient balance',
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    });

    // 1. Create Monthly order
    const orderRes = await request(app)
      .post('/api/subscriptions/create-order')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ planId: 'monthly', customerPhone: '9876543210' });

    expect(orderRes.status).toBe(201);
    expect(orderRes.body.amount).toBe(399);
    expect(orderRes.body.paymentSessionId).toContain('session_');

    // 2. Verify FAILED payment does NOT activate subscription
    const failVerify = await request(app)
      .get(`/api/subscriptions/verify-payment/${createdOrderId}`)
      .set('Authorization', `Bearer ${customerToken}`);
    expect(failVerify.status).toBe(200);
    expect(failVerify.body.verified).toBe(false);
    expect(failVerify.body.status).toBe('failed');

    const stillBlocked = await request(app)
      .get('/api/subscriptions/pro-features')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(stillBlocked.status).toBe(403);

    // 3. Pending payment check does NOT activate
    fetchSpy.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith(`/orders/${createdOrderId}`)) {
        return new Response(
          JSON.stringify({ order_id: createdOrderId, order_amount: 399, order_currency: 'INR', order_status: 'ACTIVE' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify([
          {
            cf_payment_id: 'cf_pay_pend_1',
            order_id: createdOrderId,
            payment_status: 'PENDING',
            payment_amount: 399,
            payment_currency: 'INR',
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });
    const pendingVerify = await request(app)
      .get(`/api/subscriptions/verify-payment/${createdOrderId}`)
      .set('Authorization', `Bearer ${customerToken}`);
    expect(pendingVerify.body.verified).toBe(false);
    expect(pendingVerify.body.status).toBe('pending');

    // 4. Verified SUCCESS activates Monthly plan & grants protected access + invoice PDF
    fetchSpy.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith(`/orders/${createdOrderId}`)) {
        return new Response(
          JSON.stringify({ order_id: createdOrderId, order_amount: 399, order_currency: 'INR', order_status: 'PAID' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify([
          {
            cf_payment_id: 'cf_pay_ok_399',
            order_id: createdOrderId,
            payment_status: 'SUCCESS',
            payment_amount: 399,
            payment_currency: 'INR',
            payment_group: 'upi',
            payment_message: 'Transaction successful',
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const okVerify = await request(app)
      .get(`/api/subscriptions/verify-payment/${createdOrderId}`)
      .set('Authorization', `Bearer ${customerToken}`);
    expect(okVerify.status).toBe(200);
    expect(okVerify.body.verified).toBe(true);
    expect(okVerify.body.subscription.plan_id).toBe('monthly');
    expect(okVerify.body.subscription.status).toBe('active');
    expect(okVerify.body.subscription.is_lifetime).toBe(false);

    // Other user cannot view/verify someone else's order or invoice
    const forbiddenVerify = await request(app)
      .get(`/api/subscriptions/verify-payment/${createdOrderId}`)
      .set('Authorization', `Bearer ${customer2Token}`);
    expect(forbiddenVerify.status).toBe(403);

    // Protected feature unlocked now
    const proUnlocked = await request(app)
      .get('/api/subscriptions/pro-features')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(proUnlocked.status).toBe(200);
    expect(proUnlocked.body.unlocked).toBe(true);

    // PDF Receipt download works
    const invoiceRes = await request(app)
      .get(`/api/subscriptions/invoice/${okVerify.body.transaction.id}`)
      .set('Authorization', `Bearer ${customerToken}`);
    expect(invoiceRes.status).toBe(200);
    expect(invoiceRes.headers['content-type']).toContain('application/pdf');
    expect(invoiceRes.body.slice(0, 4).toString()).toBe('%PDF');

    // Manual renewal extends expiry cleanly
    let renewOrderId = '';
    fetchSpy.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/orders') && init?.method === 'POST') {
        const b = JSON.parse(String(init.body));
        renewOrderId = b.order_id;
        return new Response(
          JSON.stringify({ order_id: renewOrderId, order_amount: 399, order_currency: 'INR', order_status: 'ACTIVE', payment_session_id: 'sess_renew' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith(`/orders/${renewOrderId}`)) {
        return new Response(
          JSON.stringify({ order_id: renewOrderId, order_amount: 399, order_currency: 'INR', order_status: 'PAID' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify([{ cf_payment_id: 'cf_pay_renew_2', order_id: renewOrderId, payment_status: 'SUCCESS', payment_amount: 399, payment_currency: 'INR' }]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const renewOrder = await request(app)
      .post('/api/subscriptions/renew')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ customerPhone: '9876543210' });
    expect(renewOrder.status).toBe(201);

    const prevExpiryMs = new Date(okVerify.body.subscription.expiry_date).getTime();
    const renewVerify = await request(app)
      .get(`/api/subscriptions/verify-payment/${renewOrderId}`)
      .set('Authorization', `Bearer ${customerToken}`);
    expect(renewVerify.status).toBe(200);
    expect(new Date(renewVerify.body.subscription.expiry_date).getTime()).toBeGreaterThan(prevExpiryMs);
  });

  it('rejects invalid webhook signatures, prevents duplicate webhooks, enforces expiry, and validates Lifetime permanent access', async () => {
    let lifetimeOrderId = '';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/orders') && init?.method === 'POST') {
        const b = JSON.parse(String(init.body));
        lifetimeOrderId = b.order_id;
        return new Response(
          JSON.stringify({
            order_id: lifetimeOrderId,
            order_amount: 9999,
            order_currency: 'INR',
            order_status: 'ACTIVE',
            payment_session_id: 'sess_life_9999',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    });

    const orderRes = await request(app)
      .post('/api/subscriptions/create-order')
      .set('Authorization', `Bearer ${customer2Token}`)
      .send({ planId: 'lifetime', customerPhone: '9876543211' });
    expect(orderRes.status).toBe(201);
    expect(orderRes.body.amount).toBe(9999);

    const webhookPayload = {
      type: 'PAYMENT_SUCCESS_WEBHOOK',
      data: {
        order: { order_id: lifetimeOrderId, order_amount: 9999, order_currency: 'INR' },
        payment: {
          cf_payment_id: 'cf_life_pay_1',
          payment_status: 'SUCCESS',
          payment_amount: 9999,
          payment_currency: 'INR',
          payment_group: 'net_banking',
          payment_message: 'Lifetime plan paid',
        },
      },
    };
    const rawBody = JSON.stringify(webhookPayload);
    const ts = String(Date.now());

    // Invalid signature rejected
    const badSig = await request(app)
      .post('/api/payments/cashfree/webhook')
      .set('x-webhook-timestamp', ts)
      .set('x-webhook-signature', 'invalid_signature')
      .set('Content-Type', 'application/json')
      .send(rawBody);
    expect(badSig.status).toBe(401);

    // Valid signature activates Lifetime plan
    const validSig = signWebhookPayload(rawBody, ts, testSecret);
    const goodHook = await request(app)
      .post('/api/payments/cashfree/webhook')
      .set('x-webhook-timestamp', ts)
      .set('x-webhook-signature', validSig)
      .set('Content-Type', 'application/json')
      .send(rawBody);
    expect(goodHook.status).toBe(200);
    expect(goodHook.body.duplicate).toBe(false);

    // Duplicate webhook ignored idempotently
    const dupHook = await request(app)
      .post('/api/payments/cashfree/webhook')
      .set('x-webhook-timestamp', ts)
      .set('x-webhook-signature', validSig)
      .set('Content-Type', 'application/json')
      .send(rawBody);
    expect(dupHook.status).toBe(200);
    expect(dupHook.body.duplicate).toBe(true);

    // Lifetime subscription active & no expiry
    const curLife = await request(app)
      .get('/api/subscriptions/current')
      .set('Authorization', `Bearer ${customer2Token}`);
    expect(curLife.status).toBe(200);
    expect(curLife.body.hasAccess).toBe(true);
    expect(curLife.body.subscription.is_lifetime).toBe(true);
    expect(curLife.body.subscription.expiry_date).toBeNull();

    // Lifetime blocks duplicate renewal
    const lifeRenew = await request(app)
      .post('/api/subscriptions/renew')
      .set('Authorization', `Bearer ${customer2Token}`)
      .send({ customerPhone: '9876543211' });
    expect(lifeRenew.status).toBe(400);

    // Admin overview & status update + CSV export
    const adminOverview = await request(app)
      .get('/api/admin/subscriptions')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminOverview.status).toBe(200);
    expect(adminOverview.body.stats.lifetimeSubscribers).toBeGreaterThanOrEqual(1);
    expect(adminOverview.body.stats.verifiedRevenueInr).toBeGreaterThanOrEqual(9999);

    const exportRes = await request(app)
      .get('/api/admin/subscriptions/export')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(exportRes.status).toBe(200);
    expect(exportRes.headers['content-type']).toContain('text/csv');

    // Force Customer #1's subscription expiry date to past -> auto-expires & blocks pro-features
    const supabase = getSupabaseAdmin();
    await supabase
      .from('user_subscriptions')
      .update({ expiry_date: new Date(Date.now() - 3600_000).toISOString() })
      .eq('user_id', customerUserId)
      .eq('status', 'active');

    const expiredPro = await request(app)
      .get('/api/subscriptions/pro-features')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(expiredPro.status).toBe(403);
    expect(expiredPro.body.code).toBe('SUBSCRIPTION_EXPIRED');

    // Admin audit-logged status update
    const patchSub = await request(app)
      .patch(`/api/admin/subscriptions/${curLife.body.subscription.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'suspended', reason: 'Chargeback review' });
    expect(patchSub.status).toBe(200);
    expect(patchSub.body.subscription.status).toBe('suspended');
  });
});
