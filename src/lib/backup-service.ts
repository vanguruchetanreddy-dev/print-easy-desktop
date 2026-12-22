import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import mongoose from "mongoose";
import { connectDB } from "./db";
import {
  PathTraversalError,
  getConvertedStorageRoot,
  getStorageRoot,
  resolveSafeConvertedPath,
  resolveSafeStoragePath,
} from "./private-storage";
import { User } from "../models/User";
import { Shop } from "../models/Shop";
import { Order } from "../models/Order";
import { FileModel } from "../models/File";
import { PrintJob } from "../models/PrintJob";

const EJSON = mongoose.mongo.BSON.EJSON;

export class BackupIntegrityError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "BackupIntegrityError";
    this.code = code;
  }
}

export interface BackupFileEntry {
  kind: "upload" | "converted";
  relativePath: string;
  sha256: string;
  bytes: number;
}

export interface BackupManifest {
  version: 1;
  createdAt: string;
  dbName: string;
  counts: {
    users: number;
    shops: number;
    orders: number;
    files: number;
    printJobs: number;
    uploadedFiles: number;
    convertedFiles: number;
  };
  collectionChecksums: Record<string, string>;
  files: BackupFileEntry[];
}

function sha256(buf: Buffer): string {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function assertSafeRelativeBackupPath(relPath: string): string {
  if (!relPath || path.isAbsolute(relPath) || relPath.includes("..")) {
    throw new BackupIntegrityError(
      "UNSAFE_BACKUP_PATH",
      `Unsafe relative path in backup manifest: "${relPath}"`
    );
  }
  return relPath;
}

export async function createPrintEasyBackup(params: {
  outputDir: string;
  shopId?: string;
}): Promise<{ backupDir: string; manifest: BackupManifest }> {
  await connectDB();

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupDir = path.resolve(params.outputDir, `print-easy-backup-${stamp}`);
  const dbDir = path.join(backupDir, "db");
  const uploadsBackupDir = path.join(backupDir, "storage", "uploads");
  const convertedBackupDir = path.join(backupDir, "storage", "converted");

  await Promise.all([
    fs.mkdir(dbDir, { recursive: true }),
    fs.mkdir(uploadsBackupDir, { recursive: true }),
    fs.mkdir(convertedBackupDir, { recursive: true }),
  ]);

  const shopFilter = params.shopId ? { shopId: params.shopId } : {};
  const [users, shops, orders, files, printJobs] = await Promise.all([
    User.find(shopFilter).select("+passwordHash").lean(),
    Shop.find(shopFilter).lean(),
    Order.find(shopFilter).lean(),
    FileModel.find(shopFilter).lean(),
    PrintJob.find(shopFilter).lean(),
  ]);

  const collections: Record<string, unknown[]> = {
    users,
    shops,
    orders,
    files,
    printjobs: printJobs,
  };

  const collectionChecksums: Record<string, string> = {};
  for (const [name, docs] of Object.entries(collections)) {
    const serialized = Buffer.from(
      EJSON.stringify(docs, { relaxed: false }, 2),
      "utf8"
    );
    collectionChecksums[name] = sha256(serialized);
    await fs.writeFile(path.join(dbDir, `${name}.ejson`), serialized);
  }

  const fileEntries: BackupFileEntry[] = [];
  const uploadsRoot = getStorageRoot();
  const convertedRoot = getConvertedStorageRoot();

  const seenPaths = new Set<string>();

  for (const f of files) {
    if (!f.storagePath) continue;
    const abs = resolveSafeStoragePath(f.storagePath);
    const rel = path.relative(uploadsRoot, abs);
    if (seenPaths.has(`upload:${rel}`)) continue;
    const data = await fs.readFile(abs).catch(() => null);
    if (!data) continue;

    seenPaths.add(`upload:${rel}`);
    const dest = path.resolve(uploadsBackupDir, rel);
    if (!dest.startsWith(uploadsBackupDir + path.sep)) {
      throw new PathTraversalError("Unsafe upload backup target path");
    }
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.writeFile(dest, data);
    fileEntries.push({
      kind: "upload",
      relativePath: rel,
      sha256: sha256(data),
      bytes: data.length,
    });
  }

  for (const j of printJobs) {
    if (!j.convertedPdfPath) continue;
    const abs = resolveSafeConvertedPath(j.convertedPdfPath);
    const rel = path.relative(convertedRoot, abs);
    if (seenPaths.has(`converted:${rel}`)) continue;
    const data = await fs.readFile(abs).catch(() => null);
    if (!data) continue;

    seenPaths.add(`converted:${rel}`);
    const dest = path.resolve(convertedBackupDir, rel);
    if (!dest.startsWith(convertedBackupDir + path.sep)) {
      throw new PathTraversalError("Unsafe converted backup target path");
    }
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.writeFile(dest, data);
    fileEntries.push({
      kind: "converted",
      relativePath: rel,
      sha256: sha256(data),
      bytes: data.length,
    });
  }

  const manifest: BackupManifest = {
    version: 1,
    createdAt: new Date().toISOString(),
    // Store only DB name — NEVER MONGODB_URI or credentials
    dbName: process.env.MONGODB_DB_NAME?.trim() || "print_easy",
    counts: {
      users: users.length,
      shops: shops.length,
      orders: orders.length,
      files: files.length,
      printJobs: printJobs.length,
      uploadedFiles: fileEntries.filter((e) => e.kind === "upload").length,
      convertedFiles: fileEntries.filter((e) => e.kind === "converted").length,
    },
    collectionChecksums,
    files: fileEntries,
  };

  await fs.writeFile(
    path.join(backupDir, "manifest.json"),
    JSON.stringify(manifest, null, 2),
    "utf8"
  );

  return { backupDir, manifest };
}

export async function verifyPrintEasyBackup(
  backupDir: string
): Promise<BackupManifest> {
  const absBackupDir = path.resolve(backupDir);
  const manifestPath = path.join(absBackupDir, "manifest.json");
  let rawManifest: string;
  try {
    rawManifest = await fs.readFile(manifestPath, "utf8");
  } catch {
    throw new BackupIntegrityError(
      "MANIFEST_MISSING",
      "Backup manifest.json could not be read."
    );
  }

  let manifest: BackupManifest;
  try {
    manifest = JSON.parse(rawManifest) as BackupManifest;
  } catch {
    throw new BackupIntegrityError(
      "MANIFEST_CORRUPT",
      "Backup manifest.json is not valid JSON."
    );
  }

  if (manifest.version !== 1 || !manifest.collectionChecksums) {
    throw new BackupIntegrityError(
      "MANIFEST_UNSUPPORTED",
      "Unsupported backup manifest version or structure."
    );
  }

  // Verify collection EJSON checksums
  for (const [name, expectedHash] of Object.entries(
    manifest.collectionChecksums
  )) {
    const filePath = path.join(absBackupDir, "db", `${name}.ejson`);
    const buf = await fs.readFile(filePath).catch(() => null);
    if (!buf) {
      throw new BackupIntegrityError(
        "COLLECTION_MISSING",
        `Missing backup collection snapshot: ${name}.ejson`
      );
    }
    if (sha256(buf) !== expectedHash) {
      throw new BackupIntegrityError(
        "COLLECTION_CHECKSUM_MISMATCH",
        `Integrity verification failed for ${name}.ejson (checksum mismatch).`
      );
    }
  }

  // Verify all backed-up upload/converted binary files
  for (const entry of manifest.files || []) {
    const safeRel = assertSafeRelativeBackupPath(entry.relativePath);
    const baseSub =
      entry.kind === "converted"
        ? path.join(absBackupDir, "storage", "converted")
        : path.join(absBackupDir, "storage", "uploads");
    const candidate = path.resolve(baseSub, safeRel);
    if (!candidate.startsWith(baseSub + path.sep)) {
      throw new BackupIntegrityError(
        "UNSAFE_BACKUP_PATH",
        `Backup entry escaped storage boundary: ${entry.relativePath}`
      );
    }
    const buf = await fs.readFile(candidate).catch(() => null);
    if (!buf) {
      throw new BackupIntegrityError(
        "FILE_MISSING",
        `Backup file missing: ${entry.relativePath}`
      );
    }
    if (sha256(buf) !== entry.sha256) {
      throw new BackupIntegrityError(
        "FILE_CHECKSUM_MISMATCH",
        `Integrity verification failed for file "${entry.relativePath}".`
      );
    }
  }

  return manifest;
}

export async function restorePrintEasyBackup(params: {
  backupDir: string;
  replaceExisting?: boolean;
}): Promise<{
  restoredCounts: BackupManifest["counts"];
  interruptedPrintJobsMarkedUncertain: number;
}> {
  const absBackupDir = path.resolve(params.backupDir);
  const manifest = await verifyPrintEasyBackup(absBackupDir);

  await connectDB();

  // Read verified EJSON collections
  const loadCollection = async (name: string) => {
    const raw = await fs.readFile(
      path.join(absBackupDir, "db", `${name}.ejson`),
      "utf8"
    );
    const parsed = EJSON.parse(raw, { relaxed: false });
    return Array.isArray(parsed) ? (parsed as Array<Record<string, unknown>>) : [];
  };

  const [users, shops, orders, files, printJobs] = await Promise.all([
    loadCollection("users"),
    loadCollection("shops"),
    loadCollection("orders"),
    loadCollection("files"),
    loadCollection("printjobs"),
  ]);

  // Restore files cleanly first into private storage
  for (const entry of manifest.files) {
    const safeRel = assertSafeRelativeBackupPath(entry.relativePath);
    const srcBase =
      entry.kind === "converted"
        ? path.join(absBackupDir, "storage", "converted")
        : path.join(absBackupDir, "storage", "uploads");
    const srcFile = path.resolve(srcBase, safeRel);
    const destFile =
      entry.kind === "converted"
        ? resolveSafeConvertedPath(safeRel)
        : resolveSafeStoragePath(safeRel);

    const bytes = await fs.readFile(srcFile);
    await fs.mkdir(path.dirname(destFile), { recursive: true });
    await fs.writeFile(destFile, bytes);
  }

  if (params.replaceExisting) {
    await Promise.all([
      User.deleteMany({}),
      Shop.deleteMany({}),
      Order.deleteMany({}),
      FileModel.deleteMany({}),
      PrintJob.deleteMany({}),
    ]);
  }

  const upsertDocs = async (
    model: {
      bulkWrite: (
        ops: Array<{
          replaceOne: {
            filter: { _id: unknown };
            replacement: Record<string, unknown>;
            upsert: true;
          };
        }>
      ) => Promise<unknown>;
    },
    docs: Array<Record<string, unknown>>
  ) => {
    if (docs.length === 0) return;
    await model.bulkWrite(
      docs.map((doc) => ({
        replaceOne: {
          filter: { _id: doc._id },
          replacement: doc,
          upsert: true,
        },
      }))
    );
  };

  // Safety rule: never restore a PrintJob in active "printing" status
  let interruptedCount = 0;
  const safePrintJobs = printJobs.map((job) => {
    if (job.status === "printing") {
      interruptedCount += 1;
      return {
        ...job,
        status: "uncertain",
        spoolerStatusText: "Restored From Backup (Verify Tray)",
        errorCode: "RESTORED_FROM_BACKUP",
        errorMessage:
          "Print job was actively printing when this backup was taken. Check the physical printer tray before confirming or retrying.",
      };
    }
    return job;
  });

  await Promise.all([
    upsertDocs(User, users),
    upsertDocs(Shop, shops),
    upsertDocs(Order, orders),
    upsertDocs(FileModel, files),
    upsertDocs(PrintJob, safePrintJobs),
  ]);

  return {
    restoredCounts: manifest.counts,
    interruptedPrintJobsMarkedUncertain: interruptedCount,
  };
}
