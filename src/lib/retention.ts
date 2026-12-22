import fs from "fs/promises";
import path from "path";
import { connectDB } from "./db";
import { FileModel } from "../models/File";
import { Order } from "../models/Order";
import { PrintJob } from "../models/PrintJob";
import {
  deleteConvertedPdfFile,
  deletePrivateFile,
  getTempUploadRoot,
} from "./private-storage";

export const ACTIVE_ORDER_STATUSES = new Set([
  "Pending",
  "New Order",
  "Under Review",
  "Approved",
  "Printing",
]);

export function getDocumentRetentionHours(): number {
  const parsed = parseInt(process.env.DOCUMENT_RETENTION_HOURS || "48", 10);
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : 48;
}

export function computeFileExpiryDate(from = new Date()): Date {
  const hours = getDocumentRetentionHours();
  return new Date(from.getTime() + hours * 60 * 60 * 1000);
}

export interface RetentionCleanupSummary {
  checkedExpiredFiles: number;
  deletedFiles: number;
  skippedActiveOrderFiles: number;
  deletedTempFiles: number;
}

export async function cleanupExpiredDocuments(): Promise<RetentionCleanupSummary> {
  await connectDB();

  const now = new Date();
  const expiredFiles = await FileModel.find({
    expiresAt: { $lte: now },
  }).lean();

  let deletedFiles = 0;
  let skippedActiveOrderFiles = 0;

  if (expiredFiles.length > 0) {
    const orderIds = Array.from(new Set(expiredFiles.map((f) => f.orderId)));
    const orders = await Order.find(
      { orderId: { $in: orderIds } },
      { orderId: 1, orderStatus: 1 }
    ).lean();

    const statusByOrderId = new Map<string, string>();
    for (const order of orders) {
      statusByOrderId.set(order.orderId, order.orderStatus);
    }

    for (const file of expiredFiles) {
      const status = statusByOrderId.get(file.orderId);
      // NEVER delete files belonging to active orders
      if (status && ACTIVE_ORDER_STATUSES.has(status)) {
        skippedActiveOrderFiles += 1;
        continue;
      }

      await deletePrivateFile(file.storagePath);
      const jobsForFile = await PrintJob.find(
        { fileId: file._id, convertedPdfPath: { $ne: "" } },
        { _id: 1, convertedPdfPath: 1 }
      ).lean();
      for (const pj of jobsForFile) {
        if (pj.convertedPdfPath) {
          await deleteConvertedPdfFile(pj.convertedPdfPath).catch(() => {});
        }
      }
      if (jobsForFile.length > 0) {
        await PrintJob.updateMany(
          { fileId: file._id },
          { $set: { convertedPdfPath: "" } }
        ).catch(() => {});
      }
      await FileModel.deleteOne({ _id: file._id });
      deletedFiles += 1;
    }
  }

  // Also clean stale temporary staging files or conversion subdirs older than 1 hour
  let deletedTempFiles = 0;
  const tmpDir = getTempUploadRoot();
  const tempEntries = await fs.readdir(tmpDir).catch(() => []);
  const oneHourAgo = Date.now() - 60 * 60 * 1000;
  for (const name of tempEntries) {
    const full = path.join(tmpDir, name);
    try {
      const stat = await fs.stat(full);
      if (stat.mtimeMs < oneHourAgo) {
        if (stat.isFile()) {
          await fs.unlink(full);
          deletedTempFiles += 1;
        } else if (stat.isDirectory()) {
          await fs.rm(full, { recursive: true, force: true });
          deletedTempFiles += 1;
        }
      }
    } catch {
      // Ignore concurrent cleanup
    }
  }

  return {
    checkedExpiredFiles: expiredFiles.length,
    deletedFiles,
    skippedActiveOrderFiles,
    deletedTempFiles,
  };
}

let schedulerStarted = false;

export function startRetentionCleanupScheduler() {
  if (schedulerStarted) return;
  schedulerStarted = true;

  const timer = setInterval(() => {
    cleanupExpiredDocuments().catch((err) => {
      console.error("[Retention Cleanup Error]", err);
    });
  }, 60 * 60 * 1000);

  if (typeof timer.unref === "function") {
    timer.unref();
  }
}
