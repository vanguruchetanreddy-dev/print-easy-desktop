import { execFile } from "child_process";
import { promisify } from "util";

const execFileAsync = promisify(execFile);

export interface WindowsSpoolerPrinter {
  Name?: string;
  PrinterStatus?: number | string;
  WorkOffline?: boolean;
  Default?: boolean;
  DriverName?: string;
  PortName?: string;
}

export interface WindowsSpoolerPrintJob {
  Id: number;
  DocumentName?: string;
  JobStatus?: string;
  PagesPrinted?: number;
  TotalPages?: number;
}

export interface PrinterAvailabilityResult {
  available: boolean;
  statusText: string;
  errorCode: string;
  errorMessage: string;
}

export interface PrinterCapabilitiesSnapshot {
  capabilitiesKnown: boolean;
  supportedPaperSizes: Array<"A4" | "A3" | "A5" | "Letter" | "Legal">;
  rawPaperSizes: string[];
  supportsColor: boolean | null;
  supportsDuplexLong: boolean | null;
  supportsDuplexShort: boolean | null;
  supportsBorderless: boolean | null;
  maxCopyCount: number | null;
}

export interface SpoolerVerificationResult {
  outcome: "completed" | "uncertain" | "failed";
  spoolerJobId: number | null;
  spoolerStatusText: string;
  errorCode: string;
  errorMessage: string;
}

export function mapWin32PrinterStatus(
  status: number | string | undefined,
  workOffline?: boolean
): string {
  if (workOffline === true) return "Offline";
  if (typeof status === "string" && status.trim()) return status.trim();
  switch (status) {
    case 0:
      return "Ready";
    case 1:
      return "Paused";
    case 2:
      return "Error";
    case 3:
      return "Pending Deletion";
    case 4:
      return "Paper Jam";
    case 5:
      return "Paper Out";
    case 6:
      return "Manual Feed";
    case 7:
      return "Paper Problem";
    case 8:
      return "Offline";
    case 9:
      return "Busy";
    case 10:
      return "Printing";
    default:
      return "Available";
  }
}

export function evaluatePrinterAvailability(
  printerName: string,
  spoolerPrinter?: WindowsSpoolerPrinter | null
): PrinterAvailabilityResult {
  if (!spoolerPrinter) {
    return {
      available: false,
      statusText: "Not Found",
      errorCode: "PRINTER_NOT_FOUND",
      errorMessage: `Printer "${printerName}" was not found on Windows.`,
    };
  }

  const statusText = mapWin32PrinterStatus(
    spoolerPrinter.PrinterStatus,
    spoolerPrinter.WorkOffline
  );
  const lower = statusText.toLowerCase();

  if (spoolerPrinter.WorkOffline === true || lower.includes("offline")) {
    return {
      available: false,
      statusText: "Offline",
      errorCode: "PRINTER_OFFLINE",
      errorMessage: `Printer "${printerName}" is offline or disconnected.`,
    };
  }

  if (lower.includes("paper out") || lower.includes("paperout")) {
    return {
      available: false,
      statusText,
      errorCode: "PAPER_OUT",
      errorMessage: `Printer "${printerName}" is out of paper.`,
    };
  }

  if (lower.includes("jam")) {
    return {
      available: false,
      statusText,
      errorCode: "PAPER_JAM",
      errorMessage: `Printer "${printerName}" has a paper jam.`,
    };
  }

  if (lower.includes("paused")) {
    return {
      available: false,
      statusText,
      errorCode: "PRINTER_PAUSED",
      errorMessage: `Printer "${printerName}" is paused in Windows.`,
    };
  }

  if (
    lower.includes("error") ||
    lower.includes("paper problem") ||
    lower.includes("pending deletion")
  ) {
    return {
      available: false,
      statusText,
      errorCode: "PRINTER_ERROR",
      errorMessage: `Printer "${printerName}" reported status: ${statusText}.`,
    };
  }

  return {
    available: true,
    statusText,
    errorCode: "",
    errorMessage: "",
  };
}

