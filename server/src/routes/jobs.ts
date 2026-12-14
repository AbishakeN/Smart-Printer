import crypto from 'node:crypto';
import path from 'node:path';
import { Router, type Request } from 'express';
import { z } from 'zod';
import {
  DEFAULT_EDIT_SETTINGS,
  DEFAULT_PRINT_SETTINGS,
  approvalDecisionSchema,
  computeSmartLayout,
  createJobSchema,
  editSettingsSchema,
  updateJobConfigSchema,
  type EditSettings,
  type JobStatus,
  type PrintJobFile,
  type PrintSettings,
  type ServiceType,
} from '@smartprint/shared';
import sharp from 'sharp';
import { getSupabaseAdmin } from '../config/supabase.js';
import {
  assertShopAccess,
  requireCustomerOrOperator,
  requireRole,
} from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { uploadLimiter } from '../middleware/rateLimit.js';
import { uploadMiddleware, validateMagicBytes } from '../middleware/upload.js';
import { recordAuditLog } from '../services/auditService.js';
import { applyImageEditsWithSharp, processUploadedDocument } from '../services/conversionService.js';
import { createNotification, notifyShopAdmins } from '../services/notificationService.js';
import { generatePrintReadyPdf } from '../services/printPdfService.js';
import {
  compute30DayExpiry,
  normalizeCustomerWhatsapp,
  recordUploadedRetainedDocument,
} from '../services/retentionService.js';
import {
  createSignedAccessUrl,
  downloadPrivateObject,
  removePrivateObjects,
  uploadPrivateObject,
} from '../services/storageService.js';

export const jobsRouter = Router();

function isOperator(req: Request): boolean {
  return Boolean(req.authUser && ['super_admin', 'admin', 'staff'].includes(req.authUser.role));
}

function canAccessJob(req: Request, job: { shop_id: string; customer_id: string | null; customer_session_id: string }): boolean {
  if (isOperator(req)) {
    return assertShopAccess(req.authUser!, job.shop_id);
  }
  if (req.authUser) {
    if (job.customer_id === req.authUser.id) return true;
    if (!job.customer_id && req.guestSessionId && job.customer_session_id === req.guestSessionId) return true;
    return false;
  }
  if (!job.customer_id && req.guestSessionId && job.customer_session_id === req.guestSessionId) return true;
  return false;
}

async function invalidateApprovalsIfNeeded(
  job: { id: string; status: string; current_version: number },
  actorId: string | null,
  actorRole: 'super_admin' | 'admin' | 'staff' | 'customer',
  reason: string
): Promise<number> {
  const supabase = getSupabaseAdmin();
  const nextVersion = (job.current_version || 1) + 1;

  if (job.status === 'approved' || job.status === 'queued_for_print') {
    await supabase
      .from('print_approvals')
      .update({ approval_status: 'invalidated' })
      .eq('job_id', job.id)
      .eq('approval_status', 'approved');

    await supabase
      .from('print_jobs')
      .update({ status: 'pending_review', current_version: nextVersion })
      .eq('id', job.id);

    await supabase.from('print_job_history').insert({
      job_id: job.id,
      previous_status: job.status,
      new_status: 'pending_review',
      changed_by: actorId,
      actor_role: actorRole,
      notes: `Previous approval invalidated: ${reason}`,
    });
  } else {
    await supabase
      .from('print_jobs')
      .update({ current_version: nextVersion })
      .eq('id', job.id);
  }

  return nextVersion;
}

async function recomputeAndSaveLayout(jobId: string, extraFields: Record<string, unknown> = {}): Promise<void> {
  const supabase = getSupabaseAdmin();
  const [{ data: job }, { data: files }] = await Promise.all([
    supabase.from('print_jobs').select('*').eq('id', jobId).single(),
    supabase
      .from('print_job_files')
      .select('*')
      .eq('job_id', jobId)
      .order('sequence_number', { ascending: true }),
  ]);
  if (!job) return;

  const fileList = (files ?? []) as PrintJobFile[];
  const sourceSpecs = [];
  let totalPages = 0;

  for (const f of fileList) {
    const pages = Math.max(1, f.page_count || 1);
    totalPages += pages;
    const widthPx = f.edit_settings?.naturalWidthPx || 1200;
    const heightPx = f.edit_settings?.naturalHeightPx || (f.side !== 'single' ? 756 : 1600);
    for (let p = 1; p <= pages; p++) {
      sourceSpecs.push({
        fileId: f.id,
        pageNumber: p,
        widthPx,
        heightPx,
        side: f.side,
        label: f.file_name,
      });
    }
  }

  const printSettings = { ...DEFAULT_PRINT_SETTINGS, ...(job.print_settings || {}) } as PrintSettings;
  const layout = computeSmartLayout(sourceSpecs, printSettings, job.service_type as ServiceType);

  const updatePayload: Record<string, unknown> = {
    page_count: Math.max(1, totalPages),
    sheet_count: layout.totalSheets,
    layout_settings: layout,
    file_name: fileList[0]?.file_name ?? job.file_name,
    file_type: fileList[0]?.file_type ?? job.file_type,
    original_file_path: fileList[0]?.original_path ?? job.original_file_path,
    processed_file_path: fileList[0]?.processed_path ?? job.processed_file_path,
    ...extraFields,
  };

  const { error } = await supabase.from('print_jobs').update(updatePayload).eq('id', jobId);
  if (error && /customer_whatsapp/i.test(error.message)) {
    const { customer_whatsapp: _ignored, ...fallbackPayload } = updatePayload;
    await supabase.from('print_jobs').update(fallbackPayload).eq('id', jobId);
  }
}

