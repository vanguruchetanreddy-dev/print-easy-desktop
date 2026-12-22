import crypto from "crypto";
import { z } from "zod";
import { connectDB } from "./db";
import { Shop } from "../models/Shop";
import { Order, type IOrderItem } from "../models/Order";
import { FileModel } from "../models/File";
import { DEFAULT_SHOP_PRICING } from "../types/domain";
import { calculateDocumentCost } from "./pricing-calculator";
import {
  FileValidationError,
  getMaxFilesPerOrder,
  inspectAndValidateDocument,
} from "./file-inspection";
import {
  deletePrivateFile,
  sanitizeOriginalFilename,
  writePrivateDocumentFile,
} from "./private-storage";
import { computeFileExpiryDate } from "./retention";

export class OrderSubmissionError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "OrderSubmissionError";
    this.status = status;
  }
}

const itemPreferenceSchema = z.object({
  copies: z.number().int().min(1).max(500),
  colorMode: z.enum(["bw", "color"]),
  sideMode: z.enum(["single", "double"]),
  paperSize: z.literal("A4").default("A4"),
  pageRange: z.string().trim().min(1).max(120).default("all"),
  finishing: z
    .enum(["none", "spiralBinding", "laminationA4"])
    .default("none"),
});

export const orderSubmissionMetadataSchema = z.object({
  shopId: z
    .string()
    .trim()
    .min(3, "Shop ID is required")
    .max(50, "Invalid Shop ID")
    .regex(/^[A-Za-z0-9_-]+$/, "Invalid Shop ID format"),
  customerName: z
    .string()
    .trim()
    .min(2, "Customer name must be at least 2 characters")
    .max(80, "Customer name is too long"),
  customerPhone: z
    .string()
    .trim()
    .min(7, "Mobile number is required")
    .max(25, "Mobile number is too long")
    .refine(
      (v) => {
        const digits = v.replace(/\D/g, "");
        return digits.length >= 7 && digits.length <= 15;
      },
      { message: "Please enter a valid mobile number (7–15 digits)" }
    ),
  specialInstructions: z
    .string()
    .trim()
    .max(500, "Special instructions cannot exceed 500 characters")
    .optional()
    .default(""),
  idempotencyKey: z
    .string()
    .trim()
    .min(8)
    .max(100)
    .optional()
    .nullable(),
  preferences: z.array(itemPreferenceSchema).min(1).max(20),
});

export interface UploadedFileInput {
  originalFilename: string;
  buffer: Buffer;
}

export interface OrderConfirmationResult {
  duplicatePrevented: boolean;
  customerName: string;
  order: {
    orderId: string;
    shopId: string;
    shopName: string;
    shopPhone: string;
    shopAddress: string;
    orderStatus: string;
    paymentStatus: string;
    paymentMethod: null;
    numberOfPages: number;
    numberOfCopies: number;
    totalAmount: number;
    createdAt: Date;
    items: Array<{
      originalFilename: string;
      fileType: string;
      fileSize: number;
      pageCount: number;
      pageCountEstimated: boolean;
      copies: number;
      colorMode: string;
      sideMode: string;
      paperSize: string;
      pageRange: string;
      finishing: string;
      estimatedCost: number;
    }>;
  };
}

function generateOrderId(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  const rand = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `ORD-${y}${m}${d}-${rand}`;
}

