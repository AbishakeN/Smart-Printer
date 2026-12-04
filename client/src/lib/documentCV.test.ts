import { describe, expect, it } from 'vitest';
import type { DocumentCorners } from '@smartprint/shared';
import { areCornersStable } from './documentCV';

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
});
