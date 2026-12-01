import { PAPER_DIMENSIONS_MM } from './constants.js';
import type {
  LayoutSettings,
  Orientation,
  PaperSize,
  PrintSettings,
  ServiceType,
  SheetItem,
} from './types.js';

export interface SourcePageSpec {
  fileId: string;
  pageNumber: number;
  widthPx: number;
  heightPx: number;
  side?: 'front' | 'back' | 'single';
  label?: string;
}

/**
 * Resolves physical sheet dimensions in millimeters after applying orientation.
 */
export function resolveSheetDimensionsMm(
  paperSize: PaperSize,
  orientation: Orientation,
  customWidthMm?: number,
  customHeightMm?: number,
  contentAspectHint?: number
): { widthMm: number; heightMm: number; resolvedOrientation: 'portrait' | 'landscape' } {
  const base =
    paperSize === 'CUSTOM'
      ? { width: customWidthMm ?? 210, height: customHeightMm ?? 297 }
      : PAPER_DIMENSIONS_MM[paperSize];

  const minSide = Math.min(base.width, base.height);
  const maxSide = Math.max(base.width, base.height);

  let resolvedOrientation: 'portrait' | 'landscape' = 'portrait';
  if (orientation === 'landscape') {
    resolvedOrientation = 'landscape';
  } else if (orientation === 'portrait') {
    resolvedOrientation = 'portrait';
  } else if (contentAspectHint && contentAspectHint > 1.15) {
    resolvedOrientation = 'landscape';
  }

  return resolvedOrientation === 'landscape'
    ? { widthMm: maxSide, heightMm: minSide, resolvedOrientation }
    : { widthMm: minSide, heightMm: maxSide, resolvedOrientation };
}

/**
 * Parses page range strings like "1-3, 5, 7-8" into sorted 1-based page numbers.
 */
export function parsePageRange(rangeStr: string | undefined, maxPages: number): number[] {
  if (!rangeStr || !rangeStr.trim()) {
    return Array.from({ length: maxPages }, (_, i) => i + 1);
  }
  const pages = new Set<number>();
  for (const part of rangeStr.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (trimmed.includes('-')) {
      const [startStr, endStr] = trimmed.split('-');
      const start = Math.max(1, parseInt(startStr, 10));
      const end = Math.min(maxPages, parseInt(endStr, 10));
      if (!Number.isNaN(start) && !Number.isNaN(end) && start <= end) {
        for (let p = start; p <= end; p++) pages.add(p);
      }
    } else {
      const p = parseInt(trimmed, 10);
      if (!Number.isNaN(p) && p >= 1 && p <= maxPages) pages.add(p);
    }
  }
  const result = Array.from(pages).sort((a, b) => a - b);
  return result.length > 0 ? result : Array.from({ length: maxPages }, (_, i) => i + 1);
}

/**
 * Smart A4 / Sheet Layout Engine.
 * Arranges documents, multi-page PDFs, images, ID card front/back sets, and passport photos
 * within printable bounds without unintended clipping.
 */
