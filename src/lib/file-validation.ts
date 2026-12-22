export const ALLOWED_EXTENSIONS = [".pdf", ".docx", ".jpg", ".jpeg", ".png"] as const;

export const ALLOWED_MIME_TYPES = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "image/jpeg",
  "image/png",
]);

export const MAX_FILE_SIZE_MB = 25;
export const MAX_FILE_SIZE_BYTES = MAX_FILE_SIZE_MB * 1024 * 1024;
export const MAX_FILES_PER_ORDER = 10;

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function getFileExtension(filename: string): string {
  const dot = filename.lastIndexOf(".");
  if (dot === -1) return "";
  return filename.slice(dot).toLowerCase();
}

export function isSupportedDocumentFile(file: {
  name: string;
  type?: string;
}): boolean {
  const ext = getFileExtension(file.name);
  const extValid = (ALLOWED_EXTENSIONS as readonly string[]).includes(ext);
  if (!extValid) return false;
  // Some mobile browsers leave file.type empty for .docx; allow if extension matches
  if (!file.type) return true;
  return ALLOWED_MIME_TYPES.has(file.type.toLowerCase());
}

export interface FileLike {
  name: string;
  size: number;
  type?: string;
}

export function validateIncomingFiles<T extends FileLike>(
  incoming: T[],
  existing: T[] = []
): { accepted: T[]; errors: string[] } {
  const accepted: T[] = [];
  const errors: string[] = [];

  for (const file of incoming) {
    if (existing.length + accepted.length >= MAX_FILES_PER_ORDER) {
      errors.push(
        `Maximum ${MAX_FILES_PER_ORDER} documents allowed per order ("${file.name}" skipped).`
      );
      continue;
    }

    if (!isSupportedDocumentFile(file)) {
      errors.push(
        `"${file.name}" is not a supported format. Allowed: PDF, DOCX, JPG, PNG.`
      );
      continue;
    }

    if (file.size <= 0) {
      errors.push(`"${file.name}" is empty (0 bytes).`);
      continue;
    }

    if (file.size > MAX_FILE_SIZE_BYTES) {
      errors.push(
        `"${file.name}" (${formatFileSize(file.size)}) exceeds the ${MAX_FILE_SIZE_MB} MB limit.`
      );
      continue;
    }

    const isDuplicate = [...existing, ...accepted].some(
      (f) => f.name === file.name && f.size === file.size
    );
    if (isDuplicate) {
      errors.push(`"${file.name}" is already added.`);
      continue;
    }

    accepted.push(file);
  }

  return { accepted, errors };
}
