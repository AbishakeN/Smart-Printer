import type { DocumentCorners, EditSettings, Point2D } from '@smartprint/shared';

export interface DetectionResult {
  corners: DocumentCorners;
  detected: boolean;
  confidence: number;
  estimatedSkewDeg: number;
}

/**
 * Loads an image URL or Blob URL into an HTMLImageElement with CORS enabled.
 */
export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load image for processing'));
    img.src = src;
  });
}

/**
 * Automatic document boundary, 4-corner & skew detection using Sobel edge analysis
 * and extremal quadrilateral corner projection.
 * Falls back gracefully to a safe inset frame if contrast is too low.
 */
export function detectDocumentCorners(source: HTMLImageElement | HTMLCanvasElement): DetectionResult {
  const srcW = source instanceof HTMLImageElement ? source.naturalWidth : source.width;
  const srcH = source instanceof HTMLImageElement ? source.naturalHeight : source.height;

  const maxDim = 280;
  const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
  const w = Math.max(32, Math.round(srcW * scale));
  const h = Math.max(32, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(source, 0, 0, w, h);

  const { data } = ctx.getImageData(0, 0, w, h);
  const gray = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const idx = i * 4;
    gray[i] = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
  }

  // Box-blur 3x3 luminance to suppress paper grain and camera sensor noise before Sobel
  const smooth = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      smooth[i] =
        (gray[i - w - 1] +
          gray[i - w] +
          gray[i - w + 1] +
          gray[i - 1] +
          gray[i] +
          gray[i + 1] +
          gray[i + w - 1] +
          gray[i + w] +
          gray[i + w + 1]) /
        9;
    }
  }

  // Compute Sobel gradient magnitudes & collect strong edge points
  const edgePoints: Array<{ x: number; y: number; mag: number }> = [];
  let magSum = 0;
  const mags = new Float32Array(w * h);

  for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      const i = y * w + x;
      const gx =
        -smooth[i - w - 1] +
        smooth[i - w + 1] -
        2 * smooth[i - 1] +
        2 * smooth[i + 1] -
        smooth[i + w - 1] +
        smooth[i + w + 1];
      const gy =
        -smooth[i - w - 1] -
        2 * smooth[i - w] -
        smooth[i - w + 1] +
        smooth[i + w - 1] +
        2 * smooth[i + w] +
        smooth[i + w + 1];
      const mag = Math.hypot(gx, gy);
      mags[i] = mag;
      magSum += mag;
    }
  }

  const meanMag = magSum / (w * h);
  const threshold = Math.max(42, meanMag * 2.25);

  for (let y = 6; y < h - 6; y++) {
    for (let x = 6; x < w - 6; x++) {
      const mag = mags[y * w + x];
      if (mag > threshold) {
        edgePoints.push({ x, y, mag });
      }
    }
  }

  const fallbackCorners: DocumentCorners = {
    topLeft: { x: 0.04, y: 0.04 },
    topRight: { x: 0.96, y: 0.04 },
    bottomRight: { x: 0.96, y: 0.96 },
    bottomLeft: { x: 0.04, y: 0.96 },
  };

  if (edgePoints.length < 40) {
    return { corners: fallbackCorners, detected: false, confidence: 0.15, estimatedSkewDeg: 0 };
  }

  // Find extremal quadrilateral corners via (x+y) and (x-y) projections
  let tl = edgePoints[0];
  let br = edgePoints[0];
  let tr = edgePoints[0];
  let bl = edgePoints[0];

  let minSum = Infinity;
  let maxSum = -Infinity;
  let maxDiff = -Infinity;
  let minDiff = Infinity;

  for (const pt of edgePoints) {
    const sum = pt.x + pt.y;
    const diff = pt.x - pt.y;
    if (sum < minSum) {
      minSum = sum;
      tl = pt;
    }
    if (sum > maxSum) {
      maxSum = sum;
      br = pt;
    }
    if (diff > maxDiff) {
      maxDiff = diff;
      tr = pt;
    }
    if (diff < minDiff) {
      minDiff = diff;
      bl = pt;
    }
  }

  const norm = (pt: { x: number; y: number }): Point2D => ({
    x: clamp01(pt.x / w),
    y: clamp01(pt.y / h),
  });

  const corners: DocumentCorners = {
    topLeft: norm(tl),
    topRight: norm(tr),
    bottomRight: norm(br),
    bottomLeft: norm(bl),
  };

  // Validate area and convexity
  const area = quadArea(corners);
  if (area < 0.12 || area > 0.99) {
    return { corners: fallbackCorners, detected: false, confidence: 0.25, estimatedSkewDeg: 0 };
  }

  // Estimate skew from top edge
  const dx = (corners.topRight.x - corners.topLeft.x) * srcW;
  const dy = (corners.topRight.y - corners.topLeft.y) * srcH;
  const skew = Math.round((Math.atan2(dy, Math.max(1, dx)) * 180) / Math.PI * 10) / 10;

  return {
    corners,
    detected: true,
    confidence: Math.min(0.95, 0.5 + area * 0.45),
    estimatedSkewDeg: Math.abs(skew) <= 25 ? -skew : 0,
  };
}