export function computeSmartLayout(
  pages: SourcePageSpec[],
  settings: PrintSettings,
  serviceType: ServiceType
): LayoutSettings {
  const firstAspect = pages[0] ? pages[0].widthPx / Math.max(1, pages[0].heightPx) : 0.707;
  const forcePortrait =
    serviceType === 'id_card_front_back' ||
    serviceType === 'id_card_printing' ||
    serviceType === 'passport_photo';

  const { widthMm, heightMm, resolvedOrientation } = resolveSheetDimensionsMm(
    settings.paperSize,
    forcePortrait && settings.orientation === 'auto' ? 'portrait' : settings.orientation,
    settings.customWidthMm,
    settings.customHeightMm,
    forcePortrait ? 0.707 : firstAspect
  );

  const margins = settings.borderless
    ? { top: 0, right: 0, bottom: 0, left: 0 }
    : settings.marginsMm;

  const printableX = Math.min(margins.left, widthMm * 0.25);
  const printableY = Math.min(margins.top, heightMm * 0.25);
  const printableWidth = Math.max(20, widthMm - margins.left - margins.right);
  const printableHeight = Math.max(20, heightMm - margins.top - margins.bottom);

  const printableAreaMm = {
    x: round2(printableX),
    y: round2(printableY),
    width: round2(printableWidth),
    height: round2(printableHeight),
  };

  if (pages.length === 0) {
    return {
      sheetWidthMm: round2(widthMm),
      sheetHeightMm: round2(heightMm),
      resolvedOrientation,
      printableAreaMm,
      totalSheets: 1,
      cuttingGuides: Boolean(settings.idCardCuttingGuides),
      items: [],
    };
  }

  // Dedicated ID Card Front & Back Layout
  if (serviceType === 'id_card_front_back' || serviceType === 'id_card_printing') {
    return computeIdCardLayout(pages, settings, widthMm, heightMm, resolvedOrientation, printableAreaMm);
  }

  // Dedicated Passport / Multi-Photo Grid Layout
  if (serviceType === 'passport_photo' || (serviceType === 'photo_printing' && (settings.photosPerSheet ?? 1) > 1)) {
    return computePhotoGridLayout(pages, settings, widthMm, heightMm, resolvedOrientation, printableAreaMm);
  }

  // General N-up / Document / Photo Layout
  const filteredPages = filterPagesByRange(pages, settings);
  const perSheet = settings.pagesPerSheet || 1;
  const { cols, rows } = getGridForNUp(perSheet, resolvedOrientation);
  const gapMm = perSheet > 1 ? 5 : 0;

  const cellWidth = (printableWidth - gapMm * (cols - 1)) / cols;
  const cellHeight = (printableHeight - gapMm * (rows - 1)) / rows;

  const items: SheetItem[] = [];
  filteredPages.forEach((page, idx) => {
    const sheetIndex = Math.floor(idx / perSheet);
    const slot = idx % perSheet;
    const col = slot % cols;
    const row = Math.floor(slot / cols);

    const cellX = printableX + col * (cellWidth + gapMm);
    const cellY = printableY + row * (cellHeight + gapMm);

    const aspect = page.widthPx / Math.max(1, page.heightPx);
    const { itemW, itemH } = fitBoxWithScaling(
      aspect,
      page.widthPx,
      page.heightPx,
      cellWidth,
      cellHeight,
      settings.scalingMode,
      settings.customScalePercent
    );

    const xMm = cellX + (cellWidth - itemW) / 2;
    const yMm = cellY + (cellHeight - itemH) / 2;

    items.push({
      id: `item-${sheetIndex}-${slot}-${page.fileId}-${page.pageNumber}`,
      fileId: page.fileId,
      pageNumber: page.pageNumber,
      label: page.label,
      side: page.side ?? 'single',
      sheetIndex,
      xMm: round2(Math.max(printableX, Math.min(printableX + printableWidth - itemW, xMm))),
      yMm: round2(Math.max(printableY, Math.min(printableY + printableHeight - itemH, yMm))),
      widthMm: round2(itemW),
      heightMm: round2(itemH),
      rotationDeg: 0,
      aspectRatio: round2(aspect),
      zIndex: idx + 1,
    });
  });

  const totalSheets = Math.max(1, Math.ceil(filteredPages.length / perSheet));
  return {
    sheetWidthMm: round2(widthMm),
    sheetHeightMm: round2(heightMm),
    resolvedOrientation,
    printableAreaMm,
    totalSheets,
    cuttingGuides: false,
    items,
  };
}

