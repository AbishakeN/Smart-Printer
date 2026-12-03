import React, { useState } from 'react';
import { AlertCircle, ChevronDown, ChevronUp, Minus, Plus } from 'lucide-react';
import {
  MARGIN_PRESETS_MM,
  PAPER_DIMENSIONS_MM,
  type MarginPreset,
  type PaperSize,
  type PrintSettings,
  type Printer,
} from '@smartprint/shared';
import { Input, Select } from '@/components/ui/Primitives';

export function PrintConfigPanel({
  settings,
  printers,
  onChange,
  simpleMode = false,
}: {
  settings: PrintSettings;
  printers: Printer[];
  onChange: (next: PrintSettings) => void;
  simpleMode?: boolean;
}) {
  const [showMore, setShowMore] = useState(!simpleMode);

  const selectedPrinter =
    printers.find((p) => p.id === settings.targetPrinterId) ??
    printers.find((p) => p.is_default) ??
    printers[0];

  const warnings: string[] = [];
  if (selectedPrinter) {
    if (settings.duplex && !selectedPrinter.capabilities.supportsDuplex) {
      warnings.push(`"${selectedPrinter.name}" does not support automatic double-sided (duplex) printing.`);
    }
    if (settings.borderless && !selectedPrinter.capabilities.supportsBorderless) {
      warnings.push(`"${selectedPrinter.name}" does not support borderless printing.`);
    }
    if (settings.colourMode === 'colour' && !selectedPrinter.capabilities.supportsColour) {
      warnings.push(`"${selectedPrinter.name}" is black & white only.`);
    }
    if (
      settings.paperSize !== 'CUSTOM' &&
      selectedPrinter.capabilities.paperSizes.length > 0 &&
      !selectedPrinter.capabilities.paperSizes.includes(settings.paperSize)
    ) {
      warnings.push(`"${selectedPrinter.name}" may not support ${settings.paperSize} paper.`);
    }
  }

  return (
    <div className="space-y-5 rounded-[14px] border border-[var(--color-border)] bg-[var(--color-surface)] p-4 sm:p-5">
      {warnings.length > 0 && (
        <div className="space-y-1 rounded-[10px] bg-[var(--color-warning-soft)] p-3 text-xs text-[var(--color-warning-text)]">
          {warnings.map((w) => (
            <div key={w} className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{w}</span>
            </div>
          ))}
        </div>
      )}

      {simpleMode ? (
        <div className="space-y-4">
          {/* Colour Mode Big Touch Pills */}
          <div>
            <label className="mb-2 block text-xs font-semibold">Print Colour</label>
            <div className="grid grid-cols-2 gap-2.5">
              {[
                { id: 'colour' as const, label: 'Colour' },
                { id: 'bw' as const, label: 'Black & White' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChange({ ...settings, colourMode: opt.id })}
                  className={`rounded-[10px] border py-3 text-sm font-semibold transition duration-150 ${
                    settings.colourMode === opt.id
                      ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)] text-[var(--color-primary)]'
                      : 'border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Copies Stepper + Sides */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-2 block text-xs font-semibold">Copies</label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onChange({ ...settings, copies: Math.max(1, settings.copies - 1) })}
                  className="flex h-11 w-11 items-center justify-center rounded-[10px] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] active:scale-95"
                >
                  <Minus className="h-4 w-4" />
                </button>
                <span className="flex h-11 flex-1 items-center justify-center rounded-[10px] border border-[var(--color-border)] bg-[var(--color-surface)] text-base font-semibold">
                  {settings.copies}
                </span>
                <button
                  type="button"
                  onClick={() => onChange({ ...settings, copies: Math.min(500, settings.copies + 1) })}
                  className="flex h-11 w-11 items-center justify-center rounded-[10px] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] active:scale-95"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div>
              <label className="mb-2 block text-xs font-semibold">Paper Sides</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => onChange({ ...settings, duplex: false })}
                  className={`h-11 rounded-[10px] border text-xs font-semibold transition duration-150 ${
                    !settings.duplex
                      ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)] text-[var(--color-primary)]'
                      : 'border-[var(--color-border)] hover:bg-[var(--color-surface-subtle)]'
                  }`}
                >
                  Single-Sided
                </button>
                <button
                  type="button"
                  onClick={() => onChange({ ...settings, duplex: true })}
                  className={`h-11 rounded-[10px] border text-xs font-semibold transition duration-150 ${
                    settings.duplex
                      ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)] text-[var(--color-primary)]'
                      : 'border-[var(--color-border)] hover:bg-[var(--color-surface-subtle)]'
                  }`}
                >
                  Double-Sided
                </button>
              </div>
            </div>
          </div>

          {/* Common Paper Sizes */}
          <div>
            <label className="mb-2 block text-xs font-semibold">Paper Size</label>
            <div className="grid grid-cols-4 gap-2">
              {(
                [
                  { id: 'A4', label: 'A4' },
                  { id: 'PHOTO_4X6', label: '4×6 Photo' },
                  { id: 'A3', label: 'A3' },
                  { id: 'LETTER', label: 'Letter' },
                ] as const
              ).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onChange({ ...settings, paperSize: p.id })}
                  className={`rounded-[10px] border py-2.5 text-xs font-semibold transition duration-150 ${
                    settings.paperSize === p.id
                      ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)] text-[var(--color-primary)]'
                      : 'border-[var(--color-border)] hover:bg-[var(--color-surface-subtle)]'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowMore((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--color-primary)] hover:underline"
          >
            {showMore ? (
              <>
                Hide extra options <ChevronUp className="h-4 w-4" />
              </>
            ) : (
              <>
                More options (Page range, Orientation, Scaling) <ChevronDown className="h-4 w-4" />
              </>
            )}
          </button>
        </div>
      ) : null}

      {showMore && (
        <div className={simpleMode ? 'space-y-4 border-t border-[var(--color-border)] pt-4' : 'space-y-5'}>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className="mb-1.5 block text-xs font-semibold">Paper Size</label>
              <Select
                value={settings.paperSize}
                onChange={(e) => onChange({ ...settings, paperSize: e.target.value as PaperSize })}
              >
                {Object.entries(PAPER_DIMENSIONS_MM).map(([key, info]) => (
                  <option key={key} value={key}>
                    {info.label}
                  </option>
                ))}
                <option value="CUSTOM">Custom Size (mm)</option>
              </Select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">Orientation</label>
              <Select
                value={settings.orientation}
                onChange={(e) =>
                  onChange({
                    ...settings,
                    orientation: e.target.value as PrintSettings['orientation'],
                  })
                }
              >
                <option value="auto">Automatic</option>
                <option value="portrait">Portrait</option>
                <option value="landscape">Landscape</option>
              </Select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">Colour Mode</label>
              <Select
                value={settings.colourMode}
                onChange={(e) =>
                  onChange({
                    ...settings,
                    colourMode: e.target.value as PrintSettings['colourMode'],
                  })
                }
              >
                <option value="colour">Colour</option>
                <option value="grayscale">Grayscale</option>
                <option value="bw">Black & White</option>
              </Select>
            </div>

            {!simpleMode && (
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">Copies</label>
                <Input
                  type="number"
                  min={1}
                  max={500}
                  value={settings.copies}
                  onChange={(e) =>
                    onChange({
                      ...settings,
                      copies: Math.max(1, Math.min(500, Number(e.target.value) || 1)),
                    })
                  }
                />
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">Pages per Sheet</label>
              <Select
                value={settings.pagesPerSheet}
                onChange={(e) =>
                  onChange({
                    ...settings,
                    pagesPerSheet: Number(e.target.value) as PrintSettings['pagesPerSheet'],
                  })
                }
              >
                {[1, 2, 4, 6, 9, 16].map((n) => (
                  <option key={n} value={n}>
                    {n} {n === 1 ? 'page per sheet' : 'pages per sheet'}
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">Scaling</label>
              <Select
                value={settings.scalingMode}
                onChange={(e) =>
                  onChange({
                    ...settings,
                    scalingMode: e.target.value as PrintSettings['scalingMode'],
                  })
                }
              >
                <option value="fit_page">Fit to Page</option>
                <option value="actual_size">Actual Size (100%)</option>
                <option value="fill_page">Fill Printable Area</option>
                <option value="custom_scale">Custom Scaling %</option>
              </Select>
            </div>
          </div>

          {settings.paperSize === 'CUSTOM' && (
            <div className="grid gap-4 rounded-xl bg-slate-50 p-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Custom Width (mm)
                </label>
                <Input
                  type="number"
                  min={20}
                  max={1200}
                  value={settings.customWidthMm ?? 210}
                  onChange={(e) =>
                    onChange({ ...settings, customWidthMm: Number(e.target.value) || 210 })
                  }
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Custom Height (mm)
                </label>
                <Input
                  type="number"
                  min={20}
                  max={1500}
                  value={settings.customHeightMm ?? 297}
                  onChange={(e) =>
                    onChange({ ...settings, customHeightMm: Number(e.target.value) || 297 })
                  }
                />
              </div>
            </div>
          )}

          {settings.scalingMode === 'custom_scale' && (
            <div className="max-w-xs">
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Scale Percentage ({settings.customScalePercent}%)
              </label>
              <Input
                type="number"
                min={10}
                max={400}
                value={settings.customScalePercent}
                onChange={(e) =>
                  onChange({
                    ...settings,
                    customScalePercent: Math.max(10, Math.min(400, Number(e.target.value) || 100)),
                  })
                }
              />
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">Page Range</label>
              <Select
                value={settings.pageRangeMode}
                onChange={(e) =>
                  onChange({
                    ...settings,
                    pageRangeMode: e.target.value as PrintSettings['pageRangeMode'],
                  })
                }
              >
                <option value="all">All Pages</option>
                <option value="selected">Selected Pages</option>
              </Select>
            </div>

            {settings.pageRangeMode === 'selected' && (
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">
                  Pages (e.g. 1-3, 5)
                </label>
                <Input
                  placeholder="1-3, 5"
                  value={settings.selectedPages ?? ''}
                  onChange={(e) => onChange({ ...settings, selectedPages: e.target.value })}
                />
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">Margins</label>
              <Select
                value={settings.marginPreset}
                onChange={(e) => {
                  const preset = e.target.value as MarginPreset;
                  const nextMargins =
                    preset === 'custom' ? settings.marginsMm : { ...MARGIN_PRESETS_MM[preset] };
                  onChange({
                    ...settings,
                    marginPreset: preset,
                    marginsMm: nextMargins,
                    borderless: preset === 'none' ? settings.borderless : false,
                  });
                }}
              >
                <option value="normal">Normal (10 mm)</option>
                <option value="narrow">Narrow (5 mm)</option>
                <option value="wide">Wide (20 mm)</option>
                <option value="none">Zero Margins (0 mm)</option>
                <option value="custom">Custom Margins</option>
              </Select>
            </div>

            {!simpleMode && printers.length > 0 && (
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">
                  Target Shop Printer
                </label>
                <Select
                  value={settings.targetPrinterId ?? selectedPrinter?.id ?? ''}
                  onChange={(e) =>
                    onChange({ ...settings, targetPrinterId: e.target.value || null })
                  }
                >
                  {printers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.status})
                    </option>
                  ))}
                </Select>
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-5 pt-1">
            {!simpleMode && (
              <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-[var(--color-text-primary)]">
                <input
                  type="checkbox"
                  checked={settings.duplex}
                  onChange={(e) => onChange({ ...settings, duplex: e.target.checked })}
                  className="h-4 w-4 rounded accent-[var(--color-primary)]"
                />
                Double-Sided (Duplex)
              </label>
            )}

            <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-[var(--color-text-primary)]">
              <input
                type="checkbox"
                checked={settings.border}
                onChange={(e) => onChange({ ...settings, border: e.target.checked })}
                className="h-4 w-4 rounded accent-[var(--color-primary)]"
              />
              Add Print Border
            </label>

            <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-[var(--color-text-primary)]">
              <input
                type="checkbox"
                checked={settings.borderless}
                onChange={(e) =>
                  onChange({
                    ...settings,
                    borderless: e.target.checked,
                    marginPreset: e.target.checked ? 'none' : 'normal',
                    marginsMm: e.target.checked
                      ? { ...MARGIN_PRESETS_MM.none }
                      : { ...MARGIN_PRESETS_MM.normal },
                  })
                }
                className="h-4 w-4 rounded accent-[var(--color-primary)]"
              />
              Borderless
            </label>
          </div>
        </div>
      )}
    </div>
  );
}
