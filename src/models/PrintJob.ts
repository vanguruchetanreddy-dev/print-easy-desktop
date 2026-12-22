import mongoose, { Schema, type Document, type Model } from "mongoose";
import type {
  ColorMode,
  PaperSize,
  PrintMargins,
  PrintOrientation,
  PrintScaling,
  SideMode,
} from "../types/domain";
import type { PrintableSourceFormat } from "../lib/document-conversion";

export type PrintJobStatus =
  | "queued"
  | "printing"
  | "uncertain"
  | "completed"
  | "failed";

export type PrintConversionStatus =
  | "not_required"
  | "pending"
  | "converted"
  | "failed";

export interface IPrintJob extends Document {
  _id: mongoose.Types.ObjectId;
  jobId: string;
  orderId: string;
  shopId: string;
  fileId: mongoose.Types.ObjectId;
  originalFilename: string;
  originalFileFormat: PrintableSourceFormat;
  originalPageCount: number;
  convertedPageCount: number;
  conversionRequired: boolean;
  conversionStatus: PrintConversionStatus;
  conversionEngine: string;
  convertedPdfPath: string;
  convertedPdfHash: string;
  conversionErrorCode: string;
  conversionErrorMessage: string;
  printerName: string;
  paperSize: PaperSize;
  orientation: PrintOrientation;
  copies: number;
  colorMode: ColorMode;
  sideMode: SideMode;
  pageRange: string;
  scaling: PrintScaling;
  margins: PrintMargins;
  status: PrintJobStatus;
  spoolerJobId: number | null;
  spoolerStatusText: string;
  submittedAt: Date | null;
  startedAt: Date | null;
  completedAt: Date | null;
  attemptCount: number;
  errorCode: string;
  errorMessage: string;
  idempotencyKey: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const PrintJobMarginsSchema = new Schema<PrintMargins>(
  {
    preset: {
      type: String,
      enum: ["default", "none", "custom"],
      default: "default",
    },
    topMm: { type: Number, min: 0, max: 50, default: 10 },
    rightMm: { type: Number, min: 0, max: 50, default: 10 },
    bottomMm: { type: Number, min: 0, max: 50, default: 10 },
    leftMm: { type: Number, min: 0, max: 50, default: 10 },
  },
  { _id: false }
);

const PrintJobSchema = new Schema<IPrintJob>(
  {
    jobId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true,
    },
    orderId: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    shopId: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    fileId: {
      type: Schema.Types.ObjectId,
      ref: "File",
      required: true,
    },
    originalFilename: {
      type: String,
      required: true,
      trim: true,
    },
    originalFileFormat: {
      type: String,
      enum: ["pdf", "jpg", "jpeg", "png", "docx"],
      default: "pdf",
    },
    originalPageCount: {
      type: Number,
      min: 1,
      default: 1,
    },
    convertedPageCount: {
      type: Number,
      min: 0,
      default: 1,
    },
    conversionRequired: {
      type: Boolean,
      default: false,
    },
    conversionStatus: {
      type: String,
      enum: ["not_required", "pending", "converted", "failed"],
      default: "not_required",
    },
    conversionEngine: {
      type: String,
      default: "",
      trim: true,
      maxlength: 80,
    },
    convertedPdfPath: {
      type: String,
      default: "",
      trim: true,
      maxlength: 400,
    },
    convertedPdfHash: {
      type: String,
      default: "",
      trim: true,
      maxlength: 128,
    },
    conversionErrorCode: {
      type: String,
      default: "",
      trim: true,
      maxlength: 80,
    },
    conversionErrorMessage: {
      type: String,
      default: "",
      trim: true,
      maxlength: 500,
    },
    printerName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
    paperSize: {
      type: String,
      enum: ["A4", "A3", "A5", "Letter", "Legal"],
      default: "A4",
    },
    orientation: {
      type: String,
      enum: ["portrait", "landscape"],
      default: "portrait",
    },
    copies: {
      type: Number,
      required: true,
      min: 1,
      max: 500,
    },
    colorMode: {
      type: String,
      enum: ["bw", "color"],
      default: "bw",
    },
    sideMode: {
      type: String,
      enum: ["single", "double", "double_long", "double_short"],
      default: "single",
    },
    pageRange: {
      type: String,
      default: "all",
      trim: true,
      maxlength: 120,
    },
    scaling: {
      type: String,
      enum: ["fit", "actual", "fill"],
      default: "fit",
    },
    margins: {
      type: PrintJobMarginsSchema,
      default: () => ({
        preset: "default",
        topMm: 10,
        rightMm: 10,
        bottomMm: 10,
        leftMm: 10,
      }),
    },
    status: {
      type: String,
      enum: ["queued", "printing", "uncertain", "completed", "failed"],
      default: "queued",
      index: true,
    },
    spoolerJobId: {
      type: Number,
      default: null,
    },
    spoolerStatusText: {
      type: String,
      default: "",
      trim: true,
      maxlength: 200,
    },
    submittedAt: {
      type: Date,
      default: null,
    },
    startedAt: {
      type: Date,
      default: null,
    },
    completedAt: {
      type: Date,
      default: null,
    },
    attemptCount: {
      type: Number,
      default: 1,
      min: 1,
    },
    errorCode: {
      type: String,
      default: "",
      trim: true,
      maxlength: 80,
    },
    errorMessage: {
      type: String,
      default: "",
      trim: true,
      maxlength: 400,
    },
    idempotencyKey: {
      type: String,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

// Prevent duplicate queued, printing, uncertain, or completed jobs for the same (orderId, fileId)
PrintJobSchema.index(
  { orderId: 1, fileId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      status: { $in: ["queued", "printing", "uncertain", "completed"] },
    },
  }
);

PrintJobSchema.index(
  { shopId: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: "string" } },
  }
);

export const PrintJob: Model<IPrintJob> =
  mongoose.models.PrintJob ||
  mongoose.model<IPrintJob>("PrintJob", PrintJobSchema);
