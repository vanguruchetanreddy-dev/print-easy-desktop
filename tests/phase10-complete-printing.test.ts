import test from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import http from "http";
import express from "express";
import JSZip from "jszip";
import sharp from "sharp";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { io as ioClient, type Socket as ClientSocket } from "socket.io-client";
import { MongoMemoryServer } from "mongodb-memory-server";

import { connectDB, disconnectDB } from "../src/lib/db";
import { AUTH_COOKIE_NAME } from "../src/lib/auth";
import { resetRateLimitStoreForTests } from "../src/lib/rate-limit";
import { processOrderSubmission } from "../src/lib/order-submission";
import { initSocketIO } from "../server/socket";
import {
  DocumentConversionError,
  convertImageToPdfBuffer,
  createLibreOfficeAdapter,
  detectDocxConverterStatus,
  normalizeDocumentToPdf,
} from "../src/lib/document-conversion";
import {
  PrintSettingsError,
  SUPPORTED_PAPER_SIZES,
  getPaperDimensionsPt,
  validateAndTranslatePrintSettings,
} from "../src/lib/print-settings";
import { queueOrderForPrinting } from "../src/lib/print-queue-service";
import { cleanupExpiredDocuments } from "../src/lib/retention";
import { resolveSafeConvertedPath } from "../src/lib/private-storage";
import {
  evaluatePrinterAvailability,
  evaluateSpoolerVerification,
  mapRawCapabilities,
} from "../electron/spooler";

import { Order } from "../src/models/Order";
import { FileModel } from "../src/models/File";
import { PrintJob } from "../src/models/PrintJob";

import { POST as registerPOST } from "../src/app/api/auth/register/route";
import { POST as shopPOST } from "../src/app/api/owner/shop/route";
import { PATCH as orderStatusPATCH } from "../src/app/api/owner/orders/[orderId]/status/route";
import { PATCH as defaultPrinterPATCH } from "../src/app/api/owner/printers/default/route";
import { GET as authMeGET } from "../src/app/api/auth/me/route";
import {
  GET as printJobsGET,
  POST as printJobsPOST,
} from "../src/app/api/owner/print-jobs/route";
import { PATCH as printJobPATCH } from "../src/app/api/owner/print-jobs/[jobId]/route";
import { GET as ownerFileGET } from "../src/app/api/owner/files/[fileId]/route";

let mongod: MongoMemoryServer | null = null;
let server: http.Server | null = null;
let baseUrl = "";

const originalMongoUri = process.env.MONGODB_URI;
const originalJwtSecret = process.env.JWT_SECRET;
const originalStorageDir = process.env.STORAGE_DIR;
const originalSofficePath = process.env.SOFFICE_PATH;
const testStorageDir = path.resolve(
  process.cwd(),
  "storage",
  `test-phase10-${Date.now()}`
);

function extractCookie(res: Response): string {
  const header = res.headers.get("set-cookie");
  assert.ok(header, "Expected Set-Cookie header");
  const match = header.match(new RegExp(`${AUTH_COOKIE_NAME}=([^;]+)`));
  assert.ok(match && match[1]);
  return `${AUTH_COOKIE_NAME}=${match[1]}`;
}

async function createRealPdf(pages = 2, text = "Print Easy Sample"): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) {
    const p = doc.addPage([595.28, 841.89]);
    p.drawText(`${text} - Page ${i + 1}`, { x: 50, y: 780, size: 14, font });
  }
  return Buffer.from(await doc.save());
}

async function createBlankPdf(pages = 1): Promise<Buffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) {
    doc.addPage([595.28, 841.89]);
  }
  return Buffer.from(await doc.save());
}

async function createTestPng(
  width = 400,
  height = 200,
  transparent = true
): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: transparent ? 4 : 3,
      background: transparent
        ? { r: 22, g: 163, b: 74, alpha: 0.5 }
        : { r: 22, g: 163, b: 74 },
    },
  })
    .png()
    .toBuffer();
}

async function createTestJpeg(width = 600, height = 400): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 30, g: 64, b: 175 },
    },
  })
    .jpeg({ quality: 90 })
    .toBuffer();
}

async function createValidDocx(pages = 2): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>`
  );
  zip.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Hello Print Easy DOCX</w:t></w:r></w:p></w:body></w:document>`
  );
  zip.file(
    "docProps/app.xml",
    `<?xml version="1.0" encoding="UTF-8"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Pages>${pages}</Pages></Properties>`
  );
  return zip.generateAsync({ type: "nodebuffer" });
}

async function setupShop(name: string, email: string, shopName: string) {
  const regRes = await registerPOST(
    new Request("http://localhost:3000/api/auth/register", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": `10.10.0.${Math.floor(Math.random() * 200) + 1}`,
      },
      body: JSON.stringify({ name, email, password: "PrintOwner2026" }),
    })
  );
  assert.equal(regRes.status, 201);
  const cookie = extractCookie(regRes);

  const shopRes = await shopPOST(
    new Request("http://localhost:3000/api/owner/shop", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({
        shopName,
        ownerName: name,
        phone: "9876543210",
        address: "100 Print Boulevard",
        email,
      }),
    })
  );
  assert.equal(shopRes.status, 201);
  const me = await (
    await authMeGET(
      new Request("http://localhost:3000/api/auth/me", {
        headers: { cookie },
      })
    )
  ).json();

  return { cookie, ownerId: me.user.id as string, shop: (await shopRes.json()).shop };
}

