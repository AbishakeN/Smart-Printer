import React, { useState } from 'react';
import { Maximize2, Minimize2, FileText, LayoutGrid, Download } from 'lucide-react';
import type { LayoutSettings, PrintJobFile, PrintSettings, Printer } from '@smartprint/shared';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Primitives';
import { ResilientImage } from '@/components/ui/ResilientImage';
import { SheetLayoutEditor } from './SheetLayoutEditor';

export function PrintPreviewPanel({
  files,
  printSettings,
  layoutSettings,
  selectedPrinter,
  onGenerateServerPdf,
}: {
  files: PrintJobFile[];
  printSettings: PrintSettings;
  layoutSettings: LayoutSettings;
  selectedPrinter?: Printer | null;
  onGenerateServerPdf?: () => Promise<string | null>;
}) {
  const [viewMode, setViewMode] = useState<'sheet' | 'document'>('sheet');
  const [fullscreen, setFullscreen] = useState(false);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [loadingPdf, setLoadingPdf] = useState(false);
  const [zoomedFileIds, setZoomedFileIds] = useState<Record<string, boolean>>({});

  const handleOpenServerPdf = async () => {
    if (!onGenerateServerPdf) return;
    setLoadingPdf(true);
    try {
      const url = await onGenerateServerPdf();
      if (url) {
        setPdfUrl(url);
        window.open(url, '_blank', 'noopener');
      }
    } finally {
      setLoadingPdf(false);
    }
  };

  return (
    <div
      className={
        fullscreen
          ? 'fixed inset-0 z-50 flex flex-col overflow-y-auto bg-[var(--color-bg)] p-4 sm:p-6'
          : 'space-y-4'
      }
    >
      {/* Header Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-[var(--color-border)] bg-[var(--color-surface)] p-3">
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            variant={viewMode === 'sheet' ? 'primary' : 'outline'}
            size="sm"
            onClick={() => setViewMode('sheet')}
          >
            <LayoutGrid className="h-4 w-4" /> Sheet Preview
          </Button>
          <Button
            type="button"
            variant={viewMode === 'document' ? 'primary' : 'outline'}
            size="sm"
            onClick={() => setViewMode('document')}
          >
            <FileText className="h-4 w-4" /> Document Preview
          </Button>
        </div>

        <div className="flex items-center gap-2">
          {onGenerateServerPdf && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleOpenServerPdf}
              disabled={loadingPdf}
            >
              <Download className="h-4 w-4" />
              {loadingPdf ? 'Generating Print PDF...' : pdfUrl ? 'Re-open Print PDF' : 'Generate Exact PDF'}
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setFullscreen((f) => !f)}
          >
            {fullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            {fullscreen ? 'Exit Full Screen' : 'Full Screen'}
          </Button>
        </div>
      </div>

      {/* Summary Specifications Bar */}
      <div className="grid grid-cols-2 gap-3 rounded-[14px] border border-[var(--color-border)] bg-[var(--color-surface)] p-4 text-xs sm:grid-cols-4 lg:grid-cols-6">
        <div>
          <span className="text-[var(--color-text-secondary)]">Paper Size</span>
          <p className="font-semibold">{printSettings.paperSize}</p>
        </div>
        <div>
          <span className="text-[var(--color-text-secondary)]">Orientation</span>
          <p className="font-semibold capitalize">{layoutSettings.resolvedOrientation}</p>
        </div>
        <div>
          <span className="text-[var(--color-text-secondary)]">Sheets × Copies</span>
          <p className="font-semibold">
            {layoutSettings.totalSheets} × {printSettings.copies}
          </p>
        </div>
        <div>
          <span className="text-[var(--color-text-secondary)]">Colour Mode</span>
          <p className="font-semibold uppercase">{printSettings.colourMode}</p>
        </div>
        <div>
          <span className="text-[var(--color-text-secondary)]">Margins / Scaling</span>
          <p className="font-semibold">
            {printSettings.borderless ? 'Borderless' : `${printSettings.marginsMm.top}mm`} ·{' '}
            {printSettings.scalingMode.replace('_', ' ')}
          </p>
        </div>
        <div>
          <span className="text-[var(--color-text-secondary)]">Printer</span>
          <p className="truncate font-semibold">
            {selectedPrinter?.name || 'Shop Default'}
          </p>
        </div>
      </div>

      {/* Preview Body */}
      {viewMode === 'sheet' ? (
        <SheetLayoutEditor layout={layoutSettings} files={files} onChange={() => {}} readOnly />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {files.map((file, idx) => {
            const url = file.signed_processed_url || file.signed_original_url;
            return (
              <div
                key={file.id}
                className="overflow-hidden rounded-[14px] border border-[var(--color-border)] bg-[var(--color-surface)] p-3"
              >
                <div className="mb-2 flex items-center justify-between">
                  <span className="truncate text-xs font-semibold">
                    #{idx + 1} · {file.file_name}
                  </span>
                  <Badge tone="info">{file.page_count} page(s)</Badge>
                </div>
                {file.mime_type === 'application/pdf' ? (
                  <iframe
                    src={url || undefined}
                    title={file.file_name}
                    className="h-96 w-full rounded-[10px] border border-[var(--color-border)]"
                  />
                ) : (
                  <div
                    onClick={() =>
                      setZoomedFileIds((prev) => ({ ...prev, [file.id]: !prev[file.id] }))
                    }
                    title="Click to toggle zoom and scroll"
                    className="max-h-[420px] cursor-zoom-in overflow-auto overscroll-contain rounded-[10px] border border-[var(--color-border)] bg-[var(--color-bg)] p-2 text-center"
                  >
                    <ResilientImage
                      src={url}
                      fallbackSrc={file.signed_original_url}
                      alt={file.file_name}
                      className={
                        zoomedFileIds[file.id]
                          ? 'mx-auto w-auto max-w-none cursor-zoom-out rounded'
                          : 'mx-auto max-h-96 w-auto max-w-full rounded object-contain'
                      }
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
