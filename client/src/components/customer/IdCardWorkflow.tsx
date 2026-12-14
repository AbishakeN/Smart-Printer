import React, { useState } from 'react';
import { Camera, Download, Upload, Scissors, Sliders } from 'lucide-react';
import type { IdCardPreset, PrintJobFile, PrintSettings } from '@smartprint/shared';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Primitives';
import { ResilientImage } from '@/components/ui/ResilientImage';
import { apiFetch, downloadAuthenticatedFile, uploadFilesWithProgress } from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { CameraScannerModal } from './CameraScannerModal';

export function IdCardWorkflow({
  jobId,
  files,
  printSettings,
  requireBackSide,
  whatsappNumber,
  onFilesUpdated,
  onSettingsChange,
  onEditFile,
}: {
  jobId: string;
  files: PrintJobFile[];
  printSettings: PrintSettings;
  requireBackSide: boolean;
  whatsappNumber?: string;
  onFilesUpdated: () => Promise<void>;
  onSettingsChange: (next: PrintSettings) => void;
  onEditFile: (file: PrintJobFile) => void;
}) {
  const { toast } = useToast();
  const [cameraSide, setCameraSide] = useState<'front' | 'back' | null>(null);
  const [uploadingSide, setUploadingSide] = useState<'front' | 'back' | null>(null);

  const frontFile = files.find((f) => f.side === 'front') ?? files[0];
  const backFile = files.find((f) => f.side === 'back') ?? (files.length > 1 ? files[1] : undefined);

  const handleSideUpload = async (side: 'front' | 'back', file: File) => {
    setUploadingSide(side);
    try {
      const existing = files.filter((f) => f.side === side);
      for (const oldFile of existing) {
        await apiFetch(`/jobs/${jobId}/files/${oldFile.id}`, { method: 'DELETE' });
      }
      await uploadFilesWithProgress(jobId, [file], side, () => {}, { whatsappNumber });
      await onFilesUpdated();
    } catch (err) {
      toast({
        title: `Failed to upload ${side} side`,
        description: (err as Error).message,
        tone: 'error',
      });
    } finally {
      setUploadingSide(null);
    }
  };

  const presets: Array<{ id: IdCardPreset; label: string; sets: number }> = [
    { id: 'one_card', label: '1 ID Card Set', sets: 1 },
    { id: 'two_sets', label: '2 Sets on A4', sets: 2 },
    { id: 'four_sets', label: '4 Sets on A4', sets: 4 },
    { id: 'eight_sets', label: '8 Sets on A4', sets: 8 },
    { id: 'custom', label: 'Custom', sets: printSettings.idCardSets ?? 3 },
  ];

  return (
    <div className="space-y-5">
      <div className={`grid gap-4 ${requireBackSide ? 'sm:grid-cols-2' : 'sm:grid-cols-1'}`}>
        <SideCard
          title="Front Side of ID Card"
          side="front"
          file={frontFile}
          uploading={uploadingSide === 'front'}
          onUpload={(f) => handleSideUpload('front', f)}
          onOpenCamera={() => setCameraSide('front')}
          onEdit={frontFile ? () => onEditFile(frontFile) : undefined}
          onDownload={
            frontFile
              ? () => downloadAuthenticatedFile(`/jobs/${jobId}/files/${frontFile.id}/download`, frontFile.file_name)
              : undefined
          }
        />
        {requireBackSide && (
          <SideCard
            title="Back Side of ID Card"
            side="back"
            file={backFile}
            uploading={uploadingSide === 'back'}
            onUpload={(f) => handleSideUpload('back', f)}
            onOpenCamera={() => setCameraSide('back')}
            onEdit={backFile ? () => onEditFile(backFile) : undefined}
            onDownload={
              backFile
                ? () => downloadAuthenticatedFile(`/jobs/${jobId}/files/${backFile.id}/download`, backFile.file_name)
                : undefined
            }
          />
        )}
      </div>

      {/* ID Card Sheet Arrangement Controls */}
      <div className="space-y-4 rounded-[14px] border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
        <h4 className="text-sm font-semibold">A4 Sheet Arrangement</h4>

        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
          {presets.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() =>
                onSettingsChange({
                  ...printSettings,
                  paperSize: 'A4',
                  idCardPreset: p.id,
                  idCardSets: p.sets,
                })
              }
              className={`rounded-[10px] border px-3 py-2.5 text-xs font-semibold transition duration-150 ${
                printSettings.idCardPreset === p.id
                  ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)] text-[var(--color-primary)]'
                  : 'border-[var(--color-border)] hover:bg-[var(--color-surface-subtle)]'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        {printSettings.idCardPreset === 'custom' && (
          <div className="grid gap-3 border-t border-[var(--color-border)] pt-3 sm:grid-cols-4">
          <div>
            <label className="mb-1 block text-xs font-semibold text-[var(--color-text-secondary)]">Number of Sets</label>
            <Input
              type="number"
              min={1}
              max={16}
              value={printSettings.idCardSets ?? 1}
              onChange={(e) =>
                onSettingsChange({
                  ...printSettings,
                  idCardPreset: 'custom',
                  idCardSets: Math.max(1, Math.min(16, Number(e.target.value))),
                })
              }
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-[var(--color-text-secondary)]">Card Spacing (mm)</label>
            <Input
              type="number"
              min={0}
              max={40}
              value={printSettings.idCardSpacingMm ?? 8}
              onChange={(e) =>
                onSettingsChange({
                  ...printSettings,
                  idCardSpacingMm: Math.max(0, Math.min(40, Number(e.target.value))),
                })
              }
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-[var(--color-text-secondary)]">Card Width (mm)</label>
            <Input
              type="number"
              min={40}
              max={150}
              step={0.1}
              value={printSettings.idCardWidthMm ?? 85.6}
              onChange={(e) =>
                onSettingsChange({
                  ...printSettings,
                  idCardWidthMm: Number(e.target.value) || 85.6,
                })
              }
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-[var(--color-text-secondary)]">Card Height (mm)</label>
            <Input
              type="number"
              min={30}
              max={120}
              step={0.1}
              value={printSettings.idCardHeightMm ?? 53.98}
              onChange={(e) =>
                onSettingsChange({
                  ...printSettings,
                  idCardHeightMm: Number(e.target.value) || 53.98,
                })
              }
            />
          </div>
          </div>
        )}

        <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-[var(--color-text-primary)]">
          <input
            type="checkbox"
            checked={printSettings.idCardCuttingGuides ?? true}
            onChange={(e) =>
              onSettingsChange({ ...printSettings, idCardCuttingGuides: e.target.checked })
            }
            className="h-4 w-4 rounded accent-[var(--color-primary)]"
          />
          <Scissors className="h-4 w-4 text-[var(--color-text-secondary)]" />
          Include crisp corner cutting guides on A4 print output
        </label>
      </div>

      <CameraScannerModal
        open={cameraSide !== null}
        title={cameraSide === 'front' ? 'Scan Front of ID Card' : 'Scan Back of ID Card'}
        defaultFilter="original"
        onClose={() => setCameraSide(null)}
        onCapture={(file) => {
          if (cameraSide) handleSideUpload(cameraSide, file);
        }}
      />
    </div>
  );
}

function SideCard({
  title,
  side,
  file,
  uploading,
  onUpload,
  onOpenCamera,
  onEdit,
  onDownload,
}: {
  title: string;
  side: 'front' | 'back';
  file?: PrintJobFile;
  uploading: boolean;
  onUpload: (file: File) => void;
  onOpenCamera: () => void;
  onEdit?: () => void;
  onDownload?: () => void;
}) {
  const preview = file?.signed_processed_url || file?.signed_original_url;
  return (
    <div className="rounded-[14px] border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-semibold">{title}</span>
        <div className="flex items-center gap-1.5">
          {file && onDownload && (
            <Button type="button" variant="outline" size="sm" onClick={onDownload}>
              <Download className="h-3.5 w-3.5" /> Save to Files
            </Button>
          )}
          {file && onEdit && (
            <Button type="button" variant="secondary" size="sm" onClick={onEdit}>
              <Sliders className="h-3.5 w-3.5" /> Crop & Enhance
            </Button>
          )}
        </div>
      </div>

      {preview ? (
        <div className="mb-3 flex h-44 items-center justify-center overflow-hidden rounded-[10px] border border-[var(--color-border)] bg-[var(--color-bg)] p-2">
          <ResilientImage
            src={preview}
            fallbackSrc={file?.signed_original_url}
            alt={title}
            className="max-h-full rounded object-contain"
          />
        </div>
      ) : (
        <div className="mb-3 flex h-44 flex-col items-center justify-center rounded-[10px] border-2 border-dashed border-[var(--color-border)] bg-[var(--color-bg)] text-xs text-[var(--color-text-secondary)]">
          {uploading ? 'Uploading & detecting edges...' : `Upload or capture ${side} side`}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <label className="inline-flex h-10 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-[10px] bg-[var(--color-primary)] px-3 text-xs font-semibold text-white transition hover:bg-[var(--color-primary-hover)]">
          <Upload className="h-3.5 w-3.5" />
          {file ? 'Replace' : 'Upload'}
          <input
            type="file"
            accept="image/*,.pdf"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) onUpload(f);
            }}
          />
        </label>
        <Button type="button" variant="outline" size="sm" onClick={onOpenCamera}>
          <Camera className="h-3.5 w-3.5" /> Scan Card
        </Button>
      </div>
    </div>
  );
}
