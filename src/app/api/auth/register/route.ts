import { NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { User } from "@/models/User";
import { registerSchema } from "@/lib/validations/auth";
import { hashPassword, setAuthCookie, signAuthToken } from "@/lib/auth";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { handleApiError } from "@/lib/api-error";

export async function POST(req: Request) {
  try {
    const ip = getClientIp(req);
    const limit = checkRateLimit("auth:register", ip, { maxRequests: 10 });
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Too many registration attempts. Please try again later." },
        {
          status: 429,
          headers: { "Retry-After": String(limit.retryAfterSeconds) },
        }
      );
    }

    const body = await req.json();
    const parsed = registerSchema.parse(body);

    await connectDB();

    const existing = await User.findOne({ email: parsed.email }).lean();
    if (existing) {
      return NextResponse.json(
        { error: "An account with this email already exists." },
        { status: 409 }
      );
    }

    const passwordHash = await hashPassword(parsed.password);
    const createdUser = await User.create({
      name: parsed.name,
      email: parsed.email,
      passwordHash,
      shopId: null,
      tokenVersion: 0,
    });

    const token = await signAuthToken({
      userId: createdUser._id.toString(),
      email: createdUser.email,
      tokenVersion: createdUser.tokenVersion,
    });

    const res = NextResponse.json(
      {
        user: {
          id: createdUser._id.toString(),
          name: createdUser.name,
          email: createdUser.email,
          shopId: createdUser.shopId,
          createdAt: createdUser.createdAt,
        },
      },
      { status: 201 }
    );

    setAuthCookie(res, token, req);
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}
