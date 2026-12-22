import test from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import sharp from "sharp";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { MongoMemoryServer } from "mongodb-memory-server";

import {
  DatabaseConnectionError,
  connectDB,
  disconnectDB,
} from "../src/lib/db";
import { AUTH_COOKIE_NAME } from "../src/lib/auth";
import { handleApiError } from "../src/lib/api-error";
import { resetRateLimitStoreForTests } from "../src/lib/rate-limit";
import { processOrderSubmission } from "../src/lib/order-submission";
import { queueOrderForPrinting } from "../src/lib/print-queue-service";
import {
  BackupIntegrityError,
  createPrintEasyBackup,
  restorePrintEasyBackup,
  verifyPrintEasyBackup,
} from "../src/lib/backup-service";
import {
  resolveSafeConvertedPath,
  resolveSafeStoragePath,
} from "../src/lib/private-storage";

import { User } from "../src/models/User";
import { Shop } from "../src/models/Shop";
import { Order } from "../src/models/Order";
import { FileModel } from "../src/models/File";
import { PrintJob } from "../src/models/PrintJob";

import { POST as registerPOST } from "../src/app/api/auth/register/route";
import { GET as authMeGET } from "../src/app/api/auth/me/route";
import { POST as shopPOST } from "../src/app/api/owner/shop/route";
import { PATCH as orderStatusPATCH } from "../src/app/api/owner/orders/[orderId]/status/route";
import { PATCH as printJobPATCH } from "../src/app/api/owner/print-jobs/[jobId]/route";

import {
  SecureConfigStore,
  type SafeStorageLike,
} from "../electron/config-store";

let mongod: MongoMemoryServer | null = null;
const originalMongoUri = process.env.MONGODB_URI;
const originalJwtSecret = process.env.JWT_SECRET;
const originalStorageDir = process.env.STORAGE_DIR;

const testRoot = path.resolve(
  process.cwd(),
  "storage",
  `test-phase12-${Date.now()}`
);
const uploadsStorage = path.join(testRoot, "storage", "uploads");
const backupRoot = path.join(testRoot, "backups");

function extractCookie(res: Response): string {
  const header = res.headers.get("set-cookie");
  assert.ok(header);
  const match = header.match(new RegExp(`${AUTH_COOKIE_NAME}=([^;]+)`));
  assert.ok(match && match[1]);
  return `${AUTH_COOKIE_NAME}=${match[1]}`;
}

async function createSamplePdf(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595.28, 841.89]);
  page.drawText("Print Easy Backup Restore Test", { x: 48, y: 760, size: 14, font });
  return Buffer.from(await doc.save());
}

async function createSamplePng(): Promise<Buffer> {
  return sharp({
    create: {
      width: 240,
      height: 180,
      channels: 4,
      background: { r: 16, g: 185, b: 129, alpha: 0.9 },
    },
  })
    .png()
    .toBuffer();
}

function createDpapiAdapter(): SafeStorageLike {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (plain) =>
      Buffer.from(`DPAPI:${Buffer.from(plain, "utf8").toString("base64")}`),
    decryptString: (enc) => {
      const text = enc.toString("utf8");
      if (!text.startsWith("DPAPI:")) {
        throw new Error("DPAPI decrypt error");
      }
      return Buffer.from(text.slice(6), "base64").toString("utf8");
    },
  };
}

test.before(async () => {
  await fs.mkdir(uploadsStorage, { recursive: true });
  await fs.mkdir(backupRoot, { recursive: true });
  process.env.JWT_SECRET =
    "test-super-secret-jwt-key-with-more-than-32-characters-12345";
  process.env.STORAGE_DIR = uploadsStorage;
  mongod = await MongoMemoryServer.create();
  process.env.MONGODB_URI = mongod.getUri("print_easy");
  await disconnectDB();
  await connectDB();
  resetRateLimitStoreForTests();
});

test.after(async () => {
  await disconnectDB();
  if (mongod) await mongod.stop();
  await fs.rm(testRoot, { recursive: true, force: true }).catch(() => {});
  process.env.MONGODB_URI = originalMongoUri;
  process.env.JWT_SECRET = originalJwtSecret;
  process.env.STORAGE_DIR = originalStorageDir;
});

