"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Printer,
  RefreshCw,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  RotateCcw,
  MonitorOff,
  Store,
  FileText,
  HelpCircle,
  Search,
  ChevronLeft,
  ChevronRight,
  Info,
} from "lucide-react";
import {
  DesktopShell,
  type OwnerSessionData,
} from "@/components/desktop/desktop-shell";
import { useLiveOrders } from "@/components/desktop/live-orders-context";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  executePrintJobInElectron,
  type PrintableJobDTO,
} from "@/lib/electron-print-client";
import type { WindowsPrinterInfo } from "@/types/electron";

interface ApprovedOrderReady {
  orderId: string;
  customerName: string;
  totalAmount: number;
  documentCount: number;
  printableCount: number;
  pdfCount: number;
  nonPdfCount: number;
  createdAt: string;
  items: Array<{
    fileId: string;
    originalFilename: string;
    originalFileFormat: "pdf" | "jpg" | "jpeg" | "png" | "docx";
    pageCount: number;
    pageCountEstimated: boolean;
    copies: number;
    colorMode: "bw" | "color";
    sideMode: "single" | "double" | "double_long" | "double_short";
    paperSize: string;
    pageRange: string;
  }>;
}

interface PrintQueueResponse {
  defaultPrinter: string;
  docxConverter: {
    available: boolean;
    engine: string | null;
    installInstructions: string;
  };
  approvedOrders: ApprovedOrderReady[];
  jobs: PrintableJobDTO[];
  counts: {
    all: number;
    queued: number;
    printing: number;
    uncertain: number;
    completed: number;
    failed: number;
  };
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

type JobFilter =
  | "all"
  | "queued"
  | "printing"
  | "completed"
  | "failed"
  | "uncertain";

function jobStatusVariant(
  status: PrintableJobDTO["status"]
): "success" | "warning" | "destructive" | "default" | "secondary" {
  if (status === "completed") return "success";
  if (status === "failed") return "destructive";
  if (status === "uncertain") return "warning";
  if (status === "printing") return "default";
  return "secondary";
}

function formatDuplexLabel(mode: string): string {
  if (mode === "double_long" || mode === "double") return "Double (Long-Edge)";
  if (mode === "double_short") return "Double (Short-Edge)";
  return "Single-sided";
}

function PrintQueueContent({ session }: { session: OwnerSessionData }) {
  const { latestCreatedOrder, latestUpdatedOrder, lastRecoveredAt } =
    useLiveOrders();

  const [isElectron, setIsElectron] = useState(false);
  const [printers, setPrinters] = useState<WindowsPrinterInfo[]>([]);
  const [selectedPrinter, setSelectedPrinter] = useState("");
  const [perJobPrinter, setPerJobPrinter] = useState<Record<string, string>>(
    {}
  );

  const [queueData, setQueueData] = useState<PrintQueueResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [busyJobId, setBusyJobId] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<JobFilter>("all");
  const [formatFilter, setFormatFilter] = useState("all");
  const [searchInput, setSearchInput] = useState("");
  const [activeSearch, setActiveSearch] = useState("");
  const [page, setPage] = useState(1);

  const [error, setError] = useState<string | null>(null);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);

  const [uncertainConfirm, setUncertainConfirm] = useState<{
    jobId: string;
    action: "complete" | "retry";
  } | null>(null);

