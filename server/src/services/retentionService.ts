import crypto from 'node:crypto';
import path from 'node:path';
import type { Request } from 'express';
import {
  DEFAULT_PRINT_SETTINGS,
  DOCUMENT_RETENTION_DAYS,
  computeSmartLayout,
  type AdminRetentionStats,
  type DocumentDeletionLog,
  type PrintJobFile,
  type PrintSettings,
  type RetainedDocument,
  type ServiceType,
  type WhatsAppNotification,
} from '@smartprint/shared';
import { env } from '../config/env.js';
import { resolvePublicAppBaseUrl } from '../config/origin.js';
import { getSupabaseAdmin } from '../config/supabase.js';
import { assertShopAccess, type AuthUser } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { recordAuditLog } from './auditService.js';
import { downloadPrivateObject, removePrivateObjects, uploadPrivateObject } from './storageService.js';
import {
  retryFailedWhatsAppNotifications,
  sendManualWhatsAppMessage,
} from './whatsappService.js';

export function compute30DayExpiry(uploadedAt: Date = new Date()): Date {
  return new Date(uploadedAt.getTime() + DOCUMENT_RETENTION_DAYS * 86400 * 1000);
}

export function computeRemainingRetentionDays(expiresAtIso: string): number {
  const diff = new Date(expiresAtIso).getTime() - Date.now();
  return Math.max(0, Math.ceil(diff / 86400_000));
}

export function isRetainedDocumentExpired(doc: Pick<RetainedDocument, 'document_status' | 'expires_at'>): boolean {
  if (doc.document_status !== 'active') return true;
  return new Date(doc.expires_at).getTime() <= Date.now();
}

export function normalizeCustomerWhatsapp(raw?: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/[\s\-()]/g, '');
  if (!cleaned) return null;
  if (/^[6-9]\d{9}$/.test(cleaned)) return `+91${cleaned}`;
  if (/^\+?[1-9]\d{7,14}$/.test(cleaned)) return cleaned.startsWith('+') ? cleaned : `+${cleaned}`;
  return null;
}

export async function recordUploadedRetainedDocument(params: {
  fileRow: PrintJobFile;
  job: {
    id: string;
    shop_id: string;
    customer_id: string | null;
    customer_session_id: string;
    customer_name: string | null;
    customer_whatsapp?: string | null;
  };
  authUser?: AuthUser;
  whatsappNumberOverride?: string;
  whatsappOptInOverride?: boolean;
  req?: Request;
}): Promise<RetainedDocument> {
  const supabase = getSupabaseAdmin();
  const uploadedAt = new Date();
  const expiresAt = compute30DayExpiry(uploadedAt);

  let recipientName = params.authUser?.name || params.job.customer_name || 'Customer';
  let profileWhatsapp: string | null = null;

  if (params.authUser?.id) {
    const { data: prof } = await supabase
      .from('profiles')
      .select('name, whatsapp_number')
      .eq('id', params.authUser.id)
      .maybeSingle();
    if (prof?.name) {
      recipientName = prof.name as string;
    }
    if (prof?.whatsapp_number) {
      profileWhatsapp = prof.whatsapp_number as string;
    }
  }

  const capturedWhatsapp =
    normalizeCustomerWhatsapp(params.whatsappNumberOverride) ??
    normalizeCustomerWhatsapp(params.job.customer_whatsapp) ??
    normalizeCustomerWhatsapp(profileWhatsapp);

  if (params.authUser?.id && capturedWhatsapp && !profileWhatsapp) {
    try {
      await supabase
        .from('profiles')
        .update({ whatsapp_number: capturedWhatsapp })
        .eq('id', params.authUser.id);
    } catch {
      // Ignore if whatsapp_number column does not exist yet
    }
  }

  const basePayload: Record<string, unknown> = {
    file_id: params.fileRow.id,
    job_id: params.job.id,
    shop_id: params.job.shop_id,
    user_id: params.authUser?.id ?? params.job.customer_id ?? null,
    customer_session_id: params.job.customer_session_id,
    user_display_name: recipientName,
    original_filename: params.fileRow.file_name,
    file_type: params.fileRow.file_type,
    mime_type: params.fileRow.mime_type,
    file_size_bytes: params.fileRow.file_size_bytes,
    page_count: params.fileRow.page_count,
    original_storage_path: params.fileRow.original_path,
    processed_storage_path: params.fileRow.processed_path,
    uploaded_at: uploadedAt.toISOString(),
    expires_at: expiresAt.toISOString(),
    document_status: 'active',
    deletion_attempts: 0,
    reprint_count: 0,
  };
  const insertWithWa: Record<string, unknown> = capturedWhatsapp
    ? { ...basePayload, customer_whatsapp: capturedWhatsapp }
    : basePayload;

  let { data: retained, error } = await supabase
    .from('retained_documents')
    .insert(insertWithWa)
    .select('*')
    .single();

  if (error && /customer_whatsapp/i.test(error.message)) {
    const retry = await supabase.from('retained_documents').insert(basePayload).select('*').single();
    retained = retry.data;
    error = retry.error;
  }

  if (error || !retained) {
    throw new AppError(error?.message ?? 'Failed to record 30-day document retention', 500);
  }

  return retained as RetainedDocument;
}