async function approveOrder(cookie: string, orderId: string) {
  const res = await orderStatusPATCH(
    new Request(`http://localhost:3000/api/owner/orders/${orderId}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({ nextStatus: "Approved" }),
    }),
    { params: Promise.resolve({ orderId }) }
  );
  assert.equal(res.status, 200);
}

function connectSocket(): Promise<ClientSocket> {
  return new Promise((resolve, reject) => {
    const client = ioClient(baseUrl, {
      path: "/socket.io",
      transports: ["websocket", "polling"],
    });
    client.once("connect", () => resolve(client));
    client.once("connect_error", (err) => reject(err));
  });
}

test.before(async () => {
  process.env.JWT_SECRET =
    "test-super-secret-jwt-key-with-more-than-32-characters-12345";
  process.env.STORAGE_DIR = path.join(testStorageDir, "uploads");
  mongod = await MongoMemoryServer.create();
  process.env.MONGODB_URI = mongod.getUri("print_easy");
  await disconnectDB();
  await connectDB();
  resetRateLimitStoreForTests();

  const app = express();
  server = http.createServer(app);
  globalThis.__printEasyIO = undefined;
  initSocketIO(server);
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", () => r()));
  const addr = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

test.after(async () => {
  if (globalThis.__printEasyIO) {
    globalThis.__printEasyIO.close();
  }
  if (server) {
    server.closeAllConnections?.();
    await new Promise<void>((r) => server!.close(() => r()));
  }
  globalThis.__printEasyIO = undefined;
  await disconnectDB();
  if (mongod) await mongod.stop();
  await fs.rm(testStorageDir, { recursive: true, force: true }).catch(() => {});
  process.env.MONGODB_URI = originalMongoUri;
  process.env.JWT_SECRET = originalJwtSecret;
  process.env.STORAGE_DIR = originalStorageDir;
  process.env.SOFFICE_PATH = originalSofficePath;
});

test("1. File handling & multi-format conversion: PDF, JPG, JPEG, PNG, DOCX, corruption, oversize, engine unavailable, blank output, timeout", async () => {
  // 1a. Valid PDF
  const pdfBuf = await createRealPdf(3);
  const normPdf = await normalizeDocumentToPdf({
    buffer: pdfBuf,
    originalFilename: "brochure.pdf",
  });
  assert.equal(normPdf.sourceFormat, "pdf");
  assert.equal(normPdf.pageCount, 3);
  assert.equal(normPdf.conversionRequired, false);
  assert.equal(normPdf.conversionEngine, "direct-pdf");
  assert.match(normPdf.sha256, /^[a-f0-9]{64}$/);

  // 1b. Valid JPG and JPEG with landscape vs portrait + Fit/Actual/Fill scaling
  const jpgBuf = await createTestJpeg(800, 400);
  const normJpg = await normalizeDocumentToPdf({
    buffer: jpgBuf,
    originalFilename: "photo.jpg",
    paperSize: "Letter",
    orientation: "landscape",
    scaling: "fit",
    margins: { preset: "custom", topMm: 5, rightMm: 5, bottomMm: 5, leftMm: 5 },
  });
  assert.equal(normJpg.sourceFormat, "jpg");
  assert.equal(normJpg.pageCount, 1);
  assert.equal(normJpg.conversionRequired, true);
  assert.ok(normJpg.widthPt > normJpg.heightPt); // landscape Letter

  const normJpeg = await normalizeDocumentToPdf({
    buffer: jpgBuf,
    originalFilename: "scan.jpeg",
    paperSize: "A3",
    orientation: "portrait",
    scaling: "fill",
  });
  assert.equal(normJpeg.sourceFormat, "jpeg");
  assert.equal(normJpeg.pageCount, 1);
  const a3Dim = getPaperDimensionsPt("A3", "portrait");
  assert.ok(Math.abs(normJpeg.widthPt - a3Dim.widthPt) < 1);

  const actualImage = await convertImageToPdfBuffer({
    imageBuffer: jpgBuf,
    originalFilename: "actual.jpg",
    sourceFormat: "jpg",
    paperSize: "A4",
    orientation: "portrait",
    scaling: "actual",
    margins: { preset: "none", topMm: 0, rightMm: 0, bottomMm: 0, leftMm: 0 },
  });
  assert.ok(actualImage.pdfBuffer.subarray(0, 10).toString("latin1").includes("%PDF-"));

  // 1c. Valid transparent PNG (must flatten cleanly & produce 1-page valid PDF)
  const pngBuf = await createTestPng(400, 600, true);
  const normPng = await normalizeDocumentToPdf({
    buffer: pngBuf,
    originalFilename: "diagram.png",
    paperSize: "A5",
    orientation: "portrait",
    scaling: "fit",
  });
  assert.equal(normPng.sourceFormat, "png");
  assert.equal(normPng.pageCount, 1);
  const parsedPngPdf = await PDFDocument.load(normPng.pdfBuffer);
  assert.equal(parsedPngPdf.getPageCount(), 1);

  // 1d. Valid DOCX via conversion adapter -> must produce real non-blank PDF
  const docxBuf = await createValidDocx(2);
  const docxConvertedPdf = await createRealPdf(4, "Converted DOCX");
  const normDocx = await normalizeDocumentToPdf({
    buffer: docxBuf,
    originalFilename: "resume.docx",
    docxAdapter: {
      engineName: "libreoffice-test",
      async convertDocxToPdf() {
        return docxConvertedPdf;
      },
    },
  });
  assert.equal(normDocx.sourceFormat, "docx");
  assert.equal(normDocx.pageCount, 4);
  assert.equal(normDocx.conversionRequired, true);

  // 1e. Blank PDF returned by DOCX converter must be rejected
  const blankPdf = await createBlankPdf(1);
  await assert.rejects(
    () =>
      normalizeDocumentToPdf({
        buffer: docxBuf,
        originalFilename: "blank-out.docx",
        docxAdapter: {
          engineName: "libreoffice-test",
          async convertDocxToPdf() {
            return blankPdf;
          },
        },
      }),
    (err: unknown) =>
      err instanceof DocumentConversionError && err.code === "BLANK_CONVERTED_PDF"
  );

  // 1f. Corrupted PDF, corrupted image, invalid DOCX, unsupported format, empty file
  await assert.rejects(
    () =>
      normalizeDocumentToPdf({
        buffer: Buffer.from("%PDF-1.4 corrupted garbage bytes"),
        originalFilename: "bad.pdf",
      }),
    (err: unknown) =>
      err instanceof DocumentConversionError && err.code === "CORRUPTED_PDF"
  );

  await assert.rejects(
    () =>
      normalizeDocumentToPdf({
        buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xde, 0xad]),
        originalFilename: "bad.jpg",
      }),
    (err: unknown) =>
      err instanceof DocumentConversionError && err.code === "CORRUPTED_IMAGE"
  );

  await assert.rejects(
    () =>
      normalizeDocumentToPdf({
        // Valid ZIP magic bytes with missing word/document.xml
        buffer: Buffer.concat([
          Buffer.from([0x50, 0x4b, 0x03, 0x04]),
          Buffer.alloc(40, 0),
        ]),
        originalFilename: "corrupt.docx",
      }),
    (err: unknown) =>
      err instanceof DocumentConversionError && err.code === "CORRUPTED_DOCX"
  );

  await assert.rejects(
    () =>
      normalizeDocumentToPdf({
        buffer: Buffer.from("MZ\x90\x00not a printable document"),
        originalFilename: "script.exe",
      }),
    (err: unknown) =>
      err instanceof DocumentConversionError && err.code === "UNSUPPORTED_FORMAT"
  );

  // 1g. Oversized file
  const prevMaxMb = process.env.MAX_FILE_SIZE_MB;
  process.env.MAX_FILE_SIZE_MB = "1";
  try {
    await assert.rejects(
      () =>
        normalizeDocumentToPdf({
          buffer: Buffer.alloc(1024 * 1024 + 512, 0),
          originalFilename: "huge.pdf",
        }),
      (err: unknown) =>
        err instanceof DocumentConversionError && err.code === "FILE_TOO_LARGE"
    );
  } finally {
    process.env.MAX_FILE_SIZE_MB = prevMaxMb;
  }

  // 1h. Conversion engine unavailable when SOFFICE_PATH is missing
  process.env.SOFFICE_PATH = path.join(testStorageDir, "nonexistent-soffice.exe");
  const statusMissing = detectDocxConverterStatus();
  assert.equal(statusMissing.available, false);
  await assert.rejects(
    () =>
      normalizeDocumentToPdf({
        buffer: docxBuf,
        originalFilename: "needs-lo.docx",
      }),
    (err: unknown) =>
      err instanceof DocumentConversionError &&
      err.code === "CONVERSION_ENGINE_UNAVAILABLE" &&
      err.status === 503
  );

  // 1i. Conversion timeout: both LibreOffice child_process killed branch & normalizeDocumentToPdf timer guard
  const killedExecMock = ((
    _file: string,
    _args: readonly string[],
    _opts: unknown,
    cb: (err: Error & { killed?: boolean; signal?: string }) => void
  ) => {
    const err = new Error("Process timed out") as Error & {
      killed?: boolean;
      signal?: string;
    };
    err.killed = true;
    err.signal = "SIGTERM";
    cb(err);
  }) as unknown as typeof import("child_process").execFile;

  const timedOutAdapter = createLibreOfficeAdapter("fake-soffice.exe", killedExecMock);
  await assert.rejects(
    () =>
      timedOutAdapter.convertDocxToPdf({
        docxBuffer: docxBuf,
        originalFilename: "killed.docx",
        timeoutMs: 250,
      }),
    (err: unknown) =>
      err instanceof DocumentConversionError &&
      err.code === "CONVERSION_TIMEOUT" &&
      err.status === 504
  );

  await assert.rejects(
    () =>
      normalizeDocumentToPdf({
        buffer: docxBuf,
        originalFilename: "hung.docx",
        docxTimeoutMs: 120,
        docxAdapter: {
          engineName: "slow-adapter",
          async convertDocxToPdf() {
            await new Promise((r) => setTimeout(r, 800));
            return docxConvertedPdf;
          },
        },
      }),
    (err: unknown) =>
      err instanceof DocumentConversionError &&
      err.code === "CONVERSION_TIMEOUT" &&
      err.status === 504
  );
});

test("2. Advanced print settings validation & Windows capability enforcement", () => {
  // All paper sizes & orientations & scaling & custom margins
  for (const size of SUPPORTED_PAPER_SIZES) {
    const out = validateAndTranslatePrintSettings({
      copies: 5,
      colorMode: "color",
      sideMode: "double_long",
      pageRange: "1-2, 4",
      paperSize: size,
      orientation: "landscape",
      scaling: "fill",
      margins: { preset: "custom", topMm: 8, rightMm: 12, bottomMm: 8, leftMm: 12 },
      actualPageCount: 6,
    });
    assert.equal(out.paperSize, size);
    assert.equal(out.orientation, "landscape");
    assert.equal(out.landscape, true);
    assert.equal(out.color, true);
    assert.equal(out.duplexMode, "longEdge");
    assert.equal(out.scaling, "fill");
    assert.equal(out.margins.topMm, 8);
    assert.deepEqual(out.selectedPages, [1, 2, 4]);
  }

  // Short-edge duplex & Phase 9 "double" alias
  const shortEdge = validateAndTranslatePrintSettings({
    copies: 1,
    colorMode: "bw",
    sideMode: "double_short",
    pageRange: "2,4,6",
    actualPageCount: 6,
  });
  assert.equal(shortEdge.duplexMode, "shortEdge");
  assert.deepEqual(shortEdge.selectedPages, [2, 4, 6]);

  const legacyDouble = validateAndTranslatePrintSettings({
    copies: 1,
    colorMode: "bw",
    sideMode: "double",
    pageRange: "all",
    actualPageCount: 2,
  });
  assert.equal(legacyDouble.duplexMode, "longEdge");

  // Copies & margin boundary validation
  assert.throws(
    () =>
      validateAndTranslatePrintSettings({
        copies: 0,
        colorMode: "bw",
        sideMode: "single",
        pageRange: "all",
        actualPageCount: 2,
      }),
    PrintSettingsError
  );
  assert.throws(
    () =>
      validateAndTranslatePrintSettings({
        copies: 1,
        colorMode: "bw",
        sideMode: "single",
        pageRange: "all",
        margins: { preset: "custom", topMm: 75, rightMm: 10, bottomMm: 10, leftMm: 10 },
        actualPageCount: 2,
      }),
    PrintSettingsError
  );

  // Printer capabilities parsing & enforcement
  const monoNoDuplexCaps = mapRawCapabilities({
    PageSizes: ["ISOA4", "NorthAmericaLetter"],
    Colors: ["Monochrome"],
    Duplex: ["OneSided"],
    Borderless: ["None"],
    MaxCopy: 99,
  });
  assert.equal(monoNoDuplexCaps.capabilitiesKnown, true);
  assert.deepEqual(monoNoDuplexCaps.supportedPaperSizes, ["A4", "Letter"]);
  assert.equal(monoNoDuplexCaps.supportsColor, false);
  assert.equal(monoNoDuplexCaps.supportsDuplexLong, false);
  assert.equal(monoNoDuplexCaps.supportsDuplexShort, false);
  assert.equal(monoNoDuplexCaps.supportsBorderless, false);

  // Must reject Colour on B&W printer
  assert.throws(
    () =>
      validateAndTranslatePrintSettings({
        copies: 1,
        colorMode: "color",
        sideMode: "single",
        pageRange: "all",
        actualPageCount: 2,
        printerCapabilities: monoNoDuplexCaps,
      }),
    PrintSettingsError
  );
  // Must reject Duplex on simplex-only printer
  assert.throws(
    () =>
      validateAndTranslatePrintSettings({
        copies: 1,
        colorMode: "bw",
        sideMode: "double_long",
        pageRange: "all",
        actualPageCount: 2,
        printerCapabilities: monoNoDuplexCaps,
      }),
    PrintSettingsError
  );
  // Must reject A3 when only A4/Letter supported
  assert.throws(
    () =>
      validateAndTranslatePrintSettings({
        copies: 1,
        colorMode: "bw",
        sideMode: "single",
        pageRange: "all",
        paperSize: "A3",
        actualPageCount: 2,
        printerCapabilities: monoNoDuplexCaps,
      }),
    PrintSettingsError
  );
  // Must reject borderless ("none") when not supported
  assert.throws(
    () =>
      validateAndTranslatePrintSettings({
        copies: 1,
        colorMode: "bw",
        sideMode: "single",
        pageRange: "all",
        margins: { preset: "none" },
        actualPageCount: 2,
        printerCapabilities: monoNoDuplexCaps,
      }),
    PrintSettingsError
  );

  // Unknown OS capabilities (does not fabricate restrictions)
  const unknownCaps = mapRawCapabilities(null);
  assert.equal(unknownCaps.capabilitiesKnown, false);
  const okWithUnknown = validateAndTranslatePrintSettings({
    copies: 1,
    colorMode: "color",
    sideMode: "double_long",
    pageRange: "all",
    paperSize: "A3",
    actualPageCount: 2,
    printerCapabilities: unknownCaps,
  });
  assert.equal(okWithUnknown.color, true);
});

test("3. Multi-file mixed-format order (PDF + PNG + JPG + DOCX), settings snapshot, per-job printer without mutating shop default, and Socket.IO sync", async () => {
  const owner = await setupShop(
    "Complete Owner",
    "mixed@phase10.test",
    "Complete Print Shop"
  );

  // Save Shop Default printer first
  const defRes = await defaultPrinterPATCH(
    new Request("http://localhost:3000/api/owner/printers/default", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: owner.cookie },
      body: JSON.stringify({ defaultPrinter: "Shop Main Laser" }),
    })
  );
  assert.equal(defRes.status, 200);

  const [pdfBuf, pngBuf, jpgBuf, docxBuf, convertedDocxPdf] = await Promise.all([
    createRealPdf(2),
    createTestPng(300, 300, true),
    createTestJpeg(500, 350),
    createValidDocx(3),
    createRealPdf(3, "DOCX Page"),
  ]);

  const submission = await processOrderSubmission({
    metadata: {
      shopId: owner.shop.shopId,
      customerName: "Ananya Sen",
      customerPhone: "9811223344",
      preferences: [
        {
          copies: 1,
          colorMode: "bw",
          sideMode: "single",
          paperSize: "A4",
          pageRange: "1-2",
          finishing: "none",
        },
        {
          copies: 2,
          colorMode: "color",
          sideMode: "single",
          paperSize: "A4",
          pageRange: "all",
          finishing: "none",
        },
        {
          copies: 1,
          colorMode: "color",
          sideMode: "single",
          paperSize: "A4",
          pageRange: "all",
          finishing: "none",
        },
        {
          copies: 1,
          colorMode: "bw",
          sideMode: "double",
          paperSize: "A4",
          pageRange: "1-3",
          finishing: "none",
        },
      ],
    },
    files: [
      { originalFilename: "notes.pdf", buffer: pdfBuf },
      { originalFilename: "logo.png", buffer: pngBuf },
      { originalFilename: "banner.jpeg", buffer: jpgBuf },
      { originalFilename: "report.docx", buffer: docxBuf },
    ],
  });

  const orderId = submission.order.orderId;
  await approveOrder(owner.cookie, orderId);

  const client = await connectSocket();
  const socketStatuses: string[] = [];
  try {
    client.on("order:updated", (payload: { orderStatus: string }) =>
      socketStatuses.push(payload.orderStatus)
    );
    await new Promise<void>((resolve, reject) => {
      client.emit("join:order", orderId, (ack?: { ok?: boolean }) =>
        ack?.ok ? resolve() : reject(new Error("join:order failed"))
      );
    });

    // Queue order on a PER-JOB secondary printer with advanced settings override
    const queued = await queueOrderForPrinting({
      ownerId: owner.ownerId,
      orderId,
      printerName: "Secondary Inkjet Pro",
      settingsOverride: {
        paperSize: "Letter",
        orientation: "landscape",
        scaling: "fit",
        margins: { preset: "custom", topMm: 6, rightMm: 6, bottomMm: 6, leftMm: 6 },
      },
      docxAdapter: {
        engineName: "libreoffice-test",
        async convertDocxToPdf() {
          return convertedDocxPdf;
        },
      },
    });

    assert.equal(queued.statusCode, 201);
    assert.equal(queued.orderStatus, "Printing");
    assert.equal(queued.jobs.length, 4);

    // Shop default printer MUST remain unchanged ("Shop Main Laser")
    const meAfter = await (
      await authMeGET(
        new Request("http://localhost:3000/api/auth/me", {
          headers: { cookie: owner.cookie },
        })
      )
    ).json();
    assert.equal(meAfter.shop.defaultPrinter, "Shop Main Laser");

    // Verify normalized PDF delivery for image & DOCX through /api/owner/files/[fileId]?variant=normalized
    for (const j of queued.jobs) {
      assert.equal(j.status, "queued");
      assert.equal(j.paperSize, "Letter");
      assert.equal(j.orientation, "landscape");
      assert.match(j.convertedPdfHash, /^[a-f0-9]{64}$/);

      const dlRes = await ownerFileGET(
        new Request(
          `http://localhost:3000/api/owner/files/${j.fileId}?variant=normalized&jobId=${j.jobId}`,
          { headers: { cookie: owner.cookie } }
        ),
        { params: Promise.resolve({ fileId: j.fileId }) }
      );
      assert.equal(dlRes.status, 200);
      assert.equal(dlRes.headers.get("content-type"), "application/pdf");
      const bytes = Buffer.from(await dlRes.arrayBuffer());
      assert.ok(bytes.subarray(0, 10).toString("latin1").includes("%PDF-"));
    }

    // Complete first 3 jobs -> Order MUST stay Printing until 4th finishes
    for (let i = 0; i < 3; i++) {
      const j = queued.jobs[i];
      await printJobPATCH(
        new Request(`http://localhost:3000/api/owner/print-jobs/${j.jobId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", cookie: owner.cookie },
          body: JSON.stringify({ action: "start" }),
        }),
        { params: Promise.resolve({ jobId: j.jobId }) }
      );
      const compRes = await printJobPATCH(
        new Request(`http://localhost:3000/api/owner/print-jobs/${j.jobId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", cookie: owner.cookie },
          body: JSON.stringify({
            action: "complete",
            spoolerVerified: true,
            spoolerJobId: 500 + i,
          }),
        }),
        { params: Promise.resolve({ jobId: j.jobId }) }
      );
      assert.equal((await compRes.json()).orderCompleted, false);
    }

    // Complete 4th job (DOCX) -> Order becomes Completed!
    const lastJob = queued.jobs[3];
    await printJobPATCH(
      new Request(`http://localhost:3000/api/owner/print-jobs/${lastJob.jobId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", cookie: owner.cookie },
        body: JSON.stringify({ action: "start" }),
      }),
      { params: Promise.resolve({ jobId: lastJob.jobId }) }
    );
    const finalCompRes = await printJobPATCH(
      new Request(`http://localhost:3000/api/owner/print-jobs/${lastJob.jobId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", cookie: owner.cookie },
        body: JSON.stringify({
          action: "complete",
          spoolerVerified: true,
          spoolerJobId: 504,
        }),
      }),
      { params: Promise.resolve({ jobId: lastJob.jobId }) }
    );
    const finalJson = await finalCompRes.json();
    assert.equal(finalJson.orderCompleted, true);
    assert.equal(finalJson.orderStatus, "Completed");

    await new Promise((r) => setTimeout(r, 80));
    assert.ok(socketStatuses.includes("Printing"));
    assert.ok(socketStatuses.includes("Completed"));

    // Test search, format filter, and pagination on GET /api/owner/print-jobs
    const docxListRes = await printJobsGET(
      new Request(
        `http://localhost:3000/api/owner/print-jobs?format=docx&q=${orderId}&page=1&limit=2`,
        { headers: { cookie: owner.cookie } }
      )
    );
    assert.equal(docxListRes.status, 200);
    const docxList = await docxListRes.json();
    assert.equal(docxList.jobs.length, 1);
    assert.equal(docxList.jobs[0].originalFileFormat, "docx");
    assert.equal(docxList.counts.completed, 4);

    // Retention cleanup on expired completed order deletes both uploaded & converted PDFs safely
    const targetFileIds = await FileModel.find({ orderId }, { _id: 1 }).lean();
    const firstJobDoc = await PrintJob.findOne({ jobId: queued.jobs[1].jobId }).lean();
    assert.ok(firstJobDoc?.convertedPdfPath);
    const absConverted = resolveSafeConvertedPath(firstJobDoc!.convertedPdfPath);
    assert.equal(
      await fs.stat(absConverted).then(() => true).catch(() => false),
      true
    );

    await FileModel.updateMany(
      { _id: { $in: targetFileIds.map((f) => f._id) } },
      { $set: { expiresAt: new Date(Date.now() - 10_000) } }
    );
    const cleanup = await cleanupExpiredDocuments();
    assert.ok(cleanup.deletedFiles >= 4);
    assert.equal(
      await fs.stat(absConverted).then(() => true).catch(() => false),
      false
    );
  } finally {
    client.disconnect();
  }
});