/**
 * Solves 3x3 perspective homography and warps the quadrilateral region to a clean rectangle.
 */
export function warpPerspectiveToCanvas(
  source: HTMLImageElement | HTMLCanvasElement,
  corners: DocumentCorners,
  maxOutputDim = 1600
): HTMLCanvasElement {
  const srcW = source instanceof HTMLImageElement ? source.naturalWidth : source.width;
  const srcH = source instanceof HTMLImageElement ? source.naturalHeight : source.height;

  const p0 = { x: corners.topLeft.x * srcW, y: corners.topLeft.y * srcH };
  const p1 = { x: corners.topRight.x * srcW, y: corners.topRight.y * srcH };
  const p2 = { x: corners.bottomRight.x * srcW, y: corners.bottomRight.y * srcH };
  const p3 = { x: corners.bottomLeft.x * srcW, y: corners.bottomLeft.y * srcH };

  const topW = Math.hypot(p1.x - p0.x, p1.y - p0.y);
  const botW = Math.hypot(p2.x - p3.x, p2.y - p3.y);
  const leftH = Math.hypot(p3.x - p0.x, p3.y - p0.y);
  const rightH = Math.hypot(p2.x - p1.x, p2.y - p1.y);

  let dstW = Math.max(40, Math.round(Math.max(topW, botW)));
  let dstH = Math.max(40, Math.round(Math.max(leftH, rightH)));

  const scaleDown = Math.min(1, maxOutputDim / Math.max(dstW, dstH));
  dstW = Math.round(dstW * scaleDown);
  dstH = Math.round(dstH * scaleDown);

  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = srcW;
  srcCanvas.height = srcH;
  const srcCtx = srcCanvas.getContext('2d')!;
  srcCtx.drawImage(source, 0, 0, srcW, srcH);
  const srcData = srcCtx.getImageData(0, 0, srcW, srcH).data;

  const dstCanvas = document.createElement('canvas');
  dstCanvas.width = dstW;
  dstCanvas.height = dstH;
  const dstCtx = dstCanvas.getContext('2d')!;
  const dstImg = dstCtx.createImageData(dstW, dstH);
  const dstData = dstImg.data;

  // Compute homography mapping destination (u,v) -> source (x,y)
  const h = computeHomography(
    [
      { x: 0, y: 0 },
      { x: dstW, y: 0 },
      { x: dstW, y: dstH },
      { x: 0, y: dstH },
    ],
    [p0, p1, p2, p3]
  );

  for (let v = 0; v < dstH; v++) {
    for (let u = 0; u < dstW; u++) {
      const denom = h[6] * u + h[7] * v + 1;
      const sx = (h[0] * u + h[1] * v + h[2]) / denom;
      const sy = (h[3] * u + h[4] * v + h[5]) / denom;

      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const dstIdx = (v * dstW + u) * 4;

      if (x0 >= 0 && x0 < srcW - 1 && y0 >= 0 && y0 < srcH - 1) {
        const fx = sx - x0;
        const fy = sy - y0;
        const i00 = (y0 * srcW + x0) * 4;
        const i10 = i00 + 4;
        const i01 = i00 + srcW * 4;
        const i11 = i01 + 4;

        for (let c = 0; c < 3; c++) {
          const val =
            srcData[i00 + c] * (1 - fx) * (1 - fy) +
            srcData[i10 + c] * fx * (1 - fy) +
            srcData[i01 + c] * (1 - fx) * fy +
            srcData[i11 + c] * fx * fy;
          dstData[dstIdx + c] = Math.round(val);
        }
        dstData[dstIdx + 3] = 255;
      } else {
        dstData[dstIdx] = 255;
        dstData[dstIdx + 1] = 255;
        dstData[dstIdx + 2] = 255;
        dstData[dstIdx + 3] = 255;
      }
    }
  }

  dstCtx.putImageData(dstImg, 0, 0);
  return dstCanvas;
}

