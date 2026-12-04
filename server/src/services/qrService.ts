import QRCode from 'qrcode';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const qrArtifactCache = new Map<
  string,
  { pngDataUrl: string; pngBuffer: Buffer; svgString: string }
>();

export async function generateQrArtifacts(
  targetUrl: string,
  width = 512
): Promise<{
  pngDataUrl: string;
  pngBuffer: Buffer;
  svgString: string;
}> {
  const cacheKey = `${targetUrl}|${width}`;
  const cached = qrArtifactCache.get(cacheKey);
  if (cached) return cached;

  const [pngBuffer, svgString] = await Promise.all([
    QRCode.toBuffer(targetUrl, {
      type: 'png',
      width,
      margin: 2,
      errorCorrectionLevel: 'H',
      color: { dark: '#0f172a', light: '#ffffff' },
    }),
    QRCode.toString(targetUrl, {
      type: 'svg',
      margin: 2,
      errorCorrectionLevel: 'H',
      color: { dark: '#0f172a', light: '#ffffff' },
    }),
  ]);

  const pngDataUrl = `data:image/png;base64,${pngBuffer.toString('base64')}`;
  const result = { pngDataUrl, pngBuffer, svgString };
  if (qrArtifactCache.size > 200) qrArtifactCache.clear();
  qrArtifactCache.set(cacheKey, result);
  return result;
}

export async function generateQrPosterPdf(options: {
  shopName: string;
  label: string;
  instructions: string;
  targetUrl: string;
}): Promise<Buffer> {
  const { pngBuffer } = await generateQrArtifacts(options.targetUrl, 1024);
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([595.28, 841.89]); // A4
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);

  // Header accent bar
  page.drawRectangle({
    x: 0,
    y: 740,
    width: 595.28,
    height: 101.89,
    color: rgb(0.06, 0.09, 0.16),
  });

  page.drawText(options.shopName, {
    x: 48,
    y: 792,
    size: 24,
    font: fontBold,
    color: rgb(1, 1, 1),
  });

  page.drawText('SCAN TO PRINT INSTANTLY — NO APP REQUIRED', {
    x: 48,
    y: 765,
    size: 11,
    font: fontBold,
    color: rgb(0.38, 0.85, 0.98),
  });

  // QR Card frame
  page.drawRectangle({
    x: 97.64,
    y: 270,
    width: 400,
    height: 410,
    borderColor: rgb(0.85, 0.88, 0.92),
    borderWidth: 1.5,
    color: rgb(0.99, 0.99, 1),
  });

  const qrImg = await pdfDoc.embedPng(pngBuffer);
  page.drawImage(qrImg, {
    x: 137.64,
    y: 330,
    width: 320,
    height: 320,
  });

  page.drawText(options.label, {
    x: 138,
    y: 295,
    size: 13,
    font: fontBold,
    color: rgb(0.08, 0.11, 0.18),
  });

  // Instructions footer
  page.drawText('How it works:', {
    x: 48,
    y: 215,
    size: 13,
    font: fontBold,
    color: rgb(0.08, 0.11, 0.18),
  });

  const cleanInstr = options.instructions.replace(/[^\x20-\x7E]/g, ' ').slice(0, 220);
  page.drawText(cleanInstr, {
    x: 48,
    y: 192,
    size: 11,
    font: fontRegular,
    color: rgb(0.28, 0.33, 0.41),
    maxWidth: 499,
  });

  page.drawText(options.targetUrl, {
    x: 48,
    y: 72,
    size: 9.5,
    font: fontRegular,
    color: rgb(0.45, 0.5, 0.58),
  });

  const bytes = await pdfDoc.save();
  return Buffer.from(bytes);
}
