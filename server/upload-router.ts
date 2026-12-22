import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import express, { type Request, type Response, type NextFunction } from "express";
import multer from "multer";
import { ZodError } from "zod";
import {
  FileValidationError,
  getMaxFileSizeBytes,
  getMaxFilesPerOrder,
} from "../src/lib/file-inspection";
import {
  getTempUploadRoot,
  sanitizeOriginalFilename,
} from "../src/lib/private-storage";
import {
  OrderSubmissionError,
  processOrderSubmission,
} from "../src/lib/order-submission";
import { emitOrderCreated } from "./socket";
import { checkRateLimit } from "../src/lib/rate-limit";
import { DatabaseConfigError, DatabaseConnectionError } from "../src/lib/db";

const ALLOWED_EXTENSIONS = new Set([".pdf", ".docx", ".jpg", ".jpeg", ".png"]);

function getExpressClientIp(req: Request): string {
  const fwd = req.headers["x-forwarded-for"];
  if (typeof fwd === "string" && fwd.trim()) {
    return fwd.split(",")[0].trim();
  }
  return req.ip || req.socket.remoteAddress || "127.0.0.1";
}

function createMulterMiddleware() {
  const tempRoot = getTempUploadRoot();
  const storage = multer.diskStorage({
    destination: (_req, _file, cb) => {
      fs.mkdir(tempRoot, { recursive: true })
        .then(() => cb(null, tempRoot))
        .catch((err) => cb(err as Error, tempRoot));
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || "").toLowerCase();
      const safeExt = ALLOWED_EXTENSIONS.has(ext) ? ext : ".bin";
      cb(null, `${crypto.randomUUID()}${safeExt}`);
    },
  });

  return multer({
    storage,
    limits: {
      fileSize: getMaxFileSizeBytes(),
      files: getMaxFilesPerOrder(),
      fields: 20,
      fieldSize: 512 * 1024,
    },
    fileFilter: (_req, file, cb) => {
      const ext = path.extname(file.originalname || "").toLowerCase();
      if (!ALLOWED_EXTENSIONS.has(ext)) {
        cb(
          new FileValidationError(
            `Unsupported file type "${sanitizeOriginalFilename(file.originalname)}". Allowed: PDF, DOCX, JPG, JPEG, PNG.`
          )
        );
        return;
      }
      cb(null, true);
    },
  });
}

async function cleanupTempFiles(files?: Express.Multer.File[]) {
  if (!files || files.length === 0) return;
  await Promise.all(
    files.map((f) => fs.unlink(f.path).catch(() => {}))
  );
}

