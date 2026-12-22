import { jwtVerify } from "jose";
import { connectDB } from "./db";
import { User } from "../models/User";
import { Shop } from "../models/Shop";

export const AUTH_COOKIE_NAME = "print_easy_session";

export interface VerifiedOwnerSession {
  userId: string;
  name: string;
  email: string;
  shopId: string | null;
}

export function extractSessionTokenFromCookie(
  cookieHeader?: string | null
): string | null {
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

export async function verifyOwnerSessionFromToken(
  token: string | null
): Promise<VerifiedOwnerSession | null> {
  if (!token) return null;

  const secret = process.env.JWT_SECRET?.trim();
  if (!secret || secret.startsWith("replace-with-") || secret.length < 32) {
    return null;
  }

  try {
    const { payload } = await jwtVerify(
      token,
      new TextEncoder().encode(secret),
      { algorithms: ["HS256"] }
    );

    if (
      typeof payload.sub !== "string" ||
      typeof payload.email !== "string" ||
      typeof payload.tokenVersion !== "number"
    ) {
      return null;
    }

    await connectDB();
    const user = await User.findById(payload.sub).lean();
    if (!user || user.tokenVersion !== payload.tokenVersion) {
      return null;
    }

    const shop = await Shop.findOne(
      { ownerId: user._id },
      { shopId: 1 }
    ).lean();

    return {
      userId: user._id.toString(),
      name: user.name,
      email: user.email,
      shopId: shop?.shopId ?? user.shopId ?? null,
    };
  } catch {
    return null;
  }
}

export async function verifyOwnerSessionFromCookieHeader(
  cookieHeader?: string | null
): Promise<VerifiedOwnerSession | null> {
  const token = extractSessionTokenFromCookie(cookieHeader);
  return verifyOwnerSessionFromToken(token);
}
