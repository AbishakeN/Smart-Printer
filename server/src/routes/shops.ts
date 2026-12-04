import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { resolvePublicAppBaseUrl, resolveQrTargetUrl } from '../config/origin.js';
import { getSupabaseAdmin } from '../config/supabase.js';
import { assertShopAccess, requireRole } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { recordAuditLog } from '../services/auditService.js';
import { generateQrArtifacts, generateQrPosterPdf } from '../services/qrService.js';

export const shopsRouter = Router();

// Public QR Landing lookup by UUID, public_slug, or QR token
shopsRouter.get('/public/:identifier', async (req, res, next) => {
  try {
    const identifier = String(req.params.identifier);
    const qrToken = typeof req.query.qrToken === 'string' ? req.query.qrToken : undefined;
    const supabase = getSupabaseAdmin();

    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(identifier);
    const { data: shop, error } = await supabase
      .from('shops')
      .select('*')
      .eq(isUuid ? 'id' : 'public_slug', identifier)
      .single();

    if (error || !shop) {
      throw new AppError('Print shop not found', 404);
    }

    if (!shop.active) {
      throw new AppError('This print shop is currently inactive', 403);
    }

    if (!shop.qr_enabled) {
      throw new AppError('QR printing access is currently disabled by the shop administrator', 403, 'QR_DISABLED');
    }

    let qrContext: Record<string, unknown> | null = null;
    if (qrToken) {
      const { data: qrRow } = await supabase
        .from('shop_qr_codes')
        .select('*')
        .eq('shop_id', shop.id)
        .eq('token', qrToken)
        .single();
      if (!qrRow || !qrRow.enabled) {
        throw new AppError('This QR code has been disabled or regenerated. Please scan the latest QR at the shop.', 403, 'QR_TOKEN_INVALID');
      }
      qrContext = qrRow;
    }

    const { data: services } = await supabase
      .from('shop_services')
      .select('*')
      .eq('shop_id', shop.id)
      .eq('enabled', true)
      .order('sort_order', { ascending: true });

    const { data: printers } = await supabase
      .from('printers')
      .select('id, name, model, capabilities, default_paper_size, status, is_default')
      .eq('shop_id', shop.id);

    res.json({
      shop,
      qrContext,
      services: services ?? [],
      printers: printers ?? [],
    });
  } catch (err) {
    next(err);
  }
});

// Get active shop for Kiosk QR Display (supports ?shop=<slugOrUuid> or signed-in operator's shop)
shopsRouter.get('/kiosk/default', async (req, res, next) => {
  try {
    const supabase = getSupabaseAdmin();
    const requestedShop = typeof req.query.shop === 'string' ? req.query.shop.trim() : '';
    let shop: Record<string, any> | null = null;

    if (requestedShop) {
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestedShop);
      const { data } = await supabase
        .from('shops')
        .select('*')
        .eq(isUuid ? 'id' : 'public_slug', requestedShop)
        .eq('active', true)
        .maybeSingle();
      shop = data;
    }

    if (!shop && req.authUser?.shopId) {
      const { data } = await supabase
        .from('shops')
        .select('*')
        .eq('id', req.authUser.shopId)
        .eq('active', true)
        .maybeSingle();
      shop = data;
    }

    if (!shop) {
      const { data } = await supabase
        .from('shops')
        .select('*')
        .eq('active', true)
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle();
      shop = data;
    }

    if (!shop) {
      res.json({ shop: null, qr: null });
      return;
    }

    const [{ data: primaryQr }, { data: allActiveShops }] = await Promise.all([
      supabase
        .from('shop_qr_codes')
        .select('*')
        .eq('shop_id', shop.id)
        .eq('is_primary', true)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase
        .from('shops')
        .select('id, name, public_slug')
        .eq('active', true)
        .order('created_at', { ascending: true }),
    ]);

    const targetUrl = resolveQrTargetUrl({
      storedUrl: primaryQr?.target_url,
      shopSlug: shop.public_slug || shop.id,
      token: primaryQr?.token,
      printerId: primaryQr?.printer_id,
      req,
    });

    const artifacts = await generateQrArtifacts(targetUrl);
    res.json({
      shop,
      shops: allActiveShops ?? [],
      qr: {
        ...primaryQr,
        target_url: targetUrl,
        targetUrl,
        pngDataUrl: artifacts.pngDataUrl,
        svgString: artifacts.svgString,
      },
    });
  } catch (err) {
    next(err);
  }
});

const updateShopSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  logo_url: z.string().url().nullable().optional(),
  welcome_message: z.string().trim().max(400).optional(),
  instructions: z.string().trim().max(1000).optional(),
  contact_phone: z.string().trim().max(40).nullable().optional(),
  contact_email: z.string().email().nullable().optional(),
  address: z.string().trim().max(300).nullable().optional(),
  qr_enabled: z.boolean().optional(),
  retention_days: z.number().int().min(1).max(90).optional(),
});

