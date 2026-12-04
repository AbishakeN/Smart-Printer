import { describe, expect, it } from 'vitest';
import type { DocumentCorners } from '@smartprint/shared';
import { areCornersStable, detectDocumentCorners } from './documentCV';

interface PixelBuffer {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

function createMockCanvasEnvironment(sourceBuffer: PixelBuffer) {
  const prevDoc = globalThis.document;

  const createCanvas = () => {
    let w = sourceBuffer.width;
    let h = sourceBuffer.height;
    let buf = new Uint8ClampedArray(w * h * 4);
    const canvas = {
      get width() {
        return w;
      },
      set width(val: number) {
        w = val;
        buf = new Uint8ClampedArray(w * h * 4);
      },
      get height() {
        return h;
      },
      set height(val: number) {
        h = val;
        buf = new Uint8ClampedArray(w * h * 4);
      },
      getContext: () => ({
        drawImage: (_src: unknown, _dx: number, _dy: number, dw: number, dh: number) => {
          w = dw;
          h = dh;
          buf = new Uint8ClampedArray(dw * dh * 4);
          for (let y = 0; y < dh; y++) {
            const sy = Math.min(sourceBuffer.height - 1, Math.floor((y * sourceBuffer.height) / dh));
            for (let x = 0; x < dw; x++) {
              const sx = Math.min(sourceBuffer.width - 1, Math.floor((x * sourceBuffer.width) / dw));
              const si = (sy * sourceBuffer.width + sx) * 4;
              const di = (y * dw + x) * 4;
              buf[di] = sourceBuffer.data[si];
              buf[di + 1] = sourceBuffer.data[si + 1];
              buf[di + 2] = sourceBuffer.data[si + 2];
              buf[di + 3] = 255;
            }
          }
        },
        getImageData: () => ({ data: buf, width: w, height: h }),
      }),
    };
    return canvas;
  };

  (globalThis as Record<string, unknown>).document = {
    createElement: (tag: string) => (tag === 'canvas' ? createCanvas() : {}),
  };

  return () => {
    (globalThis as Record<string, unknown>).document = prevDoc;
  };
}

function buildSyntheticDocumentCanvas(
  w: number,
  h: number,
  insideFn: (nx: number, ny: number) => boolean
): HTMLCanvasElement {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const ny = y / h;
    for (let x = 0; x < w; x++) {
      const nx = x / w;
      const i = (y * w + x) * 4;
      const isPaper = insideFn(nx, ny);
      // Dark wooden desk ~ (55, 45, 40), bright paper ~ (242, 240, 236) with simulated printed text rows
      const isInk =
        isPaper &&
        nx > 0.25 &&
        nx < 0.75 &&
        ny > 0.28 &&
        ny < 0.72 &&
        y % 12 < 4 &&
        x % 6 < 4;
      const val = isInk ? 35 : isPaper ? 242 : 52;
      data[i] = val;
      data[i + 1] = val;
      data[i + 2] = val;
      data[i + 3] = 255;
    }
  }
  return {
    width: w,
    height: h,
    _buffer: { width: w, height: h, data },
  } as unknown as HTMLCanvasElement & { _buffer: PixelBuffer };
}

describe('Document CV scanner helpers', () => {
  const baseCorners: DocumentCorners = {
    topLeft: { x: 0.1, y: 0.12 },
    topRight: { x: 0.88, y: 0.11 },
    bottomRight: { x: 0.9, y: 0.87 },
    bottomLeft: { x: 0.11, y: 0.88 },
  };

  it('detects stable corners within tolerance for Auto Capture', () => {
    const steady: DocumentCorners = {
      topLeft: { x: 0.11, y: 0.125 },
      topRight: { x: 0.875, y: 0.115 },
      bottomRight: { x: 0.895, y: 0.865 },
      bottomLeft: { x: 0.115, y: 0.875 },
    };
    expect(areCornersStable(baseCorners, steady)).toBe(true);
  });

  it('rejects shaky corners exceeding tolerance before Auto Capture', () => {
    const shaky: DocumentCorners = {
      ...baseCorners,
      topRight: { x: 0.96, y: 0.18 },
    };
    expect(areCornersStable(baseCorners, shaky)).toBe(false);
  });

  it('detects outer document rectangle corners even with interior printed ink rows', () => {
    const mockSource = buildSyntheticDocumentCanvas(180, 180, (nx, ny) => {
      return nx >= 0.15 && nx <= 0.85 && ny >= 0.12 && ny <= 0.88;
    }) as HTMLCanvasElement & { _buffer: PixelBuffer };

    const cleanup = createMockCanvasEnvironment(mockSource._buffer);
    try {
      const res = detectDocumentCorners(mockSource);
      expect(res.detected).toBe(true);
      expect(res.confidence).toBeGreaterThan(0.6);
      expect(Math.abs(res.corners.topLeft.x - 0.15)).toBeLessThan(0.05);
      expect(Math.abs(res.corners.topLeft.y - 0.12)).toBeLessThan(0.05);
      expect(Math.abs(res.corners.bottomRight.x - 0.85)).toBeLessThan(0.05);
      expect(Math.abs(res.corners.bottomRight.y - 0.88)).toBeLessThan(0.05);
    } finally {
      cleanup();
    }
  });

  it('detects skewed quadrilateral document edges cleanly', () => {
    const mockSource = buildSyntheticDocumentCanvas(180, 180, (nx, ny) => {
      const leftEdge = 0.2 - 0.06 * ny;
      const rightEdge = 0.8 + 0.06 * ny;
      const topEdge = 0.15 + 0.04 * nx;
      const bottomEdge = 0.85 - 0.04 * nx;
      return nx >= leftEdge && nx <= rightEdge && ny >= topEdge && ny <= bottomEdge;
    }) as HTMLCanvasElement & { _buffer: PixelBuffer };

    const cleanup = createMockCanvasEnvironment(mockSource._buffer);
    try {
      const res = detectDocumentCorners(mockSource);
      expect(res.detected).toBe(true);
      expect(res.corners.bottomRight.x - res.corners.bottomLeft.x).toBeGreaterThan(
        res.corners.topRight.x - res.corners.topLeft.x
      );
    } finally {
      cleanup();
    }
  });
});