test("1. Full verified Backup & Restore round-trip preserves MongoDB + uploads/converted PDFs, blocks tampered backups, and safely neutralizes printing jobs", async () => {
  const regRes = await registerPOST(
    new Request("http://localhost:3000/api/auth/register", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": "10.12.0.5",
      },
      body: JSON.stringify({
        name: "Backup Owner",
        email: "backup@phase12.test",
        password: "BackupPassword2026",
      }),
    })
  );
  assert.equal(regRes.status, 201);
  const cookie = extractCookie(regRes);

  const shopRes = await shopPOST(
    new Request("http://localhost:3000/api/owner/shop", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({
        shopName: "Backup Proof Print Shop",
        ownerName: "Backup Owner",
        phone: "9876501234",
        address: "12 Recovery Plaza",
        email: "backup@phase12.test",
      }),
    })
  );
  assert.equal(shopRes.status, 201);
  const shop = (await shopRes.json()).shop;
  const me = await (
    await authMeGET(
      new Request("http://localhost:3000/api/auth/me", { headers: { cookie } })
    )
  ).json();

  const [pdfBuf, pngBuf] = await Promise.all([
    createSamplePdf(),
    createSamplePng(),
  ]);

  const submission = await processOrderSubmission({
    metadata: {
      shopId: shop.shopId,
      customerName: "Riya Verma",
      customerPhone: "9800012345",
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
          copies: 2,
          colorMode: "color",
          sideMode: "single",
          paperSize: "A4",
          pageRange: "all",
          finishing: "none",
        },
      ],
    },
    files: [
      { originalFilename: "doc.pdf", buffer: pdfBuf },
      { originalFilename: "flyer.png", buffer: pngBuf },
    ],
  });
  const orderId = submission.order.orderId;

  const approveRes = await orderStatusPATCH(
    new Request(`http://localhost:3000/api/owner/orders/${orderId}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({ nextStatus: "Approved" }),
    }),
    { params: Promise.resolve({ orderId }) }
  );
  assert.equal(approveRes.status, 200);

  const queued = await queueOrderForPrinting({
    ownerId: me.user.id,
    orderId,
    printerName: "Shop HP Laser",
  });
  assert.equal(queued.jobs.length, 2);

  // Put first job into active "printing" state, second remains "queued"
  const activeJobId = queued.jobs[0].jobId;
  const startRes = await printJobPATCH(
    new Request(`http://localhost:3000/api/owner/print-jobs/${activeJobId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({ action: "start" }),
    }),
    { params: Promise.resolve({ jobId: activeJobId }) }
  );
  assert.equal(startRes.status, 200);

  // Create verified backup snapshot
  const { backupDir, manifest } = await createPrintEasyBackup({
    outputDir: backupRoot,
  });
  assert.equal(manifest.counts.users, 1);
  assert.equal(manifest.counts.shops, 1);
  assert.equal(manifest.counts.orders, 1);
  assert.equal(manifest.counts.files, 2);
  assert.equal(manifest.counts.printJobs, 2);
  assert.equal(manifest.counts.uploadedFiles, 2);
  assert.equal(manifest.counts.convertedFiles, 1);

  // Ensure backup manifest/db files contain zero DB URI or JWT secrets
  const manifestRaw = await fs.readFile(
    path.join(backupDir, "manifest.json"),
    "utf8"
  );
  assert.equal(manifestRaw.includes("mongodb://"), false);
  assert.equal(manifestRaw.includes("mongodb+srv://"), false);
  assert.equal(manifestRaw.includes(process.env.JWT_SECRET!), false);

  const origConvertedHash = queued.jobs[1].convertedPdfHash;
  const origFileRecords = await FileModel.find({ orderId }).lean();
  const origJobRecords = await PrintJob.find({ orderId }).lean();

  // Verify tampered backup is rejected cleanly
  const tamperedCopyDir = path.join(testRoot, "tampered-backup");
  await fs.cp(backupDir, tamperedCopyDir, { recursive: true });
  const ordersSnapshotPath = path.join(tamperedCopyDir, "db", "orders.ejson");
  await fs.appendFile(ordersSnapshotPath, "\n// tampered");
  await assert.rejects(
    () => verifyPrintEasyBackup(tamperedCopyDir),
    (err: unknown) =>
      err instanceof BackupIntegrityError &&
      err.code === "COLLECTION_CHECKSUM_MISMATCH"
  );

  // Wipe entire database + private storage directories (total disaster simulation)
  await Promise.all([
    User.deleteMany({}),
    Shop.deleteMany({}),
    Order.deleteMany({}),
    FileModel.deleteMany({}),
    PrintJob.deleteMany({}),
    fs.rm(path.join(testRoot, "storage"), { recursive: true, force: true }),
  ]);
  assert.equal(await Order.countDocuments({}), 0);

  // Restore cleanly from verified backup
  const restored = await restorePrintEasyBackup({
    backupDir,
    replaceExisting: true,
  });
  assert.equal(restored.restoredCounts.orders, 1);
  assert.equal(restored.restoredCounts.uploadedFiles, 2);
  assert.equal(restored.restoredCounts.convertedFiles, 1);
  assert.equal(restored.interruptedPrintJobsMarkedUncertain, 1);

  // Verify database records, active->uncertain protection, and restored binary SHA-256 hashes
  const restoredOrder = await Order.findOne({ orderId }).lean();
  assert.equal(restoredOrder?.orderStatus, "Printing");

  const restoredActiveJob = await PrintJob.findOne({ jobId: activeJobId }).lean();
  assert.equal(restoredActiveJob?.status, "uncertain");
  assert.equal(restoredActiveJob?.errorCode, "RESTORED_FROM_BACKUP");

  const restoredPngJob = origJobRecords.find((j) => j.convertedPdfPath)!;
  const restoredConvertedBytes = await fs.readFile(
    resolveSafeConvertedPath(restoredPngJob.convertedPdfPath)
  );
  const actualHash = crypto
    .createHash("sha256")
    .update(restoredConvertedBytes)
    .digest("hex");
  assert.equal(actualHash, origConvertedHash);

  for (const f of origFileRecords) {
    const exists = await fs
      .stat(resolveSafeStoragePath(f.storagePath))
      .then((s) => s.isFile() && s.size > 0)
      .catch(() => false);
    assert.equal(exists, true);
  }
});

