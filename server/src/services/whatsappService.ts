import crypto from 'node:crypto';
import type { WhatsAppDeliveryStatus, WhatsAppNotification } from '@smartprint/shared';
import { env } from '../config/env.js';
import { getSupabaseAdmin } from '../config/supabase.js';

export function isWhatsAppConfigured(): boolean {
  return Boolean(
    env.WHATSAPP_ACCESS_TOKEN &&
      env.WHATSAPP_PHONE_NUMBER_ID &&
      !env.WHATSAPP_ACCESS_TOKEN.includes('your-meta-whatsapp') &&
      !env.WHATSAPP_PHONE_NUMBER_ID.includes('your-whatsapp')
  );
}

export function normalizeWhatsAppNumber(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  if (/^[6-9]\d{9}$/.test(digits)) {
    return `91${digits}`;
  }
  if (/^[1-9]\d{9,14}$/.test(digits)) {
    return digits;
  }
  return null;
}

export function formatRetentionDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    });
  } catch {
    return iso.slice(0, 10);
  }
}

export function renderRetentionWhatsAppMessage(vars: {
  userName: string;
  documentName: string;
  uploadDate: string;
  expiryDate: string;
  appUrl: string;
}): string {
  return [
    `Hello ${vars.userName},`,
    '',
    `Your document "${vars.documentName}" has been successfully uploaded to Express Print.`,
    '',
    'Good news! You can reprint this document within 30 days without uploading it again.',
    '',
    'Simply log in to your Express Print account and select your previously uploaded document to request another print.',
    '',
    'Please note:',
    `- Uploaded on: ${vars.uploadDate}`,
    `- Automatically deletes on: ${vars.expiryDate} (30 days from original upload date)`,
    '- Reprinting is available only while your document is retained and subject to the existing printing and approval process.',
    '',
    `Express Print Portal: ${vars.appUrl}`,
    '',
    'Thank you for using Express Print!',
  ].join('\n');
}

async function dispatchTemplateToMetaCloudApi(params: {
  to: string;
  variables: {
    user_name: string;
    document_name: string;
    upload_date: string;
    expiry_date: string;
    app_url: string;
  };
}): Promise<{ ok: boolean; messageId?: string; errorCode?: string; errorMessage?: string }> {
  if (!isWhatsAppConfigured()) {
    return {
      ok: false,
      errorCode: 'WHATSAPP_NOT_CONFIGURED',
      errorMessage: 'WHATSAPP_ACCESS_TOKEN or WHATSAPP_PHONE_NUMBER_ID is not configured on the server.',
    };
  }

  const endpoint = `https://graph.facebook.com/${env.WHATSAPP_API_VERSION}/${encodeURIComponent(
    env.WHATSAPP_PHONE_NUMBER_ID
  )}/messages`;

  const body = {
    messaging_product: 'whatsapp',
    to: params.to,
    type: 'template',
    template: {
      name: env.WHATSAPP_TEMPLATE_NAME,
      language: { code: env.WHATSAPP_TEMPLATE_LANGUAGE },
      components: [
        {
          type: 'body',
          parameters: [
            { type: 'text', text: params.variables.user_name.slice(0, 100) },
            { type: 'text', text: params.variables.document_name.slice(0, 120) },
            { type: 'text', text: params.variables.upload_date },
            { type: 'text', text: params.variables.expiry_date },
            { type: 'text', text: params.variables.app_url },
          ],
        },
      ],
    },
  };

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    const json = (await res.json().catch(() => ({}))) as {
      messages?: Array<{ id?: string }>;
      error?: { code?: number | string; message?: string };
    };

    if (!res.ok || !json.messages?.[0]?.id) {
      return {
        ok: false,
        errorCode: String(json.error?.code ?? `HTTP_${res.status}`),
        errorMessage: json.error?.message || `Meta WhatsApp Cloud API failed (HTTP ${res.status})`,
      };
    }

    return {
      ok: true,
      messageId: json.messages[0].id,
    };
  } catch (err) {
    return {
      ok: false,
      errorCode: 'NETWORK_ERROR',
      errorMessage: (err as Error).message || 'Network failure contacting WhatsApp Cloud API',
    };
  }
}

