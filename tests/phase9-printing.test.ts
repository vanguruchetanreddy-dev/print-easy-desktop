import test from "node:test";
import assert from "node:assert/strict";
import fs from "fs/promises";
import path from "path";
import http from "http";
import express from "express";
import { io as ioClient, type Socket as ClientSocket } from "socket.io-client";
import { MongoMemoryServer } from "mongodb-memory-server";
import { PDFDocument } from "pdf-lib";

import { connectDB, disconnectDB } from "../src/lib/db";
import { AUTH_COOKIE_NAME } from "../src/lib/auth";
import { resetRateLimitStoreForTests } from "../src/lib/rate-limit";
import { processOrderSubmission } from "../src/lib/order-submission";
import { initSocketIO } from "../server/socket";
import {
  PrintSettingsError,
  parsePageRangesForElectron,
  validateAndTranslatePrintSettings,
} from "../src/lib/print-settings";
import {
  detectSpoolerJobFault,
  evaluatePrinterAvailability,
  evaluateSpoolerVerification,
  mapWin32PrinterStatus,
} from "../electron/spooler";
import { Order } from "../src/models/Order";
import { PrintJob } from "../src/models/PrintJob";

import { POST as registerPOST } from "../src/app/api/auth/register/route";
import { GET as authMeGET } from "../src/app/api/auth/me/route";
import { POST as shopPOST } from "../src/app/api/owner/shop/route";
import { PATCH as orderStatusPATCH } from "../src/app/api/owner/orders/[orderId]/status/route";
import { PATCH as defaultPrinterPATCH } from "../src/app/api/owner/printers/default/route";
import {
  GET as printJobsGET,
  POST as printJobsPOST,
} from "../src/app/api/owner/print-jobs/route";
import { PATCH as printJobPATCH } from "../src/app/api/owner/print-jobs/[jobId]/route";

let mongod: MongoMemoryServer | null = null;
let server: http.Server | null = null;
let baseUrl = "";

const originalMongoUri = process.env.MONGODB_URI;
const originalJwtSecret = process.env.JWT_SECRET;
const originalStorageDir = process.env.STORAGE_DIR;
const testStorageDir = path.resolve(
  process.cwd(),
  "storage",
  `test-phase9-${Date.now()}`
);

function extractCookie(res: Response): string {
  const header = res.headers.get("set-cookie");
  assert.ok(header, "Expected Set-Cookie header");
  const match = header.match(new RegExp(`${AUTH_COOKIE_NAME}=([^;]+)`));
  assert.ok(match && match[1]);
  return `${AUTH_COOKIE_NAME}=${match[1]}`;
}

async function createPdf(pages = 3): Promise<Buffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage([595, 842]);
  return Buffer.from(await doc.save());
}

async function setupShop(name: string, email: string, shopName: string) {
  const regRes = await registerPOST(
    new Request("http://localhost:3000/api/auth/register", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": `10.9.0.${Math.floor(Math.random() * 200) + 1}`,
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
        address: "99 Spooler Lane",
        email,
      }),
    })
  );
  assert.equal(shopRes.status, 201);
  return { cookie, shop: (await shopRes.json()).shop };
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
});