  const loadQueueAndPrinters = useCallback(async () => {
    if (!session.shop) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);

    try {
      const electronAvailable =
        typeof window !== "undefined" && Boolean(window.electronAPI?.isElectron);
      setIsElectron(electronAvailable);

      const qs = new URLSearchParams({
        status: statusFilter,
        format: formatFilter,
        page: String(page),
        limit: "15",
      });
      if (activeSearch) qs.set("q", activeSearch);

      const [queueRes, printerList] = await Promise.all([
        fetch(`/api/owner/print-jobs?${qs.toString()}`, { cache: "no-store" }),
        electronAvailable && window.electronAPI
          ? window.electronAPI.getPrinters()
          : Promise.resolve([]),
      ]);

      const queueJson = await queueRes.json();
      if (!queueRes.ok) {
        setError(queueJson.error || "Failed to load print queue.");
        return;
      }

      const typedQueue = queueJson as PrintQueueResponse;
      setQueueData(typedQueue);
      setPrinters(printerList);

      if (printerList.length > 0) {
        const savedMatch = printerList.find(
          (p) =>
            p.name.toLowerCase() ===
            (
              typedQueue.defaultPrinter ||
              session.shop?.defaultPrinter ||
              ""
            ).toLowerCase()
        );
        const winDefault = printerList.find((p) => p.isDefault);
        setSelectedPrinter((prev) => {
          if (prev && printerList.some((p) => p.name === prev)) return prev;
          return savedMatch?.name || winDefault?.name || printerList[0].name;
        });
      }
    } catch {
      setError("Unable to load print queue or Windows printers.");
    } finally {
      setLoading(false);
    }
  }, [session.shop, statusFilter, formatFilter, activeSearch, page]);

  useEffect(() => {
    loadQueueAndPrinters();
  }, [loadQueueAndPrinters]);

  // Real-time refresh triggered strictly by Socket.IO events (no periodic polling)
  useEffect(() => {
    if (latestCreatedOrder || latestUpdatedOrder || lastRecoveredAt > 0) {
      loadQueueAndPrinters();
    }
  }, [latestCreatedOrder, latestUpdatedOrder, lastRecoveredAt, loadQueueAndPrinters]);

  const activePrinterInfo = useMemo(
    () => printers.find((p) => p.name === selectedPrinter) || null,
    [printers, selectedPrinter]
  );

  async function runSingleJob(job: PrintableJobDTO, printerOverride?: string) {
    const targetPrinter = printerOverride || selectedPrinter || job.printerName;
    const printerObj = printers.find((p) => p.name === targetPrinter) || null;

    setBusyJobId(job.jobId);
    setError(null);
    try {
      const outcome = await executePrintJobInElectron({
        job,
        targetPrinter,
        printerCapabilities: printerObj?.capabilities || null,
      });
      if (outcome.ok) {
        setBannerMsg(outcome.message);
      } else if (outcome.outcome === "uncertain") {
        setBannerMsg(outcome.message);
      } else {
        setError(outcome.message);
      }
    } finally {
      setBusyJobId(null);
    }
  }

  async function handleQueueAndPrintOrder(order: ApprovedOrderReady) {
    if (!isElectron) {
      setError("Printing requires the Print Easy Windows Desktop application.");
      return;
    }
    if (!selectedPrinter) {
      setError("Please select an available Windows printer.");
      return;
    }

    setBusyOrderId(order.orderId);
    setError(null);
    setBannerMsg(null);

    try {
      const res = await fetch("/api/owner/print-jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: order.orderId,
          printerName: selectedPrinter,
          printerCapabilities: activePrinterInfo?.capabilities || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Failed to queue order for printing.");
        return;
      }

      const jobs = (json.jobs || []) as PrintableJobDTO[];
      for (const job of jobs) {
        if (job.status === "queued") {
          await runSingleJob(job, selectedPrinter);
        } else if (job.status === "failed") {
          setError(
            job.conversionErrorMessage ||
              job.errorMessage ||
              `Document "${job.originalFilename}" failed conversion.`
          );
        }
      }
    } catch {
      setError("Network error while queueing order for printing.");
    } finally {
      setBusyOrderId(null);
      await loadQueueAndPrinters();
    }
  }

  async function handleRetryFailed(job: PrintableJobDTO) {
    if (!isElectron) return;
    const targetPrinter =
      perJobPrinter[job.jobId] || selectedPrinter || job.printerName;
    const printerObj = printers.find((p) => p.name === targetPrinter) || null;

    setBusyJobId(job.jobId);
    setError(null);
    setBannerMsg(null);
    try {
      const res = await fetch(
        `/api/owner/print-jobs/${encodeURIComponent(job.jobId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "retry",
            printerName: targetPrinter,
            printerCapabilities: printerObj?.capabilities || null,
          }),
        }
      );
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Unable to retry job.");
        return;
      }
      await runSingleJob(json.job as PrintableJobDTO, targetPrinter);
    } finally {
      setBusyJobId(null);
      await loadQueueAndPrinters();
    }
  }

  async function handleUncertainDecision() {
    if (!uncertainConfirm) return;
    const { jobId, action } = uncertainConfirm;
    const targetPrinter = perJobPrinter[jobId] || selectedPrinter || undefined;
    const printerObj =
      (targetPrinter && printers.find((p) => p.name === targetPrinter)) || null;

    setBusyJobId(jobId);
    setError(null);
    setBannerMsg(null);
    try {
      if (action === "complete") {
        const res = await fetch(
          `/api/owner/print-jobs/${encodeURIComponent(jobId)}`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "complete",
              confirmPhysicalCompletion: true,
            }),
          }
        );
        const json = await res.json();
        if (!res.ok) {
          setError(json.error || "Unable to confirm completion.");
          return;
        }
        setBannerMsg(
          json.orderCompleted
            ? "Physical completion confirmed. All jobs finished—parent order marked Completed."
            : "Physical completion confirmed for job."
        );
      } else {
        const res = await fetch(
          `/api/owner/print-jobs/${encodeURIComponent(jobId)}`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "retry",
              printerName: targetPrinter,
              printerCapabilities: printerObj?.capabilities || null,
              confirmUncertainRetry: true,
            }),
          }
        );
        const json = await res.json();
        if (!res.ok) {
          setError(json.error || "Unable to re-queue uncertain job.");
          return;
        }
        setUncertainConfirm(null);
        await runSingleJob(json.job as PrintableJobDTO, targetPrinter);
        return;
      }
    } finally {
      setUncertainConfirm(null);
      setBusyJobId(null);
      await loadQueueAndPrinters();
    }
  }

  if (!session.shop) {
    return (
      <Card className="max-w-xl">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <Store className="h-5 w-5 text-primary" />
            Shop Registration Required
          </CardTitle>
          <CardDescription>
            Register your Xerox shop first to manage print jobs.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Link href="/desktop/setup">
            <Button>Complete Shop Setup</Button>
          </Link>
        </CardContent>
      </Card>
    );
  }

  const jobs = queueData?.jobs || [];
  const counts = queueData?.counts || {
    all: 0,
    queued: 0,
    printing: 0,
    uncertain: 0,
    completed: 0,
    failed: 0,
  };
  const pagination = queueData?.pagination || {
    page: 1,
    limit: 15,
    total: 0,
    totalPages: 1,
  };

  return (
    <div className="space-y-6">
      {!isElectron && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950">
          <MonitorOff className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
          <div>
            <p className="font-semibold">
              Browser Mode — Local Windows Printing Disabled
            </p>
            <p className="mt-0.5">
              You can review queued orders and statuses here, but executing local
              physical printing requires opening{" "}
              <strong>Print Easy Desktop</strong> (Windows Electron app).
            </p>
          </div>
        </div>
      )}

      {queueData && !queueData.docxConverter.available && (
        <div className="flex items-start gap-3 rounded-xl border border-blue-200 bg-blue-50/70 p-3.5 text-xs text-blue-950">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
          <div>
            <p className="font-semibold">
              DOCX Conversion Engine Not Installed (PDF / JPG / PNG Ready)
            </p>
            <p className="mt-0.5 text-blue-900">
              PDF, JPG, JPEG, and PNG documents convert and print natively. To print{" "}
              <strong>.docx</strong> files directly:{" "}
              {queueData.docxConverter.installInstructions}
            </p>
          </div>
        </div>
      )}

      {/* Printer Selector Card */}
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Printer className="h-4 w-4 text-primary" />
              Active Windows Printer
            </CardTitle>
            <CardDescription>
              Default: {queueData?.defaultPrinter || "Not configured"}{" "}
              (changing selection here overrides only the job you run).
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={loadQueueAndPrinters}
              disabled={loading}
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </Button>
            <Link href="/desktop/printers">
              <Button type="button" variant="ghost" size="sm">
                Configure Default
              </Button>
            </Link>
          </div>
        </CardHeader>
        <CardContent>
          {isElectron && printers.length > 0 ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-3">
                <select
                  aria-label="Select Windows Printer"
                  value={selectedPrinter}
                  onChange={(e) => setSelectedPrinter(e.target.value)}
                  className="flex h-10 w-full max-w-md rounded-md border border-input bg-background px-3 text-sm"
                >
                  {printers.map((p) => (
                    <option key={p.name} value={p.name}>
                      {p.displayName} ({p.statusText})
                    </option>
                  ))}
                </select>
                {activePrinterInfo && (
                  <Badge
                    variant={
                      activePrinterInfo.isAvailable ? "success" : "destructive"
                    }
                  >
                    {activePrinterInfo.isAvailable
                      ? `Online (${activePrinterInfo.statusText})`
                      : `Unavailable (${activePrinterInfo.statusText})`}
                  </Badge>
                )}
              </div>
              {activePrinterInfo?.capabilities?.capabilitiesKnown && (
                <p className="text-[11px] text-muted-foreground">
                  Capabilities:{" "}
                  {activePrinterInfo.capabilities.supportsColor === false
                    ? "B&W Only"
                    : "Colour & B&W"}{" "}
                  &bull;{" "}
                  {activePrinterInfo.capabilities.supportsDuplexLong ||
                  activePrinterInfo.capabilities.supportsDuplexShort
                    ? "Duplex Supported"
                    : "Single-Sided Only"}{" "}
                  &bull; Sizes:{" "}
                  {activePrinterInfo.capabilities.supportedPaperSizes.join(", ") ||
                    "Driver Default"}
                </p>
              )}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              {isElectron
                ? "No installed Windows printers found."
                : "Windows printer list is only visible inside the Print Easy Electron app."}
            </p>
          )}
        </CardContent>
      </Card>

      {bannerMsg && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
          <span>{bannerMsg}</span>
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-xs text-destructive">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Explicit Confirmation Modal Box for Uncertain Jobs */}
      {uncertainConfirm && (
        <Card className="border-amber-300 bg-amber-50/70">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base text-amber-950">
              <HelpCircle className="h-5 w-5 text-amber-700" />
              {uncertainConfirm.action === "complete"
                ? "Confirm Physical Output on Printer Tray"
                : "Confirm Re-Printing Uncertain Job"}
            </CardTitle>
            <CardDescription className="text-amber-900">
              {uncertainConfirm.action === "complete"
                ? "Verify that paper physically printed cleanly before marking this job Completed."
                : "Spooler outcome was uncertain. Check the printer output tray first so you do not produce duplicate physical copies."}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={busyJobId === uncertainConfirm.jobId}
              onClick={handleUncertainDecision}
            >
              {uncertainConfirm.action === "complete"
                ? "Yes, Printed Physically"
                : "Yes, Tray Checked — Retry Print"}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setUncertainConfirm(null)}
            >
              Cancel
            </Button>
          </CardContent>
        </Card>
      )}

      {/* Approved Orders Ready to Print */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            Approved Orders Ready to Print (
            {queueData?.approvedOrders.length || 0})
          </CardTitle>
          <CardDescription>
            Supports PDF, JPG, JPEG, PNG, and DOCX. Every order stays in{" "}
            <strong>Printing</strong> until all required documents complete.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {loading && !queueData ? (
            <div className="flex items-center gap-2 py-8 text-xs text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading approved orders...
            </div>
          ) : !queueData || queueData.approvedOrders.length === 0 ? (
            <p className="rounded-lg bg-secondary/50 py-8 text-center text-xs text-muted-foreground">
              No Approved orders waiting for print right now.
            </p>
          ) : (
            <div className="space-y-3">
              {queueData.approvedOrders.map((order) => (
                <div
                  key={order.orderId}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-xl border p-4"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        href={`/desktop/orders/${encodeURIComponent(order.orderId)}`}
                        className="font-mono text-sm font-bold text-primary hover:underline"
                      >
                        {order.orderId}
                      </Link>
                      <Badge variant="default">Approved</Badge>
                      <span className="text-xs text-muted-foreground">
                        {order.customerName}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {order.printableCount} printable document(s) (PDF / Image /
                      DOCX) &bull; Est. ₹{order.totalAmount.toFixed(2)}
                    </p>
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {order.items.map((it) => (
                        <Badge
                          key={it.fileId}
                          variant="outline"
                          className="text-[10px]"
                        >
                          {it.originalFilename} (
                          {it.originalFileFormat.toUpperCase()})
                        </Badge>
                      ))}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Link
                      href={`/desktop/orders/${encodeURIComponent(order.orderId)}`}
                    >
                      <Button size="sm" variant="outline">
                        Configure Settings
                      </Button>
                    </Link>
                    <Button
                      size="sm"
                      disabled={
                        !isElectron ||
                        !selectedPrinter ||
                        activePrinterInfo?.isAvailable === false ||
                        order.printableCount === 0 ||
                        busyOrderId === order.orderId
                      }
                      onClick={() => handleQueueAndPrintOrder(order)}
                    >
                      {busyOrderId === order.orderId ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Printer className="h-4 w-4" />
                      )}
                      Queue &amp; Print All
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Print Jobs Monitor */}
      <Card>
        <CardHeader className="space-y-3">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <CardTitle className="text-base">
                Print Jobs Monitor ({counts.all})
              </CardTitle>
              <CardDescription>
                Real-time conversion telemetry, frozen job configuration, spooler
                tracking, and safe retry controls.
              </CardDescription>
            </div>

            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                setPage(1);
                setActiveSearch(searchInput.trim());
              }}
            >
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  placeholder="Order ID, Job ID, Filename..."
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  className="h-9 w-56 pl-8 text-xs"
                />
              </div>
              <select
                aria-label="Filter by format"
                value={formatFilter}
                onChange={(e) => {
                  setFormatFilter(e.target.value);
                  setPage(1);
                }}
                className="h-9 rounded-md border border-input bg-background px-2.5 text-xs"
              >
                <option value="all">All Formats</option>
                <option value="pdf">PDF</option>
                <option value="jpg">JPG</option>
                <option value="jpeg">JPEG</option>
                <option value="png">PNG</option>
                <option value="docx">DOCX</option>
              </select>
              <Button type="submit" size="sm" variant="secondary">
                Search
              </Button>
              {activeSearch && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setSearchInput("");
                    setActiveSearch("");
                    setPage(1);
                  }}
                >
                  Clear
                </Button>
              )}
            </form>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ["all", `All (${counts.all})`],
                ["queued", `Queued (${counts.queued})`],
                ["printing", `Printing (${counts.printing})`],
                ["completed", `Completed (${counts.completed})`],
                ["failed", `Failed (${counts.failed})`],
                ["uncertain", `Uncertain (${counts.uncertain})`],
              ] as const
            ).map(([key, label]) => (
              <Button
                key={key}
                size="sm"
                variant={statusFilter === key ? "default" : "outline"}
                onClick={() => {
                  setStatusFilter(key);
                  setPage(1);
                }}
              >
                {label}
              </Button>
            ))}
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {jobs.length === 0 ? (
            <p className="rounded-lg bg-secondary/50 py-8 text-center text-xs text-muted-foreground">
              No print jobs match the current filter.
            </p>
          ) : (
            <div className="space-y-3">
              {jobs.map((job) => {
                const overridePrinter =
                  perJobPrinter[job.jobId] || selectedPrinter || job.printerName;

                return (
                  <div
                    key={job.jobId}
                    className="space-y-2.5 rounded-xl border p-4 text-xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <FileText className="h-4 w-4 text-primary" />
                          <span className="font-semibold text-foreground">
                            {job.originalFilename}
                          </span>
                          <Badge variant="outline" className="text-[10px]">
                            {job.originalFileFormat.toUpperCase()}
                          </Badge>
                          <Badge variant={jobStatusVariant(job.status)}>
                            {job.status}
                          </Badge>
                          <Badge variant="secondary" className="font-mono text-[10px]">
                            {job.jobId}
                          </Badge>
                        </div>

                        <p className="text-muted-foreground">
                          Order:{" "}
                          <Link
                            href={`/desktop/orders/${encodeURIComponent(job.orderId)}`}
                            className="font-mono font-semibold text-primary hover:underline"
                          >
                            {job.orderId}
                          </Link>
                          {job.customerName ? ` (${job.customerName})` : ""} &bull;{" "}
                          Printer: <strong>{job.printerName}</strong> &bull;{" "}
                          Attempt #{job.attemptCount}
                          {job.spoolerJobId !== null &&
                            ` • Spooler Job #${job.spoolerJobId}`}
                        </p>

                        <p className="text-muted-foreground">
                          Pages:{" "}
                          <strong>
                            {job.convertedPageCount || job.originalPageCount}
                          </strong>{" "}
                          &bull; {job.copies} cop. &bull; {job.paperSize}{" "}
                          {job.orientation} &bull;{" "}
                          {job.colorMode === "color" ? "Colour" : "B&W"} &bull;{" "}
                          {formatDuplexLabel(job.sideMode)} &bull; Range:{" "}
                          {job.pageRange} &bull; Scale: {job.scaling} &bull;{" "}
                          Margins: {job.margins.preset}
                        </p>

                        {job.conversionRequired && (
                          <p className="text-[11px] text-emerald-800">
                            Normalized to PDF ({job.conversionStatus}
                            {job.conversionEngine
                              ? ` via ${job.conversionEngine}`
                              : ""}
                            )
                            {job.convertedPdfHash
                              ? ` • Hash ${job.convertedPdfHash.slice(0, 12)}...`
                              : ""}
                          </p>
                        )}

                        <p className="text-[11px] text-muted-foreground">
                          Created: {new Date(job.createdAt).toLocaleString()}
                          {job.submittedAt &&
                            ` • Submitted: ${new Date(
                              job.submittedAt
                            ).toLocaleTimeString()}`}
                          {job.completedAt &&
                            ` • Completed: ${new Date(
                              job.completedAt
                            ).toLocaleTimeString()}`}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {job.status === "failed" && (
                          <>
                            {isElectron && printers.length > 0 && (
                              <select
                                aria-label={`Override printer for ${job.jobId}`}
                                value={overridePrinter}
                                onChange={(e) =>
                                  setPerJobPrinter((prev) => ({
                                    ...prev,
                                    [job.jobId]: e.target.value,
                                  }))
                                }
                                className="h-8 rounded-md border border-input bg-background px-2 text-[11px]"
                              >
                                {printers.map((p) => (
                                  <option key={p.name} value={p.name}>
                                    {p.displayName}
                                  </option>
                                ))}
                              </select>
                            )}
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={!isElectron || busyJobId === job.jobId}
                              onClick={() => handleRetryFailed(job)}
                            >
                              {busyJobId === job.jobId ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <RotateCcw className="h-3.5 w-3.5" />
                              )}
                              Retry Print
                            </Button>
                          </>
                        )}

                        {job.status === "uncertain" && (
                          <>
                            <Button
                              size="sm"
                              variant="default"
                              disabled={busyJobId === job.jobId}
                              onClick={() =>
                                setUncertainConfirm({
                                  jobId: job.jobId,
                                  action: "complete",
                                })
                              }
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Confirm Printed Physically
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={!isElectron || busyJobId === job.jobId}
                              onClick={() =>
                                setUncertainConfirm({
                                  jobId: job.jobId,
                                  action: "retry",
                                })
                              }
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              Retry Print (After Checking Tray)
                            </Button>
                          </>
                        )}

                        {job.status === "queued" && isElectron && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={
                              busyJobId === job.jobId || !selectedPrinter
                            }
                            onClick={async () => {
                              await runSingleJob(job);
                              await loadQueueAndPrinters();
                            }}
                          >
                            {busyJobId === job.jobId ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Printer className="h-3.5 w-3.5" />
                            )}
                            Print Now
                          </Button>
                        )}
                      </div>
                    </div>

                    {job.conversionErrorMessage && (
                      <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-destructive">
                        <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>
                          <strong>Conversion Error ({job.conversionErrorCode || "FAILED"}):</strong>{" "}
                          {job.conversionErrorMessage}
                        </span>
                      </div>
                    )}

                    {job.errorMessage &&
                      job.errorMessage !== job.conversionErrorMessage && (
                        <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-destructive">
                          <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          <span>
                            <strong>Printing Error ({job.errorCode || "FAILED"}):</strong>{" "}
                            {job.errorMessage}
                          </span>
                        </div>
                      )}
                  </div>
                );
              })}
            </div>
          )}

          {pagination.totalPages > 1 && (
            <div className="flex items-center justify-between border-t pt-3 text-xs text-muted-foreground">
              <span>
                Page {pagination.page} of {pagination.totalPages} ({pagination.total}{" "}
                jobs)
              </span>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  Previous
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page >= pagination.totalPages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                  <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export default function PrintQueuePage() {
  return (
    <DesktopShell
      title="Print Queue"
      description="Multi-format printing queue, advanced job configuration, and spooler verification"
    >
      {({ session }) => <PrintQueueContent session={session} />}
    </DesktopShell>
  );
}
