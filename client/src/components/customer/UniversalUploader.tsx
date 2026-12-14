import React, { useRef, useState } from 'react';
import {
  UploadCloud,
  Camera,
  FileText,
  Trash2,
  ArrowUp,
  ArrowDown,
  RefreshCw,
  AlertTriangle,
  Eye,
  X,
  Download,
} from 'lucide-react';
import { ALL_SUPPORTED_EXTENSIONS, type PrintJobFile } from '@smartprint/shared';
import { Button } from '@/components/ui/Button';
import { Badge, ProgressBar } from '@/components/ui/Primitives';
import { ResilientImage } from '@/components/ui/ResilientImage';
import { downloadAuthenticatedFile, uploadFilesWithProgress } from '@/lib/api';
import { renderPdfPages, type PdfPagePreview } from '@/lib/pdfClient';
import { formatBytes, isImageFile } from '@/lib/utils';
import { CameraScannerModal } from './CameraScannerModal';

export function UniversalUploader({
  jobId,
  files,
  side = 'single',
  maxSizeMb = 50,
  whatsappNumber,
  onFilesUpdated,
  onReorder,
  onDeleteFile,
  onSelectForEdit,
}: {
  jobId: string;
  files: PrintJobFile[];
  side?: 'front' | 'back' | 'single';
  maxSizeMb?: number;
  whatsappNumber?: string;
  onFilesUpdated: () => Promise<void>;
  onReorder: (orderedIds: string[]) => Promise<void>;
  onDeleteFile: (fileId: string) => Promise<void>;
  onSelectForEdit?: (file: PrintJobFile) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);
  const [replacingFileId, setReplacingFileId] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [failedBatch, setFailedBatch] = useState<File[] | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [pdfPreviewPages, setPdfPreviewPages] = useState<{
    fileName: string;
    totalPages: number;
    pages: PdfPagePreview[];
  } | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const acceptList = ALL_SUPPORTED_EXTENSIONS.map((e) => `.${e}`).join(',');

  const validateAndUpload = async (selected: File[]) => {
    setErrorMsg(null);
    setFailedBatch(null);
    if (selected.length === 0) return;

    for (const f of selected) {
      const ext = f.name.split('.').pop()?.toLowerCase() || '';
      if (!ALL_SUPPORTED_EXTENSIONS.includes(ext as (typeof ALL_SUPPORTED_EXTENSIONS)[number])) {
        setErrorMsg(
          `File "${f.name}" (.${ext || 'unknown'}) is not supported. Please convert it to PDF or upload JPG/PNG/DOCX/XLSX.`
        );
        return;
      }
      if (f.size > maxSizeMb * 1024 * 1024) {
        setErrorMsg(`File "${f.name}" exceeds the ${maxSizeMb} MB limit.`);
        return;
      }
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setUploading(true);
    setProgress(0);

    try {
      await uploadFilesWithProgress(jobId, selected, side, setProgress, {
        signal: controller.signal,
        whatsappNumber,
      });
      await onFilesUpdated();
    } catch (err) {
      const e = err as Error;
      if (e.message !== 'Upload cancelled') {
        setErrorMsg(e.message);
        setFailedBatch(selected);
      }
    } finally {
      setUploading(false);
      abortRef.current = null;
    }
  };

  const handleReplaceFile = async (newFile: File) => {
    if (!replacingFileId) return;
    await onDeleteFile(replacingFileId);
    setReplacingFileId(null);
    await validateAndUpload([newFile]);
  };

  const moveFile = async (index: number, dir: -1 | 1) => {
    const next = [...files];
    const target = index + dir;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    await onReorder(next.map((f) => f.id));
  };

  const inspectPdfPages = async (file: PrintJobFile) => {
    const url = file.signed_processed_url || file.signed_original_url;
    if (!url) return;
    try {
      const res = await renderPdfPages(url, 8, 0.75);
      setPdfPreviewPages({
        fileName: file.file_name,
        totalPages: res.totalPages,
        pages: res.previews,
      });
    } catch {
      setErrorMsg('Could not render PDF page thumbnails in browser.');
    }
  };

  return (
    <div className="space-y-4">
      {/* Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          validateAndUpload(Array.from(e.dataTransfer.files));
        }}
        className={`rounded-[14px] border-2 border-dashed p-6 text-center transition duration-150 ${
          dragActive
            ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)]'
            : 'border-[var(--color-border)] bg-[var(--color-surface)] hover:border-[var(--color-primary)]/60'
        }`}
      >
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-[12px] bg-[var(--color-primary-soft)] text-[var(--color-primary)]">
          <UploadCloud className="h-6 w-6" />
        </div>
        <h4 className="text-sm font-semibold">
          Drag & drop files or tap to select
        </h4>
        <p className="mt-1 text-xs text-[var(--color-text-secondary)]">
          Supports PDF, DOCX, TXT, XLSX, CSV, JPG, PNG, WEBP, TIFF (max {maxSizeMb} MB)
        </p>
        <p className="mt-0.5 text-[11px] font-medium text-[var(--color-primary)]">
          Your document will be automatically deleted after 30 days. Eligible uploads can be reprinted without re-uploading.
        </p>

        <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
          <Button type="button" onClick={() => inputRef.current?.click()} disabled={uploading}>
            <FileText className="h-4 w-4" /> Choose Files
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => setCameraOpen(true)}
            disabled={uploading}
          >
            <Camera className="h-4 w-4" /> Scan Hard Copy (Auto / Manual)
          </Button>
        </div>

        <input
          ref={inputRef}
          type="file"
          multiple
          accept={acceptList}
          className="hidden"
          onChange={(e) => {
            const list = Array.from(e.target.files || []);
            e.target.value = '';
            validateAndUpload(list);
          }}
        />
        <input
          ref={replaceInputRef}
          type="file"
          accept={acceptList}
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) handleReplaceFile(f);
          }}
        />
      </div>

      {/* Upload Progress */}
      {uploading && (
        <div className="rounded-[14px] border border-[var(--color-border)] bg-[var(--color-primary-soft)] p-4">
          <div className="mb-2 flex items-center justify-between text-xs font-semibold">
            <span>Uploading & processing securely...</span>
            <span>{progress}%</span>
          </div>
          <ProgressBar value={progress} tone="accent" animated />
          <div className="mt-2 flex justify-end">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => abortRef.current?.abort()}
            >
              <X className="h-3.5 w-3.5" /> Cancel Upload
            </Button>
          </div>
        </div>
      )}

      {/* Error & Retry */}
      {errorMsg && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] bg-[var(--color-error-soft)] p-3.5 text-xs text-[var(--color-error-text)]">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="font-semibold">{errorMsg}</p>
              <p className="mt-0.5 opacity-85">
                Tip: If an Office file cannot be converted directly, save/export as PDF and upload it.
              </p>
            </div>
          </div>
          {failedBatch && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => validateAndUpload(failedBatch)}
            >
              <RefreshCw className="h-3.5 w-3.5" /> Retry Upload
            </Button>
          )}
        </div>
      )}

      {/* Uploaded Files List */}
      {files.length > 0 && (
        <div className="space-y-2">
          {files.map((file, idx) => {
            const thumb = file.signed_processed_url || file.signed_original_url;
            const isImage = isImageFile(file);
            const isPdf = file.mime_type === 'application/pdf';

            return (
              <div
                key={file.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-[var(--color-border)] bg-[var(--color-surface)] p-3"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-[10px] border border-[var(--color-border)] bg-[var(--color-bg)]">
                    {isImage && thumb ? (
                      <ResilientImage
                        src={thumb}
                        fallbackSrc={file.signed_original_url}
                        alt={file.file_name}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <FileText className="h-6 w-6 text-[var(--color-primary)]" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">{file.file_name}</p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--color-text-secondary)]">
                      <Badge tone="neutral">{file.file_type.toUpperCase()}</Badge>
                      <span>{file.page_count} page(s)</span>
                      <span>· {formatBytes(file.file_size_bytes)}</span>
                      {file.side !== 'single' && <Badge tone="info">{file.side.toUpperCase()}</Badge>}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1">
                  {isPdf && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => inspectPdfPages(file)}
                    >
                      <Eye className="h-3.5 w-3.5" /> Pages
                    </Button>
                  )}
                  {isImage && onSelectForEdit && (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => onSelectForEdit(file)}
                    >
                      Edge Cut & Edit
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    title="Save document to your device Files"
                    onClick={async () => {
                      try {
                        await downloadAuthenticatedFile(
                          `/jobs/${jobId}/files/${file.id}/download`,
                          file.file_name
                        );
                      } catch (err) {
                        setErrorMsg((err as Error).message);
                      }
                    }}
                  >
                    <Download className="h-3.5 w-3.5" /> Save to Files
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    title="Move Up"
                    disabled={idx === 0}
                    onClick={() => moveFile(idx, -1)}
                  >
                    <ArrowUp className="h-4 w-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    title="Move Down"
                    disabled={idx === files.length - 1}
                    onClick={() => moveFile(idx, 1)}
                  >
                    <ArrowDown className="h-4 w-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setReplacingFileId(file.id);
                      replaceInputRef.current?.click();
                    }}
                  >
                    Replace
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="text-rose-600 hover:bg-rose-50"
                    onClick={() => onDeleteFile(file.id)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Multi-page PDF Thumbnail Viewer */}
      {pdfPreviewPages && (
        <div className="rounded-[14px] border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
          <div className="mb-3 flex items-center justify-between">
            <span className="text-xs font-semibold">
              {pdfPreviewPages.fileName} — Showing {pdfPreviewPages.pages.length} of{' '}
              {pdfPreviewPages.totalPages} pages
            </span>
            <button
              type="button"
              onClick={() => setPdfPreviewPages(null)}
              className="text-xs font-semibold text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
            >
              Close
            </button>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {pdfPreviewPages.pages.map((pg) => (
              <div key={pg.pageNumber} className="rounded-[10px] border border-[var(--color-border)] bg-[var(--color-bg)] p-2 text-center">
                <img src={pg.dataUrl} alt={`Page ${pg.pageNumber}`} className="mx-auto max-h-40 rounded" />
                <p className="mt-1 text-[11px] font-semibold text-[var(--color-text-secondary)]">Page {pg.pageNumber}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      <CameraScannerModal
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onCapture={(file) => validateAndUpload([file])}
      />
    </div>
  );
}
