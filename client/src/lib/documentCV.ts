import type { DocumentCorners, EditSettings, Point2D } from '@smartprint/shared';

export interface DetectionResult {
  corners: DocumentCorners;
  detected: boolean;
  confidence: number;
  estimatedSkewDeg: number;
}

/**
 * Loads an image URL or Blob URL into an HTMLImageElement cleanly for canvas processing.
 * Falls back to a CORS fetch -> ObjectURL if Chromium's HTTP cache lacks CORS headers.
 */
export async function loadImageElement(src: string): Promise<HTMLImageElement> {
  const tryDirect = (url: string, useCors: boolean) =>
    new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      if (useCors) img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Failed to load image for processing'));
      img.src = url;
    });

  const isLocalBlobOrData = src.startsWith('blob:') || src.startsWith('data:');
  try {
    return await tryDirect(src, !isLocalBlobOrData);
  } catch (err) {
    if (isLocalBlobOrData) throw err;
    const response = await fetch(src, { mode: 'cors', cache: 'no-store' });
    if (!response.ok) {
      throw new Error(`Image fetch failed (${response.status})`);
    }
    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    try {
      return await tryDirect(objectUrl, false);
    } finally {
      // Wait briefly so canvas draws cleanly before revoking if synchronous
      setTimeout(() => URL.revokeObjectURL(objectUrl), 15000);
    }
  }
}

interface LineModel {
  // Represents a*x + b*y + c = 0 (normalized so a^2 + b^2 = 1)
  a: number;
  b: number;
  c: number;
  inliers: number;
}

function fitRobustLine(points: Array<{ x: number; y: number }>, maxDist = 3.5): LineModel | null {
  if (points.length < 4) return null;
  let best: LineModel | null = null;

  const n = points.length;
  // Deterministic pair sampling across the rays to run in <1ms without randomness
  const step = Math.max(1, Math.floor(n / 12));
  for (let i = 0; i < n; i += step) {
    for (let j = i + step; j < n; j += step) {
      const p1 = points[i];
      const p2 = points[j];
      const dx = p2.x - p1.x;
      const dy = p2.y - p1.y;
      const len = Math.hypot(dx, dy);
      if (len < 6) continue;

      const a = -dy / len;
      const b = dx / len;
      const c = -(a * p1.x + b * p1.y);

      let inliers = 0;
      for (let k = 0; k < n; k++) {
        const d = Math.abs(a * points[k].x + b * points[k].y + c);
        if (d <= maxDist) inliers++;
      }

      if (!best || inliers > best.inliers) {
        best = { a, b, c, inliers };
      }
    }
  }

  if (!best || best.inliers < Math.max(3, Math.floor(n * 0.28))) return null;

  // Refine line using least-squares over inlier points
  const inlierPts = points.filter((p) => Math.abs(best!.a * p.x + best!.b * p.y + best!.c) <= maxDist);
  if (inlierPts.length < 3) return best;

  let mx = 0;
  let my = 0;
  for (const p of inlierPts) {
    mx += p.x;
    my += p.y;
  }
  mx /= inlierPts.length;
  my /= inlierPts.length;

  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const p of inlierPts) {
    const ux = p.x - mx;
    const uy = p.y - my;
    sxx += ux * ux;
    syy += uy * uy;
    sxy += ux * uy;
  }

  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  // Tangent direction is (cos theta, sin theta), so normal is (-sin theta, cos theta)
  const a = -Math.sin(theta);
  const b = Math.cos(theta);
  const c = -(a * mx + b * my);
  return { a, b, c, inliers: inlierPts.length };
}

function intersectLines(l1: LineModel, l2: LineModel): { x: number; y: number } | null {
  const det = l1.a * l2.b - l2.a * l1.b;
  if (Math.abs(det) < 1e-4) return null;
  return {
    x: (l1.b * l2.c - l2.b * l1.c) / det,
    y: (l2.a * l1.c - l1.a * l2.c) / det,
  };
}

