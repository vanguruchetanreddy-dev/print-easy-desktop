import test from "node:test";
import assert from "node:assert/strict";
import fs from "fs/promises";
import path from "path";
import http from "http";
import express from "express";
import { MongoMemoryServer } from "mongodb-memory-server";
import { PDFDocument } from "pdf-lib";
import { PNG } from "pngjs";
import JSZip from "jszip";

import { connectDB, disconnectDB } from "../src/lib/db";
import { AUTH_COOKIE_NAME } from "../src/lib/auth";
import { resetRateLimitStoreForTests } from "../src/lib/rate-limit";
import {
  getStorageRoot,
  getTempUploadRoot,
  resolveSafeStoragePath,
} from "../src/lib/private-storage";
import { cleanupExpiredDocuments } from "../src/lib/retention";
import { Order } from "../src/models/Order";
import { FileModel } from "../src/models/File";
import { createOrderUploadRouter } from "../server/upload-router";

import { POST as registerPOST } from "../src/app/api/auth/register/route";
import { POST as shopPOST } from "../src/app/api/owner/shop/route";
import { GET as ownerFileGET } from "../src/app/api/owner/files/[fileId]/route";
import { GET as confirmGET } from "../src/app/api/orders/[orderId]/confirmation/route";

let mongod: MongoMemoryServer | null = null;
let uploadServer: http.Server | null = null;
let uploadBaseUrl = "";

const originalMongoUri = process.env.MONGODB_URI;
const originalJwtSecret = process.env.JWT_SECRET;
const originalStorageDir = process.env.STORAGE_DIR;
const testStorageDir = path.resolve(
  process.cwd(),
  "storage",
  `test-phase6-${Date.now()}`
);

function extractCookie(res: Response): string {
  const header = res.headers.get("set-cookie");
  assert.ok(header, "Expected Set-Cookie header");
  const match = header.match(new RegExp(`${AUTH_COOKIE_NAME}=([^;]+)`));
  assert.ok(match && match[1]);
  return `${AUTH_COOKIE_NAME}=${match[1]}`;
}

async function createSamplePdfBuffer(pageCount: number): Promise<Buffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i++) {
    doc.addPage([595, 842]);
  }
  return Buffer.from(await doc.save());
}

function createSamplePngBuffer(): Buffer {
  const png = new PNG({ width: 2, height: 2 });
  png.data.fill(255);
  return PNG.sync.write(png);
}

async function createSampleDocxBuffer(pages = 4): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>'
  );
  zip.file(
    "word/document.xml",
    '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Hello</w:t></w:r></w:p></w:body></w:document>'
  );
  zip.file(
    "docProps/app.xml",
    `<?xml version="1.0" encoding="UTF-8"?><Properties><Pages>${pages}</Pages></Properties>`
  );
  return zip.generateAsync({ type: "nodebuffer" });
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
  app.use(createOrderUploadRouter());
  uploadServer = http.createServer(app);
  await new Promise<void>((resolve) => {
    uploadServer!.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = uploadServer.address() as { port: number };
  uploadBaseUrl = `http://127.0.0.1:${addr.port}`;
});

test.after(async () => {
  if (uploadServer) {
    await new Promise<void>((resolve) => uploadServer!.close(() => resolve()));
  }
  await disconnectDB();
  if (mongod) await mongod.stop();
  await fs.rm(testStorageDir, { recursive: true, force: true }).catch(() => {});
  process.env.MONGODB_URI = originalMongoUri;
  process.env.JWT_SECRET = originalJwtSecret;
  process.env.STORAGE_DIR = originalStorageDir;
});

async function setupShop(name: string, email: string, shopName: string) {
  const regRes = await registerPOST(
    new Request("http://localhost:3000/api/auth/register", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": `10.3.0.${Math.floor(Math.random() * 200) + 1}`,
      },
      body: JSON.stringify({ name, email, password: "UploadTest2026" }),
    })
  );
  const cookie = extractCookie(regRes);
  const shopRes = await shopPOST(
    new Request("http://localhost:3000/api/owner/shop", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({
        shopName,
        ownerName: name,
        phone: "9876543210",
        address: "100 Print Lane",
        email,
        pricing: {
          bwSinglePerPage: 2,
          bwDoublePerPage: 3,
          colorSinglePerPage: 10,
          colorDoublePerPage: 18,
          spiralBinding: 30,
          laminationA4: 25,
        },
      }),
    })
  );
  assert.equal(shopRes.status, 201);
  const shop = (await shopRes.json()).shop;
  return { cookie, shop };
}