async function dispatchTextToMetaCloudApi(params: {
  to: string;
  bodyText: string;
}): Promise<{ ok: boolean; messageId?: string; errorCode?: string; errorMessage?: string }> {
  if (!isWhatsAppConfigured()) {
    return {
      ok: false,
      errorCode: 'WHATSAPP_NOT_CONFIGURED',
      errorMessage: 'WHATSAPP_ACCESS_TOKEN or WHATSAPP_PHONE_NUMBER_ID is not configured on the server.',
    };
  }

  const endpoint = `https://graph.facebook.com/${env.WHATSAPP_API_VERSION}/${encodeURIComponent(
    env.WHATSAPP_PHONE_NUMBER_ID
  )}/messages`;

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: params.to,
        type: 'text',
        text: { preview_url: false, body: params.bodyText.slice(0, 4096) },
      }),
    });

    const json = (await res.json().catch(() => ({}))) as {
      messages?: Array<{ id?: string }>;
      error?: { code?: number | string; message?: string };
    };

    if (!res.ok || !json.messages?.[0]?.id) {
      return {
        ok: false,
        errorCode: String(json.error?.code ?? `HTTP_${res.status}`),
        errorMessage: json.error?.message || `Meta WhatsApp Cloud API failed (HTTP ${res.status})`,
      };
    }

    return { ok: true, messageId: json.messages[0].id };
  } catch (err) {
    return {
      ok: false,
      errorCode: 'NETWORK_ERROR',
      errorMessage: (err as Error).message || 'Network failure contacting WhatsApp Cloud API',
    };
  }
}

export async function sendManualWhatsAppMessage(params: {
  retainedDocumentId?: string | null;
  jobId?: string | null;
  shopId?: string | null;
  userId?: string | null;
  customerSessionId?: string | null;
  recipientName: string;
  whatsappNumber: string;
  messageType: 'retention_template' | 'custom_text';
  customMessage?: string;
  documentName?: string;
  uploadedAtIso?: string;
  expiresAtIso?: string;
  appUrl: string;
}): Promise<{ duplicate: boolean; notification: WhatsAppNotification | null }> {
  const normalized = normalizeWhatsAppNumber(params.whatsappNumber);
  if (!normalized) {
    return { duplicate: false, notification: null };
  }

  if (params.messageType === 'retention_template' && params.retainedDocumentId) {
    return sendDocumentRetentionWhatsApp({
      retainedDocumentId: params.retainedDocumentId,
      jobId: params.jobId || '',
      shopId: params.shopId || '',
      userId: params.userId ?? null,
      customerSessionId: params.customerSessionId || 'manual',
      recipientName: params.recipientName,
      whatsappNumber: normalized,
      documentName: params.documentName || 'Uploaded Document',
      uploadedAtIso: params.uploadedAtIso || new Date().toISOString(),
      expiresAtIso: params.expiresAtIso || new Date(Date.now() + 30 * 86400 * 1000).toISOString(),
      appUrl: params.appUrl,
    });
  }

  const bodyText = (params.customMessage || '').trim();
  if (!bodyText) {
    throw new Error('Custom message text cannot be empty');
  }

  const supabase = getSupabaseAdmin();
  const minuteBucket = Math.floor(Date.now() / 30_000);
  const msgHash = crypto.createHash('sha1').update(bodyText).digest('hex').slice(0, 10);
  const idempotencyKey = `manual_text:${params.retainedDocumentId || 'direct'}:${normalized}:${msgHash}:${minuteBucket}`;

  const { data: existing } = await supabase
    .from('whatsapp_notifications')
    .select('*')
    .eq('idempotency_key', idempotencyKey)
    .maybeSingle();

  if (existing && existing.delivery_status !== 'failed') {
    return { duplicate: true, notification: existing as WhatsAppNotification };
  }

  const { data: notifRow } = existing
    ? { data: existing }
    : await supabase
        .from('whatsapp_notifications')
        .insert({
          retained_document_id: params.retainedDocumentId ?? null,
          job_id: params.jobId ?? null,
          shop_id: params.shopId ?? null,
          user_id: params.userId ?? null,
          customer_session_id: params.customerSessionId ?? null,
          recipient_name: params.recipientName || 'Customer',
          whatsapp_number: normalized,
          template_name: 'manual_text',
          idempotency_key: idempotencyKey,
          delivery_status: 'pending',
          retry_count: 0,
          max_retries: 3,
          template_variables: { user_name: params.recipientName, message: bodyText },
          rendered_preview: bodyText,
        })
        .select('*')
        .single();

  if (!notifRow) return { duplicate: false, notification: null };

  const res = await dispatchTextToMetaCloudApi({ to: normalized, bodyText });
  const now = new Date();
  if (res.ok) {
    const { data: updated } = await supabase
      .from('whatsapp_notifications')
      .update({
        delivery_status: 'sent',
        meta_message_id: res.messageId,
        sent_at: now.toISOString(),
        error_code: null,
        error_message: null,
        next_retry_at: null,
      })
      .eq('id', notifRow.id)
      .select('*')
      .single();
    return { duplicate: false, notification: (updated ?? notifRow) as WhatsAppNotification };
  }

  const nextRetryCount = ((notifRow.retry_count as number) || 0) + 1;
  const shouldRetry =
    res.errorCode !== 'WHATSAPP_NOT_CONFIGURED' && nextRetryCount < ((notifRow.max_retries as number) || 3);
  const { data: failedRow } = await supabase
    .from('whatsapp_notifications')
    .update({
      delivery_status: 'failed',
      retry_count: nextRetryCount,
      next_retry_at: shouldRetry ? new Date(now.getTime() + 5 * 60_000 * Math.pow(2, nextRetryCount - 1)).toISOString() : null,
      error_code: res.errorCode ?? 'SEND_FAILED',
      error_message: res.errorMessage ?? 'Failed to deliver WhatsApp message',
      failed_at: now.toISOString(),
    })
    .eq('id', notifRow.id)
    .select('*')
    .single();
  return { duplicate: false, notification: (failedRow ?? notifRow) as WhatsAppNotification };
}

