import React, { useRef, useState } from 'react';
import {
  AlignLeft,
  AlignRight,
  AlignStartVertical,
  AlignEndVertical,
  AlignCenterHorizontal,
  AlignCenterVertical,
  Columns3,
  Rows3,
  RotateCw,
  Wand2,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import {
  alignSheetItems,
  type AlignmentAction,
  type LayoutSettings,
  type PrintJobFile,
  type SheetItem,
} from '@smartprint/shared';
import { Button } from '@/components/ui/Button';
import { ResilientImage } from '@/components/ui/ResilientImage';
import { isImageFile } from '@/lib/utils';

export function SheetLayoutEditor({
  layout,
  files,
  onChange,
  onAutoArrange,
  readOnly = false,
}: {
  layout: LayoutSettings;
  files: PrintJobFile[];
  onChange: (next: LayoutSettings) => void;
  onAutoArrange?: () => void;
  readOnly?: boolean;
}) {
  const [activeSheet, setActiveSheet] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(layout.items[0]?.id ?? null);
  const [dragState, setDragState] = useState<{
    itemId: string;
    startX: number;
    startY: number;
    origXMm: number;
    origYMm: number;
  } | null>(null);
  const sheetRef = useRef<HTMLDivElement>(null);

  const fileMap = new Map(files.map((f) => [f.id, f]));
  const itemsOnSheet = layout.items.filter((it) => it.sheetIndex === activeSheet);
  const selectedItem = layout.items.find((it) => it.id === selectedId) ?? itemsOnSheet[0] ?? null;

  const pxPerMm = 2.05; // crisp visual scale on screen
  const widthPx = layout.sheetWidthMm * pxPerMm;
  const heightPx = layout.sheetHeightMm * pxPerMm;

  const handlePointerMove = (e: React.PointerEvent) => {
    if (readOnly || !dragState || !sheetRef.current) return;
    const rect = sheetRef.current.getBoundingClientRect();
    const scaleX = layout.sheetWidthMm / rect.width;
    const scaleY = layout.sheetHeightMm / rect.height;

    const dxMm = (e.clientX - dragState.startX) * scaleX;
    const dyMm = (e.clientY - dragState.startY) * scaleY;

    const updatedItems = layout.items.map((item) => {
      if (item.id !== dragState.itemId) return item;
      const area = layout.printableAreaMm;
      const clampedX = Math.max(
        area.x,
        Math.min(area.x + area.width - item.widthMm, dragState.origXMm + dxMm)
      );
      const clampedY = Math.max(
        area.y,
        Math.min(area.y + area.height - item.heightMm, dragState.origYMm + dyMm)
      );
      return {
        ...item,
        xMm: Math.round(clampedX * 10) / 10,
        yMm: Math.round(clampedY * 10) / 10,
      };
    });

    onChange({ ...layout, items: updatedItems });
  };

  const applyAlignment = (action: AlignmentAction) => {
    const ids =
      action === 'distribute_h' || action === 'distribute_v'
        ? itemsOnSheet.map((i) => i.id)
        : selectedItem
        ? [selectedItem.id]
        : itemsOnSheet.map((i) => i.id);
    if (ids.length === 0) return;
    onChange(alignSheetItems(layout, ids, action));
  };

  const updateSelectedScale = (factor: number) => {
    if (!selectedItem) return;
    const area = layout.printableAreaMm;
    const updated = layout.items.map((it) => {
      if (it.id !== selectedItem.id) return it;
      const nextW = Math.min(area.width, Math.max(15, Math.round(it.widthMm * factor * 10) / 10));
      const nextH = Math.min(
        area.height,
        Math.max(15, Math.round((nextW / Math.max(0.05, it.aspectRatio)) * 10) / 10)
      );
      return {
        ...it,
        widthMm: nextW,
        heightMm: nextH,
        xMm: Math.min(it.xMm, area.x + area.width - nextW),
        yMm: Math.min(it.yMm, area.y + area.height - nextH),
      };
    });
    onChange({ ...layout, items: updated });
  };

  return (
    <div className="space-y-3">
      {/* Toolbar */}
      {!readOnly && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-[var(--color-border)] bg-[var(--color-surface)] p-2.5">
          <div className="flex flex-wrap items-center gap-1">
            <Button type="button" variant="ghost" size="icon" title="Align Left" onClick={() => applyAlignment('left')}>
              <AlignLeft className="h-4 w-4" />
            </Button>
            <Button type="button" variant="ghost" size="icon" title="Center Horizontally" onClick={() => applyAlignment('center_h')}>
              <AlignCenterHorizontal className="h-4 w-4" />
            </Button>
            <Button type="button" variant="ghost" size="icon" title="Align Right" onClick={() => applyAlignment('right')}>
              <AlignRight className="h-4 w-4" />
            </Button>
            <Button type="button" variant="ghost" size="icon" title="Align Top" onClick={() => applyAlignment('top')}>
              <AlignStartVertical className="h-4 w-4" />
            </Button>
            <Button type="button" variant="ghost" size="icon" title="Center Vertically" onClick={() => applyAlignment('center_v')}>
              <AlignCenterVertical className="h-4 w-4" />
            </Button>
            <Button type="button" variant="ghost" size="icon" title="Align Bottom" onClick={() => applyAlignment('bottom')}>
              <AlignEndVertical className="h-4 w-4" />
            </Button>
            <Button type="button" variant="ghost" size="icon" title="Distribute Horizontally" onClick={() => applyAlignment('distribute_h')}>
              <Columns3 className="h-4 w-4" />
            </Button>
            <Button type="button" variant="ghost" size="icon" title="Distribute Vertically" onClick={() => applyAlignment('distribute_v')}>
              <Rows3 className="h-4 w-4" />
            </Button>
            {selectedItem && (
              <>
                <div className="mx-1 h-5 w-px bg-slate-200" />
                <Button type="button" variant="outline" size="sm" onClick={() => updateSelectedScale(0.9)}>
                  -10%
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={() => updateSelectedScale(1.1)}>
                  +10%
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const updated = layout.items.map((it) =>
                      it.id === selectedItem.id ? { ...it, rotationDeg: (it.rotationDeg + 90) % 360 } : it
                    );
                    onChange({ ...layout, items: updated });
                  }}
                >
                  <RotateCw className="h-3.5 w-3.5" />
                </Button>
              </>
            )}
          </div>

          {onAutoArrange && (
            <Button type="button" variant="secondary" size="sm" onClick={onAutoArrange}>
              <Wand2 className="h-4 w-4" /> Auto-Arrange Sheet
            </Button>
          )}
        </div>
      )}

      {/* Visual Paper Canvas */}
      <div className="checker-bg max-h-[72vh] overflow-auto rounded-[14px] border border-[var(--color-border)] p-4 sm:p-6">
        <div
          ref={sheetRef}
          onPointerMove={handlePointerMove}
          onPointerUp={() => setDragState(null)}
          onPointerCancel={() => setDragState(null)}
          style={{ width: `${widthPx}px`, height: `${heightPx}px` }}
          className={`relative mx-auto shrink-0 bg-white shadow-xl ring-1 ring-slate-300 ${
            !readOnly && dragState ? 'touch-none' : ''
          }`}
        >
          {/* Printable Margin Guide */}
          <div
            style={{
              left: `${(layout.printableAreaMm.x / layout.sheetWidthMm) * 100}%`,
              top: `${(layout.printableAreaMm.y / layout.sheetHeightMm) * 100}%`,
              width: `${(layout.printableAreaMm.width / layout.sheetWidthMm) * 100}%`,
              height: `${(layout.printableAreaMm.height / layout.sheetHeightMm) * 100}%`,
            }}
            className="pointer-events-none absolute border border-dashed border-sky-400/70"
          />

          {/* Items on active sheet */}
          {itemsOnSheet.map((item: SheetItem) => {
            const file = fileMap.get(item.fileId);
            const imgUrl = file?.signed_processed_url || file?.signed_original_url;
            const isPdf = file?.mime_type === 'application/pdf';
            const showAsImage = Boolean(imgUrl && !isPdf && isImageFile(file));
            const isSelected = selectedItem?.id === item.id;

            return (
              <div
                key={item.id}
                onPointerDown={(e) => {
                  setSelectedId(item.id);
                  if (readOnly) return;
                  e.preventDefault();
                  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                  setDragState({
                    itemId: item.id,
                    startX: e.clientX,
                    startY: e.clientY,
                    origXMm: item.xMm,
                    origYMm: item.yMm,
                  });
                }}
                style={{
                  left: `${(item.xMm / layout.sheetWidthMm) * 100}%`,
                  top: `${(item.yMm / layout.sheetHeightMm) * 100}%`,
                  width: `${(item.widthMm / layout.sheetWidthMm) * 100}%`,
                  height: `${(item.heightMm / layout.sheetHeightMm) * 100}%`,
                  zIndex: item.zIndex,
                }}
                className={`absolute flex items-center justify-center overflow-hidden bg-slate-50 transition-shadow ${
                  !readOnly ? 'cursor-move touch-none' : ''
                } ${
                  isSelected && !readOnly
                    ? 'ring-2 ring-[var(--color-primary)] shadow-md'
                    : layout.cuttingGuides
                    ? 'border border-dashed border-slate-400'
                    : 'border border-slate-200'
                }`}
              >
                {showAsImage ? (
                  <ResilientImage
                    src={file?.signed_processed_url || file?.signed_original_url}
                    fallbackSrc={file?.signed_original_url}
                    alt={item.label || file?.file_name}
                    draggable={false}
                    style={{ transform: `rotate(${item.rotationDeg}deg)` }}
                    className="h-full w-full object-contain"
                  />
                ) : (
                  <div className="flex h-full w-full flex-col items-center justify-center bg-slate-100 p-2 text-center">
                    <span className="text-[11px] font-bold text-slate-700">
                      {file?.file_name || 'Document'}
                    </span>
                    <span className="text-[10px] text-slate-500">Page {item.pageNumber}</span>
                  </div>
                )}

                {item.side && item.side !== 'single' && (
                  <span className="pointer-events-none absolute left-1 top-1 rounded bg-slate-900/75 px-1.5 py-0.5 text-[9px] font-bold uppercase text-white">
                    {item.side}
                  </span>
                )}
              </div>
            );
          })}
        </div>

        {/* Sheet Metadata & Pagination */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-4 text-xs text-[var(--color-text-secondary)]">
          <span>
            Sheet: <strong className="text-[var(--color-text-primary)]">{layout.sheetWidthMm} × {layout.sheetHeightMm} mm</strong> ({layout.resolvedOrientation})
            {selectedItem && (
              <span className="ml-3 font-mono text-[11px] text-[var(--color-text-secondary)]">
                Item: X {selectedItem.xMm}mm, Y {selectedItem.yMm}mm · {selectedItem.widthMm}×{selectedItem.heightMm}mm
              </span>
            )}
          </span>

          {layout.totalSheets > 1 && (
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={activeSheet === 0}
                onClick={() => setActiveSheet((s) => Math.max(0, s - 1))}
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <span className="font-semibold">
                Sheet {activeSheet + 1} / {layout.totalSheets}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={activeSheet >= layout.totalSheets - 1}
                onClick={() => setActiveSheet((s) => Math.min(layout.totalSheets - 1, s + 1))}
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
