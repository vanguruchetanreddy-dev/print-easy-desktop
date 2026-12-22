import crypto from "crypto";
import fs from "fs/promises";
import { Shop } from "@/models/Shop";
import { Order } from "@/models/Order";
import { FileModel } from "@/models/File";
import { PrintJob, type IPrintJob } from "@/models/PrintJob";
import {
  DocumentConversionError,
  type DocxConverterAdapter,
  type PrintableSourceFormat,
  normalizeDocumentToPdf,
} from "@/lib/document-conversion";
import {
  DEFAULT_PRINT_MARGINS,
  PrintSettingsError,
  normalizeMargins,
  normalizeSideMode,
  validateAndTranslatePrintSettings,
} from "@/lib/print-settings";
import {
  deleteConvertedPdfFile,
  resolveSafeStoragePath,
  writeConvertedPdfFile,
} from "@/lib/private-storage";
import { emitOrderUpdatedFromApi } from "@/lib/socket-emit";
import type {
  ColorMode,
  PaperSize,
  PrintMargins,
  PrintOrientation,
  PrintScaling,
  PrinterCapabilities,
  SideMode,
} from "@/types/domain";

const PRINTABLE_EXTENSIONS = [".pdf", ".jpg", ".jpeg", ".png", ".docx"];
const PRINTABLE_MIME_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);

export function isPrintableOrderItem(item: {
  fileType?: string;
  originalFilename?: string;
}): boolean {
  const mime = (item.fileType || "").toLowerCase();
  if (PRINTABLE_MIME_TYPES.has(mime)) return true;
  const name = (item.originalFilename || "").toLowerCase();
  return PRINTABLE_EXTENSIONS.some((ext) => name.endsWith(ext));
}

export function detectOrderItemFormat(item: {
  fileType?: string;
  originalFilename?: string;
}): PrintableSourceFormat {
  const name = (item.originalFilename || "").toLowerCase();
  const mime = (item.fileType || "").toLowerCase();
  if (mime === "application/pdf" || name.endsWith(".pdf")) return "pdf";
  if (name.endsWith(".jpeg")) return "jpeg";
  if (mime === "image/jpeg" || name.endsWith(".jpg")) return "jpg";
  if (mime === "image/png" || name.endsWith(".png")) return "png";
  if (
    mime ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    name.endsWith(".docx")
  ) {
    return "docx";
  }
  return "pdf";
}

export function generateJobId(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  const rand = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `JOB-${y}${m}${d}-${rand}`;
}

export function serializePrintJob(
  job: Pick<
    IPrintJob,
    | "_id"
    | "jobId"
    | "orderId"
    | "shopId"
    | "fileId"
    | "originalFilename"
    | "printerName"
    | "copies"
    | "colorMode"
    | "sideMode"
    | "pageRange"
    | "status"
    | "spoolerJobId"
    | "spoolerStatusText"
    | "submittedAt"
    | "startedAt"
    | "completedAt"
    | "attemptCount"
    | "errorCode"
    | "errorMessage"
    | "createdAt"
    | "updatedAt"
  > &
    Partial<IPrintJob>,
  customerName?: string
) {
  return {
    id: String(job._id),
    jobId: job.jobId,
    orderId: job.orderId,
    shopId: job.shopId,
    fileId: String(job.fileId),
    customerName: customerName || undefined,
    originalFilename: job.originalFilename,
    originalFileFormat: job.originalFileFormat || "pdf",
    originalPageCount: job.originalPageCount ?? 1,
    convertedPageCount: job.convertedPageCount ?? job.originalPageCount ?? 1,
    conversionRequired: Boolean(job.conversionRequired),
    conversionStatus: job.conversionStatus || "not_required",
    conversionEngine: job.conversionEngine || "",
    convertedPdfHash: job.convertedPdfHash || "",
    conversionErrorCode: job.conversionErrorCode || "",
    conversionErrorMessage: job.conversionErrorMessage || "",
    printerName: job.printerName,
    paperSize: job.paperSize || "A4",
    orientation: job.orientation || "portrait",
    copies: job.copies,
    colorMode: job.colorMode,
    sideMode: normalizeSideMode(job.sideMode || "single"),
    pageRange: job.pageRange || "all",
    scaling: job.scaling || "fit",
    margins: normalizeMargins(job.margins || DEFAULT_PRINT_MARGINS),
    status: job.status,
    spoolerJobId: job.spoolerJobId ?? null,
    spoolerStatusText: job.spoolerStatusText || "",
    submittedAt: job.submittedAt ? new Date(job.submittedAt).toISOString() : null,
    startedAt: job.startedAt ? new Date(job.startedAt).toISOString() : null,
    completedAt: job.completedAt ? new Date(job.completedAt).toISOString() : null,
    attemptCount: job.attemptCount,
    errorCode: job.errorCode || "",
    errorMessage: job.errorMessage || "",
    createdAt: new Date(job.createdAt).toISOString(),
    updatedAt: new Date(job.updatedAt).toISOString(),
  };
}