export async function sendDocumentRetentionWhatsApp(params: {
  retainedDocumentId: string;
  jobId: string;
  shopId: string;
  userId: string | null;
  customerSessionId: string;
  recipientName: string;
  whatsappNumber: string;
  documentName: string;
  uploadedAtIso: string;
  expiresAtIso: string;
  appUrl: string;
}): Promise<{ duplicate: boolean; notification: WhatsAppNotification | null }> {
  const normalized = normalizeWhatsAppNumber(params.whatsappNumber);
  if (!normalized) {
    return { duplicate: false, notification: null };
  }

  const supabase = getSupabaseAdmin();
  const idempotencyKey = `upload_retention:${params.retainedDocumentId}:${normalized}`;

  // Duplicate notification check
  const { data: existing } = await supabase
    .from('whatsapp_notifications')
    .select('*')
    .eq('idempotency_key', idempotencyKey)
    .maybeSingle();

  if (existing) {
    const row = existing as WhatsAppNotification;
    if (row.delivery_status !== 'failed') {
      return { duplicate: true, notification: row };
    }
  }

  const uploadDateStr = formatRetentionDate(params.uploadedAtIso);
  const expiryDateStr = formatRetentionDate(params.expiresAtIso);
  const templateVariables = {
    user_name: params.recipientName || 'Customer',
    document_name: params.documentName,
    upload_date: uploadDateStr,
    expiry_date: expiryDateStr,
    app_url: params.appUrl,
  };
  const renderedPreview = renderRetentionWhatsAppMessage({
    userName: templateVariables.user_name,
    documentName: templateVariables.document_name,
    uploadDate: uploadDateStr,
    expiryDate: expiryDateStr,
    appUrl: params.appUrl,
  });

  let notifRow = existing as WhatsAppNotification | null;
  if (!notifRow) {
    const { data: inserted } = await supabase
      .from('whatsapp_notifications')
      .insert({
        retained_document_id: params.retainedDocumentId,
        job_id: params.jobId,
        shop_id: params.shopId,
        user_id: params.userId,
        customer_session_id: params.customerSessionId,
        recipient_name: templateVariables.user_name,
        whatsapp_number: normalized,
        template_name: env.WHATSAPP_TEMPLATE_NAME,
        idempotency_key: idempotencyKey,
        delivery_status: 'pending',
        retry_count: 0,
        max_retries: 3,
        template_variables: templateVariables,
        rendered_preview: renderedPreview,
      })
      .select('*')
      .single();
    notifRow = inserted as WhatsAppNotification | null;
  }

  if (!notifRow) return { duplicate: false, notification: null };

  const result = await dispatchTemplateToMetaCloudApi({
    to: normalized,
    variables: templateVariables,
  });

  const now = new Date();
  if (result.ok) {
    const { data: updated } = await supabase
      .from('whatsapp_notifications')
      .update({
        delivery_status: 'sent',
        meta_message_id: result.messageId,
        sent_at: now.toISOString(),
        error_code: null,
        error_message: null,
        next_retry_at: null,
      })
      .eq('id', notifRow.id)
      .select('*')
      .single();
    return { duplicate: false, notification: (updated ?? notifRow) as WhatsAppNotification };
  }

  const nextRetryCount = (notifRow.retry_count || 0) + 1;
  const shouldRetry =
    result.errorCode !== 'WHATSAPP_NOT_CONFIGURED' && nextRetryCount < (notifRow.max_retries || 3);
  const backoffMs = 5 * 60_000 * Math.pow(2, nextRetryCount - 1);

  const { data: failedRow } = await supabase
    .from('whatsapp_notifications')
    .update({
      delivery_status: 'failed',
      retry_count: nextRetryCount,
      next_retry_at: shouldRetry ? new Date(now.getTime() + backoffMs).toISOString() : null,
      error_code: result.errorCode ?? 'SEND_FAILED',
      error_message: result.errorMessage ?? 'Failed to deliver WhatsApp notification',
      failed_at: now.toISOString(),
    })
    .eq('id', notifRow.id)
    .select('*')
    .single();

  return { duplicate: false, notification: (failedRow ?? notifRow) as WhatsAppNotification };
}

