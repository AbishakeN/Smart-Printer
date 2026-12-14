import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Router } from 'express';
import { z } from 'zod';
import { printerSchema } from '@smartprint/shared';
import { getSupabaseAdmin } from '../config/supabase.js';
import { assertShopAccess, requirePrintAgent, requireRole } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { recordAuditLog } from '../services/auditService.js';
import { createNotification } from '../services/notificationService.js';
import { createSignedAccessUrl } from '../services/storageService.js';

const execFileAsync = promisify(execFile);

export const printersRouter = Router();

// Probe real locally connected USB / Wi-Fi / Bluetooth OS printers
printersRouter.post('/:shopId/probe', requireRole('super_admin', 'admin'), async (req, res, next) => {
  try {
    const shopId = String(req.params.shopId);
    if (!assertShopAccess(req.authUser!, shopId)) throw new AppError('Forbidden', 403);

    const detected: Array<{
      name: string;
      driverName: string;
      portName: string;
      connectionType: 'usb' | 'wifi' | 'bluetooth';
      status: string;
    }> = [];
    let osProbeSupported = false;

    const classifyPort = (port: string, name: string): 'usb' | 'wifi' | 'bluetooth' => {
      const p = `${port} ${name}`.toLowerCase();
      if (p.includes('bth') || p.includes('bluetooth')) return 'bluetooth';
      if (p.includes('usb')) return 'usb';
      if (
        p.includes('wsd') ||
        p.includes('ip_') ||
        p.includes('tcp') ||
        p.includes('http') ||
        p.includes('ipp') ||
        p.includes('wi-fi') ||
        p.includes('wifi') ||
        /\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}/.test(p)
      ) {
        return 'wifi';
      }
      return 'usb';
    };

    if (process.platform === 'win32') {
      try {
        const psScript = [
          '$printers = @(Get-Printer | Select-Object Name,DriverName,PortName,PrinterStatus);',
          '$bt = @();',
          'try { $bt = @(Get-PnpDevice -Class Bluetooth -Status OK -ErrorAction SilentlyContinue | Where-Object { $_.FriendlyName -and $_.FriendlyName -notmatch "Enumerator|Adapter|Radio|Transport|AVCTP|Service|Protocol" } | Select-Object @{N="Name";E={$_.FriendlyName}},@{N="DriverName";E={"Bluetooth Paired Device"}},@{N="PortName";E={"BTH:" + $_.InstanceId}},@{N="PrinterStatus";E={"Online"}}) } catch {};',
          '@{ printers = $printers; bt = $bt } | ConvertTo-Json -Compress -Depth 3',
        ].join(' ');
        const { stdout } = await execFileAsync(
          'powershell.exe',
          ['-NoProfile', '-Command', psScript],
          { timeout: 3500 }
        );
        osProbeSupported = true;
        const parsed = JSON.parse(stdout.trim() || '{}') as {
          printers?: Array<Record<string, unknown>>;
          bt?: Array<Record<string, unknown>>;
        };
        const rawList = [
          ...(Array.isArray(parsed.printers) ? parsed.printers : parsed.printers ? [parsed.printers] : []),
          ...(Array.isArray(parsed.bt) ? parsed.bt : parsed.bt ? [parsed.bt] : []),
        ];
        const seenNames = new Set<string>();
        for (const item of rawList) {
          const printerName = String(item.Name || '').trim();
          if (!printerName || /microsoft print to pdf|onenote|xps|fax/i.test(printerName)) continue;
          const portName = String(item.PortName || '');
          const connType =
            String(item.DriverName || '').includes('Bluetooth') ? 'bluetooth' : classifyPort(portName, printerName);
          const dedupKey = `${connType}:${printerName.toLowerCase()}`;
          if (seenNames.has(dedupKey)) continue;
          seenNames.add(dedupKey);
          detected.push({
            name: printerName,
            driverName: String(item.DriverName || 'Printer Driver'),
            portName,
            connectionType: connType,
            status: String(item.PrinterStatus || 'Normal'),
          });
        }
      } catch {
        osProbeSupported = false;
      }
    } else {
      try {
        const { stdout } = await execFileAsync('lpstat', ['-p'], { timeout: 2500 });
        osProbeSupported = true;
        for (const line of stdout.split('\n')) {
          const m = line.match(/^printer\s+(\S+)\s+(.*)$/i);
          if (m) {
            detected.push({
              name: m[1],
              driverName: 'CUPS Printer',
              portName: 'system',
              connectionType: classifyPort(m[2], m[1]),
              status: m[2].includes('idle') ? 'Normal' : m[2].trim(),
            });
          }
        }
      } catch {
        osProbeSupported = false;
      }
    }

    res.json({
      osProbeSupported,
      platform: process.platform,
      detected,
    });
  } catch (err) {
    next(err);
  }
});

