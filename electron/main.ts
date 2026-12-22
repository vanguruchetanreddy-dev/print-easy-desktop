import crypto from "crypto";
import { spawn, execFile, type ChildProcess } from "child_process";
import fsSync from "fs";
import fs from "fs/promises";
import http from "http";
import path from "path";
import os from "os";
import { pathToFileURL } from "url";
import {
  app,
  BrowserWindow,
  Notification,
  dialog,
  ipcMain,
  safeStorage,
  shell,
} from "electron";
import {
  evaluatePrinterAvailability,
  evaluateSpoolerVerification,
  mapRawCapabilities,
  mapWin32PrinterStatus,
  queryWindowsPrintJobs,
  queryWindowsPrinterCapabilities,
  queryWindowsSpoolerPrinters,
  type WindowsSpoolerPrintJob,
} from "./spooler";
import {
  SecureConfigStore,
  detectLibreOfficeOnSystem,
  validateMongoUriFormat,
} from "./config-store";
import { DiagnosticsLogger, sanitizeLogText } from "./logger";

let mainWindow: BrowserWindow | null = null;
let serverProcess: ChildProcess | null = null;
let serverStatus: "external" | "running" | "stopped" | "error" = "stopped";
let serverLastError: string | null = null;
let activePort = 3000;
let isQuitting = false;
let intentionalServerStop = false;

const activePrintLocks = new Set<string>();

let configStore: SecureConfigStore;
let logger: DiagnosticsLogger;

function initServices() {
  const userDataDir = app.getPath("userData");
  configStore = new SecureConfigStore(userDataDir, safeStorage);
  logger = new DiagnosticsLogger(configStore.paths.logsDir);
}

// Single-instance lock prevents duplicate local servers or conflicting spooler polls
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

type SupportedPaperSize = "A4" | "A3" | "A5" | "Letter" | "Legal";
type PrintOrientation = "portrait" | "landscape";
type PrintScaling = "fit" | "actual" | "fill";
interface PrintMarginsPayload {
  preset: "default" | "none" | "custom";
  topMm: number;
  rightMm: number;
  bottomMm: number;
  leftMm: number;
}

const VALID_PAPER_SIZES = new Set<SupportedPaperSize>([
  "A4",
  "A3",
  "A5",
  "Letter",
  "Legal",
]);

interface ValidatedPrintPayload {
  jobId: string;
  printerName: string;
  fileUrl: string;
  fileName: string;
  expectedPdfHash?: string;
  copies: number;
  color: boolean;
  duplexMode: "simplex" | "longEdge" | "shortEdge";
  paperSize: SupportedPaperSize;
  orientation: PrintOrientation;
  landscape: boolean;
  scaling: PrintScaling;
  margins: PrintMarginsPayload;
  marginsPreAppliedInPdf: boolean;
  pageRanges?: Array<{ from: number; to: number }>;
}

function validatePrintPayload(raw: unknown): ValidatedPrintPayload {
  if (!raw || typeof raw !== "object") {
    throw new Error("Invalid print job payload.");
  }
  const obj = raw as Record<string, unknown>;

  const jobId = typeof obj.jobId === "string" ? obj.jobId.trim() : "";
  const printerName =
    typeof obj.printerName === "string" ? obj.printerName.trim() : "";
  const fileUrl = typeof obj.fileUrl === "string" ? obj.fileUrl.trim() : "";
  const fileName =
    typeof obj.fileName === "string" ? obj.fileName.trim() : "document.pdf";
  const expectedPdfHash =
    typeof obj.expectedPdfHash === "string" &&
    /^[a-f0-9]{64}$/i.test(obj.expectedPdfHash.trim())
      ? obj.expectedPdfHash.trim().toLowerCase()
      : undefined;

  if (!jobId || !/^[A-Za-z0-9_-]{4,60}$/.test(jobId)) {
    throw new Error("Invalid print job ID.");
  }
  if (!printerName || printerName.length > 200) {
    throw new Error("Please select a valid printer.");
  }
  // Strictly allow only authenticated owner file endpoints on the app server
  if (!/^\/api\/owner\/files\/[a-f0-9]{24}(\?.*)?$/i.test(fileUrl)) {
    throw new Error("Invalid or unauthorized document URL.");
  }

  const copies =
    typeof obj.copies === "number" &&
    Number.isInteger(obj.copies) &&
    obj.copies >= 1 &&
    obj.copies <= 500
      ? obj.copies
      : 1;

  const color = Boolean(obj.color);
  const duplexMode =
    obj.duplexMode === "longEdge" || obj.duplexMode === "shortEdge"
      ? obj.duplexMode
      : "simplex";

  const rawPaperSize =
    typeof obj.paperSize === "string"
      ? (obj.paperSize.trim() as SupportedPaperSize)
      : "A4";
  const paperSize: SupportedPaperSize = VALID_PAPER_SIZES.has(rawPaperSize)
    ? rawPaperSize
    : "A4";

  const orientation: PrintOrientation =
    obj.orientation === "landscape" || obj.landscape === true
      ? "landscape"
      : "portrait";

  const scaling: PrintScaling =
    obj.scaling === "actual" || obj.scaling === "fill" ? obj.scaling : "fit";

  let margins: PrintMarginsPayload = {
    preset: "default",
    topMm: 10,
    rightMm: 10,
    bottomMm: 10,
    leftMm: 10,
  };
  if (obj.margins && typeof obj.margins === "object") {
    const m = obj.margins as Record<string, unknown>;
    const preset =
      m.preset === "none" || m.preset === "custom" ? m.preset : "default";
    if (preset === "none") {
      margins = { preset: "none", topMm: 0, rightMm: 0, bottomMm: 0, leftMm: 0 };
    } else if (preset === "custom") {
      const clampMm = (v: unknown) => {
        const n = typeof v === "number" ? v : Number(v);
        if (!Number.isFinite(n) || n < 0 || n > 50) {
          throw new Error("Custom margins must be between 0 and 50 mm.");
        }
        return n;
      };
      margins = {
        preset: "custom",
        topMm: clampMm(m.topMm ?? 10),
        rightMm: clampMm(m.rightMm ?? 10),
        bottomMm: clampMm(m.bottomMm ?? 10),
        leftMm: clampMm(m.leftMm ?? 10),
      };
    }
  }

  const marginsPreAppliedInPdf = Boolean(obj.marginsPreAppliedInPdf);

  let pageRanges: Array<{ from: number; to: number }> | undefined;
  if (Array.isArray(obj.pageRanges) && obj.pageRanges.length > 0) {
    pageRanges = [];
    for (const r of obj.pageRanges) {
      if (
        r &&
        typeof r === "object" &&
        typeof (r as { from?: unknown }).from === "number" &&
        typeof (r as { to?: unknown }).to === "number"
      ) {
        const from = Math.floor((r as { from: number }).from);
        const to = Math.floor((r as { to: number }).to);
        if (from >= 1 && to >= from) {
          pageRanges.push({ from, to });
        }
      }
    }
    if (pageRanges.length === 0) pageRanges = undefined;
  }

  return {
    jobId,
    printerName,
    fileUrl,
    fileName,
    expectedPdfHash,
    copies,
    color,
    duplexMode,
    paperSize,
    orientation,
    landscape: orientation === "landscape",
    scaling,
    margins,
    marginsPreAppliedInPdf,
    pageRanges,
  };
}

