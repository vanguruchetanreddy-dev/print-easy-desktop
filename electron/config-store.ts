import crypto from "crypto";
import fs from "fs";
import fsp from "fs/promises";
import path from "path";

export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

export interface PrintEasyPublicSettings {
  dbName: string;
  port: number;
  appUrl: string;
  sofficePath: string;
}

export interface SecureSecretsPayload {
  mongoUri: string;
  jwtSecret: string;
}

export interface SanitizedConfigStatus {
  configured: boolean;
  dbName: string;
  maskedUri: string;
  port: number;
  appUrl: string;
  sofficePath: string;
  encryptedWithDpapi: boolean;
  configCorrupted?: boolean;
  configError?: string | null;
  dataDir: string;
  uploadsDir: string;
  convertedDir: string;
  logsDir: string;
}

export interface AppDataPaths {
  dataDir: string;
  configDir: string;
  secureConfigFile: string;
  settingsFile: string;
  logsDir: string;
  storageRoot: string;
  uploadsDir: string;
  convertedDir: string;
  tmpDir: string;
}

export function resolveAppDataPaths(userDataDir: string): AppDataPaths {
  const dataDir = path.resolve(userDataDir);
  const configDir = path.join(dataDir, "config");
  const storageRoot = path.join(dataDir, "storage");
  return {
    dataDir,
    configDir,
    secureConfigFile: path.join(configDir, "secure-config.json"),
    settingsFile: path.join(configDir, "settings.json"),
    logsDir: path.join(dataDir, "logs"),
    storageRoot,
    uploadsDir: path.join(storageRoot, "uploads"),
    convertedDir: path.join(storageRoot, "converted"),
    tmpDir: path.join(storageRoot, "tmp"),
  };
}

export function validateMongoUriFormat(uri: string): string {
  const trimmed = (uri || "").trim();
  if (!trimmed) {
    throw new Error("MongoDB connection string is required.");
  }
  if (
    trimmed.includes("<username>") ||
    trimmed.includes("<password>") ||
    trimmed.includes("<cluster>")
  ) {
    throw new Error(
      "MongoDB URI still contains placeholder values (<username>, <password>, or <cluster>)."
    );
  }
  const schemeEnd = trimmed.indexOf("://");
  if (
    schemeEnd === -1 ||
    (!trimmed.startsWith("mongodb://") && !trimmed.startsWith("mongodb+srv://"))
  ) {
    throw new Error("MongoDB URI must start with mongodb:// or mongodb+srv://.");
  }
  const afterScheme = trimmed.slice(schemeEnd + 3);
  const pathStart = afterScheme.indexOf("/");
  const authority =
    pathStart === -1 ? afterScheme : afterScheme.slice(0, pathStart);
  const atCount = (authority.match(/@/g) || []).length;
  if (atCount > 1) {
    throw new Error(
      "MongoDB URI contains an unencoded '@' in username or password. Encode '@' as '%40'."
    );
  }
  return trimmed;
}

export function maskMongoUri(uri?: string | null): string {
  const trimmed = (uri || "").trim();
  if (!trimmed) return "";
  try {
    const schemeEnd = trimmed.indexOf("://");
    if (schemeEnd === -1) return "***";
    const scheme = trimmed.slice(0, schemeEnd + 3);
    const rest = trimmed.slice(schemeEnd + 3);
    const atIdx = rest.indexOf("@");
    const hostAndPath = atIdx === -1 ? rest : rest.slice(atIdx + 1);
    const queryIdx = hostAndPath.indexOf("?");
    const cleanHostPath =
      queryIdx === -1 ? hostAndPath : hostAndPath.slice(0, queryIdx);
    return atIdx === -1
      ? `${scheme}${cleanHostPath}`
      : `${scheme}***:***@${cleanHostPath}`;
  } catch {
    return "***";
  }
}