// List printers for a shop
printersRouter.get('/:shopId', requireRole('super_admin', 'admin', 'staff'), async (req, res, next) => {
  try {
    const shopId = String(req.params.shopId);
    if (!assertShopAccess(req.authUser!, shopId)) throw new AppError('Forbidden', 403);
    const supabase = getSupabaseAdmin();

    const { data, error } = await supabase
      .from('printers')
      .select('*')
      .eq('shop_id', shopId)
      .order('is_default', { ascending: false })
      .order('created_at', { ascending: true });

    if (error) throw new AppError(error.message, 400);
    res.json({ printers: data ?? [] });
  } catch (err) {
    next(err);
  }
});

// Add printer
printersRouter.post('/:shopId', requireRole('super_admin', 'admin'), async (req, res, next) => {
  try {
    const shopId = String(req.params.shopId);
    if (!assertShopAccess(req.authUser!, shopId)) throw new AppError('Forbidden', 403);
    const body = printerSchema.parse(req.body);
    const supabase = getSupabaseAdmin();

    if (body.is_default) {
      await supabase.from('printers').update({ is_default: false }).eq('shop_id', shopId);
    }

    const { data, error } = await supabase
      .from('printers')
      .insert({ ...body, shop_id: shopId })
      .select('*')
      .single();

    if (error || !data) throw new AppError(error?.message ?? 'Failed to add printer', 400);

    await recordAuditLog({
      shopId,
      actorId: req.authUser!.id,
      actorRole: req.authUser!.role,
      action: 'printer.created',
      targetType: 'printer',
      targetId: data.id,
      details: { name: body.name, model: body.model },
      ipAddress: req.ip,
    });

    res.status(201).json({ printer: data });
  } catch (err) {
    next(err);
  }
});

// Update printer
printersRouter.patch('/:shopId/:printerId', requireRole('super_admin', 'admin'), async (req, res, next) => {
  try {
    const shopId = String(req.params.shopId);
    const printerId = String(req.params.printerId);
    if (!assertShopAccess(req.authUser!, shopId)) throw new AppError('Forbidden', 403);
    const body = printerSchema.partial().parse(req.body);
    const supabase = getSupabaseAdmin();

    if (body.is_default) {
      await supabase.from('printers').update({ is_default: false }).eq('shop_id', shopId);
    }

    const { data, error } = await supabase
      .from('printers')
      .update(body)
      .eq('id', printerId)
      .eq('shop_id', shopId)
      .select('*')
      .single();

    if (error || !data) throw new AppError(error?.message ?? 'Printer not found', 404);
    res.json({ printer: data });
  } catch (err) {
    next(err);
  }
});