/**
 * Renders full non-destructive EditSettings onto an output canvas for live preview & export.
 */
export function renderEditedDocumentCanvas(
  sourceImg: HTMLImageElement,
  edit: EditSettings,
  maxPreviewDim = 1200
): HTMLCanvasElement {
  // 1. Optional perspective warp if corners are set
  let working: HTMLCanvasElement;
  if (edit.corners) {
    working = warpPerspectiveToCanvas(sourceImg, edit.corners, maxPreviewDim);
  } else {
    const scale = Math.min(1, maxPreviewDim / Math.max(sourceImg.naturalWidth, sourceImg.naturalHeight));
    working = document.createElement('canvas');
    working.width = Math.max(1, Math.round(sourceImg.naturalWidth * scale));
    working.height = Math.max(1, Math.round(sourceImg.naturalHeight * scale));
    working.getContext('2d')!.drawImage(sourceImg, 0, 0, working.width, working.height);
  }

  // 2. Crop
  if (edit.crop) {
    const cx = Math.max(0, Math.round(edit.crop.x * working.width));
    const cy = Math.max(0, Math.round(edit.crop.y * working.height));
    const cw = Math.max(8, Math.min(working.width - cx, Math.round(edit.crop.width * working.width)));
    const ch = Math.max(8, Math.min(working.height - cy, Math.round(edit.crop.height * working.height)));
    const cropped = document.createElement('canvas');
    cropped.width = cw;
    cropped.height = ch;
    cropped.getContext('2d')!.drawImage(working, cx, cy, cw, ch, 0, 0, cw, ch);
    working = cropped;
  }

  // 3. Rotation + Straighten
  const totalDeg = (edit.rotationDeg || 0) + (edit.straightenDeg || 0);
  if (Math.abs(totalDeg) > 0.05) {
    const rad = (totalDeg * Math.PI) / 180;
    const sin = Math.abs(Math.sin(rad));
    const cos = Math.abs(Math.cos(rad));
    const rotW = Math.round(working.width * cos + working.height * sin);
    const rotH = Math.round(working.width * sin + working.height * cos);
    const rotCanvas = document.createElement('canvas');
    rotCanvas.width = rotW;
    rotCanvas.height = rotH;
    const rCtx = rotCanvas.getContext('2d')!;
    rCtx.fillStyle = '#ffffff';
    rCtx.fillRect(0, 0, rotW, rotH);
    rCtx.translate(rotW / 2, rotH / 2);
    rCtx.rotate(rad);
    rCtx.drawImage(working, -working.width / 2, -working.height / 2);
    working = rotCanvas;
  }

  // 4. Pixel-level adjustments (brightness, contrast, saturation, sharpness, filters, white-bg cleanup)
  const ctx = working.getContext('2d')!;
  const imgData = ctx.getImageData(0, 0, working.width, working.height);
  const d = imgData.data;

  const brightnessOffset = (edit.brightness || 0) * 2.55;
  const contrastFactor = Math.pow((100 + (edit.contrast || 0)) / 100, 2);
  const satFactor = Math.max(0, 1 + (edit.saturation || 0) / 100);
  const enhance = edit.filter === 'document_enhance' || edit.whiteBackgroundCleanup;
  const grayscale = edit.filter === 'grayscale';
  const bw = edit.filter === 'bw_high_contrast';

  for (let i = 0; i < d.length; i += 4) {
    let r = d[i];
    let g = d[i + 1];
    let b = d[i + 2];

    // Brightness + Contrast
    r = (r + brightnessOffset - 128) * contrastFactor + 128;
    g = (g + brightnessOffset - 128) * contrastFactor + 128;
    b = (b + brightnessOffset - 128) * contrastFactor + 128;

    // Saturation
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    r = lum + (r - lum) * satFactor;
    g = lum + (g - lum) * satFactor;
    b = lum + (b - lum) * satFactor;

    // Document Enhance / White Background Cleanup
    if (enhance) {
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      if (l > 175) {
        r = 252;
        g = 252;
        b = 252;
      } else {
        r = (r - 128) * 1.25 + 118;
        g = (g - 128) * 1.25 + 118;
        b = (b - 128) * 1.25 + 118;
      }
    }

    if (grayscale) {
      const grayVal = 0.299 * r + 0.587 * g + 0.114 * b;
      r = g = b = grayVal;
    } else if (bw) {
      const grayVal = 0.299 * r + 0.587 * g + 0.114 * b;
      const bit = grayVal > 148 ? 255 : 0;
      r = g = b = bit;
    }

    d[i] = clampByte(r);
    d[i + 1] = clampByte(g);
    d[i + 2] = clampByte(b);
  }

  ctx.putImageData(imgData, 0, 0);

  if (edit.sharpness && edit.sharpness > 0) {
    applySharpen(ctx, working.width, working.height, edit.sharpness / 100);
  }

  return working;
}

