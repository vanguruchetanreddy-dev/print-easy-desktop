import crypto from "crypto";
import { execFile } from "child_process";
import fsSync from "fs";
import fs from "fs/promises";
import path from "path";
import { pathToFileURL } from "url";
import JSZip from "jszip";
import { PDFDocument, PDFName, PDFArray, PDFRawStream, PDFRef } from "pdf-lib";
import sharp, { type Metadata as SharpMetadata } from "sharp";
import { getMaxFileSizeBytes } from "./file-inspection";
import { getTempUploadRoot } from "./private-storage";
import {
  DEFAULT_PRINT_MARGINS,
  MM_TO_PT,
  getPaperDimensionsPt,
  normalizeMargins,
} from "./print-settings";
import type {
  PaperSize,
  PrintMargins,
  PrintOrientation,
  PrintScaling,
} from "../types/domain";

export type PrintableSourceFormat = "pdf" | "jpg" | "jpeg" | "png" | "docx";

export class DocumentConversionError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = "DocumentConversionError";
    this.code = code;
    this.status = status;
  }
}

export interface DocxConverterStatus {
  available: boolean;
  engine: "libreoffice" | null;
  executablePath: string | null;
  installInstructions: string;
}

export interface NormalizedPdfResult {
  sourceFormat: PrintableSourceFormat;
  pdfBuffer: Buffer;
  pageCount: number;
  sha256: string;
  conversionRequired: boolean;
  conversionEngine: string;
  widthPt: number;
  heightPt: number;
}

export interface DocxConverterAdapter {
  engineName: string;
  convertDocxToPdf(params: {
    docxBuffer: Buffer;
    originalFilename: string;
    timeoutMs: number;
  }): Promise<Buffer>;
}

export interface NormalizeDocumentOptions {
  buffer: Buffer;
  originalFilename: string;
  mimeType?: string;
  paperSize?: PaperSize;
  orientation?: PrintOrientation;
  scaling?: PrintScaling;
  margins?: Partial<PrintMargins>;
  docxTimeoutMs?: number;
  docxAdapter?: DocxConverterAdapter;
}

const LIBREOFFICE_INSTALL_INSTRUCTIONS =
  "Install LibreOffice on Windows (e.g. `winget install TheDocumentFoundation.LibreOffice` or https://www.libreoffice.org/download/) and ensure `soffice.exe` is on PATH or configured via SOFFICE_PATH.";

export function getMaxImagePixels(): number {
  const parsed = parseInt(process.env.MAX_IMAGE_PIXELS || "100000000", 10);
  return Number.isFinite(parsed) && parsed >= 1000 ? parsed : 100_000_000;
}

export function getMaxConvertedPages(): number {
  const parsed = parseInt(process.env.MAX_CONVERTED_PAGES || "1000", 10);
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : 1000;
}

export function getDocxConversionTimeoutMs(): number {
  const parsed = parseInt(process.env.DOCX_CONVERSION_TIMEOUT_MS || "45000", 10);
  return Number.isFinite(parsed) && parsed >= 1000 ? parsed : 45000;
}

export function resolveLibreOfficeExecutable(): string | null {
  const envPath = process.env.SOFFICE_PATH?.trim();
  if (envPath) {
    if (fsSync.existsSync(envPath)) {
      return envPath;
    }
    return null;
  }

  const candidatePaths =
    process.platform === "win32"
      ? [
          "C:\\Program Files\\LibreOffice\\program\\soffice.exe",
          "C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe",
        ]
      : ["/usr/bin/soffice", "/usr/bin/libreoffice", "/usr/local/bin/soffice"];

  for (const candidate of candidatePaths) {
    if (fsSync.existsSync(candidate)) {
      return candidate;
    }
  }

  const pathEnv = process.env.PATH || "";
  const binNames =
    process.platform === "win32"
      ? ["soffice.exe", "soffice.com", "soffice.cmd"]
      : ["soffice", "libreoffice"];

  for (const dir of pathEnv.split(path.delimiter)) {
    const trimmedDir = dir.trim();
    if (!trimmedDir) continue;
    for (const bin of binNames) {
      const full = path.join(trimmedDir, bin);
      if (fsSync.existsSync(full)) {
        return full;
      }
    }
  }

  return null;
}

