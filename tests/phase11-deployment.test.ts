import test from "node:test";
import assert from "node:assert/strict";
import fs from "fs/promises";
import path from "path";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";

import { connectDB, disconnectDB } from "../src/lib/db";
import { recoverInterruptedPrintJobs } from "../src/lib/print-job-recovery";
import {
  getConvertedStorageRoot,
  getStorageRoot,
  getTempUploadRoot,
} from "../src/lib/private-storage";
import { PrintJob } from "../src/models/PrintJob";
import {
  SecureConfigStore,
  detectLibreOfficeOnSystem,
  maskMongoUri,
  resolveAppDataPaths,
  validateMongoUriFormat,
  type SafeStorageLike,
} from "../electron/config-store";
import { DiagnosticsLogger, sanitizeLogText } from "../electron/logger";

const tempRoot = path.resolve(
  process.cwd(),
  "storage",
  `test-phase11-${Date.now()}`
);

function createMockDpapiAdapter(available = true): SafeStorageLike {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (plain: string) =>
      Buffer.from(
        `MOCK_DPAPI::${Buffer.from(plain, "utf8").toString("base64")}`,
        "utf8"
      ),
    decryptString: (enc: Buffer) => {
      const str = enc.toString("utf8");
      assert.ok(str.startsWith("MOCK_DPAPI::"), "Expected DPAPI ciphertext");
      return Buffer.from(str.slice("MOCK_DPAPI::".length), "base64").toString(
        "utf8"
      );
    },
  };
}

let mongod: MongoMemoryServer | null = null;
const originalMongoUri = process.env.MONGODB_URI;
const originalStorageDir = process.env.STORAGE_DIR;
const originalDataDir = process.env.PRINT_EASY_DATA_DIR;
const originalSofficePath = process.env.SOFFICE_PATH;

test.before(async () => {
  await fs.mkdir(tempRoot, { recursive: true });
  mongod = await MongoMemoryServer.create();
  process.env.MONGODB_URI = mongod.getUri("print_easy");
  await disconnectDB();
  await connectDB();
});

test.after(async () => {
  await disconnectDB();
  if (mongod) await mongod.stop();
  await fs.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
  process.env.MONGODB_URI = originalMongoUri;
  process.env.STORAGE_DIR = originalStorageDir;
  process.env.PRINT_EASY_DATA_DIR = originalDataDir;
  process.env.SOFFICE_PATH = originalSofficePath;
});

test("1. SecureConfigStore encrypts credentials via DPAPI, masks URIs, and rejects insecure storage", async () => {
  const userDataDir = path.join(tempRoot, "userdata-1");
  const store = new SecureConfigStore(userDataDir, createMockDpapiAdapter(true));

  const secret = await store.ensureJwtSecret();
  assert.ok(secret.length >= 64);

  const rawUri =
    "mongodb+srv://shopowner:SuperSecretPass99@cluster0.example.mongodb.net/print_easy?retryWrites=true";
  await store.saveSecrets({ mongoUri: rawUri });
  await store.savePublicSettings({
    dbName: "print_easy",
    port: 3000,
    appUrl: "http://192.168.1.50:3000",
    sofficePath: "",
  });

  // Raw file on disk must never contain plaintext Mongo password or URI
  const rawDiskContent = await fs.readFile(store.paths.secureConfigFile, "utf8");
  assert.equal(rawDiskContent.includes("SuperSecretPass99"), false);
  assert.equal(rawDiskContent.includes(secret), false);
  assert.ok(rawDiskContent.includes('"scheme": "dpapi"'));

  // Sanitized status for renderer must NEVER contain raw password
  const status = await store.getSanitizedStatus();
  assert.equal(status.configured, true);
  assert.equal(status.encryptedWithDpapi, true);
  assert.equal(status.maskedUri.includes("SuperSecretPass99"), false);
  assert.ok(status.maskedUri.includes("cluster0.example.mongodb.net"));

  // Validate URI parser guards
  assert.throws(() => validateMongoUriFormat(""), /required/i);
  assert.throws(
    () =>
      validateMongoUriFormat(
        "mongodb+srv://<username>:<password>@<cluster>.mongodb.net/"
      ),
    /placeholder/i
  );
  assert.throws(
    () =>
      validateMongoUriFormat(
        "mongodb+srv://user:p@ss@cluster0.mongodb.net/print_easy"
      ),
    /unencoded/i
  );
  assert.equal(
    maskMongoUri("mongodb+srv://alice:secret@host.net/print_easy"),
    "mongodb+srv://***:***@host.net/print_easy"
  );

  // Refuses saving credentials if DPAPI is unavailable
  const noDpapiStore = new SecureConfigStore(
    path.join(tempRoot, "userdata-nodpapi"),
    createMockDpapiAdapter(false)
  );
  await assert.rejects(
    () => noDpapiStore.saveSecrets({ mongoUri: rawUri }),
    /DPAPI|unavailable/i
  );
});

