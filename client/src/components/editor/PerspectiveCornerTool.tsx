import React, { useId, useRef, useState } from 'react';
import type { DocumentCorners, Point2D } from '@smartprint/shared';
import { ResilientImage } from '@/components/ui/ResilientImage';

type CornerKey = keyof DocumentCorners;

export function PerspectiveCornerTool({
  imageUrl,
  fallbackUrl,
  corners,
  onChange,
}: {
  imageUrl: string;
  fallbackUrl?: string | null;
  corners: DocumentCorners;
  onChange: (next: DocumentCorners) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState<CornerKey | null>(null);
  const maskId = useId();

  const updatePoint = (clientX: number, clientY: number, key: CornerKey) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = Math.max(0.01, Math.min(0.99, (clientX - rect.left) / rect.width));
    const y = Math.max(0.01, Math.min(0.99, (clientY - rect.top) / rect.height));
    onChange({
      ...corners,
      [key]: { x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 },
    });
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!dragging) return;
    e.preventDefault();
    updatePoint(e.clientX, e.clientY, dragging);
  };

  const pts = [corners.topLeft, corners.topRight, corners.bottomRight, corners.bottomLeft];
  const polygonPoints = pts.map((p) => `${p.x * 100},${p.y * 100}`).join(' ');

  const handles: Array<{ key: CornerKey; label: string; pt: Point2D }> = [
    { key: 'topLeft', label: 'TL', pt: corners.topLeft },
    { key: 'topRight', label: 'TR', pt: corners.topRight },
    { key: 'bottomRight', label: 'BR', pt: corners.bottomRight },
    { key: 'bottomLeft', label: 'BL', pt: corners.bottomLeft },
  ];

  return (
    <div
      ref={containerRef}
      onPointerMove={handlePointerMove}
      onPointerUp={() => setDragging(null)}
      onPointerCancel={() => setDragging(null)}
      className={`relative mx-auto inline-block max-h-[480px] select-none overflow-hidden rounded-[12px] border border-[var(--color-border)] bg-slate-950 ${
        dragging ? 'touch-none' : 'touch-pan-y'
      }`}
    >
      <ResilientImage
        src={imageUrl}
        fallbackSrc={fallbackUrl}
        alt="Document corners"
        draggable={false}
        className="block max-h-[440px] w-auto max-w-full object-contain"
      />

      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-0 h-full w-full"
      >
        <defs>
          <mask id={maskId}>
            <rect x="0" y="0" width="100" height="100" fill="white" />
            <polygon points={polygonPoints} fill="black" />
          </mask>
        </defs>
        <rect
          x="0"
          y="0"
          width="100"
          height="100"
          fill="rgba(15, 23, 42, 0.48)"
          mask={`url(#${maskId})`}
        />
        <polygon
          points={polygonPoints}
          fill="rgba(37, 99, 235, 0.12)"
          stroke="#2563EB"
          strokeWidth="0.7"
        />
      </svg>

      {handles.map((h) => (
        <button
          key={h.key}
          type="button"
          onPointerDown={(e) => {
            e.preventDefault();
            (e.target as HTMLElement).setPointerCapture(e.pointerId);
            setDragging(h.key);
          }}
          style={{
            left: `${h.pt.x * 100}%`,
            top: `${h.pt.y * 100}%`,
          }}
          title={`Drag ${h.label} corner`}
          className="touch-none absolute flex h-8 w-8 -translate-x-1/2 -translate-y-1/2 cursor-grab items-center justify-center rounded-full border-2 border-white bg-[var(--color-primary)] text-[10px] font-bold text-white shadow-lg ring-2 ring-[var(--color-primary)]/40 transition-transform active:scale-110 active:cursor-grabbing"
        >
          {h.label}
        </button>
      ))}
    </div>
  );
}
