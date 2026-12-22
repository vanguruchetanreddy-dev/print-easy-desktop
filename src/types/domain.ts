export type OrderStatus =
  | "Pending"
  | "New Order"
  | "Under Review"
  | "Approved"
  | "Printing"
  | "Completed"
  | "Rejected";

export type PaymentStatus = "Unpaid" | "Paid";

// Strictly offline payment methods collected physically at the Xerox shop
export type OfflinePaymentMethod = "Cash" | "UPI" | null;

export type ColorMode = "bw" | "color";
export type SideMode = "single" | "double" | "double_long" | "double_short";
export type CanonicalSideMode = "single" | "double_long" | "double_short";
export type PaperSize = "A4" | "A3" | "A5" | "Letter" | "Legal";
export type PrintOrientation = "portrait" | "landscape";
export type PrintScaling = "fit" | "actual" | "fill";
export type MarginPreset = "default" | "none" | "custom";

export interface PrintMargins {
  preset: MarginPreset;
  topMm: number;
  rightMm: number;
  bottomMm: number;
  leftMm: number;
}

export interface PrinterCapabilities {
  capabilitiesKnown: boolean;
  supportedPaperSizes: PaperSize[];
  rawPaperSizes: string[];
  supportsColor: boolean | null;
  supportsDuplexLong: boolean | null;
  supportsDuplexShort: boolean | null;
  supportsBorderless: boolean | null;
  maxCopyCount: number | null;
}

export interface PrintingPreferences {
  colorMode: ColorMode;
  sideMode: SideMode;
  copies: number;
  pageRange: string; // e.g., "all" or "1-5, 8"
  paperSize: PaperSize;
  orientation?: PrintOrientation;
  scaling?: PrintScaling;
  margins?: PrintMargins;
}

export interface AdditionalPrintService {
  name: string;
  price: number;
  unit: string;
}

export interface ShopPricing {
  bwSinglePerPage: number;
  bwDoublePerPage: number;
  colorSinglePerPage: number;
  colorDoublePerPage: number;
  photocopyBwPerPage: number;
  photocopyColorPerPage: number;
  spiralBinding: number;
  laminationA4: number;
  scanningPerPage: number;
  currency: string;
  additionalServices: AdditionalPrintService[];
}

export const DEFAULT_SHOP_PRICING: ShopPricing = {
  bwSinglePerPage: 2,
  bwDoublePerPage: 3,
  colorSinglePerPage: 10,
  colorDoublePerPage: 18,
  photocopyBwPerPage: 1.5,
  photocopyColorPerPage: 8,
  spiralBinding: 30,
  laminationA4: 25,
  scanningPerPage: 5,
  currency: "INR",
  additionalServices: [],
};
