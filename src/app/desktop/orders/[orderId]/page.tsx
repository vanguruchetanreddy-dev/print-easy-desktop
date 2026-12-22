"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  ArrowLeft,
  CheckCircle2,
  XCircle,
  Printer,
  Download,
  Eye,
  FileText,
  Phone,
  User,
  Clock,
  IndianRupee,
  Loader2,
  AlertCircle,
  ShieldCheck,
  MonitorOff,
} from "lucide-react";
import {
  DesktopShell,
  type OwnerSessionData,
} from "@/components/desktop/desktop-shell";
import {
  DocumentPreviewModal,
  type PreviewFileTarget,
} from "@/components/desktop/document-preview-modal";
import {
  PrintSettingsEditor,
  createDefaultEditablePrintConfig,
  type EditablePrintConfig,
} from "@/components/desktop/print-settings-editor";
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
import { Label } from "@/components/ui/label";
import { formatFileSize } from "@/lib/file-validation";
import {
  executePrintJobInElectron,
  type PrintableJobDTO,
} from "@/lib/electron-print-client";
import type { SerializedOwnerOrder } from "@/lib/owner-orders-serializer";
import type { WindowsPrinterInfo } from "@/types/electron";

function statusBadgeVariant(
  status: string
): "success" | "warning" | "destructive" | "default" | "secondary" {
  if (status === "Completed") return "success";
  if (status === "Rejected") return "destructive";
  if (status === "Approved") return "default";
  return "warning";
}

