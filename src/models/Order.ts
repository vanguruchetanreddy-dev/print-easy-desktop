import mongoose, { Schema, type Document, type Model } from "mongoose";
import type {
  ColorMode,
  OfflinePaymentMethod,
  OrderStatus,
  PaperSize,
  PaymentStatus,
  PrintingPreferences,
  SideMode,
} from "../types/domain";

export interface IOrderItem {
  fileId: mongoose.Types.ObjectId;
  originalFilename: string;
  fileType: string;
  fileSize: number;
  pageCount: number;
  pageCountEstimated: boolean;
  copies: number;
  colorMode: ColorMode;
  sideMode: SideMode;
  paperSize: PaperSize;
  pageRange: string;
  finishing: "none" | "spiralBinding" | "laminationA4";
  estimatedCost: number;
}

export interface IOrderStatusHistoryEntry {
  status: OrderStatus;
  timestamp: Date;
  note?: string;
}

export interface IOrder extends Document {
  _id: mongoose.Types.ObjectId;
  orderId: string;
  shopId: string;
  customerName: string;
  customerPhone: string;
  specialInstructions: string;
  idempotencyKey: string | null;
  files: mongoose.Types.ObjectId[];
  items: IOrderItem[];
  printingPreferences: PrintingPreferences;
  numberOfPages: number;
  numberOfCopies: number;
  totalAmount: number;
  orderStatus: OrderStatus;
  rejectionReason: string;
  paymentStatus: PaymentStatus;
  paymentMethod: OfflinePaymentMethod;
  paidAt: Date | null;
  statusHistory: IOrderStatusHistoryEntry[];
  createdAt: Date;
  updatedAt: Date;
}

const OrderItemSchema = new Schema<IOrderItem>(
  {
    fileId: { type: Schema.Types.ObjectId, ref: "File", required: true },
    originalFilename: { type: String, required: true, trim: true },
    fileType: { type: String, required: true },
    fileSize: { type: Number, required: true, min: 0 },
    pageCount: { type: Number, required: true, min: 1 },
    pageCountEstimated: { type: Boolean, default: false },
    copies: { type: Number, required: true, min: 1, max: 500 },
    colorMode: { type: String, enum: ["bw", "color"], default: "bw" },
    sideMode: { type: String, enum: ["single", "double"], default: "single" },
    paperSize: { type: String, enum: ["A4"], default: "A4" },
    pageRange: { type: String, default: "all", trim: true },
    finishing: {
      type: String,
      enum: ["none", "spiralBinding", "laminationA4"],
      default: "none",
    },
    estimatedCost: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

const OrderStatusHistorySchema = new Schema<IOrderStatusHistoryEntry>(
  {
    status: {
      type: String,
      enum: [
        "Pending",
        "New Order",
        "Under Review",
        "Approved",
        "Printing",
        "Completed",
        "Rejected",
      ],
      required: true,
    },
    timestamp: { type: Date, required: true, default: Date.now },
    note: { type: String, default: "", trim: true, maxlength: 300 },
  },
  { _id: false }
);

const OrderSchema = new Schema<IOrder>(
  {
    orderId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true,
    },
    shopId: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    customerName: {
      type: String,
      default: "Customer",
      trim: true,
      maxlength: 80,
    },
    customerPhone: {
      type: String,
      default: "",
      trim: true,
      maxlength: 25,
    },
    specialInstructions: {
      type: String,
      default: "",
      trim: true,
      maxlength: 500,
    },
    idempotencyKey: {
      type: String,
      default: null,
    },
    files: [
      {
        type: Schema.Types.ObjectId,
        ref: "File",
      },
    ],
    items: {
      type: [OrderItemSchema],
      default: [],
    },
    printingPreferences: {
      colorMode: { type: String, enum: ["bw", "color"], default: "bw" },
      sideMode: { type: String, enum: ["single", "double"], default: "single" },
      copies: { type: Number, default: 1, min: 1, max: 500 },
      pageRange: { type: String, default: "all", trim: true },
      paperSize: { type: String, enum: ["A4"], default: "A4" },
    },
    numberOfPages: {
      type: Number,
      required: true,
      min: 1,
    },
    numberOfCopies: {
      type: Number,
      required: true,
      min: 1,
    },
    totalAmount: {
      type: Number,
      required: true,
      min: 0,
    },
    orderStatus: {
      type: String,
      enum: [
        "Pending",
        "New Order",
        "Under Review",
        "Approved",
        "Printing",
        "Completed",
        "Rejected",
      ],
      default: "Pending",
      index: true,
    },
    rejectionReason: {
      type: String,
      default: "",
      trim: true,
      maxlength: 300,
    },
    paymentStatus: {
      type: String,
      enum: ["Unpaid", "Paid"],
      default: "Unpaid",
      index: true,
    },
    // Offline payment ONLY (Cash or UPI recorded manually at the Xerox shop)
    paymentMethod: {
      type: String,
      enum: ["Cash", "UPI", null],
      default: null,
    },
    paidAt: {
      type: Date,
      default: null,
    },
    statusHistory: {
      type: [OrderStatusHistorySchema],
      default: [],
    },
  },
  {
    timestamps: true,
  }
);

OrderSchema.index(
  { shopId: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: "string" } },
  }
);

export const Order: Model<IOrder> =
  mongoose.models.Order || mongoose.model<IOrder>("Order", OrderSchema);
