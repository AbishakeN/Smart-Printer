import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import mammoth from 'mammoth';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import sharp from 'sharp';
import * as XLSX from 'xlsx';
import type { EditSettings } from '@smartprint/shared';
import { env } from '../config/env.js';
import { AppError } from '../middleware/errorHandler.js';

const execFileAsync = promisify(execFile);

export interface ProcessedUploadResult {
  processedBuffer: Buffer;
  processedMime: string;
  processedExt: string;
  pageCount: number;
  widthPx: number;
  heightPx: number;
  conversionMethod: string;
}

let libreOfficeAvailableCache: boolean | null = null;

export async function isLibreOfficeAvailable(): Promise<boolean> {
  if (libreOfficeAvailableCache !== null) return libreOfficeAvailableCache;
  try {
    await execFileAsync(env.LIBREOFFICE_PATH, ['--version'], { timeout: 4000 });
    libreOfficeAvailableCache = true;
  } catch {
    libreOfficeAvailableCache = false;
  }
  return libreOfficeAvailableCache;
}

async function convertViaLibreOffice(buffer: Buffer, ext: string): Promise<Buffer> {
  const available = await isLibreOfficeAvailable();
  if (!available) {
    throw new AppError(
      `Direct .${ext} conversion requires LibreOffice headless on the server. Please export or convert your .${ext} file to PDF and upload the PDF instead.`,
      422,
      'CONVERSION_REQUIRES_LIBREOFFICE'
    );
  }
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'smartprint-lo-'));
  const inputPath = path.join(tmpDir, `input.${ext}`);
  try {
    await fs.writeFile(inputPath, buffer);
    await execFileAsync(
      env.LIBREOFFICE_PATH,
      ['--headless', '--convert-to', 'pdf', '--outdir', tmpDir, inputPath],
      { timeout: 45000 }
    );
    const outputPath = path.join(tmpDir, 'input.pdf');
    return await fs.readFile(outputPath);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

async function renderTextLinesToPdf(lines: string[], title?: string): Promise<Buffer> {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const pageW = 595.28; // A4 pt
  const pageH = 841.89;
  const margin = 48;
  const fontSize = 10.5;
  const lineHeight = 14.5;
  const maxWidth = pageW - margin * 2;

  const wrapped: string[] = [];
  for (const rawLine of lines) {
    const clean = rawLine.replace(/[^\x20-\x7E\n\t]/g, ' ').replace(/\t/g, '    ');
    if (clean.length === 0) {
      wrapped.push('');
      continue;
    }
    const words = clean.split(' ');
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
        current = candidate;
      } else {
        if (current) wrapped.push(current);
        current = word;
      }
    }
    if (current) wrapped.push(current);
  }

  let page = pdfDoc.addPage([pageW, pageH]);
  let y = pageH - margin;
  if (title) {
    page.drawText(title.replace(/[^\x20-\x7E]/g, ' '), {
      x: margin,
      y,
      size: 13,
      font: boldFont,
      color: rgb(0.1, 0.12, 0.16),
    });
    y -= 24;
  }

  for (const line of wrapped) {
    if (y < margin + lineHeight) {
      page = pdfDoc.addPage([pageW, pageH]);
      y = pageH - margin;
    }
    if (line.length > 0) {
      page.drawText(line, { x: margin, y, size: fontSize, font, color: rgb(0.12, 0.14, 0.18) });
    }
    y -= lineHeight;
  }

  const bytes = await pdfDoc.save();
  return Buffer.from(bytes);
}

/**
 * Inspects and normalizes an uploaded file into a printable image (PNG) or PDF,
 * returning accurate page counts & dimensions. Never fakes support for unconvertible formats.
 */