function computeIdCardLayout(
  pages: SourcePageSpec[],
  settings: PrintSettings,
  sheetWidthMm: number,
  sheetHeightMm: number,
  resolvedOrientation: 'portrait' | 'landscape',
  printableAreaMm: { x: number; y: number; width: number; height: number }
): LayoutSettings {
  const presetCountMap: Record<string, number> = {
    one_card: 1,
    two_sets: 2,
    four_sets: 4,
    eight_sets: 8,
  };
  const requestedSets =
    settings.idCardPreset && settings.idCardPreset !== 'custom'
      ? presetCountMap[settings.idCardPreset] ?? 1
      : settings.idCardSets ?? 1;

  const frontPage = pages.find((p) => p.side === 'front') ?? pages[0];
  const backPage = pages.find((p) => p.side === 'back') ?? (pages.length > 1 ? pages[1] : undefined);

  const cardW = Math.min(settings.idCardWidthMm ?? 85.6, (printableAreaMm.width - 8) / (backPage ? 2 : 1));
  const cardH = settings.idCardHeightMm ?? 53.98;
  const spacing = settings.idCardSpacingMm ?? 8;

  const items: SheetItem[] = [];
  const rowHeight = cardH + spacing;
  const maxRowsPerSheet = Math.max(1, Math.floor((printableAreaMm.height + spacing) / rowHeight));
  const pairCols = backPage ? 1 : requestedSets >= 4 ? 2 : 1;

  let setsPerSheet = maxRowsPerSheet * pairCols;
  if (!backPage && pairCols === 2) {
    // Single-sided ID cards can go 2 per row
    setsPerSheet = maxRowsPerSheet * 2;
  }

  for (let s = 0; s < requestedSets; s++) {
    const sheetIndex = Math.floor(s / setsPerSheet);
    const indexOnSheet = s % setsPerSheet;

    if (backPage) {
      // Front and back placed cleanly side-by-side horizontally per row
      const row = indexOnSheet;
      const totalPairWidth = cardW * 2 + spacing;
      const startX = printableAreaMm.x + Math.max(0, (printableAreaMm.width - totalPairWidth) / 2);
      const y = printableAreaMm.y + row * (cardH + spacing);

      items.push({
        id: `id-front-${s}`,
        fileId: frontPage.fileId,
        pageNumber: frontPage.pageNumber,
        label: `Set ${s + 1} - Front`,
        side: 'front',
        sheetIndex,
        xMm: round2(startX),
        yMm: round2(y),
        widthMm: round2(cardW),
        heightMm: round2(cardH),
        rotationDeg: 0,
        aspectRatio: round2(cardW / cardH),
        zIndex: items.length + 1,
      });

      items.push({
        id: `id-back-${s}`,
        fileId: backPage.fileId,
        pageNumber: backPage.pageNumber,
        label: `Set ${s + 1} - Back`,
        side: 'back',
        sheetIndex,
        xMm: round2(startX + cardW + spacing),
        yMm: round2(y),
        widthMm: round2(cardW),
        heightMm: round2(cardH),
        rotationDeg: 0,
        aspectRatio: round2(cardW / cardH),
        zIndex: items.length + 1,
      });
    } else {
      const cols = requestedSets >= 4 ? 2 : 1;
      const col = indexOnSheet % cols;
      const row = Math.floor(indexOnSheet / cols);
      const totalWidth = cols * cardW + (cols - 1) * spacing;
      const startX = printableAreaMm.x + Math.max(0, (printableAreaMm.width - totalWidth) / 2);
      const x = startX + col * (cardW + spacing);
      const y = printableAreaMm.y + row * (cardH + spacing);

      items.push({
        id: `id-single-${s}`,
        fileId: frontPage.fileId,
        pageNumber: frontPage.pageNumber,
        label: `ID Card #${s + 1}`,
        side: 'front',
        sheetIndex,
        xMm: round2(x),
        yMm: round2(y),
        widthMm: round2(cardW),
        heightMm: round2(cardH),
        rotationDeg: 0,
        aspectRatio: round2(cardW / cardH),
        zIndex: items.length + 1,
      });
    }
  }

  const totalSheets = Math.max(1, Math.ceil(requestedSets / setsPerSheet));
  return {
    sheetWidthMm: round2(sheetWidthMm),
    sheetHeightMm: round2(sheetHeightMm),
    resolvedOrientation,
    printableAreaMm,
    totalSheets,
    cuttingGuides: settings.idCardCuttingGuides ?? true,
    items,
  };
}