function OrderDetailsContent({ session }: { session: OwnerSessionData }) {
  const params = useParams<{ orderId: string }>();
  const orderId = params?.orderId || "";

  const [order, setOrder] = useState<SerializedOwnerOrder | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [submittingAction, setSubmittingAction] = useState(false);

  const [previewFile, setPreviewFile] = useState<PreviewFileTarget | null>(
    null
  );

  // Explicit confirmation states
  const [pendingStatusConfirm, setPendingStatusConfirm] = useState<
    "Approved" | "Printing" | "Completed" | "Rejected" | null
  >(null);
  const [rejectionReason, setRejectionReason] = useState("");

  // Offline payment confirmation states
  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState<
    "Cash" | "UPI"
  >("Cash");
  const [confirmPaymentOpen, setConfirmPaymentOpen] = useState(false);

  // Phase 10 advanced print configuration states
  const [isElectron, setIsElectron] = useState(false);
  const [printers, setPrinters] = useState<WindowsPrinterInfo[]>([]);
  const [selectedPrinter, setSelectedPrinter] = useState("");
  const [selectedFileId, setSelectedFileId] = useState<string>("all");
  const [printConfig, setPrintConfig] = useState<EditablePrintConfig>(() =>
    createDefaultEditablePrintConfig()
  );
  const [orderJobs, setOrderJobs] = useState<PrintableJobDTO[]>([]);
  const [printingNow, setPrintingNow] = useState(false);

  const loadOrder = useCallback(async () => {
    if (!orderId) return;
    setLoading(true);
    setError(null);
    try {
      const electronAvail =
        typeof window !== "undefined" && Boolean(window.electronAPI?.isElectron);
      setIsElectron(electronAvail);

      const [res, jobsRes, printerList] = await Promise.all([
        fetch(`/api/owner/orders/${encodeURIComponent(orderId)}`, {
          cache: "no-store",
        }),
        fetch(
          `/api/owner/print-jobs?q=${encodeURIComponent(orderId)}&limit=50`,
          { cache: "no-store" }
        ),
        electronAvail && window.electronAPI
          ? window.electronAPI.getPrinters()
          : Promise.resolve([]),
      ]);

      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Order could not be loaded.");
        return;
      }
      const loadedOrder = json.order as SerializedOwnerOrder;
      setOrder(loadedOrder);

      if (jobsRes.ok) {
        const jobsJson = await jobsRes.json();
        const matchingJobs = (
          (jobsJson.jobs || []) as PrintableJobDTO[]
        ).filter((j) => j.orderId === loadedOrder.orderId);
        setOrderJobs(matchingJobs);
      }

      setPrinters(printerList);
      if (printerList.length > 0) {
        const savedDefault = session.shop?.defaultPrinter || "";
        const match = printerList.find(
          (p) => p.name.toLowerCase() === savedDefault.toLowerCase()
        );
        const winDefault = printerList.find((p) => p.isDefault);
        setSelectedPrinter((prev) => {
          if (prev && printerList.some((p) => p.name === prev)) return prev;
          return match?.name || winDefault?.name || printerList[0].name;
        });
      }

      // Initialize config from first item when unchanged
      if (loadedOrder.items.length > 0) {
        const first = loadedOrder.items[0];
        setPrintConfig((prev) =>
          prev.copies === 1 && prev.pageRange === "all"
            ? createDefaultEditablePrintConfig({
                paperSize: first.paperSize || "A4",
                colorMode: first.colorMode,
                sideMode: first.sideMode,
                copies: first.copies,
                pageRange: first.pageRange || "all",
              })
            : prev
        );
      }
    } catch {
      setError("Network error while loading order details.");
    } finally {
      setLoading(false);
    }
  }, [orderId, session.shop?.defaultPrinter]);

  useEffect(() => {
    loadOrder();
  }, [loadOrder]);

  const activePrinter = useMemo(
    () => printers.find((p) => p.name === selectedPrinter) || null,
    [printers, selectedPrinter]
  );

  const selectedOrderItem = useMemo(() => {
    if (!order || selectedFileId === "all") return null;
    return order.items.find((it) => it.fileId === selectedFileId) || null;
  }, [order, selectedFileId]);

  function handleSelectFileForPrint(fileId: string) {
    setSelectedFileId(fileId);
    if (!order || fileId === "all") return;
    const item = order.items.find((it) => it.fileId === fileId);
    if (item) {
      setPrintConfig((prev) => ({
        ...prev,
        paperSize: item.paperSize || "A4",
        colorMode: item.colorMode,
        sideMode:
          item.sideMode === "double" || item.sideMode === "double_long"
            ? "double_long"
            : item.sideMode === "double_short"
            ? "double_short"
            : "single",
        copies: item.copies,
        pageRange: item.pageRange || "all",
      }));
    }
  }

  async function handleStartConfiguredPrint() {
    if (!order) return;
    if (!isElectron) {
      setActionError(
        "Physical printing requires opening Print Easy Desktop on Windows."
      );
      return;
    }
    if (!selectedPrinter) {
      setActionError("Please select a Windows printer.");
      return;
    }

    setPrintingNow(true);
    setActionError(null);
    setActionSuccess(null);

    try {
      const res = await fetch("/api/owner/print-jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: order.orderId,
          printerName: selectedPrinter,
          ...(selectedFileId !== "all" ? { fileIds: [selectedFileId] } : {}),
          settingsOverride: printConfig,
          printerCapabilities: activePrinter?.capabilities || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setActionError(json.error || "Failed to queue print job.");
        return;
      }

      const jobs = (json.jobs || []) as PrintableJobDTO[];
      const messages: string[] = [];
      let hadError = false;

      for (const job of jobs) {
        if (job.status === "failed") {
          hadError = true;
          messages.push(
            job.conversionErrorMessage ||
              job.errorMessage ||
              `Failed converting ${job.originalFilename}`
          );
          continue;
        }
        const outcome = await executePrintJobInElectron({
          job,
          targetPrinter: selectedPrinter,
          printerCapabilities: activePrinter?.capabilities || null,
        });
        if (!outcome.ok) hadError = true;
        messages.push(outcome.message);
      }

      if (hadError) {
        setActionError(messages.join(" "));
      } else {
        setActionSuccess(messages.join(" "));
      }
      await loadOrder();
    } catch {
      setActionError("Network error while initiating print job.");
    } finally {
      setPrintingNow(false);
    }
  }

  async function applyStatusChange() {
    if (!order || !pendingStatusConfirm) return;
    setActionError(null);
    setActionSuccess(null);

    if (
      pendingStatusConfirm === "Rejected" &&
      rejectionReason.trim().length < 3
    ) {
      setActionError("Please enter a rejection reason (at least 3 characters).");
      return;
    }

    setSubmittingAction(true);
    try {
      const res = await fetch(
        `/api/owner/orders/${encodeURIComponent(order.orderId)}/status`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            nextStatus: pendingStatusConfirm,
            rejectionReason:
              pendingStatusConfirm === "Rejected" ? rejectionReason.trim() : "",
          }),
        }
      );
      const json = await res.json();
      if (!res.ok) {
        setActionError(json.error || "Failed to update order status.");
        return;
      }
      setOrder(json.order as SerializedOwnerOrder);
      setActionSuccess(
        `Order updated to "${pendingStatusConfirm}" and customer notified.`
      );
      setPendingStatusConfirm(null);
      setRejectionReason("");
    } catch {
      setActionError("Network error while updating order status.");
    } finally {
      setSubmittingAction(false);
    }
  }

  async function applyOfflinePayment() {
    if (!order) return;
    setActionError(null);
    setActionSuccess(null);
    setSubmittingAction(true);
    try {
      const res = await fetch(
        `/api/owner/orders/${encodeURIComponent(order.orderId)}/payment`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ paymentMethod: selectedPaymentMethod }),
        }
      );
      const json = await res.json();
      if (!res.ok) {
        setActionError(json.error || "Failed to record payment.");
        return;
      }
      setOrder(json.order as SerializedOwnerOrder);
      setActionSuccess(
        `Offline payment (${selectedPaymentMethod}) recorded.`
      );
      setConfirmPaymentOpen(false);
    } catch {
      setActionError("Network error while recording offline payment.");
    } finally {
      setSubmittingAction(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-sm text-muted-foreground">
        <Loader2 className="mr-2 h-5 w-5 animate-spin text-primary" />
        Loading order details...
      </div>
    );
  }

  if (error || !order) {
    return (
      <Card className="border-destructive/40">
        <CardHeader>
          <CardTitle className="text-destructive">Order Unavailable</CardTitle>
          <CardDescription>{error || "Order not found."}</CardDescription>
        </CardHeader>
        <CardContent>
          <Link href="/desktop/orders">
            <Button variant="outline" size="sm">
              <ArrowLeft className="h-4 w-4" />
              Back to Orders
            </Button>
          </Link>
        </CardContent>
      </Card>
    );
  }

  const canApprove = ["Pending", "New Order", "Under Review"].includes(
    order.orderStatus
  );
  const canStartPrinting = order.orderStatus === "Approved";
  const canComplete = order.orderStatus === "Printing";
  const canReject = ["Pending", "New Order", "Under Review", "Approved"].includes(
    order.orderStatus
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href="/desktop/orders">
          <Button variant="outline" size="sm">
            <ArrowLeft className="h-4 w-4" />
            Back to Orders
          </Button>
        </Link>

        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={statusBadgeVariant(order.orderStatus)}>
            Status: {order.orderStatus}
          </Badge>
          <Badge
            variant={order.paymentStatus === "Paid" ? "success" : "secondary"}
          >
            Payment: {order.paymentStatus}
            {order.paymentMethod ? ` (${order.paymentMethod})` : ""}
          </Badge>
        </div>
      </div>

      {actionError && (
        <div className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{actionError}</span>
        </div>
      )}

      {actionSuccess && (
        <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
          <span>{actionSuccess}</span>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Left 2 Columns: Customer, Documents, and Status History */}
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="font-mono text-xl">
                    {order.orderId}
                  </CardTitle>
                  <CardDescription>
                    Submitted on {new Date(order.createdAt).toLocaleString()}
                  </CardDescription>
                </div>
                <div className="text-right">
                  <p className="text-xs text-muted-foreground">
                    Estimated Total
                  </p>
                  <p className="text-2xl font-bold text-primary">
                    ₹{order.totalAmount.toFixed(2)}
                  </p>
                </div>
              </div>
            </CardHeader>
            <CardContent className="grid gap-4 border-t pt-4 text-sm sm:grid-cols-2">
              <div className="flex items-start gap-2.5">
                <User className="mt-0.5 h-4 w-4 text-primary" />
                <div>
                  <p className="text-xs text-muted-foreground">Customer Name</p>
                  <p className="font-semibold">{order.customerName}</p>
                </div>
              </div>
              <div className="flex items-start gap-2.5">
                <Phone className="mt-0.5 h-4 w-4 text-primary" />
                <div>
                  <p className="text-xs text-muted-foreground">Mobile Number</p>
                  <p className="font-semibold">
                    {order.customerPhone || "Not provided"}
                  </p>
                </div>
              </div>
              {order.specialInstructions && (
                <div className="rounded-lg bg-secondary/50 p-3 text-xs sm:col-span-2">
                  <span className="font-semibold text-foreground">
                    Special Instructions:{" "}
                  </span>
                  <span className="text-muted-foreground">
                    {order.specialInstructions}
                  </span>
                </div>
              )}
              {order.orderStatus === "Rejected" && order.rejectionReason && (
                <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive sm:col-span-2">
                  <strong>Rejection Reason:</strong> {order.rejectionReason}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                Uploaded Documents ({order.items.length})
              </CardTitle>
              <CardDescription>
                Preview PDFs/images securely inside the desktop app or download
                originals.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {order.items.map((item, idx) => (
                <div
                  key={`${item.fileId}-${idx}`}
                  className="rounded-xl border p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-2.5">
                      <FileText className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-foreground">
                          {item.originalFilename}
                        </p>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {formatFileSize(item.fileSize)} &bull;{" "}
                          {item.pageCountEstimated ? "Est. " : ""}
                          {item.pageCount} page(s) &bull; {item.copies} cop.
                          &bull;{" "}
                          {item.colorMode === "color" ? "Colour" : "B&W"} &bull;{" "}
                          {item.sideMode === "double"
                            ? "Double-Sided"
                            : "Single-Sided"}{" "}
                          &bull; {item.paperSize}
                        </p>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          Page Range: <strong>{item.pageRange}</strong>
                          {item.finishing !== "none" && (
                            <>
                              {" "}
                              &bull; Finishing:{" "}
                              <strong>
                                {item.finishing === "spiralBinding"
                                  ? "Spiral Binding"
                                  : "A4 Lamination"}
                              </strong>
                            </>
                          )}
                        </p>
                      </div>
                    </div>

                    <div className="text-right">
                      <p className="text-sm font-bold text-foreground">
                        ₹{item.estimatedCost.toFixed(2)}
                      </p>
                      {item.fileId && (
                        <div className="mt-2 flex flex-wrap justify-end gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              setPreviewFile({
                                fileId: item.fileId,
                                originalFilename: item.originalFilename,
                                fileType: item.fileType,
                              })
                            }
                          >
                            <Eye className="h-3.5 w-3.5" />
                            Preview
                          </Button>
                          <a
                            href={`/api/owner/files/${encodeURIComponent(item.fileId)}?disposition=attachment`}
                            download={item.originalFilename}
                          >
                            <Button type="button" variant="secondary" size="sm">
                              <Download className="h-3.5 w-3.5" />
                              Download
                            </Button>
                          </a>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Clock className="h-4 w-4 text-primary" />
                Order Status History
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {order.statusHistory.map((entry, idx) => (
                <div
                  key={`${entry.status}-${idx}`}
                  className="flex items-start justify-between gap-4 border-l-2 border-emerald-500 pl-3 text-xs"
                >
                  <div>
                    <p className="font-semibold text-foreground">
                      {entry.status}
                    </p>
                    {entry.note && (
                      <p className="mt-0.5 text-muted-foreground">
                        {entry.note}
                      </p>
                    )}
                  </div>
                  <span className="shrink-0 text-muted-foreground">
                    {new Date(entry.timestamp).toLocaleString()}
                  </span>
                </div>
              ))}
            </CardContent>
          </Card>

          {(canStartPrinting || order.orderStatus === "Printing" || orderJobs.length > 0) && (
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle className="flex items-center gap-2 text-base">
                      <Printer className="h-4 w-4 text-primary" />
                      Print Configuration &amp; Execution
                    </CardTitle>
                    <CardDescription>
                      Configure printer, format settings, and track document
                      conversion &amp; spooler status.
                    </CardDescription>
                  </div>
                  <Link href="/desktop/print-queue">
                    <Button size="sm" variant="outline">
                      Open Print Queue
                    </Button>
                  </Link>
                </div>
              </CardHeader>
              <CardContent className="space-y-4 text-xs">
                {!isElectron && (
                  <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-950">
                    <MonitorOff className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                    <span>
                      Browser tabs cannot trigger local Windows printers. Review
                      settings here, then execute printing in{" "}
                      <strong>Print Easy Desktop</strong>.
                    </span>
                  </div>
                )}

                {(canStartPrinting ||
                  (order.orderStatus === "Printing" &&
                    orderJobs.length < order.items.length)) && (
                  <div className="space-y-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label htmlFor="od-file-select" className="text-[11px]">
                          Document Scope
                        </Label>
                        <select
                          id="od-file-select"
                          value={selectedFileId}
                          onChange={(e) =>
                            handleSelectFileForPrint(e.target.value)
                          }
                          className="flex h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                        >
                          <option value="all">
                            All Printable Files ({order.items.length})
                          </option>
                          {order.items.map((it) => (
                            <option key={it.fileId} value={it.fileId}>
                              {it.originalFilename} ({it.pageCount} pg.)
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="space-y-1">
                        <Label htmlFor="od-printer-select" className="text-[11px]">
                          Target Windows Printer
                        </Label>
                        {isElectron && printers.length > 0 ? (
                          <select
                            id="od-printer-select"
                            value={selectedPrinter}
                            onChange={(e) => setSelectedPrinter(e.target.value)}
                            className="flex h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                          >
                            {printers.map((p) => (
                              <option key={p.name} value={p.name}>
                                {p.displayName} ({p.statusText})
                              </option>
                            ))}
                          </select>
                        ) : (
                          <div className="flex h-9 items-center rounded-md border bg-secondary/40 px-2.5 text-muted-foreground">
                            {isElectron
                              ? "No Windows printers found"
                              : "Available in Windows Desktop app"}
                          </div>
                        )}
                      </div>
                    </div>

                    <PrintSettingsEditor
                      value={printConfig}
                      onChange={setPrintConfig}
                      capabilities={activePrinter?.capabilities || null}
                      pageCountHint={
                        selectedOrderItem?.pageCount ||
                        (order.items.length === 1
                          ? order.items[0].pageCount
                          : undefined)
                      }
                      disabled={printingNow}
                    />

                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-secondary/40 px-3 py-2.5">
                      <span className="text-muted-foreground">
                        Summary: <strong>{printConfig.paperSize}</strong>{" "}
                        {printConfig.orientation} &bull;{" "}
                        {printConfig.colorMode === "color" ? "Colour" : "B&W"}{" "}
                        &bull; {printConfig.copies} copy(ies) &bull; Scale:{" "}
                        {printConfig.scaling} &bull; Margins:{" "}
                        {printConfig.margins.preset}
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        disabled={
                          !isElectron ||
                          !selectedPrinter ||
                          activePrinter?.isAvailable === false ||
                          printingNow
                        }
                        onClick={handleStartConfiguredPrint}
                      >
                        {printingNow ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Printer className="h-4 w-4" />
                        )}
                        Convert &amp; Print Now
                      </Button>
                    </div>
                  </div>
                )}

                {orderJobs.length > 0 && (
                  <div className="space-y-2 border-t pt-3">
                    <p className="font-semibold text-foreground">
                      Active &amp; Completed Print Jobs ({orderJobs.length})
                    </p>
                    {orderJobs.map((j) => (
                      <div
                        key={j.jobId}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2.5"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium">
                            {j.originalFilename}{" "}
                            <span className="font-mono text-[10px] text-muted-foreground">
                              ({j.jobId})
                            </span>
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            Format: {j.originalFileFormat.toUpperCase()} &bull;{" "}
                            Conv: {j.conversionStatus} &bull; Pages:{" "}
                            {j.convertedPageCount || j.originalPageCount} &bull;{" "}
                            Printer: {j.printerName}
                          </p>
                          {(j.conversionErrorMessage || j.errorMessage) && (
                            <p className="text-[11px] text-destructive">
                              {j.conversionErrorMessage || j.errorMessage}
                            </p>
                          )}
                        </div>
                        <Badge
                          variant={
                            j.status === "completed"
                              ? "success"
                              : j.status === "failed"
                              ? "destructive"
                              : j.status === "uncertain"
                              ? "warning"
                              : "secondary"
                          }
                        >
                          {j.status}
                        </Badge>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </div>

        {/* Right Column: Approval/Status Controls & Offline Payment */}
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                Order Approval &amp; Status
              </CardTitle>
              <CardDescription>
                Workflow: Pending &rarr; Approved &rarr; Printing &rarr; Completed
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {!pendingStatusConfirm ? (
                <div className="space-y-2.5">
                  {canApprove && (
                    <Button
                      type="button"
                      className="w-full"
                      onClick={() => setPendingStatusConfirm("Approved")}
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      Approve Order
                    </Button>
                  )}

                  {canStartPrinting && (
                    <>
                      <Link href="/desktop/print-queue" className="block">
                        <Button type="button" className="w-full">
                          <Printer className="h-4 w-4" />
                          Open in Print Queue
                        </Button>
                      </Link>
                      <Button
                        type="button"
                        variant="outline"
                        className="w-full"
                        onClick={() => setPendingStatusConfirm("Printing")}
                      >
                        <Printer className="h-4 w-4" />
                        Mark as Printing Manually
                      </Button>
                    </>
                  )}

                  {canComplete && (
                    <Button
                      type="button"
                      className="w-full"
                      onClick={() => setPendingStatusConfirm("Completed")}
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      Mark as Completed
                    </Button>
                  )}

                  {canReject && (
                    <Button
                      type="button"
                      variant="destructive"
                      className="w-full"
                      onClick={() => setPendingStatusConfirm("Rejected")}
                    >
                      <XCircle className="h-4 w-4" />
                      Reject Order
                    </Button>
                  )}

                  {!canApprove &&
                    !canStartPrinting &&
                    !canComplete &&
                    !canReject && (
                      <p className="rounded-lg bg-secondary/60 p-3 text-center text-xs text-muted-foreground">
                        This order is in terminal status (
                        <strong>{order.orderStatus}</strong>).
                      </p>
                    )}

                  <p className="pt-1 text-[11px] text-muted-foreground">
                    Note: Approved orders can be queued and printed via Print Queue
                    in Windows Desktop; no files are printed automatically.
                  </p>
                </div>
              ) : (
                <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-xs">
                  <p className="font-semibold text-amber-950">
                    Confirm transition to &ldquo;{pendingStatusConfirm}&rdquo;?
                  </p>

                  {pendingStatusConfirm === "Rejected" && (
                    <div className="space-y-1.5">
                      <Label htmlFor="rejectReason" className="text-xs">
                        Rejection Reason *
                      </Label>
                      <Input
                        id="rejectReason"
                        placeholder="e.g., Document is blank or unreadable"
                        value={rejectionReason}
                        onChange={(e) => setRejectionReason(e.target.value)}
                      />
                    </div>
                  )}

                  <div className="flex gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant={
                        pendingStatusConfirm === "Rejected"
                          ? "destructive"
                          : "default"
                      }
                      disabled={submittingAction}
                      onClick={applyStatusChange}
                    >
                      {submittingAction ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        "Confirm"
                      )}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={submittingAction}
                      onClick={() => {
                        setPendingStatusConfirm(null);
                        setRejectionReason("");
                      }}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <IndianRupee className="h-4 w-4 text-primary" />
                Offline Counter Payment
              </CardTitle>
              <CardDescription>
                Manually confirm Cash or UPI payment received at the shop.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex items-center justify-between rounded-lg bg-secondary/50 px-3 py-2.5 text-sm">
                <span className="text-muted-foreground">Order Amount</span>
                <span className="font-bold">
                  ₹{order.totalAmount.toFixed(2)}
                </span>
              </div>

              {order.paymentStatus === "Paid" ? (
                <div className="space-y-1 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
                  <p className="font-semibold">
                    Paid Offline ({order.paymentMethod})
                  </p>
                  {order.paidAt && (
                    <p>Recorded: {new Date(order.paidAt).toLocaleString()}</p>
                  )}
                </div>
              ) : order.orderStatus === "Rejected" ? (
                <p className="text-xs text-muted-foreground">
                  Rejected orders do not collect payment.
                </p>
              ) : !confirmPaymentOpen ? (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-2">
                    {(["Cash", "UPI"] as const).map((method) => (
                      <button
                        key={method}
                        type="button"
                        onClick={() => setSelectedPaymentMethod(method)}
                        className={`rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                          selectedPaymentMethod === method
                            ? "border-primary bg-primary text-primary-foreground"
                            : "bg-background hover:bg-secondary"
                        }`}
                      >
                        {method}
                      </button>
                    ))}
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full"
                    onClick={() => setConfirmPaymentOpen(true)}
                  >
                    Mark Paid ({selectedPaymentMethod})
                  </Button>
                </div>
              ) : (
                <div className="space-y-2.5 rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 text-xs">
                  <p className="font-semibold text-emerald-950">
                    Confirm ₹{order.totalAmount.toFixed(2)} received via{" "}
                    {selectedPaymentMethod}?
                  </p>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      size="sm"
                      disabled={submittingAction}
                      onClick={applyOfflinePayment}
                    >
                      {submittingAction ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        "Confirm Paid"
                      )}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={submittingAction}
                      onClick={() => setConfirmPaymentOpen(false)}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              )}

              <div className="flex items-start gap-1.5 pt-1 text-[11px] text-muted-foreground">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                <span>Strictly offline Cash or UPI settlement at shop counter.</span>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      <DocumentPreviewModal
        file={previewFile}
        onClose={() => setPreviewFile(null)}
      />
    </div>
  );
}

export default function DesktopOrderDetailsPage() {
  return (
    <DesktopShell
      title="Order Details"
      description="Inspect documents, configure print options, approve or reject orders, and record offline payment"
    >
      {({ session }) => <OrderDetailsContent session={session} />}
    </DesktopShell>
  );
}
