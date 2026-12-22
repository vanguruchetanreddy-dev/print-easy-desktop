import { NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { User } from "@/models/User";
import { forgotPasswordSchema } from "@/lib/validations/auth";
import { generatePasswordResetToken } from "@/lib/auth";
import { sendPasswordResetEmail } from "@/lib/mailer";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { handleApiError } from "@/lib/api-error";

export async function POST(req: Request) {
  try {
    const ip = getClientIp(req);
    const limit = checkRateLimit("auth:forgot-password", ip, {
      maxRequests: 5,
    });
    if (!limit.allowed) {
      return NextResponse.json(
        {
          error:
            "Too many password reset requests. Please try again in a few minutes.",
        },
        {
          status: 429,
          headers: { "Retry-After": String(limit.retryAfterSeconds) },
        }
      );
    }

    const body = await req.json();
    const parsed = forgotPasswordSchema.parse(body);

    await connectDB();

    const user = await User.findOne({ email: parsed.email });
    if (user) {
      const { rawToken, tokenHash, expiresAt } = generatePasswordResetToken();
      user.resetPasswordTokenHash = tokenHash;
      user.resetPasswordExpiresAt = expiresAt;
      await user.save();

      await sendPasswordResetEmail({
        toEmail: user.email,
        ownerName: user.name,
        rawToken,
      });
    }

    // Generic response prevents email enumeration and never leaks reset tokens
    return NextResponse.json({
      success: true,
      message:
        "If an account with that email exists, password reset instructions have been sent.",
    });
  } catch (err) {
    return handleApiError(err);
  }
}