test("1. Multi-file upload (PDF, PNG, DOCX), server page counts, persistence, duplicate prevention, and owner file access", async () => {
  const ownerA = await setupShop("Owner A", "a@upload.test", "Shop A");
  const ownerB = await setupShop("Owner B", "b@upload.test", "Shop B");

  const pdfBuf = await createSamplePdfBuffer(3);
  const pngBuf = createSamplePngBuffer();
  const docxBuf = await createSampleDocxBuffer(4);

  const form = new FormData();
  form.append("shopId", ownerA.shop.shopId);
  form.append("customerName", "Kiran Verma");
  form.append("customerPhone", "9876501234");
  form.append("specialInstructions", "Bind PDF");
  form.append("idempotencyKey", "idem-key-unique-0001");
  form.append(
    "preferences",
    JSON.stringify([
      {
        copies: 2,
        colorMode: "bw",
        sideMode: "single",
        paperSize: "A4",
        pageRange: "all",
        finishing: "spiralBinding",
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
        pageRange: "all",
        finishing: "none",
      },
    ])
  );

  // Path-traversal filename should be sanitized without writing outside storage root
  form.append(
    "files",
    new Blob([new Uint8Array(pdfBuf)], { type: "application/pdf" }),
    "../../lecture-notes.pdf"
  );
  form.append(
    "files",
    new Blob([new Uint8Array(pngBuf)], { type: "image/png" }),
    "id-card.png"
  );
  form.append(
    "files",
    new Blob([new Uint8Array(docxBuf)], {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    }),
    "assignment.docx"
  );

  const submitRes = await fetch(`${uploadBaseUrl}/api/orders/submit`, {
    method: "POST",
    body: form,
  });
  assert.equal(submitRes.status, 201);
  const submitJson = await submitRes.json();
  assert.equal(submitJson.duplicatePrevented, false);

  const order = submitJson.order;
  assert.ok(order.orderId.startsWith("ORD-"));
  assert.equal(order.orderStatus, "Pending");
  assert.equal(order.paymentStatus, "Unpaid");
  assert.equal(order.paymentMethod, null);
  assert.equal(order.items.length, 3);

  // Server-detected page counts
  assert.equal(order.items[0].originalFilename, "lecture-notes.pdf");
  assert.equal(order.items[0].pageCount, 3);
  assert.equal(order.items[0].pageCountEstimated, false);
  assert.equal(order.items[1].pageCount, 1);
  assert.equal(order.items[2].pageCount, 4);
  assert.equal(order.items[2].pageCountEstimated, true);

  // Verify pricing math:
  // PDF: 3 * 2 * ₹2 + 2 * ₹30 = 12 + 60 = 72
  // PNG: 1 * 1 * ₹10 = 10
  // DOCX: 4 pages double = 2 sheets * 1 * ₹3 = 6
  // Total = 88
  assert.equal(order.totalAmount, 88);

  // Verify MongoDB persistence & private storage paths
  const dbOrder = await Order.findOne({ orderId: order.orderId }).lean();
  assert.ok(dbOrder);
  assert.equal(dbOrder.files.length, 3);
  const dbFiles = await FileModel.find({ orderId: order.orderId }).lean();
  assert.equal(dbFiles.length, 3);

  for (const f of dbFiles) {
    assert.ok(!f.storagePath.includes("public"));
    assert.ok(!f.storagePath.includes("lecture-notes")); // internal UUID filename
    const abs = resolveSafeStoragePath(f.storagePath);
    assert.ok(abs.startsWith(getStorageRoot() + path.sep));
    const stat = await fs.stat(abs);
    assert.ok(stat.size > 0);
  }

  // Duplicate submission with same idempotencyKey returns existing order without creating a 2nd one
  const dupForm = new FormData();
  dupForm.append("shopId", ownerA.shop.shopId);
  dupForm.append("customerName", "Kiran Verma");
  dupForm.append("customerPhone", "9876501234");
  dupForm.append("idempotencyKey", "idem-key-unique-0001");
  dupForm.append(
    "preferences",
    JSON.stringify([
      {
        copies: 2,
        colorMode: "bw",
        sideMode: "single",
        paperSize: "A4",
        pageRange: "all",
        finishing: "spiralBinding",
      },
    ])
  );
  dupForm.append(
    "files",
    new Blob([new Uint8Array(pdfBuf)], { type: "application/pdf" }),
    "lecture-notes.pdf"
  );
  const dupRes = await fetch(`${uploadBaseUrl}/api/orders/submit`, {
    method: "POST",
    body: dupForm,
  });
  assert.equal(dupRes.status, 200);
  const dupJson = await dupRes.json();
  assert.equal(dupJson.duplicatePrevented, true);
  assert.equal(dupJson.order.orderId, order.orderId);
  assert.equal(await Order.countDocuments({ shopId: ownerA.shop.shopId }), 1);

  // Public confirmation endpoint hides customerPhone & storagePath
  const confRes = await confirmGET(
    new Request(`http://localhost:3000/api/orders/${order.orderId}/confirmation`),
    { params: Promise.resolve({ orderId: order.orderId }) }
  );
  assert.equal(confRes.status, 200);
  const confJson = await confRes.json();
  assert.equal("customerPhone" in confJson.order, false);
  assert.equal("storagePath" in confJson.order.items[0], false);

  // Private document access security checks
  const targetFileId = String(dbFiles[0]._id);

  // Unauthenticated -> 401
  const unauthFile = await ownerFileGET(
    new Request(`http://localhost:3000/api/owner/files/${targetFileId}`),
    { params: Promise.resolve({ fileId: targetFileId }) }
  );
  assert.equal(unauthFile.status, 401);

  // Cross-shop owner B -> 403
  const crossShopFile = await ownerFileGET(
    new Request(`http://localhost:3000/api/owner/files/${targetFileId}`, {
      headers: { cookie: ownerB.cookie },
    }),
    { params: Promise.resolve({ fileId: targetFileId }) }
  );
  assert.equal(crossShopFile.status, 403);

  // Legitimate owner A -> 200 with exact PDF bytes
  const ownerAFile = await ownerFileGET(
    new Request(`http://localhost:3000/api/owner/files/${targetFileId}`, {
      headers: { cookie: ownerA.cookie },
    }),
    { params: Promise.resolve({ fileId: targetFileId }) }
  );
  assert.equal(ownerAFile.status, 200);
  assert.equal(ownerAFile.headers.get("x-content-type-options"), "nosniff");
  const downloaded = Buffer.from(await ownerAFile.arrayBuffer());
  assert.deepEqual(downloaded, pdfBuf);
});

