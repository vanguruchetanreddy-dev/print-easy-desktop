import fs from "fs";
import fsp from "fs/promises";
import path from "path";

const MAX_LOG_BYTES = 2 * 1024 * 1024; // 2 MB rotation threshold

export function sanitizeLogText(input: string): string {
  if (!input) return "";
  return input
    // Redact MongoDB credentials mongodb://user:pass@host or mongodb+srv://user:pass@host
    .replace(
      /(mongodb(?:\+srv)?:\/\/)([^:@\s]+):([^@\s]+)@/gi,
      "$1***:***@"
    )
    // Redact JWT_SECRET / secret assignments
    .replace(
      /((?:JWT_SECRET|MONGODB_URI|SMTP_PASS|password|token|secret)\s*[:=]\s*)([^\s,;]+)/gi,
      "$1[REDACTED]"
    )
    // Redact session cookies
    .replace(
      /(print_easy_session=)([^;\s]+)/gi,
      "$1[REDACTED]"
    )
    // Redact Bearer auth tokens
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, "$1[REDACTED]");
}

export class DiagnosticsLogger {
  readonly logDir: string;
  readonly logFile: string;
  readonly prevLogFile: string;

  constructor(logDir: string) {
    this.logDir = logDir;
    this.logFile = path.join(logDir, "app.log");
    this.prevLogFile = path.join(logDir, "app.prev.log");
  }

  private ensureDir() {
    if (!fs.existsSync(this.logDir)) {
      fs.mkdirSync(this.logDir, { recursive: true });
    }
  }

  private rotateIfNeeded() {
    try {
      if (!fs.existsSync(this.logFile)) return;
      const st = fs.statSync(this.logFile);
      if (st.size >= MAX_LOG_BYTES) {
        if (fs.existsSync(this.prevLogFile)) {
          fs.unlinkSync(this.prevLogFile);
        }
        fs.renameSync(this.logFile, this.prevLogFile);
      }
    } catch {
      // Best-effort log rotation
    }
  }

  log(
    level: "INFO" | "WARN" | "ERROR",
    component: string,
    message: string
  ): void {
    try {
      this.ensureDir();
      this.rotateIfNeeded();
      const timestamp = new Date().toISOString();
      const clean = sanitizeLogText(message).replace(/\r?\n/g, " | ");
      const line = `[${timestamp}] [${level}] [${component}] ${clean}\n`;
      fs.appendFileSync(this.logFile, line, "utf8");
    } catch {
      // Never throw from logging
    }
  }

  info(component: string, message: string) {
    this.log("INFO", component, message);
  }

  warn(component: string, message: string) {
    this.log("WARN", component, message);
  }

  error(component: string, message: string) {
    this.log("ERROR", component, message);
  }

  async readRecentLines(limit = 120): Promise<string[]> {
    try {
      const content = await fsp.readFile(this.logFile, "utf8");
      const lines = content
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      return lines.slice(-limit).map(sanitizeLogText);
    } catch {
      return [];
    }
  }
}
