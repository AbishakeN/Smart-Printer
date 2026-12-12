import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import request from 'supertest';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { getSupabaseAdmin } from './config/supabase.js';
import { runRetentionCleanupSweep } from './services/retentionService.js';
import { sendDocumentRetentionWhatsApp } from './services/whatsappService.js';

function signWhatsAppBody(rawBody: string, secret: string): string {
  const hex = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  return `sha256=${hex}`;
}

describe('30-Day Document Retention, Reprint Workflow & WhatsApp Cloud API', () => {
  const app = createApp();
  let shopId = '';
  let adminToken = '';
  let user1Token = '';
  let user1Id = '';
  let user2Token = '';

  const appSecret = 'wa_test_app_secret_999';
  const verifyToken = 'wa_test_verify_token_123';

  beforeAll(async () => {
    env.WHATSAPP_ACCESS_TOKEN = 'wa_test_token';
    env.WHATSAPP_PHONE_NUMBER_ID = '106500000000001';
    env.WHATSAPP_API_VERSION = 'v22.0';
    env.WHATSAPP_TEMPLATE_NAME = 'smartprint_document_retention';
    env.WHATSAPP_TEMPLATE_LANGUAGE = 'en_US';
    env.WHATSAPP_APP_SECRET = appSecret;
    env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = verifyToken;
    env.CRON_SECRET = 'cron_secret_abc';

    const supabase = getSupabaseAdmin();
    const { data: existingShop } = await supabase
      .from('shops')
      .select('*')
      .eq('public_slug', 'zeony-main')
      .maybeSingle();

    if (existingShop) {
      shopId = existingShop.id;
    } else {
      const { data: newShop } = await supabase
        .from('shops')
        .insert({
          name: 'Retention Test Hub',
          public_slug: 'zeony-main',
          qr_enabled: true,
          retention_days: 7,
          active: true,
        })
        .select('*')
        .single();
      shopId = newShop.id;
    }

    const adminEmail = `ret-admin-${Date.now()}@test.local`;
    const { data: aAuth } = await supabase.auth.admin.createUser({
      email: adminEmail,
      password: 'Password123!',
      email_confirm: true,
    });
    await supabase.from('profiles').upsert({
      id: aAuth.user!.id,
      name: 'Retention Admin',
      email: adminEmail,
      role: 'admin',
      shop_id: shopId,
      active: true,
      can_print_approved: true,
    });
    const adminLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: adminEmail, password: 'Password123!' });
    adminToken = adminLogin.body.accessToken;

    const u1Res = await request(app).post('/api/auth/register').send({
      name: 'Retained User One',
      email: `ret-u1-${Date.now()}@test.local`,
      password: 'Password123!',
      whatsappNumber: '+919876543210',
      whatsappOptIn: true,
    });
    expect(u1Res.status).toBe(201);
    user1Token = u1Res.body.accessToken;
    user1Id = u1Res.body.user.id;

    const u2Res = await request(app).post('/api/auth/register').send({
      name: 'Retained User Two',
      email: `ret-u2-${Date.now()}@test.local`,
      password: 'Password123!',
    });
    user2Token = u2Res.body.accessToken;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('records 30-day retention on upload, triggers WhatsApp template manually via Send endpoint, tracks webhook status, and prevents unauthorized/expired access & deletion', async () => {
    let sentCalls = 0;
    const uniqueWamid = `wamid.test.${Date.now()}.${Math.random().toString(36).slice(2, 7)}`;
    let capturedWaPayload: Record<string, unknown> | null = null;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('graph.facebook.com')) {
        sentCalls += 1;
        capturedWaPayload = JSON.parse(String(init?.body || '{}'));
        return new Response(
          JSON.stringify({ messages: [{ id: uniqueWamid }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    });

    // 1. Create job & upload document
    const jobRes = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${user1Token}`)
      .send({ shopId, serviceType: 'document_printing', customerName: 'Retained User One' });
    expect(jobRes.status).toBe(201);
    const jobId = jobRes.body.job.id as string;

    const pngBuf = await sharp({
      create: { width: 300, height: 400, channels: 3, background: { r: 240, g: 245, b: 255 } },
    })
      .png()
      .toBuffer();

    const uploadRes = await request(app)
      .post(`/api/jobs/${jobId}/files`)
      .set('Authorization', `Bearer ${user1Token}`)
      .field('whatsappNumber', '9876543210')
      .attach('files', pngBuf, 'college-marksheet.png');
    expect(uploadRes.status).toBe(201);
    const uploadedFileId = uploadRes.body.files[0].id as string;

    // 2. Check 30-day expiry calculation & WhatsApp Graph API call
    const listRes = await request(app)
      .get('/api/retained-documents')
      .set('Authorization', `Bearer ${user1Token}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.documents.length).toBeGreaterThanOrEqual(1);
    const retained = listRes.body.documents[0];
    expect(retained.original_filename).toBe('college-marksheet.png');
    expect(retained.document_status).toBe('active');
    expect(retained.reprint_eligible).toBe(true);
    expect(retained.remaining_days).toBeGreaterThanOrEqual(29);
    expect(retained.remaining_days).toBeLessThanOrEqual(30);

    const diffDays =
      (new Date(retained.expires_at).getTime() - new Date(retained.uploaded_at).getTime()) /
      (86400 * 1000);
    expect(Math.round(diffDays)).toBe(30);

    // Admin overview pre-fills uploaded WhatsApp number (+919876543210)
    const preSendAdmin = await request(app)
      .get('/api/admin/retention')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(preSendAdmin.status).toBe(200);
    const preDoc = preSendAdmin.body.documents.find((d: { id: string }) => d.id === retained.id);
    expect(preDoc?.user_whatsapp_number).toBe('+919876543210');

    // Authorized Save to Files (download retained document + job file)
    const dlRetained = await request(app)
      .get(`/api/retained-documents/${retained.id}/download`)
      .set('Authorization', `Bearer ${user1Token}`);
    expect(dlRetained.status).toBe(200);
    expect(String(dlRetained.headers['content-disposition'])).toContain('college-marksheet.png');

    const dlJobFile = await request(app)
      .get(`/api/jobs/${jobId}/files/${uploadedFileId}/download`)
      .set('Authorization', `Bearer ${user1Token}`);
    expect(dlJobFile.status).toBe(200);

    const unauthDl = await request(app)
      .get(`/api/retained-documents/${retained.id}/download`)
      .set('Authorization', `Bearer ${user2Token}`);
    expect(unauthDl.status).toBe(403);

    // No auto-send on upload — manual Send button triggers WhatsApp
    expect(sentCalls).toBe(0);

    const manualSend = await request(app)
      .post(`/api/admin/retention/${retained.id}/send-whatsapp`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        whatsappNumber: '+919876543210',
        recipientName: 'Retained User One',
        messageType: 'retention_template',
      });
    expect(manualSend.status).toBe(200);
    expect(manualSend.body.notification.delivery_status).toBe('sent');
    expect(sentCalls).toBe(1);
    expect((capturedWaPayload as { to?: string })?.to).toBe('919876543210');

    // Duplicate WhatsApp template send for same document is prevented idempotently
    const dupWa = await sendDocumentRetentionWhatsApp({
      retainedDocumentId: retained.id,
      jobId,
      shopId,
      userId: user1Id,
      customerSessionId: retained.customer_session_id,
      recipientName: 'Retained User One',
      whatsappNumber: '919876543210',
      documentName: 'college-marksheet.png',
      uploadedAtIso: retained.uploaded_at,
      expiresAtIso: retained.expires_at,
      appUrl: 'http://localhost:5173',
    });
    expect(dupWa.duplicate).toBe(true);
    expect(sentCalls).toBe(1);

    // 3. Meta WhatsApp Webhook challenge & signed status updates
    const challenge = await request(app).get(
      `/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${verifyToken}&hub.challenge=CHAL999`
    );
    expect(challenge.status).toBe(200);
    expect(challenge.text).toBe('CHAL999');

    const hookPayload = {
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              value: {
                statuses: [
                  { id: uniqueWamid, status: 'delivered', timestamp: String(Math.floor(Date.now() / 1000)) },
                ],
              },
            },
          ],
        },
      ],
    };
    const hookRaw = JSON.stringify(hookPayload);

    const badWebhook = await request(app)
      .post('/api/webhooks/whatsapp')
      .set('x-hub-signature-256', 'sha256=deadbeef')
      .set('Content-Type', 'application/json')
      .send(hookRaw);
    expect(badWebhook.status).toBe(401);

    const goodWebhook = await request(app)
      .post('/api/webhooks/whatsapp')
      .set('x-hub-signature-256', signWhatsAppBody(hookRaw, appSecret))
      .set('Content-Type', 'application/json')
      .send(hookRaw);
    expect(goodWebhook.status).toBe(200);
    expect(goodWebhook.body.updated).toBe(1);

    // 4. Unauthorized user cannot reprint User 1's document
    const unauthReprint = await request(app)
      .post(`/api/retained-documents/${retained.id}/reprint`)
      .set('Authorization', `Bearer ${user2Token}`)
      .send({});
    expect(unauthReprint.status).toBe(403);

    // 5. Authorized Reprint creates a brand-new job with its own file copy without re-uploading
    const reprintRes = await request(app)
      .post(`/api/retained-documents/${retained.id}/reprint`)
      .set('Authorization', `Bearer ${user1Token}`)
      .send({ customerNote: 'Need 2 extra copies' });
    expect(reprintRes.status).toBe(201);
    const reprintJobId = reprintRes.body.job.id as string;
    expect(reprintJobId).not.toBe(jobId);

    const reprintDetail = await request(app)
      .get(`/api/jobs/${reprintJobId}`)
      .set('Authorization', `Bearer ${user1Token}`);
    expect(reprintDetail.status).toBe(200);
    expect(reprintDetail.body.files).toHaveLength(1);
    expect(reprintDetail.body.files[0].signed_processed_url).toBeTruthy();

    // 6. Expire ONLY the original document, verify reprint is blocked + storage file deleted + retry handles failures cleanly
    const origPathOnDisk = path.resolve(env.LOCAL_STORAGE_DIR, retained.original_storage_path);
    expect(fs.existsSync(origPathOnDisk)).toBe(true);

    const supabase = getSupabaseAdmin();
    await supabase
      .from('retained_documents')
      .update({ expires_at: new Date(Date.now() - 3600_000).toISOString() })
      .eq('id', retained.id);

    // Reprint blocked after expiration
    const expiredReprint = await request(app)
      .post(`/api/retained-documents/${retained.id}/reprint`)
      .set('Authorization', `Bearer ${user1Token}`)
      .send({});
    expect(expiredReprint.status).toBe(410);

    // Direct job detail hides signed URLs once expired
    const expiredJobDetail = await request(app)
      .get(`/api/jobs/${jobId}`)
      .set('Authorization', `Bearer ${user1Token}`);
    expect(expiredJobDetail.status).toBe(200);
    expect(expiredJobDetail.body.files[0].signed_original_url).toBeNull();
    expect(expiredJobDetail.body.files[0].signed_processed_url).toBeNull();

    // Simulate failed storage deletion first -> recorded & scheduled for retry
    const failedSweep = await runRetentionCleanupSweep({
      triggeredBy: 'test_failure',
      removeFn: async () => {
        throw new Error('Simulated transient storage error');
      },
    });
    expect(failedSweep.failedDeletions).toBe(1);

    // Clear next_retry_at to simulate backoff elapsed, then run cron cleanup endpoint successfully
    await supabase
      .from('retained_documents')
      .update({ next_retry_at: new Date(Date.now() - 1000).toISOString() })
      .eq('id', retained.id);

    const cronRes = await request(app)
      .post('/api/cron/retention-cleanup')
      .set('Authorization', 'Bearer cron_secret_abc');
    expect(cronRes.status).toBe(200);
    expect(cronRes.body.deletedDocuments).toBe(1);
    expect(fs.existsSync(origPathOnDisk)).toBe(false);

    // Reprint job file remains intact because its document is NOT expired!
    const activeReprintDetail = await request(app)
      .get(`/api/jobs/${reprintJobId}`)
      .set('Authorization', `Bearer ${user1Token}`);
    expect(activeReprintDetail.status).toBe(200);
    expect(activeReprintDetail.body.files[0].signed_processed_url).toBeTruthy();

    // Admin overview statistics reflect deleted doc & delivered WhatsApp message
    const adminRetention = await request(app)
      .get('/api/admin/retention')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminRetention.status).toBe(200);
    expect(adminRetention.body.stats.successfullyDeletedDocuments).toBeGreaterThanOrEqual(1);
    expect(adminRetention.body.stats.whatsappMessagesSent).toBeGreaterThanOrEqual(1);
  });

  it('retries failed WhatsApp API sends cleanly without losing delivery state', async () => {
    // 1. Fail initially on Meta Graph API
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(async () => {
      return new Response(JSON.stringify({ error: { code: 131000, message: 'Temporary Meta outage' } }), {
        status: 500,
      });
    });

    const supabase = getSupabaseAdmin();
    const { data: fakeRetained } = await supabase
      .from('retained_documents')
      .insert({
        shop_id: shopId,
        user_id: user1Id,
        customer_session_id: 'sess_wa_retry',
        user_display_name: 'Retry User',
        original_filename: 'retry-doc.pdf',
        file_type: 'pdf',
        mime_type: 'application/pdf',
        file_size_bytes: 1234,
        page_count: 1,
        uploaded_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 30 * 86400 * 1000).toISOString(),
        document_status: 'active',
      })
      .select('*')
      .single();

    const firstAttempt = await sendDocumentRetentionWhatsApp({
      retainedDocumentId: fakeRetained.id,
      jobId: 'job_fake_1',
      shopId,
      userId: user1Id,
      customerSessionId: 'sess_wa_retry',
      recipientName: 'Retry User',
      whatsappNumber: '919811112222',
      documentName: 'retry-doc.pdf',
      uploadedAtIso: fakeRetained.uploaded_at,
      expiresAtIso: fakeRetained.expires_at,
      appUrl: 'http://localhost:5173',
    });
    expect(firstAttempt.notification?.delivery_status).toBe('failed');
    expect(firstAttempt.notification?.retry_count).toBe(1);

    // Move next_retry_at into past & stub recovery on Meta Graph API
    await supabase
      .from('whatsapp_notifications')
      .update({ next_retry_at: new Date(Date.now() - 1000).toISOString() })
      .eq('id', firstAttempt.notification!.id);

    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(async () => {
      return new Response(JSON.stringify({ messages: [{ id: 'wamid.retry.ok' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const retryRes = await request(app)
      .post('/api/admin/whatsapp/retry')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(retryRes.status).toBe(200);
    expect(retryRes.body.succeeded).toBeGreaterThanOrEqual(1);
  });

  it('supports adding Bluetooth and Wi-Fi wireless printers', async () => {
    const btRes = await request(app)
      .post(`/api/printers/${shopId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Thermal Counter BT',
        model: 'Epson TM-P20II',
        connection_type: 'bluetooth',
        system_printer_name: 'TM-P20II-BT',
        default_paper_size: 'A4',
        is_default: false,
        status: 'online',
        capabilities: {
          paperSizes: ['A4', 'A5'],
          supportsColour: false,
          supportsDuplex: false,
          supportsBorderless: false,
          supportedFormats: ['pdf', 'png', 'jpg'],
          maxDpi: 600,
        },
      });
    expect(btRes.status).toBe(201);
    expect(btRes.body.printer.connection_type).toBe('bluetooth');

    const wifiRes = await request(app)
      .post(`/api/printers/${shopId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Canon Wireless Shop',
        model: 'Canon PIXMA G3020',
        connection_type: 'wifi',
        system_printer_name: '192.168.1.50',
        default_paper_size: 'A4',
        is_default: false,
        status: 'online',
        capabilities: {
          paperSizes: ['A4', 'PHOTO_4X6'],
          supportsColour: true,
          supportsDuplex: true,
          supportsBorderless: true,
          supportedFormats: ['pdf', 'png', 'jpg'],
          maxDpi: 1200,
        },
      });
    expect(wifiRes.status).toBe(201);
    expect(wifiRes.body.printer.connection_type).toBe('wifi');

    const probeRes = await request(app)
      .post(`/api/printers/${shopId}/probe`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(probeRes.status).toBe(200);
    expect(Array.isArray(probeRes.body.detected)).toBe(true);
  });

  it('orders active print jobs FIFO (oldest first) and moves completed jobs down below', async () => {
    const firstRes = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${user1Token}`)
      .send({ shopId, serviceType: 'document_printing', customerName: 'Line Person 1' });
    expect(firstRes.status).toBe(201);
    const firstId = firstRes.body.job.id as string;

    await new Promise((r) => setTimeout(r, 15));

    const secondRes = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${user2Token}`)
      .send({ shopId, serviceType: 'document_printing', customerName: 'Line Person 2' });
    expect(secondRes.status).toBe(201);
    const secondId = secondRes.body.job.id as string;

    // Before completion: Person 1 appears before Person 2
    const listBefore = await request(app)
      .get(`/api/jobs?shopId=${shopId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(listBefore.status).toBe(200);
    const idsBefore = (listBefore.body.jobs as Array<{ id: string }>).map((j) => j.id);
    expect(idsBefore.indexOf(firstId)).toBeLessThan(idsBefore.indexOf(secondId));

    // Mark Person 1 completed -> Person 2 moves ahead of Person 1
    const supabase = getSupabaseAdmin();
    await supabase.from('print_jobs').update({ status: 'completed' }).eq('id', firstId);

    const listAfter = await request(app)
      .get(`/api/jobs?shopId=${shopId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(listAfter.status).toBe(200);
    const idsAfter = (listAfter.body.jobs as Array<{ id: string }>).map((j) => j.id);
    expect(idsAfter.indexOf(secondId)).toBeLessThan(idsAfter.indexOf(firstId));
  });
});
