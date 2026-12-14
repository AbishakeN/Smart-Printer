import React, { useEffect, useRef, useState } from 'react';
import {
  RotateCcw,
  RotateCw,
  Undo2,
  Redo2,
  ZoomIn,
  ZoomOut,
  Maximize,
  Sparkles,
  Scan,
  RefreshCw,
  Check,
  Crop as CropIcon,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { DEFAULT_EDIT_SETTINGS, type EditSettings, type FilterPreset } from '@smartprint/shared';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Primitives';
import {
  detectDocumentCorners,
  loadImageElement,
  renderEditedDocumentCanvas,
} from '@/lib/documentCV';
import { isNonBrowserImageUrl } from '@/lib/utils';
import { PerspectiveCornerTool } from './PerspectiveCornerTool';

export function DocumentEditor({
  originalUrl,
  fallbackUrl,
  initialSettings,
  onSave,
  saving,
  simpleMode = false,
}: {
  originalUrl: string;
  fallbackUrl?: string | null;
  initialSettings?: EditSettings;
  onSave: (settings: EditSettings, renderedBlob: Blob) => Promise<void>;
  saving?: boolean;
  simpleMode?: boolean;
}) {
  const [settings, setSettings] = useState<EditSettings>({
    ...DEFAULT_EDIT_SETTINGS,
    ...(initialSettings || {}),
  });
  const [history, setHistory] = useState<EditSettings[]>([
    { ...DEFAULT_EDIT_SETTINGS, ...(initialSettings || {}) },
  ]);
  const [histIdx, setHistIdx] = useState(0);
  const [mode, setMode] = useState<'preview' | 'corners'>('preview');
  const [zoom, setZoom] = useState(1);
  const [showFineTune, setShowFineTune] = useState(!simpleMode);
  const [sourceImg, setSourceImg] = useState<HTMLImageElement | null>(null);
  const [activeSourceUrl, setActiveSourceUrl] = useState<string>(originalUrl);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const [previewSize, setPreviewSize] = useState<{ width: number; height: number } | null>(null);
  const [detectionInfo, setDetectionInfo] = useState<string>('');
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let active = true;
    const candidates = Array.from(
      new Set(
        (isNonBrowserImageUrl(originalUrl) && fallbackUrl
          ? [fallbackUrl, originalUrl]
          : [originalUrl, fallbackUrl]
        ).filter((u): u is string => Boolean(u))
      )
    );

    setSourceImg(null);
    setLoadError(null);

    (async () => {
      let lastErr: Error | null = null;
      for (const url of candidates) {
        try {
          const img = await loadImageElement(url);
          if (!active) return;
          setActiveSourceUrl(url);
          setSourceImg(img);

          if (!initialSettings?.corners && !initialSettings?.autoDetected) {
            const res = detectDocumentCorners(img);
            if (res.detected) {
              const autoEdit: EditSettings = {
                ...DEFAULT_EDIT_SETTINGS,
                ...initialSettings,
                corners: res.corners,
                straightenDeg: res.estimatedSkewDeg,
                autoDetected: true,
              };
              setSettings(autoEdit);
              setHistory([autoEdit]);
              setHistIdx(0);
              setDetectionInfo('Document edges automatically straightened');
            }
          }
          return;
        } catch (err) {
          lastErr = err as Error;
        }
      }
      if (active) {
        setLoadError(lastErr?.message || 'Unable to load document image preview.');
      }
    })();

    return () => {
      active = false;
    };
  }, [originalUrl, fallbackUrl, retryTick]);

  useEffect(() => {
    if (!sourceImg || mode !== 'preview' || !previewCanvasRef.current) return;
    const rendered = renderEditedDocumentCanvas(sourceImg, settings, 800);
    const target = previewCanvasRef.current;
    target.width = rendered.width;
    target.height = rendered.height;
    target.getContext('2d')!.drawImage(rendered, 0, 0);
    setPreviewSize({ width: rendered.width, height: rendered.height });
  }, [sourceImg, settings, mode]);

  const commitChange = (next: EditSettings) => {
    const sliced = history.slice(0, histIdx + 1);
    const updated = [...sliced, next];
    setHistory(updated);
    setHistIdx(updated.length - 1);
    setSettings(next);
  };

  const undo = () => {
    if (histIdx <= 0) return;
    const idx = histIdx - 1;
    setHistIdx(idx);
    setSettings(history[idx]);
  };

  const redo = () => {
    if (histIdx >= history.length - 1) return;
    const idx = histIdx + 1;
    setHistIdx(idx);
    setSettings(history[idx]);
  };

  const handleAutoDetect = () => {
    if (!sourceImg) return;
    const res = detectDocumentCorners(sourceImg);
    commitChange({
      ...settings,
      corners: res.corners,
      straightenDeg: res.estimatedSkewDeg,
      autoDetected: res.detected,
    });
    setMode('corners');
    setDetectionInfo('Drag the 4 corner dots to fit your document, then tap Done Cropping.');
  };

  const handleReset = () => {
    commitChange({ ...DEFAULT_EDIT_SETTINGS });
    setZoom(1);
    setMode('preview');
    setDetectionInfo('Reset to original image.');
  };

  const handleSave = async () => {
    if (!sourceImg) return;
    const highRes = renderEditedDocumentCanvas(sourceImg, settings, 1500);
    const blob = await new Promise<Blob>((resolve, reject) => {
      highRes.toBlob((b) => (b ? resolve(b) : reject(new Error('Export failed'))), 'image/png', 0.95);
    });
    await onSave(settings, blob);
  };

  const filterButtons: Array<{ id: FilterPreset; label: string }> = simpleMode
    ? [
        { id: 'original', label: 'Original' },
        { id: 'document_enhance', label: 'Clear Scan' },
        { id: 'bw_high_contrast', label: 'B&W Text' },
      ]
    : [
        { id: 'original', label: 'Original' },
        { id: 'document_enhance', label: 'Doc Enhance' },
        { id: 'grayscale', label: 'Grayscale' },
        { id: 'bw_high_contrast', label: 'B&W Crisp' },
      ];

  return (
    <div className="space-y-4">
      {/* Simple / Admin Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-[var(--color-border)] bg-[var(--color-surface)] p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => commitChange({ ...settings, rotationDeg: (settings.rotationDeg + 90) % 360 })}
          >
            <RotateCw className="h-4 w-4" /> Rotate
          </Button>
          {!simpleMode && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => commitChange({ ...settings, rotationDeg: (settings.rotationDeg - 90) % 360 })}
            >
              <RotateCcw className="h-4 w-4" /> -90°
            </Button>
          )}
          <Button
            type="button"
            variant={mode === 'corners' ? 'primary' : 'outline'}
            size="sm"
            onClick={() => {
              if (!settings.corners && sourceImg) {
                handleAutoDetect();
              } else {
                setMode(mode === 'corners' ? 'preview' : 'corners');
              }
            }}
          >
            <Scan className="h-4 w-4" />
            {mode === 'corners' ? 'Done Cropping' : 'Adjust Corners'}
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={undo} disabled={histIdx <= 0}>
            <Undo2 className="h-4 w-4" /> Undo
          </Button>
          {!simpleMode && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={redo}
              disabled={histIdx >= history.length - 1}
            >
              <Redo2 className="h-4 w-4" /> Redo
            </Button>
          )}
        </div>

        <div className="flex items-center gap-1">
          <Button type="button" variant="ghost" size="icon" title="Zoom Out" onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}>
            <ZoomOut className="h-4 w-4" />
          </Button>
          <span className="min-w-[44px] text-center text-xs font-semibold text-[var(--color-text-secondary)]">
            {Math.round(zoom * 100)}%
          </span>
          <Button type="button" variant="ghost" size="icon" title="Zoom In" onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))))}>
            <ZoomIn className="h-4 w-4" />
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => setZoom(1)}>
            <Maximize className="h-4 w-4" /> Fit
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={handleReset}>
            <RefreshCw className="h-4 w-4" /> Reset
          </Button>
        </div>
      </div>

      {detectionInfo && (
        <div className="flex items-center justify-between rounded-[10px] bg-[var(--color-info-soft)] px-3 py-2 text-xs text-[var(--color-info-text)]">
          <span>{detectionInfo}</span>
          {settings.autoDetected && <Badge tone="info">Auto-Fixed</Badge>}
        </div>
      )}

      {/* Main Canvas + Controls */}
      <div className="grid gap-4 lg:grid-cols-[1fr_290px]">
        <div className="checker-bg max-h-[68vh] min-h-[300px] overflow-auto overscroll-contain rounded-[14px] border border-[var(--color-border)] p-4">
          {loadError ? (
            <div className="flex min-h-[260px] flex-col items-center justify-center gap-3 text-center">
              <p className="text-sm font-medium text-[var(--color-error-text)]">{loadError}</p>
              <Button type="button" size="sm" variant="outline" onClick={() => setRetryTick((t) => t + 1)}>
                <RefreshCw className="h-3.5 w-3.5" /> Retry Image Preview
              </Button>
            </div>
          ) : !sourceImg ? (
            <div className="flex min-h-[260px] items-center justify-center">
              <p className="text-sm text-[var(--color-text-secondary)]">Loading document preview...</p>
            </div>
          ) : mode === 'corners' && settings.corners ? (
            <div className="mx-auto flex flex-col items-center space-y-2 text-center">
              <PerspectiveCornerTool
                imageUrl={activeSourceUrl}
                fallbackUrl={fallbackUrl}
                corners={settings.corners}
                onChange={(corners) => setSettings({ ...settings, corners })}
              />
              <p className="text-xs text-[var(--color-text-secondary)]">
                Drag the 4 corners, then tap{' '}
                <button
                  type="button"
                  onClick={() => {
                    commitChange(settings);
                    setMode('preview');
                  }}
                  className="font-semibold text-[var(--color-primary)] underline"
                >
                  Done Cropping
                </button>
              </p>
            </div>
          ) : (
            <div className="mx-auto w-fit min-w-full text-center">
              <canvas
                ref={previewCanvasRef}
                style={
                  zoom === 1 || !previewSize
                    ? undefined
                    : {
                        width: `${Math.round(previewSize.width * zoom * 0.72)}px`,
                        height: 'auto',
                        maxWidth: 'none',
                        maxHeight: 'none',
                      }
                }
                className={
                  zoom === 1
                    ? 'mx-auto max-h-[58vh] w-auto max-w-full rounded-lg shadow-md'
                    : 'mx-auto rounded-lg shadow-md'
                }
              />
            </div>
          )}
        </div>

        {/* Adjustments Sidebar */}
        <div className="space-y-4 rounded-[14px] border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-[var(--color-text-secondary)]">
              Look & Style
            </p>
            <div className={`grid gap-1.5 ${simpleMode ? 'grid-cols-3' : 'grid-cols-2'}`}>
              {filterButtons.map((fb) => (
                <button
                  key={fb.id}
                  type="button"
                  onClick={() => commitChange({ ...settings, filter: fb.id })}
                  className={`rounded-[10px] border px-2 py-2 text-xs font-semibold transition duration-150 ${
                    settings.filter === fb.id
                      ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)] text-[var(--color-primary)]'
                      : 'border-[var(--color-border)] bg-[var(--color-surface)] hover:bg-[var(--color-surface-subtle)]'
                  }`}
                >
                  {fb.label}
                </button>
              ))}
            </div>
          </div>

          <label className="flex cursor-pointer items-center justify-between rounded-[10px] border border-[var(--color-border)] p-2.5">
            <span className="flex items-center gap-2 text-xs font-semibold">
              <Sparkles className="h-4 w-4 text-[var(--color-primary)]" />
              Clean White Background
            </span>
            <input
              type="checkbox"
              checked={settings.whiteBackgroundCleanup}
              onChange={(e) => commitChange({ ...settings, whiteBackgroundCleanup: e.target.checked })}
              className="h-4 w-4 rounded accent-[var(--color-primary)]"
            />
          </label>

          {simpleMode && (
            <button
              type="button"
              onClick={() => setShowFineTune((v) => !v)}
              className="flex w-full items-center justify-between text-xs font-semibold text-[var(--color-primary)]"
            >
              <span>Fine-Tune (Crop, Brightness)</span>
              {showFineTune ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </button>
          )}

          {showFineTune && (
            <div className="space-y-3 border-t border-[var(--color-border)] pt-3">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-1.5 font-semibold text-[var(--color-text-primary)]">
                    <CropIcon className="h-3.5 w-3.5" /> Crop Presets
                  </span>
                  <button
                    type="button"
                    onClick={() => commitChange({ ...settings, crop: undefined })}
                    className="text-[11px] font-medium text-[var(--color-primary)]"
                  >
                    Full
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => commitChange({ ...settings, crop: undefined })}
                    className="rounded-lg border border-slate-200 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Original Full
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      commitChange({
                        ...settings,
                        crop: { x: 0.04, y: 0.04, width: 0.92, height: 0.92 },
                      })
                    }
                    className="rounded-lg border border-slate-200 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                  >
                    4% Trim
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!sourceImg) return;
                      const targetAspect = 85.6 / 53.98;
                      const curAspect = sourceImg.naturalWidth / Math.max(1, sourceImg.naturalHeight);
                      const crop =
                        curAspect > targetAspect
                          ? { x: (1 - targetAspect / curAspect) / 2, y: 0, width: targetAspect / curAspect, height: 1 }
                          : { x: 0, y: (1 - curAspect / targetAspect) / 2, width: 1, height: curAspect / targetAspect };
                      commitChange({ ...settings, crop });
                    }}
                    className="rounded-lg border border-slate-200 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                  >
                    ID Card
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!sourceImg) return;
                      const targetAspect = 35 / 45;
                      const curAspect = sourceImg.naturalWidth / Math.max(1, sourceImg.naturalHeight);
                      const crop =
                        curAspect > targetAspect
                          ? { x: (1 - targetAspect / curAspect) / 2, y: 0, width: targetAspect / curAspect, height: 1 }
                          : { x: 0, y: (1 - curAspect / targetAspect) / 2, width: 1, height: curAspect / targetAspect };
                      commitChange({ ...settings, crop });
                    }}
                    className="rounded-lg border border-slate-200 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Passport
                  </button>
                </div>
              </div>

              <SliderRow
                label="Straighten"
                value={settings.straightenDeg}
                min={-25}
                max={25}
                step={0.5}
                unit="°"
                onChange={(v) => setSettings({ ...settings, straightenDeg: v })}
                onCommit={() => commitChange(settings)}
              />
              <SliderRow
                label="Brightness"
                value={settings.brightness}
                min={-60}
                max={60}
                onChange={(v) => setSettings({ ...settings, brightness: v })}
                onCommit={() => commitChange(settings)}
              />
              <SliderRow
                label="Contrast"
                value={settings.contrast}
                min={-60}
                max={60}
                onChange={(v) => setSettings({ ...settings, contrast: v })}
                onCommit={() => commitChange(settings)}
              />
              {!simpleMode && (
                <>
                  <SliderRow
                    label="Saturation"
                    value={settings.saturation}
                    min={-100}
                    max={100}
                    onChange={(v) => setSettings({ ...settings, saturation: v })}
                    onCommit={() => commitChange(settings)}
                  />
                  <SliderRow
                    label="Sharpness"
                    value={settings.sharpness}
                    min={0}
                    max={100}
                    onChange={(v) => setSettings({ ...settings, sharpness: v })}
                    onCommit={() => commitChange(settings)}
                  />
                </>
              )}
            </div>
          )}

          <Button type="button" className="w-full" onClick={handleSave} disabled={saving || !sourceImg}>
            <Check className="h-4 w-4" />
            {saving ? 'Saving...' : 'Save Adjustments'}
          </Button>
        </div>
      </div>
    </div>
  );
}

function SliderRow({
  label,
  value,
  min,
  max,
  step = 1,
  unit = '',
  onChange,
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onChange: (val: number) => void;
  onCommit: () => void;
}) {
  return (
    <div>
      <div className="mb-1 flex justify-between text-xs">
        <span className="font-medium text-slate-700">{label}</span>
        <span className="font-mono text-slate-500">
          {value}
          {unit}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        onMouseUp={onCommit}
        onTouchEnd={onCommit}
        className="h-1.5 w-full cursor-pointer accent-[var(--color-primary)]"
      />
    </div>
  );
}
