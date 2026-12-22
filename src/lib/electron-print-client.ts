import { validateAndTranslatePrintSettings } from "@/lib/print-settings";
import type {
  CanonicalSideMode,
  ColorMode,
  PaperSize,
  PrintMargins,
  PrintOrientation,
  PrintScaling,
  PrinterCapabilities,
  SideMode,
} from "@/types/domain";
import type { PrintJobResult } from "@/types/electron";

export interface PrintableJobDTO {
  id: string;
  jobId: string;
  orderId: string;
  shopId: string;
  fileId: string;
  customerName?: string;
  originalFilename: string;
  originalFileFormat: "pdf" | "jpg" | "jpeg" | "png" | "docx";
  originalPageCount: number;
  convertedPageCount: number;
  conversionRequired: boolean;
  conversionStatus: "not_required" | "pending" | "converted" | "failed";
  conversionEngine: string;
  convertedPdfHash: string;
  conversionErrorCode: string;
  conversionErrorMessage: string;
  printerName: string;
  paperSize: PaperSize;
  orientation: PrintOrientation;
  copies: number;
  colorMode: ColorMode;
  sideMode: CanonicalSideMode | SideMode;
  pageRange: string;
  scaling: PrintScaling;
  margins: PrintMargins;
  status: "queued" | "printing" | "uncertain" | "completed" | "failed";
  spoolerJobId: number | null;
  spoolerStatusText: string;
  submittedAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  attemptCount: number;
  errorCode: string;
  errorMessage: string;
  createdAt: string;
  updatedAt?: string;
}

export interface ExecutePrintOutcome {
  ok: boolean;
  outcome: PrintJobResult["outcome"];
  orderCompleted?: boolean;
  message: string;
}

export async function executePrintJobInElectron(params: {
  job: PrintableJobDTO;
  targetPrinter: string;
  printerCapabilities?: PrinterCapabilities | null;
}): Promise<ExecutePrintOutcome> {
  const { job, targetPrinter, printerCapabilities } = params;

  if (typeof window === "undefined" || !window.electronAPI?.isElectron) {
    return {
      ok: false,
      outcome: "failed",
      message: "Printing requires the Print Easy Windows Desktop application.",
    };
  }

  if (!targetPrinter) {
    return {
      ok: false,
      outcome: "failed",
      message: "Please select a Windows printer first.",
    };
  }

  try {
    // 1. Atomic start lock on server: queued -> printing + server hash & capability check
    const startRes = await fetch(
      `/api/owner/print-jobs/${encodeURIComponent(job.jobId)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "start",
          printerName: targetPrinter,
          printerCapabilities: printerCapabilities || null,
        }),
      }
    );
    const startJson = await startRes.json();
    if (!startRes.ok) {
      return {
        ok: false,
        outcome: "failed",
        message: startJson.error || "Could not lock print job for printing.",
      };
    }

    // 2. Validate & translate frozen job settings for Electron
    const translated = validateAndTranslatePrintSettings({
      copies: job.copies,
      colorMode: job.colorMode,
      sideMode: job.sideMode,
      pageRange: job.pageRange || "all",
      paperSize: job.paperSize || "A4",
      orientation: job.orientation || "portrait",
      scaling: job.scaling || "fit",
      margins: job.margins,
      actualPageCount: Math.max(
        1,
        job.convertedPageCount || job.originalPageCount || 1
      ),
      printerCapabilities,
    });

    const isImageOrigin = ["jpg", "jpeg", "png"].includes(
      job.originalFileFormat
    );

    // 3. Execute real Windows print + two-stage spooler verification via Electron IPC
    const printRes = await window.electronAPI.printDocument({
      jobId: job.jobId,
      printerName: targetPrinter,
      fileUrl: `/api/owner/files/${encodeURIComponent(
        job.fileId
      )}?variant=normalized&jobId=${encodeURIComponent(job.jobId)}`,
      fileName: job.originalFilename,
      expectedPdfHash: job.convertedPdfHash || undefined,
      copies: translated.copies,
      color: translated.color,
      duplexMode: translated.duplexMode,
      paperSize: translated.paperSize,
      orientation: translated.orientation,
      landscape: translated.landscape,
      scaling: translated.scaling,
      margins: translated.margins,
      marginsPreAppliedInPdf: isImageOrigin,
      pageRanges: translated.pageRanges,
    });

    // 4. Persist exact spooler outcome
    if (printRes.outcome === "completed") {
      const completeRes = await fetch(
        `/api/owner/print-jobs/${encodeURIComponent(job.jobId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "complete",
            spoolerVerified: true,
            spoolerJobId: printRes.spoolerJobId,
            spoolerStatusText: printRes.spoolerStatusText,
            submittedAt: printRes.submittedAt,
          }),
        }
      );
      const completeJson = await completeRes.json().catch(() => ({}));
      return {
        ok: true,
        outcome: "completed",
        orderCompleted: Boolean(completeJson.orderCompleted),
        message: `Verified completed: "${job.originalFilename}" on ${targetPrinter}.`,
      };
    }

    if (printRes.outcome === "uncertain") {
      await fetch(`/api/owner/print-jobs/${encodeURIComponent(job.jobId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "uncertain",
          spoolerJobId: printRes.spoolerJobId,
          spoolerStatusText: printRes.spoolerStatusText,
          submittedAt: printRes.submittedAt,
          errorCode: printRes.errorCode || "SPOOLER_UNCERTAIN",
          errorMessage:
            printRes.error ||
            "Spooler could not verify physical completion. Check printer tray.",
        }),
      });
      return {
        ok: false,
        outcome: "uncertain",
        message: `Uncertain outcome for "${job.originalFilename}". Check the physical printer tray before confirming or retrying.`,
      };
    }

    await fetch(`/api/owner/print-jobs/${encodeURIComponent(job.jobId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "fail",
        spoolerJobId: printRes.spoolerJobId,
        spoolerStatusText: printRes.spoolerStatusText,
        errorCode: printRes.errorCode || "PRINT_FAILED",
        errorMessage: printRes.error || "Windows print execution failed.",
      }),
    });
    return {
      ok: false,
      outcome: "failed",
      message: `Print failed for "${job.originalFilename}": ${
        printRes.error || "Unknown error"
      }`,
    };
  } catch (err) {
    const errMsg =
      err instanceof Error ? err.message : "Print execution failed.";
    await fetch(`/api/owner/print-jobs/${encodeURIComponent(job.jobId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "fail",
        errorCode: "CLIENT_EXECUTION_ERROR",
        errorMessage: errMsg,
      }),
    }).catch(() => {});
    return {
      ok: false,
      outcome: "failed",
      message: errMsg,
    };
  }
}
