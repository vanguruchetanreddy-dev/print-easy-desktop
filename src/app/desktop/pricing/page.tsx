"use client";

import Link from "next/link";
import { Store } from "lucide-react";
import { DesktopShell } from "@/components/desktop/desktop-shell";
import { PricingForm } from "@/components/desktop/pricing-form";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import type { ShopPricing } from "@/types/domain";

export default function ShopPricingPage() {
  return (
    <DesktopShell
      title="Printing Price Configuration"
      description="Configure A4 B&W, Colour, Single/Double-sided, Photocopy, and finishing rates"
    >
      {({ session, refreshSession }) => {
        if (!session.shop) {
          return (
            <Card>
              <CardHeader>
                <CardTitle>Register Your Shop First</CardTitle>
                <CardDescription>
                  Complete shop registration before configuring printing rates.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Link href="/desktop/setup">
                  <Button>
                    <Store className="h-4 w-4" />
                    Go to Shop Setup
                  </Button>
                </Link>
              </CardContent>
            </Card>
          );
        }

        return (
          <PricingForm
            initialPricing={session.shop.pricing}
            onSave={async (pricing: ShopPricing) => {
              const res = await fetch("/api/owner/shop", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ pricing }),
              });
              const json = await res.json();
              if (!res.ok) {
                throw new Error(json.error || "Failed to update pricing.");
              }
              await refreshSession();
            }}
          />
        );
      }}
    </DesktopShell>
  );
}
