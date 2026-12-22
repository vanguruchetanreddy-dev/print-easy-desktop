"use client";

import { useState } from "react";
import Link from "next/link";
import {
  Store,
  Save,
  Loader2,
  CheckCircle2,
  IndianRupee,
  ShieldCheck,
} from "lucide-react";
import {
  DesktopShell,
  type OwnerShopSummary,
} from "@/components/desktop/desktop-shell";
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

function ShopSettingsContent({
  shop,
  refreshSession,
}: {
  shop: OwnerShopSummary;
  refreshSession: () => Promise<void>;
}) {
  const [shopName, setShopName] = useState(shop.shopName);
  const [ownerName, setOwnerName] = useState(shop.ownerName);
  const [phone, setPhone] = useState(shop.phone);
  const [email, setEmail] = useState(shop.email);
  const [address, setAddress] = useState(shop.address);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setSaving(true);
    try {
      const res = await fetch("/api/owner/shop", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shopName,
          ownerName,
          phone,
          email,
          address,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Failed to update shop settings.");
        return;
      }
      await refreshSession();
      setSuccess("Shop details updated in MongoDB Atlas.");
    } catch {
      setError("Network error while saving settings.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>Shop Registration Information</CardTitle>
              <CardDescription>
                Permanent shop identifier and counter payment configuration.
              </CardDescription>
            </div>
            <Badge variant="success" className="gap-1">
              <ShieldCheck className="h-3.5 w-3.5" />
              Active Shop
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="grid gap-4 text-sm sm:grid-cols-3">
          <div className="rounded-lg bg-secondary/50 p-3">
            <p className="text-xs text-muted-foreground">Unique Shop ID</p>
            <p className="mt-0.5 font-mono font-bold text-primary">
              {shop.shopId}
            </p>
          </div>
          <div className="rounded-lg bg-secondary/50 p-3">
            <p className="text-xs text-muted-foreground">Registered On</p>
            <p className="mt-0.5 font-medium">
              {new Date(shop.createdAt).toLocaleDateString()}
            </p>
          </div>
          <div className="rounded-lg bg-secondary/50 p-3">
            <p className="text-xs text-muted-foreground">Payment Collection</p>
            <p className="mt-0.5 font-medium text-emerald-700">
              Offline Counter Only (Cash / UPI)
            </p>
          </div>
        </CardContent>
      </Card>

      <form onSubmit={handleSave}>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Edit Shop &amp; Contact Information
            </CardTitle>
            <CardDescription>
              Keep your shop name, contact number, and address up to date for
              customers.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {error && (
              <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
                {error}
              </div>
            )}

            {success && (
              <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>{success}</span>
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="settingsShopName">Shop Name</Label>
                <Input
                  id="settingsShopName"
                  required
                  value={shopName}
                  onChange={(e) => setShopName(e.target.value)}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="settingsOwnerName">Owner Name</Label>
                <Input
                  id="settingsOwnerName"
                  required
                  value={ownerName}
                  onChange={(e) => setOwnerName(e.target.value)}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="settingsPhone">Mobile Number</Label>
                <Input
                  id="settingsPhone"
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                />
              </div>

              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="settingsEmail">Contact Email</Label>
                <Input
                  id="settingsEmail"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>

              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="settingsAddress">Shop Address</Label>
                <Input
                  id="settingsAddress"
                  required
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <Link href="/desktop/pricing">
                <Button type="button" variant="outline">
                  <IndianRupee className="h-4 w-4" />
                  Configure Printing Prices
                </Button>
              </Link>
              <Button type="submit" disabled={saving}>
                {saving ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Saving...
                  </>
                ) : (
                  <>
                    <Save className="h-4 w-4" />
                    Save Changes
                  </>
                )}
              </Button>
            </div>
          </CardContent>
        </Card>
      </form>
    </div>
  );
}

export default function ShopSettingsPage() {
  return (
    <DesktopShell
      title="Shop Settings"
      description="Manage your Xerox shop profile, contact details, and registration info"
    >
      {({ session, refreshSession }) => {
        if (!session.shop) {
          return (
            <Card>
              <CardHeader>
                <CardTitle>No Shop Registered Yet</CardTitle>
                <CardDescription>
                  Complete shop registration first to edit shop settings.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Link href="/desktop/setup">
                  <Button>
                    <Store className="h-4 w-4" />
                    Register Your Shop
                  </Button>
                </Link>
              </CardContent>
            </Card>
          );
        }
        return (
          <ShopSettingsContent
            shop={session.shop}
            refreshSession={refreshSession}
          />
        );
      }}
    </DesktopShell>
  );
}