test("2. Rejects spoofed content, corrupted PDF, invalid page ranges, and leaves zero orphaned temp files", async () => {
  const owner = await setupShop("Guard Owner", "guard@upload.test", "Guard Shop");

  // 2a. Spoofed PDF content
  const fakePdfForm = new FormData();
  fakePdfForm.append("shopId", owner.shop.shopId);
  fakePdfForm.append("customerName", "Test User");
  fakePdfForm.append("customerPhone", "9999988888");
  fakePdfForm.append(
    "preferences",
    JSON.stringify([
      {
        copies: 1,
        colorMode: "bw",
        sideMode: "single",
        paperSize: "A4",
        pageRange: "all",
        finishing: "none",
      },
    ])
  );
  fakePdfForm.append(
    "files",
    new Blob([Buffer.from("MZ-this-is-not-a-pdf")], { type: "application/pdf" }),
    "spoofed.pdf"
  );
  const spoofRes = await fetch(`${uploadBaseUrl}/api/orders/submit`, {
    method: "POST",
    body: fakePdfForm,
  });
  assert.equal(spoofRes.status, 400);

  // 2b. Unsupported extension (.exe)
  const exeForm = new FormData();
  exeForm.append("shopId", owner.shop.shopId);
  exeForm.append("customerName", "Test User");
  exeForm.append("customerPhone", "9999988888");
  exeForm.append(
    "preferences",
    JSON.stringify([
      {
        copies: 1,
        colorMode: "bw",
        sideMode: "single",
        paperSize: "A4",
        pageRange: "all",
        finishing: "none",
      },
    ])
  );
  exeForm.append(
    "files",
    new Blob([Buffer.from("binary")], { type: "application/octet-stream" }),
    "virus.exe"
  );
  const exeRes = await fetch(`${uploadBaseUrl}/api/orders/submit`, {
    method: "POST",
    body: exeForm,
  });
  assert.equal(exeRes.status, 400);

  // 2c. Page range exceeding real server PDF page count (1-9 on 2-page PDF)
  const twoPagePdf = await createSamplePdfBuffer(2);
  const badRangeForm = new FormData();
  badRangeForm.append("shopId", owner.shop.shopId);
  badRangeForm.append("customerName", "Test User");
  badRangeForm.append("customerPhone", "9999988888");
  badRangeForm.append(
    "preferences",
    JSON.stringify([
      {
        copies: 1,
        colorMode: "bw",
        sideMode: "single",
        paperSize: "A4",
        pageRange: "1-9",
        finishing: "none",
      },
    ])
  );
  badRangeForm.append(
    "files",
    new Blob([new Uint8Array(twoPagePdf)], { type: "application/pdf" }),
    "short.pdf"
  );
  const rangeRes = await fetch(`${uploadBaseUrl}/api/orders/submit`, {
    method: "POST",
    body: badRangeForm,
  });
  assert.equal(rangeRes.status, 400);
  const rangeJson = await rangeRes.json();
  assert.ok(rangeJson.error.includes("exceeds document page count (2)"));

  // Verify zero orders created for Guard Shop and zero leftover temp files
  assert.equal(await Order.countDocuments({ shopId: owner.shop.shopId }), 0);
  const tmpFiles = await fs.readdir(getTempUploadRoot()).catch(() => []);
  assert.equal(tmpFiles.length, 0);
});

