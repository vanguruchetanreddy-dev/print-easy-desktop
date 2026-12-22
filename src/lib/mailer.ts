import nodemailer from "nodemailer";

export interface ResetEmailResult {
  deliveredVia: "smtp" | "console_dev" | "unconfigured";
}

export async function sendPasswordResetEmail(params: {
  toEmail: string;
  ownerName: string;
  rawToken: string;
}): Promise<ResetEmailResult> {
  const baseUrl =
    process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/$/, "") ||
    "http://localhost:3000";
  const resetUrl = `${baseUrl}/desktop/reset-password?token=${params.rawToken}`;

  const smtpHost = process.env.SMTP_HOST?.trim();
  const smtpPort = parseInt(process.env.SMTP_PORT || "587", 10);
  const smtpUser = process.env.SMTP_USER?.trim();
  const smtpPass = process.env.SMTP_PASS?.trim();
  const smtpFrom =
    process.env.SMTP_FROM?.trim() || "Print Easy Desktop <no-reply@printeasy.local>";

  if (smtpHost && smtpUser && smtpPass) {
    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port: smtpPort,
      secure: smtpPort === 465,
      auth: {
        user: smtpUser,
        pass: smtpPass,
      },
    });

    await transporter.sendMail({
      from: smtpFrom,
      to: params.toEmail,
      subject: "Reset your Print Easy Desktop password",
      text: [
        `Hello ${params.ownerName},`,
        "",
        "We received a request to reset your Print Easy Desktop owner password.",
        `Reset link (valid for 15 minutes): ${resetUrl}`,
        "",
        "If you did not request this, you can safely ignore this email.",
      ].join("\n"),
      html: `
        <p>Hello ${params.ownerName},</p>
        <p>We received a request to reset your <strong>Print Easy Desktop</strong> owner password.</p>
        <p><a href="${resetUrl}">Reset Password</a> (valid for 15 minutes)</p>
        <p>If you did not request this, you can safely ignore this email.</p>
      `,
    });

    return { deliveredVia: "smtp" };
  }

  if (process.env.NODE_ENV !== "production") {
    console.info(
      `[Print Easy Dev Mailer] Password reset link for ${params.toEmail}: ${resetUrl}`
    );
    return { deliveredVia: "console_dev" };
  }

  return { deliveredVia: "unconfigured" };
}
