import { NextResponse } from "next/server";
import { clearAuthCookie } from "@/lib/auth";

export async function POST(req: Request) {
  const res = NextResponse.json({
    success: true,
    message: "Logged out successfully.",
  });
  clearAuthCookie(res, req);
  return res;
}
