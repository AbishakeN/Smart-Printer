import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  X,
  Aperture,
  RefreshCw,
  Scan,
  Crop,
  RotateCw,
  Check,
  Upload,
  Sparkles,
} from 'lucide-react';
import {
  DEFAULT_EDIT_SETTINGS,
  type DocumentCorners,
  type EditSettings,
  type FilterPreset,
} from '@smartprint/shared';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Primitives';
import { PerspectiveCornerTool } from '@/components/editor/PerspectiveCornerTool';
import {
  areCornersStable,
  detectDocumentCorners,
  loadImageElement,
  renderEditedDocumentCanvas,
} from '@/lib/documentCV';

type CaptureMode = 'auto' | 'manual';
type CutMode = 'auto' | 'manual';

export function CameraScannerModal({
  open,
  title = 'Scan Hard Copy Document',
  defaultFilter = 'document_enhance',
  onClose,
  onCapture,
}: {
  open: boolean;
  title?: string;
  defaultFilter?: FilterPreset;
  onClose: () => void;
  onCapture: (file: File) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const analysisCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const prevCornersRef = useRef<DocumentCorners | null>(null);
  const stableTicksRef = useRef(0);
  const autoSnappedRef = useRef(false);

  const [stage, setStage] = useState<'camera' | 'review'>('camera');
  const [captureMode, setCaptureMode] = useState<CaptureMode>('auto');
  const [cutMode, setCutMode] = useState<CutMode>('auto');
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraError, setCameraError] = useState<string | null>(null);

  const [liveCorners, setLiveCorners] = useState<DocumentCorners | null>(null);
  const [liveConfidence, setLiveConfidence] = useState(0);
  const [stabilityCount, setStabilityCount] = useState(0);

  const [capturedUrl, setCapturedUrl] = useState<string | null>(null);
  const [capturedImg, setCapturedImg] = useState<HTMLImageElement | null>(null);
  const [editSettings, setEditSettings] = useState<EditSettings>({
    ...DEFAULT_EDIT_SETTINGS,
    filter: defaultFilter,
    whiteBackgroundCleanup: defaultFilter === 'document_enhance',
  });
  const [exporting, setExporting] = useState(false);

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  const clearCaptured = useCallback(() => {
    setCapturedUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setCapturedImg(null);
  }, []);

  // Reset modal when opened/closed
  useEffect(() => {
    if (!open) {
      stopCamera();
      clearCaptured();
      setStage('camera');
      setLiveCorners(null);
      setStabilityCount(0);
      stableTicksRef.current = 0;
      autoSnappedRef.current = false;
      prevCornersRef.current = null;
      return;
    }
    setEditSettings({
      ...DEFAULT_EDIT_SETTINGS,
      filter: defaultFilter,
      whiteBackgroundCleanup: defaultFilter === 'document_enhance',
    });
  }, [open, defaultFilter, stopCamera, clearCaptured]);

  // Start camera only while in camera stage
  useEffect(() => {
    if (!open || stage !== 'camera') {
      stopCamera();
      return;
    }
    let cancelled = false;
    setCameraError(null);
    setLiveCorners(null);
    setStabilityCount(0);
    stableTicksRef.current = 0;
    autoSnappedRef.current = false;
    prevCornersRef.current = null;

    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Camera stream unavailable on this browser. Choose or snap a hard-copy photo below.');
      return;
    }

    navigator.mediaDevices
      .getUserMedia({
        video: { facingMode, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      })
      .catch(() => {
        setCameraError('Camera permission denied or unavailable. Choose or take a photo file below.');
      });

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [open, stage, facingMode, stopCamera]);

  const enterReviewFromBlob = useCallback(
    async (blob: Blob, preferredCutMode: CutMode = 'auto') => {
      stopCamera();
      const url = URL.createObjectURL(blob);
      setCapturedUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return url;
      });
      const img = await loadImageElement(url);
      const detected = detectDocumentCorners(img);
      setCapturedImg(img);
      setEditSettings({
        ...DEFAULT_EDIT_SETTINGS,
        filter: defaultFilter,
        whiteBackgroundCleanup: defaultFilter === 'document_enhance',
        corners: detected.corners,
        straightenDeg: detected.estimatedSkewDeg,
        autoDetected: detected.detected,
      });
      setCutMode(detected.detected ? preferredCutMode : 'manual');
      setStage('review');
    },
    [defaultFilter, stopCamera]
  );

  const snapPhoto = useCallback(() => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d')!.drawImage(video, 0, 0);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        void enterReviewFromBlob(blob, 'auto');
      },
      'image/jpeg',
      0.94
    );
  }, [enterReviewFromBlob]);

  // Live document boundary tracking & Auto Capture stability loop
  useEffect(() => {
    if (!open || stage !== 'camera' || cameraError) return;

    const timer = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;

      if (!analysisCanvasRef.current) {
        analysisCanvasRef.current = document.createElement('canvas');
      }
      const c = analysisCanvasRef.current;
      const scale = Math.min(1, 200 / Math.max(video.videoWidth, video.videoHeight));
      c.width = Math.max(64, Math.round(video.videoWidth * scale));
      c.height = Math.max(64, Math.round(video.videoHeight * scale));
      const ctx = c.getContext('2d');
      if (!ctx) return;

      ctx.drawImage(video, 0, 0, c.width, c.height);
      const res = detectDocumentCorners(c);
      setLiveConfidence(res.confidence);

      if (res.detected && res.confidence >= 0.45) {
        setLiveCorners(res.corners);
        if (captureMode === 'auto' && !autoSnappedRef.current) {
          if (prevCornersRef.current && areCornersStable(prevCornersRef.current, res.corners, 0.06)) {
            stableTicksRef.current += 1;
          } else {
            stableTicksRef.current = 1;
          }
          prevCornersRef.current = res.corners;
          setStabilityCount(stableTicksRef.current);

          if (stableTicksRef.current >= 3) {
            autoSnappedRef.current = true;
            stableTicksRef.current = 0;
            snapPhoto();
          }
        }
      } else {
        setLiveCorners(null);
        prevCornersRef.current = null;
        stableTicksRef.current = 0;
        setStabilityCount(0);
      }
    }, 280);

    return () => window.clearInterval(timer);
  }, [open, stage, cameraError, captureMode, snapPhoto]);

  // Render cropped/enhanced hard copy preview when in review auto/preview mode
  useEffect(() => {
    if (stage !== 'review' || cutMode !== 'auto' || !capturedImg || !previewCanvasRef.current) return;
    const rendered = renderEditedDocumentCanvas(capturedImg, editSettings, 560);
    const target = previewCanvasRef.current;
    target.width = rendered.width;
    target.height = rendered.height;
    target.getContext('2d')!.drawImage(rendered, 0, 0);
  }, [stage, cutMode, capturedImg, editSettings]);

  if (!open) return null;

  const handleUploadHardCopyFile = async (file: File) => {
    await enterReviewFromBlob(file, 'auto');
  };

  const handleApplyAutoDetect = () => {
    if (!capturedImg) return;
    const detected = detectDocumentCorners(capturedImg);
    setEditSettings((prev) => ({
      ...prev,
      corners: detected.corners,
      straightenDeg: detected.estimatedSkewDeg,
      autoDetected: detected.detected,
    }));
    setCutMode('auto');
  };

  const handleConfirmUpload = async () => {
    if (!capturedImg) return;
    setExporting(true);
    try {
      const highRes = renderEditedDocumentCanvas(capturedImg, editSettings, 1500);
      const blob = await new Promise<Blob>((resolve, reject) => {
        highRes.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Scan export failed'))),
          'image/jpeg',
          0.92
        );
      });
      const scannedFile = new File([blob], `hardcopy-scan-${Date.now()}.jpg`, {
        type: 'image/jpeg',
      });
      onCapture(scannedFile);
      onClose();
    } finally {
      setExporting(false);
    }
  };

  const livePolygon = liveCorners
    ? [
        liveCorners.topLeft,
        liveCorners.topRight,
        liveCorners.bottomRight,
        liveCorners.bottomLeft,
      ]
        .map((p) => `${p.x * 100},${p.y * 100}`)
        .join(' ')
    : null;

  const filterPresets: Array<{ id: FilterPreset; label: string; cleanup: boolean }> = [
    { id: 'document_enhance', label: 'Clear Scan', cleanup: true },
    { id: 'bw_high_contrast', label: 'B&W Copy', cleanup: true },
    { id: 'original', label: 'Color Original', cleanup: false },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-3 sm:p-4">
      <div className="flex max-h-[94vh] w-full max-w-2xl flex-col overflow-hidden rounded-[16px] border border-slate-800 bg-slate-900 text-white shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-3 sm:px-5">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Camera className="h-4 w-4 text-sky-400" />
            <span>{title}</span>
          </div>

          <div className="flex items-center gap-2">
            {stage === 'camera' ? (
              <div className="inline-flex rounded-[10px] border border-slate-700 bg-slate-800 p-0.5 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => {
                    setCaptureMode('auto');
                    stableTicksRef.current = 0;
                    setStabilityCount(0);
                  }}
                  className={`rounded-[8px] px-2.5 py-1 transition ${
                    captureMode === 'auto' ? 'bg-[var(--color-primary)] text-white' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Auto Capture
                </button>
                <button
                  type="button"
                  onClick={() => setCaptureMode('manual')}
                  className={`rounded-[8px] px-2.5 py-1 transition ${
                    captureMode === 'manual' ? 'bg-[var(--color-primary)] text-white' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Manual Capture
                </button>
              </div>
            ) : (
              <div className="inline-flex rounded-[10px] border border-slate-700 bg-slate-800 p-0.5 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setCutMode('auto')}
                  className={`rounded-[8px] px-2.5 py-1 transition ${
                    cutMode === 'auto' ? 'bg-[var(--color-primary)] text-white' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Auto Edge Cut
                </button>
                <button
                  type="button"
                  onClick={() => setCutMode('manual')}
                  className={`rounded-[8px] px-2.5 py-1 transition ${
                    cutMode === 'manual' ? 'bg-[var(--color-primary)] text-white' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Manual Edge Cut
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close scanner"
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        {stage === 'camera' ? (
          <>
            <div className="relative flex aspect-[3/4] max-h-[62vh] items-center justify-center bg-black">
              {cameraError ? (
                <div className="space-y-4 p-6 text-center">
                  <p className="text-sm text-slate-300">{cameraError}</p>
                  <label className="inline-flex cursor-pointer items-center gap-2 rounded-[10px] bg-[var(--color-primary)] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[var(--color-primary-hover)]">
                    <Upload className="h-4 w-4" />
                    Take Photo / Upload Hard Copy
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        if (f) void handleUploadHardCopyFile(f);
                      }}
                    />
                  </label>
                </div>
              ) : (
                <>
                  <video ref={videoRef} autoPlay playsInline muted className="h-full w-full object-cover" />

                  {/* Static framing guide + live edge polygon overlay */}
                  <div className="pointer-events-none absolute inset-5 overflow-hidden rounded-2xl border border-white/25">
                    <div className="scan-sweep-line absolute left-3 right-3 h-0.5 rounded-full bg-gradient-to-r from-transparent via-sky-400 to-transparent shadow-[0_0_12px_rgba(56,189,248,0.85)]" />
                  </div>

                  {livePolygon && (
                    <svg
                      viewBox="0 0 100 100"
                      preserveAspectRatio="none"
                      className="pointer-events-none absolute inset-0 h-full w-full"
                    >
                      <polygon
                        points={livePolygon}
                        fill={stabilityCount >= 2 ? 'rgba(22, 163, 74, 0.16)' : 'rgba(56, 189, 248, 0.12)'}
                        stroke={stabilityCount >= 2 ? '#22C55E' : '#38BDF8'}
                        strokeWidth="0.9"
                      />
                    </svg>
                  )}

                  <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-slate-950/75 px-3.5 py-1.5 text-[11px] font-medium text-slate-100 backdrop-blur-sm">
                    {captureMode === 'auto'
                      ? liveCorners
                        ? stabilityCount > 0
                          ? `Edges locked — Hold steady (${stabilityCount}/3)...`
                          : `Document edges detected (${Math.round(liveConfidence * 100)}%)`
                        : 'Point camera at hard copy document on contrasting surface'
                      : liveCorners
                      ? 'Edges detected — Tap capture button when ready'
                      : 'Frame hard copy document and tap capture'}
                  </div>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 px-5 py-3.5">
              <div className="flex items-center gap-2">
                {!cameraError && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="text-slate-300 hover:bg-slate-800 hover:text-white"
                    onClick={() => setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))}
                  >
                    <RefreshCw className="h-4 w-4" /> Flip
                  </Button>
                )}
                <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-[10px] border border-slate-700 bg-slate-800 px-3 text-xs font-semibold text-slate-200 transition hover:bg-slate-700">
                  <Upload className="h-3.5 w-3.5" /> Import Photo
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (f) void handleUploadHardCopyFile(f);
                    }}
                  />
                </label>
              </div>

              {!cameraError && (
                <button
                  type="button"
                  onClick={snapPhoto}
                  className="flex h-14 w-14 items-center justify-center rounded-full border-4 border-white bg-[var(--color-primary)] text-white shadow-lg transition active:scale-95"
                  title="Capture Hard Copy Now"
                >
                  <Aperture className="h-6 w-6" />
                </button>
              )}

              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="text-slate-300 hover:bg-slate-800 hover:text-white"
                onClick={onClose}
              >
                Cancel
              </Button>
            </div>
          </>
        ) : (
          /* STAGE 2: Review & Auto/Manual Edge Cut */
          <>
            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <Badge tone={editSettings.autoDetected ? 'success' : 'info'}>
                    {cutMode === 'manual'
                      ? 'Drag 4 corners onto document edges'
                      : editSettings.autoDetected
                      ? 'Auto Edge Cut Applied'
                      : 'Preview Ready'}
                  </Badge>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    className="h-8 border-slate-700 bg-slate-800 text-slate-100 hover:bg-slate-700"
                    onClick={handleApplyAutoDetect}
                  >
                    <Scan className="h-3.5 w-3.5" /> Auto Detect Cut
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    className="h-8 border-slate-700 bg-slate-800 text-slate-100 hover:bg-slate-700"
                    onClick={() =>
                      setEditSettings((prev) => ({
                        ...prev,
                        rotationDeg: (prev.rotationDeg + 90) % 360,
                      }))
                    }
                  >
                    <RotateCw className="h-3.5 w-3.5" /> Rotate
                  </Button>
                </div>
              </div>

              <div className="flex max-h-[54vh] min-h-[280px] items-center justify-center overflow-auto overscroll-contain rounded-[14px] border border-slate-800 bg-slate-950 p-3">
                {cutMode === 'manual' && capturedUrl && editSettings.corners ? (
                  <div className="space-y-2 text-center">
                    <PerspectiveCornerTool
                      imageUrl={capturedUrl}
                      corners={editSettings.corners}
                      onChange={(corners) =>
                        setEditSettings((prev) => ({
                          ...prev,
                          corners,
                          autoDetected: false,
                        }))
                      }
                    />
                    <div>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => setCutMode('auto')}
                      >
                        <Crop className="h-3.5 w-3.5" /> Apply Edge Cut & Preview
                      </Button>
                    </div>
                  </div>
                ) : (
                  <canvas
                    ref={previewCanvasRef}
                    className="max-h-[420px] w-auto max-w-full rounded-[10px] shadow-md"
                  />
                )}
              </div>

              {/* Hard Copy Enhancement Presets */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-slate-800 bg-slate-800/60 p-2.5">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-300">
                  <Sparkles className="h-3.5 w-3.5 text-sky-400" /> Hard Copy Filter:
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {filterPresets.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() =>
                        setEditSettings((prev) => ({
                          ...prev,
                          filter: p.id,
                          whiteBackgroundCleanup: p.cleanup,
                        }))
                      }
                      className={`rounded-[8px] px-3 py-1 text-xs font-semibold transition ${
                        editSettings.filter === p.id
                          ? 'bg-[var(--color-primary)] text-white'
                          : 'bg-slate-900 text-slate-300 hover:text-white'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 px-5 py-3.5">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="text-slate-300 hover:bg-slate-800 hover:text-white"
                onClick={() => setStage('camera')}
              >
                <RefreshCw className="h-4 w-4" /> Retake
              </Button>

              <Button
                type="button"
                size="md"
                disabled={exporting || !capturedImg}
                onClick={handleConfirmUpload}
              >
                <Check className="h-4 w-4" />
                {exporting ? 'Uploading Scan...' : 'Use & Upload Scan'}
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