export function detectSpoolerJobFault(
  jobStatusRaw: string | undefined
): { fault: boolean; errorCode: string; errorMessage: string } {
  const status = (jobStatusRaw || "").toLowerCase();
  if (!status) return { fault: false, errorCode: "", errorMessage: "" };

  if (status.includes("paperout") || status.includes("paper out")) {
    return {
      fault: true,
      errorCode: "PAPER_OUT",
      errorMessage: `Spooler reported paper out (${jobStatusRaw}).`,
    };
  }
  if (status.includes("offline")) {
    return {
      fault: true,
      errorCode: "PRINTER_OFFLINE",
      errorMessage: `Spooler reported printer offline (${jobStatusRaw}).`,
    };
  }
  if (status.includes("error") || status.includes("blocked")) {
    return {
      fault: true,
      errorCode: "SPOOLER_ERROR",
      errorMessage: `Windows print spooler error (${jobStatusRaw}).`,
    };
  }
  if (status.includes("userintervention")) {
    return {
      fault: true,
      errorCode: "USER_INTERVENTION",
      errorMessage: `Printer requires user intervention (${jobStatusRaw}).`,
    };
  }
  return { fault: false, errorCode: "", errorMessage: "" };
}

export function evaluateSpoolerVerification(params: {
  printerName: string;
  submissionSucceeded: boolean;
  submissionError?: string;
  beforeJobIds: Set<number>;
  snapshots: Array<{
    jobs: WindowsSpoolerPrintJob[];
    printer: PrinterAvailabilityResult;
  }>;
  spoolerQuerySupported: boolean;
}): SpoolerVerificationResult {
  if (!params.submissionSucceeded) {
    return {
      outcome: "failed",
      spoolerJobId: null,
      spoolerStatusText: "Submission Failed",
      errorCode: "PRINT_SUBMISSION_FAILED",
      errorMessage:
        params.submissionError || "Electron failed to submit the print job.",
    };
  }

  let trackedJobId: number | null = null;
  let lastJobStatus = "";
  let sawCompletedEvidence = false;
  let sawPagesPrinted = false;

  for (const snap of params.snapshots) {
    if (!snap.printer.available) {
      return {
        outcome: "failed",
        spoolerJobId: trackedJobId,
        spoolerStatusText: snap.printer.statusText,
        errorCode: snap.printer.errorCode,
        errorMessage: snap.printer.errorMessage,
      };
    }

    const matched: WindowsSpoolerPrintJob | undefined =
      trackedJobId !== null
        ? snap.jobs.find((j) => j.Id === trackedJobId)
        : snap.jobs.find((j) => !params.beforeJobIds.has(j.Id));

    if (matched) {
      trackedJobId = matched.Id;
      lastJobStatus = matched.JobStatus || "Spooling";
      const fault = detectSpoolerJobFault(matched.JobStatus);
      if (fault.fault) {
        return {
          outcome: "failed",
          spoolerJobId: trackedJobId,
          spoolerStatusText: lastJobStatus,
          errorCode: fault.errorCode,
          errorMessage: fault.errorMessage,
        };
      }

      const lowerStatus = lastJobStatus.toLowerCase();
      if (
        lowerStatus.includes("complete") ||
        lowerStatus.includes("printed")
      ) {
        sawCompletedEvidence = true;
      }
      if (
        typeof matched.PagesPrinted === "number" &&
        matched.PagesPrinted > 0
      ) {
        sawPagesPrinted = true;
        if (
          typeof matched.TotalPages === "number" &&
          matched.TotalPages > 0 &&
          matched.PagesPrinted >= matched.TotalPages
        ) {
          sawCompletedEvidence = true;
        }
      }
    }
  }

  const lastSnap = params.snapshots[params.snapshots.length - 1];
  const jobStillInQueue =
    trackedJobId !== null &&
    Boolean(lastSnap?.jobs.some((j) => j.Id === trackedJobId));

  // Reliable completion requires explicit Completed/Printed status OR verified PagesPrinted drained cleanly while printer remained healthy
  if (
    trackedJobId !== null &&
    lastSnap?.printer.available &&
    (sawCompletedEvidence || (!jobStillInQueue && sawPagesPrinted))
  ) {
    return {
      outcome: "completed",
      spoolerJobId: trackedJobId,
      spoolerStatusText: lastJobStatus || "Completed",
      errorCode: "",
      errorMessage: "",
    };
  }

  // Never silently claim completion when spooler cannot verify physical output
  return {
    outcome: "uncertain",
    spoolerJobId: trackedJobId,
    spoolerStatusText: !params.spoolerQuerySupported
      ? "Spooler Monitoring Unavailable"
      : lastJobStatus || "Submitted (Unverified)",
    errorCode: "SPOOLER_UNCERTAIN",
    errorMessage:
      "Print job was submitted to Windows, but physical completion could not be verified by the spooler. Check the printer output tray before confirming or retrying.",
  };
}

function escapePowerShellLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

export async function queryWindowsSpoolerPrinters(): Promise<{
  supported: boolean;
  printers: Map<string, WindowsSpoolerPrinter>;
}> {
  const map = new Map<string, WindowsSpoolerPrinter>();
  if (process.platform !== "win32") {
    return { supported: false, printers: map };
  }

  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "Get-Printer | Select-Object Name, PrinterStatus, WorkOffline, Default, DriverName, PortName | ConvertTo-Json -Compress",
      ],
      { timeout: 3500, windowsHide: true }
    );
    const trimmed = stdout.trim();
    if (!trimmed) return { supported: true, printers: map };
    const parsed = JSON.parse(trimmed) as
      | WindowsSpoolerPrinter
      | WindowsSpoolerPrinter[];
    const list = Array.isArray(parsed) ? parsed : [parsed];
    for (const item of list) {
      if (item?.Name) {
        map.set(item.Name.toLowerCase(), item);
      }
    }
    return { supported: true, printers: map };
  } catch {
    return { supported: false, printers: map };
  }
}

export async function queryWindowsPrintJobs(printerName: string): Promise<{
  supported: boolean;
  jobs: WindowsSpoolerPrintJob[];
}> {
  if (process.platform !== "win32") {
    return { supported: false, jobs: [] };
  }

  try {
    const escaped = escapePowerShellLiteral(printerName);
    const { stdout } = await execFileAsync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `Get-PrintJob -PrinterName ${escaped} -ErrorAction Stop | Select-Object Id, DocumentName, JobStatus, PagesPrinted, TotalPages | ConvertTo-Json -Compress`,
      ],
      { timeout: 3000, windowsHide: true }
    );
    const trimmed = stdout.trim();
    if (!trimmed) return { supported: true, jobs: [] };
    const parsed = JSON.parse(trimmed) as
      | WindowsSpoolerPrintJob
      | WindowsSpoolerPrintJob[];
    return {
      supported: true,
      jobs: Array.isArray(parsed) ? parsed : [parsed],
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    // Get-PrintJob returns no error or empty when jobs exist; if printer has 0 jobs, powershell may return empty
    if (msg.toLowerCase().includes("cimexception") || msg.toLowerCase().includes("access")) {
      return { supported: false, jobs: [] };
    }
    return { supported: true, jobs: [] };
  }
}

export function mapRawPaperSizesToStandard(
  rawSizes: string[]
): Array<"A4" | "A3" | "A5" | "Letter" | "Legal"> {
  const found = new Set<"A4" | "A3" | "A5" | "Letter" | "Legal">();
  for (const raw of rawSizes) {
    const lower = (raw || "").toLowerCase();
    if (lower === "isoa4" || lower === "a4") found.add("A4");
    else if (lower === "isoa3" || lower === "a3") found.add("A3");
    else if (lower === "isoa5" || lower === "a5") found.add("A5");
    else if (lower === "northamericaletter" || lower === "letter") found.add("Letter");
    else if (lower === "northamericalegal" || lower === "legal") found.add("Legal");
  }
  const order: Array<"A4" | "A3" | "A5" | "Letter" | "Legal"> = [
    "A4",
    "A3",
    "A5",
    "Letter",
    "Legal",
  ];
  return order.filter((s) => found.has(s));
}