export async function retryFailedWhatsAppNotifications(
  limit = 20,
  shopId?: string
): Promise<{
  attempted: number;
  succeeded: number;
  failed: number;
}> {
  if (!isWhatsAppConfigured()) {
    return { attempted: 0, succeeded: 0, failed: 0 };
  }

  const supabase = getSupabaseAdmin();
  let query = supabase
    .from('whatsapp_notifications')
    .select('*')
    .eq('delivery_status', 'failed');
  if (shopId) {
    query = query.eq('shop_id', shopId);
  }
  const { data: rows } = await query;

  const nowMs = Date.now();
  const due = ((rows ?? []) as WhatsAppNotification[])
    .filter(
      (r) =>
        r.error_code !== 'WHATSAPP_NOT_CONFIGURED' &&
        (r.retry_count || 0) < (r.max_retries || 3) &&
        (!r.next_retry_at || new Date(r.next_retry_at).getTime() <= nowMs)
    )
    .slice(0, limit);

  let attempted = 0;
  let succeeded = 0;
  let failed = 0;

  for (const row of due) {
    attempted += 1;
    const vars = (row.template_variables || {}) as {
      user_name?: string;
      document_name?: string;
      upload_date?: string;
      expiry_date?: string;
      app_url?: string;
    };

    const res = await dispatchTemplateToMetaCloudApi({
      to: row.whatsapp_number,
      variables: {
        user_name: vars.user_name || row.recipient_name || 'Customer',
        document_name: vars.document_name || 'Document',
        upload_date: vars.upload_date || '',
        expiry_date: vars.expiry_date || '',
        app_url: vars.app_url || env.APP_BASE_URL,
      },
    });

    const now = new Date();
    if (res.ok) {
      succeeded += 1;
      await supabase
        .from('whatsapp_notifications')
        .update({
          delivery_status: 'sent',
          meta_message_id: res.messageId,
          sent_at: now.toISOString(),
          error_code: null,
          error_message: null,
          next_retry_at: null,
        })
        .eq('id', row.id);
    } else {
      failed += 1;
      const nextRetry = (row.retry_count || 0) + 1;
      const canRetryAgain = nextRetry < (row.max_retries || 3);
      const backoffMs = 5 * 60_000 * Math.pow(2, nextRetry - 1);
      await supabase
        .from('whatsapp_notifications')
        .update({
          delivery_status: 'failed',
          retry_count: nextRetry,
          next_retry_at: canRetryAgain ? new Date(now.getTime() + backoffMs).toISOString() : null,
          error_code: res.errorCode ?? 'RETRY_FAILED',
          error_message: res.errorMessage ?? 'Retry failed',
          failed_at: now.toISOString(),
        })
        .eq('id', row.id);
    }
  }

  return { attempted, succeeded, failed };
}