test("4. Conversion failure separation, document hash tamper protection, hardware fault gating, and cross-shop isolation", async () => {
  const ownerA = await setupShop("Sec A", "seca@phase10.test", "Sec Shop A");
  const ownerB = await setupShop("Sec B", "secb@phase10.test", "Sec Shop B");

  const [pdfBuf, docxBuf] = await Promise.all([
    createRealPdf(1),
    createValidDocx(1),
  ]);

  // Multi-file order where PDF converts fine, DOCX fails conversion (engine unavailable)
  const orderSub = await processOrderSubmission({
    metadata: {
      shopId: ownerA.shop.shopId,
      customerName: "Vikram",
      customerPhone: "9800112233",
      preferences: [
        {
          copies: 1,
          colorMode: "bw",
          sideMode: "single",
          paperSize: "A4",
          pageRange: "all",
          finishing: "none",
        },
        {
          copies: 1,
          colorMode: "bw",
          sideMode: "single",
          paperSize: "A4",
          pageRange: "all",
          finishing: "none",
        },
      ],
    },
    files: [
      { originalFilename: "ok.pdf", buffer: pdfBuf },
      { originalFilename: "fails.docx", buffer: docxBuf },
    ],
  });
  await approveOrder(ownerA.cookie, orderSub.order.orderId);

  process.env.SOFFICE_PATH = path.join(testStorageDir, "absent-lo.exe");
  const qRes = await queueOrderForPrinting({
    ownerId: ownerA.ownerId,
    orderId: orderSub.order.orderId,
    printerName: "HP LaserJet",
  });
  assert.equal(qRes.jobs.length, 2);

  const okJob = qRes.jobs.find((j) => j.originalFilename === "ok.pdf")!;
  const failedDocxJob = qRes.jobs.find(
    (j) => j.originalFilename === "fails.docx"
  )!;

  assert.equal(okJob.status, "queued");
  assert.equal(failedDocxJob.status, "failed");
  assert.equal(failedDocxJob.conversionStatus, "failed");
  assert.equal(failedDocxJob.conversionErrorCode, "CONVERSION_ENGINE_UNAVAILABLE");

  // Starting a conversion-failed job MUST be rejected (409)
  const startConvFailRes = await printJobPATCH(
    new Request(
      `http://localhost:3000/api/owner/print-jobs/${failedDocxJob.jobId}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", cookie: ownerA.cookie },
        body: JSON.stringify({ action: "start" }),
      }
    ),
    { params: Promise.resolve({ jobId: failedDocxJob.jobId }) }
  );
  assert.equal(startConvFailRes.status, 409);

  // Tamper PDF hash on okJob in DB -> server must block download & start (`409`)
  await PrintJob.updateOne(
    { jobId: okJob.jobId },
    { $set: { convertedPdfHash: crypto.createHash("sha256").update("tampered").digest("hex") } }
  );
  const tamperedFileRes = await ownerFileGET(
    new Request(
      `http://localhost:3000/api/owner/files/${okJob.fileId}?variant=normalized&jobId=${okJob.jobId}`,
      { headers: { cookie: ownerA.cookie } }
    ),
    { params: Promise.resolve({ fileId: okJob.fileId }) }
  );
  assert.equal(tamperedFileRes.status, 409);

  const tamperedStartRes = await printJobPATCH(
    new Request(`http://localhost:3000/api/owner/print-jobs/${okJob.jobId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: ownerA.cookie },
      body: JSON.stringify({ action: "start" }),
    }),
    { params: Promise.resolve({ jobId: okJob.jobId }) }
  );
  assert.equal(tamperedStartRes.status, 409);

  // Restore true hash -> start & complete okJob, order STILL Printing because fails.docx failed!
  const trueHash = crypto.createHash("sha256").update(pdfBuf).digest("hex");
  await PrintJob.updateOne(
    { jobId: okJob.jobId },
    { $set: { convertedPdfHash: trueHash } }
  );
  await printJobPATCH(
    new Request(`http://localhost:3000/api/owner/print-jobs/${okJob.jobId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: ownerA.cookie },
      body: JSON.stringify({ action: "start" }),
    }),
    { params: Promise.resolve({ jobId: okJob.jobId }) }
  );
  const partialComplete = await printJobPATCH(
    new Request(`http://localhost:3000/api/owner/print-jobs/${okJob.jobId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: ownerA.cookie },
      body: JSON.stringify({ action: "complete", spoolerVerified: true }),
    }),
    { params: Promise.resolve({ jobId: okJob.jobId }) }
  );
  assert.equal((await partialComplete.json()).orderCompleted, false);

  const parentAfter = await Order.findOne({
    orderId: orderSub.order.orderId,
  }).lean();
  assert.equal(parentAfter?.orderStatus, "Printing");

  // Cross-shop isolation on normalized variant route & print-jobs PATCH
  const crossFileRes = await ownerFileGET(
    new Request(
      `http://localhost:3000/api/owner/files/${okJob.fileId}?variant=normalized&jobId=${okJob.jobId}`,
      { headers: { cookie: ownerB.cookie } }
    ),
    { params: Promise.resolve({ fileId: okJob.fileId }) }
  );
  assert.equal(crossFileRes.status, 403);

  const crossPostRes = await printJobsPOST(
    new Request("http://localhost:3000/api/owner/print-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: ownerB.cookie },
      body: JSON.stringify({
        orderId: orderSub.order.orderId,
        printerName: "Any",
      }),
    })
  );
  assert.equal(crossPostRes.status, 404);

  // Printer offline / paused / disconnect checks via spooler helpers
  assert.equal(
    evaluatePrinterAvailability("Missing", null).errorCode,
    "PRINTER_NOT_FOUND"
  );
  assert.equal(
    evaluatePrinterAvailability("USB", { PrinterStatus: 8, WorkOffline: true })
      .errorCode,
    "PRINTER_OFFLINE"
  );
  assert.equal(
    evaluatePrinterAvailability("USB", { PrinterStatus: 1 }).errorCode,
    "PRINTER_PAUSED"
  );
  const disc = evaluateSpoolerVerification({
    printerName: "USB",
    submissionSucceeded: true,
    beforeJobIds: new Set(),
    spoolerQuerySupported: true,
    snapshots: [
      {
        printer: { available: false, statusText: "Offline", errorCode: "PRINTER_OFFLINE", errorMessage: "Offline" },
        jobs: [],
      },
    ],
  });
  assert.equal(disc.outcome, "failed");
});