export function detectLibreOfficeOnSystem(explicitPath?: string): {
  available: boolean;
  engine: "libreoffice" | null;
  executablePath: string | null;
  installInstructions: string;
} {
  const installInstructions =
    "Install LibreOffice on Windows (e.g. `winget install TheDocumentFoundation.LibreOffice` or download from https://www.libreoffice.org/download/), then verify or browse to soffice.exe.";

  const custom = explicitPath?.trim() || process.env.SOFFICE_PATH?.trim();
  if (custom) {
    if (fs.existsSync(custom)) {
      return {
        available: true,
        engine: "libreoffice",
        executablePath: custom,
        installInstructions,
      };
    }
    return {
      available: false,
      engine: null,
      executablePath: null,
      installInstructions,
    };
  }

  const candidates =
    process.platform === "win32"
      ? [
          "C:\\Program Files\\LibreOffice\\program\\soffice.exe",
          "C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe",
        ]
      : ["/usr/bin/soffice", "/usr/bin/libreoffice", "/usr/local/bin/soffice"];

  for (const c of candidates) {
    if (fs.existsSync(c)) {
      return {
        available: true,
        engine: "libreoffice",
        executablePath: c,
        installInstructions,
      };
    }
  }

  const pathEnv = process.env.PATH || "";
  const names =
    process.platform === "win32"
      ? ["soffice.exe", "soffice.com"]
      : ["soffice", "libreoffice"];

  for (const dir of pathEnv.split(path.delimiter)) {
    const t = dir.trim();
    if (!t) continue;
    for (const name of names) {
      const full = path.join(t, name);
      if (fs.existsSync(full)) {
        return {
          available: true,
          engine: "libreoffice",
          executablePath: full,
          installInstructions,
        };
      }
    }
  }

  return {
    available: false,
    engine: null,
    executablePath: null,
    installInstructions,
  };
}

export class SecureConfigStore {
  readonly paths: AppDataPaths;
  private readonly safeStorage: SafeStorageLike;
  private lastConfigCorrupted = false;
  private lastConfigError: string | null = null;

  constructor(userDataDir: string, safeStorageAdapter: SafeStorageLike) {
    this.paths = resolveAppDataPaths(userDataDir);
    this.safeStorage = safeStorageAdapter;
  }

  private async quarantineCorruptedFile(filePath: string, reason: string) {
    this.lastConfigCorrupted = true;
    this.lastConfigError = reason;
    const backupPath = `${filePath}.corrupted-${Date.now()}.bak`;
    await fsp.rename(filePath, backupPath).catch(() => {});
  }

  private async ensureDirs() {
    await Promise.all([
      fsp.mkdir(this.paths.configDir, { recursive: true }),
      fsp.mkdir(this.paths.logsDir, { recursive: true }),
      fsp.mkdir(this.paths.uploadsDir, { recursive: true }),
      fsp.mkdir(this.paths.convertedDir, { recursive: true }),
      fsp.mkdir(this.paths.tmpDir, { recursive: true }),
    ]);
  }

  async loadPublicSettings(): Promise<PrintEasyPublicSettings> {
    try {
      const raw = await fsp.readFile(this.paths.settingsFile, "utf8");
      const parsed = JSON.parse(raw) as Partial<PrintEasyPublicSettings>;
      return {
        dbName: parsed.dbName?.trim() || "print_easy",
        port:
          typeof parsed.port === "number" &&
          parsed.port >= 1024 &&
          parsed.port <= 65535
            ? parsed.port
            : 3000,
        appUrl: parsed.appUrl?.trim() || "",
        sofficePath: parsed.sofficePath?.trim() || "",
      };
    } catch (err) {
      if (
        !(
          typeof err === "object" &&
          err !== null &&
          "code" in err &&
          (err as { code?: string }).code === "ENOENT"
        )
      ) {
        await this.quarantineCorruptedFile(
          this.paths.settingsFile,
          "Settings file (settings.json) was corrupted and quarantined cleanly. Default port/settings restored."
        );
      }
      return {
        dbName: process.env.MONGODB_DB_NAME?.trim() || "print_easy",
        port: parseInt(process.env.PORT || "3000", 10) || 3000,
        appUrl: process.env.NEXT_PUBLIC_APP_URL?.trim() || "",
        sofficePath: process.env.SOFFICE_PATH?.trim() || "",
      };
    }
  }

  async savePublicSettings(next: PrintEasyPublicSettings): Promise<void> {
    await this.ensureDirs();
    await fsp.writeFile(
      this.paths.settingsFile,
      JSON.stringify(
        {
          dbName: next.dbName.trim() || "print_easy",
          port: next.port,
          appUrl: next.appUrl.trim(),
          sofficePath: next.sofficePath.trim(),
        },
        null,
        2
      ),
      "utf8"
    );
  }