/**
 * Verifies Meta WhatsApp Cloud API Webhook signature (`X-Hub-Signature-256: sha256=<hex>`).
 */
export function verifyWhatsAppWebhookSignature(params: {
  signatureHeader: string | undefined;
  rawBody: string | undefined;
  appSecretOverride?: string;
}): boolean {
  const secret = params.appSecretOverride ?? env.WHATSAPP_APP_SECRET;
  const { signatureHeader, rawBody } = params;
  if (!secret || !signatureHeader || !rawBody) return false;
  if (!signatureHeader.startsWith('sha256=')) return false;

  const providedHex = signatureHeader.slice(7).trim();
  const expectedHex = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');

  try {
    const a = Buffer.from(providedHex, 'hex');
    const b = Buffer.from(expectedHex, 'hex');
    return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

const STATUS_RANK: Record<WhatsAppDeliveryStatus, number> = {
  pending: 1,
  sent: 2,
  delivered: 3,
  read: 4,
  failed: 5,
};

export async function processWhatsAppWebhookPayload(payload: Record<string, unknown>): Promise<{
  updated: number;
}> {
  const supabase = getSupabaseAdmin();
  const entries = Array.isArray(payload.entry) ? payload.entry : [];
  let updated = 0;

  for (const entry of entries as Array<{ changes?: Array<{ value?: { statuses?: unknown[] } }> }>) {
    const changes = Array.isArray(entry?.changes) ? entry.changes : [];
    for (const ch of changes) {
      const statuses = Array.isArray(ch?.value?.statuses) ? ch.value.statuses : [];
      for (const st of statuses as Array<{
        id?: string;
        status?: string;
        timestamp?: string;
        errors?: Array<{ code?: number | string; title?: string; message?: string }>;
      }>) {
        const wamid = st?.id ? String(st.id) : '';
        const rawStatus = (st?.status || '').toLowerCase() as WhatsAppDeliveryStatus;
        if (!wamid || !['sent', 'delivered', 'read', 'failed'].includes(rawStatus)) continue;

        const { data: row } = await supabase
          .from('whatsapp_notifications')
          .select('*')
          .eq('meta_message_id', wamid)
          .maybeSingle();

        if (!row) continue;
        const currentStatus = row.delivery_status as WhatsAppDeliveryStatus;
        // Prevent out-of-order regressions (e.g., sent overwriting delivered/read)
        if (rawStatus !== 'failed' && STATUS_RANK[rawStatus] <= STATUS_RANK[currentStatus]) {
          continue;
        }

        const eventTs = st.timestamp ? new Date(Number(st.timestamp) * 1000).toISOString() : new Date().toISOString();
        const patch: Record<string, unknown> = { delivery_status: rawStatus };
        if (rawStatus === 'sent') patch.sent_at = eventTs;
        if (rawStatus === 'delivered') patch.delivered_at = eventTs;
        if (rawStatus === 'read') patch.read_at = eventTs;
        if (rawStatus === 'failed') {
          patch.failed_at = eventTs;
          patch.error_code = String(st.errors?.[0]?.code ?? 'WEBHOOK_FAILED');
          patch.error_message = st.errors?.[0]?.message || st.errors?.[0]?.title || 'Delivery failed';
        }

        await supabase.from('whatsapp_notifications').update(patch).eq('id', row.id);
        updated += 1;
      }
    }
  }

  return { updated };
}
