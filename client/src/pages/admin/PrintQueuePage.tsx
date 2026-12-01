import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Printer, CheckCircle2, XCircle, ExternalLink, Search, Inbox } from 'lucide-react';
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
  const defaultPrinter = printers.find((p) => p.is_default) ?? printers[0];

  const handleDispatch = async (job: PrintJob) => {
    const printerId = selectedPrinterByJob[job.id] || job.selected_printer_id || defaultPrinter?.id;
    if (!printerId) {
      toast({ title: 'No printer configured', tone: 'warning' });
      return;
    }
    try {
      const res = await apiFetch<{ printablePdfUrl?: string; mode: string }>(
        `/printers/dispatch/${job.id}`,
        {
          method: 'POST',
          body: JSON.stringify({ printerId }),
        }
      );
      toast({ title: `Sent ${job.job_number} to printer`, tone: 'success' });
      if (res.mode === 'virtual_pdf' && res.printablePdfUrl) {
        window.open(res.printablePdfUrl, '_blank', 'noopener');
      }
      refetchJobs();
      refetchQueue();
    } catch (err) {
      toast({ title: 'Dispatch failed', description: (err as Error).message, tone: 'error' });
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
        <div className="col-span-12">
          <h1 className="text-2xl font-semibold tracking-tight">Approved Print Queue</h1>
          <p className="text-sm text-[var(--color-text-secondary)]">
            Only admin-approved jobs appear here. Dispatch via Local Print Agent or Browser Print Dialog.
          </p>
        </div>

        {/* Ready to Print */}
        <Card className="col-span-12">
          <CardHeader>
            <CardTitle>Ready to Print ({approvedData?.jobs.length ?? 0})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {(approvedData?.jobs ?? []).length === 0 ? (
              <div className="flex flex-col items-center py-6 text-center text-xs text-[var(--color-text-secondary)]">
                <Inbox className="mb-2 h-6 w-6 opacity-60" />
                No approved jobs waiting to be dispatched.
              </div>
            ) : (
              approvedData!.jobs.map((job) => (
                <div
                  key={job.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[var(--color-border)] bg-[var(--color-bg)] p-4"
                >
                  <div>
                    <p className="font-mono text-sm font-semibold">
                      {job.job_number} · <span className="font-sans">{job.file_name}</span>
                    </p>
                    <p className="text-xs text-[var(--color-text-secondary)]">
                      {job.paper_size} · {job.sheet_count} sheet(s) × {job.copies} copy/copies ·{' '}
                      {job.colour_mode.toUpperCase()}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Select
                      className="w-56"
                      value={selectedPrinterByJob[job.id] || job.selected_printer_id || defaultPrinter?.id || ''}
                      onChange={(e) =>
                        setSelectedPrinterByJob((m) => ({ ...m, [job.id]: e.target.value }))
                      }
                    >
                      {printers.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.connection_type})
                        </option>
                      ))}
                    </Select>
                    <Button onClick={() => handleDispatch(job)}>
                      <Printer className="h-4 w-4" /> Print Now
                    </Button>
                  </div>
                </div>
              ))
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
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 border-b border-[var(--color-border)] bg-[var(--color-surface-subtle)] font-semibold uppercase tracking-wide text-[var(--color-text-secondary)]">
                  <tr>
                    <th className="px-4 py-3">Job</th>
                    <th className="px-4 py-3">Printer</th>
                    <th className="px-4 py-3">Progress</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border)]">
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
                      <tr
                        key={q.id}
                        className="even:bg-[var(--color-surface-subtle)]/40 hover:bg-[var(--color-primary-soft)]/50"
                      >
                        <td className="px-4 py-3">
                          <div className="font-mono font-semibold">{q.print_jobs.job_number}</div>
                          <div className="text-[11px] text-[var(--color-text-secondary)]">
                            {q.print_jobs.file_name}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium">{q.printers?.name}</div>
                          <div className="text-[11px] text-[var(--color-text-secondary)]">
                            {formatDateTime(q.created_at)}
                          </div>
                        </td>
                        <td className="w-40 px-4 py-3">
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
                        </td>
                        <td className="px-4 py-3">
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
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            {q.queue_status !== 'completed' && (
                              <>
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
                            <a
                              href={`/admin/jobs/${q.job_id}`}
                              className="inline-flex items-center gap-1 px-2 text-xs font-semibold text-[var(--color-primary)] hover:underline"
                            >
                              View <ExternalLink className="h-3 w-3" />
                            </a>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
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
