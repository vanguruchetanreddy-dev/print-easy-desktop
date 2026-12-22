"use client";

import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import {
  DEFAULT_PRINT_MARGINS,
  PAPER_SIZE_SPECS,
  SUPPORTED_PAPER_SIZES,
  normalizeSideMode,
} from "@/lib/print-settings";
import type {
  CanonicalSideMode,
  ColorMode,
  MarginPreset,
  PaperSize,
  PrintMargins,
  PrintOrientation,
  PrintScaling,
  PrinterCapabilities,
} from "@/types/domain";

export interface EditablePrintConfig {
  paperSize: PaperSize;
  orientation: PrintOrientation;
  colorMode: ColorMode;
  sideMode: CanonicalSideMode;
  copies: number;
  pageRange: string;
  scaling: PrintScaling;
  margins: PrintMargins;
}

export function createDefaultEditablePrintConfig(partial?: {
  paperSize?: PaperSize;
  orientation?: PrintOrientation;
  colorMode?: ColorMode;
  sideMode?: CanonicalSideMode | "single" | "double";
  copies?: number;
  pageRange?: string;
  scaling?: PrintScaling;
  margins?: Partial<PrintMargins>;
}): EditablePrintConfig {
  return {
    paperSize: partial?.paperSize || "A4",
    orientation: partial?.orientation || "portrait",
    colorMode: partial?.colorMode || "bw",
    sideMode: normalizeSideMode(partial?.sideMode || "single"),
    copies: partial?.copies ?? 1,
    pageRange: partial?.pageRange || "all",
    scaling: partial?.scaling || "fit",
    margins: {
      ...DEFAULT_PRINT_MARGINS,
      ...(partial?.margins || {}),
    },
  };
}

