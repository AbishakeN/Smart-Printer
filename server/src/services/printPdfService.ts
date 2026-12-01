import { PDFDocument, rgb } from 'pdf-lib';
import sharp from 'sharp';
import type { LayoutSettings, PrintJobFile, PrintSettings } from '@smartprint/shared';
import { downloadPrivateObject } from './storageService.js';

const MM_TO_PT = 72 / 25.4;

/**
 * Generates an exact print-ready PDF matching LayoutSettings and PrintSettings.
 * Used for both Print Preview downloads and approved printer dispatch.
 */
export async function generatePrintReadyPdf(
  files: PrintJobFile[],
  layout: LayoutSettings,
  printSettings: PrintSettings
): Promise<Buffer> {
  const outDoc = await PDFDocument.create();
  const sheetW = layout.sheetWidthMm * MM_TO_PT;
  const sheetH = layout.sheetHeightMm * MM_TO_PT;

  // Create target sheets
  const pages = Array.from({ length: Math.max(1, layout.totalSheets) }, () =>
    outDoc.addPage([sheetW, sheetH])
  );

  // Cache loaded source buffers & embedded assets
  const fileBufferCache = new Map<string, Buffer>();
  const sourcePdfCache = new Map<string, PDFDocument>();

  for (const file of files) {
    const pathToUse = file.processed_path || file.original_path;
    const buf = await downloadPrivateObject(pathToUse);
    fileBufferCache.set(file.id, buf);
    if (file.mime_type === 'application/pdf' || pathToUse.toLowerCase().endsWith('.pdf')) {
      try {
        sourcePdfCache.set(file.id, await PDFDocument.load(buf));
      } catch {
        // Non-PDF buffer handled below
      }
    }
  }

  for (const item of layout.items) {
    const page = pages[item.sheetIndex];
    if (!page) continue;

    const xPt = item.xMm * MM_TO_PT;
    const wPt = item.widthMm * MM_TO_PT;
    const hPt = item.heightMm * MM_TO_PT;
    // PDF origin is bottom-left; layout origin is top-left
    const yPt = sheetH - (item.yMm + item.heightMm) * MM_TO_PT;

    const srcPdf = sourcePdfCache.get(item.fileId);
    if (srcPdf) {
      const pageIdx = Math.max(0, Math.min(srcPdf.getPageCount() - 1, item.pageNumber - 1));
      const [embeddedPage] = await outDoc.embedPdf(srcPdf, [pageIdx]);
      page.drawPage(embeddedPage, {
        x: xPt,
        y: yPt,
        width: wPt,
        height: hPt,
      });
    } else {
      let imgBuf = fileBufferCache.get(item.fileId);
      if (imgBuf) {
        let imgPipeline = sharp(imgBuf);
        if (item.rotationDeg && Math.abs(item.rotationDeg % 360) > 0.1) {
          imgPipeline = imgPipeline.rotate(item.rotationDeg, {
            background: { r: 255, g: 255, b: 255, alpha: 1 },
          });
        }
        if (printSettings.colourMode === 'grayscale') {
          imgBuf = await imgPipeline.grayscale().png().toBuffer();
        } else if (printSettings.colourMode === 'bw') {
          imgBuf = await imgPipeline.grayscale().threshold(155).png().toBuffer();
        } else {
          imgBuf = await imgPipeline.png().toBuffer();
        }
        const embeddedImg = await outDoc.embedPng(imgBuf);
        page.drawImage(embeddedImg, {
          x: xPt,
          y: yPt,
          width: wPt,
          height: hPt,
        });
      }
    }

    if (printSettings.border) {
      page.drawRectangle({
        x: xPt,
        y: yPt,
        width: wPt,
        height: hPt,
        borderColor: rgb(0.25, 0.25, 0.3),
        borderWidth: 0.75,
      });
    }

    if (layout.cuttingGuides) {
      drawCornerCropMarks(page, xPt, yPt, wPt, hPt);
    }
  }

  // Handle copies if > 1 by duplicating pages cleanly for physical spoolers
  const copies = Math.max(1, Math.min(50, printSettings.copies || 1));
  if (copies > 1) {
    const baseIndices = outDoc.getPageIndices();
    for (let c = 1; c < copies; c++) {
      const copied = await outDoc.copyPages(outDoc, baseIndices);
      for (const cp of copied) outDoc.addPage(cp);
    }
  }

  const bytes = await outDoc.save();
  return Buffer.from(bytes);
}

function drawCornerCropMarks(
  page: ReturnType<PDFDocument['addPage']>,
  x: number,
  y: number,
  w: number,
  h: number
): void {
  const mark = 6;
  const gap = 2;
  const color = rgb(0.45, 0.45, 0.5);
  const thickness = 0.5;

  const corners = [
    // bottom-left
    [
      { x1: x - gap - mark, y1: y, x2: x - gap, y2: y },
      { x1: x, y1: y - gap - mark, x2: x, y2: y - gap },
    ],
    // bottom-right
    [
      { x1: x + w + gap, y1: y, x2: x + w + gap + mark, y2: y },
      { x1: x + w, y1: y - gap - mark, x2: x + w, y2: y - gap },
    ],
    // top-left
    [
      { x1: x - gap - mark, y1: y + h, x2: x - gap, y2: y + h },
      { x1: x, y1: y + h + gap, x2: x, y2: y + h + gap + mark },
    ],
    // top-right
    [
      { x1: x + w + gap, y1: y + h, x2: x + w + gap + mark, y2: y + h },
      { x1: x + w, y1: y + h + gap, x2: x + w, y2: y + h + gap + mark },
    ],
  ];

  for (const pair of corners) {
    for (const seg of pair) {
      page.drawLine({
        start: { x: seg.x1, y: seg.y1 },
        end: { x: seg.x2, y: seg.y2 },
        thickness,
        color,
      });
    }
  }
}
