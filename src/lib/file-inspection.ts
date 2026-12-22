import { PDFDocument } from "pdf-lib";
import JSZip from "jszip";

export class FileValidationError extends Error {
  readonly status = 400;
  constructor(message: string) {
    super(message);
    this.name = "FileValidationError";
  }
}

export interface InspectedDocument {
  kind: "pdf" | "image" | "docx";
  mimeType: string;
  ext: ".pdf" | ".docx" | ".jpg" | ".png";
  pageCount: number;
  pageCountEstimated: boolean;
  notice?: string;
}

export function getMaxFileSizeBytes(): number {
  const mb = parseInt(process.env.MAX_FILE_SIZE_MB || "25", 10);
  const safeMb = Number.isFinite(mb) && mb > 0 ? mb : 25;
  return safeMb * 1024 * 1024;
}

export function getMaxFilesPerOrder(): number {
  const max = parseInt(process.env.MAX_FILES_PER_ORDER || "10", 10);
  return Number.isFinite(max) && max > 0 ? max : 10;
}

function getExtension(filename: string): string {
  const idx = filename.lastIndexOf(".");
  return idx === -1 ? "" : filename.slice(idx).toLowerCase();
}

function hasPdfSignature(buf: Buffer): boolean {
  const head = buf.subarray(0, Math.min(buf.length, 1024)).toString("latin1");
  return head.includes("%PDF-");
}

function validatePngBuffer(buf: Buffer): boolean {
  if (buf.length < 24) return false;
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < sig.length; i++) {
    if (buf[i] !== sig[i]) return false;
  }
  // IHDR chunk at offset 12
  if (buf.subarray(12, 16).toString("ascii") !== "IHDR") return false;
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  return width > 0 && height > 0;
}

function validateJpegBuffer(buf: Buffer): boolean {
  if (buf.length < 12) return false;
  // SOI marker FF D8 FF
  if (buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) return false;

  // Walk markers to find SOF frame with valid dimensions or valid JPEG segment chain
  let offset = 2;
  let foundSof = false;
  while (offset + 4 < buf.length) {
    if (buf[offset] !== 0xff) break;
    const marker = buf[offset + 1];
    // Standalone markers (TEM, RST0-7, SOI, EOI)
    if (marker === 0xd9) return foundSof;
    if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd8) || marker === 0x01) {
      offset += 2;
      continue;
    }
    if (offset + 3 >= buf.length) break;
    const segLen = buf.readUInt16BE(offset + 2);
    if (segLen < 2 || offset + 2 + segLen > buf.length) break;

    // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
    if (
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf)
    ) {
      if (segLen >= 7) {
        const height = buf.readUInt16BE(offset + 5);
        const width = buf.readUInt16BE(offset + 7);
        if (width > 0 && height > 0) {
          foundSof = true;
        }
      }
    }
    // Start of scan (SOS) -> image compressed data follows until EOI
    if (marker === 0xda) {
      return foundSof && buf[buf.length - 2] === 0xff && buf[buf.length - 1] === 0xd9
        ? true
        : foundSof;
    }
    offset += 2 + segLen;
  }
  return foundSof;
}

export async function inspectAndValidateDocument(
  buffer: Buffer,
  originalFilename: string
): Promise<InspectedDocument> {
  if (!buffer || buffer.length === 0) {
    throw new FileValidationError(`"${originalFilename}" is empty.`);
  }

  const maxBytes = getMaxFileSizeBytes();
  if (buffer.length > maxBytes) {
    throw new FileValidationError(
      `"${originalFilename}" exceeds the maximum allowed size.`
    );
  }

  const ext = getExtension(originalFilename);

  if (ext === ".pdf") {
    if (!hasPdfSignature(buffer)) {
      throw new FileValidationError(
        `"${originalFilename}" does not contain valid PDF content.`
      );
    }
    try {
      const pdfDoc = await PDFDocument.load(buffer, {
        ignoreEncryption: false,
      });
      const pageCount = pdfDoc.getPageCount();
      if (!Number.isFinite(pageCount) || pageCount < 1) {
        throw new FileValidationError(
          `"${originalFilename}" contains 0 printable pages.`
        );
      }
      return {
        kind: "pdf",
        mimeType: "application/pdf",
        ext: ".pdf",
        pageCount,
        pageCountEstimated: false,
      };
    } catch (err) {
      if (err instanceof FileValidationError) throw err;
      throw new FileValidationError(
        `"${originalFilename}" is corrupted or password-protected. Please upload an unlocked, valid PDF.`
      );
    }
  }

  if (ext === ".png") {
    if (!validatePngBuffer(buffer)) {
      throw new FileValidationError(
        `"${originalFilename}" is not a valid or intact PNG image.`
      );
    }
    return {
      kind: "image",
      mimeType: "image/png",
      ext: ".png",
      pageCount: 1,
      pageCountEstimated: false,
    };
  }

  if (ext === ".jpg" || ext === ".jpeg") {
    if (!validateJpegBuffer(buffer)) {
      throw new FileValidationError(
        `"${originalFilename}" is not a valid or intact JPEG image.`
      );
    }
    return {
      kind: "image",
      mimeType: "image/jpeg",
      ext: ".jpg",
      pageCount: 1,
      pageCountEstimated: false,
    };
  }

  if (ext === ".docx") {
    // ZIP local header PK\x03\x04
    if (
      buffer.length < 30 ||
      buffer[0] !== 0x50 ||
      buffer[1] !== 0x4b ||
      buffer[2] !== 0x03 ||
      buffer[3] !== 0x04
    ) {
      throw new FileValidationError(
        `"${originalFilename}" is not a valid DOCX archive.`
      );
    }

    try {
      const zip = await JSZip.loadAsync(buffer);
      const hasContentTypes = Boolean(zip.file("[Content_Types].xml"));
      const hasDocumentXml = Boolean(zip.file("word/document.xml"));
      if (!hasContentTypes || !hasDocumentXml) {
        throw new FileValidationError(
          `"${originalFilename}" is not a valid Word (.docx) document.`
        );
      }

      let estimatedPages = 1;
      const appXml = zip.file("docProps/app.xml");
      if (appXml) {
        const xmlText = await appXml.async("string");
        const match = xmlText.match(/<Pages>(\d+)<\/Pages>/i);
        if (match) {
          const parsed = parseInt(match[1], 10);
          if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 2000) {
            estimatedPages = parsed;
          }
        }
      }

      return {
        kind: "docx",
        mimeType:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        ext: ".docx",
        pageCount: estimatedPages,
        pageCountEstimated: true,
        notice:
          "DOCX page count is estimated from document metadata and verified by the shop before printing.",
      };
    } catch (err) {
      if (err instanceof FileValidationError) throw err;
      throw new FileValidationError(
        `"${originalFilename}" appears corrupted and could not be read as a DOCX document.`
      );
    }
  }

  throw new FileValidationError(
    `Unsupported file type for "${originalFilename}". Allowed: PDF, DOCX, JPG, JPEG, PNG.`
  );
}