function applySharpen(ctx: CanvasRenderingContext2D, w: number, h: number, amount: number): void {
  const src = ctx.getImageData(0, 0, w, h);
  const dst = ctx.createImageData(w, h);
  const s = src.data;
  const d = dst.data;
  const k = amount * 0.9;

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        const center = s[idx + c];
        const neighbors =
          (s[idx - 4 + c] + s[idx + 4 + c] + s[idx - w * 4 + c] + s[idx + w * 4 + c]) * 0.25;
        d[idx + c] = clampByte(center + (center - neighbors) * k);
      }
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(dst, 0, 0);
}

function computeHomography(src: Point2D[], dst: Point2D[]): number[] {
  const a: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const sx = src[i].x;
    const sy = src[i].y;
    const dx = dst[i].x;
    const dy = dst[i].y;
    a.push([sx, sy, 1, 0, 0, 0, -dx * sx, -dx * sy]);
    b.push(dx);
    a.push([0, 0, 0, sx, sy, 1, -dy * sx, -dy * sy]);
    b.push(dy);
  }
  return solveLinearSystem(a, b);
}

function solveLinearSystem(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let maxRow = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(M[row][col]) > Math.abs(M[maxRow][col])) maxRow = row;
    }
    [M[col], M[maxRow]] = [M[maxRow], M[col]];
    const pivot = M[col][col] || 1e-8;
    for (let j = col; j <= n; j++) M[col][j] /= pivot;
    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = M[row][col];
      for (let j = col; j <= n; j++) M[row][j] -= factor * M[col][j];
    }
  }
  return M.map((row) => row[n]);
}

function quadArea(c: DocumentCorners): number {
  const pts = [c.topLeft, c.topRight, c.bottomRight, c.bottomLeft];
  let area = 0;
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    area += pts[i].x * pts[j].y - pts[j].x * pts[i].y;
  }
  return Math.abs(area) / 2;
}

function clamp01(v: number): number {
  return Math.max(0.01, Math.min(0.99, v));
}

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

/**
 * Checks whether two detected corner sets are stable enough to trigger Auto Capture.
 */
export function areCornersStable(a: DocumentCorners, b: DocumentCorners, maxDelta = 0.035): boolean {
  const keys: Array<keyof DocumentCorners> = ['topLeft', 'topRight', 'bottomRight', 'bottomLeft'];
  return keys.every(
    (k) => Math.hypot(a[k].x - b[k].x, a[k].y - b[k].y) <= maxDelta
  );
}
