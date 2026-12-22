import { NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { User } from "@/models/User";
import { resetPasswordSchema } from "@/lib/validations/auth";
import { hashPassword, hashResetToken } from "@/lib/auth";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { handleApiError } from "@/lib/api-error";

export async function POST(req: Request) {
  try {
    const ip = getClientIp(req);
    const limit = checkRateLimit("auth:reset-password", ip, {
      maxRequests: 10,
    });
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Too many reset attempts. Please try again later." },
        {
          status: 429,
          headers: { "Retry-After": String(limit.retryAfterSeconds) },
        }
      );
    }

    const body = await req.json();
    const parsed = resetPasswordSchema.parse(body);

    await connectDB();

    const tokenHash = hashResetToken(parsed.token);
    const user = await User.findOne({
      resetPasswordTokenHash: tokenHash,
      resetPasswordExpiresAt: { $gt: new Date() },
    }).select("+resetPasswordTokenHash +resetPasswordExpiresAt");

    if (!user) {
      return NextResponse.json(
        { error: "Password reset token is invalid or has expired." },
        { status: 400 }
      );
    }

    user.passwordHash = await hashPassword(parsed.newPassword);
    user.resetPasswordTokenHash = null;
    user.resetPasswordExpiresAt = null;
    user.tokenVersion += 1;
    await user.save();

    return NextResponse.json({
      success: true,
      message:
        "Password reset successful. Please sign in with your new password.",
    });
  } catch (err) {
    return handleApiError(err);
  }
}