export function createOrderUploadRouter(): express.Router {
  const router = express.Router();
  const upload = createMulterMiddleware();

  router.post(
    "/api/orders/submit",
    (req: Request, res: Response, next: NextFunction) => {
      const ip = getExpressClientIp(req);
      const limit = checkRateLimit("orders:submit", ip, {
        maxRequests: 25,
        windowMs: 15 * 60 * 1000,
      });
      if (!limit.allowed) {
        res.setHeader("Retry-After", String(limit.retryAfterSeconds));
        res.status(429).json({
          error: "Too many order submissions. Please wait a few minutes and try again.",
        });
        return;
      }

      upload.array("files", getMaxFilesPerOrder())(req, res, (err: unknown) => {
        if (err) {
          next(err);
          return;
        }
        next();
      });
    },
    async (req: Request, res: Response) => {
      const uploadedFiles = (req.files as Express.Multer.File[] | undefined) || [];
      try {
        let preferencesParsed: unknown = [];
        if (typeof req.body?.preferences === "string") {
          try {
            preferencesParsed = JSON.parse(req.body.preferences);
          } catch {
            throw new OrderSubmissionError(
              "Invalid printing preferences payload.",
              400
            );
          }
        } else if (Array.isArray(req.body?.preferences)) {
          preferencesParsed = req.body.preferences;
        }

        const fileInputs = await Promise.all(
          uploadedFiles.map(async (f) => ({
            originalFilename: f.originalname,
            buffer: await fs.readFile(f.path),
          }))
        );

        const result = await processOrderSubmission({
          metadata: {
            shopId: req.body?.shopId,
            customerName: req.body?.customerName,
            customerPhone: req.body?.customerPhone,
            specialInstructions: req.body?.specialInstructions || "",
            idempotencyKey: req.body?.idempotencyKey || null,
            preferences: preferencesParsed,
          },
          files: fileInputs,
        });

        if (!result.duplicatePrevented) {
          emitOrderCreated({
            eventId: result.order.orderId,
            orderId: result.order.orderId,
            shopId: result.order.shopId,
            customerName: result.customerName,
            documentCount: result.order.items.length,
            numberOfPages: result.order.numberOfPages,
            numberOfCopies: result.order.numberOfCopies,
            totalAmount: result.order.totalAmount,
            orderStatus: result.order.orderStatus,
            paymentStatus: result.order.paymentStatus,
            paymentMethod: result.order.paymentMethod,
            createdAt: new Date(result.order.createdAt).toISOString(),
            items: result.order.items.map((it) => ({
              originalFilename: it.originalFilename,
              fileType: it.fileType,
              fileSize: it.fileSize,
              pageCount: it.pageCount,
              copies: it.copies,
              colorMode: it.colorMode as "bw" | "color",
              sideMode: it.sideMode as "single" | "double",
              estimatedCost: it.estimatedCost,
            })),
          });
        }

        res.status(result.duplicatePrevented ? 200 : 201).json(result);
      } catch (err) {
        if (err instanceof ZodError) {
          res.status(400).json({
            error: err.issues[0]?.message || "Invalid order submission input.",
          });
          return;
        }
        if (
          err instanceof FileValidationError ||
          err instanceof OrderSubmissionError
        ) {
          res.status(err.status).json({ error: err.message });
          return;
        }
        if (
          err instanceof DatabaseConfigError ||
          err instanceof DatabaseConnectionError
        ) {
          res.status(503).json({ error: err.message });
          return;
        }
        if (typeof err === "object" && err !== null && "code" in err) {
          const fsCode = (err as { code?: string }).code;
          if (fsCode === "ENOSPC") {
            res.status(507).json({
              error:
                "Shop server storage disk is full. Please contact the shop owner.",
            });
            return;
          }
          if (fsCode === "EACCES" || fsCode === "EROFS") {
            res.status(500).json({
              error: "Document storage folder is currently not writable.",
            });
            return;
          }
        }
        console.error(
          "[Order Submit Error]",
          err instanceof Error ? err.message : "Submission failed"
        );
        res.status(500).json({
          error: "Failed to submit printing order. Please try again.",
        });
      } finally {
        await cleanupTempFiles(uploadedFiles);
      }
    }
  );

  // Error handler for Multer upload errors (oversized file, too many files, unsupported type)
  router.use(
    (err: unknown, req: Request, res: Response, next: NextFunction) => {
      if (req.path !== "/api/orders/submit") {
        next(err);
        return;
      }

      const uploadedFiles =
        (req.files as Express.Multer.File[] | undefined) || [];
      cleanupTempFiles(uploadedFiles).catch(() => {});

      if (err instanceof multer.MulterError) {
        if (err.code === "LIMIT_FILE_SIZE") {
          res.status(413).json({
            error: "One or more files exceed the 25 MB maximum file size limit.",
          });
          return;
        }
        if (err.code === "LIMIT_FILE_COUNT") {
          res.status(400).json({
            error: `Maximum ${getMaxFilesPerOrder()} files allowed per order.`,
          });
          return;
        }
        res.status(400).json({ error: err.message });
        return;
      }

      if (err instanceof FileValidationError) {
        res.status(400).json({ error: err.message });
        return;
      }

      next(err);
    }
  );

  return router;
}
