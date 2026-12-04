import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { DEFAULT_SHOP_SERVICES } from '@smartprint/shared';
import { pingCloudflareD1 } from '../config/cloudflareD1.js';
import {
  env,
  getActiveDatabaseEngine,
  getActiveStorageEngine,
  isCloudflareD1Configured,
  isCloudflareR2Configured,
  isSupabaseConfigured,
} from '../config/env.js';
import { resolvePublicAppBaseUrl, resolveQrTargetUrl } from '../config/origin.js';
import { getSupabaseAdmin } from '../config/supabase.js';
import { invalidateAuthCache, requireRole } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { recordAuditLog } from '../services/auditService.js';

export const superAdminRouter = Router();

superAdminRouter.use(requireRole('super_admin'));

superAdminRouter.get('/overview', async (_req, res, next) => {
  try {
    const supabase = getSupabaseAdmin();
    const dbEngine = getActiveDatabaseEngine();
    const storageEngine = getActiveStorageEngine();

    const [{ data: shops }, { data: profiles }, { data: jobs }, d1Ping] = await Promise.all([
      supabase.from('shops').select('id, active, qr_enabled'),
      supabase.from('profiles').select('id, role, active'),
      supabase.from('print_jobs').select('id, status, shop_id'),
      isCloudflareD1Configured ? pingCloudflareD1() : Promise.resolve(null),
    ]);

    const shopList = shops ?? [];
    const userList = profiles ?? [];
    const jobList = jobs ?? [];

    res.json({
      infrastructure: {
        databaseEngine: dbEngine,
        storageEngine,
        cloudflareD1Configured: isCloudflareD1Configured,
        cloudflareR2Configured: isCloudflareR2Configured,
        supabaseConfigured: isSupabaseConfigured,
        cloudflareD1Health: d1Ping,
      },
      metrics: {
        totalShops: shopList.length,
        activeShops: shopList.filter((s) => s.active).length,
        totalUsers: userList.length,
        totalAdmins: userList.filter((u) => u.role === 'admin' || u.role === 'super_admin').length,
        totalJobs: jobList.length,
        pendingJobs: jobList.filter((j) => j.status === 'pending_review' || j.status === 'admin_reviewing').length,
        completedJobs: jobList.filter((j) => j.status === 'completed' || j.status === 'printed').length,
      },
    });
  } catch (err) {
    next(err);
  }
});

superAdminRouter.get('/shops', async (req, res, next) => {
  try {
    const supabase = getSupabaseAdmin();
    const [{ data: shops }, { data: jobs }, { data: printers }, { data: users }, { data: qrs }] =
      await Promise.all([
        supabase.from('shops').select('*').order('created_at', { ascending: false }),
        supabase.from('print_jobs').select('id, shop_id, status'),
        supabase.from('printers').select('id, shop_id'),
        supabase.from('profiles').select('id, shop_id, role'),
        supabase.from('shop_qr_codes').select('shop_id, token, printer_id, target_url, is_primary, enabled'),
      ]);

    const enriched = (shops ?? []).map((shop) => {
      const shopJobs = (jobs ?? []).filter((j) => j.shop_id === shop.id);
      const primaryQr = (qrs ?? []).find((q) => q.shop_id === shop.id && q.is_primary) ??
        (qrs ?? []).find((q) => q.shop_id === shop.id);
      return {
        ...shop,
        stats: {
          totalJobs: shopJobs.length,
          pendingJobs: shopJobs.filter((j) => j.status === 'pending_review').length,
          printersCount: (printers ?? []).filter((p) => p.shop_id === shop.id).length,
          staffCount: (users ?? []).filter((u) => u.shop_id === shop.id).length,
        },
        primaryQrUrl: resolveQrTargetUrl({
          storedUrl: primaryQr?.target_url,
          shopSlug: shop.public_slug,
          token: primaryQr?.token,
          printerId: primaryQr?.printer_id,
          req,
        }),
      };
    });

    res.json({ shops: enriched });
  } catch (err) {
    next(err);
  }
});

