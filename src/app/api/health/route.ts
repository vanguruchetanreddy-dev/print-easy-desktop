import { NextResponse } from "next/server";
import { getDatabaseHealth } from "@/lib/db";

export async function GET() {
  const db = await getDatabaseHealth();
  return NextResponse.json({
    status: "ok",
    service: "print-easy-server",
    timestamp: new Date().toISOString(),
    offlinePaymentOnly: true,
    database: db.status,
    databaseDetail: db.detail,
  });
}