function getLocalIPv4Addresses(): string[] {
  const interfaces = os.networkInterfaces();
  const addresses: string[] = [];
  for (const ifaceList of Object.values(interfaces)) {
    if (!ifaceList) continue;
    for (const iface of ifaceList) {
      if (iface.family === "IPv4" && !iface.internal) {
        addresses.push(iface.address);
      }
    }
  }
  return addresses;
}

function getTargetUrl(): string {
  const configured = process.env.ELECTRON_SERVER_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  return `http://localhost:${activePort}`;
}

function resolveUnpackedRoot(): string {
  const appPath = app.getAppPath();
  if (appPath.toLowerCase().endsWith(".asar")) {
    return `${appPath}.unpacked`;
  }
  return appPath;
}

function resolvePdfJsPaths(): { pdfMjsUrl: string; workerMjsUrl: string } {
  const baseDir = path.join(
    resolveUnpackedRoot(),
    "node_modules",
    "pdfjs-dist",
    "build"
  );
  return {
    pdfMjsUrl: pathToFileURL(path.join(baseDir, "pdf.mjs")).toString(),
    workerMjsUrl: pathToFileURL(path.join(baseDir, "pdf.worker.mjs")).toString(),
  };
}

function probeHealth(
  url: string,
  timeoutMs = 2000
): Promise<{ ok: boolean; database?: string; detail?: string }> {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      let body = "";
      res.on("data", (chunk) => {
        body += chunk;
      });
      res.on("end", () => {
        if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
          try {
            const parsed = JSON.parse(body) as {
              database?: string;
              databaseDetail?: string;
            };
            resolve({
              ok: true,
              database: parsed.database,
              detail: parsed.databaseDetail,
            });
            return;
          } catch {
            resolve({ ok: true });
            return;
          }
        }
        resolve({ ok: false });
      });
    });
    req.on("timeout", () => {
      req.destroy();
      resolve({ ok: false });
    });
    req.on("error", () => resolve({ ok: false }));
  });
}

async function stopBundledServer(): Promise<void> {
  if (!serverProcess) return;
  const proc = serverProcess;
  intentionalServerStop = true;
  serverProcess = null;

  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };

    proc.once("exit", finish);
    try {
      proc.kill("SIGTERM");
    } catch {
      finish();
      return;
    }

    setTimeout(() => {
      if (settled) return;
      if (process.platform === "win32" && proc.pid) {
        execFile("taskkill", ["/PID", String(proc.pid), "/T", "/F"], () =>
          finish()
        );
      } else {
        try {
          proc.kill("SIGKILL");
        } catch {
          // ignore
        }
        finish();
      }
    }, 1500);
  });

  serverStatus = "stopped";
}

async function probeHealthEndpoints(
  port: number,
  perAttemptTimeoutMs = 4000,
  maxWaitMs = 15000
): Promise<{ ok: boolean; database?: string; detail?: string }> {
  const candidates = [
    `http://localhost:${port}/api/health`,
    `http://127.0.0.1:${port}/api/health`,
  ];
  const deadline = Date.now() + maxWaitMs;

  while (!isQuitting) {
    for (const url of candidates) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      const health = await probeHealth(
        url,
        Math.min(perAttemptTimeoutMs, Math.max(500, remaining))
      );
      if (health.ok) {
        return health;
      }
    }

    if (Date.now() >= deadline) {
      break;
    }
    await new Promise((r) => setTimeout(r, 400));
  }

  return { ok: false };
}

