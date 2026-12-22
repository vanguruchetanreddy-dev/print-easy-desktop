import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { AuthConfigError, AuthError } from "@/lib/auth";
import { DatabaseConfigError, DatabaseConnectionError } from "@/lib/db";

export function handleApiError(err: unknown): NextResponse {
  if (err instanceof ZodError) {
    return NextResponse.json(
      {
        error: err.issues[0]?.message || "Invalid request input",
        issues: err.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      },
      { status: 400 }
    );
  }

  if (err instanceof AuthError) {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }

  if (
    err instanceof AuthConfigError ||
    err instanceof DatabaseConfigError ||
    err instanceof DatabaseConnectionError
  ) {
    return NextResponse.json({ error: err.message }, { status: 503 });
  }

  // Storage disk full / permission error handling (avoid exposing local paths)
  if (typeof err === "object" && err !== null && "code" in err) {
    const fsCode = (err as { code?: string | number }).code;
    if (fsCode === 11000) {
      return NextResponse.json(
        { error: "An account with this email already exists." },
        { status: 409 }
      );
    }
    if (fsCode === "ENOSPC") {
      return NextResponse.json(
        {
          error:
            "Disk storage is full. Please free space or run retention cleanup before saving files.",
        },
        { status: 507 }
      );
    }
    if (fsCode === "EACCES" || fsCode === "EROFS") {
      return NextResponse.json(
        {
          error:
            "Unable to write to private document storage. Check folder permissions.",
        },
        { status: 500 }
      );
    }
  }

  console.error("[API Error]", err instanceof Error ? err.message : "Internal error");
  return NextResponse.json(
    { error: "An unexpected server error occurred." },
    { status: 500 }
  );
}
