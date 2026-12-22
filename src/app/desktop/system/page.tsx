"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Database,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  FolderOpen,
  RefreshCw,
  ShieldCheck,
  FileText,
  ArrowLeft,
  MonitorOff,
  Terminal,
  Wrench,
} from "lucide-react";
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
import type {
  DesktopConfigStatus,
  DesktopDiagnostics,
} from "@/types/electron";

export default function SystemSetupPage() {
  const [isElectron, setIsElectron] = useState(false);
  const [loading, setLoading] = useState(true);
  const [healthDb, setHealthDb] = useState<string>("checking");
  const [healthDetail, setHealthDetail] = useState<string>("");

  const [configStatus, setConfigStatus] = useState<DesktopConfigStatus | null>(
    null
  );
  const [diagnostics, setDiagnostics] = useState<DesktopDiagnostics | null>(
    null
  );

  // Form fields (never pre-populated with secrets)
  const [mongoUriInput, setMongoUriInput] = useState("");
  const [dbName, setDbName] = useState("print_easy");
  const [appUrl, setAppUrl] = useState("");
  const [port, setPort] = useState(3000);
  const [sofficePath, setSofficePath] = useState("");

  const [testingMongo, setTestingMongo] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [restartingServer, setRestartingServer] = useState(false);

  const [statusMessage, setStatusMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const electronAvailable =
        typeof window !== "undefined" && Boolean(window.electronAPI?.isElectron);
      setIsElectron(electronAvailable);

      const healthRes = await fetch("/api/health", { cache: "no-store" }).catch(
        () => null
      );
      if (healthRes && healthRes.ok) {
        const h = await healthRes.json();
        setHealthDb(h.database || "unknown");
        setHealthDetail(h.databaseDetail || "");
      } else {
        setHealthDb("error");
      }

      if (electronAvailable && window.electronAPI) {
        const [cfg, diag] = await Promise.all([
          window.electronAPI.getConfigStatus(),
          window.electronAPI.getDiagnostics(),
        ]);
        setConfigStatus(cfg);
        setDiagnostics(diag);
        setDbName(cfg.dbName || "print_easy");
        setAppUrl(cfg.appUrl || "");
        setPort(cfg.port || 3000);
        setSofficePath(cfg.sofficePath || "");
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  async function handleTestMongo() {
    if (!window.electronAPI) return;
    setTestingMongo(true);
    setStatusMessage(null);
    try {
      const res = await window.electronAPI.testMongoConnection({
        mongoUri: mongoUriInput,
        dbName,
      });
      setStatusMessage({
        type: res.ok ? "success" : "error",
        text: res.message,
      });
    } catch {
      setStatusMessage({
        type: "error",
        text: "Failed to run MongoDB connection test.",
      });
    } finally {
      setTestingMongo(false);
    }
  }

  async function handleSaveConfig(e: React.FormEvent) {
    e.preventDefault();
    if (!window.electronAPI) return;
    setSavingConfig(true);
    setStatusMessage(null);
    try {
      const res = await window.electronAPI.saveDesktopConfig({
        ...(mongoUriInput.trim() ? { mongoUri: mongoUriInput.trim() } : {}),
        dbName,
        appUrl,
        sofficePath,
        port,
      });
      setConfigStatus(res.status);
      if (res.ok) {
        setMongoUriInput(""); // Clear raw URI from UI memory immediately
      }
      setStatusMessage({
        type: res.ok ? "success" : "error",
        text: res.message,
      });
      await loadAll();
    } catch {
      setStatusMessage({
        type: "error",
        text: "Failed to save desktop configuration.",
      });
    } finally {
      setSavingConfig(false);
    }
  }

  async function handleBrowseSoffice() {
    if (!window.electronAPI) return;
    const res = await window.electronAPI.browseSofficeExecutable();
    if (!res.canceled && res.filePath) {
      setSofficePath(res.filePath);
    }
  }

  async function handleRestartServer() {
    if (!window.electronAPI) return;
    setRestartingServer(true);
    setStatusMessage(null);
    try {
      const res = await window.electronAPI.restartLocalServer();
      setStatusMessage({
        type: res.ok ? "success" : "error",
        text: res.message,
      });
      await loadAll();
    } finally {
      setRestartingServer(false);
    }
  }

  return (
    <main className="min-h-screen bg-secondary/20 px-4 py-8 sm:px-6">
      <div className="mx-auto max-w-4xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Wrench className="h-5 w-5 text-primary" />
              <h1 className="text-2xl font-bold tracking-tight text-foreground">
                Print Easy — System Setup &amp; Diagnostics
              </h1>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              Configure encrypted database storage, verify LibreOffice DOCX
              support, and inspect local desktop logs.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <Link href="/desktop/login">
              <Button variant="outline" size="sm">
                <ArrowLeft className="h-4 w-4" />
                Owner Login
              </Button>
            </Link>
            <Link href="/desktop">
              <Button size="sm">Open Dashboard</Button>
            </Link>
          </div>
        </div>

        {statusMessage && (
          <div
            className={`flex items-start gap-2.5 rounded-xl border px-4 py-3 text-sm ${
              statusMessage.type === "success"
                ? "border-emerald-200 bg-emerald-50 text-emerald-950"
                : "border-destructive/40 bg-destructive/10 text-destructive"
            }`}
          >
            {statusMessage.type === "success" ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
            ) : (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            )}
            <span>{statusMessage.text}</span>
          </div>
        )}

        {configStatus?.configCorrupted && (
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <span>
              <strong>Configuration Recovery Notice:</strong>{" "}
              {configStatus.configError ||
                "Previous configuration file was corrupted and safely backed up. Please re-enter and save your MongoDB connection string."}
            </span>
          </div>
        )}

        {!loading && !isElectron && (
          <Card className="border-amber-300 bg-amber-50/70">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base text-amber-950">
                <MonitorOff className="h-5 w-5 text-amber-700" />
                Opened in Web Browser
              </CardTitle>
              <CardDescription className="text-amber-900">
                Encrypted Windows DPAPI credential storage and local server
                lifecycle controls require opening the installed{" "}
                <strong>Print Easy</strong> Windows Desktop application. Current
                server database status:{" "}
                <strong className="uppercase">{healthDb}</strong>{" "}
                {healthDetail ? `(${healthDetail})` : ""}.
              </CardDescription>
            </CardHeader>
          </Card>
        )}

        {/* 1. First-Launch / Secure MongoDB Configuration */}
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Database className="h-4 w-4 text-primary" />
                  MongoDB Atlas Configuration
                </CardTitle>
                <CardDescription>
                  Credentials are encrypted using Windows DPAPI (Electron
                  safeStorage) and are never exposed to renderer JavaScript.
                </CardDescription>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Badge
                  variant={healthDb === "connected" ? "success" : "warning"}
                >
                  Server DB: {healthDb}
                </Badge>
                {configStatus?.encryptedWithDpapi && (
                  <Badge variant="secondary" className="gap-1">
                    <ShieldCheck className="h-3 w-3 text-emerald-700" />
                    DPAPI Encrypted
                  </Badge>
                )}
              </div>
            </div>
          </CardHeader>

          <CardContent>
            {configStatus?.configured && (
              <div className="mb-4 rounded-lg border bg-secondary/40 px-3 py-2.5 text-xs">
                <p className="font-medium text-foreground">
                  Configured Connection (Masked):{" "}
                  <code className="font-mono text-primary">
                    {configStatus.maskedUri || "Configured"}
                  </code>
                </p>
                <p className="mt-0.5 text-muted-foreground">
                  Leave the connection string blank below to update only the
                  database name, public QR URL, or LibreOffice path.
                </p>
              </div>
            )}

            <form onSubmit={handleSaveConfig} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="mongoUri">
                  MongoDB Connection String{" "}
                  {configStatus?.configured ? "(Enter only to replace)" : "*"}
                </Label>
                <Input
                  id="mongoUri"
                  type="password"
                  autoComplete="off"
                  disabled={!isElectron}
                  placeholder="mongodb+srv://<user>:<password>@cluster.mongodb.net/print_easy?retryWrites=true&w=majority"
                  value={mongoUriInput}
                  onChange={(e) => setMongoUriInput(e.target.value)}
                />
                <p className="text-[11px] text-muted-foreground">
                  Tip: If your database password contains special characters
                  such as <code>@</code>, encode them as <code>%40</code>.
                </p>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor="dbName">Database Name</Label>
                  <Input
                    id="dbName"
                    disabled={!isElectron}
                    value={dbName}
                    onChange={(e) => setDbName(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="appPort">Local Server Port</Label>
                  <Input
                    id="appPort"
                    type="number"
                    min={1024}
                    max={65535}
                    disabled={!isElectron}
                    value={port}
                    onChange={(e) =>
                      setPort(parseInt(e.target.value || "3000", 10) || 3000)
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="appUrl">Public QR Base URL (Optional)</Label>
                  <Input
                    id="appUrl"
                    disabled={!isElectron}
                    placeholder="Auto-detect LAN IP"
                    value={appUrl}
                    onChange={(e) => setAppUrl(e.target.value)}
                  />
                </div>
              </div>

              {/* 2. LibreOffice Path inside Form */}
              <div className="space-y-2 rounded-xl border bg-secondary/25 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-xs font-semibold text-foreground">
                    <FileText className="h-4 w-4 text-primary" />
                    DOCX Conversion Engine (LibreOffice)
                  </span>
                  <Badge
                    variant={
                      diagnostics?.docxConverter.available
                        ? "success"
                        : "warning"
                    }
                  >
                    {diagnostics?.docxConverter.available
                      ? "Installed"
                      : "Not Installed (PDF/Image Ready)"}
                  </Badge>
                </div>

                {diagnostics?.docxConverter.executablePath && (
                  <p className="text-[11px] text-muted-foreground">
                    Detected binary:{" "}
                    <code className="font-mono">
                      {diagnostics.docxConverter.executablePath}
                    </code>
                  </p>
                )}

                {!diagnostics?.docxConverter.available && (
                  <p className="text-[11px] text-amber-900">
                    {diagnostics?.docxConverter.installInstructions ||
                      "Install LibreOffice on Windows to print .docx documents directly. PDF, JPG, JPEG, and PNG printing work without LibreOffice."}
                  </p>
                )}

                <div className="flex flex-wrap gap-2">
                  <Input
                    aria-label="SOFFICE_PATH override"
                    disabled={!isElectron}
                    placeholder="Optional path to soffice.exe"
                    value={sofficePath}
                    onChange={(e) => setSofficePath(e.target.value)}
                    className="h-9 flex-1 text-xs"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!isElectron}
                    onClick={handleBrowseSoffice}
                  >
                    Browse...
                  </Button>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={!isElectron || testingMongo}
                  onClick={handleTestMongo}
                >
                  {testingMongo ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Database className="h-4 w-4" />
                  )}
                  Test Connection
                </Button>
                <Button
                  type="submit"
                  disabled={!isElectron || savingConfig}
                >
                  {savingConfig ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <ShieldCheck className="h-4 w-4" />
                  )}
                  Save &amp; Apply Securely
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        {/* 3. Storage & Production Diagnostics */}
        {isElectron && diagnostics && (
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Terminal className="h-4 w-4 text-primary" />
                    Desktop Diagnostics &amp; Logs
                  </CardTitle>
                  <CardDescription>
                    Application v{diagnostics.version} (
                    {diagnostics.isPackaged ? "Packaged Production" : "Development"})
                    &bull; Server: <strong>{diagnostics.serverStatus}</strong>
                  </CardDescription>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => window.electronAPI?.openLogsFolder()}
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    Open Logs Folder
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={restartingServer}
                    onClick={handleRestartServer}
                  >
                    {restartingServer ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5" />
                    )}
                    Restart Server
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <div className="grid gap-2 rounded-lg border bg-secondary/30 p-3 text-[11px] sm:grid-cols-2">
                <p>
                  <span className="font-semibold">App Data Directory:</span>{" "}
                  <code className="break-all">{diagnostics.dataDir}</code>
                </p>
                <p>
                  <span className="font-semibold">Logs Directory:</span>{" "}
                  <code className="break-all">{diagnostics.logsDir}</code>
                </p>
                {configStatus && (
                  <>
                    <p>
                      <span className="font-semibold">Uploads Storage:</span>{" "}
                      <code className="break-all">
                        {configStatus.uploadsDir}
                      </code>
                    </p>
                    <p>
                      <span className="font-semibold">Converted PDFs:</span>{" "}
                      <code className="break-all">
                        {configStatus.convertedDir}
                      </code>
                    </p>
                  </>
                )}
              </div>

              {diagnostics.serverLastError && (
                <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-destructive">
                  <strong>Last Server Error:</strong>{" "}
                  {diagnostics.serverLastError}
                </div>
              )}

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-foreground">
                    Recent Scrubbed Logs ({diagnostics.recentLogs.length} lines)
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={loadAll}
                  >
                    Refresh
                  </Button>
                </div>
                <pre className="max-h-64 overflow-auto rounded-lg border bg-slate-950 p-3 font-mono text-[11px] text-slate-100">
                  {diagnostics.recentLogs.length > 0
                    ? diagnostics.recentLogs.join("\n")
                    : "No log lines recorded yet."}
                </pre>
              </div>
            </CardContent>
          </Card>
        )}
      </div>
    </main>
  );
}
