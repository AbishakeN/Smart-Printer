import { Router } from 'express';
import { z } from 'zod';
import { getSupabaseAdmin } from '../config/supabase.js';
import { assertShopAccess, invalidateAuthCache, requireRole } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { recordAuditLog } from '../services/auditService.js';
import { isLibreOfficeAvailable } from '../services/conversionService.js';
import { removePrivateObjects } from '../services/storageService.js';

export const adminRouter = Router();

// List users / staff
adminRouter.get('/users/:shopId', requireRole('super_admin', 'admin'), async (req, res, next) => {
  try {
    const shopId = String(req.params.shopId);
    if (!assertShopAccess(req.authUser!, shopId)) throw new AppError('Forbidden', 403);
    const supabase = getSupabaseAdmin();

    let query = supabase.from('profiles').select('*').order('created_at', { ascending: false });
    if (req.authUser!.role !== 'super_admin') {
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
    const { data: expired, error } = await supabase.rpc('get_expired_job_paths', { batch_limit: 100 });
    if (error) throw new AppError(error.message, 400);

    let purgedJobs = 0;
    let deletedFiles = 0;
    for (const row of expired ?? []) {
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