/**
 * Fast, robust document boundary, 4-corner & skew detector.
 * Uses contrast-normalized 3x3 smoothed Sobel edges + 4-side inward ray casting
 * with RANSAC line fitting & intersection (falling back to quantile extremal quad).
 */
export function detectDocumentCorners(source: HTMLImageElement | HTMLCanvasElement): DetectionResult {
  const isImg = typeof HTMLImageElement !== 'undefined' && source instanceof HTMLImageElement;
  const srcW = isImg ? source.naturalWidth : source.width;
  const srcH = isImg ? source.naturalHeight : source.height;

  const fallbackCorners: DocumentCorners = {
    topLeft: { x: 0.05, y: 0.05 },
    topRight: { x: 0.95, y: 0.05 },
    bottomRight: { x: 0.95, y: 0.95 },
    bottomLeft: { x: 0.05, y: 0.95 },
  };

  if (!srcW || !srcH) {
    return { corners: fallbackCorners, detected: false, confidence: 0, estimatedSkewDeg: 0 };
  }

  const maxDim = 180;
  const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
  const w = Math.max(36, Math.round(srcW * scale));
  const h = Math.max(36, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { corners: fallbackCorners, detected: false, confidence: 0, estimatedSkewDeg: 0 };
  }
  ctx.drawImage(source, 0, 0, w, h);

  const { data } = ctx.getImageData(0, 0, w, h);
  const totalPx = w * h;
  const gray = new Float32Array(totalPx);

  let minL = 255;
  let maxL = 0;
  for (let i = 0; i < totalPx; i++) {
    const idx = i * 4;
    const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
    gray[i] = lum;
    if (lum < minL) minL = lum;
    if (lum > maxL) maxL = lum;
  }

  // Contrast-stretch luminance so low-contrast lighting still reveals document borders
  const span = Math.max(24, maxL - minL);
  const invSpan = 255 / span;
  for (let i = 0; i < totalPx; i++) {
    gray[i] = (gray[i] - minL) * invSpan;
  }

  // 3x3 box smooth to remove paper texture & camera grain
  const smooth = new Float32Array(totalPx);
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const i = row + x;
      smooth[i] =
        (gray[i - w - 1] +
          gray[i - w] +
          gray[i - w + 1] +
          gray[i - 1] +
          gray[i] +
          gray[i + 1] +
          gray[i + w - 1] +
          gray[i + w] +
          gray[i + w + 1]) *
        0.111111;
    }
  }

  // Compute Sobel gradient magnitude
  const mags = new Float32Array(totalPx);
  let magSum = 0;
  let maxMag = 0;
  for (let y = 2; y < h - 2; y++) {
    const row = y * w;
    for (let x = 2; x < w - 2; x++) {
      const i = row + x;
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
      if (mag > maxMag) maxMag = mag;
    }
  }

  const meanMag = magSum / totalPx;
  const edgeThreshold = Math.max(28, Math.min(maxMag * 0.35, meanMag * 2.1));
  const margin = Math.max(4, Math.round(Math.min(w, h) * 0.03));

  // Cast inward rays from all 4 borders to trace the outer document boundary (ignoring interior text!)
  const raySamples = 28;
  const topHits: Array<{ x: number; y: number }> = [];
  const bottomHits: Array<{ x: number; y: number }> = [];
  const leftHits: Array<{ x: number; y: number }> = [];
  const rightHits: Array<{ x: number; y: number }> = [];

  for (let s = 0; s < raySamples; s++) {
    const frac = 0.1 + (0.8 * s) / (raySamples - 1);
    const rx = Math.round(frac * (w - 1));
    const ry = Math.round(frac * (h - 1));

    // Top -> down (stop at first outer boundary edge in top half)
    for (let y = margin; y < Math.floor(h * 0.55); y++) {
      if (mags[y * w + rx] > edgeThreshold) {
        topHits.push({ x: rx, y });
        break;
      }
    }
    // Bottom -> up
    for (let y = h - margin - 1; y > Math.floor(h * 0.45); y--) {
      if (mags[y * w + rx] > edgeThreshold) {
        bottomHits.push({ x: rx, y });
        break;
      }
    }
    // Left -> right
    for (let x = margin; x < Math.floor(w * 0.55); x++) {
      if (mags[ry * w + x] > edgeThreshold) {
        leftHits.push({ x, y: ry });
        break;
      }
    }
    // Right -> left
    for (let x = w - margin - 1; x > Math.floor(w * 0.45); x--) {
      if (mags[ry * w + x] > edgeThreshold) {
        rightHits.push({ x, y: ry });
        break;
      }
    }
  }

  const topLine = fitRobustLine(topHits);
  const bottomLine = fitRobustLine(bottomHits);
  const leftLine = fitRobustLine(leftHits);
  const rightLine = fitRobustLine(rightHits);

  let corners: DocumentCorners | null = null;
  let confidence = 0;

  if (topLine && bottomLine && leftLine && rightLine) {
    const tl = intersectLines(topLine, leftLine);
    const tr = intersectLines(topLine, rightLine);
    const br = intersectLines(bottomLine, rightLine);
    const bl = intersectLines(bottomLine, leftLine);

    if (tl && tr && br && bl) {
      const candidate: DocumentCorners = {
        topLeft: { x: clamp01(tl.x / w), y: clamp01(tl.y / h) },
        topRight: { x: clamp01(tr.x / w), y: clamp01(tr.y / h) },
        bottomRight: { x: clamp01(br.x / w), y: clamp01(br.y / h) },
        bottomLeft: { x: clamp01(bl.x / w), y: clamp01(bl.y / h) },
      };
      const area = quadArea(candidate);
      if (isValidConvexQuad(candidate) && area >= 0.1 && area <= 0.96) {
        corners = candidate;
        const inlierRatio =
          (topLine.inliers + bottomLine.inliers + leftLine.inliers + rightLine.inliers) /
          (raySamples * 4);
        confidence = Math.min(0.98, 0.58 + inlierRatio * 0.42);
      }
    }
  }

  // Fallback: quantile-filtered extremal projection over all boundary hits
  if (!corners) {
    const allHits = [...topHits, ...bottomHits, ...leftHits, ...rightHits];
    if (allHits.length < 16) {
      return { corners: fallbackCorners, detected: false, confidence: 0.15, estimatedSkewDeg: 0 };
    }

    let tl = allHits[0];
    let br = allHits[0];
    let tr = allHits[0];
    let bl = allHits[0];
    let minSum = Infinity;
    let maxSum = -Infinity;
    let maxDiff = -Infinity;
    let minDiff = Infinity;

    for (const pt of allHits) {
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

    const candidate: DocumentCorners = {
      topLeft: { x: clamp01(tl.x / w), y: clamp01(tl.y / h) },
      topRight: { x: clamp01(tr.x / w), y: clamp01(tr.y / h) },
      bottomRight: { x: clamp01(br.x / w), y: clamp01(br.y / h) },
      bottomLeft: { x: clamp01(bl.x / w), y: clamp01(bl.y / h) },
    };
    const area = quadArea(candidate);
    if (!isValidConvexQuad(candidate) || area < 0.12 || area > 0.96) {
      return { corners: fallbackCorners, detected: false, confidence: 0.25, estimatedSkewDeg: 0 };
    }
    corners = candidate;
    confidence = Math.min(0.86, 0.5 + area * 0.35);
  }

  const dx = (corners.topRight.x - corners.topLeft.x) * srcW;
  const dy = (corners.topRight.y - corners.topLeft.y) * srcH;
  const skew = Math.round(((Math.atan2(dy, Math.max(1, dx)) * 180) / Math.PI) * 10) / 10;

  return {
    corners,
    detected: true,
    confidence,
    estimatedSkewDeg: Math.abs(skew) <= 25 ? -skew : 0,
  };
}

