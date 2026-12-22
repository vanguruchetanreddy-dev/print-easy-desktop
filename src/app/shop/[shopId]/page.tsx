import Link from "next/link";
import { Store, AlertTriangle } from "lucide-react";
import { findPublicShopByShopId } from "@/lib/public-shop";
import { CustomerShopOrder } from "@/components/customer/customer-shop-order";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

export const dynamic = "force-dynamic";

export default async function CustomerShopPage({
  params,
}: {
  params: Promise<{ shopId: string }>;
}) {
  const { shopId } = await params;

  let shop = null;
  let dbUnavailable = false;

  try {
    shop = await findPublicShopByShopId(shopId);
  } catch {
    dbUnavailable = true;
  }

  if (dbUnavailable) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background px-4">
        <Card className="w-full max-w-md border-amber-200">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-amber-800">
              <AlertTriangle className="h-5 w-5" />
              Service Temporarily Unavailable
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm text-muted-foreground">
            <p>
              We couldn&apos;t load this printing shop right now. Please try
              scanning the QR code again in a moment.
            </p>
            <Link href="/">
              <Button variant="outline" className="w-full">
                Go to Print Easy Home
              </Button>
            </Link>
          </CardContent>
        </Card>
      </main>
    );
  }

  if (!shop) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-gradient-to-b from-emerald-50/50 via-background to-background px-4">
        <Card className="w-full max-w-md">
          <CardHeader className="text-center">
            <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-secondary">
              <Store className="h-6 w-6 text-muted-foreground" />
            </div>
            <CardTitle>Printing Shop Not Found</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-center text-sm text-muted-foreground">
            <p>
              We could not find a registered Print Easy shop matching{" "}
              <code className="rounded bg-secondary px-1.5 py-0.5 font-mono text-xs text-foreground">
                {shopId}
              </code>
              . Please ask the shop counter for an updated QR code.
            </p>
            <Link href="/" className="block">
              <Button variant="outline" className="w-full">
                Back to Print Easy
              </Button>
            </Link>
          </CardContent>
        </Card>
      </main>
    );
  }

  return <CustomerShopOrder shop={shop} />;
}
