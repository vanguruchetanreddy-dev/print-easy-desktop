import crypto from "crypto";
import fs from "fs/promises";
import mongoose from "mongoose";
import { NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { requireAuthenticatedOwner } from "@/lib/auth";
import { handleApiError } from "@/lib/api-error";
import { Shop } from "@/models/Shop";
import { FileModel } from "@/models/File";
import { PrintJob } from "@/models/PrintJob";
import {
  PathTraversalError,
  resolveSafeConvertedPath,
  resolveSafeStoragePath,
  sanitizeOriginalFilename,
} from "@/lib/private-storage";

export async function GET(
  req: Request,
  context: { params: Promise<{ fileId: string }> }
) {
  try {
    const owner = await requireAuthenticatedOwner(req);
    const { fileId } = await context.params;

    if (!mongoose.Types.ObjectId.isValid(fileId)) {
      return NextResponse.json({ error: "Invalid file ID." }, { status: 400 });
    }

    await connectDB();

    const shop = await Shop.findOne({ ownerId: owner.id }).lean();
    if (!shop) {
      return NextResponse.json(
        { error: "Shop registration required to access order files." },
        { status: 403 }
      );
    }

    const fileDoc = await FileModel.findById(fileId).lean();
    if (!fileDoc) {
      return NextResponse.json({ error: "File not found." }, { status: 404 });
    }

    // Strict cross-shop isolation
    if (fileDoc.shopId !== shop.shopId) {
      return NextResponse.json(
        { error: "Access denied. This document belongs to another shop." },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(req.url);
    const variant = searchParams.get("variant");
    const jobIdParam = searchParams.get("jobId")?.trim() || "";
    const dispositionParam =
      searchParams.get("disposition") === "inline" ? "inline" : "attachment";
    const safeDownloadName = sanitizeOriginalFilename(fileDoc.originalFilename);

    // Normalized printable PDF delivery for Electron Print Pipeline
    if (variant === "normalized") {
      if (!jobIdParam) {
        return NextResponse.json(
          { error: "Print job ID is required to access normalized printable PDF." },
          { status: 400 }
        );
      }

      const printJob = await PrintJob.findOne({
        jobId: jobIdParam,
        shopId: shop.shopId,
        fileId: fileDoc._id,
      }).lean();

      if (!printJob) {
        return NextResponse.json(
          { error: "Print job not found for this document." },
          { status: 404 }
        );
      }

      if (printJob.conversionStatus === "failed") {
        return NextResponse.json(
          {
            error:
              printJob.conversionErrorMessage ||
              "Document conversion failed for this print job.",
          },
          { status: 409 }
        );
      }

      let pdfPath: string;
      try {
        pdfPath = printJob.convertedPdfPath
          ? resolveSafeConvertedPath(printJob.convertedPdfPath)
          : resolveSafeStoragePath(fileDoc.storagePath);
      } catch (err) {
        if (err instanceof PathTraversalError) {
          return NextResponse.json(
            { error: "Invalid converted document storage location." },
            { status: 403 }
          );
        }
        throw err;
      }

      const pdfBuffer = await fs.readFile(pdfPath).catch(() => null);
      if (!pdfBuffer) {
        return NextResponse.json(
          { error: "Printable PDF file is missing from private storage." },
          { status: 404 }
        );
      }

      const actualHash = crypto
        .createHash("sha256")
        .update(pdfBuffer)
        .digest("hex");
      if (
        printJob.convertedPdfHash &&
        actualHash.toLowerCase() !== printJob.convertedPdfHash.toLowerCase()
      ) {
        return NextResponse.json(
          {
            error:
              "Normalized PDF integrity hash mismatch. Print aborted to avoid printing a modified file.",
          },
          { status: 409 }
        );
      }

      return new NextResponse(new Uint8Array(pdfBuffer), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `inline; filename="${safeDownloadName}.pdf"`,
          "X-Content-Type-Options": "nosniff",
          "X-Document-Sha256": actualHash,
          "Cache-Control": "private, no-store",
        },
      });
    }

    let safePath: string;
    try {
      safePath = resolveSafeStoragePath(fileDoc.storagePath);
    } catch (err) {
      if (err instanceof PathTraversalError) {
        return NextResponse.json(
          { error: "Invalid file storage location." },
          { status: 403 }
        );
      }
      throw err;
    }

    const buffer = await fs.readFile(safePath).catch(() => null);
    if (!buffer) {
      return NextResponse.json(
        { error: "Document file is no longer available on storage." },
        { status: 404 }
      );
    }

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": fileDoc.fileType || "application/octet-stream",
        "Content-Disposition": `${dispositionParam}; filename="${safeDownloadName}"`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
