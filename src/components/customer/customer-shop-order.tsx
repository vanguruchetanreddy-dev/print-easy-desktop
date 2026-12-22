"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { PDFDocument } from "pdf-lib";
import {
  Printer,
  Upload,
  FileText,
  Trash2,
  MapPin,
  Phone,
  ShieldCheck,
  ChevronDown,
  ChevronUp,
  Plus,
  Minus,
  AlertCircle,
  Loader2,
  ArrowRight,
  Edit3,
  Send,
  Info,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { PublicShopInfo } from "@/lib/public-shop";
import {
  MAX_FILE_SIZE_MB,
  MAX_FILES_PER_ORDER,
  formatFileSize,
  getFileExtension,
  validateIncomingFiles,
} from "@/lib/file-validation";
import {
  calculateDocumentCost,
  calculateOrderSummary,
  type DocumentPrintConfig,
  type FinishingOption,
} from "@/lib/pricing-calculator";

interface SelectedDocEntry {
  file: File;
  config: DocumentPrintConfig;
}

function createSubmissionKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `sub-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

async function detectPageCountClient(file: File): Promise<number | null> {
  const ext = getFileExtension(file.name);
  if (ext === ".jpg" || ext === ".jpeg" || ext === ".png") {
    return 1;
  }
  if (ext === ".pdf") {
    try {
      const buffer = await file.arrayBuffer();
      const doc = await PDFDocument.load(buffer, { ignoreEncryption: true });
      return Math.max(1, doc.getPageCount());
    } catch {
      return null;
    }
  }
  return null;
}

export function CustomerShopOrder({ shop }: { shop: PublicShopInfo }) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadSectionRef = useRef<HTMLDivElement | null>(null);

  const [entries, setEntries] = useState<SelectedDocEntry[]>([]);
  const [fileErrors, setFileErrors] = useState<string[]>([]);
  const [showRates, setShowRates] = useState(false);

  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [instructions, setInstructions] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const [step, setStep] = useState<"prepare" | "review">("prepare");
  const [submissionKey, setSubmissionKey] = useState<string>(() =>
    createSubmissionKey()
  );
  const [submitting, setSubmitting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const configs = useMemo(() => entries.map((e) => e.config), [entries]);
  const summary = useMemo(
    () => calculateOrderSummary(configs, shop.pricing),
    [configs, shop.pricing]
  );

  async function handleFilesChosen(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setSubmitError(null);
    setSubmissionKey(createSubmissionKey());

    const incoming = Array.from(fileList);
    const existingFiles = entries.map((e) => e.file);
    const { accepted, errors } = validateIncomingFiles(incoming, existingFiles);
    setFileErrors(errors);

    if (accepted.length === 0) return;

    const created: SelectedDocEntry[] = await Promise.all(
      accepted.map(async (file, idx) => {
        const detectedPages = await detectPageCountClient(file);
        return {
          file,
          config: {
            id: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
            fileName: file.name,
            fileSize: file.size,
            fileType: file.type || getFileExtension(file.name),
            detectedPages,
            copies: 1,
            colorMode: "bw",
            sideMode: "single",
            paperSize: "A4",
            pageRange: "all",
            finishing: "none",
          },
        };
      })
    );

    setEntries((prev) => [...prev, ...created]);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  function removeDocument(id: string) {
    setSubmitError(null);
    setSubmissionKey(createSubmissionKey());
    setEntries((prev) => prev.filter((item) => item.config.id !== id));
  }

  function updateConfig(
    id: string,
    updater: (prev: DocumentPrintConfig) => DocumentPrintConfig
  ) {
    setSubmitError(null);
    setSubmissionKey(createSubmissionKey());
    setEntries((prev) =>
      prev.map((item) =>
        item.config.id === id ? { ...item, config: updater(item.config) } : item
      )
    );
  }

  function handleProceedToReview() {
    setFormError(null);
    setSubmitError(null);

    if (entries.length === 0) {
      setFormError(
        "Please select at least one document (PDF, DOCX, JPG, or PNG)."
      );
      uploadSectionRef.current?.scrollIntoView({ behavior: "smooth" });
      return;
    }

    if (summary.hasInvalidRange) {
      setFormError(
        "Please fix the invalid page range highlighted on your document(s)."
      );
      return;
    }

    if (customerName.trim().length < 2) {
      setFormError("Please enter your name (at least 2 characters).");
      return;
    }

    const digitsOnly = customerPhone.replace(/\D/g, "");
    if (digitsOnly.length < 7 || digitsOnly.length > 15) {
      setFormError("Please enter a valid mobile number (7–15 digits).");
      return;
    }

    setStep("review");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function handleOrderSubmit() {
    if (submitting) return;
    setSubmitError(null);
    setSubmitting(true);
    setUploadProgress(5);

    try {
      const formData = new FormData();
      formData.append("shopId", shop.shopId);
      formData.append("customerName", customerName.trim());
      formData.append("customerPhone", customerPhone.trim());
      formData.append("specialInstructions", instructions.trim());
      formData.append("idempotencyKey", submissionKey);
      formData.append(
        "preferences",
        JSON.stringify(
          entries.map(({ config }) => ({
            copies: config.copies,
            colorMode: config.colorMode,
            sideMode: config.sideMode,
            paperSize: config.paperSize,
            pageRange: config.pageRange,
            finishing: config.finishing,
          }))
        )
      );

      for (const entry of entries) {
        formData.append("files", entry.file, entry.file.name);
      }

      const responseData = await new Promise<{
        order?: { orderId: string };
        error?: string;
      }>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("POST", "/api/orders/submit");

        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable && event.total > 0) {
            const pct = Math.min(
              95,
              Math.max(10, Math.round((event.loaded / event.total) * 95))
            );
            setUploadProgress(pct);
          }
        };

        xhr.onload = () => {
          setUploadProgress(100);
          try {
            const parsed = JSON.parse(xhr.responseText) as {
              order?: { orderId: string };
              error?: string;
            };
            if (xhr.status >= 200 && xhr.status < 300) {
              resolve(parsed);
            } else {
              reject(
                new Error(
                  parsed.error || "Unable to submit order. Please try again."
                )
              );
            }
          } catch {
            reject(new Error("Unexpected server response during upload."));
          }
        };

        xhr.onerror = () => {
          reject(new Error("Network error while uploading documents."));
        };

        xhr.send(formData);
      });

      const orderId = responseData.order?.orderId;
      if (!orderId) {
        throw new Error("Order confirmation ID was not returned by server.");
      }

      router.push(
        `/shop/${encodeURIComponent(shop.shopId)}/confirmation/${encodeURIComponent(orderId)}`
      );
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : "Failed to submit print order. Please try again."
      );
      setSubmitting(false);
      setUploadProgress(0);
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-emerald-50/70 via-background to-background pb-28">
      {/* Top Mobile Shop Header */}
      <header className="border-b bg-slate-900 text-white">
        <div className="mx-auto max-w-2xl px-4 py-5">
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex items-center gap-2 text-sm font-bold tracking-wide text-emerald-400">
              <Printer className="h-4 w-4" />
              PRINT EASY
            </div>
            <Badge className="border-emerald-500/40 bg-emerald-600/20 text-emerald-300">
              Pay at Counter Only
            </Badge>
          </div>

          <h1 className="mt-2.5 text-2xl font-bold tracking-tight">
            {shop.shopName}
          </h1>

          <div className="mt-2 flex flex-col gap-1 text-xs text-slate-300 sm:flex-row sm:flex-wrap sm:items-center sm:gap-4">
            <span className="inline-flex items-start gap-1.5">
              <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
              <span>{shop.address}</span>
            </span>
            <a
              href={`tel:${shop.phone}`}
              className="inline-flex items-center gap-1.5 font-medium text-emerald-300 hover:underline"
            >
              <Phone className="h-3.5 w-3.5 shrink-0" />
              <span>{shop.phone}</span>
            </a>
          </div>

          <div className="mt-4 flex flex-wrap gap-2.5">
            {step === "prepare" && (
              <Button
                type="button"
                size="sm"
                onClick={() =>
                  uploadSectionRef.current?.scrollIntoView({ behavior: "smooth" })
                }
              >
                <Upload className="h-4 w-4" />
                Upload Documents
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setShowRates((s) => !s)}
              className="border-slate-700 bg-slate-800 text-slate-100 hover:bg-slate-700 hover:text-white"
            >
              View Shop Rates
              {showRates ? (
                <ChevronUp className="h-4 w-4" />
              ) : (
                <ChevronDown className="h-4 w-4" />
              )}
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-2xl space-y-5 px-4 pt-5">
        {/* Step Progress */}
        <div className="grid grid-cols-2 gap-2 rounded-xl border bg-card p-1.5 text-xs font-semibold shadow-sm">
          <button
            type="button"
            disabled={submitting}
            onClick={() => setStep("prepare")}
            className={`rounded-lg px-3 py-2 text-center transition-colors ${
              step === "prepare"
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-secondary"
            }`}
          >
            1. Select Files &amp; Preferences
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => {
              if (entries.length > 0 && !summary.hasInvalidRange) {
                handleProceedToReview();
              }
            }}
            className={`rounded-lg px-3 py-2 text-center transition-colors ${
              step === "review"
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-secondary"
            }`}
          >
            2. Review Order ({entries.length})
          </button>
        </div>

        {/* Collapsible Shop Rate Card */}
        {showRates && (
          <Card className="border-emerald-200">
            <CardHeader className="pb-3">
              <CardTitle className="text-base">
                {shop.shopName} — Printing &amp; Service Rates
              </CardTitle>
            </CardHeader>
            <CardContent className="grid gap-2 text-sm sm:grid-cols-2">
              <div className="flex justify-between rounded-lg bg-secondary/50 px-3 py-2">
                <span>A4 B&amp;W Single</span>
                <span className="font-semibold">
                  ₹{shop.pricing.bwSinglePerPage}/page
                </span>
              </div>
              <div className="flex justify-between rounded-lg bg-secondary/50 px-3 py-2">
                <span>A4 B&amp;W Double</span>
                <span className="font-semibold">
                  ₹{shop.pricing.bwDoublePerPage}/sheet
                </span>
              </div>
              <div className="flex justify-between rounded-lg bg-secondary/50 px-3 py-2">
                <span>A4 Colour Single</span>
                <span className="font-semibold">
                  ₹{shop.pricing.colorSinglePerPage}/page
                </span>
              </div>
              <div className="flex justify-between rounded-lg bg-secondary/50 px-3 py-2">
                <span>A4 Colour Double</span>
                <span className="font-semibold">
                  ₹{shop.pricing.colorDoublePerPage}/sheet
                </span>
              </div>
              <div className="flex justify-between rounded-lg bg-secondary/50 px-3 py-2">
                <span>Spiral Binding</span>
                <span className="font-semibold">
                  ₹{shop.pricing.spiralBinding}/book
                </span>
              </div>
              <div className="flex justify-between rounded-lg bg-secondary/50 px-3 py-2">
                <span>A4 Lamination</span>
                <span className="font-semibold">
                  ₹{shop.pricing.laminationA4}/page
                </span>
              </div>
              {shop.pricing.additionalServices?.map((svc, idx) => (
                <div
                  key={`${svc.name}-${idx}`}
                  className="flex justify-between rounded-lg bg-secondary/50 px-3 py-2 sm:col-span-2"
                >
                  <span>
                    {svc.name} ({svc.unit})
                  </span>
                  <span className="font-semibold">₹{svc.price}</span>
                </div>
              ))}
            </CardContent>
          </Card>
        )}

        {step === "prepare" ? (
          <>
            {/* Basic Instructions */}
            <div className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs text-emerald-950">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
              <div>
                <p className="font-semibold">How it works</p>
                <p className="mt-0.5 text-emerald-900/90">
                  1. Select PDF, DOCX, JPG, or PNG files (max{" "}
                  {MAX_FILE_SIZE_MB} MB each, up to {MAX_FILES_PER_ORDER} files).
                  2. Choose copies and B&amp;W / Colour options. 3. Pay Cash or
                  UPI directly at the shop counter when collecting your prints.
                </p>
              </div>
            </div>

            {/* Document Upload Box */}
            <Card ref={uploadSectionRef}>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center justify-between text-base">
                  <span>Select Documents</span>
                  <Badge variant="secondary">
                    {entries.length} / {MAX_FILES_PER_ORDER}
                  </Badge>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept=".pdf,.docx,.jpg,.jpeg,.png,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/jpeg,image/png"
                  className="hidden"
                  onChange={(e) => handleFilesChosen(e.target.files)}
                />

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex w-full flex-col items-center justify-center rounded-xl border-2 border-dashed border-emerald-400/70 bg-emerald-50/40 px-4 py-8 text-center transition-colors hover:bg-emerald-50 active:scale-[0.99]"
                >
                  <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm">
                    <Upload className="h-6 w-6" />
                  </div>
                  <p className="mt-3 text-sm font-semibold text-foreground">
                    Tap to Choose Documents
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Supports PDF, DOCX, JPG, PNG &bull; Up to {MAX_FILE_SIZE_MB}{" "}
                    MB per file
                  </p>
                </button>

                {fileErrors.length > 0 && (
                  <div className="space-y-1 rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive">
                    {fileErrors.map((err, i) => (
                      <p key={i} className="flex items-start gap-1.5">
                        <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>{err}</span>
                      </p>
                    ))}
                  </div>
                )}

                {entries.length > 0 && (
                  <div className="space-y-4 pt-1">
                    {entries.map(({ config }) => {
                      const breakdown = calculateDocumentCost(
                        config,
                        shop.pricing
                      );
                      const isCustomRange =
                        config.pageRange.trim().toLowerCase() !== "all";

                      return (
                        <div
                          key={config.id}
                          className="rounded-xl border bg-card p-4 shadow-sm"
                        >
                          <div className="flex items-start justify-between gap-3 border-b pb-3">
                            <div className="flex min-w-0 items-start gap-2.5">
                              <FileText className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
                              <div className="min-w-0">
                                <p className="truncate text-sm font-semibold text-foreground">
                                  {config.fileName}
                                </p>
                                <p className="mt-0.5 text-xs text-muted-foreground">
                                  {formatFileSize(config.fileSize)} &bull;{" "}
                                  {config.detectedPages !== null
                                    ? `${config.detectedPages} page(s)`
                                    : "Pages estimated (DOCX)"}
                                </p>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => removeDocument(config.id)}
                              className="rounded-lg p-2 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                              aria-label={`Remove ${config.fileName}`}
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>

                          <div className="mt-3.5 space-y-3.5">
                            <div className="grid grid-cols-2 gap-3">
                              <div>
                                <Label className="text-xs text-muted-foreground">
                                  Copies
                                </Label>
                                <div className="mt-1.5 flex items-center gap-1.5">
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="icon"
                                    className="h-10 w-10 shrink-0"
                                    onClick={() =>
                                      updateConfig(config.id, (c) => ({
                                        ...c,
                                        copies: Math.max(1, c.copies - 1),
                                      }))
                                    }
                                    aria-label="Decrease copies"
                                  >
                                    <Minus className="h-4 w-4" />
                                  </Button>
                                  <Input
                                    type="number"
                                    min={1}
                                    max={500}
                                    value={config.copies}
                                    onChange={(e) => {
                                      const val = Math.max(
                                        1,
                                        Math.min(500, Number(e.target.value) || 1)
                                      );
                                      updateConfig(config.id, (c) => ({
                                        ...c,
                                        copies: val,
                                      }));
                                    }}
                                    className="h-10 text-center font-semibold"
                                  />
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="icon"
                                    className="h-10 w-10 shrink-0"
                                    onClick={() =>
                                      updateConfig(config.id, (c) => ({
                                        ...c,
                                        copies: Math.min(500, c.copies + 1),
                                      }))
                                    }
                                    aria-label="Increase copies"
                                  >
                                    <Plus className="h-4 w-4" />
                                  </Button>
                                </div>
                              </div>

                              <div>
                                <Label className="text-xs text-muted-foreground">
                                  Paper Size
                                </Label>
                                <div className="mt-1.5 flex h-10 items-center justify-center rounded-lg border bg-secondary/50 text-sm font-semibold">
                                  A4 Standard
                                </div>
                              </div>
                            </div>

                            <div>
                              <Label className="text-xs text-muted-foreground">
                                Print Colour
                              </Label>
                              <div className="mt-1.5 grid grid-cols-2 gap-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateConfig(config.id, (c) => ({
                                      ...c,
                                      colorMode: "bw",
                                    }))
                                  }
                                  className={`rounded-lg border px-3 py-2.5 text-xs font-semibold transition-colors ${
                                    config.colorMode === "bw"
                                      ? "border-primary bg-primary text-primary-foreground"
                                      : "bg-background hover:bg-secondary"
                                  }`}
                                >
                                  Black &amp; White (₹
                                  {config.sideMode === "double"
                                    ? shop.pricing.bwDoublePerPage
                                    : shop.pricing.bwSinglePerPage}
                                  )
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateConfig(config.id, (c) => ({
                                      ...c,
                                      colorMode: "color",
                                    }))
                                  }
                                  className={`rounded-lg border px-3 py-2.5 text-xs font-semibold transition-colors ${
                                    config.colorMode === "color"
                                      ? "border-primary bg-primary text-primary-foreground"
                                      : "bg-background hover:bg-secondary"
                                  }`}
                                >
                                  Colour (₹
                                  {config.sideMode === "double"
                                    ? shop.pricing.colorDoublePerPage
                                    : shop.pricing.colorSinglePerPage}
                                  )
                                </button>
                              </div>
                            </div>

                            <div>
                              <Label className="text-xs text-muted-foreground">
                                Sides
                              </Label>
                              <div className="mt-1.5 grid grid-cols-2 gap-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateConfig(config.id, (c) => ({
                                      ...c,
                                      sideMode: "single",
                                    }))
                                  }
                                  className={`rounded-lg border px-3 py-2.5 text-xs font-semibold transition-colors ${
                                    config.sideMode === "single"
                                      ? "border-primary bg-primary text-primary-foreground"
                                      : "bg-background hover:bg-secondary"
                                  }`}
                                >
                                  Single-Sided
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateConfig(config.id, (c) => ({
                                      ...c,
                                      sideMode: "double",
                                    }))
                                  }
                                  className={`rounded-lg border px-3 py-2.5 text-xs font-semibold transition-colors ${
                                    config.sideMode === "double"
                                      ? "border-primary bg-primary text-primary-foreground"
                                      : "bg-background hover:bg-secondary"
                                  }`}
                                >
                                  Double-Sided
                                </button>
                              </div>
                            </div>

                            <div>
                              <div className="flex items-center justify-between">
                                <Label className="text-xs text-muted-foreground">
                                  Page Range
                                </Label>
                                <div className="flex gap-2 text-xs">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateConfig(config.id, (c) => ({
                                        ...c,
                                        pageRange: "all",
                                      }))
                                    }
                                    className={`font-medium ${
                                      !isCustomRange
                                        ? "text-primary underline"
                                        : "text-muted-foreground"
                                    }`}
                                  >
                                    All Pages
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateConfig(config.id, (c) => ({
                                        ...c,
                                        pageRange:
                                          c.pageRange.toLowerCase() === "all"
                                            ? config.detectedPages
                                              ? `1-${config.detectedPages}`
                                              : "1-2"
                                            : c.pageRange,
                                      }))
                                    }
                                    className={`font-medium ${
                                      isCustomRange
                                        ? "text-primary underline"
                                        : "text-muted-foreground"
                                    }`}
                                  >
                                    Custom
                                  </button>
                                </div>
                              </div>
                              {isCustomRange && (
                                <div className="mt-1.5">
                                  <Input
                                    placeholder="e.g. 1-5, 8"
                                    value={config.pageRange}
                                    onChange={(e) =>
                                      updateConfig(config.id, (c) => ({
                                        ...c,
                                        pageRange: e.target.value,
                                      }))
                                    }
                                  />
                                  {!breakdown.rangeValid &&
                                    breakdown.rangeError && (
                                      <p className="mt-1 text-xs text-destructive">
                                        {breakdown.rangeError}
                                      </p>
                                    )}
                                </div>
                              )}
                            </div>

                            <div>
                              <Label className="text-xs text-muted-foreground">
                                Finishing / Extras
                              </Label>
                              <div className="mt-1.5 grid grid-cols-3 gap-2">
                                {(
                                  [
                                    { key: "none", label: "Standard" },
                                    {
                                      key: "spiralBinding",
                                      label: `Spiral (+₹${shop.pricing.spiralBinding})`,
                                    },
                                    {
                                      key: "laminationA4",
                                      label: `Laminate (+₹${shop.pricing.laminationA4}/pg)`,
                                    },
                                  ] as Array<{
                                    key: FinishingOption;
                                    label: string;
                                  }>
                                ).map((opt) => (
                                  <button
                                    key={opt.key}
                                    type="button"
                                    onClick={() =>
                                      updateConfig(config.id, (c) => ({
                                        ...c,
                                        finishing: opt.key,
                                      }))
                                    }
                                    className={`rounded-lg border px-2 py-2 text-[11px] font-semibold transition-colors ${
                                      config.finishing === opt.key
                                        ? "border-primary bg-accent text-accent-foreground"
                                        : "bg-background text-muted-foreground hover:bg-secondary"
                                    }`}
                                  >
                                    {opt.label}
                                  </button>
                                ))}
                              </div>
                            </div>

                            <div className="flex items-center justify-between rounded-lg bg-secondary/60 px-3 py-2 text-xs">
                              <span className="text-muted-foreground">
                                Estimated Cost ({breakdown.pagesToPrint} pg ×{" "}
                                {config.copies} cop.)
                              </span>
                              <span className="text-sm font-bold text-foreground">
                                ₹{breakdown.totalCost.toFixed(2)}
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Customer Info Card */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Your Details</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="custName">Your Name *</Label>
                  <Input
                    id="custName"
                    placeholder="Enter your full name"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="custPhone">Mobile Number *</Label>
                  <Input
                    id="custPhone"
                    type="tel"
                    placeholder="e.g., 9876543210"
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="custNote">
                    Special Instructions (Optional)
                  </Label>
                  <textarea
                    id="custNote"
                    rows={2}
                    placeholder="e.g., Print first page in colour, staple together..."
                    value={instructions}
                    onChange={(e) => setInstructions(e.target.value)}
                    className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                </div>

                {formError && (
                  <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{formError}</span>
                  </div>
                )}
              </CardContent>
            </Card>
          </>
        ) : (
          <div className="space-y-5">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between pb-3">
                <CardTitle className="text-base">Review Print Order</CardTitle>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={submitting}
                  onClick={() => setStep("prepare")}
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  Edit Selections
                </Button>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="rounded-lg bg-secondary/50 p-3 text-xs">
                  <p className="font-semibold text-foreground">
                    Customer: {customerName} ({customerPhone})
                  </p>
                  {instructions.trim() && (
                    <p className="mt-1 text-muted-foreground">
                      Note: {instructions}
                    </p>
                  )}
                </div>

                <div className="divide-y rounded-xl border">
                  {entries.map(({ config }) => {
                    const cost = calculateDocumentCost(config, shop.pricing);
                    return (
                      <div key={config.id} className="space-y-1 p-3.5 text-xs">
                        <div className="flex items-start justify-between gap-2">
                          <p className="font-semibold text-foreground">
                            {config.fileName}
                          </p>
                          <p className="font-bold text-foreground">
                            ₹{cost.totalCost.toFixed(2)}
                          </p>
                        </div>
                        <p className="text-muted-foreground">
                          {config.colorMode === "color" ? "Colour" : "B&W"} &bull;{" "}
                          {config.sideMode === "double"
                            ? "Double-Sided"
                            : "Single-Sided"}{" "}
                          &bull; {config.paperSize} &bull; {config.copies}{" "}
                          cop. &bull; Pages: {config.pageRange} (
                          {config.detectedPages === null ? "est. " : ""}
                          {cost.pagesToPrint} pg)
                          {config.finishing !== "none"
                            ? ` • ${
                                config.finishing === "spiralBinding"
                                  ? "Spiral Binding"
                                  : "A4 Lamination"
                              }`
                            : ""}
                        </p>
                      </div>
                    );
                  })}
                </div>

                <div className="space-y-1.5 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
                  <div className="flex justify-between text-xs text-emerald-900">
                    <span>
                      Documents: {summary.totalDocuments} &bull; Total Copies:{" "}
                      {summary.totalCopies}
                    </span>
                    <span>
                      {summary.hasEstimatedPageCount
                        ? "Includes estimated DOCX pages"
                        : `${summary.totalPages} detected page(s)`}
                    </span>
                  </div>
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-sm font-bold text-emerald-950">
                      Total Estimated Amount
                    </span>
                    <span className="text-xl font-bold text-emerald-700">
                      ₹{summary.totalEstimatedAmount.toFixed(2)}
                    </span>
                  </div>
                </div>

                <div className="flex items-start gap-2 rounded-lg border bg-card p-3 text-xs text-muted-foreground">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                  <span>
                    <strong>Offline Payment Only:</strong> No online payment is
                    charged. Pay via <strong>Cash or UPI</strong> directly at{" "}
                    {shop.shopName} when picking up your prints.
                  </span>
                </div>

                {submitting && (
                  <div className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50/50 p-3">
                    <div className="flex items-center justify-between text-xs font-medium text-emerald-900">
                      <span>Uploading documents securely...</span>
                      <span>{uploadProgress}%</span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-emerald-200">
                      <div
                        className="h-full bg-primary transition-all duration-200"
                        style={{ width: `${uploadProgress}%` }}
                      />
                    </div>
                  </div>
                )}

                {submitError && (
                  <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{submitError}</span>
                  </div>
                )}

                <Button
                  type="button"
                  size="lg"
                  className="w-full"
                  disabled={submitting}
                  onClick={handleOrderSubmit}
                >
                  {submitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Submitting Print Request...
                    </>
                  ) : (
                    <>
                      <Send className="h-4 w-4" />
                      Submit Print Request
                    </>
                  )}
                </Button>
              </CardContent>
            </Card>
          </div>
        )}
      </main>

      {step === "prepare" && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t bg-card/95 px-4 py-3 shadow-lg backdrop-blur-sm">
          <div className="mx-auto flex max-w-2xl items-center justify-between gap-3">
            <div>
              <p className="text-xs text-muted-foreground">
                {summary.totalDocuments} document(s) &bull;{" "}
                {summary.totalCopies} copy/copies
              </p>
              <p className="text-base font-bold text-foreground">
                Est. ₹{summary.totalEstimatedAmount.toFixed(2)}
              </p>
            </div>
            <Button
              type="button"
              size="lg"
              onClick={handleProceedToReview}
              disabled={entries.length === 0}
            >
              Review Order
              <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
