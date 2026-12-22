import { z } from "zod";
import type {
  CanonicalSideMode,
  ColorMode,
  MarginPreset,
  PaperSize,
  PrintMargins,
  PrintOrientation,
  PrintScaling,
  PrinterCapabilities,
  SideMode,
} from "../types/domain";

export class PrintSettingsError extends Error {
  readonly status = 400;
  constructor(message: string) {
    super(message);
    this.name = "PrintSettingsError";
  }
}

export const SUPPORTED_PAPER_SIZES = [
  "A4",
  "A3",
  "A5",
  "Letter",
  "Legal",
] as const satisfies readonly PaperSize[];

export interface PaperSizeSpec {
  id: PaperSize;
  label: string;
  widthMm: number;
  heightMm: number;
  widthPt: number;
  heightPt: number;
}

export const PAPER_SIZE_SPECS: Record<PaperSize, PaperSizeSpec> = {
  A4: {
    id: "A4",
    label: "A4 (210 × 297 mm)",
    widthMm: 210,
    heightMm: 297,
    widthPt: 595.28,
    heightPt: 841.89,
  },
  A3: {
    id: "A3",
    label: "A3 (297 × 420 mm)",
    widthMm: 297,
    heightMm: 420,
    widthPt: 841.89,
    heightPt: 1190.55,
  },
  A5: {
    id: "A5",
    label: "A5 (148 × 210 mm)",
    widthMm: 148,
    heightMm: 210,
    widthPt: 419.53,
    heightPt: 595.28,
  },
  Letter: {
    id: "Letter",
    label: "Letter (8.5 × 11 in)",
    widthMm: 215.9,
    heightMm: 279.4,
    widthPt: 612,
    heightPt: 792,
  },
  Legal: {
    id: "Legal",
    label: "Legal (8.5 × 14 in)",
    widthMm: 215.9,
    heightMm: 355.6,
    widthPt: 612,
    heightPt: 1008,
  },
};

export const MM_TO_PT = 72 / 25.4;

export const DEFAULT_PRINT_MARGINS: PrintMargins = {
  preset: "default",
  topMm: 10,
  rightMm: 10,
  bottomMm: 10,
  leftMm: 10,
};

export interface ElectronPageRange {
  from: number;
  to: number;
}

export interface ValidatedElectronPrintOptions {
  copies: number;
  color: boolean;
  duplexMode: "simplex" | "longEdge" | "shortEdge";
  canonicalSideMode: CanonicalSideMode;
  paperSize: PaperSize;
  orientation: PrintOrientation;
  landscape: boolean;
  scaling: PrintScaling;
  margins: PrintMargins;
  pageRanges?: ElectronPageRange[];
  selectedPages: number[];
}

export const printMarginsSchema = z
  .object({
    preset: z.enum(["default", "none", "custom"]).default("default"),
    topMm: z.number().finite().min(0).max(50).default(10),
    rightMm: z.number().finite().min(0).max(50).default(10),
    bottomMm: z.number().finite().min(0).max(50).default(10),
    leftMm: z.number().finite().min(0).max(50).default(10),
  })
  .superRefine((m, ctx) => {
    if (m.preset === "custom") {
      for (const side of ["topMm", "rightMm", "bottomMm", "leftMm"] as const) {
        const val = m[side];
        if (!Number.isFinite(val) || val < 0 || val > 50) {
          ctx.addIssue({
            code: "custom",
            message: `Custom margin "${side}" must be between 0 and 50 mm.`,
          });
        }
      }
    }
  });

