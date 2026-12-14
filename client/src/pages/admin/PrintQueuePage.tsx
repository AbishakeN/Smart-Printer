import React, { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Printer, CheckCircle2, XCircle, ExternalLink, Search, Inbox, ArrowRight } from 'lucide-react';
import type { PrintJob, Printer as PrinterType } from '@smartprint/shared';
import { AdminLayout } from '@/components/layout/AdminLayout';
import { Button } from '@/components/ui/Button';
import {
  Badge,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  ProgressBar,
  Select,
} from '@/components/ui/Primitives';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/useToast';
import { apiFetch } from '@/lib/api';
import { triggerDirectPrint } from '@/lib/printDispatch';
import { formatDateTime } from '@/lib/utils';

interface QueueRow {
  id: string;
  job_id: string;
  printer_id: string;
  queue_status: string;
  created_at: string;
  print_jobs: PrintJob;
  printers: PrinterType;
}

const PAGE_SIZE = 10;

export function PrintQueuePage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const approvedJobId = searchParams.get('approved');
  const dispatchedJobId = searchParams.get('dispatched');
  const shopId = user?.shopId || '';
  const [selectedPrinterByJob, setSelectedPrinterByJob] = useState<Record<string, string>>({});
  const [search, setSearch] = useState('');
  const [queueFilter, setQueueFilter] = useState('all');
  const [page, setPage] = useState(1);

  const { data: approvedData, refetch: refetchJobs } = useQuery({
    queryKey: ['admin-approved-jobs', shopId],
    queryFn: () => apiFetch<{ jobs: PrintJob[] }>(`/jobs?shopId=${shopId}&status=approved`),
    enabled: Boolean(shopId),
    refetchInterval: 5000,
  });

  const { data: printersData } = useQuery({
    queryKey: ['printers', shopId],
    queryFn: () => apiFetch<{ printers: PrinterType[] }>(`/printers/${shopId}`),
    enabled: Boolean(shopId),
  });

  const { data: queueData, refetch: refetchQueue } = useQuery({
    queryKey: ['print-queue', shopId],
    queryFn: () => apiFetch<{ queue: QueueRow[] }>(`/printers/${shopId}/queue`),
    enabled: Boolean(shopId),
    refetchInterval: 4000,
  });

  const printers = printersData?.printers ?? [];
  const onlineHardwarePrinters = printers.filter(
    (p) => p.status === 'online' && p.connection_type !== 'virtual_pdf'
  );
  const defaultPrinter =
    onlineHardwarePrinters.find((p) => p.is_default) ?? onlineHardwarePrinters[0];

  const handleDispatch = async (job: PrintJob) => {
    const chosenId = selectedPrinterByJob[job.id];
    const targetPrinter =
      (chosenId ? onlineHardwarePrinters.find((p) => p.id === chosenId) : undefined) ??
      defaultPrinter;
    if (!targetPrinter) {
      toast({
        title: 'No printer connected',
        description: 'Connect a Bluetooth, Wi-Fi, or USB printer first.',
        tone: 'warning',
      });
      navigate('/admin/printers');
      return;
    }
    try {
      const res = await apiFetch<{
        printablePdfUrl?: string;
        deliveredByServer?: boolean;
        escPosTicketBase64?: string | null;
        mode: string;
        printer?: { name?: string; system_printer_name?: string | null; connection_type?: string };
      }>(
        `/printers/dispatch/${job.id}`,
        {
          method: 'POST',
          body: JSON.stringify({ printerId: targetPrinter.id }),
        }
      );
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
      toast({ title: `Sent ${job.job_number} directly to ${targetPrinter.name}`, tone: 'success' });
      setSearchParams({ dispatched: job.id }, { replace: true });
      refetchJobs();
      refetchQueue();
    } catch (err) {
      toast({ title: 'Print failed', description: (err as Error).message, tone: 'error' });
    }
  };

  const handleConfirm = async (queueId: string, outcome: 'completed' | 'failed') => {
    try {
      await apiFetch(`/printers/queue/${queueId}/confirm`, {
        method: 'POST',
        body: JSON.stringify({ outcome }),
      });
      toast({ title: `Marked as ${outcome}`, tone: outcome === 'completed' ? 'success' : 'error' });
      refetchJobs();
      refetchQueue();
    } catch (err) {
      toast({ title: 'Update failed', description: (err as Error).message, tone: 'error' });
    }
  };

  const filteredQueue = (queueData?.queue ?? []).filter((q) => {
    if (queueFilter !== 'all' && q.queue_status !== queueFilter) return false;
    if (!search.trim()) return true;
    const s = search.toLowerCase();
    return (
      q.print_jobs.job_number.toLowerCase().includes(s) ||
      q.print_jobs.file_name.toLowerCase().includes(s) ||
      (q.printers?.name || '').toLowerCase().includes(s)
    );
  });

  const totalPages = Math.max(1, Math.ceil(filteredQueue.length / PAGE_SIZE));
  const pagedQueue = filteredQueue.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <AdminLayout pageTitle="Print Queue">
      <div className="grid grid-cols-12 gap-6">
        <div className="col-span-12 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Approved Print Queue</h1>
            <p className="text-sm text-[var(--color-text-secondary)]">
              First-in, first-out printing line — #1 is next. Completed jobs automatically move below active tasks.
            </p>
          </div>
          <Link to="/admin/printers">
            <Button variant="outline" size="sm">
              <Printer className="h-4 w-4" /> Bluetooth / Wi-Fi / USB Printers
            </Button>
          </Link>
        </div>

        {(approvedJobId || dispatchedJobId) && (
          <Card className="col-span-12 border-2 border-[var(--color-primary)] bg-[var(--color-primary-soft)]/50">
            <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="space-y-0.5">
                <p className="flex items-center gap-1.5 text-sm font-semibold text-[var(--color-primary)]">
                  <ArrowRight className="h-4 w-4" />
                  {approvedJobId
                    ? 'Next Step: Select Printer (Bluetooth / Wi-Fi / USB) & Click Print Now'
                    : 'Next Step: Confirm Print Completed or Failed Below'}
                </p>
                <p className="text-xs text-[var(--color-text-secondary)]">
                  {approvedJobId
                    ? 'Your approved job is highlighted below in Ready to Print.'
                    : 'Once confirmed Completed, this job moves down and the next customer moves to #1.'}
                </p>
              </div>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setSearchParams({}, { replace: true })}
              >
                Dismiss
              </Button>
            </CardContent>
          </Card>
        )}

        {/* Ready to Print */}
        <Card className="col-span-12">
          <CardHeader>
            <CardTitle>Ready to Print ({approvedData?.jobs.length ?? 0})</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 md:grid-cols-2">
            {(approvedData?.jobs ?? []).length === 0 ? (
              <div className="col-span-full flex flex-col items-center py-6 text-center text-xs text-[var(--color-text-secondary)]">
                <Inbox className="mb-2 h-6 w-6 opacity-60" />
                No approved jobs waiting to be dispatched.
              </div>
            ) : (
              approvedData!.jobs.map((job, idx) => {
                const isNextHighlight = job.id === approvedJobId || idx === 0;
                return (
                  <div
                    key={job.id}
                    className={`flex flex-col justify-between gap-3 rounded-[14px] border p-4 shadow-sm ${
                      job.id === approvedJobId
                        ? 'border-2 border-[var(--color-primary)] bg-[var(--color-primary-soft)]/35'
                        : isNextHighlight
                        ? 'border-[var(--color-primary)]/50 bg-[var(--color-bg)]'
                        : 'border-[var(--color-border)] bg-[var(--color-bg)]'
                    }`}
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                              idx === 0
                                ? 'bg-[var(--color-primary)] text-white'
                                : 'bg-[var(--color-surface-subtle)] text-[var(--color-text-primary)]'
                            }`}
                          >
                            #{idx + 1} {idx === 0 ? 'FIRST' : 'IN LINE'}
                          </span>
                          <p className="font-mono text-sm font-semibold">{job.job_number}</p>
                        </div>
                        {job.id === approvedJobId && <Badge tone="info">Just Approved</Badge>}
                      </div>
                      <p className="truncate text-sm font-semibold">{job.file_name}</p>
                      <p className="text-xs text-[var(--color-text-secondary)]">
                        {job.customer_name || 'QR Guest'} · {job.paper_size} · {job.sheet_count} sheet(s) × {job.copies} ·{' '}
                        {job.colour_mode.toUpperCase()}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 border-t border-[var(--color-border)]/70 pt-3">
                      <Select
                        className="min-w-[180px] flex-1"
                        value={selectedPrinterByJob[job.id] || job.selected_printer_id || defaultPrinter?.id || ''}
                        onChange={(e) =>
                          setSelectedPrinterByJob((m) => ({ ...m, [job.id]: e.target.value }))
                        }
                      >
                        {printers.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.connection_type.toUpperCase()})
                          </option>
                        ))}
                      </Select>
                      <Button variant="success" onClick={() => handleDispatch(job)}>
                        <Printer className="h-4 w-4" /> Print Now
                      </Button>
                    </div>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>

        {/* Print Queue / History Table */}
        <Card className="col-span-12 overflow-hidden">
          <CardHeader className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--color-border)] pb-4 sm:flex-row">
            <CardTitle>Print Queue & History ({filteredQueue.length})</CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-56">
                <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-[var(--color-text-secondary)]" />
                <Input
                  className="pl-9"
                  placeholder="Search queue..."
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                />
              </div>
              <Select
                className="w-40"
                value={queueFilter}
                onChange={(e) => {
                  setQueueFilter(e.target.value);
                  setPage(1);
                }}
              >
                <option value="all">All Queue States</option>
                <option value="queued">Queued</option>
                <option value="printing">Printing</option>
                <option value="completed">Completed</option>
                <option value="failed">Failed</option>
              </Select>
            </div>
          </CardHeader>

          {pagedQueue.length === 0 ? (
            <div className="p-10 text-center text-sm text-[var(--color-text-secondary)]">
              No print queue dispatches match this filter.
            </div>
          ) : (
            <div className="grid gap-3 p-4 md:grid-cols-2">
              {pagedQueue.map((q) => {
                const isActive = q.queue_status === 'printing' || q.queue_status === 'queued';
                const progressVal =
                  q.queue_status === 'completed'
                    ? 100
                    : q.queue_status === 'printing'
                    ? 65
                    : q.queue_status === 'queued'
                    ? 25
                    : 100;
                return (
                  <div
                    key={q.id}
                    className={`flex flex-col justify-between gap-3 rounded-[14px] border p-4 shadow-sm transition hover:shadow-md ${
                      q.job_id === dispatchedJobId
                        ? 'border-2 border-[var(--color-primary)] bg-[var(--color-primary-soft)]/30'
                        : q.queue_status === 'completed'
                        ? 'border-[var(--color-border)] bg-[var(--color-surface-subtle)]/40 opacity-85'
                        : 'border-[var(--color-border)] bg-[var(--color-bg)] hover:border-[var(--color-primary)]/40'
                    }`}
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-mono text-xs font-bold text-[var(--color-primary)]">
                            {q.print_jobs.job_number}
                          </p>
                          <p className="truncate text-sm font-semibold">{q.print_jobs.file_name}</p>
                        </div>
                        <Badge
                          tone={
                            q.queue_status === 'completed'
                              ? 'success'
                              : q.queue_status === 'failed'
                              ? 'danger'
                              : q.queue_status === 'queued'
                              ? 'warning'
                              : 'info'
                          }
                        >
                          {q.queue_status}
                        </Badge>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--color-text-secondary)]">
                        <span className="font-medium text-[var(--color-text-primary)]">
                          {q.printers?.name || 'Shop Printer'}
                        </span>
                        <span>{formatDateTime(q.created_at)}</span>
                      </div>

                      <div className="space-y-1">
                        <ProgressBar
                          value={progressVal}
                          animated={isActive}
                          tone={
                            q.queue_status === 'completed'
                              ? 'success'
                              : q.queue_status === 'failed'
                              ? 'danger'
                              : 'info'
                          }
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-border)]/70 pt-3">
                      <div className="flex flex-wrap gap-1.5">
                        {q.queue_status !== 'completed' && (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={async () => {
                                if (!q.printers || q.printers.status !== 'online' || q.printers.connection_type === 'virtual_pdf') {
                                  toast({ title: 'No printer connected', tone: 'warning' });
                                  navigate('/admin/printers');
                                  return;
                                }
                                try {
                                  const res = await apiFetch<{ signedUrl: string | null }>(
                                    `/jobs/${q.job_id}/preview-pdf`
                                  );
                                  if (res.signedUrl) {
                                    await triggerDirectPrint(res.signedUrl, {
                                      shopId,
                                      printerName: q.printers.name,
                                      systemPrinterName: q.printers.system_printer_name,
                                      connectionType: q.printers.connection_type,
                                      copies: q.print_jobs.copies,
                                      duplex: Boolean(q.print_jobs.print_settings?.duplex),
                                      jobNumber: q.print_jobs.job_number,
                                    });
                                    toast({ title: `Sent directly to ${q.printers.name}`, tone: 'success' });
                                  } else {
                                    toast({ title: 'Printable PDF not ready yet', tone: 'warning' });
                                  }
                                } catch (err) {
                                  toast({ title: 'Direct print failed', description: (err as Error).message, tone: 'error' });
                                }
                              }}
                            >
                              <Printer className="h-3.5 w-3.5" /> Print Again
                            </Button>
                            <Button
                              size="sm"
                              variant="success"
                              onClick={() => handleConfirm(q.id, 'completed')}
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" /> Confirm
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => handleConfirm(q.id, 'failed')}
                            >
                              <XCircle className="h-3.5 w-3.5" /> Fail
                            </Button>
                          </>
                        )}
                      </div>
                      <a
                        href={`/admin/jobs/${q.job_id}`}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--color-primary)] hover:underline"
                      >
                        View <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {totalPages > 1 && (
            <div className="flex items-center justify-between border-t border-[var(--color-border)] px-4 py-3 text-xs">
              <span className="text-[var(--color-text-secondary)]">
                Page {page} of {totalPages}
              </span>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </Card>
      </div>
    </AdminLayout>
  );
}