// Customer: list my jobs
jobsRouter.get('/my', requireCustomerOrOperator, async (req, res, next) => {
  try {
    const supabase = getSupabaseAdmin();
    const collected = new Map<string, Record<string, any>>();

    if (req.authUser) {
      const { data: userJobs, error } = await supabase
        .from('print_jobs')
        .select('*')
        .eq('customer_id', req.authUser.id)
        .order('created_at', { ascending: false })
        .limit(25);
      if (error) throw new AppError(error.message, 400);
      for (const row of userJobs ?? []) {
        collected.set(String(row.id), row);
      }
    }

    if (req.guestSessionId) {
      const { data: guestJobs, error } = await supabase
        .from('print_jobs')
        .select('*')
        .eq('customer_session_id', req.guestSessionId)
        .order('created_at', { ascending: false })
        .limit(25);
      if (error) throw new AppError(error.message, 400);
      for (const row of guestJobs ?? []) {
        if (!row.customer_id || (req.authUser && row.customer_id === req.authUser.id)) {
          collected.set(String(row.id), row);
        }
      }
    }

    const jobs = Array.from(collected.values())
      .sort((a, b) => new Date(String(b.created_at)).getTime() - new Date(String(a.created_at)).getTime())
      .slice(0, 25);

    res.json({ jobs });
  } catch (err) {
    next(err);
  }
});

// Admin/Staff: list jobs for shop with filters & dashboard counts
jobsRouter.get('/', requireRole('super_admin', 'admin', 'staff'), async (req, res, next) => {
  try {
    const supabase = getSupabaseAdmin();
    const shopId =
      typeof req.query.shopId === 'string' ? req.query.shopId : req.authUser!.shopId;

    if (!shopId) throw new AppError('shopId is required', 400);
    if (!assertShopAccess(req.authUser!, shopId)) throw new AppError('Forbidden', 403);

    let query = supabase
      .from('print_jobs')
      .select('*')
      .eq('shop_id', shopId)
      .order('created_at', { ascending: false })
      .limit(200);

    if (typeof req.query.status === 'string' && req.query.status !== 'all') {
      query = query.eq('status', req.query.status);
    }
    if (typeof req.query.serviceType === 'string' && req.query.serviceType !== 'all') {
      query = query.eq('service_type', req.query.serviceType);
    }
    if (typeof req.query.colourMode === 'string' && req.query.colourMode !== 'all') {
      query = query.eq('colour_mode', req.query.colourMode);
    }
    if (typeof req.query.paperSize === 'string' && req.query.paperSize !== 'all') {
      query = query.eq('paper_size', req.query.paperSize);
    }
    if (typeof req.query.fileType === 'string' && req.query.fileType !== 'all') {
      query = query.eq('file_type', req.query.fileType);
    }
    if (typeof req.query.dateFrom === 'string' && req.query.dateFrom) {
      query = query.gte('created_at', req.query.dateFrom);
    }
    if (typeof req.query.dateTo === 'string' && req.query.dateTo) {
      query = query.lte('created_at', req.query.dateTo);
    }

    const { data: jobsRaw, error } = await query;
    if (error) throw new AppError(error.message, 400);

    // FIFO line ordering: active/waiting jobs come first (oldest #1 at top), finished/printed jobs move down below
    const ACTIVE_QUEUE_STATUSES = new Set([
      'uploaded',
      'processing',
      'pending_review',
      'admin_reviewing',
      'changes_requested',
      'approved',
      'queued_for_print',
      'printing',
    ]);
    const jobs = [...(jobsRaw ?? [])].sort((a, b) => {
      const aActive = ACTIVE_QUEUE_STATUSES.has(a.status);
      const bActive = ACTIVE_QUEUE_STATUSES.has(b.status);
      if (aActive !== bActive) return aActive ? -1 : 1;
      const aTime = new Date(a.created_at).getTime();
      const bTime = new Date(b.created_at).getTime();
      if (aActive) {
        return aTime - bTime; // FIFO: first uploaded stays at top (#1)
      }
      const aDoneTime = new Date(a.updated_at || a.created_at).getTime();
      const bDoneTime = new Date(b.updated_at || b.created_at).getTime();
      return bDoneTime - aDoneTime; // Completed/rejected move below active queue
    });

    // Summary counts across entire shop
    const { data: allStatuses } = await supabase
      .from('print_jobs')
      .select('status')
      .eq('shop_id', shopId);

    const counts = {
      total: 0,
      pending_approvals: 0,
      approved: 0,
      printing: 0,
      completed: 0,
      rejected: 0,
      failed: 0,
    };
    for (const row of allStatuses ?? []) {
      counts.total += 1;
      if (row.status === 'pending_review' || row.status === 'admin_reviewing') counts.pending_approvals += 1;
      if (row.status === 'approved' || row.status === 'queued_for_print') counts.approved += 1;
      if (row.status === 'printing') counts.printing += 1;
      if (row.status === 'completed' || row.status === 'printed') counts.completed += 1;
      if (row.status === 'rejected') counts.rejected += 1;
      if (row.status === 'failed') counts.failed += 1;
    }

    res.json({ jobs: jobs ?? [], counts });
  } catch (err) {
    next(err);
  }
});