const createShopSchema = z.object({
  name: z.string().trim().min(2).max(120),
  public_slug: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(/^[a-z0-9-]+$/, 'Slug must be lowercase letters, numbers, or hyphens'),
  welcome_message: z.string().trim().max(400).optional(),
  retention_days: z.number().int().min(1).max(90).default(7),
  adminEmail: z.string().email().optional(),
  adminPassword: z.string().min(8).max(128).optional(),
  adminName: z.string().trim().min(2).max(120).optional(),
});

superAdminRouter.post('/shops', async (req, res, next) => {
  try {
    const body = createShopSchema.parse(req.body);
    const supabase = getSupabaseAdmin();

    const { data: existing } = await supabase
      .from('shops')
      .select('id')
      .eq('public_slug', body.public_slug)
      .maybeSingle();
    if (existing) {
      throw new AppError(`Shop slug "${body.public_slug}" is already in use.`, 409);
    }

    const { data: shop, error } = await supabase
      .from('shops')
      .insert({
        name: body.name,
        public_slug: body.public_slug,
        welcome_message:
          body.welcome_message || 'Scan, upload, preview & collect your prints effortlessly.',
        instructions:
          '1. Upload or scan your document  2. Choose Colour & Copies  3. Send for shop approval.',
        qr_enabled: true,
        retention_days: body.retention_days,
        active: true,
      })
      .select('*')
      .single();

    if (error || !shop) throw new AppError(error?.message || 'Failed to create shop', 400);

    const token = crypto.randomBytes(12).toString('hex');
    const targetUrl = `${resolvePublicAppBaseUrl(req)}/print/shop/${shop.public_slug}?qr=${token}`;
    await supabase.from('shop_qr_codes').insert({
      shop_id: shop.id,
      label: `${shop.name} — Main Counter QR`,
      token,
      target_url: targetUrl,
      enabled: true,
      is_primary: true,
    });

    for (const svc of DEFAULT_SHOP_SERVICES) {
      await supabase.from('shop_services').upsert(
        {
          shop_id: shop.id,
          service_name: svc.service_name,
          service_type: svc.service_type,
          description: svc.description,
          icon: svc.icon,
          enabled: true,
          sort_order: svc.sort_order,
          configuration: svc.configuration,
        },
        { onConflict: 'shop_id,service_type' }
      );
    }

    await supabase.from('printers').insert({
      shop_id: shop.id,
      name: 'Default Counter Printer',
      model: 'Standard A4 Printer',
      connection_type: 'virtual_pdf',
      system_printer_name: 'Browser Print Dialog',
      default_paper_size: 'A4',
      is_default: true,
      status: 'online',
      capabilities: {
        paperSizes: ['A4', 'A3', 'A5', 'LETTER', 'PHOTO_4X6', 'ID_CARD'],
        supportsColour: true,
        supportsDuplex: true,
        supportsBorderless: false,
        supportedFormats: ['pdf', 'png', 'jpg'],
        maxDpi: 1200,
      },
    });

    if (body.adminEmail && body.adminPassword) {
      const normalizedEmail = body.adminEmail.trim().toLowerCase();
      const { data: createdUser, error: uErr } = await supabase.auth.admin.createUser({
        email: normalizedEmail,
        password: body.adminPassword,
        email_confirm: true,
        user_metadata: { name: body.adminName || `${body.name} Admin` },
      });
      if (uErr || !createdUser.user) {
        await supabase.from('shops').delete().eq('id', shop.id);
        throw new AppError(uErr?.message || 'Admin account creation failed', 400);
      }
      const { error: profErr } = await supabase.from('profiles').upsert({
        id: createdUser.user.id,
        name: body.adminName || `${body.name} Admin`,
        email: normalizedEmail,
        role: 'admin',
        shop_id: shop.id,
        active: true,
        can_print_approved: true,
      });
      if (profErr) {
        await supabase.auth.admin.deleteUser(createdUser.user.id).catch(() => {});
        await supabase.from('shops').delete().eq('id', shop.id);
        throw new AppError(profErr.message || 'Admin profile creation failed', 400);
      }
    }

    await recordAuditLog({
      shopId: shop.id,
      actorId: req.authUser!.id,
      actorRole: 'super_admin',
      action: 'super_admin.shop_created',
      targetType: 'shop',
      targetId: shop.id,
      details: { name: body.name, slug: body.public_slug },
      ipAddress: req.ip,
    });

    res.status(201).json({ shop, primaryQrUrl: targetUrl });
  } catch (err) {
    next(err);
  }
});