export interface PrintJobSettingsOverride {
  paperSize?: PaperSize;
  orientation?: PrintOrientation;
  colorMode?: ColorMode;
  sideMode?: SideMode;
  copies?: number;
  pageRange?: string;
  scaling?: PrintScaling;
  margins?: Partial<PrintMargins>;
}

export class QueuePrintError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function queueOrderForPrinting(params: {
  ownerId: string;
  orderId: string;
  printerName: string;
  idempotencyKey?: string | null;
  fileIds?: string[];
  settingsOverride?: PrintJobSettingsOverride;
  perFileSettings?: Record<string, PrintJobSettingsOverride>;
  printerCapabilities?: PrinterCapabilities | null;
  docxAdapter?: DocxConverterAdapter;
  docxTimeoutMs?: number;
}) {
  const shop = await Shop.findOne({ ownerId: params.ownerId }).lean();
  if (!shop) {
    throw new QueuePrintError(404, "SHOP_NOT_FOUND", "Shop registration required.");
  }

  if (params.idempotencyKey) {
    const existingByKey = await PrintJob.find({
      shopId: shop.shopId,
      idempotencyKey: params.idempotencyKey,
    }).lean();
    if (existingByKey.length > 0) {
      const allOrderJobs = await PrintJob.find({
        shopId: shop.shopId,
        orderId: existingByKey[0].orderId,
      })
        .sort({ createdAt: 1 })
        .lean();
      return {
        statusCode: 200 as const,
        duplicatePrevented: true,
        orderStatus: "Printing",
        jobs: allOrderJobs.map((j) => serializePrintJob(j)),
      };
    }
  }

  const order = await Order.findOne({
    orderId: params.orderId,
    shopId: shop.shopId,
  }).lean();

  if (!order) {
    throw new QueuePrintError(
      404,
      "ORDER_NOT_FOUND",
      "Order not found for your shop."
    );
  }

  const isSelectiveQueue =
    Array.isArray(params.fileIds) && params.fileIds.length > 0;

  if (
    order.orderStatus !== "Approved" &&
    !(isSelectiveQueue && order.orderStatus === "Printing")
  ) {
    throw new QueuePrintError(
      400,
      "ORDER_NOT_APPROVED",
      `Only orders with "Approved" status can enter the print queue (current status: "${order.orderStatus}").`
    );
  }

  const allPrintableItems = (order.items || []).filter((it) =>
    isPrintableOrderItem(it)
  );
  if (allPrintableItems.length === 0) {
    throw new QueuePrintError(
      400,
      "NO_PRINTABLE_FILES",
      "This order has no supported printable documents (PDF, JPG, JPEG, PNG, DOCX)."
    );
  }

  const targetItems = isSelectiveQueue
    ? allPrintableItems.filter((it) =>
        params.fileIds!.includes(String(it.fileId))
      )
    : allPrintableItems;

  if (targetItems.length === 0) {
    throw new QueuePrintError(
      400,
      "FILES_NOT_FOUND_IN_ORDER",
      "None of the selected files belong to this order."
    );
  }

  // Resolve effective settings & convert/validate every target file BEFORE mutating order state
  const prepared: Array<{
    jobId: string;
    item: (typeof targetItems)[number];
    sourceFormat: PrintableSourceFormat;
    paperSize: PaperSize;
    orientation: PrintOrientation;
    colorMode: ColorMode;
    sideMode: ReturnType<typeof normalizeSideMode>;
    copies: number;
    pageRange: string;
    scaling: PrintScaling;
    margins: PrintMargins;
    conversionRequired: boolean;
    conversionStatus: "not_required" | "converted" | "failed";
    conversionEngine: string;
    convertedPageCount: number;
    convertedPdfPath: string;
    convertedPdfHash: string;
    conversionErrorCode: string;
    conversionErrorMessage: string;
    status: "queued" | "failed";
    errorCode: string;
    errorMessage: string;
  }> = [];

  const createdConvertedPaths: string[] = [];

  try {
    for (const item of targetItems) {
      const fid = String(item.fileId);
      const override = {
        ...(params.settingsOverride || {}),
        ...(params.perFileSettings?.[fid] || {}),
      };

      const effPaperSize: PaperSize =
        override.paperSize || item.paperSize || "A4";
      const effOrientation: PrintOrientation =
        override.orientation || "portrait";
      const effColorMode: ColorMode = override.colorMode || item.colorMode;
      const effSideMode = normalizeSideMode(override.sideMode || item.sideMode);
      const effCopies = override.copies ?? item.copies;
      const effPageRange = override.pageRange ?? item.pageRange ?? "all";
      const effScaling: PrintScaling = override.scaling || "fit";
      const effMargins = normalizeMargins(override.margins || DEFAULT_PRINT_MARGINS);

      // Load original uploaded file from private storage
      const fileDoc = await FileModel.findOne({
        _id: item.fileId,
        shopId: shop.shopId,
      }).lean();
      if (!fileDoc) {
        throw new QueuePrintError(
          404,
          "FILE_MISSING",
          `Source file "${item.originalFilename}" is no longer available in private storage.`
        );
      }

      const jobId = generateJobId();
      const sourcePath = resolveSafeStoragePath(fileDoc.storagePath);
      const fileBuffer = await fs.readFile(sourcePath).catch(() => null);

      if (!fileBuffer) {
        const msg = `Original file "${item.originalFilename}" could not be read from private storage.`;
        prepared.push({
          jobId,
          item,
          sourceFormat: detectOrderItemFormat(item),
          paperSize: effPaperSize,
          orientation: effOrientation,
          colorMode: effColorMode,
          sideMode: effSideMode,
          copies: effCopies,
          pageRange: effPageRange,
          scaling: effScaling,
          margins: effMargins,
          conversionRequired: true,
          conversionStatus: "failed",
          conversionEngine: "storage-read",
          convertedPageCount: 0,
          convertedPdfPath: "",
          convertedPdfHash: "",
          conversionErrorCode: "SOURCE_FILE_MISSING",
          conversionErrorMessage: msg,
          status: "failed",
          errorCode: "SOURCE_FILE_MISSING",
          errorMessage: msg,
        });
        continue;
      }

      try {
        const normalized = await normalizeDocumentToPdf({
          buffer: fileBuffer,
          originalFilename: item.originalFilename,
          mimeType: fileDoc.fileType,
          paperSize: effPaperSize,
          orientation: effOrientation,
          scaling: effScaling,
          margins: effMargins,
          docxAdapter: params.docxAdapter,
          docxTimeoutMs: params.docxTimeoutMs,
        });

        // Validate settings (including custom page ranges against actual final PDF pages + printer capabilities)
        validateAndTranslatePrintSettings({
          copies: effCopies,
          colorMode: effColorMode,
          sideMode: effSideMode,
          pageRange: effPageRange,
          paperSize: effPaperSize,
          orientation: effOrientation,
          scaling: effScaling,
          margins: effMargins,
          actualPageCount: normalized.pageCount,
          printerCapabilities: params.printerCapabilities,
        });

        let convertedPdfPath = "";
        if (normalized.conversionRequired) {
          const written = await writeConvertedPdfFile({
            shopId: shop.shopId,
            orderId: order.orderId,
            jobId,
            pdfBuffer: normalized.pdfBuffer,
          });
          convertedPdfPath = written.relativePath;
          createdConvertedPaths.push(written.relativePath);
        }

        prepared.push({
          jobId,
          item,
          sourceFormat: normalized.sourceFormat,
          paperSize: effPaperSize,
          orientation: effOrientation,
          colorMode: effColorMode,
          sideMode: effSideMode,
          copies: effCopies,
          pageRange: effPageRange,
          scaling: effScaling,
          margins: effMargins,
          conversionRequired: normalized.conversionRequired,
          conversionStatus: normalized.conversionRequired
            ? "converted"
            : "not_required",
          conversionEngine: normalized.conversionEngine,
          convertedPageCount: normalized.pageCount,
          convertedPdfPath,
          convertedPdfHash: normalized.sha256,
          conversionErrorCode: "",
          conversionErrorMessage: "",
          status: "queued",
          errorCode: "",
          errorMessage: "",
        });
      } catch (err) {
        if (err instanceof PrintSettingsError) {
          throw err;
        }
        if (err instanceof DocumentConversionError) {
          // Validate remaining settings syntax/capabilities even if conversion failed so invalid requests are rejected early
          validateAndTranslatePrintSettings({
            copies: effCopies,
            colorMode: effColorMode,
            sideMode: effSideMode,
            pageRange: "all",
            paperSize: effPaperSize,
            orientation: effOrientation,
            scaling: effScaling,
            margins: effMargins,
            actualPageCount: Math.max(1, item.pageCount || 1),
            printerCapabilities: params.printerCapabilities,
          });

          prepared.push({
            jobId,
            item,
            sourceFormat: detectOrderItemFormat(item),
            paperSize: effPaperSize,
            orientation: effOrientation,
            colorMode: effColorMode,
            sideMode: effSideMode,
            copies: effCopies,
            pageRange: effPageRange,
            scaling: effScaling,
            margins: effMargins,
            conversionRequired: true,
            conversionStatus: "failed",
            conversionEngine: params.docxAdapter?.engineName || "converter",
            convertedPageCount: 0,
            convertedPdfPath: "",
            convertedPdfHash: "",
            conversionErrorCode: err.code,
            conversionErrorMessage: err.message,
            status: "failed",
            errorCode: err.code,
            errorMessage: err.message,
          });
          continue;
        }
        throw err;
      }
    }
  } catch (err) {
    // Clean up any normalized PDFs written before error
    for (const p of createdConvertedPaths) {
      await deleteConvertedPdfFile(p).catch(() => {});
    }
    if (err instanceof PrintSettingsError) {
      throw new QueuePrintError(400, "INVALID_PRINT_SETTINGS", err.message);
    }
    throw err;
  }

  // Atomic transition Approved -> Printing (or keep Printing if adding individual items)
  const now = new Date();
  let updatedOrder = null;

  if (order.orderStatus === "Approved") {
    updatedOrder = await Order.findOneAndUpdate(
      {
        orderId: order.orderId,
        shopId: shop.shopId,
        orderStatus: "Approved",
      },
      {
        $set: { orderStatus: "Printing" },
        $push: {
          statusHistory: {
            status: "Printing",
            timestamp: now,
            note: `Queued ${prepared.length} document(s) for printer "${params.printerName}"`,
          },
        },
      },
      { returnDocument: "after" }
    ).lean();

    if (!updatedOrder) {
      for (const p of createdConvertedPaths) {
        await deleteConvertedPdfFile(p).catch(() => {});
      }
      throw new QueuePrintError(
        409,
        "CONCURRENT_QUEUE",
        "Order was already queued or modified concurrently."
      );
    }
  } else {
    updatedOrder = order;
  }

  const jobsPayload = prepared.map((p, idx) => ({
    jobId: p.jobId,
    orderId: order.orderId,
    shopId: shop.shopId,
    fileId: p.item.fileId,
    originalFilename: p.item.originalFilename,
    originalFileFormat: p.sourceFormat,
    originalPageCount: Math.max(1, p.item.pageCount || 1),
    convertedPageCount: p.convertedPageCount,
    conversionRequired: p.conversionRequired,
    conversionStatus: p.conversionStatus,
    conversionEngine: p.conversionEngine,
    convertedPdfPath: p.convertedPdfPath,
    convertedPdfHash: p.convertedPdfHash,
    conversionErrorCode: p.conversionErrorCode,
    conversionErrorMessage: p.conversionErrorMessage,
    printerName: params.printerName,
    paperSize: p.paperSize,
    orientation: p.orientation,
    copies: p.copies,
    colorMode: p.colorMode,
    sideMode: p.sideMode,
    pageRange: p.pageRange,
    scaling: p.scaling,
    margins: p.margins,
    status: p.status,
    attemptCount: 1,
    errorCode: p.errorCode,
    errorMessage: p.errorMessage,
    idempotencyKey:
      params.idempotencyKey && idx === 0 ? params.idempotencyKey : null,
  }));

  let createdJobs;
  try {
    createdJobs = await PrintJob.insertMany(jobsPayload);
  } catch (err) {
    for (const p of createdConvertedPaths) {
      await deleteConvertedPdfFile(p).catch(() => {});
    }

    if (order.orderStatus === "Approved") {
      await Order.updateOne(
        { orderId: order.orderId, shopId: shop.shopId, orderStatus: "Printing" },
        {
          $set: { orderStatus: "Approved" },
          $push: {
            statusHistory: {
              status: "Approved",
              timestamp: new Date(),
              note: "Reverted queue attempt due to duplicate/failed job creation",
            },
          },
        }
      ).catch(() => {});
    }

    if (
      typeof err === "object" &&
      err !== null &&
      "code" in err &&
      (err as { code?: number }).code === 11000
    ) {
      throw new QueuePrintError(
        409,
        "DUPLICATE_PRINT_JOB",
        "Active or completed print jobs already exist for the selected document(s)."
      );
    }
    throw err;
  }

  if (order.orderStatus === "Approved") {
    emitOrderUpdatedFromApi({
      orderId: updatedOrder.orderId,
      shopId: updatedOrder.shopId,
      orderStatus: updatedOrder.orderStatus,
      paymentStatus: updatedOrder.paymentStatus,
      paymentMethod: updatedOrder.paymentMethod,
      updatedAt: updatedOrder.updatedAt.toISOString(),
    });
  }

  return {
    statusCode: 201 as const,
    duplicatePrevented: false,
    orderStatus: updatedOrder.orderStatus,
    jobs: createdJobs.map((j) => serializePrintJob(j, updatedOrder.customerName)),
  };
}
