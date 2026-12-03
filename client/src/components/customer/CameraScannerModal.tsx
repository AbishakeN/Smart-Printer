import React, { useEffect, useRef, useState } from 'react';
import { Camera, X, Aperture, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/Button';

export function CameraScannerModal({
  open,
  title = 'Scan Document with Camera',
  onClose,
  onCapture,
}: {
  open: boolean;
  title?: string;
  onClose: () => void;
  onCapture: (file: File) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setError(null);

    navigator.mediaDevices
      ?.getUserMedia({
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
        }
      })
      .catch(() => {
        setError('Camera permission denied or unavailable. Use the native camera picker below.');
      });

    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, [open, facingMode]);

  if (!open) return null;

  const snapPhoto = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d')!.drawImage(video, 0, 0);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const file = new File([blob], `scan-${Date.now()}.jpg`, { type: 'image/jpeg' });
        onCapture(file);
        onClose();
      },
      'image/jpeg',
      0.94
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4">
      <div className="w-full max-w-lg overflow-hidden rounded-3xl bg-slate-900 text-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2 text-sm font-bold">
            <Camera className="h-4 w-4 text-sky-400" />
            {title}
          </div>
          <button onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:text-white">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="relative flex aspect-[3/4] max-h-[65vh] items-center justify-center bg-black">
          {error ? (
            <div className="space-y-4 p-6 text-center">
              <p className="text-sm text-slate-300">{error}</p>
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white">
                <Camera className="h-4 w-4" />
                Open Device Camera
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      onCapture(f);
                      onClose();
                    }
                  }}
                />
              </label>
            </div>
          ) : (
            <>
              <video ref={videoRef} autoPlay playsInline muted className="h-full w-full object-cover" />
              {/* Alignment frame + smooth scan sweep */}
              <div className="pointer-events-none absolute inset-6 overflow-hidden rounded-2xl border-2 border-dashed border-sky-400/80">
                <div className="scan-sweep-line absolute left-3 right-3 h-0.5 rounded-full bg-gradient-to-r from-transparent via-sky-400 to-transparent shadow-[0_0_12px_rgba(56,189,248,0.85)]" />
              </div>
              <p className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-slate-950/70 px-3 py-1 text-[11px] font-medium text-slate-200 backdrop-blur-sm">
                Align document corners inside the frame
              </p>
            </>
          )}
        </div>

        {!error && (
          <div className="flex items-center justify-between px-6 py-4">
            <Button
              type="button"
              variant="ghost"
              className="text-slate-300 hover:bg-slate-800 hover:text-white"
              onClick={() => setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))}
            >
              <RefreshCw className="h-4 w-4" /> Flip
            </Button>

            <button
              type="button"
              onClick={snapPhoto}
              className="flex h-14 w-14 items-center justify-center rounded-full border-4 border-white bg-brand-600 text-white shadow-lg active:scale-95"
              title="Capture Document"
            >
              <Aperture className="h-6 w-6" />
            </button>

            <Button
              type="button"
              variant="ghost"
              className="text-slate-300 hover:bg-slate-800 hover:text-white"
              onClick={onClose}
            >
              Cancel
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