  async loadSecrets(): Promise<SecureSecretsPayload> {
    try {
      const raw = await fsp.readFile(this.paths.secureConfigFile, "utf8");
      const parsed = JSON.parse(raw) as {
        version?: number;
        scheme?: string;
        ciphertext?: string;
      };
      if (parsed.scheme !== "dpapi" || !parsed.ciphertext) {
        return { mongoUri: "", jwtSecret: "" };
      }
      if (!this.safeStorage.isEncryptionAvailable()) {
        throw new Error(
          "Windows secure storage (DPAPI) is currently unavailable to decrypt configuration."
        );
      }
      const decrypted = this.safeStorage.decryptString(
        Buffer.from(parsed.ciphertext, "base64")
      );
      const data = JSON.parse(decrypted) as Partial<SecureSecretsPayload>;
      return {
        mongoUri: data.mongoUri?.trim() || "",
        jwtSecret: data.jwtSecret?.trim() || "",
      };
    } catch (err) {
      if (
        typeof err === "object" &&
        err !== null &&
        "code" in err &&
        (err as { code?: string }).code === "ENOENT"
      ) {
        return { mongoUri: "", jwtSecret: "" };
      }
      // If DPAPI decryption or JSON fails on disk, quarantine rather than crashing permanently
      await this.quarantineCorruptedFile(
        this.paths.secureConfigFile,
        "Encrypted configuration (secure-config.json) was unreadable or created under a different Windows user profile. Re-enter MongoDB configuration cleanly."
      );
      return { mongoUri: "", jwtSecret: "" };
    }
  }

  async ensureJwtSecret(): Promise<string> {
    const existing = await this.loadSecrets().catch(() => ({
      mongoUri: "",
      jwtSecret: "",
    }));
    if (existing.jwtSecret && existing.jwtSecret.length >= 32) {
      return existing.jwtSecret;
    }
    const generated = crypto.randomBytes(32).toString("hex");
    await this.saveSecrets({
      mongoUri: existing.mongoUri,
      jwtSecret: generated,
    });
    return generated;
  }

  async saveSecrets(payload: Partial<SecureSecretsPayload>): Promise<void> {
    if (!this.safeStorage.isEncryptionAvailable()) {
      throw new Error(
        "Secure OS credential encryption (Windows DPAPI) is unavailable. Refusing to store plaintext database credentials."
      );
    }
    await this.ensureDirs();
    const current = await this.loadSecrets().catch(() => ({
      mongoUri: "",
      jwtSecret: "",
    }));

    const merged: SecureSecretsPayload = {
      mongoUri:
        payload.mongoUri !== undefined
          ? payload.mongoUri.trim()
          : current.mongoUri,
      jwtSecret:
        payload.jwtSecret && payload.jwtSecret.length >= 32
          ? payload.jwtSecret.trim()
          : current.jwtSecret || crypto.randomBytes(32).toString("hex"),
    };

    const encrypted = this.safeStorage.encryptString(JSON.stringify(merged));
    await fsp.writeFile(
      this.paths.secureConfigFile,
      JSON.stringify(
        {
          version: 1,
          scheme: "dpapi",
          ciphertext: encrypted.toString("base64"),
          updatedAt: new Date().toISOString(),
        },
        null,
        2
      ),
      "utf8"
    );
    this.lastConfigCorrupted = false;
    this.lastConfigError = null;
  }

  async getSanitizedStatus(
    envFallbackMongoUri?: string
  ): Promise<SanitizedConfigStatus> {
    const [settings, secrets] = await Promise.all([
      this.loadPublicSettings(),
      this.loadSecrets().catch(() => ({ mongoUri: "", jwtSecret: "" })),
    ]);

    const effectiveUri =
      secrets.mongoUri || envFallbackMongoUri?.trim() || "";
    let validMongo = false;
    if (effectiveUri) {
      try {
        validateMongoUriFormat(effectiveUri);
        validMongo = true;
      } catch {
        validMongo = false;
      }
    }

    return {
      configured: validMongo,
      dbName: settings.dbName || "print_easy",
      maskedUri: maskMongoUri(effectiveUri),
      port: settings.port,
      appUrl: settings.appUrl,
      sofficePath: settings.sofficePath,
      encryptedWithDpapi: this.safeStorage.isEncryptionAvailable(),
      configCorrupted: this.lastConfigCorrupted,
      configError: this.lastConfigError,
      dataDir: this.paths.dataDir,
      uploadsDir: this.paths.uploadsDir,
      convertedDir: this.paths.convertedDir,
      logsDir: this.paths.logsDir,
    };
  }
}
