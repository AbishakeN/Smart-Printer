import { Router } from 'express';
import { getSupabaseAdmin } from '../config/supabase.js';
import { assertShopAccess, requireRole } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';

export const reportsRouter = Router();

reportsRouter.get('/:shopId', requireRole('super_admin', 'admin'), async (req, res, next) => {
  try {
    const shopId = String(req.params.shopId);
    if (!assertShopAccess(req.authUser!, shopId)) throw new AppError('Forbidden', 403);
    const supabase = getSupabaseAdmin();

    const { data: jobs, error } = await supabase
      .from('print_jobs')
      .select('*')
      .eq('shop_id', shopId)
      .order('created_at', { ascending: false });

    if (error) throw new AppError(error.message, 400);
    const allJobs = jobs ?? [];

    const { data: approvals } = await supabase
      .from('print_approvals')
      .select('job_id, approved_at, approval_status')
      .eq('approval_status', 'approved');

    const approvalTimeByJob = new Map<string, string>();
    for (const a of approvals ?? []) {
      if (!approvalTimeByJob.has(a.job_id)) approvalTimeByJob.set(a.job_id, a.approved_at);
    }

    const now = Date.now();
    const dayAgo = now - 86400 * 1000;
    const weekAgo = now - 7 * 86400 * 1000;
    const monthAgo = now - 30 * 86400 * 1000;

    let dailyJobs = 0;
    let weeklyJobs = 0;
    let monthlyJobs = 0;
    let totalSheetsPrinted = 0;
    let completedJobs = 0;
    let rejectedJobs = 0;
    let failedJobs = 0;

    const serviceBreakdown: Record<string, number> = {};
    const fileTypeBreakdown: Record<string, number> = {};
    const colourBreakdown: Record<string, number> = { colour: 0, grayscale: 0, bw: 0 };

    let approvalMinutesSum = 0;
    let approvalSamples = 0;
    let completionMinutesSum = 0;
    let completionSamples = 0;

    for (const j of allJobs) {
      const createdMs = new Date(j.created_at).getTime();
      if (createdMs >= dayAgo) dailyJobs += 1;
      if (createdMs >= weekAgo) weeklyJobs += 1;
      if (createdMs >= monthAgo) monthlyJobs += 1;

      serviceBreakdown[j.service_type] = (serviceBreakdown[j.service_type] ?? 0) + 1;
      fileTypeBreakdown[j.file_type] = (fileTypeBreakdown[j.file_type] ?? 0) + 1;
      colourBreakdown[j.colour_mode] = (colourBreakdown[j.colour_mode] ?? 0) + 1;

      if (j.status === 'completed' || j.status === 'printed') {
        completedJobs += 1;
        totalSheetsPrinted += (j.sheet_count || 1) * (j.copies || 1);
        const updatedMs = new Date(j.updated_at).getTime();
        if (updatedMs > createdMs) {
          completionMinutesSum += (updatedMs - createdMs) / 60000;
          completionSamples += 1;
        }
      }
      if (j.status === 'rejected') rejectedJobs += 1;
      if (j.status === 'failed') failedJobs += 1;

      const approvedAt = approvalTimeByJob.get(j.id);
      if (approvedAt) {
        const appMs = new Date(approvedAt).getTime();
        if (appMs > createdMs) {
          approvalMinutesSum += (appMs - createdMs) / 60000;
          approvalSamples += 1;
        }
      }
    }

    res.json({
      summary: {
        totalJobs: allJobs.length,
        dailyJobs,
        weeklyJobs,
        monthlyJobs,
        totalSheetsPrinted,
        completedJobs,
        rejectedJobs,
        failedJobs,
        avgApprovalTimeMinutes: approvalSamples ? Math.round((approvalMinutesSum / approvalSamples) * 10) / 10 : 0,
        avgCompletionTimeMinutes: completionSamples ? Math.round((completionMinutesSum / completionSamples) * 10) / 10 : 0,
      },
      serviceBreakdown,
      fileTypeBreakdown,
      colourBreakdown,
    });
  } catch (err) {
    next(err);
  }
});

reportsRouter.get('/:shopId/export.csv', requireRole('super_admin', 'admin'), async (req, res, next) => {
  try {
    const shopId = String(req.params.shopId);
    if (!assertShopAccess(req.authUser!, shopId)) throw new AppError('Forbidden', 403);
    const supabase = getSupabaseAdmin();

    const { data: jobs, error } = await supabase
      .from('print_jobs')
      .select('job_number, status, service_type, file_name, file_type, page_count, sheet_count, paper_size, orientation, colour_mode, copies, created_at, updated_at')
      .eq('shop_id', shopId)
      .order('created_at', { ascending: false });

    if (error) throw new AppError(error.message, 400);

    const headers = [
      'job_number',
      'status',
      'service_type',
      'file_name',
      'file_type',
      'page_count',
      'sheet_count',
      'paper_size',
      'orientation',
      'colour_mode',
      'copies',
      'created_at',
      'updated_at',
    ];
    const escapeCsv = (val: unknown) => `"${String(val ?? '').replace(/"/g, '""')}"`;
    const rows = (jobs ?? []).map((row) =>
      headers.map((h) => escapeCsv((row as Record<string, unknown>)[h])).join(',')
    );
    const csv = [headers.join(','), ...rows].join('\n');

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="print-jobs-report-${shopId.slice(0, 8)}.csv"`);
    res.send(csv);
  } catch (err) {
    next(err);
  }
});
