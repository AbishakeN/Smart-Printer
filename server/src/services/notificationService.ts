import nodemailer from 'nodemailer';
import { env } from '../config/env.js';
import { getSupabaseAdmin } from '../config/supabase.js';

let mailer: nodemailer.Transporter | null = null;
if (env.SMTP_HOST && env.SMTP_USER) {
  mailer = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_PORT === 465,
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
  });
}

export async function createNotification(params: {
  shopId: string;
  recipientUserId?: string | null;
  recipientSessionId?: string | null;
  jobId?: string | null;
  title: string;
  message: string;
  type?: 'info' | 'success' | 'warning' | 'error';
  emailTo?: string;
}): Promise<void> {
  const supabase = getSupabaseAdmin();
  await supabase.from('notifications').insert({
    shop_id: params.shopId,
    recipient_user_id: params.recipientUserId ?? null,
    recipient_session_id: params.recipientSessionId ?? null,
    job_id: params.jobId ?? null,
    title: params.title,
    message: params.message,
    type: params.type ?? 'info',
  });

  if (mailer && params.emailTo) {
    try {
      await mailer.sendMail({
        from: env.SMTP_FROM,
        to: params.emailTo,
        subject: `[Express Print] ${params.title}`,
        text: params.message,
      });
    } catch (err) {
      console.warn('[Notification] Email dispatch failed:', err);
    }
  }
}

export async function notifyShopAdmins(params: {
  shopId: string;
  jobId: string;
  title: string;
  message: string;
  type?: 'info' | 'success' | 'warning' | 'error';
}): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { data: admins } = await supabase
    .from('profiles')
    .select('id, email')
    .eq('active', true)
    .in('role', ['super_admin', 'admin'])
    .or(`role.eq.super_admin,shop_id.eq.${params.shopId}`);

  if (!admins || admins.length === 0) return;

  await supabase.from('notifications').insert(
    admins.map((a) => ({
      shop_id: params.shopId,
      recipient_user_id: a.id,
      job_id: params.jobId,
      title: params.title,
      message: params.message,
      type: params.type ?? 'info',
    }))
  );
}
