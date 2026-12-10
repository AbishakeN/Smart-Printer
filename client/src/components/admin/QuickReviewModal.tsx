import React, { useEffect, useState } from 'react';
import { X, MessageSquareWarning, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle, Input } from '@/components/ui/Primitives';
import { QUICK_REVIEW_REASONS } from '@/lib/adminReview';

interface QuickReviewModalProps {
  open: boolean;
  mode: 'rejected' | 'changes_requested';
  jobNumber: string;
  initialNote?: string;
  busy?: boolean;
  onClose: () => void;
  onConfirm: (note: string) => void | Promise<void>;
}

export function QuickReviewModal({
  open,
  mode,
  jobNumber,
  initialNote = '',
  busy = false,
  onClose,
  onConfirm,
}: QuickReviewModalProps) {
  const [note, setNote] = useState(initialNote);

  useEffect(() => {
    if (open) {
      setNote(initialNote || QUICK_REVIEW_REASONS[0]);
    }
  }, [open, initialNote]);

  if (!open) return null;

  const isReject = mode === 'rejected';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!note.trim()) return;
    await onConfirm(note.trim());
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs">
      <Card className="w-full max-w-md overflow-hidden">
        <div
          className={`h-1.5 w-full ${
            isReject ? 'bg-[var(--color-error)]' : 'bg-[var(--color-warning)]'
          }`}
        />
        <CardHeader className="flex flex-row items-center justify-between pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            {isReject ? (
              <XCircle className="h-4 w-4 text-[var(--color-error)]" />
            ) : (
              <MessageSquareWarning className="h-4 w-4 text-[var(--color-warning)]" />
            )}
            {isReject ? `Reject ${jobNumber}` : `Request Changes — ${jobNumber}`}
          </CardTitle>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-subtle)]"
          >
            <X className="h-4 w-4" />
          </button>
        </CardHeader>

        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-[var(--color-text-secondary)]">
                Quick Reason (1-Click Select)
              </p>
              <div className="flex flex-wrap gap-1.5">
                {QUICK_REVIEW_REASONS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setNote(preset)}
                    className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                      note === preset
                        ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)] text-[var(--color-primary)]'
                        : 'border-[var(--color-border)] bg-[var(--color-surface-subtle)] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold">Reason Sent to Customer</label>
              <Input
                required
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Explain what needs to be fixed..."
              />
            </div>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={busy}>
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                variant={isReject ? 'danger' : 'primary'}
                disabled={busy || !note.trim()}
              >
                {busy ? 'Saving...' : isReject ? 'Confirm Reject' : 'Send Change Request'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