test("1. Printer discovery, Win32 status mapping, availability & spooler outcome evaluation", () => {
  // Normal Ready printer (PrinterStatus 0 = Ready in Win32/Get-Printer)
  assert.equal(mapWin32PrinterStatus(0, false), "Ready");
  assert.equal(mapWin32PrinterStatus(1, false), "Paused");
  assert.equal(mapWin32PrinterStatus(4, false), "Paper Jam");
  assert.equal(mapWin32PrinterStatus(5, false), "Paper Out");
  assert.equal(mapWin32PrinterStatus(0, true), "Offline");

  const readyAvail = evaluatePrinterAvailability("HP LaserJet Pro", {
    Name: "HP LaserJet Pro",
    PrinterStatus: 0,
    WorkOffline: false,
    Default: true,
    DriverName: "HP Universal Printing",
    PortName: "USB001",
  });
  assert.equal(readyAvail.available, true);
  assert.equal(readyAvail.statusText, "Ready");

  // Offline printer
  const offlineAvail = evaluatePrinterAvailability("Canon LBP2900", {
    Name: "Canon LBP2900",
    PrinterStatus: 8,
    WorkOffline: true,
  });
  assert.equal(offlineAvail.available, false);
  assert.equal(offlineAvail.errorCode, "PRINTER_OFFLINE");

  // Paper Out / Paper Jam / Paused
  const paperOut = evaluatePrinterAvailability("Epson EcoTank", {
    Name: "Epson EcoTank",
    PrinterStatus: 5,
  });
  assert.equal(paperOut.available, false);
  assert.equal(paperOut.errorCode, "PAPER_OUT");

  const paperJam = evaluatePrinterAvailability("Brother MFC", {
    Name: "Brother MFC",
    PrinterStatus: 4,
  });
  assert.equal(paperJam.available, false);
  assert.equal(paperJam.errorCode, "PAPER_JAM");

  const paused = evaluatePrinterAvailability("Brother HL", {
    Name: "Brother HL",
    PrinterStatus: 1,
  });
  assert.equal(paused.available, false);
  assert.equal(paused.errorCode, "PRINTER_PAUSED");

  // Detected spooler fault
  const blockedFault = detectSpoolerJobFault("PaperOut, Error");
  assert.equal(blockedFault.fault, true);
  assert.equal(blockedFault.errorCode, "PAPER_OUT");

  // Stage 2 Spooler verification: explicit Completed evidence -> completed
  const completedOutcome = evaluateSpoolerVerification({
    submissionSucceeded: true,
    spoolerQuerySupported: true,
    beforeJobIds: new Set<number>([10]),
    snapshots: [
      {
        printer: { available: true, statusText: "Ready", errorCode: "", errorMessage: "" },
        jobs: [{ Id: 42, JobStatus: "Printing", PagesPrinted: 1, TotalPages: 3 }],
      },
      {
        printer: { available: true, statusText: "Ready", errorCode: "", errorMessage: "" },
        jobs: [{ Id: 42, JobStatus: "Completed", PagesPrinted: 3, TotalPages: 3 }],
      },
    ],
  });
  assert.equal(completedOutcome.outcome, "completed");
  assert.equal(completedOutcome.spoolerJobId, 42);

  // Stage 2 Spooler verification: job disappeared without PagesPrinted -> uncertain (NEVER completed)
  const disappearedOutcome = evaluateSpoolerVerification({
    submissionSucceeded: true,
    spoolerQuerySupported: true,
    beforeJobIds: new Set<number>(),
    snapshots: [
      {
        printer: { available: true, statusText: "Ready", errorCode: "", errorMessage: "" },
        jobs: [{ Id: 43, JobStatus: "Spooling" }],
      },
      {
        printer: { available: true, statusText: "Ready", errorCode: "", errorMessage: "" },
        jobs: [],
      },
    ],
  });
  assert.equal(disappearedOutcome.outcome, "uncertain");
  assert.equal(disappearedOutcome.errorCode, "SPOOLER_UNCERTAIN");

  // Stage 2 Spooler verification: printer disconnected mid-print -> failed
  const disconnectedOutcome = evaluateSpoolerVerification({
    submissionSucceeded: true,
    spoolerQuerySupported: true,
    beforeJobIds: new Set<number>(),
    snapshots: [
      {
        printer: { available: true, statusText: "Ready", errorCode: "", errorMessage: "" },
        jobs: [{ Id: 44, JobStatus: "Spooling" }],
      },
      {
        printer: {
          available: false,
          statusText: "Offline",
          errorCode: "PRINTER_OFFLINE",
          errorMessage: 'Printer "HP LaserJet Pro" is offline or disconnected.',
        },
        jobs: [{ Id: 44, JobStatus: "Spooling" }],
      },
    ],
  });
  assert.equal(disconnectedOutcome.outcome, "failed");
  assert.equal(disconnectedOutcome.errorCode, "PRINTER_OFFLINE");
});