export const printSettingsInputSchema = z.object({
  copies: z
    .number({ message: "Copies must be a number" })
    .int("Copies must be a whole number")
    .min(1, "Copies must be at least 1")
    .max(500, "Copies cannot exceed 500"),
  colorMode: z.enum(["bw", "color"]),
  sideMode: z.enum(["single", "double", "double_long", "double_short"]),
  pageRange: z.string().trim().max(120).default("all"),
  paperSize: z.enum(SUPPORTED_PAPER_SIZES).default("A4"),
  orientation: z.enum(["portrait", "landscape"]).default("portrait"),
  scaling: z.enum(["fit", "actual", "fill"]).default("fit"),
  margins: printMarginsSchema.default(DEFAULT_PRINT_MARGINS),
  actualPageCount: z
    .number()
    .int()
    .min(1, "Document must contain at least 1 printable page"),
});

export function normalizeSideMode(mode: SideMode): CanonicalSideMode {
  if (mode === "double" || mode === "double_long") return "double_long";
  if (mode === "double_short") return "double_short";
  return "single";
}

export function normalizeMargins(margins?: Partial<PrintMargins> | null): PrintMargins {
  if (!margins) return { ...DEFAULT_PRINT_MARGINS };
  const preset: MarginPreset =
    margins.preset === "none" || margins.preset === "custom"
      ? margins.preset
      : "default";

  if (preset === "none") {
    return { preset: "none", topMm: 0, rightMm: 0, bottomMm: 0, leftMm: 0 };
  }
  if (preset === "default") {
    return { ...DEFAULT_PRINT_MARGINS };
  }

  return {
    preset: "custom",
    topMm: Number(margins.topMm ?? 10),
    rightMm: Number(margins.rightMm ?? 10),
    bottomMm: Number(margins.bottomMm ?? 10),
    leftMm: Number(margins.leftMm ?? 10),
  };
}

export function getPaperDimensionsPt(
  paperSize: PaperSize,
  orientation: PrintOrientation
): { widthPt: number; heightPt: number } {
  const spec = PAPER_SIZE_SPECS[paperSize] || PAPER_SIZE_SPECS.A4;
  if (orientation === "landscape") {
    return { widthPt: spec.heightPt, heightPt: spec.widthPt };
  }
  return { widthPt: spec.widthPt, heightPt: spec.heightPt };
}

export function parsePageRangesForElectron(
  rawRange: string,
  actualPageCount: number
): { pageRanges?: ElectronPageRange[]; selectedPages: number[] } {
  const trimmed = rawRange.trim().toLowerCase();
  if (!trimmed || trimmed === "all") {
    const allPages = Array.from({ length: actualPageCount }, (_, i) => i + 1);
    return {
      pageRanges: undefined,
      selectedPages: allPages,
    };
  }

  const segments = trimmed
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  if (segments.length === 0) {
    throw new PrintSettingsError(
      "Page range cannot be empty. Use 'all' or e.g. '1-3, 5'."
    );
  }

  const uniquePages = new Set<number>();

  for (const seg of segments) {
    if (/^\d+$/.test(seg)) {
      const page = parseInt(seg, 10);
      if (page < 1 || page > actualPageCount) {
        throw new PrintSettingsError(
          `Requested page ${page} is outside the document page count (1–${actualPageCount}).`
        );
      }
      uniquePages.add(page);
      continue;
    }

    const match = seg.match(/^(\d+)\s*-\s*(\d+)$/);
    if (match) {
      const start = parseInt(match[1], 10);
      const end = parseInt(match[2], 10);
      if (start < 1 || end < start) {
        throw new PrintSettingsError(`Invalid page range "${seg}".`);
      }
      if (end > actualPageCount) {
        throw new PrintSettingsError(
          `Requested range "${seg}" exceeds the document page count (${actualPageCount}).`
        );
      }
      for (let p = start; p <= end; p++) {
        uniquePages.add(p);
      }
      continue;
    }

    throw new PrintSettingsError(
      `Invalid page range format "${seg}". Use e.g. "1-3, 5".`
    );
  }

  const sorted = Array.from(uniquePages).sort((a, b) => a - b);
  const ranges: ElectronPageRange[] = [];

  for (const page of sorted) {
    const last = ranges[ranges.length - 1];
    if (last && last.to + 1 === page) {
      last.to = page;
    } else {
      ranges.push({ from: page, to: page });
    }
  }

  return {
    pageRanges: ranges,
    selectedPages: sorted,
  };
}

