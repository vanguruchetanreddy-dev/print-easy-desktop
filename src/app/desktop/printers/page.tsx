"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Printer,
  RefreshCw,
  Loader2,
  MonitorOff,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  Star,
} from "lucide-react";
import {
  DesktopShell,
  type OwnerSessionData,
} from "@/components/desktop/desktop-shell";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import type { WindowsPrinterInfo } from "@/types/electron";

function getStatusVariant(
  statusText: string,
  isAvailable: boolean
): "success" | "warning" | "destructive" | "secondary" {
  const lower = statusText.toLowerCase();
  if (!isAvailable || lower.includes("error") || lower.includes("offline") || lower.includes("jam") || lower.includes("out")) {
    return "destructive";
  }
  if (lower.includes("ready") || lower.includes("normal") || lower.includes("available")) {
    return "success";
  }
  if (lower.includes("paused") || lower.includes("busy")) {
    return "warning";
  }
  return "secondary";
}

function PrintersContent({
  session,
  refreshSession,
}: {
  session: OwnerSessionData;
  refreshSession: () => Promise<void>;
}) {
  const [isElectron, setIsElectron] = useState(false);
  const [printers, setPrinters] = useState<WindowsPrinterInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savingPrinter, setSavingPrinter] = useState<string | null>(null);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [lastRefreshed, setLastRefreshed] = useState<Date | null>(null);

  const savedDefaultPrinter = session.shop?.defaultPrinter || "";

  const loadPrinters = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (typeof window === "undefined" || !window.electronAPI?.isElectron) {
        setIsElectron(false);
        setPrinters([]);
        return;
      }
      setIsElectron(true);
      const list = await window.electronAPI.getPrinters();
      setPrinters(list);
      setLastRefreshed(new Date());
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to query Windows printers via Electron bridge."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPrinters();
  }, [loadPrinters]);

  async function handleSetShopDefault(printerName: string) {
    setSavingPrinter(printerName);
    setError(null);
    setSaveMessage(null);
    try {
      const res = await fetch("/api/owner/printers/default", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ defaultPrinter: printerName }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Failed to save default printer.");
        return;
      }
      await refreshSession();
      setSaveMessage(
        `Saved "${printerName}" as your shop's default printer in MongoDB Atlas.`
      );
    } catch {
      setError("Network error while saving default printer.");
    } finally {
      setSavingPrinter(null);
    }
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-wrap flex-row items-center justify-between gap-4">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Printer className="h-5 w-5 text-primary" />
              Windows Printer Discovery &amp; Default Configuration
            </CardTitle>
            <CardDescription>
              Detects installed Windows printers and lets you persist your
              default shop printer.
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <Link href="/desktop/print-queue">
              <Button size="sm">Open Print Queue</Button>
            </Link>
            <Button
              variant="outline"
              size="sm"
              onClick={loadPrinters}
              disabled={loading}
            >
              <RefreshCw
                className={`h-4 w-4 ${loading ? "animate-spin" : ""}`}
              />
              Refresh Printers
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {savedDefaultPrinter && (
            <div className="flex items-center justify-between rounded-lg border bg-secondary/40 px-4 py-2.5 text-xs">
              <span>
                Saved Shop Default Printer:{" "}
                <strong className="font-mono text-foreground">
                  {savedDefaultPrinter}
                </strong>
              </span>
              <Badge variant="success">Persisted</Badge>
            </div>
          )}

          <div className="flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs text-emerald-900">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
            <span>
              <strong>Owner-Initiated Printing Policy:</strong> Documents only
              print when you approve an order and explicitly click Print in the
              Print Queue inside Print Easy Desktop.
            </span>
          </div>
        </CardContent>
      </Card>

      {saveMessage && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
          <span>{saveMessage}</span>
        </div>
      )}

      {error && (
        <Card className="border-destructive/40">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base text-destructive">
              <AlertTriangle className="h-5 w-5" />
              Printer Notice
            </CardTitle>
            <CardDescription>{error}</CardDescription>
          </CardHeader>
        </Card>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-16 text-sm text-muted-foreground">
          <Loader2 className="mr-2 h-5 w-5 animate-spin text-primary" />
          Scanning Windows print spooler...
        </div>
      ) : !isElectron ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-14 text-center">
            <MonitorOff className="mb-3 h-10 w-10 text-muted-foreground/60" />
            <p className="text-sm font-semibold text-foreground">
              Running in Browser Mode
            </p>
            <p className="mt-1 max-w-md text-xs text-muted-foreground">
              Browser tabs cannot inspect local Windows printers. Launch{" "}
              <strong>Print Easy Desktop</strong> (Electron) on Windows to
              configure your shop printers.
            </p>
          </CardContent>
        </Card>
      ) : printers.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-14 text-center">
            <Printer className="mb-3 h-10 w-10 text-muted-foreground/60" />
            <p className="text-sm font-semibold text-foreground">
              No Windows Printers Detected
            </p>
            <p className="mt-1 max-w-md text-xs text-muted-foreground">
              Connect a USB or network printer in Windows Settings &rarr;
              Printers &amp; scanners, then click Refresh Printers.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>
              Detected <strong>{printers.length}</strong> printer(s) on Windows
            </span>
            {lastRefreshed && (
              <span>Last refreshed: {lastRefreshed.toLocaleTimeString()}</span>
            )}
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            {printers.map((printer) => {
              const isShopDefault =
                savedDefaultPrinter.toLowerCase() ===
                printer.name.toLowerCase();

              return (
                <Card
                  key={printer.name}
                  className={
                    isShopDefault ? "border-emerald-300 ring-1 ring-emerald-500/20" : ""
                  }
                >
                  <CardHeader className="pb-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <CardTitle className="truncate text-base">
                          {printer.displayName}
                        </CardTitle>
                        <CardDescription className="truncate font-mono text-xs">
                          {printer.name}
                        </CardDescription>
                      </div>
                      <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                        {printer.isDefault && (
                          <Badge variant="secondary">Windows Default</Badge>
                        )}
                        {isShopDefault && (
                          <Badge variant="success">Shop Default</Badge>
                        )}
                        <Badge
                          variant={getStatusVariant(
                            printer.statusText,
                            printer.isAvailable
                          )}
                        >
                          {printer.statusText}
                        </Badge>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3 text-xs text-muted-foreground">
                    <div className="space-y-1">
                      {printer.driverName && (
                        <p>
                          <span className="font-medium text-foreground">
                            Driver:
                          </span>{" "}
                          {printer.driverName}
                        </p>
                      )}
                      {printer.portName && (
                        <p>
                          <span className="font-medium text-foreground">
                            Port:
                          </span>{" "}
                          {printer.portName}
                        </p>
                      )}
                    </div>

                    {!printer.isAvailable && (
                      <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-[11px] text-destructive">
                        <strong>Printer Unavailable:</strong> Windows reported status{" "}
                        <strong>{printer.statusText}</strong>. Check USB/network cable, power, or pause state before sending jobs.
                      </div>
                    )}

                    <div className="space-y-1.5 rounded-lg border bg-secondary/40 p-2.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-foreground">
                        Capabilities
                      </p>
                      {printer.capabilities?.capabilitiesKnown ? (
                        <div className="flex flex-wrap gap-1.5">
                          <Badge variant="outline" className="text-[10px]">
                            Sizes:{" "}
                            {printer.capabilities.supportedPaperSizes.length > 0
                              ? printer.capabilities.supportedPaperSizes.join(", ")
                              : "Driver Default"}
                          </Badge>
                          {printer.capabilities.supportsColor !== null && (
                            <Badge
                              variant={
                                printer.capabilities.supportsColor
                                  ? "secondary"
                                  : "outline"
                              }
                              className="text-[10px]"
                            >
                              {printer.capabilities.supportsColor
                                ? "Colour & B&W"
                                : "Black & White Only"}
                            </Badge>
                          )}
                          <Badge variant="outline" className="text-[10px]">
                            Duplex:{" "}
                            {printer.capabilities.supportsDuplexLong ||
                            printer.capabilities.supportsDuplexShort
                              ? [
                                  printer.capabilities.supportsDuplexLong
                                    ? "Long-Edge"
                                    : null,
                                  printer.capabilities.supportsDuplexShort
                                    ? "Short-Edge"
                                    : null,
                                ]
                                  .filter(Boolean)
                                  .join(" / ")
                              : "Single-sided Only"}
                          </Badge>
                          {printer.capabilities.supportsBorderless !== null && (
                            <Badge variant="outline" className="text-[10px]">
                              {printer.capabilities.supportsBorderless
                                ? "Borderless Supported"
                                : "Standard Margins Only"}
                            </Badge>
                          )}
                        </div>
                      ) : (
                        <p className="text-[11px] text-muted-foreground">
                          OS driver did not expose extended capability metadata. Standard settings remain available.
                        </p>
                      )}
                    </div>

                    {session.shop && (
                      <div className="flex justify-end pt-1">
                        {isShopDefault ? (
                          <Button size="sm" variant="secondary" disabled>
                            <Star className="h-3.5 w-3.5 text-emerald-600" />
                            Active Shop Default
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={savingPrinter === printer.name}
                            onClick={() => handleSetShopDefault(printer.name)}
                          >
                            {savingPrinter === printer.name ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Star className="h-3.5 w-3.5" />
                            )}
                            Set as Shop Default
                          </Button>
                        )}
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export default function PrintersPage() {
  return (
    <DesktopShell
      title="Printer Management"
      description="Inspect connected Windows printers and configure your shop default printer"
    >
      {({ session, refreshSession }) => (
        <PrintersContent session={session} refreshSession={refreshSession} />
      )}
    </DesktopShell>
  );
}
