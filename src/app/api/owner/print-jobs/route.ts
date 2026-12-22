import { NextResponse } from "next/server";
import { z } from "zod";
import { connectDB } from "@/lib/db";
import { requireAuthenticatedOwner } from "@/lib/auth";
import { handleApiError } from "@/lib/api-error";
import { Shop } from "@/models/Shop";
import { Order } from "@/models/Order";
import { PrintJob } from "@/models/PrintJob";
import "@/models/File";
import { detectDocxConverterStatus } from "@/lib/document-conversion";
import {
  SUPPORTED_PAPER_SIZES,
  printMarginsSchema,
} from "@/lib/print-settings";
import {
  QueuePrintError,
  detectOrderItemFormat,
  isPrintableOrderItem,
  queueOrderForPrinting,
  serializePrintJob,
} from "@/lib/print-queue-service";

const settingsOverrideSchema = z.object({
  paperSize: z.enum(SUPPORTED_PAPER_SIZES).optional(),
  orientation: z.enum(["portrait", "landscape"]).optional(),
  colorMode: z.enum(["bw", "color"]).optional(),
  sideMode: z.enum(["single", "double", "double_long", "double_short"]).optional(),
  copies: z.number().int().min(1).max(500).optional(),
  pageRange: z.string().trim().max(120).optional(),
  scaling: z.enum(["fit", "actual", "fill"]).optional(),
  margins: printMarginsSchema.optional(),
});

const capabilitiesSchema = z
  .object({
    capabilitiesKnown: z.boolean(),
    supportedPaperSizes: z.array(z.enum(SUPPORTED_PAPER_SIZES)).default([]),
    rawPaperSizes: z.array(z.string()).default([]),
    supportsColor: z.boolean().nullable(),
    supportsDuplexLong: z.boolean().nullable(),
    supportsDuplexShort: z.boolean().nullable(),
    supportsBorderless: z.boolean().nullable(),
    maxCopyCount: z.number().nullable(),
  })
  .optional()
  .nullable();