export function detectDocxConverterStatus(): DocxConverterStatus {
  const exe = resolveLibreOfficeExecutable();
  if (exe) {
    return {
      available: true,
      engine: "libreoffice",
      executablePath: exe,
      installInstructions: LIBREOFFICE_INSTALL_INSTRUCTIONS,
    };
  }
  return {
    available: false,
    engine: null,
    executablePath: null,
    installInstructions: LIBREOFFICE_INSTALL_INSTRUCTIONS,
  };
}

export function detectPrintableFormatFromBuffer(
  buffer: Buffer,
  originalFilename: string,
  mimeType?: string
): PrintableSourceFormat {
  if (!buffer || buffer.length === 0) {
    throw new DocumentConversionError(
      "EMPTY_FILE",
      `Document "${originalFilename}" is empty (0 bytes).`
    );
  }

  const maxBytes = getMaxFileSizeBytes();
  if (buffer.length > maxBytes) {
    throw new DocumentConversionError(
      "FILE_TOO_LARGE",
      `Document "${originalFilename}" exceeds the maximum allowed size limit.`,
      413
    );
  }

  // Content signature takes precedence over filename/MIME claims
  const head = buffer
    .subarray(0, Math.min(buffer.length, 1024))
    .toString("latin1");
  if (head.includes("%PDF-")) {
    return "pdf";
  }

  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return "png";
  }

  if (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    const ext = path.extname(originalFilename || "").toLowerCase();
    return ext === ".jpeg" ? "jpeg" : "jpg";
  }

  if (
    buffer.length >= 30 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04
  ) {
    const ext = path.extname(originalFilename || "").toLowerCase();
    if (
      ext === ".docx" ||
      mimeType ===
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    ) {
      return "docx";
    }
    // Verify even when extension is missing if buffer itself claims DOCX
    return "docx";
  }

  throw new DocumentConversionError(
    "UNSUPPORTED_FORMAT",
    `Unsupported or unrecognized document content for "${originalFilename}". Supported formats: PDF, JPG, JPEG, PNG, DOCX.`
  );
}

/**
 * Inspects parsed PDF pages to ensure converted output is not completely empty/blank.
 */
export async function validateNormalizedPdfBuffer(
  pdfBuffer: Buffer,
  label: string,
  opts: { requireNonBlankContent?: boolean } = {}
): Promise<{ pageCount: number; widthPt: number; heightPt: number }> {
  if (
    !pdfBuffer ||
    pdfBuffer.length < 20 ||
    !pdfBuffer
      .subarray(0, Math.min(pdfBuffer.length, 1024))
      .toString("latin1")
      .includes("%PDF-")
  ) {
    throw new DocumentConversionError(
      "INVALID_CONVERTED_PDF",
      `Converted document for "${label}" is not a valid PDF.`
    );
  }

  let pageCount = 0;
  let width = 595.28;
  let height = 841.89;

  try {
    const pdfDoc = await PDFDocument.load(pdfBuffer, {
      ignoreEncryption: false,
    });
    pageCount = pdfDoc.getPageCount();
    const maxPages = getMaxConvertedPages();
    if (!Number.isFinite(pageCount) || pageCount < 1) {
      throw new DocumentConversionError(
        "EMPTY_PDF",
        `"${label}" contains zero printable pages.`
      );
    }
    if (pageCount > maxPages) {
      throw new DocumentConversionError(
        "PAGE_LIMIT_EXCEEDED",
        `"${label}" has ${pageCount} pages, exceeding the limit of ${maxPages} pages.`
      );
    }

    if (opts.requireNonBlankContent) {
      // Verify at least one converted page contains drawing/text/image content streams
      let hasContent = false;
      for (let i = 0; i < pageCount; i++) {
        const page = pdfDoc.getPage(i);
        const contents = page.node.get(PDFName.of("Contents"));
        if (!contents) continue;

        const inspectRefOrStream = (node: unknown): boolean => {
          const resolved =
            node instanceof PDFRef ? pdfDoc.context.lookup(node) : node;
          if (resolved instanceof PDFRawStream) {
            return resolved.contents.length > 0;
          }
          if (resolved instanceof PDFArray) {
            return resolved.size() > 0;
          }
          return Boolean(resolved);
        };

        if (inspectRefOrStream(contents)) {
          hasContent = true;
          break;
        }
      }

      if (!hasContent) {
        throw new DocumentConversionError(
          "BLANK_CONVERTED_PDF",
          `Document "${label}" produced a blank PDF with no printable content.`
        );
      }
    }

    const firstPage = pdfDoc.getPage(0);
    const size = firstPage.getSize();
    width = size.width;
    height = size.height;
  } catch (err) {
    if (err instanceof DocumentConversionError) {
      throw err;
    }
    throw new DocumentConversionError(
      "CORRUPTED_PDF",
      `"${label}" is corrupted, malformed, or password-protected and cannot be printed.`
    );
  }

  return { pageCount, widthPt: width, heightPt: height };
}