export async function processOrderSubmission(params: {
  metadata: unknown;
  files: UploadedFileInput[];
}): Promise<OrderConfirmationResult> {
  const parsed = orderSubmissionMetadataSchema.parse(params.metadata);
  const maxFiles = getMaxFilesPerOrder();

  if (!params.files || params.files.length === 0) {
    throw new OrderSubmissionError(
      "Please upload at least one document.",
      400
    );
  }
  if (params.files.length > maxFiles) {
    throw new OrderSubmissionError(
      `Maximum ${maxFiles} files allowed per order.`,
      400
    );
  }
  if (parsed.preferences.length !== params.files.length) {
    throw new OrderSubmissionError(
      "Printing preferences count must match uploaded file count.",
      400
    );
  }

  await connectDB();

  const shop = await Shop.findOne({ shopId: parsed.shopId }).lean();
  if (!shop) {
    throw new OrderSubmissionError("Printing shop not found.", 404);
  }

  // Prevent duplicate submissions if client retries with same idempotencyKey
  if (parsed.idempotencyKey) {
    const existing = await Order.findOne({
      shopId: shop.shopId,
      idempotencyKey: parsed.idempotencyKey,
    }).lean();
    if (existing) {
      return {
        duplicatePrevented: true,
        customerName: existing.customerName,
        order: {
          orderId: existing.orderId,
          shopId: shop.shopId,
          shopName: shop.shopName,
          shopPhone: shop.phone,
          shopAddress: shop.address,
          orderStatus: existing.orderStatus,
          paymentStatus: existing.paymentStatus,
          paymentMethod: null,
          numberOfPages: existing.numberOfPages,
          numberOfCopies: existing.numberOfCopies,
          totalAmount: existing.totalAmount,
          createdAt: existing.createdAt,
          items: (existing.items || []).map((it) => ({
            originalFilename: it.originalFilename,
            fileType: it.fileType,
            fileSize: it.fileSize,
            pageCount: it.pageCount,
            pageCountEstimated: it.pageCountEstimated,
            copies: it.copies,
            colorMode: it.colorMode,
            sideMode: it.sideMode,
            paperSize: it.paperSize,
            pageRange: it.pageRange,
            finishing: it.finishing,
            estimatedCost: it.estimatedCost,
          })),
        },
      };
    }
  }

  const pricing = {
    ...DEFAULT_SHOP_PRICING,
    ...(shop.pricing || {}),
    additionalServices: Array.isArray(shop.pricing?.additionalServices)
      ? shop.pricing.additionalServices
      : [],
  };

  // Inspect actual file content & validate page ranges server-side BEFORE writing to storage
  const inspectedList = await Promise.all(
    params.files.map(async (file, idx) => {
      const safeOriginal = sanitizeOriginalFilename(file.originalFilename);
      const inspected = await inspectAndValidateDocument(
        file.buffer,
        safeOriginal
      );
      const pref = parsed.preferences[idx];
      const pagesForCost =
        inspected.pageCountEstimated &&
        pref.pageRange.trim().toLowerCase() !== "all"
          ? null
          : inspected.pageCount;
      const cost = calculateDocumentCost(
        {
          detectedPages: pagesForCost,
          copies: pref.copies,
          colorMode: pref.colorMode,
          sideMode: pref.sideMode,
          pageRange: pref.pageRange,
          finishing: pref.finishing,
        },
        pricing
      );

      if (!cost.rangeValid) {
        throw new FileValidationError(
          `Invalid page range for "${safeOriginal}": ${cost.rangeError}`
        );
      }

      return {
        safeOriginal,
        buffer: file.buffer,
        inspected,
        pref,
        cost,
      };
    })
  );

  const orderId = generateOrderId();
  const expiresAt = computeFileExpiryDate();
  const writtenPaths: string[] = [];
  const createdFileIds: string[] = [];

  try {
    const fileDocsPayload: Array<{
      orderId: string;
      shopId: string;
      originalFilename: string;
      storagePath: string;
      fileType: string;
      fileSize: number;
      expiresAt: Date;
    }> = [];

    for (const item of inspectedList) {
      const stored = await writePrivateDocumentFile({
        shopId: shop.shopId,
        orderId,
        ext: item.inspected.ext,
        buffer: item.buffer,
      });
      writtenPaths.push(stored.relativePath);
      fileDocsPayload.push({
        orderId,
        shopId: shop.shopId,
        originalFilename: item.safeOriginal,
        storagePath: stored.relativePath,
        fileType: item.inspected.mimeType,
        fileSize: item.buffer.length,
        expiresAt,
      });
    }

    const insertedFiles = await FileModel.insertMany(fileDocsPayload);
    for (const f of insertedFiles) {
      createdFileIds.push(String(f._id));
    }

    const orderItems: IOrderItem[] = inspectedList.map((entry, idx) => ({
      fileId: insertedFiles[idx]._id,
      originalFilename: entry.safeOriginal,
      fileType: entry.inspected.mimeType,
      fileSize: entry.buffer.length,
      pageCount: entry.inspected.pageCount,
      pageCountEstimated: entry.inspected.pageCountEstimated,
      copies: entry.pref.copies,
      colorMode: entry.pref.colorMode,
      sideMode: entry.pref.sideMode,
      paperSize: entry.pref.paperSize,
      pageRange: entry.pref.pageRange,
      finishing: entry.pref.finishing,
      estimatedCost: entry.cost.totalCost,
    }));

    const totalPages = inspectedList.reduce(
      (sum, entry) => sum + entry.cost.pagesToPrint,
      0
    );
    const totalCopies = inspectedList.reduce(
      (sum, entry) => sum + entry.pref.copies,
      0
    );
    const totalAmount =
      Math.round(
        inspectedList.reduce((sum, entry) => sum + entry.cost.totalCost, 0) *
          100
      ) / 100;

    const firstPref = parsed.preferences[0];

    const createdOrder = await Order.create({
      orderId,
      shopId: shop.shopId,
      customerName: parsed.customerName,
      customerPhone: parsed.customerPhone,
      specialInstructions: parsed.specialInstructions || "",
      idempotencyKey: parsed.idempotencyKey || null,
      files: insertedFiles.map((f) => f._id),
      items: orderItems,
      printingPreferences: {
        colorMode: firstPref.colorMode,
        sideMode: firstPref.sideMode,
        copies: firstPref.copies,
        pageRange: firstPref.pageRange,
        paperSize: firstPref.paperSize,
      },
      numberOfPages: Math.max(1, totalPages),
      numberOfCopies: Math.max(1, totalCopies),
      totalAmount,
      orderStatus: "Pending",
      rejectionReason: "",
      paymentStatus: "Unpaid",
      paymentMethod: null,
      paidAt: null,
      statusHistory: [
        {
          status: "Pending",
          timestamp: new Date(),
          note: "Order submitted via customer QR upload",
        },
      ],
    });

    return {
      duplicatePrevented: false,
      customerName: createdOrder.customerName,
      order: {
        orderId: createdOrder.orderId,
        shopId: shop.shopId,
        shopName: shop.shopName,
        shopPhone: shop.phone,
        shopAddress: shop.address,
        orderStatus: createdOrder.orderStatus,
        paymentStatus: createdOrder.paymentStatus,
        paymentMethod: null,
        numberOfPages: createdOrder.numberOfPages,
        numberOfCopies: createdOrder.numberOfCopies,
        totalAmount: createdOrder.totalAmount,
        createdAt: createdOrder.createdAt,
        items: orderItems.map((it) => ({
          originalFilename: it.originalFilename,
          fileType: it.fileType,
          fileSize: it.fileSize,
          pageCount: it.pageCount,
          pageCountEstimated: it.pageCountEstimated,
          copies: it.copies,
          colorMode: it.colorMode,
          sideMode: it.sideMode,
          paperSize: it.paperSize,
          pageRange: it.pageRange,
          finishing: it.finishing,
          estimatedCost: it.estimatedCost,
        })),
      },
    };
  } catch (err) {
    // Clean up any written files & inserted File docs on failure so zero orphans remain
    for (const relPath of writtenPaths) {
      await deletePrivateFile(relPath).catch(() => {});
    }
    if (createdFileIds.length > 0) {
      await FileModel.deleteMany({ _id: { $in: createdFileIds } }).catch(
        () => {}
      );
    }

    // Handle MongoDB race on unique idempotencyKey
    if (
      parsed.idempotencyKey &&
      typeof err === "object" &&
      err !== null &&
      "code" in err &&
      (err as { code?: number }).code === 11000
    ) {
      const existing = await Order.findOne({
        shopId: shop.shopId,
        idempotencyKey: parsed.idempotencyKey,
      }).lean();
      if (existing) {
        return {
          duplicatePrevented: true,
          customerName: existing.customerName,
          order: {
            orderId: existing.orderId,
            shopId: shop.shopId,
            shopName: shop.shopName,
            shopPhone: shop.phone,
            shopAddress: shop.address,
            orderStatus: existing.orderStatus,
            paymentStatus: existing.paymentStatus,
            paymentMethod: null,
            numberOfPages: existing.numberOfPages,
            numberOfCopies: existing.numberOfCopies,
            totalAmount: existing.totalAmount,
            createdAt: existing.createdAt,
            items: (existing.items || []).map((it) => ({
              originalFilename: it.originalFilename,
              fileType: it.fileType,
              fileSize: it.fileSize,
              pageCount: it.pageCount,
              pageCountEstimated: it.pageCountEstimated,
              copies: it.copies,
              colorMode: it.colorMode,
              sideMode: it.sideMode,
              paperSize: it.paperSize,
              pageRange: it.pageRange,
              finishing: it.finishing,
              estimatedCost: it.estimatedCost,
            })),
          },
        };
      }
    }

    throw err;
  }
}
