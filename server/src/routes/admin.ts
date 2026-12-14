import { Router } from 'express';
import { z } from 'zod';
import { adminUpdateSubscriptionStatusSchema, sendManualWhatsAppSchema } from '@smartprint/shared';
import { getSupabaseAdmin } from '../config/supabase.js';
import { resolvePublicAppBaseUrl } from '../config/origin.js';
import { assertShopAccess, invalidateAuthCache, requireRole } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { recordAuditLog } from '../services/auditService.js';
import { isLibreOfficeAvailable } from '../services/conversionService.js';
import { removePrivateObjects } from '../services/storageService.js';
import {
  adminUpdateSubscriptionStatus,
  getAdminSubscriptionsOverview,
} from '../services/subscriptionService.js';
import {
  getAdminRetentionOverview,
  runRetentionCleanupSweep,
  sendManualWhatsAppForRetainedDocument,
} from '../services/retentionService.js';
import {
  retryFailedWhatsAppNotifications,
  sendManualWhatsAppMessage,
} from '../services/whatsappService.js';

export const adminRouter = Router();

// List users / staff
adminRouter.get('/users/:shopId', requireRole('super_admin', 'admin'), async (req, res, next) => {
  try {
    const shopId = String(req.params.shopId);
    if (!assertShopAccess(req.authUser!, shopId)) throw new AppError('Forbidden', 403);
    const supabase = getSupabaseAdmin();

    let query = supabase.from('profiles').select('*').order('created_at', { ascending: false });
    if (req.authUser!.role !== 'super_admin') {
      query = query.eq('shop_id', shopId).neq('role', 'super_admin');
    } else if (typeof req.query.scope === 'string' && req.query.scope === 'shop') {
      query = query.eq('shop_id', shopId);
    }
    const [{ data, error }, { data: shops }] = await Promise.all([
      query,
      supabase.from('shops').select('id, name, public_slug'),
    ]);
    if (error) throw new AppError(error.message, 400);

    const shopMap = new Map((shops ?? []).map((s) => [s.id, s]));
    const users = (data ?? []).map((u) => ({
      ...u,
      shop_name: u.shop_id ? shopMap.get(u.shop_id)?.name ?? 'Unknown' : 'Global',
    }));
    res.json({ users });
  } catch (err) {
    next(err);
  }
});