export async function reconcileExpiredRetainedDocuments(): Promise<number> {
  const supabase = getSupabaseAdmin();
  const { data: activeRows } = await supabase
    .from('retained_documents')
    .select('id, expires_at, document_status')
    .eq('document_status', 'active');

  const nowMs = Date.now();
  let expiredCount = 0;

  for (const row of (activeRows ?? []) as Array<{ id: string; expires_at: string }>) {
    if (new Date(row.expires_at).getTime() <= nowMs) {
      await supabase
        .from('retained_documents')
        .update({ document_status: 'expired' })
        .eq('id', row.id);
      expiredCount += 1;
    }
  }

  return expiredCount;
}

export async function runRetentionCleanupSweep(params?: {
  triggeredBy?: string;
  batchLimit?: number;
  removeFn?: typeof removePrivateObjects;
  shopId?: string;
}): Promise<{
  expiredMarked: number;
  deletedDocuments: number;
  deletedFiles: number;
  failedDeletions: number;
  whatsappRetries: { attempted: number; succeeded: number; failed: number };
}> {
  const triggeredBy = params?.triggeredBy ?? 'scheduler';
  const batchLimit = params?.batchLimit ?? 100;
  const removeObjects = params?.removeFn ?? removePrivateObjects;

  const expiredMarked = await reconcileExpiredRetainedDocuments();
  const supabase = getSupabaseAdmin();

  const { data: allDocs } = await supabase.from('retained_documents').select('*');
  const docs = (allDocs ?? []) as RetainedDocument[];

  const nowMs = Date.now();
  // Paths still protected by another active (non-expired) document
  const protectedPaths = new Set<string>();
  const activeJobIds = new Set<string>();
  for (const d of docs) {
    if (d.document_status === 'active' && new Date(d.expires_at).getTime() > nowMs) {
      if (d.original_storage_path) protectedPaths.add(d.original_storage_path);
      if (d.processed_storage_path) protectedPaths.add(d.processed_storage_path);
      if (d.job_id) activeJobIds.add(d.job_id);
    }
  }

  const dueDocs = docs
    .filter(
      (d) =>
        (!params?.shopId || d.shop_id === params.shopId) &&
        (d.document_status === 'expired' || d.document_status === 'deletion_failed') &&
        (d.deletion_attempts || 0) < 5 &&
        (!d.next_retry_at || new Date(d.next_retry_at).getTime() <= nowMs)
    )
    .slice(0, batchLimit);

  let deletedDocuments = 0;
  let deletedFiles = 0;
  let failedDeletions = 0;

  for (const doc of dueDocs) {
    const candidatePaths = [doc.original_storage_path, doc.processed_storage_path].filter(
      (p): p is string => Boolean(p && !protectedPaths.has(p))
    );

    let previewPathToClear: string | null = null;
    if (doc.job_id && !activeJobIds.has(doc.job_id)) {
      const { data: jobRow } = await supabase
        .from('print_jobs')
        .select('preview_path')
        .eq('id', doc.job_id)
        .maybeSingle();
      if (jobRow?.preview_path && !protectedPaths.has(jobRow.preview_path as string)) {
        previewPathToClear = jobRow.preview_path as string;
        candidatePaths.push(previewPathToClear);
      }
    }

    const uniquePaths = Array.from(new Set(candidatePaths));
    const attemptNumber = (doc.deletion_attempts || 0) + 1;

    try {
      if (uniquePaths.length > 0) {
        await removeObjects(uniquePaths);
        deletedFiles += uniquePaths.length;
      }

      if (doc.file_id) {
        await supabase
          .from('print_job_files')
          .update({ original_path: null, processed_path: null })
          .eq('id', doc.file_id);
      }

      if (doc.job_id && !activeJobIds.has(doc.job_id)) {
        await supabase
          .from('print_jobs')
          .update({ original_file_path: null, processed_file_path: null, preview_path: null })
          .eq('id', doc.job_id);
      }

      const deletedAt = new Date().toISOString();
      await supabase
        .from('retained_documents')
        .update({
          document_status: 'deleted',
          original_storage_path: null,
          processed_storage_path: null,
          deletion_attempts: attemptNumber,
          last_deletion_error: null,
          next_retry_at: null,
          deleted_at: deletedAt,
        })
        .eq('id', doc.id);

      await supabase.from('document_deletion_logs').insert({
        retained_document_id: doc.id,
        original_filename: doc.original_filename,
        deleted_paths: uniquePaths,
        status: 'deleted',
        attempt_number: attemptNumber,
        triggered_by: triggeredBy,
      });

      await recordAuditLog({
        shopId: doc.shop_id,
        actorId: doc.user_id,
        actorRole: 'customer',
        action: 'document.retention_deleted',
        targetType: 'retained_document',
        targetId: doc.id,
        details: {
          originalFilename: doc.original_filename,
          deletedPathsCount: uniquePaths.length,
          triggeredBy,
        },
      });

      deletedDocuments += 1;
    } catch (err) {
      failedDeletions += 1;
      const errMsg = (err as Error).message || 'Storage deletion failed';
      const backoffMs = 5 * 60_000 * Math.pow(2, attemptNumber - 1);
      await supabase
        .from('retained_documents')
        .update({
          document_status: 'deletion_failed',
          deletion_attempts: attemptNumber,
          last_deletion_error: errMsg,
          next_retry_at: new Date(Date.now() + backoffMs).toISOString(),
        })
        .eq('id', doc.id);

      await supabase.from('document_deletion_logs').insert({
        retained_document_id: doc.id,
        original_filename: doc.original_filename,
        deleted_paths: uniquePaths,
        status: 'failed',
        attempt_number: attemptNumber,
        error_message: errMsg,
        triggered_by: triggeredBy,
      });
    }
  }

  const whatsappRetries = await retryFailedWhatsAppNotifications(20, params?.shopId);

  return {
    expiredMarked,
    deletedDocuments,
    deletedFiles,
    failedDeletions,
    whatsappRetries,
  };
}