async function startBundledServerIfNeeded(): Promise<{
  ready: boolean;
  databaseStatus?: string;
  error?: string;
}> {
  const settings = await configStore.loadPublicSettings();
  if (settings.sofficePath) {
    process.env.SOFFICE_PATH = settings.sofficePath;
  }

  const externalConfigured = Boolean(process.env.ELECTRON_SERVER_URL?.trim());
  const useBundledServer =
    app.isPackaged || process.env.PRINT_EASY_USE_BUNDLED_SERVER === "1";

  if (externalConfigured) {
    activePort = settings.port || 3000;
    serverStatus = "external";
    logger.info("Server", `Using external ELECTRON_SERVER_URL (${getTargetUrl()})`);
    const health = await probeHealth(`${getTargetUrl()}/api/health`, 4000);
    return {
      ready: health.ok,
      databaseStatus: health.database,
      error: health.ok ? undefined : "Remote Print Easy server did not respond.",
    };
  }

  // Strictly separate development vs production server lifecycle:
  // In development (!app.isPackaged), Electron connects to the external dev server
  // started by `npm run dev` (`tsx watch server/index.ts`) and NEVER spawns `--prod`.
  if (!useBundledServer) {
    const envPort = parseInt(process.env.PORT || "", 10);
    activePort = Number.isInteger(envPort) && envPort > 0 ? envPort : 3000;

    const devHealth = await probeHealthEndpoints(activePort, 4000, 15000);
    if (devHealth.ok) {
      serverStatus = "external";
      serverLastError = null;
      logger.info(
        "Server",
        `Connected to running development server on http://localhost:${activePort}`
      );
      return { ready: true, databaseStatus: devHealth.database };
    }

    serverStatus = "error";
    serverLastError = `Development server did not respond on http://localhost:${activePort}. Make sure \`npm run dev\` (or \`npm run dev:server\`) is running, then retry.`;
    logger.error("Server", serverLastError);
    return { ready: false, error: serverLastError };
  }

  activePort = settings.port || 3000;
  const healthUrl = `http://127.0.0.1:${activePort}/api/health`;

  await stopBundledServer();

  const appRoot = app.getAppPath();
  const serverEntry = path.join(appRoot, "dist-server", "server", "index.js");

  let secrets = { mongoUri: "", jwtSecret: "" };
  try {
    await configStore.ensureJwtSecret();
    secrets = await configStore.loadSecrets();
  } catch (err) {
    const msg =
      err instanceof Error
        ? err.message
        : "Failed to initialize DPAPI encrypted credentials.";
    logger.error("Config", msg);
  }

  const effectiveMongo =
    secrets.mongoUri || process.env.MONGODB_URI?.trim() || "";
  const effectiveJwt =
    secrets.jwtSecret ||
    process.env.JWT_SECRET?.trim() ||
    crypto.randomBytes(32).toString("hex");

  intentionalServerStop = false;
  serverLastError = null;
  logger.info(
    "Server",
    `Starting Print Easy server (port=${activePort}, dataDir=${configStore.paths.dataDir})`
  );

  const childEnv: NodeJS.ProcessEnv = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: "1",
    NODE_ENV: app.isPackaged ? "production" : process.env.NODE_ENV || "production",
    PRINT_EASY_PACKAGED: app.isPackaged ? "1" : "0",
    PRINT_EASY_APP_DIR: appRoot,
    PRINT_EASY_DATA_DIR: configStore.paths.dataDir,
    STORAGE_DIR: configStore.paths.uploadsDir,
    PORT: String(activePort),
    MONGODB_URI: effectiveMongo,
    MONGODB_DB_NAME: settings.dbName || "print_easy",
    JWT_SECRET: effectiveJwt,
    ...(settings.appUrl ? { NEXT_PUBLIC_APP_URL: settings.appUrl } : {}),
    ...(settings.sofficePath ? { SOFFICE_PATH: settings.sofficePath } : {}),
  };

  let earlyExitError: string | null = null;
  const proc = spawn(process.execPath, [serverEntry, "--prod"], {
    cwd: appRoot,
    env: childEnv,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  serverProcess = proc;

  proc.stdout?.on("data", (chunk: Buffer) => {
    const text = chunk.toString("utf8").trim();
    if (text) logger.info("Server", text);
  });
  proc.stderr?.on("data", (chunk: Buffer) => {
    const text = chunk.toString("utf8").trim();
    if (text) {
      logger.error("Server", text);
      earlyExitError = sanitizeLogText(text).slice(0, 320);
    }
  });
  proc.on("exit", (code, signal) => {
    serverProcess = null;
    if (intentionalServerStop || isQuitting) {
      serverStatus = "stopped";
      logger.info("Server", `Local server stopped cleanly (code=${code})`);
      return;
    }
    serverStatus = "error";
    serverLastError =
      earlyExitError ||
      `Local Print Easy server stopped unexpectedly (code=${code}, signal=${signal}).`;
    logger.error("Server", serverLastError);
    if (mainWindow && !mainWindow.isDestroyed()) {
      loadStartupErrorView(serverLastError);
    }
  });

  // Poll /api/health until ready (up to 30 seconds)
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (!serverProcess) {
      serverStatus = "error";
      const errMsg =
        earlyExitError ||
        serverLastError ||
        "Local server process terminated before becoming ready.";
      serverLastError = errMsg;
      return { ready: false, error: errMsg };
    }

    const health = await probeHealth(healthUrl, 1200);
    if (health.ok) {
      serverStatus = "running";
      logger.info(
        "Server",
        `Server ready on port ${activePort} (database=${health.database || "unknown"})`
      );
      return { ready: true, databaseStatus: health.database };
    }
    await new Promise((r) => setTimeout(r, 300));
  }

  serverStatus = "error";
  serverLastError = `Timed out waiting for local server on port ${activePort}.`;
  logger.error("Server", serverLastError);
  return { ready: false, error: serverLastError };
}

