import type {
  PaperSize,
  PrintMargins,
  PrintOrientation,
  PrintScaling,
  PrinterCapabilities,
} from "./domain";

export interface WindowsPrinterInfo {
  name: string;
  displayName: string;
  description: string;
  statusText: string;
  isDefault: boolean;
  isAvailable: boolean;
  driverName?: string;
  portName?: string;
  options: Record<string, unknown>;
  capabilities: PrinterCapabilities;
}

export interface PrintJobRequest {
  jobId: string;
  printerName: string;
  fileUrl: string; // Must be relative authenticated route: /api/owner/files/<fileId>
  fileName: string;
  expectedPdfHash?: string;
  copies: number;
  color: boolean;
  duplexMode: "simplex" | "longEdge" | "shortEdge";
  paperSize?: PaperSize;
  orientation?: PrintOrientation;
  landscape?: boolean;
  scaling?: PrintScaling;
  margins?: PrintMargins;
  marginsPreAppliedInPdf?: boolean;
  pageRanges?: Array<{ from: number; to: number }>;
}

export interface PrintJobResult {
  success: boolean;
  outcome: "completed" | "uncertain" | "failed";
  spoolerJobId: number | null;
  spoolerStatusText: string;
  submittedAt: string | null;
  errorCode?: string;
  error?: string;
}

export interface DesktopConfigStatus {
  configured: boolean;
  dbName: string;
  maskedUri: string;
  port: number;
  appUrl: string;
  sofficePath: string;
  encryptedWithDpapi: boolean;
  configCorrupted?: boolean;
  configError?: string | null;
  dataDir: string;
  uploadsDir: string;
  convertedDir: string;
  logsDir: string;
  isPackaged: boolean;
}

export interface DesktopDocxStatus {
  available: boolean;
  engine: "libreoffice" | null;
  executablePath: string | null;
  installInstructions: string;
}

export interface DesktopDiagnostics {
  appName: string;
  version: string;
  platform: string;
  isPackaged: boolean;
  serverStatus: "external" | "running" | "stopped" | "error";
  serverUrl: string;
  serverLastError: string | null;
  logsDir: string;
  dataDir: string;
  recentLogs: string[];
  docxConverter: DesktopDocxStatus;
}

export interface ElectronAPI {
  isElectron: boolean;
  getAppInfo: () => Promise<{
    appName: string;
    version: string;
    platform: string;
    localIps: string[];
    isPackaged?: boolean;
  }>;
  getPrinters: () => Promise<WindowsPrinterInfo[]>;
  printDocument: (job: PrintJobRequest) => Promise<PrintJobResult>;
  printPoster: () => Promise<{ success: boolean; error?: string }>;
  showNotification: (title: string, body: string) => Promise<void>;
  getConfigStatus: () => Promise<DesktopConfigStatus>;
  testMongoConnection: (input: {
    mongoUri: string;
    dbName: string;
  }) => Promise<{ ok: boolean; message: string }>;
  saveDesktopConfig: (input: {
    mongoUri?: string;
    dbName: string;
    appUrl: string;
    sofficePath: string;
    port?: number;
  }) => Promise<{
    ok: boolean;
    message: string;
    status: DesktopConfigStatus;
    restarted: boolean;
  }>;
  browseSofficeExecutable: () => Promise<{ canceled: boolean; filePath?: string }>;
  getDiagnostics: () => Promise<DesktopDiagnostics>;
  openLogsFolder: () => Promise<{ ok: boolean }>;
  restartLocalServer: () => Promise<{ ok: boolean; message: string }>;
}

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
  }
}