export async function getUserRetainedDocuments(params: {
  userId?: string;
  guestSessionId?: string;
  shopId?: string;
}): Promise<RetainedDocument[]> {
  await reconcileExpiredRetainedDocuments();
  const supabase = getSupabaseAdmin();

  const { data: allRows } = await supabase
    .from('retained_documents')
    .select('*')
    .order('uploaded_at', { ascending: false });

  const owned = ((allRows ?? []) as RetainedDocument[]).filter((d) => {
    if (params.shopId && d.shop_id !== params.shopId) return false;
    if (params.userId) {
      if (d.user_id === params.userId) return true;
      if (!d.user_id && params.guestSessionId && d.customer_session_id === params.guestSessionId) return true;
      return false;
    }
    return Boolean(!d.user_id && params.guestSessionId && d.customer_session_id === params.guestSessionId);
  });

  if (owned.length === 0) return [];

  const [{ data: shops }, { data: waRows }] = await Promise.all([
    supabase.from('shops').select('id, public_slug'),
    supabase.from('whatsapp_notifications').select('retained_document_id, delivery_status'),
  ]);

  const slugMap = new Map(
    ((shops ?? []) as Array<{ id: string; public_slug: string }>).map((s) => [s.id, s.public_slug])
  );
  const waMap = new Map(
    ((waRows ?? []) as Array<{ retained_document_id: string | null; delivery_status: string }>)
      .filter((w) => w.retained_document_id)
      .map((w) => [w.retained_document_id!, w.delivery_status])
  );

  return owned.map((d) => {
    const expired = isRetainedDocumentExpired(d);
    const hasFile = Boolean(d.processed_storage_path || d.original_storage_path);
    return {
      ...d,
      remaining_days: expired ? 0 : computeRemainingRetentionDays(d.expires_at),
      reprint_eligible: !expired && hasFile,
      whatsapp_status: (waMap.get(d.id) as RetainedDocument['whatsapp_status']) ?? 'not_sent',
      shop_slug: slugMap.get(d.shop_id),
    };
  });
}