export function createLibreOfficeAdapter(
  executablePath?: string | null,
  execImpl: typeof execFile = execFile
): DocxConverterAdapter {
  return {
    engineName: "libreoffice",
    async convertDocxToPdf({ docxBuffer, originalFilename, timeoutMs }) {
      const exe = executablePath ?? resolveLibreOfficeExecutable();
      if (!exe) {
        throw new DocumentConversionError(
          "CONVERSION_ENGINE_UNAVAILABLE",
          `Cannot convert DOCX "${originalFilename}": LibreOffice is not installed. ${LIBREOFFICE_INSTALL_INSTRUCTIONS}`,
          503
        );
      }

      const workDir = path.join(
        getTempUploadRoot(),
        `docx-${crypto.randomUUID()}`
      );
      const profileDir = path.join(workDir, "profile");
      const inputPath = path.join(workDir, "input.docx");
      const outputPath = path.join(workDir, "input.pdf");

      await fs.mkdir(profileDir, { recursive: true });
      await fs.writeFile(inputPath, docxBuffer);

      try {
        const userInstallUri = pathToFileURL(profileDir).href;
        const args = [
          "--headless",
          "--norestore",
          "--invisible",
          "--nodefault",
          "--nolockcheck",
          `-env:UserInstallation=${userInstallUri}`,
          "--convert-to",
          "pdf",
          "--outdir",
          workDir,
          inputPath,
        ];

        await new Promise<void>((resolve, reject) => {
          execImpl(
            exe,
            args,
            {
              timeout: timeoutMs,
              windowsHide: true,
              maxBuffer: 10 * 1024 * 1024,
            },
            (err, _stdout, stderr) => {
              if (err) {
                const errObj = err as { killed?: boolean; signal?: string; code?: string | number };
                if (errObj.killed || errObj.signal === "SIGTERM") {
                  reject(
                    new DocumentConversionError(
                      "CONVERSION_TIMEOUT",
                      `DOCX conversion for "${originalFilename}" timed out after ${Math.round(timeoutMs / 1000)}s.`,
                      504
                    )
                  );
                  return;
                }
                reject(
                  new DocumentConversionError(
                    "DOCX_CONVERSION_FAILED",
                    `LibreOffice failed to convert "${originalFilename}": ${stderr?.trim() || err.message}`,
                    500
                  )
                );
                return;
              }
              resolve();
            }
          );
        });

        const pdfExists = await fs
          .stat(outputPath)
          .then((s) => s.isFile() && s.size > 0)
          .catch(() => false);

        if (!pdfExists) {
          throw new DocumentConversionError(
            "DOCX_CONVERSION_FAILED",
            `LibreOffice exited without generating a printable PDF for "${originalFilename}".`,
            500
          );
        }

        return await fs.readFile(outputPath);
      } finally {
        await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
      }
    },
  };
}