// Create a new draft print job
jobsRouter.post('/', requireCustomerOrOperator, async (req, res, next) => {
  try {
    const body = createJobSchema.parse(req.body);
    const supabase = getSupabaseAdmin();

    const { data: shop } = await supabase
      .from('shops')
      .select('id, retention_days, active, qr_enabled')
      .eq('id', body.shopId)
      .single();

    if (!shop || !shop.active) throw new AppError('Shop not found or inactive', 404);
    if (!isOperator(req) && !shop.qr_enabled) {
      throw new AppError('QR ordering is disabled for this shop', 403);
    }

    // Load default service config
    const { data: svc } = await supabase
      .from('shop_services')
      .select('configuration')
      .eq('shop_id', body.shopId)
      .eq('service_type', body.serviceType)
      .maybeSingle();

    const initialSettings: PrintSettings = {
      ...DEFAULT_PRINT_SETTINGS,
      ...(svc?.configuration ?? {}),
    };
    if (svc?.configuration?.defaultPaperSize) {
      initialSettings.paperSize = svc.configuration.defaultPaperSize;
    }

    const sessionId = req.guestSessionId ?? `user_${req.authUser!.id}`;
    const jobNumber = `JOB-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}-${crypto
      .randomBytes(3)
      .toString('hex')
      .toUpperCase()}`;

    const expiresAt = new Date(Date.now() + (shop.retention_days || 7) * 86400 * 1000).toISOString();

    const baseInsert: Record<string, unknown> = {
      job_number: jobNumber,
      shop_id: body.shopId,
      customer_id: req.authUser?.id ?? null,
      customer_session_id: sessionId,
      customer_name: body.customerName ?? null,
      customer_note: body.customerNote ?? null,
      status: 'uploaded',
      service_type: body.serviceType,
      paper_size: initialSettings.paperSize,
      orientation: initialSettings.orientation,
      colour_mode: initialSettings.colourMode,
      copies: initialSettings.copies,
      print_settings: initialSettings,
      layout_settings: computeSmartLayout([], initialSettings, body.serviceType),
      expires_at: expiresAt,
    };
    const normalizedWa = normalizeCustomerWhatsapp(body.customerWhatsapp);
    const insertWithWa: Record<string, unknown> = normalizedWa
      ? { ...baseInsert, customer_whatsapp: normalizedWa }
      : baseInsert;

    let { data: job, error } = await supabase
      .from('print_jobs')
      .insert(insertWithWa)
      .select('*')
      .single();

    if (error && /customer_whatsapp/i.test(error.message)) {
      const retry = await supabase.from('print_jobs').insert(baseInsert).select('*').single();
      job = retry.data;
      error = retry.error;
    }

    if (error || !job) throw new AppError(error?.message ?? 'Failed to create job', 400);

    await supabase.from('print_job_history').insert({
      job_id: job.id,
      previous_status: null,
      new_status: 'uploaded',
      changed_by: req.authUser?.id ?? null,
      actor_role: req.authUser?.role ?? 'customer',
      notes: 'Print job initialized',
    });

    res.status(201).json({ job });
  } catch (err) {
    next(err);
  }
});