export async function downloadRetainedDocument(params: {
  retainedDocId: string;
  authUser?: AuthUser;
  guestSessionId?: string;
}): Promise<{ buffer: Buffer; filename: string; mimeType: string }> {
  const supabase = getSupabaseAdmin();
  const { data: docRow } = await supabase
    .from('retained_documents')
    .select('*')
    .eq('id', params.retainedDocId)
    .maybeSingle();

  if (!docRow) throw new AppError('Retained document not found', 404);
  const doc = docRow as RetainedDocument;

  const isOperator = Boolean(
    params.authUser &&
      ['super_admin', 'admin', 'staff'].includes(params.authUser.role) &&
      assertShopAccess(params.authUser, doc.shop_id)
  );
  const isOwner = Boolean(
    (params.authUser?.id && doc.user_id === params.authUser.id) ||
      (!doc.user_id && params.guestSessionId && doc.customer_session_id === params.guestSessionId)
  );

  if (!isOwner && !isOperator) {
    throw new AppError('You do not have permission to download this document', 403);
  }

  if (isRetainedDocumentExpired(doc)) {
    throw new AppError(
      'This document has passed its 30-day retention period and is no longer available.',
      410,
      'DOCUMENT_EXPIRED'
    );
  }

  const targetPath = doc.original_storage_path || doc.processed_storage_path;
  if (!targetPath) {
    throw new AppError('Document file has already been purged from storage.', 410, 'DOCUMENT_DELETED');
  }

  const buffer = await downloadPrivateObject(targetPath);
  return {
    buffer,
    filename: doc.original_filename || 'document',
    mimeType: doc.mime_type || 'application/octet-stream',
  };
}