export async function convertImageToPdfBuffer(params: {
  imageBuffer: Buffer;
  originalFilename: string;
  sourceFormat: "jpg" | "jpeg" | "png";
  paperSize?: PaperSize;
  orientation?: PrintOrientation;
  scaling?: PrintScaling;
  margins?: Partial<PrintMargins>;
}): Promise<{
  pdfBuffer: Buffer;
  widthPt: number;
  heightPt: number;
}> {
  const maxPixels = getMaxImagePixels();
  let meta: SharpMetadata;
  try {
    meta = await sharp(params.imageBuffer, {
      limitInputPixels: maxPixels,
      failOn: "error",
    }).metadata();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes("pixel limit")) {
      throw new DocumentConversionError(
        "IMAGE_TOO_LARGE",
        `Image "${params.originalFilename}" exceeds the safe pixel limit (${maxPixels.toLocaleString()} pixels).`
      );
    }
    throw new DocumentConversionError(
      "CORRUPTED_IMAGE",
      `Image "${params.originalFilename}" is corrupted or unreadable and cannot be printed.`
    );
  }

  if (!meta.width || !meta.height || meta.width <= 0 || meta.height <= 0) {
    throw new DocumentConversionError(
      "CORRUPTED_IMAGE",
      `Image "${params.originalFilename}" has invalid dimensions.`
    );
  }

  // Rotate per EXIF & decode once to catch truncated image streams
  let processedPipeline = sharp(params.imageBuffer, {
    limitInputPixels: maxPixels,
    failOn: "error",
  }).rotate();

  // Flatten transparent PNGs onto crisp white paper background so paper prints predictably
  if (meta.hasAlpha) {
    processedPipeline = processedPipeline.flatten({
      background: { r: 255, g: 255, b: 255 },
    });
  }

  let encodedImage: Buffer;
  let embedAs: "png" | "jpeg";
  let effectiveW: number;
  let effectiveH: number;

  try {
    if (params.sourceFormat === "png" || meta.hasAlpha) {
      const result = await processedPipeline
        .png({ compressionLevel: 6 })
        .toBuffer({ resolveWithObject: true });
      encodedImage = result.data;
      effectiveW = result.info.width;
      effectiveH = result.info.height;
      embedAs = "png";
    } else {
      const result = await processedPipeline
        .jpeg({ quality: 92, mozjpeg: true })
        .toBuffer({ resolveWithObject: true });
      encodedImage = result.data;
      effectiveW = result.info.width;
      effectiveH = result.info.height;
      embedAs = "jpeg";
    }
  } catch {
    throw new DocumentConversionError(
      "CORRUPTED_IMAGE",
      `Image "${params.originalFilename}" appears truncated or corrupted during decoding.`
    );
  }

  const paperSize: PaperSize = params.paperSize || "A4";
  const orientation: PrintOrientation = params.orientation || "portrait";
  const scaling: PrintScaling = params.scaling || "fit";
  const margins = normalizeMargins(params.margins || DEFAULT_PRINT_MARGINS);

  const { widthPt: pageW, heightPt: pageH } = getPaperDimensionsPt(
    paperSize,
    orientation
  );

  const marginLeftPt = margins.leftMm * MM_TO_PT;
  const marginRightPt = margins.rightMm * MM_TO_PT;
  const marginTopPt = margins.topMm * MM_TO_PT;
  const marginBottomPt = margins.bottomMm * MM_TO_PT;

  const contentW = Math.max(36, pageW - marginLeftPt - marginRightPt);
  const contentH = Math.max(36, pageH - marginTopPt - marginBottomPt);

  let drawW: number;
  let drawH: number;

  if (scaling === "actual") {
    const dpi =
      typeof meta.density === "number" && meta.density >= 72
        ? meta.density
        : 96;
    const naturalW = (effectiveW / dpi) * 72;
    const naturalH = (effectiveH / dpi) * 72;
    // Preserve exact 1:1 physical dimensions when they fit; otherwise guard against off-page clipping?
    // Wait: if actual exceeds page slightly or fits cleanly, keep aspect ratio untouched.
    drawW = naturalW;
    drawH = naturalH;
  } else if (scaling === "fill") {
    const ratio = Math.max(contentW / effectiveW, contentH / effectiveH);
    drawW = effectiveW * ratio;
    drawH = effectiveH * ratio;
  } else {
    // "fit": proportional inside printable content box, zero accidental cropping
    const ratio = Math.min(contentW / effectiveW, contentH / effectiveH);
    drawW = effectiveW * ratio;
    drawH = effectiveH * ratio;
  }

  const drawX = marginLeftPt + (contentW - drawW) / 2;
  const drawY = marginBottomPt + (contentH - drawH) / 2;

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(params.originalFilename);
  const page = pdfDoc.addPage([pageW, pageH]);

  const embedded =
    embedAs === "png"
      ? await pdfDoc.embedPng(encodedImage)
      : await pdfDoc.embedJpg(encodedImage);

  page.drawImage(embedded, {
    x: drawX,
    y: drawY,
    width: drawW,
    height: drawH,
  });

  const saved = await pdfDoc.save();
  return {
    pdfBuffer: Buffer.from(saved),
    widthPt: pageW,
    heightPt: pageH,
  };
}

