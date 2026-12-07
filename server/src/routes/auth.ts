import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { whatsappPreferencesSchema } from '@smartprint/shared';
import { getSupabaseAdmin } from '../config/supabase.js';
import { createSignedGuestToken, requireAuth, verifySignedGuestToken } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { authLimiter } from '../middleware/rateLimit.js';
import { normalizeWhatsAppNumber } from '../services/whatsappService.js';

export const authRouter = Router();

authRouter.post('/guest-session', authLimiter, (req, res) => {
  const existing = verifySignedGuestToken(req.headers['x-guest-session'] as string | undefined);
  if (existing) {
    res.json({
      sessionId: existing,
      token: req.headers['x-guest-session'],
    });
    return;
  }
  const sessionId = `guest_${crypto.randomUUID()}`;
  const token = createSignedGuestToken(sessionId);
  res.status(201).json({ sessionId, token });
});

authRouter.post('/login', authLimiter, async (req, res, next) => {
  try {
    const { email, password } = z
      .object({
        email: z.string().email(),
        password: z.string().min(1),
      })
      .parse(req.body);

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });

    if (error || !data.session || !data.user) {
      throw new AppError(error?.message || 'Invalid email or password', 401);
    }

    const { data: profile } = await supabase
      .from('profiles')
      .select('id, name, email, role, shop_id, active, can_print_approved')
      .eq('id', data.user.id)
      .single();

    if (!profile || !profile.active) {
      throw new AppError('Operator account is inactive or missing profile', 403);
    }

    res.json({
      accessToken: data.session.access_token,
      user: {
        id: profile.id,
        email: profile.email,
        name: profile.name,
        role: profile.role,
        shopId: profile.shop_id,
        canPrintApproved: Boolean(profile.can_print_approved),
      },
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/register', authLimiter, async (req, res, next) => {
  try {
    const body = z
      .object({
        name: z.string().trim().min(2).max(120),
        email: z.string().trim().email(),
        password: z.string().min(8).max(128),
        whatsappNumber: z.string().trim().optional(),
        whatsappOptIn: z.boolean().optional(),
      })
      .parse(req.body);

    const supabase = getSupabaseAdmin();
    const normalizedEmail = body.email.toLowerCase();
    const normalizedWa = normalizeWhatsAppNumber(body.whatsappNumber);
    const optedIn = Boolean(body.whatsappOptIn && normalizedWa);

    const { data: created, error: createErr } = await supabase.auth.admin.createUser({
      email: normalizedEmail,
      password: body.password,
      email_confirm: true,
      user_metadata: { name: body.name },
    });

    if (createErr || !created.user) {
      const msg = createErr?.message ?? 'Could not create account';
      throw new AppError(msg, msg.toLowerCase().includes('already') ? 409 : 400);
    }

    const { error: profErr } = await supabase.from('profiles').upsert({
      id: created.user.id,
      name: body.name,
      email: normalizedEmail,
      role: 'customer',
      shop_id: null,
      active: true,
      can_print_approved: false,
      whatsapp_number: normalizedWa,
      whatsapp_opt_in: optedIn,
      whatsapp_opt_in_at: optedIn ? new Date().toISOString() : null,
    });

    if (profErr) {
      await supabase.auth.admin.deleteUser(created.user.id).catch(() => {});
      throw new AppError(profErr.message, 400);
    }

    const { data: signedIn, error: signErr } = await supabase.auth.signInWithPassword({
      email: normalizedEmail,
      password: body.password,
    });

    if (signErr || !signedIn.session) {
      throw new AppError(signErr?.message ?? 'Account created, please sign in.', 201);
    }

    res.status(201).json({
      accessToken: signedIn.session.access_token,
      user: {
        id: created.user.id,
        email: normalizedEmail,
        name: body.name,
        role: 'customer',
        shopId: null,
        canPrintApproved: false,
      },
    });
  } catch (err) {
    next(err);
  }
});

authRouter.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.authUser });
});

authRouter.get('/whatsapp-preferences', requireAuth, async (req, res, next) => {
  try {
    const supabase = getSupabaseAdmin();
    const { data } = await supabase
      .from('profiles')
      .select('whatsapp_number, whatsapp_opt_in, whatsapp_opt_in_at')
      .eq('id', req.authUser!.id)
      .maybeSingle();

    res.json({
      whatsappNumber: data?.whatsapp_number ?? '',
      whatsappOptIn: Boolean(data?.whatsapp_opt_in),
      whatsappOptInAt: data?.whatsapp_opt_in_at ?? null,
    });
  } catch (err) {
    next(err);
  }
});

authRouter.patch('/whatsapp-preferences', requireAuth, async (req, res, next) => {
  try {
    const body = whatsappPreferencesSchema.parse(req.body);
    const normalized = normalizeWhatsAppNumber(body.whatsappNumber);
    if (!normalized) {
      throw new AppError('Enter a valid WhatsApp phone number with country code', 400);
    }

    const supabase = getSupabaseAdmin();
    const now = new Date().toISOString();
    const { data, error } = await supabase
      .from('profiles')
      .update({
        whatsapp_number: normalized,
        whatsapp_opt_in: body.whatsappOptIn,
        whatsapp_opt_in_at: body.whatsappOptIn ? now : null,
      })
      .eq('id', req.authUser!.id)
      .select('whatsapp_number, whatsapp_opt_in, whatsapp_opt_in_at')
      .single();

    if (error) throw new AppError(error.message, 400);

    res.json({
      whatsappNumber: data.whatsapp_number ?? '',
      whatsappOptIn: Boolean(data.whatsapp_opt_in),
      whatsappOptInAt: data.whatsapp_opt_in_at ?? null,
    });
  } catch (err) {
    next(err);
  }
});
