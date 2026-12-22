import crypto from "crypto";
import bcrypt from "bcryptjs";
import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { User } from "@/models/User";

export const AUTH_COOKIE_NAME = "print_easy_session";
const BCRYPT_ROUNDS = 12;
const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 7; // 7 days

export class AuthError extends Error {
  readonly status: number;
  constructor(message: string, status = 401) {
    super(message);
    this.name = "AuthError";
    this.status = status;
  }
}

export class AuthConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthConfigError";
  }
}

export interface SessionTokenPayload {
  userId: string;
  email: string;
  tokenVersion: number;
}

export interface AuthenticatedOwner {
  id: string;
  name: string;
  email: string;
  shopId: string | null;
  createdAt: Date;
}

function getJwtSecretBytes(): Uint8Array {
  const secret = process.env.JWT_SECRET?.trim();
  if (
    !secret ||
    secret.startsWith("replace-with-") ||
    secret.length < 32
  ) {
    throw new AuthConfigError(
      "JWT_SECRET is missing or insecure (must be at least 32 characters). Configure JWT_SECRET in .env.local."
    );
  }
  return new TextEncoder().encode(secret);
}

export async function hashPassword(plainPassword: string): Promise<string> {
  return bcrypt.hash(plainPassword, BCRYPT_ROUNDS);
}

export async function verifyPassword(
  plainPassword: string,
  passwordHash: string
): Promise<boolean> {
  return bcrypt.compare(plainPassword, passwordHash);
}

export async function signAuthToken(
  payload: SessionTokenPayload
): Promise<string> {
  const secret = getJwtSecretBytes();
  const expiresIn = process.env.JWT_EXPIRES_IN?.trim() || "7d";

  return new SignJWT({
    email: payload.email,
    tokenVersion: payload.tokenVersion,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(payload.userId)
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(secret);
}

export async function verifyAuthToken(
  token: string
): Promise<SessionTokenPayload> {
  const secret = getJwtSecretBytes();
  try {
    const { payload } = await jwtVerify(token, secret, {
      algorithms: ["HS256"],
    });
    if (
      typeof payload.sub !== "string" ||
      typeof payload.email !== "string" ||
      typeof payload.tokenVersion !== "number"
    ) {
      throw new AuthError("Invalid authentication session");
    }
    return {
      userId: payload.sub,
      email: payload.email,
      tokenVersion: payload.tokenVersion,
    };
  } catch (err) {
    if (err instanceof AuthError) throw err;
    throw new AuthError("Authentication session expired or invalid");
  }
}

function isHttpsRequest(req?: Request): boolean {
  if (!req) return false;
  const forwardedProto = req.headers.get("x-forwarded-proto");
  if (forwardedProto) {
    return forwardedProto.split(",")[0]?.trim() === "https";
  }
  try {
    return new URL(req.url).protocol === "https:";
  } catch {
    return false;
  }
}

export function setAuthCookie(
  res: NextResponse,
  token: string,
  req?: Request
): void {
  res.cookies.set(AUTH_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: isHttpsRequest(req),
    path: "/",
    maxAge: COOKIE_MAX_AGE_SECONDS,
  });
}

export function clearAuthCookie(res: NextResponse, req?: Request): void {
  res.cookies.set(AUTH_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: isHttpsRequest(req),
    path: "/",
    maxAge: 0,
  });
}

function extractTokenFromCookieHeader(cookieHeader: string | null): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === AUTH_COOKIE_NAME) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

export async function getTokenFromRequest(req?: Request): Promise<string | null> {
  if (req) {
    const fromHeader = extractTokenFromCookieHeader(req.headers.get("cookie"));
    if (fromHeader) return fromHeader;
  }
  try {
    const cookieStore = await cookies();
    return cookieStore.get(AUTH_COOKIE_NAME)?.value ?? null;
  } catch {
    return null;
  }
}

export async function requireAuthenticatedOwner(
  req?: Request
): Promise<AuthenticatedOwner> {
  const token = await getTokenFromRequest(req);
  if (!token) {
    throw new AuthError("Authentication required", 401);
  }

  const payload = await verifyAuthToken(token);
  await connectDB();

  const user = await User.findById(payload.userId).lean();
  if (!user || user.tokenVersion !== payload.tokenVersion) {
    throw new AuthError("Session is no longer valid", 401);
  }

  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    shopId: user.shopId ?? null,
    createdAt: user.createdAt,
  };
}

export function generatePasswordResetToken(): {
  rawToken: string;
  tokenHash: string;
  expiresAt: Date;
} {
  const rawToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashResetToken(rawToken);
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000); // 15 minutes
  return { rawToken, tokenHash, expiresAt };
}

export function hashResetToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}