test("3. Retention cleanup deletes expired completed-order files and preserves active-order files", async () => {
  const owner = await setupShop(
    "Retention Owner",
    "ret@upload.test",
    "Retention Shop"
  );
  const pdfBuf = await createSamplePdfBuffer(1);

  async function submitOne(key: string) {
    const form = new FormData();
    form.append("shopId", owner.shop.shopId);
    form.append("customerName", "Retention User");
    form.append("customerPhone", "9876500000");
    form.append("idempotencyKey", key);
    form.append(
      "preferences",
      JSON.stringify([
        {
          copies: 1,
          colorMode: "bw",
          sideMode: "single",
          paperSize: "A4",
          pageRange: "all",
          finishing: "none",
        },
      ])
    );
    form.append(
      "files",
      new Blob([new Uint8Array(pdfBuf)], { type: "application/pdf" }),
      "doc.pdf"
    );
    const res = await fetch(`${uploadBaseUrl}/api/orders/submit`, {
      method: "POST",
      body: form,
    });
    assert.equal(res.status, 201);
    return (await res.json()).order.orderId as string;
  }

  const activeOrderId = await submitOne("ret-active-1");
  const completedOrderId = await submitOne("ret-done-1");

  await Order.updateOne(
    { orderId: completedOrderId },
    { $set: { orderStatus: "Completed" } }
  );

  // Expire BOTH files in DB to test active-order safeguard
  const past = new Date(Date.now() - 60_000);
  await FileModel.updateMany(
    { orderId: { $in: [activeOrderId, completedOrderId] } },
    { $set: { expiresAt: past } }
  );

  const activeFile = await FileModel.findOne({ orderId: activeOrderId }).lean();
  const completedFile = await FileModel.findOne({
    orderId: completedOrderId,
  }).lean();
  assert.ok(activeFile && completedFile);

  const summary = await cleanupExpiredDocuments();
  assert.equal(summary.deletedFiles >= 1, true);
  assert.equal(summary.skippedActiveOrderFiles >= 1, true);

  // Active order file MUST still exist on disk & in DB
  assert.ok(await FileModel.findById(activeFile._id).lean());
  await fs.stat(resolveSafeStoragePath(activeFile.storagePath));

  // Completed order expired file MUST be removed from DB & disk
  assert.equal(await FileModel.findById(completedFile._id).lean(), null);
  await assert.rejects(() =>
    fs.stat(resolveSafeStoragePath(completedFile.storagePath))
  );
});

test("4. Oversized upload returns 413 and cleans up temp staging", async () => {
  const prevMax = process.env.MAX_FILE_SIZE_MB;
  process.env.MAX_FILE_SIZE_MB = "1";

  const smallApp = express();
  smallApp.use(createOrderUploadRouter());
  const srv = http.createServer(smallApp);
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  const addr = srv.address() as { port: number };

  try {
    const owner = await setupShop(
      "Size Owner",
      "size@upload.test",
      "Size Limit Shop"
    );
    const bigBuf = Buffer.alloc(1_200_000, 0x41); // > 1 MB
    const form = new FormData();
    form.append("shopId", owner.shop.shopId);
    form.append("customerName", "Big File User");
    form.append("customerPhone", "9876543211");
    form.append(
      "preferences",
      JSON.stringify([
        {
          copies: 1,
          colorMode: "bw",
          sideMode: "single",
          paperSize: "A4",
          pageRange: "all",
          finishing: "none",
        },
      ])
    );
    form.append(
      "files",
      new Blob([new Uint8Array(bigBuf)], { type: "application/pdf" }),
      "too-big.pdf"
    );

    const res = await fetch(`http://127.0.0.1:${addr.port}/api/orders/submit`, {
      method: "POST",
      body: form,
    });
    assert.equal(res.status, 413);
    const tmpFiles = await fs.readdir(getTempUploadRoot()).catch(() => []);
    assert.equal(tmpFiles.length, 0);
  } finally {
    process.env.MAX_FILE_SIZE_MB = prevMax;
    await new Promise<void>((r) => srv.close(() => r()));
  }
});