async function testMongoConnectionViaNode(
  mongoUri: string,
  dbName: string
): Promise<{ ok: boolean; message: string }> {
  let cleanUri: string;
  try {
    cleanUri = validateMongoUriFormat(mongoUri);
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : "Invalid MongoDB URI.",
    };
  }

  const appRoot = app.getAppPath();
  const script = `
    const mongoose = require("mongoose");
    mongoose.connect(process.env.__PE_TEST_URI__, {
      dbName: process.env.__PE_TEST_DB__ || "print_easy",
      serverSelectionTimeoutMS: 7000,
      connectTimeoutMS: 7000,
    }).then(async () => {
      await mongoose.connection.db.admin().ping();
      await mongoose.disconnect();
      process.exit(0);
    }).catch((e) => {
      console.error(e && e.message ? e.message : String(e));
      process.exit(1);
    });
  `;

  return new Promise((resolve) => {
    execFile(
      process.execPath,
      ["-e", script],
      {
        cwd: appRoot,
        env: {
          ...process.env,
          ELECTRON_RUN_AS_NODE: "1",
          __PE_TEST_URI__: cleanUri,
          __PE_TEST_DB__: (dbName || "print_easy").trim(),
        },
        timeout: 10_000,
        windowsHide: true,
      },
      (err, _stdout, stderr) => {
        if (!err) {
          logger.info("MongoDB", "Connection test succeeded cleanly.");
          resolve({
            ok: true,
            message: "Successfully connected and pinged MongoDB Atlas!",
          });
          return;
        }
        const rawErr = stderr?.trim() || err.message || "Connection failed.";
        const cleanMsg = sanitizeLogText(rawErr);
        logger.warn("MongoDB", `Connection test failed: ${cleanMsg}`);
        resolve({
          ok: false,
          message: `MongoDB connection failed: ${cleanMsg}`,
        });
      }
    );
  });
}

