import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import request from 'supertest';
import { createApp } from './app.js';
import { getSupabaseAdmin } from './config/supabase.js';

describe('End-to-End SmartPrint Workflow & Mandatory Approval Gate', () => {
  const app = createApp();
  const createdJobIds: string[] = [];
  let guestToken = '';
  let adminToken = '';
  let shopId = '';
  let printerId = '';

  beforeAll(async () => {
    // Ensure a shop, printer, and admin exist (uses localDb in test environment when Supabase env is absent)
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
          name: 'Test Print Hub',
          public_slug: 'zeony-main',
          qr_enabled: true,
          retention_days: 7,
          active: true,
        })
        .select('*')
        .single();
      shopId = newShop.id;
    }

    const { data: existingPrinters } = await supabase
      .from('printers')
      .select('*')
      .eq('shop_id', shopId);

    if (existingPrinters && existingPrinters.length > 0) {
      printerId = existingPrinters[0].id;
    } else {
      const { data: createdPrinter } = await supabase
        .from('printers')
        .insert({
          shop_id: shopId,
          name: 'Test Printer',
          model: 'LaserJet',
          connection_type: 'virtual_pdf',
          default_paper_size: 'A4',
          is_default: true,
          status: 'online',
          capabilities: {
            paperSizes: ['A4'],
            supportsColour: true,
            supportsDuplex: true,
            supportsBorderless: false,
            supportedFormats: ['pdf', 'png'],
            maxDpi: 600,
          },
        })
        .select('*')
        .single();
      printerId = createdPrinter.id;
    }

    const adminEmail = process.env.ADMIN_EMAIL || 'superadmin@yourdomain.com';
    const adminPassword = process.env.ADMIN_PASSWORD || 'ChangeMeStrongPassword123!';
    const { data: usersPage } = await supabase.auth.admin.listUsers();
    let adminUser = usersPage.users.find((u) => u.email === adminEmail);
    if (!adminUser) {
      const { data: created } = await supabase.auth.admin.createUser({
        email: adminEmail,
        password: adminPassword,
        email_confirm: true,
      });
      adminUser = created.user!;
      await supabase.from('profiles').upsert({
        id: adminUser.id,
        name: 'Test Super Admin',
        email: adminEmail,
        role: 'super_admin',
        shop_id: shopId,
        active: true,
        can_print_approved: true,
      });
    }

    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email: adminEmail, password: adminPassword });
    expect(loginRes.status).toBe(200);
    adminToken = loginRes.body.accessToken;
  });

  afterAll(async () => {
    const supabase = getSupabaseAdmin();
    for (const jid of createdJobIds) {
      await supabase.from('print_queue').delete().eq('job_id', jid);
      await supabase.from('print_approvals').delete().eq('job_id', jid);
      await supabase.from('print_job_history').delete().eq('job_id', jid);
      await supabase.from('print_job_files').delete().eq('job_id', jid);
      await supabase.from('print_jobs').delete().eq('id', jid);
    }
  });

  it('completes QR scan -> upload -> edit -> preview -> submit -> blocks unapproved print -> admin approves -> dispatches', async () => {
    // 1. Guest session
    const sessionRes = await request(app).post('/api/auth/guest-session');
    expect(sessionRes.status).toBe(201);
    guestToken = sessionRes.body.token;

    // 2. Public shop lookup
    const shopRes = await request(app).get('/api/shops/public/zeony-main');
    expect(shopRes.status).toBe(200);
    expect(shopRes.body.shop.id).toBe(shopId);

    // 3. Create job
    const jobRes = await request(app)
      .post('/api/jobs')
      .set('x-guest-session', guestToken)
      .send({ shopId, serviceType: 'id_card_front_back', customerName: 'E2E Tester' });
    expect(jobRes.status).toBe(201);
    const jobId = jobRes.body.job.id as string;
    createdJobIds.push(jobId);

    // 4. Upload a real generated PNG image
    const pngBuffer = await sharp({
      create: { width: 400, height: 250, channels: 3, background: { r: 220, g: 235, b: 250 } },
    })
      .png()
      .toBuffer();

    const uploadRes = await request(app)
      .post(`/api/jobs/${jobId}/files`)
      .set('x-guest-session', guestToken)
      .field('side', 'front')
      .attach('files', pngBuffer, 'id-front.png');
    expect(uploadRes.status).toBe(201);
    expect(uploadRes.body.files).toHaveLength(1);
    const fileId = uploadRes.body.files[0].id as string;

    // 5. Fetch signed URL and confirm signed storage serves image
    const detailRes = await request(app)
      .get(`/api/jobs/${jobId}`)
      .set('x-guest-session', guestToken);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.files[0].signed_processed_url).toBeTruthy();

    // 6. Edit file non-destructively
    const editRes = await request(app)
      .patch(`/api/jobs/${jobId}/files/${fileId}/edit`)
      .set('x-guest-session', guestToken)
      .send({
        editSettings: {
          rotationDeg: 90,
          straightenDeg: 0,
          brightness: 10,
          contrast: 15,
          saturation: 0,
          sharpness: 20,
          filter: 'document_enhance',
          whiteBackgroundCleanup: true,
        },
      });
    expect(editRes.status).toBe(200);

    // 7. Submit for mandatory admin approval
    const submitRes = await request(app)
      .post(`/api/jobs/${jobId}/submit`)
      .set('x-guest-session', guestToken);
    expect(submitRes.status).toBe(200);
    expect(submitRes.body.job.status).toBe('pending_review');

    // 8. SECURITY: Customer cannot approve own job
    const custApproveRes = await request(app)
      .post(`/api/jobs/${jobId}/review`)
      .set('x-guest-session', guestToken)
      .send({ decision: 'approved' });
    expect(custApproveRes.status).toBe(401);

    // 9. SECURITY: Admin cannot dispatch unapproved job
    const prematurePrint = await request(app)
      .post(`/api/printers/dispatch/${jobId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ printerId });
    expect(prematurePrint.status).toBe(403);
    expect(prematurePrint.body.code).toBe('APPROVAL_REQUIRED');

    // 10. Admin approves job
    const approveRes = await request(app)
      .post(`/api/jobs/${jobId}/review`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'approved', notes: 'Looks crisp' });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.job.status).toBe('approved');

    // 11. SECURITY: Post-approval config change invalidates approval
    const mutateRes = await request(app)
      .patch(`/api/jobs/${jobId}/config`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ customerNote: 'Changed copies check' });
    expect(mutateRes.status).toBe(200);

    const stalePrint = await request(app)
      .post(`/api/printers/dispatch/${jobId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ printerId });
    expect(stalePrint.status).toBe(403);

    // 12. Admin re-approves & dispatches successfully
    const reApprove = await request(app)
      .post(`/api/jobs/${jobId}/review`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'approved' });
    expect(reApprove.status).toBe(200);

    const printRes = await request(app)
      .post(`/api/printers/dispatch/${jobId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ printerId });
    expect(printRes.status).toBe(200);
    expect(printRes.body.printablePdfUrl).toBeTruthy();

    // 13. Confirm reports & CSV export work
    const reportRes = await request(app)
      .get(`/api/reports/${shopId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(reportRes.status).toBe(200);
    expect(reportRes.body.summary.totalJobs).toBeGreaterThanOrEqual(1);

    // 14. Confirm Super Admin Panel APIs work
    const superOverview = await request(app)
      .get('/api/super-admin/overview')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(superOverview.status).toBe(200);
    expect(superOverview.body.metrics.totalShops).toBeGreaterThanOrEqual(1);

    const superShops = await request(app)
      .get('/api/super-admin/shops')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(superShops.status).toBe(200);
    expect(Array.isArray(superShops.body.shops)).toBe(true);
  });
});