superAdminRouter.patch('/shops/:shopId', async (req, res, next) => {
  try {
    const shopId = String(req.params.shopId);
    const body = z
      .object({
        name: z.string().trim().min(2).max(120).optional(),
        active: z.boolean().optional(),
        qr_enabled: z.boolean().optional(),
        retention_days: z.number().int().min(1).max(90).optional(),
      })
      .parse(req.body);

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('shops')
      .update(body)
      .eq('id', shopId)
      .select('*')
      .single();

    if (error || !data) throw new AppError(error?.message || 'Shop not found', 404);

    await recordAuditLog({
      shopId,
      actorId: req.authUser!.id,
      actorRole: 'super_admin',
      action: 'super_admin.shop_updated',
      targetType: 'shop',
      targetId: shopId,
      details: body,
      ipAddress: req.ip,
    });

    res.json({ shop: data });
  } catch (err) {
    next(err);
  }
});

superAdminRouter.delete('/shops/:shopId', async (req, res, next) => {
  try {
    const shopId = String(req.params.shopId);
    if (req.authUser!.shopId === shopId) {
      throw new AppError('Cannot delete the primary shop linked to your active Super Admin account.', 400);
    }
    const supabase = getSupabaseAdmin();
    await supabase.from('shops').delete().eq('id', shopId);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

superAdminRouter.get('/users', async (_req, res, next) => {
  try {
    const supabase = getSupabaseAdmin();
    const [{ data: users, error }, { data: shops }] = await Promise.all([
      supabase.from('profiles').select('*').order('created_at', { ascending: false }),
      supabase.from('shops').select('id, name, public_slug'),
    ]);
    if (error) throw new AppError(error.message, 400);

    const shopMap = new Map((shops ?? []).map((s) => [s.id, s]));
    const enriched = (users ?? []).map((u) => ({
      ...u,
      shop_name: u.shop_id ? shopMap.get(u.shop_id)?.name ?? 'Unknown' : 'Global',
    }));

    res.json({ users: enriched, shops: shops ?? [] });
  } catch (err) {
    next(err);
  }
});

superAdminRouter.patch('/users/:userId', async (req, res, next) => {
  try {
    const userId = String(req.params.userId);
    const body = z
      .object({
        role: z.enum(['super_admin', 'admin', 'staff', 'customer']).optional(),
        shop_id: z.string().uuid().nullable().optional(),
        active: z.boolean().optional(),
        can_print_approved: z.boolean().optional(),
      })
      .parse(req.body);

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('profiles')
      .update(body)
      .eq('id', userId)
      .select('*')
      .single();

    if (error || !data) throw new AppError(error?.message || 'User not found', 404);
    invalidateAuthCache();

    await recordAuditLog({
      shopId: data.shop_id ?? null,
      actorId: req.authUser!.id,
      actorRole: 'super_admin',
      action: 'super_admin.user_updated',
      targetType: 'profile',
      targetId: userId,
      details: body,
      ipAddress: req.ip,
    });

    res.json({ user: data });
  } catch (err) {
    next(err);
  }
});

superAdminRouter.get('/audit', async (_req, res, next) => {
  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('audit_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(150);
    if (error) throw new AppError(error.message, 400);
    res.json({ logs: data ?? [] });
  } catch (err) {
    next(err);
  }
});
