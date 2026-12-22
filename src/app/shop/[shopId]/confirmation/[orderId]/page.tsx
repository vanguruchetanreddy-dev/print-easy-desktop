import Link from "next/link";
import {
  CheckCircle2,
  Printer,
  MapPin,
  Phone,
  ShieldCheck,
  FileText,
  ArrowLeft,
} from "lucide-react";
import { connectDB } from "@/lib/db";
import { Order } from "@/models/Order";
import { findPublicShopByShopId } from "@/lib/public-shop";
import { formatFileSize } from "@/lib/file-validation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { LiveOrderStatus } from "@/components/customer/live-order-status";

export const dynamic = "force-dynamic";

export default async function OrderConfirmationPage({
  params,
}: {
  params: Promise<{ shopId: string; orderId: string }>;
}) {
  const { shopId, orderId } = await params;

  let shop = null;
  let order = null;

  try {
    await connectDB();
    shop = await findPublicShopByShopId(shopId);
    if (shop) {
      order = await Order.findOne({
        orderId: orderId.trim(),
        shopId: shop.shopId,
      }).lean();
    }
  } catch {
    order = null;
  }

  if (!shop || !order) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background px-4">
        <Card className="w-full max-w-md">
          <CardHeader className="text-center">
            <CardTitle>Order Confirmation Not Found</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-center text-sm text-muted-foreground">
            <p>
              We could not locate order{" "}
              <code className="rounded bg-secondary px-1.5 py-0.5 font-mono text-xs text-foreground">
                {orderId}
              </code>{" "}
              for this shop.
            </p>
            <Link href={`/shop/${encodeURIComponent(shopId)}`} className="block">
              <Button variant="outline" className="w-full">
                Back to Shop Page
              </Button>
            </Link>
          </CardContent>
        </Card>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-gradient-to-b from-emerald-50/70 via-background to-background pb-14">
      <header className="border-b bg-slate-900 text-white">
        <div className="mx-auto max-w-2xl px-4 py-4">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-2 text-sm font-bold text-emerald-400">
              <Printer className="h-4 w-4" />
              PRINT EASY
            </span>
            <Badge className="border-emerald-500/40 bg-emerald-600/20 text-emerald-300">
              Offline Payment Only
            </Badge>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-2xl space-y-5 px-4 pt-6">
        <Card className="border-emerald-300 shadow-sm">
          <CardHeader className="text-center">
            <div className="mx-auto mb-2 flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
              <CheckCircle2 className="h-8 w-8" />
            </div>
            <CardTitle className="text-2xl">Print Order Submitted!</CardTitle>
            <p className="text-xs text-muted-foreground">
              Save your Order ID below and show it at {shop.shopName}.
            </p>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-center">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-800">
                Order Reference ID
              </p>
              <p className="mt-1 font-mono text-2xl font-bold text-emerald-950">
                {order.orderId}
              </p>
            </div>

            <LiveOrderStatus
              orderId={order.orderId}
              initialOrderStatus={order.orderStatus}
              initialPaymentStatus={order.paymentStatus}
            />

            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Submitted Documents
              </p>
              <div className="divide-y rounded-xl border">
                {(order.items || []).map((item, idx) => (
                  <div
                    key={`${item.originalFilename}-${idx}`}
                    className="flex items-start justify-between gap-3 p-3 text-xs"
                  >
                    <div className="flex min-w-0 items-start gap-2">
                      <FileText className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-foreground">
                          {item.originalFilename}
                        </p>
                        <p className="text-muted-foreground">
                          {formatFileSize(item.fileSize)} &bull;{" "}
                          {item.pageCountEstimated ? "Est. " : ""}
                          {item.pageCount} pg &bull; {item.copies} cop. &bull;{" "}
                          {item.colorMode === "color" ? "Colour" : "B&W"} &bull;{" "}
                          {item.sideMode === "double"
                            ? "Double-Sided"
                            : "Single-Sided"}
                        </p>
                      </div>
                    </div>
                    <span className="shrink-0 font-bold text-foreground">
                      ₹{item.estimatedCost.toFixed(2)}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between rounded-xl border bg-card px-4 py-3">
              <span className="text-sm font-semibold">
                Estimated Total (Pay at Shop)
              </span>
              <span className="text-xl font-bold text-primary">
                ₹{order.totalAmount.toFixed(2)}
              </span>
            </div>

            <div className="rounded-xl border bg-secondary/40 p-4 text-xs text-muted-foreground">
              <p className="font-semibold text-foreground">{shop.shopName}</p>
              <p className="mt-1 flex items-start gap-1.5">
                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                <span>{shop.address}</span>
              </p>
              <p className="mt-1 flex items-center gap-1.5">
                <Phone className="h-3.5 w-3.5 shrink-0 text-primary" />
                <a href={`tel:${shop.phone}`} className="text-primary underline">
                  {shop.phone}
                </a>
              </p>
            </div>

            <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50/50 p-3 text-xs text-emerald-950">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
              <span>
                Visit the shop counter with Order ID{" "}
                <strong>{order.orderId}</strong> and pay via{" "}
                <strong>Cash or UPI</strong> in person once the shop reviews
                your prints.
              </span>
            </div>

            <Link href={`/shop/${encodeURIComponent(shop.shopId)}`} className="block">
              <Button variant="outline" className="w-full">
                <ArrowLeft className="h-4 w-4" />
                Upload More Documents
              </Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