export async function processUploadedDocument(
  buffer: Buffer,
  ext: string,
  originalName: string
): Promise<ProcessedUploadResult> {
  const lowerExt = ext.toLowerCase();

  // 1. Native PDF
  if (lowerExt === 'pdf') {
    try {
      const pdfDoc = await PDFDocument.load(buffer, { ignoreEncryption: false });
      const pages = pdfDoc.getPages();
      const first = pages[0];
      const size = first ? first.getSize() : { width: 595, height: 842 };
      return {
        processedBuffer: buffer,
        processedMime: 'application/pdf',
        processedExt: 'pdf',
        pageCount: Math.max(1, pages.length),
        widthPx: Math.round(size.width * 2),
        heightPx: Math.round(size.height * 2),
        conversionMethod: 'native_pdf',
      };
    } catch {
      throw new AppError(
        'This PDF appears encrypted or corrupted. Please unlock or re-export the PDF and upload again.',
        422,
        'PDF_LOAD_FAILED'
      );
    }
  }

  // 2. Raster images via Sharp (fast single-pipeline normalize + resize bound for speedy uploads)
  if (['jpg', 'jpeg', 'png', 'webp', 'tiff', 'tif', 'heic'].includes(lowerExt)) {
    try {
      const rotated = sharp(buffer).rotate(); // auto-apply EXIF orientation
      const meta = await rotated.metadata();
      const usePng = Boolean(meta.hasAlpha && lowerExt !== 'jpg' && lowerExt !== 'jpeg' && lowerExt !== 'heic');

      const pipeline = rotated.resize({
        width: 3000,
        height: 3000,
        fit: 'inside',
        withoutEnlargement: true,
      });

      const { data: processedBuffer, info } = usePng
        ? await pipeline.png({ compressionLevel: 4 }).toBuffer({ resolveWithObject: true })
        : await pipeline.jpeg({ quality: 90 }).toBuffer({ resolveWithObject: true });

      return {
        processedBuffer,
        processedMime: usePng ? 'image/png' : 'image/jpeg',
        processedExt: usePng ? 'png' : 'jpg',
        pageCount: 1,
        widthPx: info.width || meta.width || 1200,
        heightPx: info.height || meta.height || 1600,
        conversionMethod: lowerExt === 'heic' ? 'sharp_heic' : 'sharp_image',
      };
    } catch {
      if (lowerExt === 'heic') {
        throw new AppError(
          'HEIC decoding is not supported on this server build. Please save or convert your photo as JPG/PNG or PDF.',
          422,
          'HEIC_CONVERSION_UNAVAILABLE'
        );
      }
      throw new AppError(`Could not decode .${lowerExt} image file.`, 422, 'IMAGE_DECODE_FAILED');
    }
  }

  // 3. Plain Text
  if (lowerExt === 'txt') {
    const text = buffer.toString('utf8');
    const pdfBuf = await renderTextLinesToPdf(text.split(/\r?\n/), originalName);
    const pdfDoc = await PDFDocument.load(pdfBuf);
    return {
      processedBuffer: pdfBuf,
      processedMime: 'application/pdf',
      processedExt: 'pdf',
      pageCount: pdfDoc.getPageCount(),
      widthPx: 1190,
      heightPx: 1684,
      conversionMethod: 'txt_to_pdf',
    };
  }

  // 4. CSV / XLS / XLSX -> LibreOffice if available, else SheetJS table to PDF
  if (['csv', 'xls', 'xlsx'].includes(lowerExt)) {
    if (await isLibreOfficeAvailable()) {
      const pdfBuf = await convertViaLibreOffice(buffer, lowerExt);
      const pdfDoc = await PDFDocument.load(pdfBuf);
      return {
        processedBuffer: pdfBuf,
        processedMime: 'application/pdf',
        processedExt: 'pdf',
        pageCount: pdfDoc.getPageCount(),
        widthPx: 1190,
        heightPx: 1684,
        conversionMethod: 'libreoffice_pdf',
      };
    }
    const workbook = XLSX.read(buffer, { type: 'buffer' });
    const lines: string[] = [];
    for (const sheetName of workbook.SheetNames) {
      lines.push(`=== Sheet: ${sheetName} ===`);
      const csv = XLSX.utils.sheet_to_csv(workbook.Sheets[sheetName]);
      lines.push(...csv.split(/\r?\n/).map((row) => row.split(',').join('  |  ')));
      lines.push('');
    }
    const pdfBuf = await renderTextLinesToPdf(lines, originalName);
    const pdfDoc = await PDFDocument.load(pdfBuf);
    return {
      processedBuffer: pdfBuf,
      processedMime: 'application/pdf',
      processedExt: 'pdf',
      pageCount: pdfDoc.getPageCount(),
      widthPx: 1190,
      heightPx: 1684,
      conversionMethod: 'sheetjs_to_pdf',
    };
  }

  // 5. DOCX -> LibreOffice if available, else Mammoth text extraction to clean PDF
  if (lowerExt === 'docx') {
    if (await isLibreOfficeAvailable()) {
      const pdfBuf = await convertViaLibreOffice(buffer, 'docx');
      const pdfDoc = await PDFDocument.load(pdfBuf);
      return {
        processedBuffer: pdfBuf,
        processedMime: 'application/pdf',
        processedExt: 'pdf',
        pageCount: pdfDoc.getPageCount(),
        widthPx: 1190,
        heightPx: 1684,
        conversionMethod: 'libreoffice_pdf',
      };
    }
    const { value } = await mammoth.extractRawText({ buffer });
    const pdfBuf = await renderTextLinesToPdf(value.split(/\r?\n/), originalName);
    const pdfDoc = await PDFDocument.load(pdfBuf);
    return {
      processedBuffer: pdfBuf,
      processedMime: 'application/pdf',
      processedExt: 'pdf',
      pageCount: pdfDoc.getPageCount(),
      widthPx: 1190,
      heightPx: 1684,
      conversionMethod: 'mammoth_text_to_pdf',
    };
  }

  // 6. DOC / RTF / ODT / PPT / PPTX -> Requires LibreOffice headless
  if (['doc', 'rtf', 'odt', 'ppt', 'pptx'].includes(lowerExt)) {
    const pdfBuf = await convertViaLibreOffice(buffer, lowerExt);
    const pdfDoc = await PDFDocument.load(pdfBuf);
    return {
      processedBuffer: pdfBuf,
      processedMime: 'application/pdf',
      processedExt: 'pdf',
      pageCount: pdfDoc.getPageCount(),
      widthPx: 1190,
      heightPx: 1684,
      conversionMethod: 'libreoffice_pdf',
    };
  }

  throw new AppError(
    `File format .${lowerExt} cannot be processed directly. Please convert it to PDF and re-upload.`,
    415,
    'UNSUPPORTED_FORMAT'
  );
}