test("2. DiagnosticsLogger redacts MongoDB URIs, passwords, JWTs, and session cookies", async () => {
  const logDir = path.join(tempRoot, "logs");
  const logger = new DiagnosticsLogger(logDir);

  const leakyLine =
    "Boot failed connecting to mongodb+srv://admin:TopSecret123@cluster0.mongodb.net/print_easy with JWT_SECRET=myverysecretkey123456 and Cookie: print_easy_session=eyJhbGciOiJIUzI1NiJ9.abc.def and Bearer tok_999";

  logger.error("Server", leakyLine);

  const sanitizedDirect = sanitizeLogText(leakyLine);
  assert.equal(sanitizedDirect.includes("TopSecret123"), false);
  assert.equal(sanitizedDirect.includes("myverysecretkey123456"), false);
  assert.equal(sanitizedDirect.includes("eyJhbGciOiJIUzI1NiJ9"), false);
  assert.equal(sanitizedDirect.includes("tok_999"), false);

  const recent = await logger.readRecentLines(20);
  assert.equal(recent.length, 1);
  assert.equal(recent[0].includes("TopSecret123"), false);
  assert.equal(recent[0].includes("myverysecretkey123456"), false);
  assert.equal(recent[0].includes("eyJhbGciOiJIUzI1NiJ9"), false);
});

test("3. Private storage honors PRINT_EASY_DATA_DIR outside installation directory", () => {
  const customDataDir = path.join(tempRoot, "appdata-print-easy");
  delete process.env.STORAGE_DIR;
  process.env.PRINT_EASY_DATA_DIR = customDataDir;

  const uploadsRoot = getStorageRoot();
  const convertedRoot = getConvertedStorageRoot();
  const tmpRoot = getTempUploadRoot();
  const paths = resolveAppDataPaths(customDataDir);

  assert.equal(uploadsRoot, path.resolve(customDataDir, "storage", "uploads"));
  assert.equal(
    convertedRoot,
    path.resolve(customDataDir, "storage", "converted")
  );
  assert.equal(tmpRoot, path.resolve(customDataDir, "storage", "tmp"));
  assert.equal(paths.uploadsDir, uploadsRoot);
  assert.equal(paths.convertedDir, convertedRoot);
});

test("4. Crash/restart recovery marks active printing jobs as uncertain cleanly", async () => {
  const oid = new mongoose.Types.ObjectId();
  await PrintJob.create([
    {
      jobId: "JOB-CRASH-1",
      orderId: "ORD-RECOVER-1",
      shopId: "SHOP-RECOVER",
      fileId: oid,
      originalFilename: "crashed.pdf",
      printerName: "HP LaserJet",
      copies: 1,
      status: "printing",
    },
    {
      jobId: "JOB-QUEUED-1",
      orderId: "ORD-RECOVER-2",
      shopId: "SHOP-RECOVER",
      fileId: new mongoose.Types.ObjectId(),
      originalFilename: "waiting.pdf",
      printerName: "HP LaserJet",
      copies: 1,
      status: "queued",
    },
    {
      jobId: "JOB-DONE-1",
      orderId: "ORD-RECOVER-3",
      shopId: "SHOP-RECOVER",
      fileId: new mongoose.Types.ObjectId(),
      originalFilename: "done.pdf",
      printerName: "HP LaserJet",
      copies: 1,
      status: "completed",
    },
  ]);

  const modified = await recoverInterruptedPrintJobs();
  assert.equal(modified, 1);

  const crashed = await PrintJob.findOne({ jobId: "JOB-CRASH-1" }).lean();
  const queued = await PrintJob.findOne({ jobId: "JOB-QUEUED-1" }).lean();
  const done = await PrintJob.findOne({ jobId: "JOB-DONE-1" }).lean();

  assert.equal(crashed?.status, "uncertain");
  assert.equal(crashed?.errorCode, "INTERRUPTED_ON_RESTART");
  assert.equal(queued?.status, "queued");
  assert.equal(done?.status, "completed");
});

test("5. LibreOffice detection, icon assets, and Electron Builder NSIS configuration hygiene", async () => {
  process.env.SOFFICE_PATH = path.join(tempRoot, "missing-soffice.exe");
  const missingLo = detectLibreOfficeOnSystem();
  assert.equal(missingLo.available, false);
  assert.ok(missingLo.installInstructions.includes("LibreOffice"));

  const fakeExe = path.join(tempRoot, "soffice.exe");
  await fs.writeFile(fakeExe, "MZ", "utf8");
  const presentLo = detectLibreOfficeOnSystem(fakeExe);
  assert.equal(presentLo.available, true);
  assert.equal(presentLo.executablePath, fakeExe);

  // Verify NSIS package.json build configuration and icon assets
  const pkgRaw = await fs.readFile(path.resolve("package.json"), "utf8");
  const pkg = JSON.parse(pkgRaw);
  assert.equal(pkg.build.productName, "Print Easy");
  assert.equal(pkg.build.appId, "com.printeasy.desktop");
  assert.equal(pkg.build.win.requestedExecutionLevel, "asInvoker");
  assert.equal(pkg.build.nsis.oneClick, false);
  assert.equal(pkg.build.nsis.perMachine, false);
  assert.equal(pkg.build.nsis.allowToChangeInstallationDirectory, true);
  assert.equal(pkg.build.nsis.createDesktopShortcut, true);
  assert.equal(pkg.build.nsis.createStartMenuShortcut, true);
  assert.equal(pkg.build.nsis.deleteAppDataOnUninstall, false);
  assert.ok(pkg.build.files.includes("!.env*"));
  assert.ok(pkg.build.files.includes("!storage/**/*"));
  assert.ok(pkg.build.files.includes("!tests/**/*"));

  const icoStat = await fs.stat(path.resolve("build", "icon.ico"));
  const pngStat = await fs.stat(path.resolve("build", "icon.png"));
  assert.ok(icoStat.size > 1000);
  assert.ok(pngStat.size > 1000);
});