/**
 * Solves 3x3 perspective homography and warps the quadrilateral region to a clean rectangle.
 */
export function warpPerspectiveToCanvas(
  source: HTMLImageElement | HTMLCanvasElement,
  corners: DocumentCorners,
  maxOutputDim = 1500
): HTMLCanvasElement {
  const isImg = typeof HTMLImageElement !== 'undefined' && source instanceof HTMLImageElement;
  const srcW = isImg ? source.naturalWidth : source.width;
  const srcH = isImg ? source.naturalHeight : source.height;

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

  const h = computeHomography(
    [
      { x: 0, y: 0 },
      { x: dstW, y: 0 },
      { x: dstW, y: dstH },
      { x: 0, y: dstH },
    ],
    [p0, p1, p2, p3]
  );

  const h0 = h[0], h1 = h[1], h2 = h[2];
  const h3 = h[3], h4 = h[4], h5 = h[5];
  const h6 = h[6], h7 = h[7];
  const maxX = srcW - 1;
  const maxY = srcH - 1;
  const rowStride = srcW * 4;

  // Unrolled RGB bilinear warp for ~3x faster frame response
  for (let v = 0; v < dstH; v++) {
    const baseNumX = h1 * v + h2;
    const baseNumY = h4 * v + h5;
    const baseDenom = h7 * v + 1;
    let dstIdx = v * dstW * 4;

    for (let u = 0; u < dstW; u++) {
      const denom = h6 * u + baseDenom;
      const sx = (h0 * u + baseNumX) / denom;
      const sy = (h3 * u + baseNumY) / denom;

      const x0 = sx | 0;
      const y0 = sy | 0;

      if (sx >= 0 && x0 < maxX && sy >= 0 && y0 < maxY) {
        const fx = sx - x0;
        const fy = sy - y0;
        const invFx = 1 - fx;
        const invFy = 1 - fy;
        const w00 = invFx * invFy;
        const w10 = fx * invFy;
        const w01 = invFx * fy;
        const w11 = fx * fy;

        const i00 = y0 * rowStride + x0 * 4;
        const i10 = i00 + 4;
        const i01 = i00 + rowStride;
        const i11 = i01 + 4;

        dstData[dstIdx] = (srcData[i00] * w00 + srcData[i10] * w10 + srcData[i01] * w01 + srcData[i11] * w11) | 0;
        dstData[dstIdx + 1] =
          (srcData[i00 + 1] * w00 + srcData[i10 + 1] * w10 + srcData[i01 + 1] * w01 + srcData[i11 + 1] * w11) | 0;
        dstData[dstIdx + 2] =
          (srcData[i00 + 2] * w00 + srcData[i10 + 2] * w10 + srcData[i01 + 2] * w01 + srcData[i11 + 2] * w11) | 0;
        dstData[dstIdx + 3] = 255;
      } else {
        dstData[dstIdx] = 255;
        dstData[dstIdx + 1] = 255;
        dstData[dstIdx + 2] = 255;
        dstData[dstIdx + 3] = 255;
      }
      dstIdx += 4;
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
  maxPreviewDim = 720
): HTMLCanvasElement {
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

  const hasColorEdits =
    (edit.brightness || 0) !== 0 ||
    (edit.contrast || 0) !== 0 ||
    (edit.saturation || 0) !== 0 ||
    edit.filter !== 'original' ||
    edit.whiteBackgroundCleanup;

  if (hasColorEdits) {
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
      let r = (d[i] + brightnessOffset - 128) * contrastFactor + 128;
      let g = (d[i + 1] + brightnessOffset - 128) * contrastFactor + 128;
      let b = (d[i + 2] + brightnessOffset - 128) * contrastFactor + 128;

      if (satFactor !== 1) {
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        r = lum + (r - lum) * satFactor;
        g = lum + (g - lum) * satFactor;
        b = lum + (b - lum) * satFactor;
      }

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
  }

  if (edit.sharpness && edit.sharpness > 0) {
    applySharpen(working.getContext('2d')!, working.width, working.height, edit.sharpness / 100);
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

function isValidConvexQuad(c: DocumentCorners): boolean {
  return (
    c.topLeft.x < c.topRight.x &&
    c.bottomLeft.x < c.bottomRight.x &&
    c.topLeft.y < c.bottomLeft.y &&
    c.topRight.y < c.bottomRight.y
  );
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
