import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import {
  RETENTION_STATUS_META,
  WHATSAPP_STATUS_META,
  type AdminRetentionStats,
  type DocumentDeletionLog,
  type RetainedDocument,
  type WhatsAppNotification,
} from '@smartprint/shared';
import { AdminLayout } from '@/components/layout/AdminLayout';
import { Button } from '@/components/ui/Button';
import { Badge, Card, CardContent, CardHeader, CardTitle, Input, Select, Skeleton } from '@/components/ui/Primitives';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/useToast';
import { apiFetch } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';

interface AdminRetentionResponse {
  stats: AdminRetentionStats;
  documents: Array<RetainedDocument & { user_name: string }>;
  whatsappLogs: WhatsAppNotification[];
  deletionLogs: DocumentDeletionLog[];
}

export function AdminRetentionPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<'documents' | 'whatsapp' | 'deletions'>('documents');
  const [runningSweep, setRunningSweep] = useState(false);
  const [retryingWa, setRetryingWa] = useState(false);

  // Manual WhatsApp Send modal state
  const [sendModalDoc, setSendModalDoc] = useState<(RetainedDocument & { user_name: string }) | 'standalone' | null>(null);
  const [waNumber, setWaNumber] = useState('');
  const [waRecipient, setWaRecipient] = useState('');
  const [waMessageType, setWaMessageType] = useState<'retention_template' | 'custom_text'>('retention_template');
  const [waCustomMsg, setWaCustomMsg] = useState('');
  const [sendingWa, setSendingWa] = useState(false);

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['admin-retention', user?.shopId ?? null, filter, search],
    queryFn: () => {
      const qs = new URLSearchParams({ filter });
      if (user?.shopId) qs.set('shopId', user.shopId);
      if (search.trim()) qs.set('search', search.trim());
      return apiFetch<AdminRetentionResponse>(`/admin/retention?${qs.toString()}`);
    },
    enabled: Boolean(user),
  });

  const handleRunCleanup = async () => {
    setRunningSweep(true);
    try {
      const res = await apiFetch<{
        deletedDocuments: number;
        failedDeletions: number;
      }>('/admin/retention/run-cleanup', { method: 'POST' });
      toast({
        title: 'Retention cleanup completed',
        description: `Deleted: ${res.deletedDocuments}, Failed: ${res.failedDeletions}`,
        tone: res.failedDeletions > 0 ? 'warning' : 'success',
      });
      await refetch();
    } catch (err) {
      toast({ title: 'Cleanup sweep failed', description: (err as Error).message, tone: 'error' });
    } finally {
      setRunningSweep(false);
    }
  };

  const handleRetryWhatsApp = async () => {
    setRetryingWa(true);
    try {
      const res = await apiFetch<{ attempted: number; succeeded: number }>('/admin/whatsapp/retry', {
        method: 'POST',
      });
      toast({
        title: 'WhatsApp retry complete',
        description: `Attempted: ${res.attempted}, Succeeded: ${res.succeeded}`,
        tone: 'success',
      });
      await refetch();
    } catch (err) {
      toast({ title: 'Retry failed', description: (err as Error).message, tone: 'error' });
    } finally {
      setRetryingWa(false);
    }
  };

  const openSendForDoc = (doc: RetainedDocument & { user_name: string }) => {
    const uploadStr = new Date(doc.uploaded_at).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
    const expiryStr = new Date(doc.expires_at).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
    setSendModalDoc(doc);
    setWaRecipient(doc.user_name || 'Customer');
    setWaNumber(doc.user_whatsapp_number || '');
    setWaMessageType('retention_template');
    setWaCustomMsg(
      `Hello ${doc.user_name || 'Customer'},\n\nYour document "${doc.original_filename}" has been uploaded to Express Print (Uploaded: ${uploadStr}, Expiry: ${expiryStr}). You can reprint it within 30 days without uploading again.\n\nThank you for using Express Print!`
    );
  };

  const openStandaloneSend = () => {
    setSendModalDoc('standalone');
    setWaRecipient('Customer');
    setWaNumber('');
    setWaMessageType('custom_text');
    setWaCustomMsg('Hello, your Express Print document is ready. You can reprint retained files within 30 days.');
  };

  const handleManualSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sendModalDoc) return;
    setSendingWa(true);
    try {
      const endpoint =
        sendModalDoc === 'standalone'
          ? '/admin/whatsapp/send'
          : `/admin/retention/${sendModalDoc.id}/send-whatsapp`;

      const res = await apiFetch<{
        duplicate: boolean;
        notification: { delivery_status: string; error_message?: string | null };
      }>(endpoint, {
        method: 'POST',
        body: JSON.stringify({
          whatsappNumber: waNumber.trim(),
          recipientName: waRecipient.trim() || 'Customer',
          messageType: waMessageType,
          customMessage: waMessageType === 'custom_text' ? waCustomMsg.trim() : undefined,
        }),
      });

      if (res.notification?.delivery_status === 'failed') {
        toast({
          title: 'WhatsApp API send failed',
          description: res.notification.error_message || 'Check Meta WhatsApp credentials or use Open in WhatsApp Web.',
          tone: 'warning',
        });
      } else {
        toast({
          title: res.duplicate ? 'Already sent to this number' : 'WhatsApp message sent',
          tone: 'success',
        });
        setSendModalDoc(null);
      }
      await refetch();
    } catch (err) {
      toast({
        title: 'Failed to send WhatsApp message',
        description: (err as Error).message,
        tone: 'error',
      });
    } finally {
      setSendingWa(false);
    }
  };

  const stats = data?.stats;
  const documents = data?.documents ?? [];
  const whatsappLogs = data?.whatsappLogs ?? [];
  const deletionLogs = data?.deletionLogs ?? [];

  return (
    <AdminLayout pageTitle="30-Day Retention & WhatsApp">
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">
              30-Day Document Retention & WhatsApp Notifications
            </h1>
            <p className="text-xs text-[var(--color-text-secondary)]">
              Automated 30-day storage purge logs, reprint eligibility, and official Meta WhatsApp delivery history.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={openStandaloneSend}>
              <Send className="h-4 w-4" /> Manual WhatsApp Message
            </Button>
            <Button variant="outline" size="sm" onClick={() => void handleRetryWhatsApp()} disabled={retryingWa}>
              <MessageSquare className="h-4 w-4" />
              {retryingWa ? 'Retrying...' : 'Retry Failed WhatsApp'}
            </Button>
            <Button size="sm" onClick={() => void handleRunCleanup()} disabled={runningSweep}>
              <RefreshCw className={`h-4 w-4 ${runningSweep ? 'animate-spin' : ''}`} />
              {runningSweep ? 'Sweeping...' : 'Run Retention Cleanup Now'}
            </Button>
          </div>
        </div>

        {/* 7 Required Stat Cards */}
        {isLoading ? (
          <Skeleton className="h-36 w-full" />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard icon={FileText} label="Total Retained Documents" value={stats?.totalRetainedDocuments ?? 0} />
            <StatCard icon={Clock} label="Expiring Within 7 Days" value={stats?.expiringWithin7Days ?? 0} />
            <StatCard icon={AlertTriangle} label="Expired Documents" value={stats?.expiredDocuments ?? 0} />
            <StatCard icon={Trash2} label="Successfully Deleted" value={stats?.successfullyDeletedDocuments ?? 0} />
            <StatCard icon={XCircle} label="Failed Deletion Attempts" value={stats?.failedDeletionAttempts ?? 0} />
            <StatCard icon={CheckCircle2} label="WhatsApp Messages Sent" value={stats?.whatsappMessagesSent ?? 0} />
            <StatCard icon={XCircle} label="WhatsApp Delivery Failures" value={stats?.whatsappDeliveryFailures ?? 0} />
          </div>
        )}

        {/* Filters & Tabs */}
        <Card>
          <CardContent className="flex flex-wrap items-center gap-3 p-4">
            <div className="relative min-w-[220px] flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-text-secondary)]" />
              <Input
                className="pl-9"
                placeholder="Search by username or document name..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <div className="w-44">
              <Select value={filter} onChange={(e) => setFilter(e.target.value)}>
                <option value="all">All Records</option>
                <option value="active">Active (Retained)</option>
                <option value="expiring">Expiring (&lt;= 7 Days)</option>
                <option value="expired">Expired</option>
                <option value="deleted">Deleted</option>
                <option value="failed">Failed Deletion</option>
              </Select>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Button
                size="sm"
                variant={tab === 'documents' ? 'primary' : 'outline'}
                onClick={() => setTab('documents')}
              >
                Documents ({documents.length})
              </Button>
              <Button
                size="sm"
                variant={tab === 'whatsapp' ? 'primary' : 'outline'}
                onClick={() => setTab('whatsapp')}
              >
                WhatsApp Log ({whatsappLogs.length})
              </Button>
              <Button
                size="sm"
                variant={tab === 'deletions' ? 'primary' : 'outline'}
                onClick={() => setTab('deletions')}
              >
                Deletion Audit ({deletionLogs.length})
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Data Tables */}
        <Card>
          <CardContent className="p-0 overflow-x-auto">
            {tab === 'documents' && (
              <table className="w-full min-w-[820px] text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--color-border)] bg-[var(--color-surface-subtle)] text-[var(--color-text-secondary)]">
                    <th className="px-4 py-3 font-semibold">Username</th>
                    <th className="px-4 py-3 font-semibold">Document Name</th>
                    <th className="px-4 py-3 font-semibold">Upload Date</th>
                    <th className="px-4 py-3 font-semibold">Expiry Date</th>
                    <th className="px-4 py-3 font-semibold">Remaining Days</th>
                    <th className="px-4 py-3 font-semibold">Deletion Status</th>
                    <th className="px-4 py-3 font-semibold">WhatsApp Status</th>
                    <th className="px-4 py-3 font-semibold text-right">Send Message</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border)]">
                  {documents.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-[var(--color-text-secondary)]">
                        No retained document records match the selected filter.
                      </td>
                    </tr>
                  ) : (
                    documents.map((d) => {
                      const delMeta = RETENTION_STATUS_META[d.document_status];
                      const waMeta = WHATSAPP_STATUS_META[d.whatsapp_status ?? 'not_sent'];
                      return (
                        <tr key={d.id} className="hover:bg-[var(--color-surface-subtle)]/40">
                          <td className="px-4 py-3 font-semibold">{d.user_name}</td>
                          <td className="px-4 py-3">{d.original_filename}</td>
                          <td className="px-4 py-3">{formatDateTime(d.uploaded_at)}</td>
                          <td className="px-4 py-3">{formatDateTime(d.expires_at)}</td>
                          <td className="px-4 py-3 font-semibold">
                            {d.document_status === 'active' ? `${d.remaining_days ?? 0} day(s)` : '0 days'}
                          </td>
                          <td className="px-4 py-3">
                            <Badge tone={delMeta?.tone || 'neutral'}>
                              {delMeta?.label || d.document_status}
                            </Badge>
                          </td>
                          <td className="px-4 py-3">
                            <Badge tone={waMeta?.tone || 'neutral'}>
                              {waMeta?.label || d.whatsapp_status}
                            </Badge>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => openSendForDoc(d)}
                            >
                              <Send className="h-3.5 w-3.5" />
                              {d.whatsapp_status === 'not_sent' ? 'Send' : 'Resend'}
                            </Button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            )}

            {tab === 'whatsapp' && (
              <table className="w-full min-w-[840px] text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--color-border)] bg-[var(--color-surface-subtle)] text-[var(--color-text-secondary)]">
                    <th className="px-4 py-3 font-semibold">Timestamp</th>
                    <th className="px-4 py-3 font-semibold">Recipient</th>
                    <th className="px-4 py-3 font-semibold">WhatsApp Number</th>
                    <th className="px-4 py-3 font-semibold">Template</th>
                    <th className="px-4 py-3 font-semibold">Meta Message ID</th>
                    <th className="px-4 py-3 font-semibold">Delivery Status</th>
                    <th className="px-4 py-3 font-semibold">Retries / Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border)]">
                  {whatsappLogs.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-[var(--color-text-secondary)]">
                        No WhatsApp notification records yet.
                      </td>
                    </tr>
                  ) : (
                    whatsappLogs.map((w) => {
                      const waMeta = WHATSAPP_STATUS_META[w.delivery_status];
                      return (
                        <tr key={w.id}>
                          <td className="px-4 py-3">{formatDateTime(w.created_at)}</td>
                          <td className="px-4 py-3 font-semibold">{w.recipient_name}</td>
                          <td className="px-4 py-3 font-mono text-[11px]">{w.whatsapp_number}</td>
                          <td className="px-4 py-3 font-mono text-[11px]">{w.template_name}</td>
                          <td className="px-4 py-3 font-mono text-[11px]">{w.meta_message_id || '-'}</td>
                          <td className="px-4 py-3">
                            <Badge tone={waMeta?.tone || 'neutral'}>{waMeta?.label || w.delivery_status}</Badge>
                          </td>
                          <td className="px-4 py-3 text-[var(--color-text-secondary)]">
                            {w.retry_count > 0 ? `Retries: ${w.retry_count}. ` : ''}
                            {w.error_message || '-'}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            )}

            {tab === 'deletions' && (
              <table className="w-full min-w-[760px] text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--color-border)] bg-[var(--color-surface-subtle)] text-[var(--color-text-secondary)]">
                    <th className="px-4 py-3 font-semibold">Timestamp</th>
                    <th className="px-4 py-3 font-semibold">Document</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 font-semibold">Attempt #</th>
                    <th className="px-4 py-3 font-semibold">Triggered By</th>
                    <th className="px-4 py-3 font-semibold">Error / Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border)]">
                  {deletionLogs.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-[var(--color-text-secondary)]">
                        No deletion audit logs yet.
                      </td>
                    </tr>
                  ) : (
                    deletionLogs.map((l) => (
                      <tr key={l.id}>
                        <td className="px-4 py-3">{formatDateTime(l.created_at)}</td>
                        <td className="px-4 py-3 font-semibold">{l.original_filename}</td>
                        <td className="px-4 py-3">
                          <Badge tone={l.status === 'deleted' ? 'success' : l.status === 'failed' ? 'danger' : 'neutral'}>
                            {l.status}
                          </Badge>
                        </td>
                        <td className="px-4 py-3">{l.attempt_number}</td>
                        <td className="px-4 py-3">{l.triggered_by}</td>
                        <td className="px-4 py-3 text-[var(--color-text-secondary)]">
                          {l.error_message || `${l.deleted_paths?.length ?? 0} file(s) purged`}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Manual WhatsApp Send Modal */}
      {sendModalDoc && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4">
          <Card className="w-full max-w-lg">
            <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
              <div>
                <CardTitle className="flex items-center gap-2 text-base">
                  <MessageSquare className="h-4 w-4 text-[var(--color-primary)]" />
                  Send WhatsApp Message
                </CardTitle>
                <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                  {sendModalDoc === 'standalone'
                    ? 'Send a manual WhatsApp message to any customer number.'
                    : `Document: ${sendModalDoc.original_filename}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSendModalDoc(null)}
                className="rounded-lg p-1 text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-subtle)]"
              >
                <X className="h-4 w-4" />
              </button>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleManualSend} className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold">Recipient Name</label>
                    <Input
                      required
                      value={waRecipient}
                      onChange={(e) => setWaRecipient(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold">WhatsApp Number</label>
                    <Input
                      type="tel"
                      required
                      placeholder="+919876543210"
                      value={waNumber}
                      onChange={(e) => setWaNumber(e.target.value)}
                    />
                  </div>
                </div>

                {sendModalDoc !== 'standalone' && (
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold">Message Type</label>
                    <Select
                      value={waMessageType}
                      onChange={(e) =>
                        setWaMessageType(e.target.value as 'retention_template' | 'custom_text')
                      }
                    >
                      <option value="retention_template">Official 30-Day Retention Template (Meta)</option>
                      <option value="custom_text">Custom Manual Text Message</option>
                    </Select>
                  </div>
                )}

                <div>
                  <label className="mb-1.5 block text-xs font-semibold">
                    {waMessageType === 'retention_template' ? 'Template Preview' : 'Message Text'}
                  </label>
                  <textarea
                    rows={5}
                    readOnly={waMessageType === 'retention_template'}
                    value={waCustomMsg}
                    onChange={(e) => setWaCustomMsg(e.target.value)}
                    className="w-full rounded-[10px] border border-[var(--color-border)] bg-[var(--color-surface)] p-3 text-xs leading-relaxed text-[var(--color-text-primary)] focus:border-[var(--color-primary)] focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  {waNumber.replace(/\D/g, '').length >= 10 ? (
                    <a
                      href={`https://wa.me/${waNumber.replace(/\D/g, '')}?text=${encodeURIComponent(waCustomMsg)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--color-primary)] hover:underline"
                    >
                      <ExternalLink className="h-3.5 w-3.5" /> Open in WhatsApp Web
                    </a>
                  ) : (
                    <span />
                  )}
                  <div className="flex gap-2">
                    <Button type="button" variant="ghost" onClick={() => setSendModalDoc(null)} disabled={sendingWa}>
                      Cancel
                    </Button>
                    <Button type="submit" disabled={sendingWa}>
                      <Send className="h-3.5 w-3.5" />
                      {sendingWa ? 'Sending...' : 'Send'}
                    </Button>
                  </div>
                </div>
              </form>
            </CardContent>
          </Card>
        </div>
      )}
    </AdminLayout>
  );
}

function StatCard({
  icon: Icon,
  label,
  value,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: number;
}) {
  return (
    <Card>
      <CardContent className="flex items-center gap-3 p-4">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] bg-[var(--color-primary-soft)] text-[var(--color-primary)]">
          <Icon className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <p className="truncate text-[11px] font-medium text-[var(--color-text-secondary)]">{label}</p>
          <p className="text-xl font-bold tracking-tight">{value}</p>
        </div>
      </CardContent>
    </Card>
  );
}