// Upload files into a job (multipart)
jobsRouter.post(
  '/:jobId/files',
  uploadLimiter,
  requireCustomerOrOperator,
  uploadMiddleware.array('files', 20),
  async (req, res, next) => {
    try {
      const jobId = String(req.params.jobId);
      const side = (req.body.side as 'front' | 'back' | 'single') || 'single';
      const supabase = getSupabaseAdmin();

      const { data: job } = await supabase.from('print_jobs').select('*').eq('id', jobId).single();
      if (!job) throw new AppError('Job not found', 404);
      if (!canAccessJob(req, job)) throw new AppError('Forbidden', 403);

      const files = req.files as Express.Multer.File[] | undefined;
      if (!files || files.length === 0) throw new AppError('No files uploaded', 400);

      const { data: existingFiles } = await supabase
        .from('print_job_files')
        .select('sequence_number')
        .eq('job_id', jobId)
        .order('sequence_number', { ascending: false })
        .limit(1);

      const baseSeq = (existingFiles?.[0]?.sequence_number ?? 0) + 1;

      // Validate all files up-front before touching storage
      const prepared = files.map((file, idx) => {
        const ext = path.extname(file.originalname).replace('.', '').toLowerCase();
        if (!validateMagicBytes(file.buffer, ext)) {
          throw new AppError(`File "${file.originalname}" failed content signature verification.`, 400, 'INVALID_MAGIC_BYTES');
        }
        return { file, ext, sequenceNumber: baseSeq + idx };
      });

      const waNum = normalizeCustomerWhatsapp(
        typeof req.body?.whatsappNumber === 'string' ? req.body.whatsappNumber : undefined
      );
      const waOptIn = req.body?.whatsappOptIn === true || req.body?.whatsappOptIn === 'true';

      const insertedFiles = await Promise.all(
        prepared.map(async ({ file, ext, sequenceNumber }) => {
          const fileUuid = crypto.randomUUID();
          const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
          const originalPath = `${job.shop_id}/${jobId}/original/${fileUuid}-${safeName}`;

          const processed = await processUploadedDocument(file.buffer, ext, file.originalname);
          const processedPath = `${job.shop_id}/${jobId}/processed/${fileUuid}.${processed.processedExt}`;
          await Promise.all([
            uploadPrivateObject(originalPath, file.buffer, file.mimetype || 'application/octet-stream'),
            uploadPrivateObject(processedPath, processed.processedBuffer, processed.processedMime),
          ]);

          const { data: fileRow, error } = await supabase
            .from('print_job_files')
            .insert({
              job_id: jobId,
              original_path: originalPath,
              processed_path: processedPath,
              file_type: ext,
              mime_type: processed.processedMime,
              file_name: file.originalname,
              file_size_bytes: file.size,
              page_count: processed.pageCount,
              sequence_number: sequenceNumber,
              side,
              edit_settings: {
                ...DEFAULT_EDIT_SETTINGS,
                naturalWidthPx: processed.widthPx,
                naturalHeightPx: processed.heightPx,
              },
            })
            .select('*')
            .single();

          if (error || !fileRow) throw new AppError(error?.message ?? 'Failed to save file metadata', 400);

          await recordUploadedRetainedDocument({
            fileRow: fileRow as PrintJobFile,
            job,
            authUser: req.authUser,
            whatsappNumberOverride: waNum ?? undefined,
            whatsappOptInOverride: waOptIn,
            req,
          });

          return fileRow as PrintJobFile;
        })
      );

      if (job.status === 'approved' || (job.current_version && job.current_version > 1)) {
        await invalidateApprovalsIfNeeded(
          job,
          req.authUser?.id ?? null,
          req.authUser?.role ?? 'customer',
          'Files added to job'
        );
      }

      const retentionExpiresAt = compute30DayExpiry(new Date()).toISOString();
      const jobPatch: Record<string, unknown> = { expires_at: retentionExpiresAt };
      if (job.status === 'uploaded' || job.status === 'processing') {
        jobPatch.status = 'uploaded';
      }
      if (waNum) {
        jobPatch.customer_whatsapp = waNum;
      }
      await recomputeAndSaveLayout(jobId, jobPatch);

      const enriched = await Promise.all(
        insertedFiles.map(async (f) => {
          const [signed_original_url, signed_processed_url] = await Promise.all([
            createSignedAccessUrl(f.original_path),
            createSignedAccessUrl(f.processed_path),
          ]);
          return {
            ...f,
            signed_original_url,
            signed_processed_url,
          };
        })
      );

      res.status(201).json({ files: enriched });
    } catch (err) {
      next(err);
    }
  }
);

// Get full job details with signed URLs
jobsRouter.get('/:jobId', requireCustomerOrOperator, async (req, res, next) => {
  try {
    const jobId = String(req.params.jobId);
    const supabase = getSupabaseAdmin();

    const { data: job } = await supabase.from('print_jobs').select('*').eq('id', jobId).single();
    if (!job) throw new AppError('Job not found', 404);
    if (!canAccessJob(req, job)) throw new AppError('Forbidden', 403);

    const [{ data: files }, { data: history }, { data: approvals }, { data: edits }, { data: retainedRows }] =
      await Promise.all([
        supabase.from('print_job_files').select('*').eq('job_id', jobId).order('sequence_number', { ascending: true }),
        supabase.from('print_job_history').select('*').eq('job_id', jobId).order('created_at', { ascending: true }),
        supabase.from('print_approvals').select('*').eq('job_id', jobId).order('approved_at', { ascending: false }),
        supabase.from('print_job_edits').select('*').eq('job_id', jobId).order('created_at', { ascending: false }).limit(20),
        supabase.from('retained_documents').select('file_id, document_status, expires_at').eq('job_id', jobId),
      ]);

    const jobExpired = Boolean(job.expires_at && new Date(job.expires_at).getTime() <= Date.now());
    const retainedByFile = new Map(
      ((retainedRows ?? []) as Array<{ file_id: string | null; document_status: string; expires_at: string }>)
        .filter((r) => r.file_id)
        .map((r) => [r.file_id!, r])
    );

    const [filesWithUrls, previewUrl] = await Promise.all([
      Promise.all(
        (files ?? []).map(async (f) => {
          const rMeta = retainedByFile.get(f.id);
          const fileExpired =
            jobExpired ||
            Boolean(
              rMeta &&
                (rMeta.document_status !== 'active' || new Date(rMeta.expires_at).getTime() <= Date.now())
            );
          if (fileExpired) {
            return {
              ...f,
              retention_expired: true,
              signed_original_url: null,
              signed_processed_url: null,
            };
          }
          const [signed_original_url, signed_processed_url] = await Promise.all([
            createSignedAccessUrl(f.original_path),
            createSignedAccessUrl(f.processed_path),
          ]);
          return {
            ...f,
            retention_expired: false,
            signed_original_url,
            signed_processed_url,
          };
        })
      ),
      jobExpired ? Promise.resolve(null) : createSignedAccessUrl(job.preview_path),
    ]);

    res.json({
      job: { ...job, signed_preview_url: previewUrl },
      files: filesWithUrls,
      history: history ?? [],
      approvals: approvals ?? [],
      edits: edits ?? [],
    });
  } catch (err) {
    next(err);
  }
});

