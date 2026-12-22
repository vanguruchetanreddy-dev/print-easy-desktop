"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Store, Loader2, CheckCircle2, ArrowRight } from "lucide-react";
import { DesktopShell, type OwnerSessionData } from "@/components/desktop/desktop-shell";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { DEFAULT_SHOP_PRICING, type ShopPricing } from "@/types/domain";

function ShopSetupForm({
  session,
  refreshSession,
}: {
  session: OwnerSessionData;
  refreshSession: () => Promise<void>;
}) {
  const router = useRouter();
  const [shopName, setShopName] = useState("");
  const [ownerName, setOwnerName] = useState(session.user.name);
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState(session.user.email);
  const [address, setAddress] = useState("");
  const [pricing, setPricing] = useState<ShopPricing>(DEFAULT_SHOP_PRICING);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (session.shop) {
    return (
      <Card className="border-emerald-200">
        <CardHeader>
          <div className="flex items-center justify-between">
            <Badge variant="success" className="gap-1">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Shop Already Registered
            </Badge>
            <span className="font-mono text-xs font-semibold text-primary">
              {session.shop.shopId}
            </span>
          </div>
          <CardTitle className="pt-2 text-xl">{session.shop.shopName}</CardTitle>
          <CardDescription>
            Each owner account is linked to one printing shop. Use Shop Settings
            or Pricing Config to update details.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <p className="text-xs text-muted-foreground">Owner Name</p>
              <p className="font-medium">{session.shop.ownerName}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Mobile Number</p>
              <p className="font-medium">{session.shop.phone}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Email</p>
              <p className="font-medium">{session.shop.email}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Shop Address</p>
              <p className="font-medium">{session.shop.address}</p>
            </div>
          </div>

          <div className="flex flex-wrap gap-3 pt-2">
            <Link href="/desktop">
              <Button>
                Go to Dashboard
                <ArrowRight className="h-4 w-4" />
              </Button>
            </Link>
            <Link href="/desktop/settings">
              <Button variant="outline">Edit Shop Settings</Button>
            </Link>
            <Link href="/desktop/pricing">
              <Button variant="secondary">Configure Pricing</Button>
            </Link>
          </div>
        </CardContent>
      </Card>
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/owner/shop", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shopName,
          ownerName,
          phone,
          email,
          address,
          pricing,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Failed to register shop.");
        return;
      }
      await refreshSession();
      router.push("/desktop");
      router.refresh();
    } catch {
      setError("Network error while registering shop.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {error && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Store className="h-5 w-5 text-primary" />
            Shop Registration Details
          </CardTitle>
          <CardDescription>
            Enter your Xerox or printing shop information. A unique Shop ID
            will be generated automatically.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="shopName">Shop Name</Label>
            <Input
              id="shopName"
              placeholder="e.g., Sri Balaji Xerox & Digital Prints"
              required
              value={shopName}
              onChange={(e) => setShopName(e.target.value)}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="ownerName">Owner Name</Label>
            <Input
              id="ownerName"
              placeholder="Full name of shop owner"
              required
              value={ownerName}
              onChange={(e) => setOwnerName(e.target.value)}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="phone">Mobile Number</Label>
            <Input
              id="phone"
              type="tel"
              placeholder="+91 98765 43210"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </div>

          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="email">Shop Contact Email</Label>
            <Input
              id="email"
              type="email"
              placeholder="shop@example.com"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>

          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="address">Shop Address</Label>
            <Input
              id="address"
              placeholder="Shop No. 12, Main Road, Near College Gate, City"
              required
              value={address}
              onChange={(e) => setAddress(e.target.value)}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Initial A4 Printing Rates (₹)</CardTitle>
          <CardDescription>
            Quick starting rates (you can customize photocopy, binding, and
            custom services anytime in Pricing Config).
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-4">
          <div className="space-y-2">
            <Label htmlFor="initBwSingle">B&amp;W Single</Label>
            <Input
              id="initBwSingle"
              type="number"
              step="0.5"
              min="0"
              required
              value={pricing.bwSinglePerPage}
              onChange={(e) =>
                setPricing((p) => ({
                  ...p,
                  bwSinglePerPage: Math.max(0, Number(e.target.value) || 0),
                }))
              }
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="initBwDouble">B&amp;W Double</Label>
            <Input
              id="initBwDouble"
              type="number"
              step="0.5"
              min="0"
              required
              value={pricing.bwDoublePerPage}
              onChange={(e) =>
                setPricing((p) => ({
                  ...p,
                  bwDoublePerPage: Math.max(0, Number(e.target.value) || 0),
                }))
              }
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="initColorSingle">Colour Single</Label>
            <Input
              id="initColorSingle"
              type="number"
              step="0.5"
              min="0"
              required
              value={pricing.colorSinglePerPage}
              onChange={(e) =>
                setPricing((p) => ({
                  ...p,
                  colorSinglePerPage: Math.max(0, Number(e.target.value) || 0),
                }))
              }
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="initColorDouble">Colour Double</Label>
            <Input
              id="initColorDouble"
              type="number"
              step="0.5"
              min="0"
              required
              value={pricing.colorDoublePerPage}
              onChange={(e) =>
                setPricing((p) => ({
                  ...p,
                  colorDoublePerPage: Math.max(0, Number(e.target.value) || 0),
                }))
              }
            />
          </div>
        </CardContent>
      </Card>

      <div className="flex justify-end">
        <Button type="submit" size="lg" disabled={submitting}>
          {submitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Registering Shop...
            </>
          ) : (
            <>
              <Store className="h-4 w-4" />
              Complete Shop Registration
            </>
          )}
        </Button>
      </div>
    </form>
  );
}

export default function ShopSetupPage() {
  return (
    <DesktopShell
      title="Shop Setup & Registration"
      description="Register your Xerox shop profile in MongoDB Atlas"
    >
      {({ session, refreshSession }) => (
        <ShopSetupForm session={session} refreshSession={refreshSession} />
      )}
    </DesktopShell>
  );
}
