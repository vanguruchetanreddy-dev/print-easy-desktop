import crypto from "crypto";
import fs from "fs/promises";
import path from "path";

export class PathTraversalError extends Error {
  constructor(message = "Unsafe file storage path detected") {
    super(message);
    this.name = "PathTraversalError";
  }
}

async function ensurePrivateDir(dirPath: string): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await fs.mkdir(dirPath, { recursive: true });
      return;
    } catch (err) {
      const code =
        typeof err === "object" && err !== null && "code" in err
          ? (err as { code?: string }).code
          : undefined;
      if (code === "EEXIST") return;
      if (code === "EPERM" && attempt < 2) {
        const exists = await fs
          .stat(dirPath)
          .then((s) => s.isDirectory())
          .catch(() => false);
        if (exists) return;
        await new Promise((r) => setTimeout(r, 25 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }
}

export function getStorageRoot(): string {
  const explicit = process.env.STORAGE_DIR?.trim();
  const dataDir = process.env.PRINT_EASY_DATA_DIR?.trim();
  const resolved = explicit
    ? path.resolve(process.cwd(), explicit)
    : dataDir
    ? path.resolve(dataDir, "storage", "uploads")
    : path.resolve(process.cwd(), "storage", "uploads");
  const publicDir = path.resolve(process.cwd(), "public");
  if (
    resolved === publicDir ||
    resolved.startsWith(publicDir + path.sep)
  ) {
    throw new Error("STORAGE_DIR must be outside the public/ directory");
  }
  return resolved;
}

export function getTempUploadRoot(): string {
  return path.join(path.dirname(getStorageRoot()), "tmp");
}

export function getConvertedStorageRoot(): string {
  const root = path.join(path.dirname(getStorageRoot()), "converted");
  const publicDir = path.resolve(process.cwd(), "public");
  if (root === publicDir || root.startsWith(publicDir + path.sep)) {
    throw new Error("Converted storage must be outside the public/ directory");
  }
  return root;
}

export function resolveSafeConvertedPath(storedPath: string): string {
  const root = getConvertedStorageRoot();
  const candidate = path.isAbsolute(storedPath)
    ? path.resolve(storedPath)
    : path.resolve(root, storedPath);

  if (candidate !== root && !candidate.startsWith(root + path.sep)) {
    throw new PathTraversalError(
      "Attempted path traversal outside private converted storage"
    );
  }
  return candidate;
}

export async function writeConvertedPdfFile(params: {
  shopId: string;
  orderId: string;
  jobId: string;
  pdfBuffer: Buffer;
}): Promise<{ relativePath: string; absolutePath: string }> {
  const safeShop = sanitizePathSegment(params.shopId);
  const safeOrder = sanitizePathSegment(params.orderId);
  const safeJob = sanitizePathSegment(params.jobId);
  const internalName = `${safeJob}-${crypto.randomUUID()}.pdf`;

  const relativePath = path.join(safeShop, safeOrder, internalName);
  const absolutePath = resolveSafeConvertedPath(relativePath);

  await fs.mkdir(path.dirname(absolutePath), { recursive: true });
  await fs.writeFile(absolutePath, params.pdfBuffer);

  return { relativePath, absolutePath };
}

export async function deleteConvertedPdfFile(storedPath: string): Promise<void> {
  if (!storedPath) return;
  try {
    const abs = resolveSafeConvertedPath(storedPath);
    await fs.unlink(abs);

    const orderDir = path.dirname(abs);
    const root = getConvertedStorageRoot();
    if (orderDir !== root && orderDir.startsWith(root + path.sep)) {
      const entries = await fs.readdir(orderDir).catch(() => ["non-empty"]);
      if (entries.length === 0) {
        await fs.rmdir(orderDir).catch(() => {});
      }
    }
  } catch (err) {
    if (
      typeof err === "object" &&
      err !== null &&
      "code" in err &&
      (err as { code?: string }).code === "ENOENT"
    ) {
      return;
    }
    throw err;
  }
}

export function sanitizeOriginalFilename(rawName: string): string {
  const base = path.win32.basename(path.posix.basename(rawName || "document"));
  const cleaned = base
    .replace(/\.\./g, "")
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
    .trim();
  if (!cleaned) return "document";
  return cleaned.slice(0, 160);
}

export function sanitizePathSegment(segment: string): string {
  const cleaned = segment.replace(/[^A-Za-z0-9_-]/g, "");
  if (!cleaned) {
    throw new PathTraversalError("Invalid storage segment");
  }
  return cleaned;
}

export function generateInternalFilename(ext: string): string {
  const cleanExt = ext.startsWith(".") ? ext.toLowerCase() : `.${ext.toLowerCase()}`;
  return `${crypto.randomUUID()}${cleanExt}`;
}

export function resolveSafeStoragePath(storedPath: string): string {
  const root = getStorageRoot();
  const candidate = path.isAbsolute(storedPath)
    ? path.resolve(storedPath)
    : path.resolve(root, storedPath);

  if (candidate !== root && !candidate.startsWith(root + path.sep)) {
    throw new PathTraversalError("Attempted path traversal outside private storage");
  }
  return candidate;
}

export async function writePrivateDocumentFile(params: {
  shopId: string;
  orderId: string;
  ext: string;
  buffer: Buffer;
}): Promise<{ relativePath: string; absolutePath: string }> {
  const root = getStorageRoot();
  const safeShop = sanitizePathSegment(params.shopId);
  const safeOrder = sanitizePathSegment(params.orderId);
  const internalName = generateInternalFilename(params.ext);

  const relativePath = path.join(safeShop, safeOrder, internalName);
  const absolutePath = resolveSafeStoragePath(relativePath);

  await ensurePrivateDir(path.dirname(absolutePath));
  await fs.writeFile(absolutePath, params.buffer);

  return { relativePath, absolutePath };
}

export async function deletePrivateFile(storedPath: string): Promise<void> {
  try {
    const abs = resolveSafeStoragePath(storedPath);
    await fs.unlink(abs);

    // Clean empty order directory if nothing remains inside it
    const orderDir = path.dirname(abs);
    const root = getStorageRoot();
    if (orderDir !== root && orderDir.startsWith(root + path.sep)) {
      const entries = await fs.readdir(orderDir).catch(() => ["non-empty"]);
      if (entries.length === 0) {
        await fs.rmdir(orderDir).catch(() => {});
      }
    }
  } catch (err) {
    if (
      typeof err === "object" &&
      err !== null &&
      "code" in err &&
      (err as { code?: string }).code === "ENOENT"
    ) {
      return;
    }
    throw err;
  }
}
