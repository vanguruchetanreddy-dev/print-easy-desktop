import crypto from "crypto";
import fs from "fs/promises";
import { NextResponse } from "next/server";
import { z } from "zod";
import { connectDB } from "@/lib/db";
import { requireAuthenticatedOwner } from "@/lib/auth";
import { handleApiError } from "@/lib/api-error";
import { Shop } from "@/models/Shop";
import { Order } from "@/models/Order";
import { FileModel } from "@/models/File";
import { PrintJob } from "@/models/PrintJob";
import { emitOrderUpdatedFromApi } from "@/lib/socket-emit";
import {
  DocumentConversionError,
  normalizeDocumentToPdf,
} from "@/lib/document-conversion";
import {
  DEFAULT_PRINT_MARGINS,
  PrintSettingsError,
  SUPPORTED_PAPER_SIZES,
  normalizeMargins,
  normalizeSideMode,
  printMarginsSchema,
  validateAndTranslatePrintSettings,
} from "@/lib/print-settings";
import {
  deleteConvertedPdfFile,
  resolveSafeConvertedPath,
  resolveSafeStoragePath,
  writeConvertedPdfFile,
} from "@/lib/private-storage";
import {
  isPrintableOrderItem,
  serializePrintJob,
} from "@/lib/print-queue-service";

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

const jobActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("start"),
    printerName: z.string().trim().min(1).max(200).optional(),
    printerCapabilities: capabilitiesSchema,
  }),
  z.object({
    action: z.literal("complete"),
    spoolerVerified: z.boolean().optional(),
    confirmPhysicalCompletion: z.boolean().optional(),
    spoolerJobId: z.number().int().nullable().optional(),
    spoolerStatusText: z.string().trim().max(200).optional(),
    submittedAt: z.string().datetime().nullable().optional(),
  }),
  z.object({
    action: z.literal("uncertain"),
    spoolerJobId: z.number().int().nullable().optional(),
    spoolerStatusText: z.string().trim().max(200).optional(),
    submittedAt: z.string().datetime().nullable().optional(),
    errorCode: z.string().trim().max(80).optional(),
    errorMessage: z.string().trim().max(400).optional(),
  }),
  z.object({
    action: z.literal("fail"),
    spoolerJobId: z.number().int().nullable().optional(),
    spoolerStatusText: z.string().trim().max(200).optional(),
    errorCode: z.string().trim().max(80).optional(),
    errorMessage: z.string().trim().min(1).max(400),
    isConversionError: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("retry"),
    printerName: z.string().trim().min(1).max(200).optional(),
    confirmUncertainRetry: z.boolean().optional(),
    printerCapabilities: capabilitiesSchema,
    paperSize: z.enum(SUPPORTED_PAPER_SIZES).optional(),
    orientation: z.enum(["portrait", "landscape"]).optional(),
    colorMode: z.enum(["bw", "color"]).optional(),
    sideMode: z.enum(["single", "double", "double_long", "double_short"]).optional(),
    copies: z.number().int().min(1).max(500).optional(),
    pageRange: z.string().trim().max(120).optional(),
    scaling: z.enum(["fit", "actual", "fill"]).optional(),
    margins: printMarginsSchema.optional(),
  }),
]);

