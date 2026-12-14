import React from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  CheckCircle2,
  Clock,
  AlertTriangle,
  XCircle,
  Printer,
  Edit3,
  Ban,
  ArrowLeft,
  Download,
  FileText,
} from 'lucide-react';
import {
  JOB_STATUS_META,
  type PrintJob,
  type PrintJobFile,
  type PrintJobHistoryEntry,
  type Shop,
} from '@smartprint/shared';
import { CustomerLayout } from '@/components/layout/CustomerLayout';
import { RetainedDocumentsSection } from '@/components/customer/RetainedDocumentsSection';
import { Button } from '@/components/ui/Button';
import { Badge, Card, CardContent, CardHeader, CardTitle, ProgressBar, Skeleton } from '@/components/ui/Primitives';
import { useRealtimeJob } from '@/hooks/useRealtimeJob';
import { useToast } from '@/hooks/useToast';
import { apiFetch, downloadAuthenticatedFile } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';

export function JobTracker() {
  const { shopId = 'zeony-main', jobId } = useParams();
  const navigate = useNavigate();
  const { toast } = useToast();

  useRealtimeJob(jobId);

  const { data: shopData } = useQuery({
    queryKey: ['public-shop', shopId],
    queryFn: () => apiFetch<{ shop: Shop }>(`/shops/public/${shopId}`),
  });

  const { data: myJobsData } = useQuery({
    queryKey: ['my-jobs'],
    queryFn: () => apiFetch<{ jobs: PrintJob[] }>('/jobs/my'),
    enabled: !jobId,
    refetchInterval: 6000,
  });

  const {
    data: jobDetail,
    isLoading,
    refetch,
  } = useQuery({
    queryKey: ['job', jobId],
    queryFn: () =>
      apiFetch<{ job: PrintJob; files: PrintJobFile[]; history: PrintJobHistoryEntry[] }>(
        `/jobs/${jobId}`
      ),
    enabled: Boolean(jobId),
    refetchInterval: 5000,
  });

  if (!jobId) {
    const jobs = myJobsData?.jobs ?? [];
    return (
      <CustomerLayout shopName={shopData?.shop?.name} logoUrl={shopData?.shop?.logo_url}>
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h1 className="text-2xl font-semibold tracking-tight">My Print Jobs</h1>
            <Link to={`/print/shop/${shopId}/new`}>
              <Button size="sm">New Print Job</Button>
            </Link>
          </div>
          {jobs.length === 0 ? (
            <Card className="p-8 text-center text-sm text-[var(--color-text-secondary)]">
              No print requests in this browser session yet.
            </Card>
          ) : (
            <div className="space-y-3">
              {jobs.map((j) => (
                <Link key={j.id} to={`/print/shop/${shopId}/job/${j.id}`} className="block">
                  <Card className="transition hover:border-[var(--color-primary)]">
                    <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
                      <div>
                        <p className="text-sm font-semibold">{j.job_number}</p>
                        <p className="text-xs text-[var(--color-text-secondary)]">
                          {j.file_name} · {j.sheet_count} sheet(s) · {j.copies} copy/copies
                        </p>
                      </div>
                      <Badge tone={JOB_STATUS_META[j.status]?.tone || 'neutral'}>
                        {JOB_STATUS_META[j.status]?.label || j.status}
                      </Badge>
                    </CardContent>
                  </Card>
                </Link>
              ))}
            </div>
          )}

          <RetainedDocumentsSection shopId={shopId} />
        </div>
      </CustomerLayout>
    );
  }

  if (isLoading || !jobDetail) {
    return (
      <CustomerLayout shopName={shopData?.shop?.name}>
        <Skeleton className="h-64 w-full" />
      </CustomerLayout>
    );
  }

  const { job, files, history } = jobDetail;
  const meta = JOB_STATUS_META[job.status];

  const handleCancel = async () => {
    try {
      await apiFetch(`/jobs/${job.id}/cancel`, { method: 'POST' });
      toast({ title: 'Job cancelled', tone: 'info' });
      refetch();
    } catch (err) {
      toast({ title: 'Cancel failed', description: (err as Error).message, tone: 'error' });
    }
  };

  return (
    <CustomerLayout shopName={shopData?.shop?.name} logoUrl={shopData?.shop?.logo_url}>
      <div className="space-y-5">
        <Link
          to={`/print/shop/${shopId}/jobs`}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to My Jobs
        </Link>

        {/* Status Card */}
        <Card className="overflow-hidden">
          <div className="bg-gradient-to-r from-[#FB923C] via-[#F97316] to-[#EA580C] p-5 text-white">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-medium text-orange-100">Job Reference ID</p>
                <h1 className="font-mono text-2xl font-semibold">{job.job_number}</h1>
              </div>
              <Badge tone={meta?.tone || 'neutral'} className="bg-white/95 px-3 py-1 text-xs">
                {meta?.label || job.status}
              </Badge>
            </div>
            <p className="mt-3 text-sm text-orange-50">{meta?.customerMessage}</p>
            {(job.status === 'printing' || job.status === 'queued_for_print' || job.status === 'approved') && (
              <div className="mt-3">
                <ProgressBar
                  value={job.status === 'printing' ? 75 : job.status === 'queued_for_print' ? 50 : 35}
                  animated
                  tone="accent"
                  className="bg-white/25"
                />
              </div>
            )}
          </div>

          <CardContent className="space-y-4 p-5">
            {job.admin_notes && (
              <div
                className={`rounded-[12px] p-4 text-xs ${
                  job.status === 'rejected'
                    ? 'bg-[var(--color-error-soft)] text-[var(--color-error-text)]'
                    : 'bg-[var(--color-warning-soft)] text-[var(--color-warning-text)]'
                }`}
              >
                <p className="font-semibold">Admin Note:</p>
                <p className="mt-1">{job.admin_notes}</p>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
              <div>
                <span className="text-[var(--color-text-secondary)]">Service</span>
                <p className="font-semibold capitalize">
                  {job.service_type.replace(/_/g, ' ')}
                </p>
              </div>
              <div>
                <span className="text-[var(--color-text-secondary)]">Submitted</span>
                <p className="font-semibold">{formatDateTime(job.created_at)}</p>
              </div>
              <div>
                <span className="text-[var(--color-text-secondary)]">Sheets × Copies</span>
                <p className="font-semibold">
                  {job.sheet_count} × {job.copies} ({job.paper_size})
                </p>
              </div>
              <div>
                <span className="text-[var(--color-text-secondary)]">Files</span>
                <p className="font-semibold">{files.length} file(s)</p>
              </div>
            </div>

            {job.expires_at && (
              <div className="rounded-[10px] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-3 py-2 text-xs text-[var(--color-text-secondary)]">
                Your document will be automatically deleted after 30 days (on{' '}
                <strong className="text-[var(--color-text-primary)]">{formatDateTime(job.expires_at)}</strong>).
              </div>
            )}

            <div className="flex flex-wrap gap-2 pt-2">
              {(job.status === 'changes_requested' || job.status === 'uploaded') && (
                <Button
                  onClick={() => navigate(`/print/shop/${shopId}/edit/${job.id}`)}
                >
                  <Edit3 className="h-4 w-4" /> Edit & Resubmit
                </Button>
              )}
              {!['printing', 'printed', 'completed', 'cancelled', 'rejected'].includes(job.status) && (
                <Button variant="outline" onClick={handleCancel}>
                  <Ban className="h-4 w-4" /> Cancel Request
                </Button>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Saved Documents (Download to Files) */}
        {files.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle>Saved Documents</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {files.map((f) => (
                <div
                  key={f.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[var(--color-border)] bg-[var(--color-surface-subtle)]/40 px-3 py-2.5 text-xs"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <FileText className="h-4 w-4 shrink-0 text-[var(--color-primary)]" />
                    <span className="truncate font-semibold">{f.file_name}</span>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      try {
                        await downloadAuthenticatedFile(
                          `/jobs/${job.id}/files/${f.id}/download`,
                          f.file_name
                        );
                        toast({ title: 'Saved to Files', description: f.file_name, tone: 'success' });
                      } catch (err) {
                        toast({
                          title: 'Download failed',
                          description: (err as Error).message,
                          tone: 'error',
                        });
                      }
                    }}
                  >
                    <Download className="h-3.5 w-3.5" /> Save to Files
                  </Button>
                </div>
              ))}
            </CardContent>
          </Card>
        )}

        {/* Live Status Timeline */}
        <Card>
          <CardHeader>
            <CardTitle>Live Progress Timeline</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {history.map((entry) => {
                const Icon =
                  entry.new_status === 'completed' || entry.new_status === 'approved'
                    ? CheckCircle2
                    : entry.new_status === 'rejected' || entry.new_status === 'failed'
                    ? XCircle
                    : entry.new_status === 'printing'
                    ? Printer
                    : entry.new_status === 'changes_requested'
                    ? AlertTriangle
                    : Clock;
                return (
                  <div key={entry.id} className="flex items-start gap-3 text-xs">
                    <Icon className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-primary)]" />
                    <div className="flex-1">
                      <div className="flex justify-between">
                        <span className="font-semibold">
                          {JOB_STATUS_META[entry.new_status]?.label || entry.new_status}
                        </span>
                        <span className="text-[var(--color-text-secondary)]">{formatDateTime(entry.created_at)}</span>
                      </div>
                      {entry.notes && <p className="mt-0.5 text-[var(--color-text-secondary)]">{entry.notes}</p>}
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      </div>
    </CustomerLayout>
  );
}
