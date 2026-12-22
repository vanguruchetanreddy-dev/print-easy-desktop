"use client";

import { Download, FileText, X } from "lucide-react";
import { Button } from "@/components/ui/button";

export interface PreviewFileTarget {
  fileId: string;
  originalFilename: string;
  fileType: string;
}

export function DocumentPreviewModal({
  file,
  onClose,
}: {
  file: PreviewFileTarget | null;
  onClose: () => void;
}) {
  if (!file) return null;

  const inlineUrl = `/api/owner/files/${encodeURIComponent(file.fileId)}?disposition=inline`;
  const downloadUrl = `/api/owner/files/${encodeURIComponent(file.fileId)}?disposition=attachment`;

  const isPdf =
    file.fileType === "application/pdf" ||
    file.originalFilename.toLowerCase().endsWith(".pdf");
  const isImage =
    file.fileType.startsWith("image/") ||
    /\.(png|jpe?g)$/i.test(file.originalFilename);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${file.originalFilename}`}
    >
      <div className="flex h-[85vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border bg-card shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <FileText className="h-5 w-5 shrink-0 text-primary" />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-foreground">
                {file.originalFilename}
              </p>
              <p className="text-[11px] text-muted-foreground">
                Authenticated shop-scoped preview
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <a href={downloadUrl} download={file.originalFilename}>
              <Button variant="outline" size="sm">
                <Download className="h-4 w-4" />
                Download
              </Button>
            </a>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={onClose}
              aria-label="Close preview"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>

        <div className="flex-1 overflow-auto bg-slate-100 p-4">
          {isPdf ? (
            <iframe
              src={inlineUrl}
              title={file.originalFilename}
              className="h-full w-full rounded-lg border bg-white"
            />
          ) : isImage ? (
            <div className="flex h-full items-center justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={inlineUrl}
                alt={file.originalFilename}
                className="max-h-full max-w-full rounded-lg border bg-white object-contain shadow-sm"
              />
            </div>
          ) : (
            <div className="flex h-full flex-col items-center justify-center rounded-xl border border-dashed bg-card p-8 text-center">
              <FileText className="mb-3 h-12 w-12 text-muted-foreground/60" />
              <h3 className="text-base font-semibold text-foreground">
                In-App Preview Unavailable for This Format
              </h3>
              <p className="mt-1.5 max-w-md text-xs text-muted-foreground">
                DOCX and non-PDF documents cannot be rendered directly in this
                preview pane. Download the original file securely to inspect and
                print it on your Windows PC.
              </p>
              <a
                href={downloadUrl}
                download={file.originalFilename}
                className="mt-5"
              >
                <Button>
                  <Download className="h-4 w-4" />
                  Download {file.originalFilename}
                </Button>
              </a>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