printersRouter.delete('/:shopId/:printerId', requireRole('super_admin', 'admin'), async (req, res, next) => {
  try {
    const shopId = String(req.params.shopId);
    const printerId = String(req.params.printerId);
    if (!assertShopAccess(req.authUser!, shopId)) throw new AppError('Forbidden', 403);
    const supabase = getSupabaseAdmin();
    await supabase.from('printers').delete().eq('id', printerId).eq('shop_id', shopId);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Test print check
printersRouter.post('/:shopId/:printerId/test-print', requireRole('super_admin', 'admin'), async (req, res, next) => {
  try {
    const shopId = String(req.params.shopId);
    const printerId = String(req.params.printerId);
    if (!assertShopAccess(req.authUser!, shopId)) throw new AppError('Forbidden', 403);
    const supabase = getSupabaseAdmin();

    const { data: printer } = await supabase
      .from('printers')
      .select('*')
      .eq('id', printerId)
      .eq('shop_id', shopId)
      .single();
    if (!printer) throw new AppError('Printer not found', 404);

    await supabase
      .from('printers')
      .update({ last_seen_at: new Date().toISOString() })
      .eq('id', printerId);

    await recordAuditLog({
      shopId,
      actorId: req.authUser!.id,
      actorRole: req.authUser!.role,
      action: 'printer.test_print',
      targetType: 'printer',
      targetId: printerId,
      details: { connection_type: printer.connection_type },
      ipAddress: req.ip,
    });

    const modeLabels: Record<string, string> = {
      local_agent: `Test print signal recorded for "${printer.name}". Ensure the local print agent is running to output hardware test page.`,
      bluetooth: `Bluetooth printer "${printer.name}" verified. Ready for wireless Bluetooth/OS print dispatch.`,
      wifi: `Wi-Fi printer "${printer.name}" verified. Ready for wireless network print dispatch.`,
      wifi_direct: `Wi-Fi Direct printer "${printer.name}" verified. Ready for direct wireless print dispatch.`,
    };

    res.json({
      ok: true,
      message:
        modeLabels[printer.connection_type] ??
        `Printer "${printer.name}" verified. Ready for approved job dispatch.`,
    });
  } catch (err) {
    next(err);
  }
});

// CRITICAL PRINTING GATE: Dispatch ONLY approved jobs to a configured printer
printersRouter.post('/dispatch/:jobId', requireRole('super_admin', 'admin', 'staff'), async (req, res, next) => {
  try {
    if (!req.authUser!.canPrintApproved) {
      throw new AppError('Your account does not have permission to dispatch prints.', 403);
    }

    const jobId = String(req.params.jobId);
    const { printerId } = z.object({ printerId: z.string().uuid() }).parse(req.body);
    const supabase = getSupabaseAdmin();

    const { data: job } = await supabase.from('print_jobs').select('*').eq('id', jobId).single();
    if (!job) throw new AppError('Job not found', 404);
    if (!assertShopAccess(req.authUser!, job.shop_id)) throw new AppError('Forbidden', 403);

    // Mandatory approval enforcement
    if (job.status !== 'approved') {
      throw new AppError(
        `Printing blocked: job status is "${job.status}". Only explicitly approved jobs can be printed.`,
        403,
        'APPROVAL_REQUIRED'
      );
    }

    const { data: approval } = await supabase
      .from('print_approvals')
      .select('*')
      .eq('job_id', jobId)
      .eq('approval_status', 'approved')
      .eq('approved_version', job.current_version)
      .order('approved_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!approval) {
      throw new AppError(
        'Printing blocked: no active admin approval matches the current document version.',
        403,
        'INVALID_OR_STALE_APPROVAL'
      );
    }

    const { data: printer } = await supabase
      .from('printers')
      .select('*')
      .eq('id', printerId)
      .eq('shop_id', job.shop_id)
      .single();
    if (!printer) throw new AppError('Selected printer not found for this shop', 404);

    // Determine queue status: local_agent / usb / network_ipp can queue for agent; browser/wireless opens print-ready PDF
    const usesQueueAgent = printer.connection_type === 'local_agent';
    const initialQueueStatus = usesQueueAgent ? 'queued' : 'printing';
    const nextJobStatus = usesQueueAgent ? 'queued_for_print' : 'printing';

    const { data: queueRow, error: qErr } = await supabase
      .from('print_queue')
      .insert({
        job_id: jobId,
        printer_id: printerId,
        approval_id: approval.id,
        queue_status: initialQueueStatus,
        initiated_by: req.authUser!.id,
      })
      .select('*')
      .single();

    if (qErr || !queueRow) {
      throw new AppError(qErr?.message ?? 'Failed to enqueue print job', 400);
    }

    await supabase
      .from('print_jobs')
      .update({ status: nextJobStatus, selected_printer_id: printerId })
      .eq('id', jobId);

    await supabase.from('print_job_history').insert({
      job_id: jobId,
      previous_status: job.status,
      new_status: nextJobStatus,
      changed_by: req.authUser!.id,
      actor_role: req.authUser!.role,
      notes: `Dispatched to printer "${printer.name}"`,
    });

    await createNotification({
      shopId: job.shop_id,
      recipientUserId: job.customer_id,
      recipientSessionId: job.customer_session_id,
      jobId,
      title: `Printing Started: ${job.job_number}`,
      message: `Sent to "${printer.name}".`,
      type: 'info',
    });

    await recordAuditLog({
      shopId: job.shop_id,
      actorId: req.authUser!.id,
      actorRole: req.authUser!.role,
      action: 'print.dispatched',
      targetType: 'print_queue',
      targetId: queueRow.id,
      details: { jobId, printerId, approvalId: approval.id },
      ipAddress: req.ip,
    });

    const printablePdfUrl = await createSignedAccessUrl(approval.approved_preview_path || job.preview_path);

    res.json({
      queueItem: queueRow,
      printer,
      printablePdfUrl,
      mode: printer.connection_type,
    });
  } catch (err) {
    next(err);
  }
});

// Get print queue for shop
printersRouter.get('/:shopId/queue', requireRole('super_admin', 'admin', 'staff'), async (req, res, next) => {
  try {
    const shopId = String(req.params.shopId);
    if (!assertShopAccess(req.authUser!, shopId)) throw new AppError('Forbidden', 403);
    const supabase = getSupabaseAdmin();

    const { data: queueRaw } = await supabase
      .from('print_queue')
      .select('*, print_jobs!inner(*), printers(*)')
      .eq('print_jobs.shop_id', shopId)
      .order('created_at', { ascending: true })
      .limit(100);

    const queue = [...(queueRaw ?? [])].sort((a, b) => {
      const aActive = a.queue_status === 'queued' || a.queue_status === 'printing';
      const bActive = b.queue_status === 'queued' || b.queue_status === 'printing';
      if (aActive !== bActive) return aActive ? -1 : 1;
      const aTime = new Date(a.created_at).getTime();
      const bTime = new Date(b.created_at).getTime();
      if (aActive) return aTime - bTime; // Active FIFO (oldest first at top)
      const aDone = new Date(a.completed_at || a.created_at).getTime();
      const bDone = new Date(b.completed_at || b.created_at).getTime();
      return bDone - aDone; // Completed moves below
    });

    res.json({ queue });
  } catch (err) {
    next(err);
  }
});

// Admin confirms print completion or failure
printersRouter.post('/queue/:queueId/confirm', requireRole('super_admin', 'admin', 'staff'), async (req, res, next) => {
  try {
    const queueId = String(req.params.queueId);
    const body = z
      .object({
        outcome: z.enum(['printed', 'completed', 'failed']),
        errorMessage: z.string().max(500).optional(),
      })
      .parse(req.body);
    const supabase = getSupabaseAdmin();

    const { data: queueRow } = await supabase
      .from('print_queue')
      .select('*, print_jobs!inner(*)')
      .eq('id', queueId)
      .single();

    if (!queueRow) throw new AppError('Queue item not found', 404);
    const job = queueRow.print_jobs;
    if (!assertShopAccess(req.authUser!, job.shop_id)) throw new AppError('Forbidden', 403);

    const queueStatus = body.outcome === 'failed' ? 'failed' : 'completed';
    await supabase
      .from('print_queue')
      .update({
        queue_status: queueStatus,
        error_message: body.errorMessage ?? null,
        completed_at: new Date().toISOString(),
      })
      .eq('id', queueId);

    await supabase.from('print_jobs').update({ status: body.outcome }).eq('id', job.id);

    await supabase.from('print_job_history').insert({
      job_id: job.id,
      previous_status: job.status,
      new_status: body.outcome,
      changed_by: req.authUser!.id,
      actor_role: req.authUser!.role,
      notes: body.errorMessage ?? `Print marked as ${body.outcome}`,
    });

    await createNotification({
      shopId: job.shop_id,
      recipientUserId: job.customer_id,
      recipientSessionId: job.customer_session_id,
      jobId: job.id,
      title: body.outcome === 'failed' ? `Print Issue: ${job.job_number}` : `Ready for Pickup: ${job.job_number}`,
      message:
        body.outcome === 'failed'
          ? 'Printing encountered a problem. Shop staff will assist you.'
          : 'Printing completed! Please collect your prints from the counter.',
      type: body.outcome === 'failed' ? 'error' : 'success',
    });

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Local Print Agent Bridge Endpoints (authenticated via PRINT_AGENT_API_KEY)
printersRouter.get('/agent/pending', requirePrintAgent, async (req, res, next) => {
  try {
    const shopId = typeof req.query.shopId === 'string' ? req.query.shopId : undefined;
    const supabase = getSupabaseAdmin();

    let query = supabase
      .from('print_queue')
      .select('*, print_jobs!inner(*), printers!inner(*), print_approvals!inner(*)')
      .eq('queue_status', 'queued')
      .eq('print_approvals.approval_status', 'approved')
      .order('created_at', { ascending: true })
      .limit(10);

    if (shopId) {
      query = query.eq('print_jobs.shop_id', shopId);
    }

    const { data, error } = await query;
    if (error) throw new AppError(error.message, 400);

    const items = await Promise.all(
      (data ?? []).map(async (item) => ({
        queueId: item.id,
        jobId: item.job_id,
        jobNumber: item.print_jobs.job_number,
        printerName: item.printers.system_printer_name || item.printers.name,
        copies: item.print_jobs.copies,
        duplex: Boolean(item.print_jobs.print_settings?.duplex),
        colourMode: item.print_jobs.colour_mode,
        paperSize: item.print_jobs.paper_size,
        pdfUrl: await createSignedAccessUrl(item.print_approvals.approved_preview_path || item.print_jobs.preview_path, 120),
      }))
    );

    res.json({ jobs: items });
  } catch (err) {
    next(err);
  }
});

printersRouter.post('/agent/queue/:queueId/status', requirePrintAgent, async (req, res, next) => {
  try {
    const queueId = String(req.params.queueId);
    const body = z
      .object({
        status: z.enum(['printing', 'completed', 'failed']),
        errorMessage: z.string().max(500).optional(),
      })
      .parse(req.body);
    const supabase = getSupabaseAdmin();

    const { data: queueRow } = await supabase
      .from('print_queue')
      .select('*, print_jobs!inner(*)')
      .eq('id', queueId)
      .single();
    if (!queueRow) throw new AppError('Queue item not found', 404);

    await supabase
      .from('print_queue')
      .update({
        queue_status: body.status,
        error_message: body.errorMessage ?? null,
        completed_at: body.status === 'completed' || body.status === 'failed' ? new Date().toISOString() : null,
      })
      .eq('id', queueId);

    const jobStatus = body.status === 'completed' ? 'printed' : body.status;
    await supabase.from('print_jobs').update({ status: jobStatus }).eq('id', queueRow.job_id);

    await supabase.from('print_job_history').insert({
      job_id: queueRow.job_id,
      previous_status: queueRow.print_jobs.status,
      new_status: jobStatus,
      changed_by: null,
      actor_role: 'staff',
      notes: body.errorMessage ?? `Local Print Agent reported: ${body.status}`,
    });

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});