// Create admin/staff user (Super Admin for any shop/role; Shop Admin for staff in own shop)
adminRouter.post('/users', requireRole('super_admin', 'admin'), async (req, res, next) => {
  try {
    const body = z
      .object({
        name: z.string().trim().min(2).max(120),
        email: z.string().trim().email(),
        password: z.string().min(8).max(128),
        role: z.enum(['super_admin', 'admin', 'staff']),
        shopId: z.string().uuid(),
        canPrintApproved: z.boolean().default(true),
      })
      .parse(req.body);

    const isSuperAdmin = req.authUser!.role === 'super_admin';
    if (!isSuperAdmin) {
      if (!assertShopAccess(req.authUser!, body.shopId) || body.role !== 'staff') {
        throw new AppError('Shop admins can only create staff accounts for their own shop', 403);
      }
    }

    const supabase = getSupabaseAdmin();
    const { data: targetShop } = await supabase
      .from('shops')
      .select('id, name')
      .eq('id', body.shopId)
      .maybeSingle();
    if (!targetShop) throw new AppError('Target print shop not found', 404);

    const normalizedEmail = body.email.toLowerCase();
    const { data: createdAuth, error: authErr } = await supabase.auth.admin.createUser({
      email: normalizedEmail,
      password: body.password,
      email_confirm: true,
      user_metadata: { name: body.name },
    });

    if (authErr || !createdAuth.user) {
      const msg = authErr?.message ?? 'Failed to create auth user';
      throw new AppError(msg, msg.toLowerCase().includes('already') ? 409 : 400);
    }

    const { data: profile, error: profErr } = await supabase
      .from('profiles')
      .upsert({
        id: createdAuth.user.id,
        name: body.name,
        email: normalizedEmail,
        role: body.role,
        shop_id: body.shopId,
        active: true,
        can_print_approved: body.canPrintApproved,
      })
      .select('*')
      .single();

    if (profErr) {
      await supabase.auth.admin.deleteUser(createdAuth.user.id).catch(() => {});
      throw new AppError(profErr.message, 400);
    }

    await recordAuditLog({
      shopId: body.shopId,
      actorId: req.authUser!.id,
      actorRole: req.authUser!.role,
      action: 'user.created',
      targetType: 'profile',
      targetId: createdAuth.user.id,
      details: { email: normalizedEmail, role: body.role },
      ipAddress: req.ip,
    });

    res.status(201).json({ user: { ...profile, shop_name: targetShop.name } });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch('/users/:userId', requireRole('super_admin', 'admin'), async (req, res, next) => {
  try {
    const userId = String(req.params.userId);
    const body = z
      .object({
        role: z.enum(['super_admin', 'admin', 'staff', 'customer']).optional(),
        active: z.boolean().optional(),
        can_print_approved: z.boolean().optional(),
      })
      .parse(req.body);

    const supabase = getSupabaseAdmin();
    const { data: existing } = await supabase.from('profiles').select('*').eq('id', userId).maybeSingle();
    if (!existing) throw new AppError('User not found', 404);

    if (req.authUser!.role !== 'super_admin') {
      if (!existing.shop_id || !assertShopAccess(req.authUser!, existing.shop_id) || existing.role !== 'staff') {
        throw new AppError('Shop admins can only manage staff accounts in their own shop', 403);
      }
      if (body.role && body.role !== 'staff') {
        throw new AppError('Only Super Admin can change user roles', 403);
      }
    }

    const { data, error } = await supabase
      .from('profiles')
      .update(body)
      .eq('id', userId)
      .select('*')
      .single();
    if (error || !data) throw new AppError(error?.message ?? 'User not found', 404);
    invalidateAuthCache();
    res.json({ user: data });
  } catch (err) {
    next(err);
  }
});

// Audit logs
adminRouter.get('/audit/:shopId', requireRole('super_admin', 'admin'), async (req, res, next) => {
  try {
    const shopId = String(req.params.shopId);
    if (!assertShopAccess(req.authUser!, shopId)) throw new AppError('Forbidden', 403);
    const supabase = getSupabaseAdmin();

    const { data, error } = await supabase
      .from('audit_logs')
      .select('*')
      .eq('shop_id', shopId)
      .order('created_at', { ascending: false })
      .limit(100);

    if (error) throw new AppError(error.message, 400);
    res.json({ logs: data ?? [] });
  } catch (err) {
    next(err);
  }
});

// Run document retention purge manually
adminRouter.post('/retention/purge', requireRole('super_admin', 'admin'), async (req, res, next) => {
  try {
    const supabase = getSupabaseAdmin();
    const isSuperAdmin = req.authUser!.role === 'super_admin';
    if (!isSuperAdmin && !req.authUser!.shopId) {
      throw new AppError('Shop scope required', 403);
    }

    const { data: expired, error } = await supabase.rpc('get_expired_job_paths', { batch_limit: 100 });
    if (error) throw new AppError(error.message, 400);

    let scopedShopByJob = new Map<string, string>();
    if (!isSuperAdmin && (expired ?? []).length > 0) {
      const jobIds = (expired ?? []).map((r: { job_id: string }) => r.job_id);
      const { data: jobRows } = await supabase
        .from('print_jobs')
        .select('id, shop_id')
        .in('id', jobIds);
      scopedShopByJob = new Map(
        ((jobRows ?? []) as Array<{ id: string; shop_id: string }>).map((j) => [j.id, j.shop_id])
      );
    }

    let purgedJobs = 0;
    let deletedFiles = 0;
    for (const row of expired ?? []) {
      if (!isSuperAdmin && scopedShopByJob.get(row.job_id) !== req.authUser!.shopId) {
        continue;
      }
      const paths: string[] = (row.paths ?? []).filter(Boolean);
      if (paths.length > 0) {
        await removePrivateObjects(paths);
        deletedFiles += paths.length;
      }
      await supabase
        .from('print_jobs')
        .update({ original_file_path: null, processed_file_path: null, preview_path: null })
        .eq('id', row.job_id);
      purgedJobs += 1;
    }

    res.json({ purgedJobs, deletedFiles });
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/capabilities', requireRole('super_admin', 'admin'), async (_req, res) => {
  const libreOffice = await isLibreOfficeAvailable();
  res.json({
    libreOfficeAvailable: libreOffice,
    sharpAvailable: true,
    pdfLibAvailable: true,
  });
});

// Admin Subscription Management (Super Admin sees all; Shop Admin sees ONLY own user subscriptions/payments)
adminRouter.get('/subscriptions', requireRole('super_admin', 'admin'), async (req, res, next) => {
  try {
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const planId = typeof req.query.planId === 'string' ? req.query.planId : undefined;
    const scopedUserId = req.authUser!.role === 'super_admin' ? undefined : req.authUser!.id;
    const overview = await getAdminSubscriptionsOverview({ search, status, planId, scopedUserId });
    res.json(overview);
  } catch (err) {
    next(err);
  }
});

adminRouter.patch(
  '/subscriptions/:subscriptionId/status',
  requireRole('super_admin'),
  async (req, res, next) => {
    try {
      const subscriptionId = String(req.params.subscriptionId);
      const body = adminUpdateSubscriptionStatusSchema.parse(req.body);
      const updated = await adminUpdateSubscriptionStatus({
        subscriptionId,
        status: body.status,
        reason: body.reason,
        actor: req.authUser!,
        ipAddress: req.ip,
      });
      res.json({ subscription: updated });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.get('/subscriptions/export', requireRole('super_admin', 'admin'), async (req, res, next) => {
  try {
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const planId = typeof req.query.planId === 'string' ? req.query.planId : undefined;
    const scopedUserId = req.authUser!.role === 'super_admin' ? undefined : req.authUser!.id;
    const overview = await getAdminSubscriptionsOverview({ search, status, planId, scopedUserId });

    const escapeCsv = (val: unknown) => {
      const s = String(val ?? '');
      return `"${s.replace(/"/g, '""')}"`;
    };

    const header = [
      'Subscription ID',
      'User Name',
      'User Email',
      'Plan',
      'Status',
      'Billing Period',
      'Lifetime',
      'Amount Paid (INR)',
      'Cashfree Order ID',
      'Cashfree Payment ID',
      'Start Date',
      'Expiry Date',
      'Purchased At',
    ].join(',');

    const lines = overview.subscriptions.map((s) =>
      [
        s.id,
        s.user_name,
        s.user_email,
        s.plan_name,
        s.status,
        s.billing_period,
        s.is_lifetime ? 'Yes' : 'No',
        s.amount_paid,
        s.cashfree_order_id ?? '',
        s.cashfree_payment_id ?? '',
        s.start_date ?? '',
        s.is_lifetime ? 'Lifetime' : s.expiry_date ?? '',
        s.purchased_at,
      ]
        .map(escapeCsv)
        .join(',')
    );

    const csv = [header, ...lines].join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="expressprint-subscriptions.csv"');
    res.send(csv);
  } catch (err) {
    next(err);
  }
});

// Admin 30-Day Retention & WhatsApp Monitoring
adminRouter.get('/retention', requireRole('super_admin', 'admin'), async (req, res, next) => {
  try {
    const shopId = typeof req.query.shopId === 'string' ? req.query.shopId : req.authUser?.shopId ?? undefined;
    const filter = typeof req.query.filter === 'string' ? req.query.filter : 'all';
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;

    if (shopId && !assertShopAccess(req.authUser!, shopId)) {
      throw new AppError('Forbidden', 403);
    }

    const overview = await getAdminRetentionOverview({
      shopId,
      isSuperAdmin: req.authUser!.role === 'super_admin',
      filter,
      search,
    });
    res.json(overview);
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/retention/run-cleanup', requireRole('super_admin', 'admin'), async (req, res, next) => {
  try {
    const isSuperAdmin = req.authUser!.role === 'super_admin';
    if (!isSuperAdmin && !req.authUser!.shopId) {
      throw new AppError('Shop scope required', 403);
    }
    const result = await runRetentionCleanupSweep({
      triggeredBy: 'manual_admin',
      batchLimit: 100,
      shopId: isSuperAdmin ? undefined : req.authUser!.shopId ?? undefined,
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/whatsapp/retry', requireRole('super_admin', 'admin'), async (req, res, next) => {
  try {
    const isSuperAdmin = req.authUser!.role === 'super_admin';
    if (!isSuperAdmin && !req.authUser!.shopId) {
      throw new AppError('Shop scope required', 403);
    }
    const result = await retryFailedWhatsAppNotifications(
      25,
      isSuperAdmin ? undefined : req.authUser!.shopId ?? undefined
    );
    res.json({ ok: true, ...result });
  } catch (err) {
    next(err);
  }
});

// Manual WhatsApp send for a specific retained document (Send button)
adminRouter.post(
  '/retention/:retainedDocId/send-whatsapp',
  requireRole('super_admin', 'admin'),
  async (req, res, next) => {
    try {
      const retainedDocId = String(req.params.retainedDocId);
      const body = sendManualWhatsAppSchema.parse(req.body);
      const result = await sendManualWhatsAppForRetainedDocument({
        retainedDocId,
        whatsappNumber: body.whatsappNumber,
        recipientName: body.recipientName,
        messageType: body.messageType,
        customMessage: body.customMessage,
        actor: req.authUser!,
        req,
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  }
);

// Manual standalone WhatsApp send (Send button on WhatsApp Log / Retention toolbar)
adminRouter.post('/whatsapp/send', requireRole('super_admin', 'admin'), async (req, res, next) => {
  try {
    const body = sendManualWhatsAppSchema.parse(req.body);
    if (body.messageType === 'custom_text' && !body.customMessage?.trim()) {
      throw new AppError('Please enter a message to send.', 400);
    }
    const result = await sendManualWhatsAppMessage({
      shopId: req.authUser!.shopId,
      userId: req.authUser!.id,
      recipientName: body.recipientName || 'Customer',
      whatsappNumber: body.whatsappNumber,
      messageType: body.messageType,
      customMessage: body.customMessage,
      appUrl: resolvePublicAppBaseUrl(req),
    });
    if (!result.notification) {
      throw new AppError('Invalid WhatsApp phone number', 400);
    }
    res.json({ ok: true, ...result });
  } catch (err) {
    next(err);
  }
});
