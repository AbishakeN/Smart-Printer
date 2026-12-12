import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Bell,
  Clock,
  Download,
  FileText,
  MessageSquare,
  Printer,
  Trash2,
} from 'lucide-react';
import {
  RETENTION_STATUS_META,
  WHATSAPP_STATUS_META,
  type RetainedDocument,
} from '@smartprint/shared';
import { Button } from '@/components/ui/Button';
import { Badge, Card, CardContent, CardHeader, CardTitle, Input, Skeleton } from '@/components/ui/Primitives';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/useToast';
import { apiFetch, downloadAuthenticatedFile, getStoredGuestSessionId } from '@/lib/api';
import { formatBytes } from '@/lib/utils';

function formatShortDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  } catch {
    return iso.slice(0, 10);
  }
}

export function RetainedDocumentsSection({ shopId = 'zeony-main' }: { shopId?: string }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { toast } = useToast();
  const guestSession = getStoredGuestSessionId();

  const [reprintingId, setReprintingId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [waNumber, setWaNumber] = useState('');
  const [waOptIn, setWaOptIn] = useState(false);
  const [savingWa, setSavingWa] = useState(false);

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['retained-documents', user?.id ?? null, guestSession ?? null],
    queryFn: () => apiFetch<{ documents: RetainedDocument[] }>('/retained-documents'),
    enabled: Boolean(user || guestSession),
  });

  const { data: waPrefs } = useQuery({
    queryKey: ['whatsapp-preferences', user?.id ?? null],
    queryFn: () =>
      apiFetch<{ whatsappNumber: string; whatsappOptIn: boolean }>('/auth/whatsapp-preferences'),
    enabled: Boolean(user),
  });

  useEffect(() => {
    if (!waPrefs) return;
    setWaNumber(waPrefs.whatsappNumber || '');
    setWaOptIn(Boolean(waPrefs.whatsappOptIn));
  }, [waPrefs?.whatsappNumber, waPrefs?.whatsappOptIn]);

  const handleSaveWhatsApp = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingWa(true);
    try {
      await apiFetch('/auth/whatsapp-preferences', {
        method: 'PATCH',
        body: JSON.stringify({
          whatsappNumber: waNumber.trim(),
          whatsappOptIn: waOptIn,
        }),
      });
      toast({
        title: waOptIn ? 'WhatsApp retention alerts enabled' : 'WhatsApp preference saved',
        tone: 'success',
      });
    } catch (err) {
      toast({
        title: 'Failed to update WhatsApp settings',
        description: (err as Error).message,
        tone: 'error',
      });
    } finally {
      setSavingWa(false);
    }
  };

  const handleSaveToFiles = async (doc: RetainedDocument) => {
    if (!doc.reprint_eligible) return;
    setDownloadingId(doc.id);
    try {
      await downloadAuthenticatedFile(
        `/retained-documents/${encodeURIComponent(doc.id)}/download`,
        doc.original_filename
      );
      toast({ title: 'Saved to Files', description: doc.original_filename, tone: 'success' });
    } catch (err) {
      toast({ title: 'Download failed', description: (err as Error).message, tone: 'error' });
    } finally {
      setDownloadingId(null);
    }
  };

  const handleReprint = async (doc: RetainedDocument) => {
    if (!doc.reprint_eligible) return;
    setReprintingId(doc.id);
    try {
      const res = await apiFetch<{ job: { id: string }; shopSlug: string }>(
        `/retained-documents/${doc.id}/reprint`,
        { method: 'POST', body: JSON.stringify({}) }
      );
      toast({
        title: 'Reprint job prepared',
        description: `Reusing "${doc.original_filename}" — complete print settings & submit for approval.`,
        tone: 'success',
      });
      navigate(`/print/shop/${res.shopSlug || shopId}/edit/${res.job.id}`);
    } catch (err) {
      toast({
        title: 'Reprint unavailable',
        description: (err as Error).message,
        tone: 'error',
      });
      await refetch();
    } finally {
      setReprintingId(null);
    }
  };

  const documents = data?.documents ?? [];

  return (
    <div className="space-y-4">
      {/* WhatsApp Notification Opt-In (Signed-in Users) */}
      {user && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <MessageSquare className="h-4 w-4 text-[var(--color-primary)]" />
              WhatsApp 30-Day Reprint & Deletion Alerts
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSaveWhatsApp} className="flex flex-wrap items-center gap-3">
              <div className="min-w-[210px] flex-1">
                <Input
                  type="tel"
                  placeholder="WhatsApp number with country code (e.g. +919876543210)"
                  value={waNumber}
                  onChange={(e) => setWaNumber(e.target.value)}
                />
              </div>
              <label className="flex cursor-pointer items-center gap-2 text-xs font-medium">
                <input
                  type="checkbox"
                  checked={waOptIn}
                  onChange={(e) => setWaOptIn(e.target.checked)}
                  className="h-4 w-4 rounded accent-[var(--color-primary)]"
                />
                <span>Save my WhatsApp number for manual shop reprint & 30-day updates</span>
              </label>
              <Button type="submit" size="sm" variant="outline" disabled={savingWa}>
                <Bell className="h-3.5 w-3.5" />
                {savingWa ? 'Saving...' : 'Save Alert Setting'}
              </Button>
            </form>
          </CardContent>
        </Card>
      )}

      {/* 30-Day Retained Documents List */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base">Retained Documents (30-Day Reprint Vault)</CardTitle>
              <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                Your document will be automatically deleted after 30 days.
              </p>
            </div>
            <Badge tone="info">30-Day Auto Retention</Badge>
          </div>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <Skeleton className="h-28 w-full" />
          ) : documents.length === 0 ? (
            <p className="py-4 text-center text-xs text-[var(--color-text-secondary)]">
              No uploaded documents in your 30-day retention vault yet.
            </p>
          ) : (
            <div className="space-y-3">
              {documents.map((doc) => {
                const statusMeta = RETENTION_STATUS_META[doc.document_status];
                const waMeta = doc.whatsapp_status ? WHATSAPP_STATUS_META[doc.whatsapp_status] : null;
                const rem = doc.remaining_days ?? 0;

                return (
                  <div
                    key={doc.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[var(--color-border)] bg-[var(--color-surface-subtle)]/40 p-3.5"
                  >
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] bg-[var(--color-primary-soft)] text-[var(--color-primary)]">
                        {doc.reprint_eligible ? (
                          <FileText className="h-5 w-5" />
                        ) : (
                          <Trash2 className="h-5 w-5 text-[var(--color-text-secondary)]" />
                        )}
                      </div>
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="truncate text-sm font-semibold">{doc.original_filename}</p>
                          <Badge tone={statusMeta?.tone || 'neutral'}>
                            {statusMeta?.label || doc.document_status}
                          </Badge>
                          {waMeta && doc.whatsapp_status !== 'not_sent' && (
                            <Badge tone={waMeta.tone}>WhatsApp: {waMeta.label}</Badge>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--color-text-secondary)]">
                          <span>Uploaded: {formatShortDate(doc.uploaded_at)}</span>
                          <span>Expiry: {formatShortDate(doc.expires_at)}</span>
                          <span>{formatBytes(doc.file_size_bytes)}</span>
                          {doc.reprint_eligible ? (
                            <span className="inline-flex items-center gap-1 font-semibold text-[var(--color-primary)]">
                              <Clock className="h-3.5 w-3.5" /> {rem} day(s) remaining
                            </span>
                          ) : (
                            <span className="font-medium text-[var(--color-error-text)]">
                              Expired / Deleted — Reprint unavailable
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[var(--color-text-secondary)]">
                          Your document will be automatically deleted after 30 days.
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!doc.reprint_eligible || downloadingId === doc.id}
                        onClick={() => void handleSaveToFiles(doc)}
                      >
                        <Download className="h-3.5 w-3.5" />
                        {downloadingId === doc.id ? 'Saving...' : 'Save to Files'}
                      </Button>
                      <Button
                        size="sm"
                        disabled={!doc.reprint_eligible || reprintingId === doc.id}
                        onClick={() => void handleReprint(doc)}
                      >
                        <Printer className="h-3.5 w-3.5" />
                        {reprintingId === doc.id
                          ? 'Preparing...'
                          : doc.reprint_eligible
                          ? 'Reprint'
                          : 'Expired'}
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
