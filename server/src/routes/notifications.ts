import { Router } from 'express';
import { getSupabaseAdmin } from '../config/supabase.js';
import { requireCustomerOrOperator } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';

export const notificationsRouter = Router();

notificationsRouter.get('/', requireCustomerOrOperator, async (req, res, next) => {
  try {
    const supabase = getSupabaseAdmin();
    let query = supabase
      .from('notifications')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(40);

    if (req.authUser) {
      query = query.eq('recipient_user_id', req.authUser.id);
    } else if (req.guestSessionId) {
      query = query.eq('recipient_session_id', req.guestSessionId);
    }

    const { data, error } = await query;
    if (error) throw new AppError(error.message, 400);
    res.json({ notifications: data ?? [] });
  } catch (err) {
    next(err);
  }
});

notificationsRouter.post('/:id/read', requireCustomerOrOperator, async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const supabase = getSupabaseAdmin();

    let query = supabase.from('notifications').update({ read: true }).eq('id', id);
    if (req.authUser) {
      query = query.eq('recipient_user_id', req.authUser.id);
    } else if (req.guestSessionId) {
      query = query.eq('recipient_session_id', req.guestSessionId);
    }

    const { error } = await query;
    if (error) throw new AppError(error.message, 400);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});
