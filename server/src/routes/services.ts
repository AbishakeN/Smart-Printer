import { Router } from 'express';
import { z } from 'zod';
import { getSupabaseAdmin } from '../config/supabase.js';
import { assertShopAccess, requireRole } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { recordAuditLog } from '../services/auditService.js';

export const servicesRouter = Router();

servicesRouter.get('/:shopId', async (req, res, next) => {
  try {
    const shopId = String(req.params.shopId);
    const supabase = getSupabaseAdmin();
    const isOperator = Boolean(
      req.authUser &&
        ['super_admin', 'admin', 'staff'].includes(req.authUser.role) &&
        assertShopAccess(req.authUser, shopId)
    );

    let query = supabase
      .from('shop_services')
      .select('*')
      .eq('shop_id', shopId)
      .order('sort_order', { ascending: true });

    if (!isOperator) {
      query = query.eq('enabled', true);
    }

    const { data, error } = await query;
    if (error) throw new AppError(error.message, 400);
    res.json({ services: data ?? [] });
  } catch (err) {
    next(err);
  }
});

const updateServiceSchema = z.object({
  service_name: z.string().trim().min(2).max(120).optional(),
  description: z.string().trim().max(300).optional(),
  enabled: z.boolean().optional(),
  sort_order: z.number().int().min(0).max(100).optional(),
  configuration: z.record(z.unknown()).optional(),
});

servicesRouter.put('/:shopId/:serviceId', requireRole('super_admin', 'admin'), async (req, res, next) => {
  try {
    const shopId = String(req.params.shopId);
    const serviceId = String(req.params.serviceId);
    if (!assertShopAccess(req.authUser!, shopId)) throw new AppError('Forbidden', 403);
    const payload = updateServiceSchema.parse(req.body);
    const supabase = getSupabaseAdmin();

    const { data, error } = await supabase
      .from('shop_services')
      .update(payload)
      .eq('id', serviceId)
      .eq('shop_id', shopId)
      .select('*')
      .single();

    if (error || !data) throw new AppError(error?.message ?? 'Service not found', 404);

    await recordAuditLog({
      shopId,
      actorId: req.authUser!.id,
      actorRole: req.authUser!.role,
      action: 'service.updated',
      targetType: 'shop_service',
      targetId: serviceId,
      details: payload,
      ipAddress: req.ip,
    });

    res.json({ service: data });
  } catch (err) {
    next(err);
  }
});