export async function reprintRetainedDocument(params: {
  retainedDocId: string;
  authUser?: AuthUser;
  guestSessionId?: string;
  customerName?: string;
  customerNote?: string;
  serviceType?: ServiceType;
  req?: Request;
}) {
  await reconcileExpiredRetainedDocuments();
  const supabase = getSupabaseAdmin();

  const { data: docRow } = await supabase
    .from('retained_documents')
    .select('*')
    .eq('id', params.retainedDocId)
    .maybeSingle();

  if (!docRow) throw new AppError('Retained document not found', 404);
  const doc = docRow as RetainedDocument;

  const isOperator = Boolean(
    params.authUser &&
      ['super_admin', 'admin', 'staff'].includes(params.authUser.role) &&
      assertShopAccess(params.authUser, doc.shop_id)
  );
  const isOwner = Boolean(
    (params.authUser?.id && doc.user_id === params.authUser.id) ||
      (!doc.user_id && params.guestSessionId && doc.customer_session_id === params.guestSessionId)
  );

  if (!isOwner && !isOperator) {
    throw new AppError('You do not have permission to reprint this document', 403);
  }

  if (isRetainedDocumentExpired(doc)) {
    throw new AppError(
      'This document has passed its 30-day retention period and is no longer available for reprinting.',
      410,
      'DOCUMENT_EXPIRED'
    );
  }

  const sourceOrigPath = doc.original_storage_path;
  const sourceProcPath = doc.processed_storage_path || doc.original_storage_path;
  if (!sourceProcPath) {
    throw new AppError('Document file has already been purged from storage.', 410, 'DOCUMENT_DELETED');
  }

  const { data: shop } = await supabase
    .from('shops')
    .select('id, public_slug, active, qr_enabled')
    .eq('id', doc.shop_id)
    .single();
  if (!shop || !shop.active) throw new AppError('Print shop is unavailable', 404);

  const origBuf = sourceOrigPath ? await downloadPrivateObject(sourceOrigPath) : await downloadPrivateObject(sourceProcPath);
  const procBuf =
    sourceProcPath === sourceOrigPath ? origBuf : await downloadPrivateObject(sourceProcPath);

  const chosenService: ServiceType = params.serviceType ?? 'document_printing';
  const sessionId = params.guestSessionId ?? doc.customer_session_id ?? `user_${params.authUser!.id}`;
  const jobNumber = `JOB-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}-${crypto
    .randomBytes(3)
    .toString('hex')
    .toUpperCase()}`;

  const now = new Date();
  const newExpiresAt = compute30DayExpiry(now).toISOString();
  const initialSettings: PrintSettings = { ...DEFAULT_PRINT_SETTINGS };

  const { data: newJob, error: jobErr } = await supabase
    .from('print_jobs')
    .insert({
      job_number: jobNumber,
      shop_id: doc.shop_id,
      customer_id: params.authUser?.id ?? doc.user_id ?? null,
      customer_session_id: sessionId,
      customer_name: params.customerName ?? doc.user_display_name ?? null,
      customer_note: params.customerNote ?? `Reprint of ${doc.original_filename}`,
      status: 'uploaded',
      service_type: chosenService,
      paper_size: initialSettings.paperSize,
      orientation: initialSettings.orientation,
      colour_mode: initialSettings.colourMode,
      copies: initialSettings.copies,
      print_settings: initialSettings,
      layout_settings: computeSmartLayout([], initialSettings, chosenService),
      expires_at: newExpiresAt,
    })
    .select('*')
    .single();

  if (jobErr || !newJob) throw new AppError(jobErr?.message ?? 'Failed to initialize reprint job', 500);

  const fileUuid = crypto.randomUUID();
  const safeName = doc.original_filename.replace(/[^a-zA-Z0-9._-]/g, '_');
  const procExt = path.extname(sourceProcPath).replace('.', '') || doc.file_type || 'pdf';
  const newOrigPath = `${doc.shop_id}/${newJob.id}/original/${fileUuid}-${safeName}`;
  const newProcPath = `${doc.shop_id}/${newJob.id}/processed/${fileUuid}.${procExt}`;

  await Promise.all([
    uploadPrivateObject(newOrigPath, origBuf, doc.mime_type || 'application/octet-stream'),
    uploadPrivateObject(newProcPath, procBuf, doc.mime_type || 'application/octet-stream'),
  ]);

  const { data: fileRow, error: fileErr } = await supabase
    .from('print_job_files')
    .insert({
      job_id: newJob.id,
      original_path: newOrigPath,
      processed_path: newProcPath,
      file_type: doc.file_type,
      mime_type: doc.mime_type,
      file_name: doc.original_filename,
      file_size_bytes: doc.file_size_bytes || origBuf.byteLength,
      page_count: doc.page_count || 1,
      sequence_number: 1,
      side: 'single',
      edit_settings: {},
    })
    .select('*')
    .single();

  if (fileErr || !fileRow) throw new AppError(fileErr?.message ?? 'Failed to link reprint file', 500);

  const computedLayout = computeSmartLayout(
    [
      {
        fileId: fileRow.id,
        pageNumber: 1,
        widthPx: 1200,
        heightPx: 1600,
        side: 'single',
        label: doc.original_filename,
      },
    ],
    initialSettings,
    chosenService
  );

  await supabase
    .from('print_jobs')
    .update({
      page_count: Math.max(1, doc.page_count || 1),
      sheet_count: computedLayout.totalSheets,
      layout_settings: computedLayout,
      file_name: doc.original_filename,
      file_type: doc.file_type,
      original_file_path: newOrigPath,
      processed_file_path: newProcPath,
    })
    .eq('id', newJob.id);

  await supabase.from('print_job_history').insert({
    job_id: newJob.id,
    previous_status: null,
    new_status: 'uploaded',
    changed_by: params.authUser?.id ?? doc.user_id ?? null,
    actor_role: params.authUser?.role ?? 'customer',
    notes: `Reprint requested from retained document (${doc.original_filename})`,
  });

  await supabase
    .from('retained_documents')
    .update({
      reprint_count: (doc.reprint_count || 0) + 1,
      last_reprinted_at: now.toISOString(),
    })
    .eq('id', doc.id);

  await recordAuditLog({
    shopId: doc.shop_id,
    actorId: params.authUser?.id ?? doc.user_id ?? null,
    actorRole: params.authUser?.role ?? 'customer',
    action: 'document.reprint_created',
    targetType: 'retained_document',
    targetId: doc.id,
    details: { newJobId: newJob.id, originalFilename: doc.original_filename },
  });

  return {
    job: newJob,
    shopSlug: shop.public_slug,
  };
}

