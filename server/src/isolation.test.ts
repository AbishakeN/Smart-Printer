import crypto from 'node:crypto';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { getSupabaseAdmin } from './config/supabase.js';
import { createSignedGuestToken } from './middleware/auth.js';

describe('Multi-User & Multi-Shop Strict Isolation', () => {
  const app = createApp();
  const createdUserIds: string[] = [];
  const createdShopIds: string[] = [];

  let shopAId = '';
  let shopASlug = '';
  let shopBId = '';
  let shopBSlug = '';

  let adminAToken = '';
  let adminAId = '';
  let adminBToken = '';
  let staffAToken = '';
  let custAToken = '';
  let custBToken = '';
  let custAJobId = '';
  let shopARetainedDocId = '';
  let shopBJobId = '';
  let shopBRetainedDocId = '';
  const sharedGuestToken = createSignedGuestToken(`guest_shared_${Date.now()}`);

  beforeAll(async () => {
    const supabase = getSupabaseAdmin();
    const stamp = Date.now();

    shopASlug = `iso-shop-a-${stamp}`;
    shopBSlug = `iso-shop-b-${stamp}`;

    const [{ data: shopA }, { data: shopB }] = await Promise.all([
      supabase
        .from('shops')
        .insert({ name: 'Isolation Shop A', public_slug: shopASlug, qr_enabled: true, active: true })
        .select('*')
        .single(),
      supabase
        .from('shops')
        .insert({ name: 'Isolation Shop B', public_slug: shopBSlug, qr_enabled: true, active: true })
        .select('*')
        .single(),
    ]);
    shopAId = shopA!.id;
    shopBId = shopB!.id;
    createdShopIds.push(shopAId, shopBId);

    const password = 'IsoPassword123!';
    const adminAEmail = `iso-admin-a-${stamp}@test.local`;
    const adminBEmail = `iso-admin-b-${stamp}@test.local`;
    const staffAEmail = `iso-staff-a-${stamp}@test.local`;

    const [{ data: aUser }, { data: bUser }, { data: sUser }] = await Promise.all([
      supabase.auth.admin.createUser({ email: adminAEmail, password, email_confirm: true }),
      supabase.auth.admin.createUser({ email: adminBEmail, password, email_confirm: true }),
      supabase.auth.admin.createUser({ email: staffAEmail, password, email_confirm: true }),
    ]);

    adminAId = aUser.user!.id;
    createdUserIds.push(adminAId, bUser.user!.id, sUser.user!.id);

    await Promise.all([
      supabase.from('profiles').upsert({
        id: adminAId,
        name: 'Shop A Admin',
        email: adminAEmail,
        role: 'admin',
        shop_id: shopAId,
        active: true,
        can_print_approved: true,
      }),
      supabase.from('profiles').upsert({
        id: bUser.user!.id,
        name: 'Shop B Admin',
        email: adminBEmail,
        role: 'admin',
        shop_id: shopBId,
        active: true,
        can_print_approved: true,
      }),
      supabase.from('profiles').upsert({
        id: sUser.user!.id,
        name: 'Shop A Staff',
        email: staffAEmail,
        role: 'staff',
        shop_id: shopAId,
        active: true,
        can_print_approved: true,
      }),
    ]);

    const [loginA, loginB, loginS] = await Promise.all([
      request(app).post('/api/auth/login').send({ email: adminAEmail, password }),
      request(app).post('/api/auth/login').send({ email: adminBEmail, password }),
      request(app).post('/api/auth/login').send({ email: staffAEmail, password }),
    ]);
    adminAToken = loginA.body.accessToken;
    adminBToken = loginB.body.accessToken;
    staffAToken = loginS.body.accessToken;

    const regA = await request(app).post('/api/auth/register').send({
      name: 'Customer Alpha',
      email: `iso-cust-a-${stamp}@test.local`,
      password,
    });
    const regB = await request(app).post('/api/auth/register').send({
      name: 'Customer Beta',
      email: `iso-cust-b-${stamp}@test.local`,
      password,
    });
    custAToken = regA.body.accessToken;
    custBToken = regB.body.accessToken;
    createdUserIds.push(regA.body.user.id, regB.body.user.id);

    // Seed an active subscription & transaction for Admin B to ensure Admin A cannot view/touch it
    const orderIdB = `SP_ISO_B_${stamp}`;
    const { data: subB } = await supabase
      .from('user_subscriptions')
      .insert({
        user_id: bUser.user!.id,
        shop_id: shopBId,
        plan_id: 'monthly',
        plan_name: 'Monthly Plan',
        price: 399,
        currency: 'INR',
        billing_period: 'monthly',
        status: 'active',
        start_date: new Date().toISOString(),
        expiry_date: new Date(Date.now() + 25 * 86400_000).toISOString(),
        is_lifetime: false,
        cashfree_order_id: orderIdB,
        cashfree_payment_id: `cf_iso_${stamp}`,
        payment_status: 'success',
        webhook_status: 'processed',
        amount_paid: 399,
      })
      .select('*')
      .single();

    await supabase.from('subscription_transactions').insert({
      subscription_id: subB!.id,
      user_id: bUser.user!.id,
      plan_id: 'monthly',
      plan_name: 'Monthly Plan',
      action_type: 'purchase',
      amount: 399,
      currency: 'INR',
      cashfree_order_id: orderIdB,
      cashfree_payment_id: `cf_iso_${stamp}`,
      payment_status: 'success',
      webhook_status: 'processed',
    });

    // Seed retained documents in Shop A and Shop B
    const pngBuf = await sharp({
      create: { width: 120, height: 120, channels: 3, background: { r: 245, g: 245, b: 245 } },
    })
      .png()
      .toBuffer();

    const jobARes = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${custAToken}`)
      .set('x-guest-session', sharedGuestToken)
      .send({ shopId: shopAId, serviceType: 'document_printing', customerName: 'Customer Alpha' });
    expect(jobARes.status).toBe(201);
    custAJobId = jobARes.body.job.id;

    const upA = await request(app)
      .post(`/api/jobs/${custAJobId}/files`)
      .set('Authorization', `Bearer ${custAToken}`)
      .set('x-guest-session', sharedGuestToken)
      .attach('files', pngBuf, 'alpha-doc.png');
    expect(upA.status).toBe(201);

    const docsA = await request(app)
      .get('/api/retained-documents')
      .set('Authorization', `Bearer ${custAToken}`);
    shopARetainedDocId = docsA.body.documents[0].id;

    const jobBRes = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${custBToken}`)
      .send({ shopId: shopBId, serviceType: 'document_printing', customerName: 'Customer Beta' });
    expect(jobBRes.status).toBe(201);
    shopBJobId = jobBRes.body.job.id;

    const upB = await request(app)
      .post(`/api/jobs/${shopBJobId}/files`)
      .set('Authorization', `Bearer ${custBToken}`)
      .attach('files', pngBuf, 'beta-doc.png');
    expect(upB.status).toBe(201);

    const docsB = await request(app)
      .get('/api/retained-documents')
      .set('Authorization', `Bearer ${custBToken}`);
    shopBRetainedDocId = docsB.body.documents[0].id;
  });

  afterAll(async () => {
    const supabase = getSupabaseAdmin();
    for (const sId of createdShopIds) {
      await supabase.from('shops').delete().eq('id', sId);
    }
    const adminApi = supabase.auth.admin as unknown as {
      deleteUser?: (id: string) => Promise<unknown>;
    };
    if (typeof adminApi?.deleteUser === 'function') {
      for (const uId of createdUserIds) {
        await adminApi.deleteUser(uId).catch(() => {});
      }
    }
  });

  it('isolates shop user lists & user creation strictly to each admin shop', async () => {
    const resOwn = await request(app)
      .get(`/api/admin/users/${shopAId}`)
      .set('Authorization', `Bearer ${adminAToken}`);
    expect(resOwn.status).toBe(200);
    expect(resOwn.body.users.every((u: { shop_id: string; role: string }) => u.shop_id === shopAId && u.role !== 'super_admin')).toBe(true);

    const resCross = await request(app)
      .get(`/api/admin/users/${shopBId}`)
      .set('Authorization', `Bearer ${adminAToken}`);
    expect(resCross.status).toBe(403);

    const createCross = await request(app)
      .post('/api/admin/users')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        name: 'Rogue Staff',
        email: `rogue-${Date.now()}@test.local`,
        password: 'Password123!',
        role: 'staff',
        shopId: shopBId,
      });
    expect(createCross.status).toBe(403);

    const createAdmin = await request(app)
      .post('/api/admin/users')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        name: 'Escalated Admin',
        email: `esc-${Date.now()}@test.local`,
        password: 'Password123!',
        role: 'admin',
        shopId: shopAId,
      });
    expect(createAdmin.status).toBe(403);

    const staffListUsers = await request(app)
      .get(`/api/admin/users/${shopAId}`)
      .set('Authorization', `Bearer ${staffAToken}`);
    expect(staffListUsers.status).toBe(403);
  });

  it('prevents a shop admin from seeing or modifying other users subscriptions and invoices', async () => {
    const subsA = await request(app)
      .get('/api/admin/subscriptions')
      .set('Authorization', `Bearer ${adminAToken}`);
    expect(subsA.status).toBe(200);
    expect(subsA.body.subscriptions.every((s: { user_id: string }) => s.user_id === adminAId)).toBe(true);
    expect(subsA.body.transactions.every((t: { user_id: string }) => t.user_id === adminAId)).toBe(true);

    const subsB = await request(app)
      .get('/api/admin/subscriptions')
      .set('Authorization', `Bearer ${adminBToken}`);
    expect(subsB.status).toBe(200);
    expect(subsB.body.subscriptions.length).toBeGreaterThanOrEqual(1);
    const foreignSubId = subsB.body.subscriptions[0].id;
    const foreignOrderId = subsB.body.subscriptions[0].cashfree_order_id;

    const patchForeign = await request(app)
      .patch(`/api/admin/subscriptions/${foreignSubId}/status`)
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ status: 'suspended', reason: 'Unauthorized attempt' });
    expect(patchForeign.status).toBe(403);

    const invoiceForeign = await request(app)
      .get(`/api/subscriptions/invoice/${foreignOrderId}`)
      .set('Authorization', `Bearer ${adminAToken}`);
    expect(invoiceForeign.status).toBe(403);
  });

  it('prevents cross-shop retention, document download, reprint, jobs, and kiosk switching', async () => {
    const retA = await request(app)
      .get('/api/admin/retention')
      .set('Authorization', `Bearer ${adminAToken}`);
    expect(retA.status).toBe(200);
    expect(retA.body.documents.some((d: { id: string }) => d.id === shopARetainedDocId)).toBe(true);
    expect(retA.body.documents.some((d: { id: string }) => d.id === shopBRetainedDocId)).toBe(false);

    const crossDownload = await request(app)
      .get(`/api/retained-documents/${shopBRetainedDocId}/download`)
      .set('Authorization', `Bearer ${adminAToken}`);
    expect(crossDownload.status).toBe(403);

    const crossReprint = await request(app)
      .post(`/api/retained-documents/${shopBRetainedDocId}/reprint`)
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({});
    expect(crossReprint.status).toBe(403);

    const crossJobs = await request(app)
      .get(`/api/jobs?shopId=${shopBId}`)
      .set('Authorization', `Bearer ${adminAToken}`);
    expect(crossJobs.status).toBe(403);

    const kioskA = await request(app)
      .get(`/api/shops/kiosk/default?shop=${shopBSlug}`)
      .set('Authorization', `Bearer ${adminAToken}`);
    expect(kioskA.status).toBe(200);
    expect(kioskA.body.shop.id).toBe(shopAId);
    expect(kioskA.body.shops.length).toBe(1);
    expect(kioskA.body.shops[0].id).toBe(shopAId);
  });

  it('prevents customer B from accessing customer A jobs or documents even via shared guest token', async () => {
    // Customer A already owns custAJobId under sharedGuestToken; Customer B sends that same x-guest-session
    const myJobsB = await request(app)
      .get('/api/jobs/my')
      .set('Authorization', `Bearer ${custBToken}`)
      .set('x-guest-session', sharedGuestToken);
    expect(myJobsB.status).toBe(200);
    expect(myJobsB.body.jobs.some((j: { id: string }) => j.id === custAJobId)).toBe(false);

    const jobAGetByB = await request(app)
      .get(`/api/jobs/${custAJobId}`)
      .set('Authorization', `Bearer ${custBToken}`)
      .set('x-guest-session', sharedGuestToken);
    expect(jobAGetByB.status).toBe(403);

    const docsB = await request(app)
      .get('/api/retained-documents')
      .set('Authorization', `Bearer ${custBToken}`)
      .set('x-guest-session', sharedGuestToken);
    expect(docsB.status).toBe(200);
    expect(docsB.body.documents.some((d: { id: string }) => d.id === shopARetainedDocId)).toBe(false);
  });
});