export function PrintSettingsEditor({
  value,
  onChange,
  capabilities,
  pageCountHint,
  disabled,
}: {
  value: EditablePrintConfig;
  onChange: (next: EditablePrintConfig) => void;
  capabilities?: PrinterCapabilities | null;
  pageCountHint?: number;
  disabled?: boolean;
}) {
  const known = Boolean(capabilities?.capabilitiesKnown);
  const colorUnsupported = known && capabilities?.supportsColor === false;
  const duplexLongUnsupported =
    known && capabilities?.supportsDuplexLong === false;
  const duplexShortUnsupported =
    known && capabilities?.supportsDuplexShort === false;
  const borderlessUnsupported =
    known && capabilities?.supportsBorderless === false;

  function setMarginPreset(preset: MarginPreset) {
    if (preset === "none") {
      onChange({
        ...value,
        margins: { preset: "none", topMm: 0, rightMm: 0, bottomMm: 0, leftMm: 0 },
      });
    } else if (preset === "default") {
      onChange({ ...value, margins: { ...DEFAULT_PRINT_MARGINS } });
    } else {
      onChange({
        ...value,
        margins: { ...value.margins, preset: "custom" },
      });
    }
  }

  return (
    <div className="space-y-3 rounded-xl border bg-card p-3 text-xs">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {/* Paper Size */}
        <div className="space-y-1">
          <Label htmlFor="cfg-paper" className="text-[11px]">
            Paper Size
          </Label>
          <select
            id="cfg-paper"
            disabled={disabled}
            value={value.paperSize}
            onChange={(e) =>
              onChange({ ...value, paperSize: e.target.value as PaperSize })
            }
            className="flex h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs"
          >
            {SUPPORTED_PAPER_SIZES.map((sz) => {
              const supported =
                !known ||
                capabilities!.supportedPaperSizes.length === 0 ||
                capabilities!.supportedPaperSizes.includes(sz);
              return (
                <option key={sz} value={sz} disabled={!supported}>
                  {PAPER_SIZE_SPECS[sz].label}
                  {!supported ? " (Unsupported)" : ""}
                </option>
              );
            })}
          </select>
        </div>

        {/* Orientation */}
        <div className="space-y-1">
          <Label htmlFor="cfg-orient" className="text-[11px]">
            Orientation
          </Label>
          <select
            id="cfg-orient"
            disabled={disabled}
            value={value.orientation}
            onChange={(e) =>
              onChange({
                ...value,
                orientation: e.target.value as PrintOrientation,
              })
            }
            className="flex h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs"
          >
            <option value="portrait">Portrait</option>
            <option value="landscape">Landscape</option>
          </select>
        </div>

        {/* Colour */}
        <div className="space-y-1">
          <Label htmlFor="cfg-color" className="text-[11px]">
            Colour Mode
          </Label>
          <select
            id="cfg-color"
            disabled={disabled}
            value={colorUnsupported ? "bw" : value.colorMode}
            onChange={(e) =>
              onChange({ ...value, colorMode: e.target.value as ColorMode })
            }
            className="flex h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs"
          >
            <option value="bw">Black &amp; White / Grayscale</option>
            <option value="color" disabled={colorUnsupported}>
              Colour{colorUnsupported ? " (Printer B&W Only)" : ""}
            </option>
          </select>
          {colorUnsupported && (
            <p className="text-[10px] text-amber-700">
              Selected printer supports Black &amp; White only.
            </p>
          )}
        </div>

        {/* Duplex */}
        <div className="space-y-1">
          <Label htmlFor="cfg-duplex" className="text-[11px]">
            Duplex / Sides
          </Label>
          <select
            id="cfg-duplex"
            disabled={disabled}
            value={value.sideMode}
            onChange={(e) =>
              onChange({
                ...value,
                sideMode: e.target.value as CanonicalSideMode,
              })
            }
            className="flex h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs"
          >
            <option value="single">Single-sided</option>
            <option value="double_long" disabled={duplexLongUnsupported}>
              Double-sided (Long-Edge)
              {duplexLongUnsupported ? " (Unsupported)" : ""}
            </option>
            <option value="double_short" disabled={duplexShortUnsupported}>
              Double-sided (Short-Edge)
              {duplexShortUnsupported ? " (Unsupported)" : ""}
            </option>
          </select>
        </div>

        {/* Copies */}
        <div className="space-y-1">
          <Label htmlFor="cfg-copies" className="text-[11px]">
            Copies (1–500)
          </Label>
          <Input
            id="cfg-copies"
            type="number"
            min={1}
            max={500}
            disabled={disabled}
            value={value.copies}
            onChange={(e) =>
              onChange({
                ...value,
                copies: Math.max(
                  1,
                  Math.min(500, parseInt(e.target.value || "1", 10) || 1)
                ),
              })
            }
            className="h-9 text-xs"
          />
        </div>

        {/* Page Range */}
        <div className="space-y-1">
          <Label htmlFor="cfg-range" className="text-[11px]">
            Page Range {pageCountHint ? `(1–${pageCountHint})` : ""}
          </Label>
          <Input
            id="cfg-range"
            disabled={disabled}
            placeholder="all or 1-3, 5"
            value={value.pageRange}
            onChange={(e) => onChange({ ...value, pageRange: e.target.value })}
            className="h-9 text-xs"
          />
        </div>

        {/* Scaling */}
        <div className="space-y-1">
          <Label htmlFor="cfg-scaling" className="text-[11px]">
            Scaling
          </Label>
          <select
            id="cfg-scaling"
            disabled={disabled}
            value={value.scaling}
            onChange={(e) =>
              onChange({ ...value, scaling: e.target.value as PrintScaling })
            }
            className="flex h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs"
          >
            <option value="fit">Fit to Page</option>
            <option value="actual">Actual Size</option>
            <option value="fill">Fill Page</option>
          </select>
        </div>

        {/* Margin Preset */}
        <div className="space-y-1">
          <Label htmlFor="cfg-margins" className="text-[11px]">
            Margins
          </Label>
          <select
            id="cfg-margins"
            disabled={disabled}
            value={value.margins.preset}
            onChange={(e) => setMarginPreset(e.target.value as MarginPreset)}
            className="flex h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs"
          >
            <option value="default">Default (10 mm)</option>
            <option value="none" disabled={borderlessUnsupported}>
              No Margins (Borderless)
              {borderlessUnsupported ? " (Unsupported)" : ""}
            </option>
            <option value="custom">Custom Margins (mm)</option>
          </select>
        </div>
      </div>

      {value.margins.preset === "custom" && (
        <div className="grid grid-cols-2 gap-2 rounded-lg border bg-secondary/30 p-2.5 sm:grid-cols-4">
          {(
            [
              ["topMm", "Top (mm)"],
              ["rightMm", "Right (mm)"],
              ["bottomMm", "Bottom (mm)"],
              ["leftMm", "Left (mm)"],
            ] as const
          ).map(([field, label]) => (
            <div key={field} className="space-y-1">
              <Label className="text-[10px]">{label}</Label>
              <Input
                type="number"
                min={0}
                max={50}
                step={0.5}
                disabled={disabled}
                value={value.margins[field]}
                onChange={(e) =>
                  onChange({
                    ...value,
                    margins: {
                      ...value.margins,
                      [field]: Math.max(
                        0,
                        Math.min(50, parseFloat(e.target.value || "0") || 0)
                      ),
                    },
                  })
                }
                className="h-8 text-xs"
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
