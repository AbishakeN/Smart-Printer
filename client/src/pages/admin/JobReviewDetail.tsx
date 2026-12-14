import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft,
  CheckCircle2,
  XCircle,
  MessageSquareWarning,
  Printer,
  Save,
} from 'lucide-react';
import {
  DEFAULT_PRINT_SETTINGS,
  JOB_STATUS_META,
  computeSmartLayout,
  type EditSettings,
  type LayoutSettings,
  type PrintApproval,
  type PrintJob,
  type PrintJobFile,
  type PrintJobHistoryEntry,
  type PrintSettings,
  type Printer as PrinterType,
} from '@smartprint/shared';
import { AdminLayout } from '@/components/layout/AdminLayout';
import { QuickReviewModal } from '@/components/admin/QuickReviewModal';
import { DocumentEditor } from '@/components/editor/DocumentEditor';
import { SheetLayoutEditor } from '@/components/editor/SheetLayoutEditor';
import { PrintPreviewPanel } from '@/components/editor/PrintPreviewModal';
import { PrintConfigPanel } from '@/components/customer/PrintConfigPanel';
import { Button } from '@/components/ui/Button';
import { Badge, Card, CardContent, CardHeader, CardTitle, Input, Select, Skeleton } from '@/components/ui/Primitives';
import { ResilientImage } from '@/components/ui/ResilientImage';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/useToast';
import { submitAdminApproval } from '@/lib/adminReview';
import { apiFetch } from '@/lib/api';
import { triggerDirectPrint } from '@/lib/printDispatch';
import { formatDateTime, isImageFile } from '@/lib/utils';