function computePhotoGridLayout(
  pages: SourcePageSpec[],
  settings: PrintSettings,
  sheetWidthMm: number,
  sheetHeightMm: number,
  resolvedOrientation: 'portrait' | 'landscape',
  printableAreaMm: { x: number; y: number; width: number; height: number }
): LayoutSettings {
  const photoW = Math.min(settings.photoWidthMm ?? 35, printableAreaMm.width);
  const photoH = Math.min(settings.photoHeightMm ?? 45, printableAreaMm.height);
  const spacing = settings.photoSpacingMm ?? 4;

  const cols = Math.max(1, Math.floor((printableAreaMm.width + spacing) / (photoW + spacing)));
  const rows = Math.max(1, Math.floor((printableAreaMm.height + spacing) / (photoH + spacing)));
  const capacityPerSheet = cols * rows;
  const totalPhotos = settings.photosPerSheet ?? capacityPerSheet;

  const items: SheetItem[] = [];
  const totalGridW = cols * photoW + (cols - 1) * spacing;
  const offsetX = printableAreaMm.x + Math.max(0, (printableAreaMm.width - totalGridW) / 2);

  for (let i = 0; i < totalPhotos; i++) {
    const source = pages[i % pages.length];
    const sheetIndex = Math.floor(i / capacityPerSheet);
    const slot = i % capacityPerSheet;
    const col = slot % cols;
    const row = Math.floor(slot / cols);

    items.push({
      id: `photo-${i}`,
      fileId: source.fileId,
      pageNumber: source.pageNumber,
      label: `Photo #${i + 1}`,
      side: 'single',
      sheetIndex,
      xMm: round2(offsetX + col * (photoW + spacing)),
      yMm: round2(printableAreaMm.y + row * (photoH + spacing)),
      widthMm: round2(photoW),
      heightMm: round2(photoH),
      rotationDeg: 0,
      aspectRatio: round2(photoW / photoH),
      zIndex: i + 1,
    });
  }

  return {
    sheetWidthMm: round2(sheetWidthMm),
    sheetHeightMm: round2(sheetHeightMm),
    resolvedOrientation,
    printableAreaMm,
    totalSheets: Math.max(1, Math.ceil(totalPhotos / capacityPerSheet)),
    cuttingGuides: true,
    items,
  };
}

function filterPagesByRange(pages: SourcePageSpec[], settings: PrintSettings): SourcePageSpec[] {
  if (settings.pageRangeMode !== 'selected' || !settings.selectedPages) return pages;
  const selected = new Set(parsePageRange(settings.selectedPages, pages.length));
  return pages.filter((_, idx) => selected.has(idx + 1));
}

function getGridForNUp(n: number, orientation: 'portrait' | 'landscape'): { cols: number; rows: number } {
  const map: Record<number, { cols: number; rows: number }> = {
    1: { cols: 1, rows: 1 },
    2: orientation === 'portrait' ? { cols: 1, rows: 2 } : { cols: 2, rows: 1 },
    4: { cols: 2, rows: 2 },
    6: orientation === 'portrait' ? { cols: 2, rows: 3 } : { cols: 3, rows: 2 },
    9: { cols: 3, rows: 3 },
    16: { cols: 4, rows: 4 },
  };
  return map[n] ?? { cols: 1, rows: 1 };
}

function fitBoxWithScaling(
  aspect: number,
  widthPx: number,
  heightPx: number,
  maxW: number,
  maxH: number,
  mode: PrintSettings['scalingMode'],
  customPercent: number
): { itemW: number; itemH: number } {
  if (mode === 'actual_size') {
    // Assume 96 DPI screen/photo reference if physical metadata missing, clamped to printable box
    const naturalW = (widthPx / 96) * 25.4;
    const naturalH = (heightPx / 96) * 25.4;
    if (naturalW <= maxW && naturalH <= maxH) {
      return { itemW: naturalW, itemH: naturalH };
    }
  }

  if (mode === 'fill_page') {
    // Cover box without overflowing printable bounds (maintains clean safe clamping)
    const scale = Math.min(maxW / Math.max(0.01, aspect), maxH);
    return { itemW: Math.min(maxW, scale * aspect), itemH: Math.min(maxH, scale) };
  }

  // Fit inside box preserving aspect ratio
  let itemW = maxW;
  let itemH = itemW / Math.max(0.05, aspect);
  if (itemH > maxH) {
    itemH = maxH;
    itemW = itemH * aspect;
  }

  if (mode === 'custom_scale') {
    const factor = Math.max(0.1, Math.min(4, customPercent / 100));
    itemW = Math.min(maxW, itemW * factor);
    itemH = Math.min(maxH, itemW / Math.max(0.05, aspect));
  }

  return { itemW, itemH };
}

