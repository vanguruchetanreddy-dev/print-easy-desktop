"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Printer,
  QrCode,
  ShieldCheck,
  Smartphone,
  Wallet,
  Wifi,
  WifiOff,
  Monitor,
  Database,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { getSocket } from "@/lib/socket-client";

export default function HomePage() {
  const [serverOk, setServerOk] = useState<boolean | null>(null);
  const [dbStatus, setDbStatus] = useState<string>("checking");
  const [socketConnected, setSocketConnected] = useState(false);
  const [isElectron, setIsElectron] = useState(false);
  const [printerCount, setPrinterCount] = useState<number | null>(null);

  useEffect(() => {
    const checkHealth = async () => {
      try {
        const res = await fetch("/api/health");
        setServerOk(res.ok);
        if (res.ok) {
          const data = await res.json();
          setDbStatus(data.database || "unknown");
        }
      } catch {
        setServerOk(false);
        setDbStatus("error");
      }
    };
    checkHealth();

    const socket = getSocket();
    const onConnect = () => setSocketConnected(true);
    const onDisconnect = () => setSocketConnected(false);

    if (socket.connected) setSocketConnected(true);
    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);

    if (typeof window !== "undefined" && window.electronAPI?.isElectron) {
      setIsElectron(true);
      window.electronAPI
        .getPrinters()
        .then((printers) => setPrinterCount(printers.length))
        .catch(() => setPrinterCount(0));
    }

    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
    };
  }, []);

  return (
    <main className="min-h-screen bg-gradient-to-b from-emerald-50/60 via-background to-background">
      <header className="border-b bg-card/80 backdrop-blur-sm">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
              <Printer className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-foreground">
                Print Easy Desktop
              </h1>
              <p className="text-xs text-muted-foreground">
                Smart QR Document Upload &amp; Offline Print Shop Suite
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={isElectron ? "success" : "secondary"} className="gap-1">
              <Monitor className="h-3.5 w-3.5" />
              {isElectron ? "Electron Desktop" : "Web Mode"}
            </Badge>
            <Badge variant={serverOk ? "success" : "warning"}>
              API: {serverOk === null ? "Checking..." : serverOk ? "Online" : "Offline"}
            </Badge>
            <Badge
              variant={dbStatus === "connected" ? "success" : "warning"}
              className="gap-1"
            >
              <Database className="h-3.5 w-3.5" />
              DB:{" "}
              {dbStatus === "connected"
                ? "Connected"
                : dbStatus === "not_configured"
                ? "Setup Needed"
                : dbStatus === "checking"
                ? "Checking..."
                : "Offline"}
            </Badge>
            <Badge variant={socketConnected ? "success" : "warning"} className="gap-1">
              {socketConnected ? (
                <Wifi className="h-3.5 w-3.5" />
              ) : (
                <WifiOff className="h-3.5 w-3.5" />
              )}
              Socket: {socketConnected ? "Connected" : "Connecting"}
            </Badge>
          </div>
        </div>
      </header>

      <section className="mx-auto max-w-6xl px-6 py-12">
        <div className="mb-10 max-w-2xl">
          <Badge variant="success" className="mb-3">
            Print Easy Desktop — Windows Print Management Suite
          </Badge>
          <h2 className="text-3xl font-bold tracking-tight text-foreground sm:text-4xl">
            Zero-hassle document printing for Xerox &amp; print shops.
          </h2>
          <p className="mt-3 text-base text-muted-foreground">
            Customers scan your shop QR code to upload documents from their phone,
            orders arrive instantly on your Windows desktop, and all payments are
            collected offline in person via Cash or UPI.
          </p>
        </div>

        <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardHeader>
              <QrCode className="mb-2 h-6 w-6 text-primary" />
              <CardTitle>QR Code Upload</CardTitle>
              <CardDescription>
                Unique shop QR code opens a mobile-ready upload page with no app
                install required.
              </CardDescription>
            </CardHeader>
          </Card>

          <Card>
            <CardHeader>
              <Smartphone className="mb-2 h-6 w-6 text-primary" />
              <CardTitle>Real-Time Orders</CardTitle>
              <CardDescription>
                Socket.IO delivers new customer orders and status updates without
                page refreshes.
              </CardDescription>
            </CardHeader>
          </Card>

          <Card>
            <CardHeader>
              <ShieldCheck className="mb-2 h-6 w-6 text-primary" />
              <CardTitle>Owner-Approved Print</CardTitle>
              <CardDescription>
                Documents are never printed automatically—only when the shop owner
                explicitly triggers print.
              </CardDescription>
            </CardHeader>
          </Card>

          <Card>
            <CardHeader>
              <Wallet className="mb-2 h-6 w-6 text-primary" />
              <CardTitle>100% Offline Payment</CardTitle>
              <CardDescription>
                Strictly no online payments. Track Cash and UPI collections made
                at the counter.
              </CardDescription>
            </CardHeader>
          </Card>
        </div>

        <Card className="mt-8 border-emerald-200/80">
          <CardHeader>
            <CardTitle>System Baseline Verification</CardTitle>
            <CardDescription>
              Live diagnostics for the Phase 1 foundation (Next.js App Router +
              Express + Socket.IO + Electron).
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1 text-sm">
              <p>
                <span className="font-medium text-foreground">Runtime:</span>{" "}
                <span className="text-muted-foreground">
                  {isElectron
                    ? `Windows Electron Shell (${printerCount ?? "..."} printers detected)`
                    : "Standard Browser"}
                </span>
              </p>
              <p>
                <span className="font-medium text-foreground">Payment Policy:</span>{" "}
                <span className="text-emerald-700 font-medium">
                  Offline Only (Cash / UPI at Shop Counter)
                </span>
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              {dbStatus === "not_configured" && (
                <Link href="/desktop/system">
                  <Button variant="default">Configure Database (First Launch)</Button>
                </Link>
              )}
              <Link href="/desktop">
                <Button variant={dbStatus === "not_configured" ? "outline" : "default"}>
                  Owner Portal
                </Button>
              </Link>
              <Link href="/desktop/register">
                <Button variant="outline">Register Shop Owner</Button>
              </Link>
              <Link href="/desktop/system">
                <Button variant="secondary">System &amp; Diagnostics</Button>
              </Link>
            </div>
          </CardContent>
        </Card>
      </section>
    </main>
  );
}