shopsRouter.patch('/:shopId', requireRole('super_admin', 'admin'), async (req, res, next) => {
  try {
    const shopId = String(req.params.shopId);
    if (!assertShopAccess(req.authUser!, shopId)) {
      throw new AppError('Forbidden for this shop', 403);
    }
    const payload = updateShopSchema.parse(req.body);
    const supabase = getSupabaseAdmin();

    const { data, error } = await supabase
      .from('shops')
      .update(payload)
      .eq('id', shopId)
      .select('*')
      .single();

    if (error || !data) throw new AppError(error?.message ?? 'Failed to update shop', 400);

    await recordAuditLog({
      shopId,
      actorId: req.authUser!.id,
      actorRole: req.authUser!.role,
      action: 'shop.updated',
      targetType: 'shop',
      targetId: shopId,
      details: payload,
      ipAddress: req.ip,
    });

    res.json({ shop: data });
  } catch (err) {
    next(err);
  }
});

// List QR codes for shop with generated SVG/PNG data URLs
shopsRouter.get('/:shopId/qr', requireRole('super_admin', 'admin'), async (req, res, next) => {
  try {
    const shopId = String(req.params.shopId);
    if (!assertShopAccess(req.authUser!, shopId)) throw new AppError('Forbidden', 403);
    const supabase = getSupabaseAdmin();

    const { data: shop } = await supabase.from('shops').select('*').eq('id', shopId).single();
    if (!shop) throw new AppError('Shop not found', 404);

    let { data: qrCodes } = await supabase
      .from('shop_qr_codes')
      .select('*')
      .eq('shop_id', shopId)
      .order('is_primary', { ascending: false })
      .order('created_at', { ascending: true });

    // Auto-create primary QR if missing
    if (!qrCodes || qrCodes.length === 0) {
      const token = crypto.randomBytes(12).toString('hex');
      const targetUrl = `${resolvePublicAppBaseUrl(req)}/print/shop/${shop.public_slug}?qr=${token}`;
      const { data: created } = await supabase
        .from('shop_qr_codes')
        .insert({
          shop_id: shopId,
          label: `${shop.name} — Main Counter QR`,
          token,
          target_url: targetUrl,
          enabled: true,
          is_primary: true,
        })
        .select('*')
        .single();
      qrCodes = created ? [created] : [];
    }

    const enriched = await Promise.all(
      (qrCodes ?? []).map(async (qr) => {
        const resolvedUrl = resolveQrTargetUrl({
          storedUrl: qr.target_url,
          shopSlug: shop.public_slug || shop.id,
          token: qr.token,
          printerId: qr.printer_id,
          req,
        });
        const artifacts = await generateQrArtifacts(resolvedUrl);
        return {
          ...qr,
          target_url: resolvedUrl,
          pngDataUrl: artifacts.pngDataUrl,
          svgString: artifacts.svgString,
        };
      })
    );

    res.json({ shop, qrCodes: enriched });
  } catch (err) {
    next(err);
  }
});

const createQrSchema = z.object({
  label: z.string().trim().min(2).max(120),
  branch_name: z.string().trim().max(120).nullable().optional(),
  printer_id: z.string().uuid().nullable().optional(),
  is_primary: z.boolean().default(false),
});

shopsRouter.post('/:shopId/qr', requireRole('super_admin', 'admin'), async (req, res, next) => {
  try {
    const shopId = String(req.params.shopId);
    if (!assertShopAccess(req.authUser!, shopId)) throw new AppError('Forbidden', 403);
    const body = createQrSchema.parse(req.body);
    const supabase = getSupabaseAdmin();

    const { data: shop } = await supabase.from('shops').select('*').eq('id', shopId).single();
    if (!shop) throw new AppError('Shop not found', 404);

    const token = crypto.randomBytes(12).toString('hex');
    const printerParam = body.printer_id ? `&printer=${body.printer_id}` : '';
    const targetUrl = `${resolvePublicAppBaseUrl(req)}/print/shop/${shop.public_slug}?qr=${token}${printerParam}`;

    if (body.is_primary) {
      await supabase.from('shop_qr_codes').update({ is_primary: false }).eq('shop_id', shopId);
    }

    const { data, error } = await supabase
      .from('shop_qr_codes')
      .insert({
        shop_id: shopId,
        label: body.label,
        branch_name: body.branch_name ?? null,
        printer_id: body.printer_id ?? null,
        token,
        target_url: targetUrl,
        enabled: true,
        is_primary: body.is_primary,
      })
      .select('*')
      .single();

    if (error || !data) throw new AppError(error?.message ?? 'Failed to create QR code', 400);

    const artifacts = await generateQrArtifacts(targetUrl);
    await recordAuditLog({
      shopId,
      actorId: req.authUser!.id,
      actorRole: req.authUser!.role,
      action: 'qr.created',
      targetType: 'shop_qr_code',
      targetId: data.id,
      details: { label: body.label, branch_name: body.branch_name },
      ipAddress: req.ip,
    });

    res.status(201).json({
      qrCode: { ...data, pngDataUrl: artifacts.pngDataUrl, svgString: artifacts.svgString },
    });
  } catch (err) {
    next(err);
  }
});