test("5. Single-file image order, concurrent/duplicate submission, failed retry with layout re-conversion, and uncertain job gating", async () => {
  const owner = await setupShop(
    "Retry Owner",
    "retry@phase10.test",
    "Retry Xerox"
  );
  const pngBuf = await createTestPng(400, 300, true);

  const sub = await processOrderSubmission({
    metadata: {
      shopId: owner.shop.shopId,
      customerName: "Meera Nair",
      customerPhone: "9811998877",
      preferences: [
        {
          copies: 1,
          colorMode: "color",
          sideMode: "single",
          paperSize: "A4",
          pageRange: "all",
          finishing: "none",
        },
      ],
    },
    files: [{ originalFilename: "poster.png", buffer: pngBuf }],
  });
  const orderId = sub.order.orderId;
  await approveOrder(owner.cookie, orderId);

  // Concurrent POST /api/owner/print-jobs -> one 201, one 409
  const [postA, postB] = await Promise.all([
    printJobsPOST(
      new Request("http://localhost:3000/api/owner/print-jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: owner.cookie },
        body: JSON.stringify({ orderId, printerName: "Printer One" }),
      })
    ),
    printJobsPOST(
      new Request("http://localhost:3000/api/owner/print-jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: owner.cookie },
        body: JSON.stringify({ orderId, printerName: "Printer One" }),
      })
    ),
  ]);
  assert.deepEqual([postA.status, postB.status].sort(), [201, 409]);

  const createdBody =
    postA.status === 201 ? await postA.json() : await postB.json();
  const job = createdBody.jobs[0];
  assert.equal(job.originalFileFormat, "png");
  assert.equal(job.conversionStatus, "converted");
  const initialHash = job.convertedPdfHash as string;

  // Duplicate idempotency check
  const startRes = await printJobPATCH(
    new Request(`http://localhost:3000/api/owner/print-jobs/${job.jobId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: owner.cookie },
      body: JSON.stringify({ action: "start" }),
    }),
    { params: Promise.resolve({ jobId: job.jobId }) }
  );
  assert.equal(startRes.status, 200);

  // Simulate print failure -> parent stays Printing
  const failRes = await printJobPATCH(
    new Request(`http://localhost:3000/api/owner/print-jobs/${job.jobId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: owner.cookie },
      body: JSON.stringify({
        action: "fail",
        errorCode: "PAPER_OUT",
        errorMessage: "Tray empty",
      }),
    }),
    { params: Promise.resolve({ jobId: job.jobId }) }
  );
  assert.equal(failRes.status, 200);

  // Retry failed job with updated layout (A3 landscape) -> image re-normalizes & increments attemptCount
  const retryRes = await printJobPATCH(
    new Request(`http://localhost:3000/api/owner/print-jobs/${job.jobId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: owner.cookie },
      body: JSON.stringify({
        action: "retry",
        printerName: "Printer Two",
        paperSize: "A3",
        orientation: "landscape",
        scaling: "fill",
      }),
    }),
    { params: Promise.resolve({ jobId: job.jobId }) }
  );
  assert.equal(retryRes.status, 200);
  const retriedJob = (await retryRes.json()).job;
  assert.equal(retriedJob.status, "queued");
  assert.equal(retriedJob.attemptCount, 2);
  assert.equal(retriedJob.paperSize, "A3");
  assert.equal(retriedJob.orientation, "landscape");
  assert.notEqual(retriedJob.convertedPdfHash, initialHash);

  // Start again & record uncertain outcome
  await printJobPATCH(
    new Request(`http://localhost:3000/api/owner/print-jobs/${job.jobId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: owner.cookie },
      body: JSON.stringify({ action: "start" }),
    }),
    { params: Promise.resolve({ jobId: job.jobId }) }
  );
  await printJobPATCH(
    new Request(`http://localhost:3000/api/owner/print-jobs/${job.jobId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: owner.cookie },
      body: JSON.stringify({
        action: "uncertain",
        spoolerJobId: 901,
      }),
    }),
    { params: Promise.resolve({ jobId: job.jobId }) }
  );

  // Unconfirmed retry & complete must be blocked (400), parent stays Printing
  const unconfirmedRetry = await printJobPATCH(
    new Request(`http://localhost:3000/api/owner/print-jobs/${job.jobId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: owner.cookie },
      body: JSON.stringify({ action: "retry" }),
    }),
    { params: Promise.resolve({ jobId: job.jobId }) }
  );
  assert.equal(unconfirmedRetry.status, 400);

  const midOrder = await Order.findOne({ orderId }).lean();
  assert.equal(midOrder?.orderStatus, "Printing");

  // Explicit physical confirmation completes both job and parent order
  const confirmedComplete = await printJobPATCH(
    new Request(`http://localhost:3000/api/owner/print-jobs/${job.jobId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: owner.cookie },
      body: JSON.stringify({
        action: "complete",
        confirmPhysicalCompletion: true,
      }),
    }),
    { params: Promise.resolve({ jobId: job.jobId }) }
  );
  assert.equal(confirmedComplete.status, 200);
  const confirmedBody = await confirmedComplete.json();
  assert.equal(confirmedBody.orderCompleted, true);
  assert.equal(confirmedBody.orderStatus, "Completed");
});
