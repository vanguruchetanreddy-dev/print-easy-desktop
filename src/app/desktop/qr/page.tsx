"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  QrCode,
  Download,
  Printer,
  RefreshCw,
  Copy,
  Check,
  Store,
  Loader2,
  AlertTriangle,
  Phone,
  MapPin,
  Mail,
  Smartphone,
} from "lucide-react";
import { DesktopShell } from "@/components/desktop/desktop-shell";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

interface QrPayload {
  shop: {
    shopId: string;
    shopName: string;
    ownerName: string;
    phone: string;
    address: string;
    email: string;
  };
  qr: {
    qrCode: string;
    qrTargetUrl: string;
    qrVersion: number;
    qrUpdatedAt: string;
    isLocalhostWarning: boolean;
  };
}

function QrManagementContent() {
  const [data, setData] = useState<QrPayload | null>(null);
  const [noShop, setNoShop] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmRegenerate, setConfirmRegenerate] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [printMessage, setPrintMessage] = useState<string | null>(null);
  const [localIps, setLocalIps] = useState<string[]>([]);

  const loadQr = useCallback(async () => {
    setLoading(true);
    setError(null);
    setNoShop(false);
    try {
      const res = await fetch("/api/owner/qr", { cache: "no-store" });
      if (res.status === 404) {
        setNoShop(true);
        return;
      }
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Unable to load QR code.");
        return;
      }
      setData(json as QrPayload);
    } catch {
      setError("Network error while loading shop QR code.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadQr();
    if (typeof window !== "undefined" && window.electronAPI?.isElectron) {
      window.electronAPI
        .getAppInfo()
        .then((info) => setLocalIps(info.localIps || []))
        .catch(() => {});
    }
  }, [loadQr]);

  async function handleCopyUrl() {
    if (!data?.qr.qrTargetUrl) return;
    try {
      await navigator.clipboard.writeText(data.qr.qrTargetUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard fallback ignored
    }
  }

  async function handleRegenerate() {
    setRegenerating(true);
    setError(null);
    setPrintMessage(null);
    try {
      const res = await fetch("/api/owner/qr/regenerate", {
        method: "POST",
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Failed to regenerate QR code.");
        return;
      }
      setData(json as QrPayload);
      setConfirmRegenerate(false);
    } catch {
      setError("Network error while regenerating QR code.");
    } finally {
      setRegenerating(false);
    }
  }

  async function handlePrintPoster() {
    setPrinting(true);
    setPrintMessage(null);
    try {
      if (typeof window !== "undefined" && window.electronAPI?.printPoster) {
        const result = await window.electronAPI.printPoster();
        if (!result.success && result.error) {
          setPrintMessage(result.error);
        }
      } else {
        window.print();
      }
    } finally {
      setPrinting(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-sm text-muted-foreground">
        <Loader2 className="mr-2 h-5 w-5 animate-spin text-primary" />
        Loading your shop QR code...
      </div>
    );
  }

  if (noShop) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Register Your Shop First</CardTitle>
          <CardDescription>
            Once you register your Xerox shop, a unique QR code and printable
            poster will be generated automatically.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Link href="/desktop/setup">
            <Button>
              <Store className="h-4 w-4" />
              Go to Shop Setup
            </Button>
          </Link>
        </CardContent>
      </Card>
    );
  }

  if (error && !data) {
    return (
      <Card className="border-destructive/40">
        <CardHeader>
          <CardTitle className="text-destructive">Error Loading QR</CardTitle>
          <CardDescription>{error}</CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="outline" size="sm" onClick={loadQr}>
            Retry
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (!data) return null;

  const { shop, qr } = data;

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      {/* Left column: QR Controls (hidden when printing poster) */}
      <div className="space-y-6 print:hidden lg:col-span-5">
        {error && (
          <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {error}
          </div>
        )}

        {printMessage && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            {printMessage}
          </div>
        )}

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="flex items-center gap-2">
                <QrCode className="h-5 w-5 text-primary" />
                QR Details &amp; Controls
              </CardTitle>
              <Badge variant="success">Version {qr.qrVersion}</Badge>
            </div>
            <CardDescription>
              Permanent QR code linked to{" "}
              <span className="font-mono font-semibold text-foreground">
                {shop.shopId}
              </span>
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground">
                Customer Upload Destination URL
              </p>
              <div className="flex items-center gap-2">
                <code className="flex-1 truncate rounded-lg border bg-secondary/50 px-3 py-2 text-xs text-foreground">
                  {qr.qrTargetUrl}
                </code>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleCopyUrl}
                  title="Copy upload URL"
                >
                  {copied ? (
                    <Check className="h-4 w-4 text-emerald-600" />
                  ) : (
                    <Copy className="h-4 w-4" />
                  )}
                </Button>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Updated: {new Date(qr.qrUpdatedAt).toLocaleString()}
              </p>
            </div>

            {qr.isLocalhostWarning && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <div className="space-y-1">
                    <p className="font-semibold">
                      Public URL is currently set to localhost
                    </p>
                    <p>
                      Mobile phones cannot open <code>localhost</code>. Set{" "}
                      <code>NEXT_PUBLIC_APP_URL</code> in <code>.env.local</code>{" "}
                      to your shop&apos;s public domain or Wi-Fi LAN IP, then click{" "}
                      <strong>Regenerate QR</strong>.
                    </p>
                    {localIps.length > 0 && (
                      <p className="font-mono text-[11px]">
                        Detected LAN IP: http://{localIps[0]}:3000
                      </p>
                    )}
                  </div>
                </div>
              </div>
            )}

            <div className="space-y-2.5 pt-2">
              <a
                href="/api/owner/qr/download?format=png"
                download={`print-easy-qr-${shop.shopId}.png`}
                className="block"
              >
                <Button variant="outline" className="w-full justify-start">
                  <Download className="h-4 w-4 text-primary" />
                  Download QR as PNG (High-Res 1024px)
                </Button>
              </a>

              <a
                href="/api/owner/qr/download?format=pdf"
                download={`print-easy-poster-${shop.shopId}.pdf`}
                className="block"
              >
                <Button variant="outline" className="w-full justify-start">
                  <Download className="h-4 w-4 text-primary" />
                  Download Printable Shop Poster (A4 PDF)
                </Button>
              </a>

              <Button
                type="button"
                className="w-full justify-start"
                onClick={handlePrintPoster}
                disabled={printing}
              >
                {printing ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Printer className="h-4 w-4" />
                )}
                Print QR Poster
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Regenerate QR Code</CardTitle>
            <CardDescription>
              Refresh the stored QR code using your current{" "}
              <code>NEXT_PUBLIC_APP_URL</code> configuration.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {!confirmRegenerate ? (
              <Button
                type="button"
                variant="secondary"
                className="w-full"
                onClick={() => setConfirmRegenerate(true)}
              >
                <RefreshCw className="h-4 w-4" />
                Regenerate QR Code
              </Button>
            ) : (
              <div className="space-y-3 rounded-lg border border-amber-200 bg-amber-50/70 p-3.5 text-xs text-amber-950">
                <p className="font-semibold">
                  Confirm QR Code Regeneration?
                </p>
                <p>
                  This updates the saved QR image and destination URL in MongoDB
                  Atlas (Shop ID <code>{shop.shopId}</code> remains permanent).
                </p>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    onClick={handleRegenerate}
                    disabled={regenerating}
                  >
                    {regenerating ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Regenerating...
                      </>
                    ) : (
                      "Confirm Regenerate"
                    )}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setConfirmRegenerate(false)}
                    disabled={regenerating}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Right column: Printable Shop QR Poster Preview */}
      <div className="lg:col-span-7">
        <div
          id="qr-poster-printable"
          className="overflow-hidden rounded-2xl border-2 border-slate-200 bg-white shadow-md print:border-0 print:shadow-none"
        >
          {/* Poster Top Banner */}
          <div className="border-b-4 border-emerald-600 bg-slate-900 px-6 py-5 text-center text-white">
            <div className="inline-flex items-center gap-2 text-lg font-bold tracking-wider">
              <Printer className="h-5 w-5 text-emerald-400" />
              PRINT EASY
            </div>
            <p className="mt-0.5 text-[11px] uppercase tracking-widest text-slate-300">
              Smart Document Upload &amp; Printing
            </p>
          </div>

          {/* Poster Body */}
          <div className="flex flex-col items-center px-8 py-8 text-center">
            <h2 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
              {shop.shopName}
            </h2>

            <p className="mt-3 text-xl font-bold text-emerald-700">
              Scan to Upload Documents
            </p>

            <div className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-4 py-1 text-xs font-semibold text-emerald-800">
              <Smartphone className="h-3.5 w-3.5" />
              No App Installation Required
            </div>

            <div className="mt-6 rounded-2xl border-2 border-slate-200 bg-white p-5 shadow-sm">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={qr.qrCode}
                alt={`Printable QR code for ${shop.shopName}`}
                className="h-64 w-64 object-contain"
              />
            </div>

            <p className="mt-5 text-xs font-medium text-slate-600">
              1. Scan QR with Phone Camera &bull; 2. Upload PDF / DOCX / JPG / PNG
              &bull; 3. Pay Cash or UPI at Counter
            </p>

            {/* Contact Info Footer */}
            <div className="mt-7 w-full rounded-xl border border-slate-200 bg-slate-50 px-5 py-4 text-left text-xs text-slate-700">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
                <span className="font-mono font-bold text-slate-900">
                  Shop ID: {shop.shopId}
                </span>
                {shop.phone && (
                  <span className="inline-flex items-center gap-1 font-semibold text-slate-900">
                    <Phone className="h-3.5 w-3.5 text-emerald-700" />
                    {shop.phone}
                  </span>
                )}
              </div>
              <div className="mt-2 space-y-1">
                {shop.email && (
                  <p className="flex items-center gap-1.5">
                    <Mail className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
                    <span>{shop.email}</span>
                  </p>
                )}
                {shop.address && (
                  <p className="flex items-start gap-1.5">
                    <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700" />
                    <span>{shop.address}</span>
                  </p>
                )}
                <p className="pt-1 font-mono text-[11px] text-emerald-700">
                  {qr.qrTargetUrl}
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function QrManagementPage() {
  return (
    <DesktopShell
      title="QR Code Management"
      description="Download, print, and manage your shop's unique customer upload QR poster"
    >
      {() => <QrManagementContent />}
    </DesktopShell>
  );
}