shopsRouter.patch('/:shopId/qr/:qrId', requireRole('super_admin', 'admin'), async (req, res, next) => {
  try {
    const shopId = String(req.params.shopId);
    const qrId = String(req.params.qrId);
    if (!assertShopAccess(req.authUser!, shopId)) throw new AppError('Forbidden', 403);
    const body = z
      .object({
        enabled: z.boolean().optional(),
        regenerate: z.boolean().optional(),
        label: z.string().trim().min(2).max(120).optional(),
      })
      .parse(req.body);

    const supabase = getSupabaseAdmin();
    const { data: shop } = await supabase.from('shops').select('*').eq('id', shopId).single();
    const { data: existing } = await supabase
      .from('shop_qr_codes')
      .select('*')
      .eq('id', qrId)
      .eq('shop_id', shopId)
      .single();

    if (!shop || !existing) throw new AppError('QR record not found', 404);

    const updatePayload: Record<string, unknown> = {};
    if (typeof body.enabled === 'boolean') updatePayload.enabled = body.enabled;
    if (body.label) updatePayload.label = body.label;
    if (body.regenerate) {
      const token = crypto.randomBytes(12).toString('hex');
      const printerParam = existing.printer_id ? `&printer=${existing.printer_id}` : '';
      updatePayload.token = token;
      updatePayload.target_url = `${resolvePublicAppBaseUrl(req)}/print/shop/${shop.public_slug}?qr=${token}${printerParam}`;
    }

    const { data, error } = await supabase
      .from('shop_qr_codes')
      .update(updatePayload)
      .eq('id', qrId)
      .select('*')
      .single();
    if (error || !data) throw new AppError(error?.message ?? 'Update failed', 400);

    const resolvedUrl = resolveQrTargetUrl({
      storedUrl: data.target_url,
      shopSlug: shop.public_slug || shop.id,
      token: data.token,
      printerId: data.printer_id,
      req,
    });
    const artifacts = await generateQrArtifacts(resolvedUrl);
    await recordAuditLog({
      shopId,
      actorId: req.authUser!.id,
      actorRole: req.authUser!.role,
      action: body.regenerate ? 'qr.regenerated' : 'qr.updated',
      targetType: 'shop_qr_code',
      targetId: qrId,
      details: body,
      ipAddress: req.ip,
    });

    res.json({ qrCode: { ...data, target_url: resolvedUrl, pngDataUrl: artifacts.pngDataUrl, svgString: artifacts.svgString } });
  } catch (err) {
    next(err);
  }
});

shopsRouter.get('/:shopId/qr/:qrId/download', requireRole('super_admin', 'admin'), async (req, res, next) => {
  try {
    const shopId = String(req.params.shopId);
    const qrId = String(req.params.qrId);
    const format = (req.query.format as string) || 'png';
    if (!assertShopAccess(req.authUser!, shopId)) throw new AppError('Forbidden', 403);
    const supabase = getSupabaseAdmin();

    const { data: shop } = await supabase.from('shops').select('*').eq('id', shopId).single();
    const { data: qr } = await supabase
      .from('shop_qr_codes')
      .select('*')
      .eq('id', qrId)
      .eq('shop_id', shopId)
      .single();

    if (!shop || !qr) throw new AppError('QR not found', 404);

    const resolvedUrl = resolveQrTargetUrl({
      storedUrl: qr.target_url,
      shopSlug: shop.public_slug || shop.id,
      token: qr.token,
      printerId: qr.printer_id,
      req,
    });

    if (format === 'svg') {
      const { svgString } = await generateQrArtifacts(resolvedUrl);
      res.setHeader('Content-Type', 'image/svg+xml');
      res.setHeader('Content-Disposition', `attachment; filename="${shop.public_slug}-qr.svg"`);
      res.send(svgString);
      return;
    }

    if (format === 'pdf') {
      const pdfBuf = await generateQrPosterPdf({
        shopName: shop.name,
        label: qr.label,
        instructions: shop.instructions,
        targetUrl: resolvedUrl,
      });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${shop.public_slug}-qr-poster.pdf"`);
      res.send(pdfBuf);
      return;
    }

    const { pngBuffer } = await generateQrArtifacts(resolvedUrl);
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Content-Disposition', `attachment; filename="${shop.public_slug}-qr.png"`);
    res.send(pngBuffer);
  } catch (err) {
    next(err);
  }
});