export async function normalizeDocumentToPdf(
  options: NormalizeDocumentOptions
): Promise<NormalizedPdfResult> {
  const sourceFormat = detectPrintableFormatFromBuffer(
    options.buffer,
    options.originalFilename,
    options.mimeType
  );

  if (sourceFormat === "pdf") {
    const inspected = await validateNormalizedPdfBuffer(
      options.buffer,
      options.originalFilename,
      { requireNonBlankContent: false }
    );
    const sha256 = crypto
      .createHash("sha256")
      .update(options.buffer)
      .digest("hex");

    return {
      sourceFormat: "pdf",
      pdfBuffer: options.buffer,
      pageCount: inspected.pageCount,
      sha256,
      conversionRequired: false,
      conversionEngine: "direct-pdf",
      widthPt: inspected.widthPt,
      heightPt: inspected.heightPt,
    };
  }

  if (
    sourceFormat === "jpg" ||
    sourceFormat === "jpeg" ||
    sourceFormat === "png"
  ) {
    const converted = await convertImageToPdfBuffer({
      imageBuffer: options.buffer,
      originalFilename: options.originalFilename,
      sourceFormat,
      paperSize: options.paperSize,
      orientation: options.orientation,
      scaling: options.scaling,
      margins: options.margins,
    });

    const sha256 = crypto
      .createHash("sha256")
      .update(converted.pdfBuffer)
      .digest("hex");

    return {
      sourceFormat,
      pdfBuffer: converted.pdfBuffer,
      pageCount: 1,
      sha256,
      conversionRequired: true,
      conversionEngine: "sharp-pdf-lib",
      widthPt: converted.widthPt,
      heightPt: converted.heightPt,
    };
  }

  // DOCX archive verification prior to launching conversion engine
  try {
    const zip = await JSZip.loadAsync(options.buffer);
    const hasContentTypes = Boolean(zip.file("[Content_Types].xml"));
    const hasDocumentXml = Boolean(zip.file("word/document.xml"));
    if (!hasContentTypes || !hasDocumentXml) {
      throw new DocumentConversionError(
        "CORRUPTED_DOCX",
        `"${options.originalFilename}" is not a valid Word (.docx) document.`
      );
    }
  } catch (err) {
    if (err instanceof DocumentConversionError) throw err;
    throw new DocumentConversionError(
      "CORRUPTED_DOCX",
      `"${options.originalFilename}" appears corrupted and cannot be opened as a DOCX archive.`
    );
  }

  const adapter = options.docxAdapter || createLibreOfficeAdapter();
  const timeoutMs = options.docxTimeoutMs ?? getDocxConversionTimeoutMs();

  let timer: NodeJS.Timeout | undefined;
  const rawPdfBuffer = await Promise.race([
    adapter.convertDocxToPdf({
      docxBuffer: options.buffer,
      originalFilename: options.originalFilename,
      timeoutMs,
    }),
    new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(
          new DocumentConversionError(
            "CONVERSION_TIMEOUT",
            `DOCX conversion for "${options.originalFilename}" timed out after ${Math.round(
              timeoutMs / 1000
            )}s.`,
            504
          )
        );
      }, timeoutMs);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });

  const inspected = await validateNormalizedPdfBuffer(
    rawPdfBuffer,
    options.originalFilename,
    { requireNonBlankContent: true }
  );

  const sha256 = crypto
    .createHash("sha256")
    .update(rawPdfBuffer)
    .digest("hex");

  return {
    sourceFormat: "docx",
    pdfBuffer: rawPdfBuffer,
    pageCount: inspected.pageCount,
    sha256,
    conversionRequired: true,
    conversionEngine: adapter.engineName,
    widthPt: inspected.widthPt,
    heightPt: inspected.heightPt,
  };
}