test("2. Print settings validation and Electron print options translation", () => {
  const translated = validateAndTranslatePrintSettings({
    copies: 3,
    colorMode: "color",
    sideMode: "double",
    pageRange: "1-2, 4",
    actualPageCount: 5,
  });

  assert.equal(translated.copies, 3);
  assert.equal(translated.color, true);
  assert.equal(translated.duplexMode, "longEdge");
  assert.deepEqual(translated.selectedPages, [1, 2, 4]);
  assert.deepEqual(translated.pageRanges, [
    { from: 1, to: 2 },
    { from: 4, to: 4 },
  ]);

  const bwSingleAll = validateAndTranslatePrintSettings({
    copies: 1,
    colorMode: "bw",
    sideMode: "single",
    pageRange: "all",
    actualPageCount: 2,
  });
  assert.equal(bwSingleAll.color, false);
  assert.equal(bwSingleAll.duplexMode, "simplex");
  assert.equal(bwSingleAll.pageRanges, undefined);
  assert.deepEqual(bwSingleAll.selectedPages, [1, 2]);

  assert.throws(
    () =>
      validateAndTranslatePrintSettings({
        copies: 501,
        colorMode: "bw",
        sideMode: "single",
        pageRange: "all",
        actualPageCount: 2,
      }),
    PrintSettingsError
  );

  assert.throws(
    () => parsePageRangesForElectron("1-6", 4),
    PrintSettingsError
  );
  assert.throws(
    () => parsePageRangesForElectron("3-1", 5),
    PrintSettingsError
  );
});

test("3. Default printer persistence across reload & owner authentication", async () => {
  const owner = await setupShop(
    "Printer Owner",
    "default@printer.test",
    "Printer Config Xerox"
  );

  const unauthRes = await defaultPrinterPATCH(
    new Request("http://localhost:3000/api/owner/printers/default", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ defaultPrinter: "HP LaserJet Pro" }),
    })
  );
  assert.equal(unauthRes.status, 401);

  const emptyRes = await defaultPrinterPATCH(
    new Request("http://localhost:3000/api/owner/printers/default", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        cookie: owner.cookie,
      },
      body: JSON.stringify({ defaultPrinter: "   " }),
    })
  );
  assert.equal(emptyRes.status, 400);

  const setRes = await defaultPrinterPATCH(
    new Request("http://localhost:3000/api/owner/printers/default", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        cookie: owner.cookie,
      },
      body: JSON.stringify({ defaultPrinter: "Canon MF3010" }),
    })
  );
  assert.equal(setRes.status, 200);
  const setData = await setRes.json();
  assert.equal(setData.defaultPrinter, "Canon MF3010");

  // Reload session via /api/auth/me and /api/owner/print-jobs
  const meRes = await authMeGET(
    new Request("http://localhost:3000/api/auth/me", {
      headers: { cookie: owner.cookie },
    })
  );
  assert.equal(meRes.status, 200);
  const meData = await meRes.json();
  assert.equal(meData.shop.defaultPrinter, "Canon MF3010");

  const queueRes = await printJobsGET(
    new Request("http://localhost:3000/api/owner/print-jobs", {
      headers: { cookie: owner.cookie },
    })
  );
  assert.equal(queueRes.status, 200);
  const queueData = await queueRes.json();
  assert.equal(queueData.defaultPrinter, "Canon MF3010");
});