test("2. Corrupted DPAPI config and settings files quarantine cleanly without crashing", async () => {
  const userDataDir = path.join(testRoot, "corrupt-userdata");
  const store = new SecureConfigStore(userDataDir, createDpapiAdapter());
  await fs.mkdir(store.paths.configDir, { recursive: true });

  // Write invalid JSON to settings.json and unreadable ciphertext to secure-config.json
  await fs.writeFile(store.paths.settingsFile, "{ not-valid-json", "utf8");
  await fs.writeFile(
    store.paths.secureConfigFile,
    JSON.stringify({ version: 1, scheme: "dpapi", ciphertext: "!!!bad!!!" }),
    "utf8"
  );

  const status = await store.getSanitizedStatus();
  assert.equal(status.configured, false);
  assert.equal(status.configCorrupted, true);
  assert.ok(status.configError && status.configError.length > 10);

  // Verify corrupted files were quarantined rather than lost silently
  const dirEntries = await fs.readdir(store.paths.configDir);
  assert.ok(dirEntries.some((f) => f.includes(".corrupted-")));

  // Reconfiguring cleanly clears the corrupted flag
  await store.saveSecrets({
    mongoUri: "mongodb+srv://owner:Pass123@cluster0.example.net/print_easy",
  });
  await store.savePublicSettings({
    dbName: "print_easy",
    port: 3000,
    appUrl: "",
    sofficePath: "",
  });
  const recovered = await store.getSanitizedStatus();
  assert.equal(recovered.configured, true);
  assert.equal(recovered.configCorrupted, false);
});

test("3. Production error handling: disk ENOSPC/EACCES mapping and MongoDB credential scrubbing", async () => {
  const fullDiskErr = Object.assign(new Error("ENOSPC: no space left on device, write 'C:\\secret\\path'"), {
    code: "ENOSPC",
  });
  const res507 = handleApiError(fullDiskErr);
  assert.equal(res507.status, 507);
  const body507 = await res507.json();
  assert.equal(body507.error.includes("C:\\secret\\path"), false);
  assert.match(body507.error, /disk storage is full/i);

  const permErr = Object.assign(new Error("EACCES: permission denied, open 'C:\\secret'"), {
    code: "EACCES",
  });
  const res500 = handleApiError(permErr);
  assert.equal(res500.status, 500);
  const body500 = await res500.json();
  assert.equal(body500.error.includes("C:\\secret"), false);

  // Ensure connectDB error never leaves unmasked credentials in DatabaseConnectionError
  const savedUri = process.env.MONGODB_URI;
  await disconnectDB();
  process.env.MONGODB_URI =
    "mongodb://baduser:VerySecretPass987@127.0.0.1:1/print_easy?serverSelectionTimeoutMS=500";
  try {
    await assert.rejects(
      () => connectDB(),
      (err: unknown) =>
        err instanceof DatabaseConnectionError &&
        !err.message.includes("VerySecretPass987")
    );
  } finally {
    process.env.MONGODB_URI = savedUri;
    await disconnectDB();
    await connectDB();
  }
});

test("4. Production runbook, release notes, and SmartScreen/signing documentation exist cleanly", async () => {
  const runbook = await fs.readFile(
    path.resolve("docs", "PRODUCTION_RUNBOOK.md"),
    "utf8"
  );
  const notes = await fs.readFile(
    path.resolve("docs", "RELEASE_NOTES.md"),
    "utf8"
  );

  assert.ok(runbook.includes("Windows SmartScreen"));
  assert.ok(runbook.includes("CSC_LINK"));
  assert.ok(runbook.includes("mongodump"));
  assert.ok(runbook.includes("Physical Printer Validation Checklist"));
  assert.ok(notes.includes("Print-Easy-Setup-1.0.0.exe"));

  const pkg = JSON.parse(await fs.readFile(path.resolve("package.json"), "utf8"));
  assert.ok(pkg.build.files.includes("!docs/**/*"));
});
