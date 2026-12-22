import os from "os";
import QRCode from "qrcode";

function isLocalHostname(urlString: string): boolean {
  try {
    const parsed = new URL(urlString);
    return (
      parsed.hostname === "localhost" ||
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "::1"
    );
  } catch {
    return false;
  }
}

function getFirstLanIPv4(): string | null {
  const interfaces = os.networkInterfaces();
  for (const list of Object.values(interfaces)) {
    if (!list) continue;
    for (const iface of list) {
      if (iface.family === "IPv4" && !iface.internal) {
        return iface.address;
      }
    }
  }
  return null;
}

export interface ResolvedPublicUrl {
  baseUrl: string;
  source: "env" | "request" | "lan";
  isLocalhostWarning: boolean;
}

export function resolvePublicAppUrl(req?: Request): ResolvedPublicUrl {
  const configured =
    process.env.NEXT_PUBLIC_APP_URL?.trim() || process.env.APP_URL?.trim();

  if (configured) {
    const clean = configured.replace(/\/+$/, "");
    return {
      baseUrl: clean,
      source: "env",
      isLocalhostWarning: isLocalHostname(clean),
    };
  }

  if (req) {
    const forwardedHost = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
    const host = forwardedHost || req.headers.get("host")?.trim();
    if (host) {
      const proto =
        req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ||
        (req.url.startsWith("https://") ? "https" : "http");
      const base = `${proto}://${host}`.replace(/\/+$/, "");
      if (!isLocalHostname(base)) {
        return {
          baseUrl: base,
          source: "request",
          isLocalhostWarning: false,
        };
      }
    }
  }

  const lanIp = getFirstLanIPv4();
  const port = process.env.PORT?.trim() || "3000";
  if (lanIp) {
    return {
      baseUrl: `http://${lanIp}:${port}`,
      source: "lan",
      isLocalhostWarning: false,
    };
  }

  const fallback = `http://127.0.0.1:${port}`;
  return {
    baseUrl: fallback,
    source: "lan",
    isLocalhostWarning: true,
  };
}

export function buildShopUploadUrl(shopId: string, req?: Request) {
  const resolved = resolvePublicAppUrl(req);
  const url = `${resolved.baseUrl}/shop/${encodeURIComponent(shopId)}`;
  return {
    url,
    baseUrl: resolved.baseUrl,
    source: resolved.source,
    isLocalhostWarning: resolved.isLocalhostWarning,
  };
}

export async function generateShopQrDataUrl(targetUrl: string): Promise<string> {
  return QRCode.toDataURL(targetUrl, {
    type: "image/png",
    width: 512,
    margin: 2,
    errorCorrectionLevel: "H",
    color: {
      dark: "#0f172a",
      light: "#ffffff",
    },
  });
}

export async function generateShopQrPngBuffer(targetUrl: string): Promise<Buffer> {
  return QRCode.toBuffer(targetUrl, {
    type: "png",
    width: 1024,
    margin: 2,
    errorCorrectionLevel: "H",
    color: {
      dark: "#0f172a",
      light: "#ffffff",
    },
  });
}