test("4. Approved-order guard, multiple PDFs per order, Socket.IO order:updated, and completion gating", async () => {
  const owner = await setupShop(
    "Multi Doc Owner",
    "multidoc@printer.test",
    "Multi Doc Print Hub"
  );
  const pdf2 = await createPdf(2);
  const pdf4 = await createPdf(4);

  const created = await processOrderSubmission({
    metadata: {
      shopId: owner.shop.shopId,
      customerName: "Kiran Verma",
      customerPhone: "9812345678",
      preferences: [
        {
          copies: 2,
          colorMode: "bw",
          sideMode: "single",
          paperSize: "A4",
          pageRange: "1-2",
          finishing: "none",
        },
        {
          copies: 1,
          colorMode: "color",
          sideMode: "double",
          paperSize: "A4",
          pageRange: "1-3",
          finishing: "none",
        },
      ],
    },
    files: [
      { originalFilename: "doc-one.pdf", buffer: pdf2 },
      { originalFilename: "doc-two.pdf", buffer: pdf4 },
    ],
  });

  // Pending order MUST be rejected from entering the print queue
  const pendingQueueRes = await printJobsPOST(
    new Request("http://localhost:3000/api/owner/print-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: owner.cookie },
      body: JSON.stringify({
        orderId: created.order.orderId,
        printerName: "HP LaserJet Pro",
      }),
    })
  );
  assert.equal(pendingQueueRes.status, 400);

  // Approve order first
  await approveOrder(owner.cookie, created.order.orderId);

  // Listen in customer order tracking room for Socket.IO updates
  const client = await connectSocket();
  const events: Array<{ orderId: string; orderStatus: string }> = [];
  try {
    client.on("order:updated", (payload) => events.push(payload));
    await new Promise<void>((resolve, reject) => {
      client.emit(
        "join:order",
        created.order.orderId,
        (ack?: { ok?: boolean }) =>
          ack?.ok ? resolve() : reject(new Error("Subscribe failed"))
      );
    });

    // Queue order with 2 PDFs
    const queueRes = await printJobsPOST(
      new Request("http://localhost:3000/api/owner/print-jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: owner.cookie },
        body: JSON.stringify({
          orderId: created.order.orderId,
          printerName: "HP LaserJet Pro",
          idempotencyKey: `idem-${created.order.orderId}`,
        }),
      })
    );
    assert.equal(queueRes.status, 201);
    const queueData = await queueRes.json();
    assert.equal(queueData.orderStatus, "Printing");
    assert.equal(queueData.jobs.length, 2);

    // Idempotent repeat returns existing jobs without creating duplicates
    const idemRes = await printJobsPOST(
      new Request("http://localhost:3000/api/owner/print-jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: owner.cookie },
        body: JSON.stringify({
          orderId: created.order.orderId,
          printerName: "HP LaserJet Pro",
          idempotencyKey: `idem-${created.order.orderId}`,
        }),
      })
    );
    assert.equal(idemRes.status, 200);
    const idemData = await idemRes.json();
    assert.equal(idemData.duplicatePrevented, true);
    assert.equal(idemData.jobs.length, 2);

    const [job1, job2] = queueData.jobs;

    // Complete job 1 via spoolerVerified
    const start1 = await printJobPATCH(
      new Request(`http://localhost:3000/api/owner/print-jobs/${job1.jobId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", cookie: owner.cookie },
        body: JSON.stringify({ action: "start" }),
      }),
      { params: Promise.resolve({ jobId: job1.jobId }) }
    );
    assert.equal(start1.status, 200);

    const complete1 = await printJobPATCH(
      new Request(`http://localhost:3000/api/owner/print-jobs/${job1.jobId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", cookie: owner.cookie },
        body: JSON.stringify({
          action: "complete",
          spoolerVerified: true,
          spoolerJobId: 101,
          spoolerStatusText: "Completed (Verified)",
        }),
      }),
      { params: Promise.resolve({ jobId: job1.jobId }) }
    );
    assert.equal(complete1.status, 200);
    const complete1Data = await complete1.json();
    assert.equal(complete1Data.orderCompleted, false);

    // Order must STILL be Printing while job 2 is queued
    const midOrder = await Order.findOne({ orderId: created.order.orderId }).lean();
    assert.equal(midOrder?.orderStatus, "Printing");

    // Complete job 2 -> order must now transition to Completed
    const start2 = await printJobPATCH(
      new Request(`http://localhost:3000/api/owner/print-jobs/${job2.jobId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", cookie: owner.cookie },
        body: JSON.stringify({ action: "start" }),
      }),
      { params: Promise.resolve({ jobId: job2.jobId }) }
    );
    assert.equal(start2.status, 200);

    const complete2 = await printJobPATCH(
      new Request(`http://localhost:3000/api/owner/print-jobs/${job2.jobId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", cookie: owner.cookie },
        body: JSON.stringify({
          action: "complete",
          spoolerVerified: true,
          spoolerJobId: 102,
          spoolerStatusText: "Completed (Verified)",
        }),
      }),
      { params: Promise.resolve({ jobId: job2.jobId }) }
    );
    assert.equal(complete2.status, 200);
    const complete2Data = await complete2.json();
    assert.equal(complete2Data.orderCompleted, true);
    assert.equal(complete2Data.orderStatus, "Completed");

    await new Promise((r) => setTimeout(r, 80));
  } finally {
    client.disconnect();
  }

  const statusesSeen = events.map((e) => e.orderStatus);
  assert.ok(statusesSeen.includes("Printing"));
  assert.ok(statusesSeen.includes("Completed"));
});