/**
 * Applies server-side Sharp adjustments (crop, rotate, brightness/contrast/saturation, sharpness, filters)
 * to an image buffer while keeping the original file untouched in storage.
 */
export async function applyImageEditsWithSharp(
  imageBuffer: Buffer,
  edit: EditSettings
): Promise<{ buffer: Buffer; widthPx: number; heightPx: number }> {
  let pipeline = sharp(imageBuffer).rotate();
  const baseMeta = await pipeline.metadata();
  const origW = baseMeta.width ?? 1200;
  const origH = baseMeta.height ?? 1600;

  if (edit.crop) {
    const left = Math.max(0, Math.min(origW - 2, Math.round(edit.crop.x * origW)));
    const top = Math.max(0, Math.min(origH - 2, Math.round(edit.crop.y * origH)));
    const width = Math.max(2, Math.min(origW - left, Math.round(edit.crop.width * origW)));
    const height = Math.max(2, Math.min(origH - top, Math.round(edit.crop.height * origH)));
    pipeline = pipeline.extract({ left, top, width, height });
  }

  const totalAngle = (edit.rotationDeg || 0) + (edit.straightenDeg || 0);
  if (Math.abs(totalAngle) > 0.05) {
    pipeline = pipeline.rotate(totalAngle, { background: { r: 255, g: 255, b: 255, alpha: 1 } });
  }

  const brightnessFactor = Math.max(0.2, 1 + (edit.brightness || 0) / 100);
  const saturationFactor = Math.max(0, 1 + (edit.saturation || 0) / 100);
  pipeline = pipeline.modulate({
    brightness: brightnessFactor,
    saturation: saturationFactor,
  });

  if (edit.contrast && edit.contrast !== 0) {
    const slope = Math.max(0.25, 1 + edit.contrast / 100);
    const intercept = 128 * (1 - slope);
    pipeline = pipeline.linear(slope, intercept);
  }

  if (edit.sharpness && edit.sharpness > 0) {
    pipeline = pipeline.sharpen(0.5 + (edit.sharpness / 100) * 2.5);
  }

  if (edit.whiteBackgroundCleanup || edit.filter === 'document_enhance') {
    pipeline = pipeline.normalize().linear(1.12, -10);
  }

  if (edit.filter === 'grayscale') {
    pipeline = pipeline.grayscale();
  } else if (edit.filter === 'bw_high_contrast') {
    pipeline = pipeline.grayscale().threshold(155);
  }

  const outBuf = await pipeline.png({ quality: 95 }).toBuffer();
  const outMeta = await sharp(outBuf).metadata();
  return {
    buffer: outBuf,
    widthPx: outMeta.width ?? origW,
    heightPx: outMeta.height ?? origH,
  };
}