export async function getAdminRetentionOverview(params: {
  shopId?: string;
  isSuperAdmin: boolean;
  filter?: string;
  search?: string;
}): Promise<{
  stats: AdminRetentionStats;
  documents: Array<RetainedDocument & { user_name: string }>;
  whatsappLogs: WhatsAppNotification[];
  deletionLogs: DocumentDeletionLog[];
}> {
  await reconcileExpiredRetainedDocuments();
  const supabase = getSupabaseAdmin();

  const [{ data: docsRaw }, { data: waRaw }, { data: delRaw }, { data: profilesRaw }] = await Promise.all([
    supabase.from('retained_documents').select('*').order('uploaded_at', { ascending: false }),
    supabase.from('whatsapp_notifications').select('*').order('created_at', { ascending: false }).limit(200),
    supabase.from('document_deletion_logs').select('*').order('created_at', { ascending: false }).limit(200),
    supabase.from('profiles').select('id, whatsapp_number'),
  ]);

  const phoneByUser = new Map(
    ((profilesRaw ?? []) as Array<{ id: string; whatsapp_number?: string | null }>)
      .filter((p) => p.whatsapp_number)
      .map((p) => [p.id, p.whatsapp_number!])
  );

  const docsAll = ((docsRaw ?? []) as RetainedDocument[]).filter(
    (d) => params.isSuperAdmin || (Boolean(params.shopId) && d.shop_id === params.shopId)
  );
  const waAll = ((waRaw ?? []) as WhatsAppNotification[]).filter(
    (w) => params.isSuperAdmin || (Boolean(params.shopId) && w.shop_id === params.shopId)
  );
  const allowedDocIds = new Set(docsAll.map((d) => d.id));
  const delAll = ((delRaw ?? []) as DocumentDeletionLog[]).filter(
    (log) => params.isSuperAdmin || allowedDocIds.has(log.retained_document_id)
  );

  const waByDoc = new Map<string, WhatsAppNotification>();
  for (const w of waAll) {
    if (w.retained_document_id && !waByDoc.has(w.retained_document_id)) {
      waByDoc.set(w.retained_document_id, w);
    }
  }

  let totalRetainedDocuments = 0;
  let expiringWithin7Days = 0;
  let expiredDocuments = 0;
  let successfullyDeletedDocuments = 0;
  let failedDeletionAttempts = 0;
  let whatsappMessagesSent = 0;
  let whatsappDeliveryFailures = 0;

  for (const d of docsAll) {
    const rem = computeRemainingRetentionDays(d.expires_at);
    if (d.document_status === 'active') {
      totalRetainedDocuments += 1;
      if (rem <= 7) expiringWithin7Days += 1;
    } else if (d.document_status === 'expired') {
      expiredDocuments += 1;
    } else if (d.document_status === 'deleted') {
      successfullyDeletedDocuments += 1;
    } else if (d.document_status === 'deletion_failed') {
      failedDeletionAttempts += 1;
    }
  }

  for (const w of waAll) {
    if (['sent', 'delivered', 'read'].includes(w.delivery_status)) whatsappMessagesSent += 1;
    if (w.delivery_status === 'failed') whatsappDeliveryFailures += 1;
  }

  const q = (params.search || '').trim().toLowerCase();
  const filter = params.filter || 'all';

  const enrichedDocs = docsAll
    .map((d) => {
      const expired = isRetainedDocumentExpired(d);
      const rem = expired ? 0 : computeRemainingRetentionDays(d.expires_at);
      const wa = waByDoc.get(d.id);
      return {
        ...d,
        user_name: d.user_display_name || 'Guest Customer',
        remaining_days: rem,
        whatsapp_status: (wa?.delivery_status ?? 'not_sent') as RetainedDocument['whatsapp_status'],
        user_whatsapp_number:
          d.customer_whatsapp ||
          (d.user_id ? phoneByUser.get(d.user_id) ?? null : null) ||
          wa?.whatsapp_number ||
          null,
      };
    })
    .filter((d) => {
      if (filter === 'active' && d.document_status !== 'active') return false;
      if (filter === 'expiring' && !(d.document_status === 'active' && (d.remaining_days ?? 99) <= 7)) {
        return false;
      }
      if (filter === 'expired' && d.document_status !== 'expired') return false;
      if (filter === 'deleted' && d.document_status !== 'deleted') return false;
      if (filter === 'failed' && d.document_status !== 'deletion_failed') return false;
      if (!q) return true;
      return (
        d.original_filename.toLowerCase().includes(q) ||
        d.user_name.toLowerCase().includes(q) ||
        d.document_status.toLowerCase().includes(q)
      );
    });

  return {
    stats: {
      totalRetainedDocuments,
      expiringWithin7Days,
      expiredDocuments,
      successfullyDeletedDocuments,
      failedDeletionAttempts,
      whatsappMessagesSent,
      whatsappDeliveryFailures,
    },
    documents: enrichedDocs,
    whatsappLogs: waAll,
    deletionLogs: delAll,
  };
}

