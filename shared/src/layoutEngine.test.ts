import { describe, expect, it } from 'vitest';
import { DEFAULT_PRINT_SETTINGS } from './constants.js';
import { alignSheetItems, computeSmartLayout } from './layoutEngine.js';

describe('Smart A4 Sheet Layout Engine', () => {
  it('computes A4 layout for single document without clipping printable bounds', () => {
    const layout = computeSmartLayout(
      [{ fileId: 'f1', pageNumber: 1, widthPx: 1200, heightPx: 1600 }],
      { ...DEFAULT_PRINT_SETTINGS, paperSize: 'A4' },
      'document_printing'
    );

    expect(layout.sheetWidthMm).toBe(210);
    expect(layout.sheetHeightMm).toBe(297);
    expect(layout.totalSheets).toBe(1);
    expect(layout.items).toHaveLength(1);
    const item = layout.items[0];
    expect(item.xMm).toBeGreaterThanOrEqual(layout.printableAreaMm.x);
    expect(item.yMm).toBeGreaterThanOrEqual(layout.printableAreaMm.y);
    expect(item.xMm + item.widthMm).toBeLessThanOrEqual(layout.printableAreaMm.x + layout.printableAreaMm.width + 0.05);
    expect(item.yMm + item.heightMm).toBeLessThanOrEqual(layout.printableAreaMm.y + layout.printableAreaMm.height + 0.05);
  });

  it('arranges 4 front+back ID card sets onto A4 with cutting guides', () => {
    const layout = computeSmartLayout(
      [
        { fileId: 'front', pageNumber: 1, widthPx: 1000, heightPx: 630, side: 'front' },
        { fileId: 'back', pageNumber: 1, widthPx: 1000, heightPx: 630, side: 'back' },
      ],
      {
        ...DEFAULT_PRINT_SETTINGS,
        paperSize: 'A4',
        idCardPreset: 'four_sets',
        idCardCuttingGuides: true,
      },
      'id_card_front_back'
    );

    expect(layout.items).toHaveLength(8);
    expect(layout.cuttingGuides).toBe(true);
    expect(layout.totalSheets).toBe(1);
    expect(layout.items.filter((i) => i.side === 'front')).toHaveLength(4);
    expect(layout.items.filter((i) => i.side === 'back')).toHaveLength(4);
  });

  it('tiles passport photos onto 4x6 sheet', () => {
    const layout = computeSmartLayout(
      [{ fileId: 'p1', pageNumber: 1, widthPx: 700, heightPx: 900 }],
      {
        ...DEFAULT_PRINT_SETTINGS,
        paperSize: 'PHOTO_4X6',
        photoWidthMm: 35,
        photoHeightMm: 45,
        photosPerSheet: 4,
      },
      'passport_photo'
    );

    expect(layout.items).toHaveLength(4);
    expect(layout.totalSheets).toBe(1);
  });

  it('aligns sheet items horizontally to center', () => {
    const layout = computeSmartLayout(
      [{ fileId: 'f1', pageNumber: 1, widthPx: 800, heightPx: 800 }],
      { ...DEFAULT_PRINT_SETTINGS, paperSize: 'A4' },
      'document_printing'
    );
    layout.items[0].xMm = 12;
    const aligned = alignSheetItems(layout, [layout.items[0].id], 'center_h');
    const expectedX =
      layout.printableAreaMm.x + (layout.printableAreaMm.width - aligned.items[0].widthMm) / 2;
    expect(aligned.items[0].xMm).toBeCloseTo(expectedX, 1);
  });
});
