import type { ColorMode, PaperSize, ShopPricing, SideMode } from "../types/domain";

export type FinishingOption = "none" | "spiralBinding" | "laminationA4";

export interface DocumentPrintConfig {
  id: string;
  fileName: string;
  fileSize: number;
  fileType: string;
  detectedPages: number | null; // null when page count cannot be known client-side (e.g. DOCX)
  copies: number;
  colorMode: ColorMode;
  sideMode: SideMode;
  paperSize: PaperSize;
  pageRange: string;
  finishing: FinishingOption;
}

export interface PageRangeParseResult {
  valid: boolean;
  selectedPages: number;
  error?: string;
}

export function parsePageRangeCount(
  rawRange: string,
  knownTotalPages: number | null
): PageRangeParseResult {
  const trimmed = rawRange.trim().toLowerCase();
  if (!trimmed || trimmed === "all") {
    return {
      valid: true,
      selectedPages: knownTotalPages ?? 1,
    };
  }

  const segments = trimmed.split(",").map((s) => s.trim()).filter(Boolean);
  if (segments.length === 0) {
    return {
      valid: false,
      selectedPages: knownTotalPages ?? 1,
      error: "Enter 'all' or page numbers like 1-5, 8",
    };
  }

  const uniquePages = new Set<number>();

  for (const seg of segments) {
    if (/^\d+$/.test(seg)) {
      const page = parseInt(seg, 10);
      if (page < 1) {
        return {
          valid: false,
          selectedPages: 0,
          error: "Page numbers must start at 1.",
        };
      }
      if (knownTotalPages !== null && page > knownTotalPages) {
        return {
          valid: false,
          selectedPages: 0,
          error: `Page ${page} exceeds document page count (${knownTotalPages}).`,
        };
      }
      uniquePages.add(page);
      continue;
    }

    const rangeMatch = seg.match(/^(\d+)\s*-\s*(\d+)$/);
    if (rangeMatch) {
      const start = parseInt(rangeMatch[1], 10);
      const end = parseInt(rangeMatch[2], 10);
      if (start < 1 || end < start) {
        return {
          valid: false,
          selectedPages: 0,
          error: `Invalid page range "${seg}".`,
        };
      }
      if (knownTotalPages !== null && end > knownTotalPages) {
        return {
          valid: false,
          selectedPages: 0,
          error: `Range "${seg}" exceeds document page count (${knownTotalPages}).`,
        };
      }
      if (end - start > 2000) {
        return {
          valid: false,
          selectedPages: 0,
          error: `Range "${seg}" is too large.`,
        };
      }
      for (let p = start; p <= end; p++) {
        uniquePages.add(p);
      }
      continue;
    }

    return {
      valid: false,
      selectedPages: 0,
      error: `Invalid format "${seg}". Use e.g. 1-5, 8`,
    };
  }

  return {
    valid: true,
    selectedPages: uniquePages.size,
  };
}

export interface DocumentCostBreakdown {
  pagesToPrint: number;
  billableUnits: number;
  unitRate: number;
  printCost: number;
  finishingCost: number;
  totalCost: number;
  rangeValid: boolean;
  rangeError?: string;
}

function roundCurrency(value: number): number {
  return Math.round(value * 100) / 100;
}

export function calculateDocumentCost(
  doc: Pick<
    DocumentPrintConfig,
    "detectedPages" | "copies" | "colorMode" | "sideMode" | "pageRange" | "finishing"
  >,
  pricing: ShopPricing
): DocumentCostBreakdown {
  const safeCopies = Math.max(1, Math.min(500, Math.floor(doc.copies || 1)));
  const rangeResult = parsePageRangeCount(doc.pageRange, doc.detectedPages);
  const pagesToPrint = rangeResult.valid ? Math.max(1, rangeResult.selectedPages) : 1;

  let unitRate = pricing.bwSinglePerPage;
  let billablePerCopy = pagesToPrint;

  if (doc.colorMode === "bw" && doc.sideMode === "single") {
    unitRate = pricing.bwSinglePerPage;
    billablePerCopy = pagesToPrint;
  } else if (doc.colorMode === "bw" && doc.sideMode === "double") {
    unitRate = pricing.bwDoublePerPage;
    billablePerCopy = Math.ceil(pagesToPrint / 2);
  } else if (doc.colorMode === "color" && doc.sideMode === "single") {
    unitRate = pricing.colorSinglePerPage;
    billablePerCopy = pagesToPrint;
  } else {
    unitRate = pricing.colorDoublePerPage;
    billablePerCopy = Math.ceil(pagesToPrint / 2);
  }

  const billableUnits = billablePerCopy * safeCopies;
  const printCost = roundCurrency(billableUnits * unitRate);

  let finishingCost = 0;
  if (doc.finishing === "spiralBinding") {
    finishingCost = roundCurrency(safeCopies * pricing.spiralBinding);
  } else if (doc.finishing === "laminationA4") {
    finishingCost = roundCurrency(pagesToPrint * safeCopies * pricing.laminationA4);
  }

  return {
    pagesToPrint,
    billableUnits,
    unitRate,
    printCost,
    finishingCost,
    totalCost: roundCurrency(printCost + finishingCost),
    rangeValid: rangeResult.valid,
    rangeError: rangeResult.error,
  };
}

export interface OrderSummaryCalculation {
  totalDocuments: number;
  totalPages: number;
  totalCopies: number;
  totalEstimatedAmount: number;
  hasEstimatedPageCount: boolean;
  hasInvalidRange: boolean;
}

export function calculateOrderSummary(
  documents: DocumentPrintConfig[],
  pricing: ShopPricing
): OrderSummaryCalculation {
  let totalPages = 0;
  let totalCopies = 0;
  let totalEstimatedAmount = 0;
  let hasEstimatedPageCount = false;
  let hasInvalidRange = false;

  for (const doc of documents) {
    const cost = calculateDocumentCost(doc, pricing);
    totalPages += cost.pagesToPrint;
    totalCopies += Math.max(1, Math.floor(doc.copies || 1));
    totalEstimatedAmount = roundCurrency(totalEstimatedAmount + cost.totalCost);
    if (doc.detectedPages === null) {
      hasEstimatedPageCount = true;
    }
    if (!cost.rangeValid) {
      hasInvalidRange = true;
    }
  }

  return {
    totalDocuments: documents.length,
    totalPages,
    totalCopies,
    totalEstimatedAmount,
    hasEstimatedPageCount,
    hasInvalidRange,
  };
}
