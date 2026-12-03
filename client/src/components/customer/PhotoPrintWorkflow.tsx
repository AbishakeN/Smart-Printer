import React from 'react';
import type { PrintSettings } from '@smartprint/shared';
import { Input, Select } from '@/components/ui/Primitives';

export function PhotoPrintWorkflow({
  isPassport,
  printSettings,
  onSettingsChange,
}: {
  isPassport: boolean;
  printSettings: PrintSettings;
  onSettingsChange: (next: PrintSettings) => void;
}) {
  const applyPreset = (w: number, h: number, paper: PrintSettings['paperSize'], count: number) => {
    onSettingsChange({
      ...printSettings,
      paperSize: paper,
      colourMode: 'colour',
      photoWidthMm: w,
      photoHeightMm: h,
      photosPerSheet: count,
    });
  };

  return (
    <div className="space-y-4 rounded-[14px] border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
      <h4 className="text-sm font-semibold">
        {isPassport ? 'Passport Photo Sheet Setup' : 'Photo Print Dimensions & Layout'}
      </h4>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => applyPreset(35, 45, 'PHOTO_4X6', 8)}
          className="rounded-[10px] border border-[var(--color-border)] px-3 py-2 text-xs font-semibold transition hover:bg-[var(--color-surface-subtle)]"
        >
          Passport 35×45 mm (8 on 4×6)
        </button>
        <button
          type="button"
          onClick={() => applyPreset(50.8, 50.8, 'PHOTO_4X6', 6)}
          className="rounded-[10px] border border-[var(--color-border)] px-3 py-2 text-xs font-semibold transition hover:bg-[var(--color-surface-subtle)]"
        >
          US/India 2×2 in (6 on 4×6)
        </button>
        <button
          type="button"
          onClick={() => applyPreset(35, 45, 'A4', 24)}
          className="rounded-[10px] border border-[var(--color-border)] px-3 py-2 text-xs font-semibold transition hover:bg-[var(--color-surface-subtle)]"
        >
          24 Passports on A4
        </button>
        <button
          type="button"
          onClick={() => applyPreset(101.6, 152.4, 'PHOTO_4X6', 1)}
          className="rounded-[10px] border border-[var(--color-border)] px-3 py-2 text-xs font-semibold transition hover:bg-[var(--color-surface-subtle)]"
        >
          Full 4×6 in Photo
        </button>
        <button
          type="button"
          onClick={() => applyPreset(127, 177.8, 'PHOTO_5X7', 1)}
          className="rounded-[10px] border border-[var(--color-border)] px-3 py-2 text-xs font-semibold transition hover:bg-[var(--color-surface-subtle)]"
        >
          Full 5×7 in Photo
        </button>
      </div>

      <div className="grid gap-3 sm:grid-cols-4">
        <div>
          <label className="mb-1 block text-xs font-semibold text-[var(--color-text-secondary)]">Sheet Size</label>
          <Select
            value={printSettings.paperSize}
            onChange={(e) =>
              onSettingsChange({
                ...printSettings,
                paperSize: e.target.value as PrintSettings['paperSize'],
              })
            }
          >
            <option value="PHOTO_4X6">4 × 6 inch</option>
            <option value="PHOTO_5X7">5 × 7 inch</option>
            <option value="A4">A4 Sheet</option>
            <option value="A5">A5 Sheet</option>
          </Select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-[var(--color-text-secondary)]">Photo Width (mm)</label>
          <Input
            type="number"
            min={15}
            max={280}
            value={printSettings.photoWidthMm ?? 35}
            onChange={(e) =>
              onSettingsChange({ ...printSettings, photoWidthMm: Number(e.target.value) || 35 })
            }
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-[var(--color-text-secondary)]">Photo Height (mm)</label>
          <Input
            type="number"
            min={15}
            max={380}
            value={printSettings.photoHeightMm ?? 45}
            onChange={(e) =>
              onSettingsChange({ ...printSettings, photoHeightMm: Number(e.target.value) || 45 })
            }
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-[var(--color-text-secondary)]">Photos / Sheet</label>
          <Input
            type="number"
            min={1}
            max={48}
            value={printSettings.photosPerSheet ?? 8}
            onChange={(e) =>
              onSettingsChange({
                ...printSettings,
                photosPerSheet: Math.max(1, Math.min(48, Number(e.target.value))),
              })
            }
          />
        </div>
      </div>
    </div>
  );
}