export type AlignmentAction =
  | 'left'
  | 'right'
  | 'top'
  | 'bottom'
  | 'center_h'
  | 'center_v'
  | 'distribute_h'
  | 'distribute_v';

/**
 * Alignment tools for the interactive visual sheet editor.
 */
export function alignSheetItems(
  layout: LayoutSettings,
  selectedIds: string[],
  action: AlignmentAction
): LayoutSettings {
  const area = layout.printableAreaMm;
  const targets = layout.items.filter((it) => selectedIds.includes(it.id));
  if (targets.length === 0) return layout;

  const updated = layout.items.map((it) => ({ ...it }));
  const targetMap = new Map(updated.filter((it) => selectedIds.includes(it.id)).map((it) => [it.id, it]));

  if (action === 'left') {
    const anchor = targets.length > 1 ? Math.min(...targets.map((t) => t.xMm)) : area.x;
    for (const item of targetMap.values()) item.xMm = round2(Math.max(area.x, anchor));
  } else if (action === 'right') {
    const anchor =
      targets.length > 1 ? Math.max(...targets.map((t) => t.xMm + t.widthMm)) : area.x + area.width;
    for (const item of targetMap.values()) item.xMm = round2(Math.min(area.x + area.width, anchor) - item.widthMm);
  } else if (action === 'top') {
    const anchor = targets.length > 1 ? Math.min(...targets.map((t) => t.yMm)) : area.y;
    for (const item of targetMap.values()) item.yMm = round2(Math.max(area.y, anchor));
  } else if (action === 'bottom') {
    const anchor =
      targets.length > 1 ? Math.max(...targets.map((t) => t.yMm + t.heightMm)) : area.y + area.height;
    for (const item of targetMap.values()) item.yMm = round2(Math.min(area.y + area.height, anchor) - item.heightMm);
  } else if (action === 'center_h') {
    for (const item of targetMap.values()) {
      item.xMm = round2(area.x + (area.width - item.widthMm) / 2);
    }
  } else if (action === 'center_v') {
    for (const item of targetMap.values()) {
      item.yMm = round2(area.y + (area.height - item.heightMm) / 2);
    }
  } else if (action === 'distribute_h' && targets.length >= 3) {
    const sorted = Array.from(targetMap.values()).sort((a, b) => a.xMm - b.xMm);
    const minX = sorted[0].xMm;
    const maxRight = sorted[sorted.length - 1].xMm + sorted[sorted.length - 1].widthMm;
    const totalItemW = sorted.reduce((sum, i) => sum + i.widthMm, 0);
    const gap = Math.max(0, (maxRight - minX - totalItemW) / (sorted.length - 1));
    let cursor = minX;
    for (const item of sorted) {
      item.xMm = round2(cursor);
      cursor += item.widthMm + gap;
    }
  } else if (action === 'distribute_v' && targets.length >= 3) {
    const sorted = Array.from(targetMap.values()).sort((a, b) => a.yMm - b.yMm);
    const minY = sorted[0].yMm;
    const maxBottom = sorted[sorted.length - 1].yMm + sorted[sorted.length - 1].heightMm;
    const totalItemH = sorted.reduce((sum, i) => sum + i.heightMm, 0);
    const gap = Math.max(0, (maxBottom - minY - totalItemH) / (sorted.length - 1));
    let cursor = minY;
    for (const item of sorted) {
      item.yMm = round2(cursor);
      cursor += item.heightMm + gap;
    }
  }

  return { ...layout, items: updated };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