async function verifyJobDocumentHashOnDisk(job: {
  fileId: unknown;
  shopId: string;
  convertedPdfPath?: string;
  convertedPdfHash?: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const fileDoc = await FileModel.findOne({
    _id: String(job.fileId),
    shopId: job.shopId,
  }).lean();

  if (!fileDoc) {
    return {
      ok: false,
      error: "Source document is no longer available in private storage.",
    };
  }

  let targetPath: string;
  try {
    targetPath = job.convertedPdfPath
      ? resolveSafeConvertedPath(job.convertedPdfPath)
      : resolveSafeStoragePath(fileDoc.storagePath);
  } catch {
    return { ok: false, error: "Unsafe document storage path." };
  }

  const buf = await fs.readFile(targetPath).catch(() => null);
  if (!buf) {
    return {
      ok: false,
      error: "Printable document file is missing from private storage.",
    };
  }

  if (job.convertedPdfHash) {
    const actualHash = crypto.createHash("sha256").update(buf).digest("hex");
    if (actualHash.toLowerCase() !== job.convertedPdfHash.toLowerCase()) {
      return {
        ok: false,
        error:
          "Document integrity mismatch: stored printable PDF changed since approval/conversion. Printing aborted.",
      };
    }
  }

  return { ok: true };
}

async function maybeCompleteParentOrder(
  orderId: string,
  shopId: string
): Promise<{ orderCompleted: boolean; orderStatus: string | null }> {
  const [order, allJobs] = await Promise.all([
    Order.findOne({ orderId, shopId }).lean(),
    PrintJob.find({ orderId, shopId }).lean(),
  ]);

  if (!order) return { orderCompleted: false, orderStatus: null };
  if (order.orderStatus !== "Printing") {
    return { orderCompleted: false, orderStatus: order.orderStatus };
  }

  const requiredPrintableIds = (order.items || [])
    .filter((it) => isPrintableOrderItem(it))
    .map((it) => String(it.fileId));

  if (requiredPrintableIds.length === 0 || allJobs.length === 0) {
    return { orderCompleted: false, orderStatus: order.orderStatus };
  }

  // Every existing job must be completed; zero queued/printing/uncertain/failed allowed
  const hasIncompleteJob = allJobs.some((j) => j.status !== "completed");
  if (hasIncompleteJob) {
    return { orderCompleted: false, orderStatus: order.orderStatus };
  }

  const completedFileIds = new Set(
    allJobs.filter((j) => j.status === "completed").map((j) => String(j.fileId))
  );
  const allRequiredPrinted = requiredPrintableIds.every((fid) =>
    completedFileIds.has(fid)
  );
  if (!allRequiredPrinted) {
    return { orderCompleted: false, orderStatus: order.orderStatus };
  }

  const now = new Date();
  const updatedOrder = await Order.findOneAndUpdate(
    { orderId, shopId, orderStatus: "Printing" },
    {
      $set: { orderStatus: "Completed" },
      $push: {
        statusHistory: {
          status: "Completed",
          timestamp: now,
          note: `All ${requiredPrintableIds.length} printable document job(s) verified completed`,
        },
      },
    },
    { returnDocument: "after" }
  ).lean();

  if (!updatedOrder) {
    return { orderCompleted: false, orderStatus: order.orderStatus };
  }

  emitOrderUpdatedFromApi({
    orderId: updatedOrder.orderId,
    shopId: updatedOrder.shopId,
    orderStatus: updatedOrder.orderStatus,
    paymentStatus: updatedOrder.paymentStatus,
    paymentMethod: updatedOrder.paymentMethod,
    updatedAt: updatedOrder.updatedAt.toISOString(),
  });

  return { orderCompleted: true, orderStatus: "Completed" };
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ jobId: string }> }
) {
  try {
    const owner = await requireAuthenticatedOwner(req);
    const { jobId } = await context.params;
    const body = await req.json();
    const parsed = jobActionSchema.parse(body);

    await connectDB();

    const shop = await Shop.findOne({ ownerId: owner.id }).lean();
    if (!shop) {
      return NextResponse.json(
        { error: "Shop registration required." },
        { status: 404 }
      );
    }

    const existing = await PrintJob.findOne({
      jobId: jobId.trim(),
      shopId: shop.shopId,
    }).lean();

    if (!existing) {
      return NextResponse.json(
        { error: "Print job not found for your shop." },
        { status: 404 }
      );
    }

    const now = new Date();

    if (parsed.action === "start") {
      if (existing.conversionStatus === "failed") {
        return NextResponse.json(
          {
            error:
              existing.conversionErrorMessage ||
              "Document conversion failed. Retry the job after resolving conversion issues.",
          },
          { status: 409 }
        );
      }

      // Validate capabilities & frozen print settings before starting
      try {
        validateAndTranslatePrintSettings({
          copies: existing.copies,
          colorMode: existing.colorMode,
          sideMode: existing.sideMode,
          pageRange: existing.pageRange || "all",
          paperSize: existing.paperSize || "A4",
          orientation: existing.orientation || "portrait",
          scaling: existing.scaling || "fit",
          margins: existing.margins || DEFAULT_PRINT_MARGINS,
          actualPageCount: Math.max(1, existing.convertedPageCount || 1),
          printerCapabilities: parsed.printerCapabilities,
        });
      } catch (err) {
        if (err instanceof PrintSettingsError) {
          return NextResponse.json({ error: err.message }, { status: 400 });
        }
        throw err;
      }

      const integrity = await verifyJobDocumentHashOnDisk(existing);
      if (!integrity.ok) {
        return NextResponse.json({ error: integrity.error }, { status: 409 });
      }

      const updated = await PrintJob.findOneAndUpdate(
        { jobId: existing.jobId, shopId: shop.shopId, status: "queued" },
        {
          $set: {
            status: "printing",
            startedAt: now,
            errorCode: "",
            errorMessage: "",
            ...(parsed.printerName ? { printerName: parsed.printerName } : {}),
          },
        },
        { returnDocument: "after" }
      ).lean();

      if (!updated) {
        return NextResponse.json(
          {
            error: `Print job cannot start because its current status is "${existing.status}".`,
          },
          { status: 409 }
        );
      }

      return NextResponse.json({
        job: serializePrintJob(updated),
        orderCompleted: false,
      });
    }

    if (parsed.action === "complete") {
      if (existing.status === "printing") {
        if (!parsed.spoolerVerified) {
          return NextResponse.json(
            {
              error:
                "Cannot mark job completed without Windows spooler verification. Record outcome as 'uncertain' instead.",
            },
            { status: 400 }
          );
        }
      } else if (existing.status === "uncertain") {
        if (!parsed.confirmPhysicalCompletion) {
          return NextResponse.json(
            {
              error:
                "Confirming physical completion of an uncertain print job requires explicit owner confirmation.",
            },
            { status: 400 }
          );
        }
      } else {
        return NextResponse.json(
          {
            error: `Cannot complete job from "${existing.status}" status.`,
          },
          { status: 409 }
        );
      }

      const updated = await PrintJob.findOneAndUpdate(
        {
          jobId: existing.jobId,
          shopId: shop.shopId,
          status: existing.status,
        },
        {
          $set: {
            status: "completed",
            completedAt: now,
            errorCode: "",
            errorMessage: "",
            ...(parsed.spoolerJobId !== undefined
              ? { spoolerJobId: parsed.spoolerJobId }
              : {}),
            ...(parsed.spoolerStatusText
              ? { spoolerStatusText: parsed.spoolerStatusText }
              : existing.status === "uncertain"
              ? { spoolerStatusText: "Confirmed Physically by Owner" }
              : {}),
            ...(parsed.submittedAt
              ? { submittedAt: new Date(parsed.submittedAt) }
              : {}),
          },
        },
        { returnDocument: "after" }
      ).lean();

      if (!updated) {
        return NextResponse.json(
          { error: "Print job status changed concurrently." },
          { status: 409 }
        );
      }

      const completion = await maybeCompleteParentOrder(
        updated.orderId,
        shop.shopId
      );

      return NextResponse.json({
        job: serializePrintJob(updated),
        orderCompleted: completion.orderCompleted,
        orderStatus: completion.orderStatus,
      });
    }

    if (parsed.action === "uncertain") {
      const updated = await PrintJob.findOneAndUpdate(
        {
          jobId: existing.jobId,
          shopId: shop.shopId,
          status: "printing",
        },
        {
          $set: {
            status: "uncertain",
            submittedAt: parsed.submittedAt
              ? new Date(parsed.submittedAt)
              : now,
            spoolerJobId: parsed.spoolerJobId ?? null,
            spoolerStatusText:
              parsed.spoolerStatusText || "Submitted (Spooler Unverified)",
            errorCode: parsed.errorCode || "SPOOLER_UNCERTAIN",
            errorMessage:
              parsed.errorMessage ||
              "Print job was submitted, but spooler completion could not be verified. Check output tray before confirming or retrying.",
          },
        },
        { returnDocument: "after" }
      ).lean();

      if (!updated) {
        return NextResponse.json(
          {
            error: `Cannot mark job uncertain from "${existing.status}" status.`,
          },
          { status: 409 }
        );
      }

      return NextResponse.json({
        job: serializePrintJob(updated),
        orderCompleted: false,
      });
    }

    if (parsed.action === "fail") {
      const updated = await PrintJob.findOneAndUpdate(
        {
          jobId: existing.jobId,
          shopId: shop.shopId,
          status: { $in: ["queued", "printing"] },
        },
        {
          $set: {
            status: "failed",
            errorCode: parsed.errorCode || "PRINT_FAILED",
            errorMessage: parsed.errorMessage,
            ...(parsed.isConversionError
              ? {
                  conversionStatus: "failed",
                  conversionErrorCode: parsed.errorCode || "CONVERSION_FAILED",
                  conversionErrorMessage: parsed.errorMessage,
                }
              : {}),
            ...(parsed.spoolerJobId !== undefined
              ? { spoolerJobId: parsed.spoolerJobId }
              : {}),
            ...(parsed.spoolerStatusText
              ? { spoolerStatusText: parsed.spoolerStatusText }
              : {}),
          },
        },
        { returnDocument: "after" }
      ).lean();

      if (!updated) {
        return NextResponse.json(
          { error: `Cannot fail job from "${existing.status}" status.` },
          { status: 409 }
        );
      }

      return NextResponse.json({
        job: serializePrintJob(updated),
        orderCompleted: false,
      });
    }

    // action === "retry"
    if (existing.status === "uncertain" && !parsed.confirmUncertainRetry) {
      return NextResponse.json(
        {
          error:
            "Retrying an uncertain print job requires explicit owner confirmation after checking the physical printer tray.",
        },
        { status: 400 }
      );
    }

    if (existing.status !== "failed" && existing.status !== "uncertain") {
      return NextResponse.json(
        {
          error: `Only failed or confirmed uncertain jobs can be retried (current status: "${existing.status}").`,
        },
        { status: 409 }
      );
    }

    const nextPaperSize = parsed.paperSize || existing.paperSize || "A4";
    const nextOrientation =
      parsed.orientation || existing.orientation || "portrait";
    const nextColorMode = parsed.colorMode || existing.colorMode;
    const nextSideMode = normalizeSideMode(parsed.sideMode || existing.sideMode);
    const nextCopies = parsed.copies ?? existing.copies;
    const nextPageRange = parsed.pageRange ?? existing.pageRange ?? "all";
    const nextScaling = parsed.scaling || existing.scaling || "fit";
    const nextMargins = normalizeMargins(
      parsed.margins || existing.margins || DEFAULT_PRINT_MARGINS
    );

    const isImageJob = ["jpg", "jpeg", "png"].includes(
      existing.originalFileFormat || ""
    );
    const imageLayoutChanged =
      isImageJob &&
      (nextPaperSize !== (existing.paperSize || "A4") ||
        nextOrientation !== (existing.orientation || "portrait") ||
        nextScaling !== (existing.scaling || "fit") ||
        JSON.stringify(nextMargins) !==
          JSON.stringify(normalizeMargins(existing.margins)));

    const needsReconvert =
      existing.conversionStatus === "failed" || imageLayoutChanged;

    let conversionUpdates: Record<string, unknown> = {};
    let effectivePageCount = Math.max(1, existing.convertedPageCount || 1);

    if (needsReconvert) {
      const fileDoc = await FileModel.findOne({
        _id: existing.fileId,
        shopId: shop.shopId,
      }).lean();
      if (!fileDoc) {
        return NextResponse.json(
          { error: "Source document missing; cannot retry conversion." },
          { status: 404 }
        );
      }

      const sourcePath = resolveSafeStoragePath(fileDoc.storagePath);
      const sourceBuf = await fs.readFile(sourcePath).catch(() => null);
      if (!sourceBuf) {
        return NextResponse.json(
          { error: "Original document file could not be read." },
          { status: 404 }
        );
      }

      try {
        const normalized = await normalizeDocumentToPdf({
          buffer: sourceBuf,
          originalFilename: existing.originalFilename,
          mimeType: fileDoc.fileType,
          paperSize: nextPaperSize,
          orientation: nextOrientation,
          scaling: nextScaling,
          margins: nextMargins,
        });

        validateAndTranslatePrintSettings({
          copies: nextCopies,
          colorMode: nextColorMode,
          sideMode: nextSideMode,
          pageRange: nextPageRange,
          paperSize: nextPaperSize,
          orientation: nextOrientation,
          scaling: nextScaling,
          margins: nextMargins,
          actualPageCount: normalized.pageCount,
          printerCapabilities: parsed.printerCapabilities,
        });

        let newConvertedPath = existing.convertedPdfPath || "";
        if (normalized.conversionRequired) {
          const oldPath = existing.convertedPdfPath;
          const written = await writeConvertedPdfFile({
            shopId: shop.shopId,
            orderId: existing.orderId,
            jobId: existing.jobId,
            pdfBuffer: normalized.pdfBuffer,
          });
          newConvertedPath = written.relativePath;
          if (oldPath && oldPath !== newConvertedPath) {
            await deleteConvertedPdfFile(oldPath).catch(() => {});
          }
        }

        effectivePageCount = normalized.pageCount;
        conversionUpdates = {
          conversionRequired: normalized.conversionRequired,
          conversionStatus: normalized.conversionRequired
            ? "converted"
            : "not_required",
          conversionEngine: normalized.conversionEngine,
          convertedPageCount: normalized.pageCount,
          convertedPdfPath: newConvertedPath,
          convertedPdfHash: normalized.sha256,
          conversionErrorCode: "",
          conversionErrorMessage: "",
        };
      } catch (err) {
        if (err instanceof PrintSettingsError) {
          return NextResponse.json({ error: err.message }, { status: 400 });
        }
        if (err instanceof DocumentConversionError) {
          const updatedFailed = await PrintJob.findOneAndUpdate(
            {
              jobId: existing.jobId,
              shopId: shop.shopId,
              status: existing.status,
            },
            {
              $set: {
                status: "failed",
                conversionStatus: "failed",
                conversionErrorCode: err.code,
                conversionErrorMessage: err.message,
                errorCode: err.code,
                errorMessage: err.message,
              },
              $inc: { attemptCount: 1 },
            },
            { returnDocument: "after" }
          ).lean();

          return NextResponse.json(
            {
              error: err.message,
              job: updatedFailed ? serializePrintJob(updatedFailed) : null,
            },
            { status: err.status }
          );
        }
        throw err;
      }
    } else {
      // Validate updated settings against known page count and verify document hash did not change
      try {
        validateAndTranslatePrintSettings({
          copies: nextCopies,
          colorMode: nextColorMode,
          sideMode: nextSideMode,
          pageRange: nextPageRange,
          paperSize: nextPaperSize,
          orientation: nextOrientation,
          scaling: nextScaling,
          margins: nextMargins,
          actualPageCount: effectivePageCount,
          printerCapabilities: parsed.printerCapabilities,
        });
      } catch (err) {
        if (err instanceof PrintSettingsError) {
          return NextResponse.json({ error: err.message }, { status: 400 });
        }
        throw err;
      }

      const integrity = await verifyJobDocumentHashOnDisk(existing);
      if (!integrity.ok) {
        return NextResponse.json({ error: integrity.error }, { status: 409 });
      }
    }

    const retried = await PrintJob.findOneAndUpdate(
      {
        jobId: existing.jobId,
        shopId: shop.shopId,
        status: existing.status,
      },
      {
        $set: {
          status: "queued",
          spoolerJobId: null,
          spoolerStatusText: "",
          submittedAt: null,
          startedAt: null,
          completedAt: null,
          errorCode: "",
          errorMessage: "",
          paperSize: nextPaperSize,
          orientation: nextOrientation,
          colorMode: nextColorMode,
          sideMode: nextSideMode,
          copies: nextCopies,
          pageRange: nextPageRange,
          scaling: nextScaling,
          margins: nextMargins,
          ...conversionUpdates,
          ...(parsed.printerName ? { printerName: parsed.printerName } : {}),
        },
        $inc: { attemptCount: 1 },
      },
      { returnDocument: "after" }
    ).lean();

    if (!retried) {
      return NextResponse.json(
        { error: "Print job retry conflicted with a concurrent update." },
        { status: 409 }
      );
    }

    return NextResponse.json({
      job: serializePrintJob(retried),
      orderCompleted: false,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