// Edit a file (can accept optional rendered image blob from client-side Perspective Warp or apply Sharp edits server-side)
jobsRouter.patch(
  '/:jobId/files/:fileId/edit',
  requireCustomerOrOperator,
  uploadMiddleware.single('editedImage'),
  async (req, res, next) => {
    try {
      const jobId = String(req.params.jobId);
    const fileId = String(req.params.fileId);
      const supabase = getSupabaseAdmin();

      const { data: job } = await supabase.from('print_jobs').select('*').eq('id', jobId).single();
      if (!job) throw new AppError('Job not found', 404);
      if (!canAccessJob(req, job)) throw new AppError('Forbidden', 403);

      const { data: fileRow } = await supabase
        .from('print_job_files')
        .select('*')
        .eq('id', fileId)
        .eq('job_id', jobId)
        .single();
      if (!fileRow) throw new AppError('Job file not found', 404);

      const rawSettings = typeof req.body.editSettings === 'string' ? JSON.parse(req.body.editSettings) : req.body.editSettings;
      const editSettings: EditSettings = editSettingsSchema.parse(rawSettings);

      const versionedPath = `${job.shop_id}/${jobId}/processed/${fileId}-v${(job.current_version || 1) + 1}.png`;

      let updatedEditSettings = editSettings;
      if (req.file) {
        // Client-side perspective warp + canvas adjustments uploaded as PNG, verified via Sharp
        const cleanPng = await sharp(req.file.buffer).png({ quality: 95 }).toBuffer();
        const meta = await sharp(cleanPng).metadata();
        updatedEditSettings = {
          ...editSettings,
          naturalWidthPx: meta.width ?? editSettings.naturalWidthPx,
          naturalHeightPx: meta.height ?? editSettings.naturalHeightPx,
        };
        await uploadPrivateObject(versionedPath, cleanPng, 'image/png');
      } else if (fileRow.mime_type.startsWith('image/')) {
        // Apply edits directly on original image without mutating original_path
        const origBuf = await downloadPrivateObject(fileRow.original_path);
        const edited = await applyImageEditsWithSharp(origBuf, editSettings);
        updatedEditSettings = {
          ...editSettings,
          naturalWidthPx: edited.widthPx,
          naturalHeightPx: edited.heightPx,
        };
        await uploadPrivateObject(versionedPath, edited.buffer, 'image/png');
      }

      const updateFields: Record<string, unknown> = { edit_settings: updatedEditSettings };
      if (req.file || fileRow.mime_type.startsWith('image/')) {
        updateFields.processed_path = versionedPath;
        updateFields.mime_type = 'image/png';
      }

      const { data: updatedFile, error } = await supabase
        .from('print_job_files')
        .update(updateFields)
        .eq('id', fileId)
        .select('*')
        .single();
      if (error || !updatedFile) throw new AppError(error?.message ?? 'Failed to update file', 400);

      const nextVer = await invalidateApprovalsIfNeeded(
        job,
        req.authUser?.id ?? null,
        req.authUser?.role ?? 'customer',
        'Document image edited'
      );

      await supabase.from('print_job_edits').insert({
        job_id: jobId,
        edited_by: req.authUser?.id ?? null,
        edited_by_role: req.authUser?.role ?? 'customer',
        version: nextVer,
        edit_settings: editSettings,
        notes: isOperator(req) ? 'Admin edited document' : 'Customer edited document',
      });

      await recomputeAndSaveLayout(jobId);

      res.json({
        file: {
          ...updatedFile,
          signed_original_url: await createSignedAccessUrl(updatedFile.original_path),
          signed_processed_url: await createSignedAccessUrl(updatedFile.processed_path),
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

// Reorder files
jobsRouter.put('/:jobId/files/reorder', requireCustomerOrOperator, async (req, res, next) => {
  try {
    const jobId = String(req.params.jobId);
    const { orderedFileIds } = z.object({ orderedFileIds: z.array(z.string().uuid()).min(1) }).parse(req.body);
    const supabase = getSupabaseAdmin();

    const { data: job } = await supabase.from('print_jobs').select('*').eq('id', jobId).single();
    if (!job) throw new AppError('Job not found', 404);
    if (!canAccessJob(req, job)) throw new AppError('Forbidden', 403);

    for (let i = 0; i < orderedFileIds.length; i++) {
      await supabase
        .from('print_job_files')
        .update({ sequence_number: i + 1 })
        .eq('id', orderedFileIds[i])
        .eq('job_id', jobId);
    }

    await invalidateApprovalsIfNeeded(
      job,
      req.authUser?.id ?? null,
      req.authUser?.role ?? 'customer',
      'Files reordered'
    );
    await recomputeAndSaveLayout(jobId);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Delete a file from job
jobsRouter.delete('/:jobId/files/:fileId', requireCustomerOrOperator, async (req, res, next) => {
  try {
    const jobId = String(req.params.jobId);
    const fileId = String(req.params.fileId);
    const supabase = getSupabaseAdmin();

    const { data: job } = await supabase.from('print_jobs').select('*').eq('id', jobId).single();
    if (!job) throw new AppError('Job not found', 404);
    if (!canAccessJob(req, job)) throw new AppError('Forbidden', 403);
    if (['printing', 'printed', 'completed'].includes(job.status)) {
      throw new AppError('Cannot delete files from an already printed job', 400);
    }

    const { data: fileRow } = await supabase
      .from('print_job_files')
      .select('*')
      .eq('id', fileId)
      .eq('job_id', jobId)
      .single();
    if (!fileRow) throw new AppError('File not found', 404);

    await removePrivateObjects([fileRow.original_path, fileRow.processed_path]);
    await supabase.from('print_job_files').delete().eq('id', fileId);

    await invalidateApprovalsIfNeeded(
      job,
      req.authUser?.id ?? null,
      req.authUser?.role ?? 'customer',
      'File removed'
    );
    await recomputeAndSaveLayout(jobId);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Save printing & layout configuration
jobsRouter.patch('/:jobId/config', requireCustomerOrOperator, async (req, res, next) => {
  try {
    const jobId = String(req.params.jobId);
    const body = updateJobConfigSchema.parse(req.body);
    const supabase = getSupabaseAdmin();

    const { data: job } = await supabase.from('print_jobs').select('*').eq('id', jobId).single();
    if (!job) throw new AppError('Job not found', 404);
    if (!canAccessJob(req, job)) throw new AppError('Forbidden', 403);

    const updatePayload: Record<string, unknown> = {};
    if (body.serviceType !== undefined) updatePayload.service_type = body.serviceType;
    if (body.customerName !== undefined) updatePayload.customer_name = body.customerName;
    if (body.customerNote !== undefined) updatePayload.customer_note = body.customerNote;

    const normalizedWa =
      body.customerWhatsapp !== undefined ? normalizeCustomerWhatsapp(body.customerWhatsapp) : undefined;
    if (normalizedWa) {
      updatePayload.customer_whatsapp = normalizedWa;
    }

    if (body.printSettings) {
      updatePayload.print_settings = body.printSettings;
      updatePayload.paper_size = body.printSettings.paperSize;
      updatePayload.orientation = body.printSettings.orientation;
      updatePayload.colour_mode = body.printSettings.colourMode;
      updatePayload.copies = body.printSettings.copies;
      updatePayload.selected_printer_id = body.printSettings.targetPrinterId ?? null;
    }

    if (body.layoutSettings) {
      updatePayload.layout_settings = body.layoutSettings;
      updatePayload.sheet_count = body.layoutSettings.totalSheets;
    }

    let { data: updated, error } = await supabase
      .from('print_jobs')
      .update(updatePayload)
      .eq('id', jobId)
      .select('*')
      .single();

    if (error && /customer_whatsapp/i.test(error.message)) {
      const { customer_whatsapp: _ignored, ...fallbackPayload } = updatePayload;
      const retry = await supabase.from('print_jobs').update(fallbackPayload).eq('id', jobId).select('*').single();
      updated = retry.data;
      error = retry.error;
    }

    if (error || !updated) throw new AppError(error?.message ?? 'Failed to update configuration', 400);

    // Keep retained_documents contact details synchronized when customer fills Name / WhatsApp on upload/config screen
    if (body.customerName || normalizedWa) {
      const retainedPatch: Record<string, unknown> = {};
      if (body.customerName) retainedPatch.user_display_name = body.customerName;
      if (normalizedWa) retainedPatch.customer_whatsapp = normalizedWa;
      const { error: retErr } = await supabase
        .from('retained_documents')
        .update(retainedPatch)
        .eq('job_id', jobId);
      if (retErr && /customer_whatsapp/i.test(retErr.message) && body.customerName) {
        await supabase
          .from('retained_documents')
          .update({ user_display_name: body.customerName })
          .eq('job_id', jobId);
      }
    }

    const nextVer = await invalidateApprovalsIfNeeded(
      job,
      req.authUser?.id ?? null,
      req.authUser?.role ?? 'customer',
      'Print settings or sheet layout updated'
    );

    if (isOperator(req)) {
      await supabase.from('print_job_edits').insert({
        job_id: jobId,
        edited_by: req.authUser!.id,
        edited_by_role: req.authUser!.role,
        version: nextVer,
        edit_settings: { printSettings: body.printSettings, layoutSettings: body.layoutSettings },
        notes: 'Admin adjusted print configuration / sheet layout',
      });
    }

    res.json({ job: updated });
  } catch (err) {
    next(err);
  }
});

// Download a specific job file directly to device Files (processed or original)
jobsRouter.get('/:jobId/files/:fileId/download', requireCustomerOrOperator, async (req, res, next) => {
  try {
    const jobId = String(req.params.jobId);
    const fileId = String(req.params.fileId);
    const version = req.query.version === 'original' ? 'original' : 'processed';
    const supabase = getSupabaseAdmin();

    const { data: job } = await supabase.from('print_jobs').select('*').eq('id', jobId).single();
    if (!job) throw new AppError('Job not found', 404);
    if (!canAccessJob(req, job)) throw new AppError('Forbidden', 403);
    if (job.expires_at && new Date(job.expires_at).getTime() <= Date.now()) {
      throw new AppError('This document has passed its retention period and can no longer be downloaded.', 410);
    }

    const { data: fileRow } = await supabase
      .from('print_job_files')
      .select('*')
      .eq('id', fileId)
      .eq('job_id', jobId)
      .single();
    if (!fileRow) throw new AppError('File not found', 404);

    const storagePath =
      version === 'original'
        ? fileRow.original_path
        : fileRow.processed_path || fileRow.original_path;
    const buffer = await downloadPrivateObject(storagePath);

    const safeFileName = String(fileRow.file_name || 'document').replace(/["\r\n]/g, '_');
    res.setHeader('Content-Type', fileRow.mime_type || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFileName}"`);
    res.send(buffer);
  } catch (err) {
    next(err);
  }
});

// Generate and return signed URL for exact print-ready preview PDF
jobsRouter.get('/:jobId/preview-pdf', requireCustomerOrOperator, async (req, res, next) => {
  try {
    const jobId = String(req.params.jobId);
    const supabase = getSupabaseAdmin();

    const { data: job } = await supabase.from('print_jobs').select('*').eq('id', jobId).single();
    if (!job) throw new AppError('Job not found', 404);
    if (!canAccessJob(req, job)) throw new AppError('Forbidden', 403);

    const { data: files } = await supabase
      .from('print_job_files')
      .select('*')
      .eq('job_id', jobId)
      .order('sequence_number', { ascending: true });

    if (!files || files.length === 0) throw new AppError('No files in job to preview', 400);

    const pdfBuf = await generatePrintReadyPdf(
      files as PrintJobFile[],
      job.layout_settings,
      job.print_settings
    );
    const previewPath = `${job.shop_id}/${jobId}/previews/preview-v${job.current_version}.pdf`;
    await uploadPrivateObject(previewPath, pdfBuf, 'application/pdf');
    await supabase.from('print_jobs').update({ preview_path: previewPath }).eq('id', jobId);

    const signedUrl = await createSignedAccessUrl(previewPath);
    res.json({ signedUrl, previewPath });
  } catch (err) {
    next(err);
  }
});

// Customer submits job for mandatory admin approval
jobsRouter.post('/:jobId/submit', requireCustomerOrOperator, async (req, res, next) => {
  try {
    const jobId = String(req.params.jobId);
    const supabase = getSupabaseAdmin();

    const { data: job } = await supabase.from('print_jobs').select('*').eq('id', jobId).single();
    if (!job) throw new AppError('Job not found', 404);
    if (!canAccessJob(req, job)) throw new AppError('Forbidden', 403);

    const { data: files } = await supabase
      .from('print_job_files')
      .select('*')
      .eq('job_id', jobId)
      .order('sequence_number', { ascending: true });

    if (!files || files.length === 0) {
      throw new AppError('Please upload at least one document before submitting.', 400);
    }

    const pdfBuf = await generatePrintReadyPdf(
      files as PrintJobFile[],
      job.layout_settings,
      job.print_settings
    );
    const previewPath = `${job.shop_id}/${jobId}/previews/submitted-v${job.current_version}.pdf`;
    await uploadPrivateObject(previewPath, pdfBuf, 'application/pdf');

    const prevStatus = job.status as JobStatus;
    const isResubmission = prevStatus === 'changes_requested';

    const { data: updated, error } = await supabase
      .from('print_jobs')
      .update({
        status: 'pending_review',
        preview_path: previewPath,
      })
      .eq('id', jobId)
      .select('*')
      .single();

    if (error || !updated) throw new AppError(error?.message ?? 'Submission failed', 400);

    await supabase.from('print_job_history').insert({
      job_id: jobId,
      previous_status: prevStatus,
      new_status: 'pending_review',
      changed_by: req.authUser?.id ?? null,
      actor_role: req.authUser?.role ?? 'customer',
      notes: isResubmission ? 'Customer resubmitted job after changes' : 'Submitted for admin approval',
    });

    await notifyShopAdmins({
      shopId: job.shop_id,
      jobId,
      title: isResubmission ? `Resubmitted: ${job.job_number}` : `New Print Request: ${job.job_number}`,
      message: `${files.length} file(s), ${job.sheet_count} sheet(s), ${job.copies} copy/copies awaiting approval.`,
      type: 'info',
    });

    await createNotification({
      shopId: job.shop_id,
      recipientUserId: job.customer_id,
      recipientSessionId: job.customer_session_id,
      jobId,
      title: `Job ${job.job_number} Submitted`,
      message: 'Document uploaded successfully. Waiting for shop admin approval.',
      type: 'success',
    });

    res.json({ job: updated });
  } catch (err) {
    next(err);
  }
});

// Customer cancels job before printing
jobsRouter.post('/:jobId/cancel', requireCustomerOrOperator, async (req, res, next) => {
  try {
    const jobId = String(req.params.jobId);
    const supabase = getSupabaseAdmin();

    const { data: job } = await supabase.from('print_jobs').select('*').eq('id', jobId).single();
    if (!job) throw new AppError('Job not found', 404);
    if (!canAccessJob(req, job)) throw new AppError('Forbidden', 403);
    if (['printing', 'printed', 'completed'].includes(job.status)) {
      throw new AppError('Cannot cancel a job that is already printing or completed', 400);
    }

    const { data: updated } = await supabase
      .from('print_jobs')
      .update({ status: 'cancelled' })
      .eq('id', jobId)
      .select('*')
      .single();

    await supabase.from('print_job_history').insert({
      job_id: jobId,
      previous_status: job.status,
      new_status: 'cancelled',
      changed_by: req.authUser?.id ?? null,
      actor_role: req.authUser?.role ?? 'customer',
      notes: 'Job cancelled',
    });

    await notifyShopAdmins({
      shopId: job.shop_id,
      jobId,
      title: `Cancelled: ${job.job_number}`,
      message: 'Customer cancelled this print job.',
      type: 'warning',
    });

    res.json({ job: updated });
  } catch (err) {
    next(err);
  }
});

// Admin marks job as admin_reviewing
jobsRouter.post('/:jobId/start-review', requireRole('super_admin', 'admin'), async (req, res, next) => {
  try {
    const jobId = String(req.params.jobId);
    const supabase = getSupabaseAdmin();
    const { data: job } = await supabase.from('print_jobs').select('*').eq('id', jobId).single();
    if (!job) throw new AppError('Job not found', 404);
    if (!assertShopAccess(req.authUser!, job.shop_id)) throw new AppError('Forbidden', 403);

    if (job.status === 'pending_review') {
      await supabase.from('print_jobs').update({ status: 'admin_reviewing' }).eq('id', jobId);
      await supabase.from('print_job_history').insert({
        job_id: jobId,
        previous_status: job.status,
        new_status: 'admin_reviewing',
        changed_by: req.authUser!.id,
        actor_role: req.authUser!.role,
        notes: 'Admin opened job for review',
      });
    }

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// MANDATORY ADMIN APPROVAL / REJECTION / CHANGES REQUESTED
jobsRouter.post('/:jobId/review', requireRole('super_admin', 'admin'), async (req, res, next) => {
  try {
    const jobId = String(req.params.jobId);
    const body = approvalDecisionSchema.parse(req.body);
    const supabase = getSupabaseAdmin();

    const { data: job } = await supabase.from('print_jobs').select('*').eq('id', jobId).single();
    if (!job) throw new AppError('Job not found', 404);
    if (!assertShopAccess(req.authUser!, job.shop_id)) throw new AppError('Forbidden', 403);

    if ((body.decision === 'rejected' || body.decision === 'changes_requested') && !body.notes?.trim()) {
      throw new AppError('Please provide an explanation note for the customer.', 400);
    }

    const { data: files } = await supabase
      .from('print_job_files')
      .select('*')
      .eq('job_id', jobId)
      .order('sequence_number', { ascending: true });

    let approvedPreviewPath = job.preview_path;
    if (body.decision === 'approved' && files && files.length > 0) {
      const pdfBuf = await generatePrintReadyPdf(
        files as PrintJobFile[],
        job.layout_settings,
        job.print_settings
      );
      approvedPreviewPath = `${job.shop_id}/${jobId}/approved/approved-v${job.current_version}.pdf`;
      await uploadPrivateObject(approvedPreviewPath, pdfBuf, 'application/pdf');
    }

    // Invalidate older approvals if re-approving
    await supabase
      .from('print_approvals')
      .update({ approval_status: 'invalidated' })
      .eq('job_id', jobId)
      .eq('approval_status', 'approved');

    const { data: approval } = await supabase
      .from('print_approvals')
      .insert({
        job_id: jobId,
        admin_id: req.authUser!.id,
        approved_version: job.current_version,
        approved_settings: job.print_settings,
        approved_layout: job.layout_settings,
        approved_preview_path: approvedPreviewPath,
        approval_status: body.decision === 'approved' ? 'approved' : 'rejected',
        notes: body.notes ?? null,
      })
      .select('*')
      .single();

    const { data: updatedJob, error } = await supabase
      .from('print_jobs')
      .update({
        status: body.decision,
        admin_notes: body.notes ?? null,
        preview_path: approvedPreviewPath,
      })
      .eq('id', jobId)
      .select('*')
      .single();

    if (error || !updatedJob) throw new AppError(error?.message ?? 'Failed to save review', 400);

    await supabase.from('print_job_history').insert({
      job_id: jobId,
      previous_status: job.status,
      new_status: body.decision,
      changed_by: req.authUser!.id,
      actor_role: req.authUser!.role,
      notes: body.notes ?? `Admin decision: ${body.decision}`,
    });

    await recordAuditLog({
      shopId: job.shop_id,
      actorId: req.authUser!.id,
      actorRole: req.authUser!.role,
      action: `job.${body.decision}`,
      targetType: 'print_job',
      targetId: jobId,
      details: { version: job.current_version, notes: body.notes },
      ipAddress: req.ip,
    });

    const notifMap = {
      approved: { title: `Approved: ${job.job_number}`, msg: 'Your document has been approved for printing!', type: 'success' as const },
      rejected: { title: `Rejected: ${job.job_number}`, msg: body.notes || 'Your print request was rejected.', type: 'error' as const },
      changes_requested: {
        title: `Changes Requested: ${job.job_number}`,
        msg: body.notes || 'Please adjust your document and resubmit.',
        type: 'warning' as const,
      },
    };
    const info = notifMap[body.decision];

    await createNotification({
      shopId: job.shop_id,
      recipientUserId: job.customer_id,
      recipientSessionId: job.customer_session_id,
      jobId,
      title: info.title,
      message: info.msg,
      type: info.type,
    });

    res.json({ job: updatedJob, approval });
  } catch (err) {
    next(err);
  }
});