export async function sendManualWhatsAppForRetainedDocument(params: {
  retainedDocId: string;
  whatsappNumber: string;
  recipientName?: string;
  messageType: 'retention_template' | 'custom_text';
  customMessage?: string;
  actor: AuthUser;
  req?: Request;
}) {
  const supabase = getSupabaseAdmin();
  const { data: docRow } = await supabase
    .from('retained_documents')
    .select('*')
    .eq('id', params.retainedDocId)
    .maybeSingle();

  if (!docRow) throw new AppError('Retained document not found', 404);
  const doc = docRow as RetainedDocument;

  if (params.actor.role !== 'super_admin' && params.actor.shopId !== doc.shop_id) {
    throw new AppError('Forbidden', 403);
  }

  const appUrl = resolvePublicAppBaseUrl(params.req);
  const result = await sendManualWhatsAppMessage({
    retainedDocumentId: doc.id,
    jobId: doc.job_id,
    shopId: doc.shop_id,
    userId: doc.user_id,
    customerSessionId: doc.customer_session_id,
    recipientName: params.recipientName || doc.user_display_name || 'Customer',
    whatsappNumber: params.whatsappNumber,
    messageType: params.messageType,
    customMessage: params.customMessage,
    documentName: doc.original_filename,
    uploadedAtIso: doc.uploaded_at,
    expiresAtIso: doc.expires_at,
    appUrl,
  });

  if (!result.notification) {
    throw new AppError('Invalid WhatsApp phone number', 400);
  }

  await recordAuditLog({
    shopId: doc.shop_id,
    actorId: params.actor.id,
    actorRole: params.actor.role,
    action: 'admin.whatsapp.manual_send',
    targetType: 'retained_document',
    targetId: doc.id,
    details: {
      deliveryStatus: result.notification.delivery_status,
      messageType: params.messageType,
      whatsappNumber: result.notification.whatsapp_number,
      duplicate: result.duplicate,
    },
  });

  return result;
}