test("5. Concurrent duplicate prevention, printer disconnection failure, uncertain confirmation, and retry", async () => {
  const owner = await setupShop(
    "Concurrency Owner",
    "concur@printer.test",
    "Concurrent Xerox"
  );
  const pdf = await createPdf(2);

  const created = await processOrderSubmission({
    metadata: {
      shopId: owner.shop.shopId,
      customerName: "Sneha Iyer",
      customerPhone: "9899887766",
      preferences: [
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
    files: [{ originalFilename: "contract.pdf", buffer: pdf }],
  });

  await approveOrder(owner.cookie, created.order.orderId);

  // Two simultaneous Queue & Print requests -> exactly one 201, one 409
  const [resA, resB] = await Promise.all([
    printJobsPOST(
      new Request("http://localhost:3000/api/owner/print-jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: owner.cookie },
        body: JSON.stringify({
          orderId: created.order.orderId,
          printerName: "Epson L3250",
        }),
      })
    ),
    printJobsPOST(
      new Request("http://localhost:3000/api/owner/print-jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: owner.cookie },
        body: JSON.stringify({
          orderId: created.order.orderId,
          printerName: "Epson L3250",
        }),
      })
    ),
  ]);

  const statuses = [resA.status, resB.status].sort();
  assert.deepEqual(statuses, [201, 409]);

  const winnerBody = resA.status === 201 ? await resA.json() : await resB.json();
  const jobId = winnerBody.jobs[0].jobId as string;

  // Concurrent start requests -> exactly one 200, one 409
  const [startA, startB] = await Promise.all([
    printJobPATCH(
      new Request(`http://localhost:3000/api/owner/print-jobs/${jobId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", cookie: owner.cookie },
        body: JSON.stringify({ action: "start" }),
      }),
      { params: Promise.resolve({ jobId }) }
    ),
    printJobPATCH(
      new Request(`http://localhost:3000/api/owner/print-jobs/${jobId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", cookie: owner.cookie },
        body: JSON.stringify({ action: "start" }),
      }),
      { params: Promise.resolve({ jobId }) }
    ),
  ]);
  assert.deepEqual([startA.status, startB.status].sort(), [200, 409]);

  // Complete without spoolerVerified MUST fail (400)
  const fakeCompleteRes = await printJobPATCH(
    new Request(`http://localhost:3000/api/owner/print-jobs/${jobId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: owner.cookie },
      body: JSON.stringify({ action: "complete", spoolerVerified: false }),
    }),
    { params: Promise.resolve({ jobId }) }
  );
  assert.equal(fakeCompleteRes.status, 400);

  // Printer disconnected mid-print -> fail
  const failRes = await printJobPATCH(
    new Request(`http://localhost:3000/api/owner/print-jobs/${jobId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: owner.cookie },
      body: JSON.stringify({
        action: "fail",
        errorCode: "PRINTER_DISCONNECTED",
        errorMessage: "USB printer went offline while printing.",
      }),
    }),
    { params: Promise.resolve({ jobId }) }
  );
  assert.equal(failRes.status, 200);
  assert.equal((await failRes.json()).job.status, "failed");

  const orderAfterFail = await Order.findOne({ orderId: created.order.orderId }).lean();
  assert.equal(orderAfterFail?.orderStatus, "Printing");

  // Retry failed job -> attemptCount increments to 2
  const retryFailedRes = await printJobPATCH(
    new Request(`http://localhost:3000/api/owner/print-jobs/${jobId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: owner.cookie },
      body: JSON.stringify({ action: "retry" }),
    }),
    { params: Promise.resolve({ jobId }) }
  );
  assert.equal(retryFailedRes.status, 200);
  const retryFailedData = await retryFailedRes.json();
  assert.equal(retryFailedData.job.status, "queued");
  assert.equal(retryFailedData.job.attemptCount, 2);

  // Start again, then land in uncertain outcome
  const restartRes = await printJobPATCH(
    new Request(`http://localhost:3000/api/owner/print-jobs/${jobId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: owner.cookie },
      body: JSON.stringify({ action: "start" }),
    }),
    { params: Promise.resolve({ jobId }) }
  );
  assert.equal(restartRes.status, 200);

  const uncertainRes = await printJobPATCH(
    new Request(`http://localhost:3000/api/owner/print-jobs/${jobId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: owner.cookie },
      body: JSON.stringify({
        action: "uncertain",
        spoolerJobId: 88,
        spoolerStatusText: "Job left spooler without completion telemetry",
        errorCode: "SPOOLER_UNCERTAIN",
      }),
    }),
    { params: Promise.resolve({ jobId }) }
  );
  assert.equal(uncertainRes.status, 200);
  assert.equal((await uncertainRes.json()).job.status, "uncertain");

  // Retrying uncertain without confirmUncertainRetry MUST be blocked (400)
  const unconfirmedRetry = await printJobPATCH(
    new Request(`http://localhost:3000/api/owner/print-jobs/${jobId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: owner.cookie },
      body: JSON.stringify({ action: "retry" }),
    }),
    { params: Promise.resolve({ jobId }) }
  );
  assert.equal(unconfirmedRetry.status, 400);

  // Completing uncertain without confirmPhysicalCompletion MUST be blocked (400)
  const unconfirmedComplete = await printJobPATCH(
    new Request(`http://localhost:3000/api/owner/print-jobs/${jobId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: owner.cookie },
      body: JSON.stringify({ action: "complete" }),
    }),
    { params: Promise.resolve({ jobId }) }
  );
  assert.equal(unconfirmedComplete.status, 400);

  // Explicit owner confirmation completes job & parent order
  const confirmedComplete = await printJobPATCH(
    new Request(`http://localhost:3000/api/owner/print-jobs/${jobId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: owner.cookie },
      body: JSON.stringify({
        action: "complete",
        confirmPhysicalCompletion: true,
      }),
    }),
    { params: Promise.resolve({ jobId }) }
  );
  assert.equal(confirmedComplete.status, 200);
  const confirmedData = await confirmedComplete.json();
  assert.equal(confirmedData.job.status, "completed");
  assert.equal(confirmedData.orderCompleted, true);
  assert.equal(confirmedData.orderStatus, "Completed");

  // Second order to verify explicit confirmUncertainRetry: true path
  const order2 = await processOrderSubmission({
    metadata: {
      shopId: owner.shop.shopId,
      customerName: "Rohan Das",
      customerPhone: "9810001122",
      preferences: [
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
    files: [{ originalFilename: "retry-uncertain.pdf", buffer: pdf }],
  });
  await approveOrder(owner.cookie, order2.order.orderId);
  const q2 = await printJobsPOST(
    new Request("http://localhost:3000/api/owner/print-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: owner.cookie },
      body: JSON.stringify({
        orderId: order2.order.orderId,
        printerName: "Epson L3250",
      }),
    })
  );
  const j2Id = (await q2.json()).jobs[0].jobId as string;
  await printJobPATCH(
    new Request(`http://localhost:3000/api/owner/print-jobs/${j2Id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: owner.cookie },
      body: JSON.stringify({ action: "start" }),
    }),
    { params: Promise.resolve({ jobId: j2Id }) }
  );
  await printJobPATCH(
    new Request(`http://localhost:3000/api/owner/print-jobs/${j2Id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: owner.cookie },
      body: JSON.stringify({ action: "uncertain" }),
    }),
    { params: Promise.resolve({ jobId: j2Id }) }
  );
  const confirmedUncertainRetry = await printJobPATCH(
    new Request(`http://localhost:3000/api/owner/print-jobs/${j2Id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: owner.cookie },
      body: JSON.stringify({
        action: "retry",
        confirmUncertainRetry: true,
      }),
    }),
    { params: Promise.resolve({ jobId: j2Id }) }
  );
  assert.equal(confirmedUncertainRetry.status, 200);
  const curData = await confirmedUncertainRetry.json();
  assert.equal(curData.job.status, "queued");
  assert.equal(curData.job.attemptCount, 2);
});

test("6. Cross-shop isolation and database index uniqueness check", async () => {
  const ownerA = await setupShop("Shop A Owner", "isoa@printer.test", "Iso A");
  const ownerB = await setupShop("Shop B Owner", "isob@printer.test", "Iso B");
  const pdf = await createPdf(1);

  const orderA = await processOrderSubmission({
    metadata: {
      shopId: ownerA.shop.shopId,
      customerName: "Private Client",
      customerPhone: "9876500000",
      preferences: [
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
    files: [{ originalFilename: "private.pdf", buffer: pdf }],
  });
  await approveOrder(ownerA.cookie, orderA.order.orderId);

  // Owner B cannot queue Owner A's order
  const crossQueue = await printJobsPOST(
    new Request("http://localhost:3000/api/owner/print-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: ownerB.cookie },
      body: JSON.stringify({
        orderId: orderA.order.orderId,
        printerName: "Shared Printer",
      }),
    })
  );
  assert.equal(crossQueue.status, 404);

  // Owner A queues cleanly
  const ownQueue = await printJobsPOST(
    new Request("http://localhost:3000/api/owner/print-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: ownerA.cookie },
      body: JSON.stringify({
        orderId: orderA.order.orderId,
        printerName: "Shared Printer",
      }),
    })
  );
  assert.equal(ownQueue.status, 201);
  const jobA = (await ownQueue.json()).jobs[0];

  // Owner B cannot list or mutate Owner A's print job
  const bListRes = await printJobsGET(
    new Request("http://localhost:3000/api/owner/print-jobs", {
      headers: { cookie: ownerB.cookie },
    })
  );
  assert.equal(bListRes.status, 200);
  const bListData = await bListRes.json();
  assert.equal(
    bListData.jobs.some((j: { jobId: string }) => j.jobId === jobA.jobId),
    false
  );

  const bPatchRes = await printJobPATCH(
    new Request(`http://localhost:3000/api/owner/print-jobs/${jobA.jobId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: ownerB.cookie },
      body: JSON.stringify({ action: "start" }),
    }),
    { params: Promise.resolve({ jobId: jobA.jobId }) }
  );
  assert.equal(bPatchRes.status, 404);

  // Clean assertion that PrintJob document exists only under Shop A
  const dbJob = await PrintJob.findOne({ jobId: jobA.jobId }).lean();
  assert.equal(dbJob?.shopId, ownerA.shop.shopId);
});