export function validateSettingsAgainstCapabilities(
  settings: {
    paperSize: PaperSize;
    colorMode: ColorMode;
    sideMode: CanonicalSideMode;
    margins: PrintMargins;
  },
  capabilities?: PrinterCapabilities | null
): void {
  if (!capabilities || !capabilities.capabilitiesKnown) {
    return;
  }

  if (
    capabilities.supportedPaperSizes.length > 0 &&
    !capabilities.supportedPaperSizes.includes(settings.paperSize)
  ) {
    throw new PrintSettingsError(
      `Selected printer does not support paper size ${settings.paperSize}. Supported: ${capabilities.supportedPaperSizes.join(", ")}.`
    );
  }

  if (settings.colorMode === "color" && capabilities.supportsColor === false) {
    throw new PrintSettingsError(
      "Selected printer does not support colour printing. Switch colour mode to Black & White."
    );
  }

  if (
    settings.sideMode === "double_long" &&
    capabilities.supportsDuplexLong === false
  ) {
    throw new PrintSettingsError(
      "Selected printer does not support double-sided (long-edge) duplex printing."
    );
  }

  if (
    settings.sideMode === "double_short" &&
    capabilities.supportsDuplexShort === false
  ) {
    throw new PrintSettingsError(
      "Selected printer does not support double-sided (short-edge) duplex printing."
    );
  }

  if (
    settings.margins.preset === "none" &&
    capabilities.supportsBorderless === false
  ) {
    throw new PrintSettingsError(
      "Selected printer does not support borderless (no-margins) printing."
    );
  }
}

export function validateAndTranslatePrintSettings(input: {
  copies: number;
  colorMode: ColorMode;
  sideMode: SideMode;
  pageRange: string;
  paperSize?: PaperSize;
  orientation?: PrintOrientation;
  scaling?: PrintScaling;
  margins?: Partial<PrintMargins>;
  actualPageCount: number;
  printerCapabilities?: PrinterCapabilities | null;
}): ValidatedElectronPrintOptions {
  const normalizedInput = {
    copies: input.copies,
    colorMode: input.colorMode,
    sideMode: input.sideMode,
    pageRange: input.pageRange || "all",
    paperSize: input.paperSize || "A4",
    orientation: input.orientation || "portrait",
    scaling: input.scaling || "fit",
    margins: normalizeMargins(input.margins),
    actualPageCount: input.actualPageCount,
  };

  const parsed = printSettingsInputSchema.safeParse(normalizedInput);
  if (!parsed.success) {
    throw new PrintSettingsError(
      parsed.error.issues[0]?.message || "Invalid print settings."
    );
  }

  const canonicalSideMode = normalizeSideMode(parsed.data.sideMode);

  validateSettingsAgainstCapabilities(
    {
      paperSize: parsed.data.paperSize,
      colorMode: parsed.data.colorMode,
      sideMode: canonicalSideMode,
      margins: parsed.data.margins,
    },
    input.printerCapabilities
  );

  const { pageRanges, selectedPages } = parsePageRangesForElectron(
    parsed.data.pageRange,
    parsed.data.actualPageCount
  );

  const duplexMode =
    canonicalSideMode === "double_long"
      ? "longEdge"
      : canonicalSideMode === "double_short"
      ? "shortEdge"
      : "simplex";

  return {
    copies: parsed.data.copies,
    color: parsed.data.colorMode === "color",
    duplexMode,
    canonicalSideMode,
    paperSize: parsed.data.paperSize,
    orientation: parsed.data.orientation,
    landscape: parsed.data.orientation === "landscape",
    scaling: parsed.data.scaling,
    margins: parsed.data.margins,
    pageRanges,
    selectedPages,
  };
}