export function mapRawCapabilities(raw?: {
  PageSizes?: string[];
  Colors?: string[];
  Duplex?: string[];
  Borderless?: string[];
  MaxCopy?: number;
} | null): PrinterCapabilitiesSnapshot {
  if (!raw) {
    return {
      capabilitiesKnown: false,
      supportedPaperSizes: [],
      rawPaperSizes: [],
      supportsColor: null,
      supportsDuplexLong: null,
      supportsDuplexShort: null,
      supportsBorderless: null,
      maxCopyCount: null,
    };
  }

  const rawPaperSizes = Array.isArray(raw.PageSizes)
    ? raw.PageSizes.filter((s): s is string => typeof s === "string" && s.length > 0)
    : [];
  const supportedPaperSizes = mapRawPaperSizesToStandard(rawPaperSizes);

  const colors = Array.isArray(raw.Colors)
    ? raw.Colors.map((c) => String(c).toLowerCase())
    : [];
  let supportsColor: boolean | null = null;
  if (colors.length > 0) {
    supportsColor = colors.some((c) => c.includes("color"));
  }

  const duplex = Array.isArray(raw.Duplex)
    ? raw.Duplex.map((d) => String(d).toLowerCase())
    : [];
  const supportsDuplexLong = duplex.some(
    (d) => d.includes("twosidedlongedge") || d.includes("longedge")
  );
  const supportsDuplexShort = duplex.some(
    (d) => d.includes("twosidedshortedge") || d.includes("shortedge")
  );

  const borderless = Array.isArray(raw.Borderless)
    ? raw.Borderless.map((b) => String(b).toLowerCase())
    : [];
  const supportsBorderless = borderless.some(
    (b) => b === "borderless" || (b.includes("borderless") && !b.includes("none"))
  );

  const maxCopyCount =
    typeof raw.MaxCopy === "number" && Number.isFinite(raw.MaxCopy) && raw.MaxCopy > 0
      ? raw.MaxCopy
      : null;

  return {
    capabilitiesKnown: true,
    supportedPaperSizes,
    rawPaperSizes,
    supportsColor,
    supportsDuplexLong,
    supportsDuplexShort,
    supportsBorderless,
    maxCopyCount,
  };
}

export async function queryWindowsPrinterCapabilities(): Promise<{
  supported: boolean;
  capabilities: Map<string, PrinterCapabilitiesSnapshot>;
}> {
  const capabilities = new Map<string, PrinterCapabilitiesSnapshot>();
  if (process.platform !== "win32") {
    return { supported: false, capabilities };
  }

  try {
    const psScript = [
      "$ProgressPreference = 'SilentlyContinue'",
      "Add-Type -AssemblyName System.Printing",
      "$ps = New-Object System.Printing.LocalPrintServer",
      "$out = @()",
      "foreach ($q in $ps.GetPrintQueues()) {",
      "  try {",
      "    $cap = $q.GetPrintCapabilities()",
      "    $out += [PSCustomObject]@{",
      "      Name = $q.Name",
      "      PageSizes = @($cap.PageMediaSizeCapability | ForEach-Object { $_.PageMediaSizeName.ToString() })",
      "      Colors = @($cap.OutputColorCapability | ForEach-Object { $_.ToString() })",
      "      Duplex = @($cap.DuplexingCapability | ForEach-Object { $_.ToString() })",
      "      Borderless = @($cap.PageBorderlessCapability | ForEach-Object { $_.ToString() })",
      "      MaxCopy = $cap.MaxCopyCount",
      "    }",
      "  } catch {",
      "    $out += [PSCustomObject]@{ Name = $q.Name; Error = $true }",
      "  }",
      "}",
      "$out | ConvertTo-Json -Compress -Depth 4",
    ].join("\n");

    const encoded = Buffer.from(psScript, "utf16le").toString("base64");
    const { stdout } = await execFileAsync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-OutputFormat",
        "Text",
        "-EncodedCommand",
        encoded,
      ],
      { timeout: 8000, windowsHide: true, maxBuffer: 5 * 1024 * 1024 }
    );

    const trimmed = stdout.trim();
    if (!trimmed) return { supported: true, capabilities };
    const parsed = JSON.parse(trimmed) as
      | Array<{
          Name?: string;
          Error?: boolean;
          PageSizes?: string[];
          Colors?: string[];
          Duplex?: string[];
          Borderless?: string[];
          MaxCopy?: number;
        }>
      | {
          Name?: string;
          Error?: boolean;
          PageSizes?: string[];
          Colors?: string[];
          Duplex?: string[];
          Borderless?: string[];
          MaxCopy?: number;
        };
    const list = Array.isArray(parsed) ? parsed : [parsed];
    for (const item of list) {
      if (item?.Name) {
        capabilities.set(
          item.Name.toLowerCase(),
          item.Error ? mapRawCapabilities(null) : mapRawCapabilities(item)
        );
      }
    }
    return { supported: true, capabilities };
  } catch {
    return { supported: false, capabilities };
  }
}
