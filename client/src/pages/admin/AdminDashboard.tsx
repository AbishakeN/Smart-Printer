import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  FileCheck,
  FileText,
  Clock,
  Printer,
  Search,
  Eye,
  Inbox,
  CheckCircle2,
  XCircle,
} from 'lucide-react';
import { JOB_STATUS_META, type AdminRetentionStats, type PrintJob, type Printer as PrinterType } from '@smartprint/shared';
import { AdminLayout } from '@/components/layout/AdminLayout';
import { QuickReviewModal } from '@/components/admin/QuickReviewModal';
import {
  Badge,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  ProgressBar,
  Select,
  Skeleton,
} from '@/components/ui/Primitives';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/hooks/useAuth';
import { useRealtimeJob } from '@/hooks/useRealtimeJob';
import { useToast } from '@/hooks/useToast';
import { submitAdminApproval } from '@/lib/adminReview';
import { apiFetch } from '@/lib/api';
import { triggerDirectPrint } from '@/lib/printDispatch';
import { formatDateTime } from '@/lib/utils';

interface JobsResponse {
  jobs: PrintJob[];
  counts: {
    total: number;
    pending_approvals: number;
    approved: number;
    printing: number;
    completed: number;
    rejected: number;
    failed: number;
  };
}

export function AdminDashboard({
  presetFilter = 'all',
  title = 'Dashboard',
}: {
  presetFilter?: string;
  title?: string;
}) {
  const { user } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const shopId = user?.shopId || '';
  useRealtimeJob(undefined, shopId);

  const [statusFilter, setStatusFilter] = useState(presetFilter);
  const [serviceFilter, setServiceFilter] = useState('all');
  const [colourFilter, setColourFilter] = useState('all');
  const [paperFilter, setPaperFilter] = useState('all');
  const [search, setSearch] = useState(searchParams.get('q') || '');
  const [busyJobId, setBusyJobId] = useState<string | null>(null);
  const [rejectTargetJob, setRejectTargetJob] = useState<PrintJob | null>(null);

  useEffect(() => {
    setStatusFilter(presetFilter);
  }, [presetFilter]);

  useEffect(() => {
    const q = searchParams.get('q');
    if (q !== null) setSearch(q);
  }, [searchParams]);

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['admin-jobs', shopId, statusFilter, serviceFilter, colourFilter, paperFilter],
    queryFn: () => {
      const qs = new URLSearchParams({
        shopId,
        status: statusFilter,
        serviceType: serviceFilter,
        colourMode: colourFilter,
        paperSize: paperFilter,
      });
      return apiFetch<JobsResponse>(`/jobs?${qs.toString()}`);
    },
    enabled: Boolean(shopId),
    refetchInterval: 6000,
  });

  const { data: printersData } = useQuery({
    queryKey: ['printers', shopId],
    queryFn: () => apiFetch<{ printers: PrinterType[] }>(`/printers/${shopId}`),
    enabled: Boolean(shopId),
  });

  const canViewRetention = Boolean(user && ['super_admin', 'admin'].includes(user.role));
  const { data: retentionSummary } = useQuery({
    queryKey: ['admin-retention-summary', shopId],
    queryFn: () =>
      apiFetch<{ stats: AdminRetentionStats }>(
        `/admin/retention${shopId ? `?shopId=${encodeURIComponent(shopId)}` : ''}`
      ),
    enabled: canViewRetention,
  });

  const counts = data?.counts;
  const allJobs = data?.jobs ?? [];
  const totalPagesPrinted = allJobs.reduce(
    (sum, j) =>
      j.status === 'completed' || j.status === 'printed'
        ? sum + (j.sheet_count || 1) * (j.copies || 1)
        : sum,
    0
  );
  const printers = printersData?.printers ?? [];
  const onlinePrinters = printers.filter((p) => p.status === 'online').length;
  const defaultPrinter =
    printers.find((p) => p.is_default && p.status === 'online' && p.connection_type !== 'virtual_pdf') ??
    printers.find((p) => p.status === 'online' && p.connection_type !== 'virtual_pdf');
  const canApprove = user?.role === 'super_admin' || user?.role === 'admin';
  const canDispatch = Boolean(user?.canPrintApproved || canApprove);

  const handleQuickApprove = async (job: PrintJob, andPrint: boolean) => {
    if (andPrint && !defaultPrinter) {
      toast({
        title: 'No printer connected',
        description: 'Connect a Bluetooth, Wi-Fi, or USB printer first.',
        tone: 'warning',
      });
      navigate('/admin/printers');
      return;
    }
    setBusyJobId(job.id);
    try {
      const targetPrinterId = andPrint ? defaultPrinter?.id : undefined;
      await submitAdminApproval({
        jobId: job.id,
        shopId,
        printerId: targetPrinterId,
        copies: job.copies,
        duplex: Boolean(job.print_settings?.duplex),
        jobNumber: job.job_number,
      });
      toast({
        title: andPrint
          ? `${job.job_number} approved & sent to ${defaultPrinter?.name}!`
          : `${job.job_number} approved — proceed to Print Step`,
        tone: 'success',
      });
      navigate(andPrint ? `/admin/queue?dispatched=${job.id}` : `/admin/queue?approved=${job.id}`);
    } catch (err) {
      toast({ title: 'Print failed', description: (err as Error).message, tone: 'error' });
    } finally {
      setBusyJobId(null);
    }
  };

  const handleQuickDispatch = async (job: PrintJob) => {
    const printerId = defaultPrinter?.id;
    if (!printerId) {
      toast({
        title: 'No printer connected',
        description: 'Connect a Bluetooth, Wi-Fi, or USB printer first.',
        tone: 'warning',
      });
      navigate('/admin/printers');
      return;
    }
    setBusyJobId(job.id);
    try {
      const res = await apiFetch<{
        printablePdfUrl?: string;
        deliveredByServer?: boolean;
        escPosTicketBase64?: string | null;
        mode: string;
        printer?: { name?: string; system_printer_name?: string | null; connection_type?: string };
      }>(`/printers/dispatch/${job.id}`, {
        method: 'POST',
        body: JSON.stringify({ printerId }),
      });
      if (res.mode !== 'local_agent' && (res.printablePdfUrl || res.deliveredByServer)) {
        await triggerDirectPrint(res.printablePdfUrl || '', {
          shopId,
          printerName: res.printer?.name,
          systemPrinterName: res.printer?.system_printer_name,
          connectionType: res.printer?.connection_type || res.mode,
          deliveredByServer: res.deliveredByServer,
          escPosTicketBase64: res.escPosTicketBase64,
          copies: job.copies,
          duplex: Boolean(job.print_settings?.duplex),
          jobNumber: job.job_number,
        });
      }
      toast({ title: `Sent ${job.job_number} directly to ${res.printer?.name || 'printer'}`, tone: 'success' });
      navigate(`/admin/queue?dispatched=${job.id}`);
    } catch (err) {
      toast({ title: 'Print failed', description: (err as Error).message, tone: 'error' });
    } finally {
      setBusyJobId(null);
    }
  };

  const handleConfirmReject = async (note: string) => {
    if (!rejectTargetJob) return;
    setBusyJobId(rejectTargetJob.id);
    try {
      await apiFetch(`/jobs/${rejectTargetJob.id}/review`, {
        method: 'POST',
        body: JSON.stringify({ decision: 'rejected', notes: note }),
      });
      toast({ title: `${rejectTargetJob.job_number} rejected`, tone: 'warning' });
      setRejectTargetJob(null);
      await refetch();
    } catch (err) {
      toast({ title: 'Reject failed', description: (err as Error).message, tone: 'error' });
    } finally {
      setBusyJobId(null);
    }
  };

  const jobs = allJobs.filter((j) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      j.job_number.toLowerCase().includes(q) ||
      j.file_name.toLowerCase().includes(q) ||
      (j.customer_name || '').toLowerCase().includes(q)
    );
  });

  const statCards = [
    {
      label: 'Total Prints',
      value: counts?.total ?? 0,
      sub: `${counts?.completed ?? 0} completed`,
      icon: FileCheck,
      toneClass: 'bg-[var(--color-primary-soft)] text-[var(--color-primary)]',
    },
    {
      label: 'Pages Printed',
      value: totalPagesPrinted,
      sub: 'Sheets across completed jobs',
      icon: FileText,
      toneClass: 'bg-[var(--color-info-soft)] text-[var(--color-info-text)]',
    },
    {
      label: 'Active & Pending Jobs',
      value: (counts?.pending_approvals ?? 0) + (counts?.printing ?? 0) + (counts?.approved ?? 0),
      sub: `${counts?.pending_approvals ?? 0} awaiting approval`,
      icon: Clock,
      toneClass: 'bg-[var(--color-warning-soft)] text-[var(--color-warning-text)]',
    },
    {
      label: 'Printers & Supplies',
      value: `${onlinePrinters}/${printers.length}`,
      sub: onlinePrinters > 0 ? 'Paper & ink ready' : 'Check printer status',
      icon: Printer,
      toneClass: 'bg-[var(--color-success-soft)] text-[var(--color-success-text)]',
    },
  ];

  return (
    <AdminLayout pageTitle={title}>
      <div className="grid grid-cols-12 gap-6">
        {/* Top Action Banner */}
        <div className="col-span-12 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
            <p className="text-sm text-[var(--color-text-secondary)]">
              One-click Approve or Approve & Print for incoming customer requests.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(counts?.pending_approvals ?? 0) > 0 && statusFilter !== 'pending_review' && (
              <Button variant="outline" onClick={() => setStatusFilter('pending_review')}>
                <Clock className="h-4 w-4 text-[var(--color-warning)]" /> {counts?.pending_approvals} Pending Approval
              </Button>
            )}
            <Link to="/admin/queue">
              <Button>
                <Printer className="h-4 w-4" /> Open Print Queue
              </Button>
            </Link>
          </div>
        </div>

        {/* 4 Stat Cards */}
        {statCards.map((c) => {
          const Icon = c.icon;
          return (
            <Card
              key={c.label}
              className="col-span-12 transition-all duration-150 hover:border-[var(--color-primary)]/40 hover:shadow-md sm:col-span-6 lg:col-span-3"
            >
              <CardContent className="p-5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[var(--color-text-secondary)]">
                    {c.label}
                  </span>
                  <span className={`flex h-9 w-9 items-center justify-center rounded-[10px] ${c.toneClass}`}>
                    <Icon className="h-4 w-4" />
                  </span>
                </div>
                <p className="mt-3 text-3xl font-semibold tracking-tight">{c.value}</p>
                <p className="mt-1 text-xs text-[var(--color-text-secondary)]">{c.sub}</p>
              </CardContent>
            </Card>
          );
        })}

        {/* Filters Bar */}
        <Card className="col-span-12">
          <CardContent className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-[var(--color-text-secondary)]" />
              <Input
                className="pl-9"
                placeholder="Search Job ID or file..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="all">All Statuses</option>
              <option value="pending_review">Pending Review</option>
              <option value="admin_reviewing">Admin Reviewing</option>
              <option value="changes_requested">Changes Requested</option>
              <option value="approved">Approved</option>
              <option value="queued_for_print">Queued for Print</option>
              <option value="printing">Printing</option>
              <option value="completed">Completed</option>
              <option value="rejected">Rejected</option>
              <option value="failed">Failed</option>
            </Select>
            <Select value={serviceFilter} onChange={(e) => setServiceFilter(e.target.value)}>
              <option value="all">All Services</option>
              <option value="document_printing">Document Printing</option>
              <option value="id_card_front_back">ID Card Front & Back</option>
              <option value="id_card_printing">ID Card Printing</option>
              <option value="photo_printing">Photo Printing</option>
              <option value="passport_photo">Passport Photo</option>
              <option value="scanned_document">Scanned Document</option>
              <option value="pdf_printing">PDF Printing</option>
            </Select>
            <Select value={colourFilter} onChange={(e) => setColourFilter(e.target.value)}>
              <option value="all">All Colours</option>
              <option value="colour">Colour</option>
              <option value="grayscale">Grayscale</option>
              <option value="bw">Black & White</option>
            </Select>
            <Select value={paperFilter} onChange={(e) => setPaperFilter(e.target.value)}>
              <option value="all">All Paper Sizes</option>
              <option value="A4">A4</option>
              <option value="A3">A3</option>
              <option value="A5">A5</option>
              <option value="LETTER">Letter</option>
              <option value="PHOTO_4X6">4×6 Photo</option>
              <option value="PHOTO_5X7">5×7 Photo</option>
            </Select>
          </CardContent>
        </Card>

        {/* Recent Jobs Cards (8 cols on desktop) */}
        <Card className="col-span-12 overflow-hidden lg:col-span-8">
          <CardHeader className="flex flex-row items-center justify-between border-b border-[var(--color-border)] pb-3">
            <CardTitle>Print Jobs & Tasks ({jobs.length})</CardTitle>
            {statusFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setStatusFilter('all')}
                className="text-xs font-semibold text-[var(--color-primary)] hover:underline"
              >
                Show All
              </button>
            )}
          </CardHeader>

          {isLoading ? (
            <div className="grid gap-3 p-5 sm:grid-cols-2">
              <Skeleton className="h-36 w-full" />
              <Skeleton className="h-36 w-full" />
              <Skeleton className="h-36 w-full" />
              <Skeleton className="h-36 w-full" />
            </div>
          ) : jobs.length === 0 ? (
            <div className="flex flex-col items-center justify-center p-12 text-center">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[var(--color-surface-subtle)] text-[var(--color-text-secondary)]">
                <Inbox className="h-6 w-6" />
              </div>
              <p className="text-sm font-semibold">No print jobs found</p>
              <p className="mt-1 text-xs text-[var(--color-text-secondary)]">
                Jobs submitted via your shop QR code will appear here automatically.
              </p>
            </div>
          ) : (
            <div className="grid max-h-[620px] gap-3 overflow-y-auto p-4 sm:grid-cols-2">
              {(() => {
                let queuePos = 0;
                return jobs.map((job) => {
                  const meta = JOB_STATUS_META[job.status];
                  const isPendingApproval = job.status === 'pending_review' || job.status === 'admin_reviewing';
                  const isFinished = ['printed', 'completed', 'rejected', 'failed', 'cancelled'].includes(job.status);
                  const lineNumber = !isFinished ? ++queuePos : null;
                  return (
                    <div
                      key={job.id}
                      className={`flex flex-col justify-between gap-3 rounded-[14px] border p-4 shadow-sm transition-all duration-150 hover:shadow-md ${
                        lineNumber === 1
                          ? 'border-2 border-[var(--color-primary)] bg-[var(--color-primary-soft)]/30'
                          : isPendingApproval
                          ? 'border-[var(--color-warning)]/50 bg-[var(--color-warning-soft)]/35'
                          : isFinished
                          ? 'border-[var(--color-border)] bg-[var(--color-surface-subtle)]/40 opacity-85'
                          : 'border-[var(--color-border)] bg-[var(--color-bg)] hover:border-[var(--color-primary)]/40'
                      }`}
                    >
                      <div className="space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              {lineNumber !== null && (
                                <span
                                  className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                                    lineNumber === 1
                                      ? 'bg-[var(--color-primary)] text-white'
                                      : 'bg-[var(--color-surface-subtle)] text-[var(--color-text-primary)]'
                                  }`}
                                >
                                  #{lineNumber} {lineNumber === 1 ? 'NEXT' : 'IN LINE'}
                                </span>
                              )}
                              <p className="font-mono text-xs font-bold text-[var(--color-primary)]">
                                {job.job_number}
                              </p>
                            </div>
                            <p className="mt-0.5 text-[11px] text-[var(--color-text-secondary)]">
                              {formatDateTime(job.created_at)}
                            </p>
                          </div>
                          <Badge tone={meta?.tone || 'neutral'}>{meta?.label || job.status}</Badge>
                        </div>

                      <div>
                        <p className="truncate text-sm font-semibold text-[var(--color-text-primary)]">
                          {job.file_name || 'Untitled Document'}
                        </p>
                        <p className="mt-0.5 text-xs capitalize text-[var(--color-text-secondary)]">
                          {job.customer_name || 'QR Guest'} · {job.service_type.replace(/_/g, ' ')}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-0.5 font-semibold">
                          {job.sheet_count}p × {job.copies}
                        </span>
                        <span className="rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-0.5">
                          {job.paper_size}
                        </span>
                        <span className="rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-0.5 uppercase">
                          {job.colour_mode}
                        </span>
                        {job.customer_whatsapp && (
                          <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-emerald-700 dark:text-emerald-300">
                            {job.customer_whatsapp}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-[var(--color-border)]/70 pt-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {canApprove && (isPendingApproval || job.status === 'changes_requested') && (
                          <>
                            {canDispatch && (
                              <Button
                                size="sm"
                                variant="success"
                                disabled={busyJobId === job.id}
                                onClick={() => void handleQuickApprove(job, true)}
                                title="Approve & print immediately"
                              >
                                <Printer className="h-3.5 w-3.5" /> Approve & Print
                              </Button>
                            )}
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busyJobId === job.id}
                              onClick={() => void handleQuickApprove(job, false)}
                              title="Approve only and send to Print Queue"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5 text-[var(--color-success)]" /> Approve
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busyJobId === job.id}
                              onClick={() => setRejectTargetJob(job)}
                              title="Quick reject with reason"
                              className="text-[var(--color-error)] hover:bg-[var(--color-error-soft)]"
                            >
                              <XCircle className="h-3.5 w-3.5" />
                            </Button>
                          </>
                        )}
                        {job.status === 'approved' && canDispatch && (
                          <Button
                            size="sm"
                            variant="primary"
                            disabled={busyJobId === job.id}
                            onClick={() => void handleQuickDispatch(job)}
                          >
                            <Printer className="h-3.5 w-3.5" /> Print Now
                          </Button>
                        )}
                      </div>
                      <Link to={`/admin/jobs/${job.id}`}>
                        <Button size="sm" variant="secondary">
                          <Eye className="h-3.5 w-3.5" /> Review
                        </Button>
                      </Link>
                    </div>
                  </div>
                );
                });
              })()}
            </div>
          )}
        </Card>

        {/* Printer Status Overview (4 cols on desktop) */}
        <Card className="col-span-12 lg:col-span-4">
          <CardHeader className="flex flex-row items-center justify-between border-b border-[var(--color-border)] pb-3">
            <CardTitle>Printer Status Overview</CardTitle>
            <Link
              to="/admin/printers"
              className="text-xs font-semibold text-[var(--color-primary)] hover:underline"
            >
              Manage
            </Link>
          </CardHeader>
          <CardContent className="space-y-4 pt-4">
            {printers.length === 0 ? (
              <p className="text-xs text-[var(--color-text-secondary)]">No printers configured yet.</p>
            ) : (
              printers.map((p) => {
                const isOnline = p.status === 'online';
                return (
                  <div
                    key={p.id}
                    className="space-y-2.5 rounded-[12px] border border-[var(--color-border)] bg-[var(--color-bg)] p-3.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">{p.name}</p>
                        <p className="text-xs text-[var(--color-text-secondary)]">
                          {p.model} · {p.connection_type.replace('_', ' ')}
                        </p>
                      </div>
                      <Badge tone={isOnline ? 'success' : p.status === 'error' ? 'danger' : 'warning'}>
                        {p.status}
                      </Badge>
                    </div>
                    <div className="space-y-1.5 text-[11px]">
                      <div className="flex justify-between text-[var(--color-text-secondary)]">
                        <span>Toner / Ink Ready</span>
                        <span className="font-semibold text-[var(--color-text-primary)]">
                          {isOnline ? '84%' : 'Check'}
                        </span>
                      </div>
                      <ProgressBar value={isOnline ? 84 : 25} tone={isOnline ? 'accent' : 'warning'} />
                    </div>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>

        {canViewRetention && (
          <Card className="col-span-12">
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 border-b border-[var(--color-border)] pb-3">
              <div>
                <CardTitle>30-Day Document Retention & WhatsApp Alerts</CardTitle>
                <p className="text-xs text-[var(--color-text-secondary)]">
                  Automated storage cleanup, expiring files, and Meta WhatsApp delivery summary.
                </p>
              </div>
              <Link
                to="/admin/retention"
                className="text-xs font-semibold text-[var(--color-primary)] hover:underline"
              >
                Open Retention & WhatsApp Logs
              </Link>
            </CardHeader>
            <CardContent className="grid gap-3 pt-4 sm:grid-cols-4 lg:grid-cols-7">
              {[
                { label: 'Retained Docs', value: retentionSummary?.stats.totalRetainedDocuments ?? 0 },
                { label: 'Expiring <=7d', value: retentionSummary?.stats.expiringWithin7Days ?? 0 },
                { label: 'Expired', value: retentionSummary?.stats.expiredDocuments ?? 0 },
                { label: 'Deleted', value: retentionSummary?.stats.successfullyDeletedDocuments ?? 0 },
                { label: 'Failed Deletes', value: retentionSummary?.stats.failedDeletionAttempts ?? 0 },
                { label: 'WhatsApp Sent', value: retentionSummary?.stats.whatsappMessagesSent ?? 0 },
                { label: 'WA Failures', value: retentionSummary?.stats.whatsappDeliveryFailures ?? 0 },
              ].map((item) => (
                <div
                  key={item.label}
                  className="rounded-[10px] border border-[var(--color-border)] bg-[var(--color-bg)] p-3"
                >
                  <p className="text-[11px] font-medium text-[var(--color-text-secondary)]">{item.label}</p>
                  <p className="mt-1 text-xl font-bold">{item.value}</p>
                </div>
              ))}
            </CardContent>
          </Card>
        )}
      </div>

      <QuickReviewModal
        open={Boolean(rejectTargetJob)}
        mode="rejected"
        jobNumber={rejectTargetJob?.job_number || ''}
        busy={Boolean(rejectTargetJob && busyJobId === rejectTargetJob.id)}
        onClose={() => setRejectTargetJob(null)}
        onConfirm={handleConfirmReject}
      />
    </AdminLayout>
  );
}