function loadStartupErrorView(errorMessage: string) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const escaped = errorMessage
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  const logsPath = configStore.paths.logsDir
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;");

  const html = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<title>Print Easy Desktop — Startup Issue</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; background: #f8fafc; color: #0f172a; margin: 0; display: flex; min-height: 100vh; align-items: center; justify-content: center; padding: 24px; }
  .card { max-width: 560px; width: 100%; background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 28px; box-shadow: 0 10px 30px rgba(0,0,0,0.06); }
  h1 { margin: 0 0 8px; font-size: 20px; color: #065f46; }
  p { margin: 8px 0; font-size: 13px; color: #475569; line-height: 1.5; }
  .err { background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; padding: 12px; border-radius: 8px; font-family: monospace; font-size: 12px; margin: 14px 0; word-break: break-word; }
  .actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 18px; }
  button { padding: 9px 14px; border-radius: 8px; border: 1px solid #cbd5e1; background: #fff; font-size: 13px; font-weight: 600; cursor: pointer; }
  button.primary { background: #16a34a; color: #fff; border-color: #16a34a; }
</style>
</head>
<body>
  <div class="card">
    <h1>Print Easy Desktop Could Not Start Server</h1>
    <p>Instead of showing a blank window, Print Easy captured the startup diagnostic below:</p>
    <div class="err">${escaped}</div>
    <p>Logs directory: <code>${logsPath}</code></p>
    <div class="actions">
      <button class="primary" onclick="retry()">Retry Startup</button>
      <button onclick="openLogs()">Open Logs Folder</button>
    </div>
  </div>
  <script>
    async function retry() {
      if (window.electronAPI && window.electronAPI.restartLocalServer) {
        const res = await window.electronAPI.restartLocalServer();
        if (res && res.ok) location.replace("http://localhost:${activePort}/desktop/system");
        else if (res && res.message) alert(res.message);
      } else {
        location.reload();
      }
    }
    function openLogs() {
      if (window.electronAPI && window.electronAPI.openLogsFolder) {
        window.electronAPI.openLogsFolder();
      }
    }
  </script>
</body>
</html>`;
  mainWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
}

function buildPdfRenderHtml(
  pdfBase64: string,
  pdfMjsUrl: string,
  workerMjsUrl: string,
  opts: {
    paperSize: SupportedPaperSize;
    orientation: PrintOrientation;
    scaling: PrintScaling;
    margins: PrintMarginsPayload;
    marginsPreAppliedInPdf: boolean;
  }
): string {
  const effectiveMargins = opts.marginsPreAppliedInPdf
    ? { topMm: 0, rightMm: 0, bottomMm: 0, leftMm: 0 }
    : opts.margins;

  const pageSizeCss = `${opts.paperSize} ${opts.orientation}`;
  const marginCss = `${effectiveMargins.topMm}mm ${effectiveMargins.rightMm}mm ${effectiveMargins.bottomMm}mm ${effectiveMargins.leftMm}mm`;

  const canvasCss =
    opts.scaling === "fill"
      ? "width: 100vw; height: 100vh; object-fit: cover;"
      : opts.scaling === "actual"
      ? "width: auto; height: auto; max-width: none; max-height: none;"
      : "max-width: 100%; max-height: 100vh; width: auto; height: auto; object-fit: contain;";

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<style>
  @page { size: ${pageSizeCss}; margin: ${marginCss}; }
  html, body { margin: 0; padding: 0; background: #fff; }
  .page-wrap {
    width: 100%;
    height: 100vh;
    page-break-after: always;
    break-after: page;
    display: flex;
    justify-content: center;
    align-items: center;
    overflow: hidden;
  }
  .page-wrap:last-child {
    page-break-after: auto;
    break-after: auto;
  }
  canvas { display: block; ${canvasCss} }
</style>
</head>
<body>
<div id="pages"></div>
<script type="module">
  import * as pdfjsLib from ${JSON.stringify(pdfMjsUrl)};
  pdfjsLib.GlobalWorkerOptions.workerSrc = ${JSON.stringify(workerMjsUrl)};

  window.__PRINT_EASY_RENDER_STATE__ = "rendering";
  window.__PRINT_EASY_RENDER_ERROR__ = "";

  try {
    const raw = atob(${JSON.stringify(pdfBase64)});
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);

    const pdf = await pdfjsLib.getDocument({ data: bytes }).promise;
    const container = document.getElementById("pages");

    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      const viewport = page.getViewport({ scale: 2.0 });
      const wrap = document.createElement("div");
      wrap.className = "page-wrap";
      const canvas = document.createElement("canvas");
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      if (${JSON.stringify(opts.scaling)} === "actual") {
        const ptViewport = page.getViewport({ scale: 96 / 72 });
        canvas.style.width = Math.round(ptViewport.width) + "px";
        canvas.style.height = Math.round(ptViewport.height) + "px";
      }
      const ctx = canvas.getContext("2d");
      await page.render({ canvasContext: ctx, viewport }).promise;
      wrap.appendChild(canvas);
      container.appendChild(wrap);
    }

    window.__PRINT_EASY_RENDER_STATE__ = "ready";
  } catch (err) {
    window.__PRINT_EASY_RENDER_ERROR__ = err && err.message ? err.message : String(err);
    window.__PRINT_EASY_RENDER_STATE__ = "error";
  }
</script>
</body>
</html>`;
}

async function waitForPdfRender(
  win: BrowserWindow,
  timeoutMs = 20000
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const state = (await win.webContents.executeJavaScript(
      `({ state: window.__PRINT_EASY_RENDER_STATE__, error: window.__PRINT_EASY_RENDER_ERROR__ })`
    )) as { state?: string; error?: string };

    if (state?.state === "ready") return;
    if (state?.state === "error") {
      throw new Error(state.error || "PDF rendering failed in Electron.");
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("Timed out while rendering PDF pages for printing.");
}

async function createAndLoadMainWindow() {
  const iconCandidate = path.join(resolveUnpackedRoot(), "build", "icon.png");
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 1024,
    minHeight: 700,
    title: "Print Easy",
    backgroundColor: "#f8fafc",
    ...(fsSync.existsSync(iconCandidate) ? { icon: iconCandidate } : {}),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.setMenuBarVisibility(false);

  // Security guard: disallow arbitrary popup Electron windows and untrusted cross-origin navigation
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const targetOrigin = new URL(getTargetUrl()).origin;
      const parsed = new URL(url);
      if (parsed.origin === targetOrigin) {
        return { action: "allow" };
      }
      if (parsed.protocol === "https:") {
        shell.openExternal(url).catch(() => {});
      }
    } catch {
      // deny malformed URL
    }
    return { action: "deny" };
  });

  mainWindow.webContents.on("will-navigate", (event, url) => {
    try {
      if (url.startsWith("data:text/html")) return;
      const targetOrigin = new URL(getTargetUrl()).origin;
      const parsed = new URL(url);
      if (parsed.origin !== targetOrigin) {
        event.preventDefault();
        logger.warn("Security", `Blocked external navigation to ${parsed.origin}`);
      }
    } catch {
      event.preventDefault();
    }
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  const startup = await startBundledServerIfNeeded();
  if (!startup.ready) {
    loadStartupErrorView(
      startup.error || "Unable to launch local Print Easy server."
    );
    return;
  }

  // First-launch UX: open setup screen automatically when MongoDB isn't configured yet
  const targetPath =
    startup.databaseStatus === "not_configured" ? "/desktop/system" : "/";
  try {
    await mainWindow.loadURL(`${getTargetUrl()}${targetPath}`);
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Failed to load application URL.";
    logger.error("Window", msg);
    loadStartupErrorView(msg);
  }
}

ipcMain.handle("app:get-info", () => {
  return {
    appName: app.getName(),
    version: app.getVersion(),
    platform: process.platform,
    localIps: getLocalIPv4Addresses(),
    isPackaged: app.isPackaged,
  };
});

ipcMain.handle("config:get-status", async () => {
  const status = await configStore.getSanitizedStatus(process.env.MONGODB_URI);
  return {
    ...status,
    isPackaged: app.isPackaged,
  };
});

ipcMain.handle("config:test-mongo", async (_event, rawInput: unknown) => {
  const obj =
    rawInput && typeof rawInput === "object"
      ? (rawInput as Record<string, unknown>)
      : {};
  const mongoUri = typeof obj.mongoUri === "string" ? obj.mongoUri.trim() : "";
  const dbName =
    typeof obj.dbName === "string" && obj.dbName.trim()
      ? obj.dbName.trim()
      : "print_easy";

  if (!mongoUri) {
    // Allow re-testing already stored DPAPI secret without revealing it to renderer
    const existing = await configStore.loadSecrets().catch(() => ({
      mongoUri: "",
      jwtSecret: "",
    }));
    const fallbackUri =
      existing.mongoUri || process.env.MONGODB_URI?.trim() || "";
    if (!fallbackUri) {
      return { ok: false, message: "Please enter a MongoDB connection URI." };
    }
    return testMongoConnectionViaNode(fallbackUri, dbName);
  }

  return testMongoConnectionViaNode(mongoUri, dbName);
});

ipcMain.handle("config:save", async (_event, rawInput: unknown) => {
  const obj =
    rawInput && typeof rawInput === "object"
      ? (rawInput as Record<string, unknown>)
      : {};
  const rawMongoUri =
    typeof obj.mongoUri === "string" ? obj.mongoUri.trim() : "";
  const dbName =
    typeof obj.dbName === "string" && obj.dbName.trim()
      ? obj.dbName.trim()
      : "print_easy";
  const appUrl = typeof obj.appUrl === "string" ? obj.appUrl.trim() : "";
  const sofficePath =
    typeof obj.sofficePath === "string" ? obj.sofficePath.trim() : "";
  const requestedPort =
    typeof obj.port === "number" &&
    Number.isInteger(obj.port) &&
    obj.port >= 1024 &&
    obj.port <= 65535
      ? obj.port
      : 3000;

  if (rawMongoUri) {
    try {
      validateMongoUriFormat(rawMongoUri);
    } catch (err) {
      const status = await configStore.getSanitizedStatus(
        process.env.MONGODB_URI
      );
      return {
        ok: false,
        message: err instanceof Error ? err.message : "Invalid MongoDB URI.",
        status: { ...status, isPackaged: app.isPackaged },
        restarted: false,
      };
    }

    const ping = await testMongoConnectionViaNode(rawMongoUri, dbName);
    if (!ping.ok) {
      const status = await configStore.getSanitizedStatus(
        process.env.MONGODB_URI
      );
      return {
        ok: false,
        message: ping.message,
        status: { ...status, isPackaged: app.isPackaged },
        restarted: false,
      };
    }
    await configStore.saveSecrets({ mongoUri: rawMongoUri });
    process.env.MONGODB_URI = rawMongoUri;
  }

  await configStore.savePublicSettings({
    dbName,
    port: requestedPort,
    appUrl,
    sofficePath,
  });

  if (sofficePath) {
    process.env.SOFFICE_PATH = sofficePath;
  } else {
    delete process.env.SOFFICE_PATH;
  }

  logger.info(
    "Config",
    `Updated configuration safely (dbName=${dbName}, port=${requestedPort}, mongoUpdated=${Boolean(
      rawMongoUri
    )})`
  );

  let restarted = false;
  if (app.isPackaged || process.env.PRINT_EASY_USE_BUNDLED_SERVER === "1") {
    const res = await startBundledServerIfNeeded();
    restarted = res.ready;
  }

  const nextStatus = await configStore.getSanitizedStatus(
    process.env.MONGODB_URI
  );
  return {
    ok: true,
    message: restarted
      ? "Encrypted configuration saved and local server restarted cleanly."
      : "Configuration saved securely. If running via external dev server, restart dev server to reload MONGODB_URI.",
    status: { ...nextStatus, isPackaged: app.isPackaged },
    restarted,
  };
});

ipcMain.handle("dialog:browse-soffice", async () => {
  const result = await dialog.showOpenDialog(mainWindow || undefined!, {
    title: "Select LibreOffice soffice.exe",
    properties: ["openFile"],
    filters:
      process.platform === "win32"
        ? [{ name: "Executable", extensions: ["exe"] }]
        : undefined,
  });
  if (result.canceled || result.filePaths.length === 0) {
    return { canceled: true };
  }
  return { canceled: false, filePath: result.filePaths[0] };
});

ipcMain.handle("diagnostics:get", async () => {
  const settings = await configStore.loadPublicSettings();
  const [recentLogs, docxStatus] = await Promise.all([
    logger.readRecentLines(120),
    Promise.resolve(detectLibreOfficeOnSystem(settings.sofficePath)),
  ]);
  return {
    appName: app.getName(),
    version: app.getVersion(),
    platform: process.platform,
    isPackaged: app.isPackaged,
    serverStatus,
    serverUrl: getTargetUrl(),
    serverLastError,
    logsDir: configStore.paths.logsDir,
    dataDir: configStore.paths.dataDir,
    recentLogs,
    docxConverter: docxStatus,
  };
});

ipcMain.handle("diagnostics:open-logs", async () => {
  await fs.mkdir(configStore.paths.logsDir, { recursive: true }).catch(() => {});
  await shell.openPath(configStore.paths.logsDir);
  return { ok: true };
});

ipcMain.handle("app:restart-server", async () => {
  const res = await startBundledServerIfNeeded();
  return {
    ok: res.ready,
    message: res.ready
      ? "Local Print Easy server restarted and healthy."
      : res.error || "Failed to restart local server.",
  };
});

ipcMain.handle("printer:list", async () => {
  if (!mainWindow) return [];
  try {
    const [electronPrinters, spoolerQuery, capQuery] = await Promise.all([
      mainWindow.webContents.getPrintersAsync(),
      queryWindowsSpoolerPrinters(),
      queryWindowsPrinterCapabilities(),
    ]);

    logger.info(
      "Printers",
      `Discovered ${electronPrinters.length} printer(s) (spooler=${spoolerQuery.supported}, capabilities=${capQuery.supported})`
    );

    return electronPrinters.map((p) => {
      const spool = spoolerQuery.printers.get(p.name.toLowerCase());
      const caps =
        capQuery.capabilities.get(p.name.toLowerCase()) ||
        mapRawCapabilities(null);
      const opts = (p.options || {}) as unknown as Record<string, unknown>;
      const availability = spool
        ? evaluatePrinterAvailability(p.name, spool)
        : {
            available: true,
            statusText:
              typeof opts["printer-state"] === "string"
                ? opts["printer-state"]
                : mapWin32PrinterStatus(undefined),
          };

      return {
        name: p.name,
        displayName: p.displayName || p.name,
        description: p.description || spool?.DriverName || "",
        statusText: availability.statusText,
        isDefault: Boolean(spool?.Default),
        isAvailable: availability.available,
        driverName: spool?.DriverName,
        portName: spool?.PortName,
        options: opts,
        capabilities: caps,
      };
    });
  } catch (err) {
    logger.error(
      "Printers",
      `Printer discovery failed: ${err instanceof Error ? err.message : String(err)}`
    );
    throw err;
  }
});

ipcMain.handle("printer:print", async (_event, rawPayload: unknown) => {
  if (!mainWindow) {
    return {
      success: false,
      outcome: "failed",
      spoolerJobId: null,
      spoolerStatusText: "Window Unavailable",
      submittedAt: null,
      errorCode: "ELECTRON_UNAVAILABLE",
      error: "Desktop window is not active.",
    };
  }

  let payload: ValidatedPrintPayload;
  try {
    payload = validatePrintPayload(rawPayload);
  } catch (err) {
    return {
      success: false,
      outcome: "failed",
      spoolerJobId: null,
      spoolerStatusText: "Invalid Request",
      submittedAt: null,
      errorCode: "INVALID_PRINT_JOB",
      error: err instanceof Error ? err.message : "Invalid print request.",
    };
  }

  if (activePrintLocks.has(payload.jobId)) {
    return {
      success: false,
      outcome: "failed",
      spoolerJobId: null,
      spoolerStatusText: "Locked",
      submittedAt: null,
      errorCode: "DUPLICATE_IN_PROGRESS",
      error: "This print job is already executing.",
    };
  }
  activePrintLocks.add(payload.jobId);

  let tempHtmlPath: string | null = null;
  let printWindow: BrowserWindow | null = null;

  try {
    const [electronPrinters, spoolerQuery, capQuery] = await Promise.all([
      mainWindow.webContents.getPrintersAsync(),
      queryWindowsSpoolerPrinters(),
      queryWindowsPrinterCapabilities(),
    ]);

    const matchedElectronPrinter = electronPrinters.find(
      (p) => p.name === payload.printerName
    );
    const spoolPrinter = spoolerQuery.printers.get(
      payload.printerName.toLowerCase()
    );

    if (!matchedElectronPrinter && !spoolPrinter) {
      logger.warn(
        "Print",
        `Job ${payload.jobId} rejected: printer "${payload.printerName}" not found`
      );
      return {
        success: false,
        outcome: "failed",
        spoolerJobId: null,
        spoolerStatusText: "Not Found",
        submittedAt: null,
        errorCode: "PRINTER_NOT_FOUND",
        error: `Printer "${payload.printerName}" is not installed on Windows.`,
      };
    }

    if (spoolerQuery.supported) {
      const avail = evaluatePrinterAvailability(payload.printerName, spoolPrinter);
      if (!avail.available) {
        logger.warn(
          "Print",
          `Job ${payload.jobId} blocked by printer availability (${avail.errorCode}): ${avail.errorMessage}`
        );
        return {
          success: false,
          outcome: "failed",
          spoolerJobId: null,
          spoolerStatusText: avail.statusText,
          submittedAt: null,
          errorCode: avail.errorCode,
          error: avail.errorMessage,
        };
      }
    }

    const caps = capQuery.capabilities.get(payload.printerName.toLowerCase());
    if (caps?.capabilitiesKnown) {
      if (payload.color && caps.supportsColor === false) {
        return {
          success: false,
          outcome: "failed",
          spoolerJobId: null,
          spoolerStatusText: "Unsupported Color Mode",
          submittedAt: null,
          errorCode: "UNSUPPORTED_COLOR",
          error: `Printer "${payload.printerName}" does not support colour printing.`,
        };
      }
      if (payload.duplexMode === "longEdge" && caps.supportsDuplexLong === false) {
        return {
          success: false,
          outcome: "failed",
          spoolerJobId: null,
          spoolerStatusText: "Unsupported Duplex",
          submittedAt: null,
          errorCode: "UNSUPPORTED_DUPLEX",
          error: `Printer "${payload.printerName}" does not support double-sided (long-edge) printing.`,
        };
      }
      if (payload.duplexMode === "shortEdge" && caps.supportsDuplexShort === false) {
        return {
          success: false,
          outcome: "failed",
          spoolerJobId: null,
          spoolerStatusText: "Unsupported Duplex",
          submittedAt: null,
          errorCode: "UNSUPPORTED_DUPLEX",
          error: `Printer "${payload.printerName}" does not support double-sided (short-edge) printing.`,
        };
      }
      if (
        caps.supportedPaperSizes.length > 0 &&
        !caps.supportedPaperSizes.includes(payload.paperSize)
      ) {
        return {
          success: false,
          outcome: "failed",
          spoolerJobId: null,
          spoolerStatusText: "Unsupported Paper Size",
          submittedAt: null,
          errorCode: "UNSUPPORTED_PAPER_SIZE",
          error: `Printer "${payload.printerName}" does not support ${payload.paperSize} paper.`,
        };
      }
      if (payload.margins.preset === "none" && caps.supportsBorderless === false) {
        return {
          success: false,
          outcome: "failed",
          spoolerJobId: null,
          spoolerStatusText: "Unsupported Borderless",
          submittedAt: null,
          errorCode: "UNSUPPORTED_BORDERLESS",
          error: `Printer "${payload.printerName}" does not support borderless (no-margins) printing.`,
        };
      }
    }

    const beforeJobs = await queryWindowsPrintJobs(payload.printerName);
    const beforeJobIds = new Set(beforeJobs.jobs.map((j) => j.Id));

    const fullUrl = `${getTargetUrl()}${payload.fileUrl}`;
    const docRes = await mainWindow.webContents.session.fetch(fullUrl);
    if (!docRes.ok) {
      logger.error(
        "Print",
        `Job ${payload.jobId} document download failed (HTTP ${docRes.status})`
      );
      return {
        success: false,
        outcome: "failed",
        spoolerJobId: null,
        spoolerStatusText: "Download Failed",
        submittedAt: null,
        errorCode: "PDF_DOWNLOAD_FAILED",
        error: `Failed to retrieve document from server (HTTP ${docRes.status}).`,
      };
    }

    const pdfBuf = Buffer.from(await docRes.arrayBuffer());
    if (
      pdfBuf.length < 5 ||
      !pdfBuf.subarray(0, 1024).toString("latin1").includes("%PDF-")
    ) {
      return {
        success: false,
        outcome: "failed",
        spoolerJobId: null,
        spoolerStatusText: "Invalid PDF",
        submittedAt: null,
        errorCode: "INVALID_PDF",
        error: "Retrieved file is not a valid printable PDF document.",
      };
    }

    if (payload.expectedPdfHash) {
      const actualHash = crypto
        .createHash("sha256")
        .update(pdfBuf)
        .digest("hex")
        .toLowerCase();
      if (actualHash !== payload.expectedPdfHash) {
        return {
          success: false,
          outcome: "failed",
          spoolerJobId: null,
          spoolerStatusText: "Document Integrity Mismatch",
          submittedAt: null,
          errorCode: "DOCUMENT_HASH_MISMATCH",
          error:
            "Normalized PDF hash mismatch detected. Print aborted to prevent printing a modified document.",
        };
      }
    }

    const { pdfMjsUrl, workerMjsUrl } = resolvePdfJsPaths();
    const html = buildPdfRenderHtml(
      pdfBuf.toString("base64"),
      pdfMjsUrl,
      workerMjsUrl,
      {
        paperSize: payload.paperSize,
        orientation: payload.orientation,
        scaling: payload.scaling,
        margins: payload.margins,
        marginsPreAppliedInPdf: payload.marginsPreAppliedInPdf,
      }
    );
    tempHtmlPath = path.join(
      app.getPath("temp"),
      `print-easy-${crypto.randomUUID()}.html`
    );
    await fs.writeFile(tempHtmlPath, html, "utf8");

    printWindow = new BrowserWindow({
      show: false,
      width: payload.landscape ? 1123 : 794,
      height: payload.landscape ? 794 : 1123,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    await printWindow.loadFile(tempHtmlPath);
    await waitForPdfRender(printWindow);

    const printResult = await new Promise<{
      submittedOk: boolean;
      failureReason?: string;
    }>((resolve) => {
      printWindow!.webContents.print(
        {
          silent: true,
          printBackground: true,
          deviceName: payload.printerName,
          copies: payload.copies,
          color: payload.color,
          duplexMode: payload.duplexMode,
          pageSize: payload.paperSize,
          landscape: payload.landscape,
          ...(payload.pageRanges ? { pageRanges: payload.pageRanges } : {}),
          margins: { marginType: "none" },
        },
        (success, failureReason) => {
          resolve({ submittedOk: success, failureReason });
        }
      );
    });

    const submittedAt = printResult.submittedOk
      ? new Date().toISOString()
      : null;

    if (!printResult.submittedOk) {
      logger.error(
        "Print",
        `Job ${payload.jobId} webContents.print failed: ${printResult.failureReason || "Unknown"}`
      );
      return {
        success: false,
        outcome: "failed",
        spoolerJobId: null,
        spoolerStatusText: "Submission Failed",
        submittedAt: null,
        errorCode: "PRINT_SUBMISSION_FAILED",
        error:
          printResult.failureReason || "Windows print submission failed.",
      };
    }

    const snapshots: Array<{
      jobs: WindowsSpoolerPrintJob[];
      printer: ReturnType<typeof evaluatePrinterAvailability>;
    }> = [];
    let spoolerSupported = beforeJobs.supported;

    for (let i = 0; i < 6; i++) {
      await new Promise((r) => setTimeout(r, 450));
      const [jobsSnap, printersSnap] = await Promise.all([
        queryWindowsPrintJobs(payload.printerName),
        queryWindowsSpoolerPrinters(),
      ]);
      spoolerSupported = spoolerSupported && jobsSnap.supported;
      const pInfo = printersSnap.printers.get(
        payload.printerName.toLowerCase()
      );
      const pAvail = printersSnap.supported
        ? evaluatePrinterAvailability(payload.printerName, pInfo)
        : {
            available: true,
            statusText: "Unknown",
            errorCode: "",
            errorMessage: "",
          };

      snapshots.push({ jobs: jobsSnap.jobs, printer: pAvail });
      if (!pAvail.available) break;
    }

    const verification = evaluateSpoolerVerification({
      printerName: payload.printerName,
      submissionSucceeded: true,
      beforeJobIds,
      snapshots,
      spoolerQuerySupported: spoolerSupported,
    });

    logger.info(
      "Print",
      `Job ${payload.jobId} finished with outcome=${verification.outcome}, spoolerJobId=${verification.spoolerJobId}`
    );

    return {
      success: verification.outcome === "completed",
      outcome: verification.outcome,
      spoolerJobId: verification.spoolerJobId,
      spoolerStatusText: verification.spoolerStatusText,
      submittedAt,
      errorCode: verification.errorCode || undefined,
      error: verification.errorMessage || undefined,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : "Print execution failed.";
    logger.error("Print", `Job ${payload.jobId} exception: ${errMsg}`);
    return {
      success: false,
      outcome: "failed",
      spoolerJobId: null,
      spoolerStatusText: "Execution Error",
      submittedAt: null,
      errorCode: "PRINT_EXECUTION_ERROR",
      error: errMsg,
    };
  } finally {
    activePrintLocks.delete(payload.jobId);
    if (printWindow && !printWindow.isDestroyed()) {
      printWindow.destroy();
    }
    if (tempHtmlPath) {
      await fs.unlink(tempHtmlPath).catch(() => {});
    }
  }
});

ipcMain.handle("poster:print", async () => {
  if (!mainWindow) {
    return { success: false, error: "Main window is not active." };
  }
  return new Promise<{ success: boolean; error?: string }>((resolve) => {
    mainWindow!.webContents.print(
      {
        silent: false,
        printBackground: true,
      },
      (success, failureReason) => {
        if (success) {
          resolve({ success: true });
        } else {
          resolve({
            success: false,
            error: failureReason || "Print cancelled or failed.",
          });
        }
      }
    );
  });
});

ipcMain.handle(
  "app:notify",
  (_event, payload: { title: string; body: string }) => {
    if (Notification.isSupported()) {
      new Notification({
        title: payload.title,
        body: payload.body,
      }).show();
    }
  }
);

app.whenReady().then(async () => {
  initServices();
  logger.info(
    "App",
    `Print Easy starting (version=${app.getVersion()}, packaged=${app.isPackaged})`
  );
  await createAndLoadMainWindow();

  app.on("activate", async () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      await createAndLoadMainWindow();
    }
  });
});

app.on("before-quit", async (event) => {
  if (serverProcess && !isQuitting) {
    event.preventDefault();
    isQuitting = true;
    await stopBundledServer();
    app.quit();
  } else {
    isQuitting = true;
  }
});

app.on("window-all-closed", async () => {
  if (process.platform !== "darwin") {
    isQuitting = true;
    await stopBundledServer();
    app.quit();
  }
});
