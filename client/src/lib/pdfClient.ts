import * as pdfjsLib from 'pdfjs-dist';
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker;

export interface PdfPagePreview {
  pageNumber: number;
  dataUrl: string;
  width: number;
  height: number;
}

export async function renderPdfPages(
  urlOrBuffer: string | ArrayBuffer,
  maxPages = 12,
  scale = 1.0
): Promise<{ totalPages: number; previews: PdfPagePreview[] }> {
  const loadingTask = pdfjsLib.getDocument(
    typeof urlOrBuffer === 'string' ? { url: urlOrBuffer } : { data: urlOrBuffer }
  );
  const pdf = await loadingTask.promise;
  const totalPages = pdf.numPages;
  const limit = Math.min(totalPages, maxPages);
  const previews: PdfPagePreview[] = [];

  for (let p = 1; p <= limit; p++) {
    const page = await pdf.getPage(p);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d')!;
    await page.render({ canvasContext: ctx, viewport }).promise;
    previews.push({
      pageNumber: p,
      dataUrl: canvas.toDataURL('image/jpeg', 0.85),
      width: canvas.width,
      height: canvas.height,
    });
  }

  return { totalPages, previews };
}