const queuePrintOrderSchema = z.object({
  orderId: z
    .string()
    .trim()
    .min(4, "Order ID is required")
    .max(60, "Invalid Order ID"),
  printerName: z
    .string()
    .trim()
    .min(1, "Please select a Windows printer")
    .max(200, "Printer name is too long"),
  idempotencyKey: z
    .string()
    .trim()
    .min(6)
    .max(100)
    .optional()
    .nullable(),
  fileIds: z.array(z.string().trim().min(1)).optional(),
  settingsOverride: settingsOverrideSchema.optional(),
  perFileSettings: z.record(z.string(), settingsOverrideSchema).optional(),
  printerCapabilities: capabilitiesSchema,
});

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export async function GET(req: Request) {
  try {
    const owner = await requireAuthenticatedOwner(req);
    await connectDB();

    const shop = await Shop.findOne({ ownerId: owner.id }).lean();
    if (!shop) {
      return NextResponse.json(
        { error: "Shop registration required." },
        { status: 404 }
      );
    }

    const { searchParams } = new URL(req.url);
    const statusParam = searchParams.get("status")?.trim() || "all";
    const formatParam = searchParams.get("format")?.trim() || "all";
    const searchQ = searchParams.get("q")?.trim() || "";
    const page = Math.max(
      1,
      parseInt(searchParams.get("page") || "1", 10) || 1
    );
    const limit = Math.min(
      100,
      Math.max(1, parseInt(searchParams.get("limit") || "20", 10) || 20)
    );

    const jobFilter: Record<string, unknown> = { shopId: shop.shopId };
    if (
      ["queued", "printing", "uncertain", "completed", "failed"].includes(
        statusParam
      )
    ) {
      jobFilter.status = statusParam;
    }
    if (["pdf", "jpg", "jpeg", "png", "docx"].includes(formatParam)) {
      jobFilter.originalFileFormat = formatParam;
    }
    if (searchQ) {
      const regex = new RegExp(escapeRegex(searchQ), "i");
      jobFilter.$or = [{ orderId: regex }, { originalFilename: regex }, { jobId: regex }];
    }

    const [approvedOrdersRaw, filteredJobsRaw, filteredTotal, statusAgg] =
      await Promise.all([
        Order.find({ shopId: shop.shopId, orderStatus: "Approved" })
          .sort({ createdAt: 1 })
          .lean(),
        PrintJob.find(jobFilter)
          .sort({ createdAt: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .lean(),
        PrintJob.countDocuments(jobFilter),
        PrintJob.aggregate<{ _id: string; count: number }>([
          { $match: { shopId: shop.shopId } },
          { $group: { _id: "$status", count: { $sum: 1 } } },
        ]),
      ]);

    const orderIdsForJobs = Array.from(
      new Set(filteredJobsRaw.map((j) => j.orderId))
    );
    const relatedOrders =
      orderIdsForJobs.length > 0
        ? await Order.find(
            { shopId: shop.shopId, orderId: { $in: orderIdsForJobs } },
            { orderId: 1, customerName: 1 }
          ).lean()
        : [];
    const customerNameByOrder = new Map(
      relatedOrders.map((o) => [o.orderId, o.customerName || "Customer"])
    );

    const counts = {
      all: 0,
      queued: 0,
      printing: 0,
      uncertain: 0,
      completed: 0,
      failed: 0,
    };
    for (const row of statusAgg) {
      if (row._id in counts) {
        counts[row._id as keyof typeof counts] = row.count;
      }
      counts.all += row.count;
    }

    const approvedOrders = approvedOrdersRaw.map((o) => {
      const printableItems = (o.items || []).filter((it) =>
        isPrintableOrderItem(it)
      );
      return {
        orderId: o.orderId,
        customerName: o.customerName || "Customer",
        totalAmount: o.totalAmount,
        documentCount: (o.items || []).length,
        printableCount: printableItems.length,
        pdfCount: printableItems.filter(
          (it) => detectOrderItemFormat(it) === "pdf"
        ).length,
        nonPdfCount: printableItems.filter(
          (it) => detectOrderItemFormat(it) !== "pdf"
        ).length,
        createdAt: new Date(o.createdAt).toISOString(),
        items: printableItems.map((it) => ({
          fileId: String(it.fileId),
          originalFilename: it.originalFilename,
          originalFileFormat: detectOrderItemFormat(it),
          pageCount: it.pageCount,
          pageCountEstimated: Boolean(it.pageCountEstimated),
          copies: it.copies,
          colorMode: it.colorMode,
          sideMode: it.sideMode,
          paperSize: it.paperSize || "A4",
          pageRange: it.pageRange || "all",
        })),
      };
    });

    const jobs = filteredJobsRaw.map((j) =>
      serializePrintJob(j, customerNameByOrder.get(j.orderId))
    );

    return NextResponse.json({
      defaultPrinter: shop.defaultPrinter || "",
      docxConverter: detectDocxConverterStatus(),
      approvedOrders,
      jobs,
      counts,
      pagination: {
        page,
        limit,
        total: filteredTotal,
        totalPages: Math.max(1, Math.ceil(filteredTotal / limit)),
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const owner = await requireAuthenticatedOwner(req);
    const body = await req.json();
    const parsed = queuePrintOrderSchema.parse(body);

    await connectDB();

    const result = await queueOrderForPrinting({
      ownerId: owner.id,
      orderId: parsed.orderId,
      printerName: parsed.printerName,
      idempotencyKey: parsed.idempotencyKey,
      fileIds: parsed.fileIds,
      settingsOverride: parsed.settingsOverride,
      perFileSettings: parsed.perFileSettings,
      printerCapabilities: parsed.printerCapabilities,
    });

    return NextResponse.json(
      {
        duplicatePrevented: result.duplicatePrevented,
        orderStatus: result.orderStatus,
        jobs: result.jobs,
      },
      { status: result.statusCode }
    );
  } catch (err) {
    if (err instanceof QueuePrintError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status }
      );
    }
    return handleApiError(err);
  }
}