export function JobReviewDetail() {
  const { jobId = '' } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const { toast } = useToast();

  const [tab, setTab] = useState<'layout' | 'editor' | 'settings' | 'files' | 'history'>('layout');
  const [printSettings, setPrintSettings] = useState<PrintSettings>(DEFAULT_PRINT_SETTINGS);
  const [layoutSettings, setLayoutSettings] = useState<LayoutSettings | null>(null);
  const [activeFileId, setActiveFileId] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [selectedPrinterId, setSelectedPrinterId] = useState('');
  const [hasPendingEdits, setHasPendingEdits] = useState(false);
  const [reviewModalMode, setReviewModalMode] = useState<'rejected' | 'changes_requested' | null>(null);
  const [busy, setBusy] = useState(false);

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['job', jobId],
    queryFn: () =>
      apiFetch<{
        job: PrintJob;
        files: PrintJobFile[];
        history: PrintJobHistoryEntry[];
        approvals: PrintApproval[];
      }>(`/jobs/${jobId}`),
    enabled: Boolean(jobId),
  });

  const { data: printersData } = useQuery({
    queryKey: ['printers', data?.job?.shop_id],
    queryFn: () => apiFetch<{ printers: PrinterType[] }>(`/printers/${data!.job.shop_id}`),
    enabled: Boolean(data?.job?.shop_id),
  });

  useEffect(() => {
    if (!data?.job) return;
    setPrintSettings({ ...DEFAULT_PRINT_SETTINGS, ...data.job.print_settings });
    setLayoutSettings(data.job.layout_settings);
    setHasPendingEdits(false);
    if (!activeFileId) {
      const img = data.files.find((f) => isImageFile(f));
      setActiveFileId(img?.id ?? data.files[0]?.id ?? null);
    }
    if (data.job.status === 'pending_review') {
      apiFetch(`/jobs/${data.job.id}/start-review`, { method: 'POST' }).catch(() => {});
    }
  }, [data?.job?.id]);

  useEffect(() => {
    const list = printersData?.printers ?? [];
    if (!selectedPrinterId && list.length > 0) {
      const def = list.find((p) => p.id === data?.job?.selected_printer_id) ?? list.find((p) => p.is_default) ?? list[0];
      setSelectedPrinterId(def.id);
    }
  }, [printersData?.printers, data?.job?.selected_printer_id]);

  if (isLoading || !data || !layoutSettings) {
    return (
      <AdminLayout>
        <Skeleton className="h-96 w-full" />
      </AdminLayout>
    );
  }

  const { job, files, history, approvals } = data;
  const printers = printersData?.printers ?? [];
  const editingFile = files.find((f) => f.id === activeFileId) ?? files[0];
  const canApprove = user?.role === 'super_admin' || user?.role === 'admin';

  const saveAdminAdjustments = async (nextSettings = printSettings, nextLayout = layoutSettings) => {
    setBusy(true);
    try {
      await apiFetch(`/jobs/${job.id}/config`, {
        method: 'PATCH',
        body: JSON.stringify({
          printSettings: nextSettings,
          layoutSettings: nextLayout,
        }),
      });
      await refetch();
      setHasPendingEdits(false);
      toast({ title: 'Admin layout & print settings saved', tone: 'success' });
    } catch (err) {
      toast({ title: 'Save failed', description: (err as Error).message, tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveFileEdits = async (editSettings: EditSettings, renderedBlob: Blob) => {
    if (!editingFile) return;
    setBusy(true);
    try {
      const form = new FormData();
      form.append('editSettings', JSON.stringify(editSettings));
      form.append('editedImage', renderedBlob, 'admin-edited.png');
      await apiFetch(`/jobs/${job.id}/files/${editingFile.id}/edit`, {
        method: 'PATCH',
        body: form,
      });
      await refetch();
      toast({ title: 'Edited document saved', tone: 'success' });
    } catch (err) {
      toast({ title: 'Failed to save edit', description: (err as Error).message, tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const syncPendingEditsIfNeeded = async () => {
    if (!hasPendingEdits) return;
    await apiFetch(`/jobs/${job.id}/config`, {
      method: 'PATCH',
      body: JSON.stringify({
        printSettings,
        layoutSettings,
      }),
    });
    setHasPendingEdits(false);
  };

  const handleQuickApproveAndPrint = async () => {
    const chosen = printers.find(
      (p) => p.id === selectedPrinterId && p.status === 'online' && p.connection_type !== 'virtual_pdf'
    ) ?? printers.find((p) => p.is_default && p.status === 'online' && p.connection_type !== 'virtual_pdf');
    if (!chosen) {
      toast({
        title: 'No printer connected',
        description: 'Connect a Bluetooth, Wi-Fi, or USB printer first.',
        tone: 'warning',
      });
      navigate('/admin/printers');
      return;
    }
    setBusy(true);
    try {
      await syncPendingEditsIfNeeded();
      await submitAdminApproval({
        jobId: job.id,
        shopId: job.shop_id,
        printerId: chosen.id,
        notes: notes.trim() || undefined,
        copies: printSettings.copies,
        duplex: Boolean(printSettings.duplex),
        jobNumber: job.job_number,
      });
      toast({ title: `Approved & sent to ${chosen.name}!`, tone: 'success' });
      navigate(`/admin/queue?dispatched=${job.id}`);
    } catch (err) {
      toast({ title: 'Approve & Print failed', description: (err as Error).message, tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const executeReviewDecision = async (
    decision: 'approved' | 'rejected' | 'changes_requested',
    decisionNotes?: string
  ) => {
    setBusy(true);
    try {
      await syncPendingEditsIfNeeded();
      await apiFetch(`/jobs/${job.id}/review`, {
        method: 'POST',
        body: JSON.stringify({ decision, notes: decisionNotes?.trim() || undefined }),
      });
      toast({
        title:
          decision === 'approved'
            ? 'Job Approved for Printing'
            : decision === 'rejected'
            ? 'Job Rejected'
            : 'Changes Requested from Customer',
        tone: decision === 'approved' ? 'success' : 'warning',
      });
      setReviewModalMode(null);
      if (decision === 'approved') {
        navigate(`/admin/queue?approved=${job.id}`);
        return;
      }
      await refetch();
    } catch (err) {
      toast({ title: 'Review action failed', description: (err as Error).message, tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const handleReviewDecision = (decision: 'approved' | 'rejected' | 'changes_requested') => {
    if ((decision === 'rejected' || decision === 'changes_requested') && !notes.trim()) {
      setReviewModalMode(decision);
      return;
    }
    void executeReviewDecision(decision, notes);
  };

  const handleDispatchPrint = async () => {
    const chosen = printers.find(
      (p) => p.id === selectedPrinterId && p.status === 'online' && p.connection_type !== 'virtual_pdf'
    ) ?? printers.find((p) => p.is_default && p.status === 'online' && p.connection_type !== 'virtual_pdf');
    if (!chosen) {
      toast({
        title: 'No printer connected',
        description: 'Connect a Bluetooth, Wi-Fi, or USB printer first.',
        tone: 'warning',
      });
      navigate('/admin/printers');
      return;
    }
    setBusy(true);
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
          body: JSON.stringify({ printerId: chosen.id }),
        }
      );
      if (res.mode !== 'local_agent' && (res.printablePdfUrl || res.deliveredByServer)) {
        await triggerDirectPrint(res.printablePdfUrl || '', {
          shopId: job.shop_id,
          printerName: res.printer?.name,
          systemPrinterName: res.printer?.system_printer_name,
          connectionType: res.printer?.connection_type || res.mode,
          deliveredByServer: res.deliveredByServer,
          escPosTicketBase64: res.escPosTicketBase64,
          copies: printSettings.copies,
          duplex: Boolean(printSettings.duplex),
          jobNumber: job.job_number,
        });
      }
      toast({ title: `Sent directly to ${chosen.name}!`, tone: 'success' });
      navigate(`/admin/queue?dispatched=${job.id}`);
    } catch (err) {
      toast({ title: 'Print failed', description: (err as Error).message, tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <AdminLayout>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link to="/admin/pending">
              <Button variant="outline" size="icon">
                <ArrowLeft className="h-4 w-4" />
              </Button>
            </Link>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="font-mono text-2xl font-semibold">
                  {job.job_number}
                </h1>
                <Badge tone={JOB_STATUS_META[job.status]?.tone || 'neutral'}>
                  {JOB_STATUS_META[job.status]?.label || job.status}
                </Badge>
              </div>
              <p className="text-xs text-[var(--color-text-secondary)]">
                {job.customer_name || 'QR Guest'} · {job.service_type.replace(/_/g, ' ')} · Version {job.current_version}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {job.status === 'approved' && (user?.canPrintApproved || canApprove) && (
              <Button variant="success" disabled={busy || !selectedPrinterId} onClick={handleDispatchPrint}>
                <Printer className="h-4 w-4" /> Print Now
              </Button>
            )}
            {canApprove && (
              <>
                {job.status !== 'approved' && (
                  <Button
                    variant="success"
                    disabled={busy || !selectedPrinterId}
                    onClick={() => void handleQuickApproveAndPrint()}
                  >
                    <Printer className="h-4 w-4" /> Approve & Print
                  </Button>
                )}
                <Button
                  variant={job.status === 'approved' ? 'outline' : 'primary'}
                  disabled={busy}
                  onClick={() => handleReviewDecision('approved')}
                >
                  <CheckCircle2 className="h-4 w-4" /> {job.status === 'approved' ? 'Re-Approve' : 'Approve Only'}
                </Button>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => handleReviewDecision('changes_requested')}
                >
                  <MessageSquareWarning className="h-4 w-4" /> Request Changes
                </Button>
                <Button
                  variant="danger"
                  disabled={busy}
                  onClick={() => handleReviewDecision('rejected')}
                >
                  <XCircle className="h-4 w-4" /> Reject
                </Button>
              </>
            )}
          </div>
        </div>

        {/* Streamlined Printer & Optional Note Bar */}
        <Card className={job.status === 'approved' ? 'border-[var(--color-success)] bg-[var(--color-success-soft)]/35' : ''}>
          <CardContent className="grid gap-4 p-4 sm:grid-cols-2 lg:items-end">
            <div>
              <label className="mb-1.5 block text-xs font-semibold">
                Target Printer {job.status === 'approved' ? '(Approved & Ready)' : '(Used for Approve & Print)'}
              </label>
              <Select
                value={selectedPrinterId}
                onChange={(e) => setSelectedPrinterId(e.target.value)}
              >
                {printers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.connection_type})
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold">
                Customer Note (Optional for Approve · Quick reasons popup if empty on Reject)
              </label>
              <Input
                placeholder="Optional note for customer..."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
            {job.customer_note && (
              <p className="text-xs text-[var(--color-text-secondary)] sm:col-span-2">
                <strong className="text-[var(--color-text-primary)]">Customer Note:</strong> {job.customer_note}
              </p>
            )}
          </CardContent>
        </Card>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap gap-1.5 rounded-[14px] border border-[var(--color-border)] bg-[var(--color-surface)] p-2">
          {[
            { id: 'layout', label: 'Sheet Layout & Preview' },
            { id: 'editor', label: 'Document Image Editor' },
            { id: 'settings', label: 'Print Settings' },
            { id: 'files', label: `Original vs Processed (${files.length})` },
            { id: 'history', label: 'Timeline & Approvals' },
          ].map((t) => (
            <Button
              key={t.id}
              variant={tab === t.id ? 'primary' : 'ghost'}
              size="sm"
              onClick={() => setTab(t.id as typeof tab)}
            >
              {t.label}
            </Button>
          ))}
        </div>

        {tab === 'layout' && (
          <div className="space-y-4">
            <div className="flex justify-end">
              <Button variant="secondary" size="sm" onClick={() => saveAdminAdjustments()} disabled={busy}>
                <Save className="h-4 w-4" /> Save Layout Changes
              </Button>
            </div>
            <SheetLayoutEditor
              layout={layoutSettings}
              files={files}
              onChange={(next) => {
                setLayoutSettings(next);
                setHasPendingEdits(true);
              }}
              onAutoArrange={() => {
                const specs = files.flatMap((f) =>
                  Array.from({ length: Math.max(1, f.page_count) }, (_, i) => ({
                    fileId: f.id,
                    pageNumber: i + 1,
                    widthPx: f.edit_settings?.naturalWidthPx || 1200,
                    heightPx: f.edit_settings?.naturalHeightPx || (f.side !== 'single' ? 756 : 1600),
                    side: f.side,
                  }))
                );
                setLayoutSettings(computeSmartLayout(specs, printSettings, job.service_type));
                setHasPendingEdits(true);
              }}
            />
            <PrintPreviewPanel
              files={files}
              printSettings={printSettings}
              layoutSettings={layoutSettings}
              selectedPrinter={printers.find((p) => p.id === selectedPrinterId)}
              onGenerateServerPdf={async () => {
                const res = await apiFetch<{ signedUrl: string | null }>(`/jobs/${job.id}/preview-pdf`);
                return res.signedUrl;
              }}
            />
          </div>
        )}

        {tab === 'editor' && editingFile && (
          <div className="space-y-3">
            {files.length > 1 && (
              <div className="flex flex-wrap gap-2">
                {files.map((f) => (
                  <Button
                    key={f.id}
                    size="sm"
                    variant={editingFile.id === f.id ? 'primary' : 'outline'}
                    onClick={() => setActiveFileId(f.id)}
                  >
                    {f.file_name} ({f.side})
                  </Button>
                ))}
              </div>
            )}
            {isImageFile(editingFile) && (editingFile.signed_original_url || editingFile.signed_processed_url) ? (
              <DocumentEditor
                key={editingFile.id}
                originalUrl={editingFile.signed_original_url || editingFile.signed_processed_url || ''}
                fallbackUrl={editingFile.signed_processed_url || editingFile.signed_original_url || null}
                initialSettings={editingFile.edit_settings}
                onSave={handleSaveFileEdits}
                saving={busy}
              />
            ) : (
              <Card>
                <CardContent className="space-y-3 p-5">
                  <p className="text-xs text-[var(--color-text-secondary)]">
                    This file is a PDF document. Use <strong className="text-[var(--color-text-primary)]">Sheet Layout & Preview</strong> or{' '}
                    <strong className="text-[var(--color-text-primary)]">Print Settings</strong> to adjust scaling, margins, page range, N-up, and orientation.
                  </p>
                  {editingFile.signed_processed_url && (
                    <iframe
                      src={editingFile.signed_processed_url}
                      title={editingFile.file_name}
                      className="h-[520px] w-full rounded-[12px] border border-[var(--color-border)]"
                    />
                  )}
                </CardContent>
              </Card>
            )}
          </div>
        )}

        {tab === 'settings' && (
          <div className="space-y-4">
            <PrintConfigPanel
              settings={printSettings}
              printers={printers}
              onChange={(next) => {
                setPrintSettings(next);
                const specs = files.flatMap((f) =>
                  Array.from({ length: Math.max(1, f.page_count) }, (_, i) => ({
                    fileId: f.id,
                    pageNumber: i + 1,
                    widthPx: f.edit_settings?.naturalWidthPx || 1200,
                    heightPx: f.edit_settings?.naturalHeightPx || (f.side !== 'single' ? 756 : 1600),
                    side: f.side,
                  }))
                );
                setLayoutSettings(computeSmartLayout(specs, next, job.service_type));
                setHasPendingEdits(true);
              }}
            />
            <div className="flex justify-end">
              <Button onClick={() => saveAdminAdjustments()} disabled={busy}>
                <Save className="h-4 w-4" /> Save Updated Print Configuration
              </Button>
            </div>
          </div>
        )}

        {tab === 'files' && (
          <div className="grid gap-4 sm:grid-cols-2">
            {files.map((f) => (
              <Card key={f.id}>
                <CardHeader>
                  <CardTitle className="text-sm">{f.file_name}</CardTitle>
                </CardHeader>
                <CardContent className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <p className="mb-1 text-xs font-semibold text-[var(--color-text-secondary)]">Original Upload</p>
                    {isImageFile(f) && (f.signed_original_url || f.signed_processed_url) ? (
                      <ResilientImage
                        src={f.signed_original_url}
                        fallbackSrc={f.signed_processed_url}
                        alt="Original"
                        className="max-h-56 rounded-[10px] border border-[var(--color-border)]"
                      />
                    ) : (
                      <a
                        href={f.signed_original_url || '#'}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs font-semibold text-[var(--color-primary)] underline"
                      >
                        Open Original File
                      </a>
                    )}
                  </div>
                  <div>
                    <p className="mb-1 text-xs font-semibold text-[var(--color-text-secondary)]">Processed Version</p>
                    {isImageFile(f) && (f.signed_processed_url || f.signed_original_url) ? (
                      <ResilientImage
                        src={f.signed_processed_url}
                        fallbackSrc={f.signed_original_url}
                        alt="Processed"
                        className="max-h-56 rounded-[10px] border border-[var(--color-border)]"
                      />
                    ) : (
                      <a
                        href={f.signed_processed_url || '#'}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs font-semibold text-[var(--color-primary)] underline"
                      >
                        Open Processed PDF
                      </a>
                    )}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}

        {tab === 'history' && (
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Job Status History</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                {history.map((h) => (
                  <div key={h.id} className="border-l-2 border-[var(--color-primary)] pl-3">
                    <p className="font-semibold">
                      {h.previous_status ? `${h.previous_status} → ` : ''}
                      {h.new_status}
                    </p>
                    <p className="text-[var(--color-text-secondary)]">{h.notes}</p>
                    <p className="text-[11px] text-[var(--color-text-secondary)]">
                      {h.actor_role} · {formatDateTime(h.created_at)}
                    </p>
                  </div>
                ))}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Approval Records</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                {approvals.length === 0 ? (
                  <p className="text-[var(--color-text-secondary)]">No approval decisions recorded yet.</p>
                ) : (
                  approvals.map((a) => (
                    <div key={a.id} className="rounded-[12px] border border-[var(--color-border)] p-3">
                      <div className="flex justify-between">
                        <Badge tone={a.approval_status === 'approved' ? 'success' : 'warning'}>
                          {a.approval_status.toUpperCase()} (v{a.approved_version})
                        </Badge>
                        <span className="text-[var(--color-text-secondary)]">{formatDateTime(a.approved_at)}</span>
                      </div>
                      {a.notes && <p className="mt-1.5">{a.notes}</p>}
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>
        )}
      </div>

      <QuickReviewModal
        open={Boolean(reviewModalMode)}
        mode={reviewModalMode || 'rejected'}
        jobNumber={job.job_number}
        initialNote={notes}
        busy={busy}
        onClose={() => setReviewModalMode(null)}
        onConfirm={async (modalNote) => {
          setNotes(modalNote);
          if (reviewModalMode) {
            await executeReviewDecision(reviewModalMode, modalNote);
          }
        }}
      />
    </AdminLayout>
  );
}
