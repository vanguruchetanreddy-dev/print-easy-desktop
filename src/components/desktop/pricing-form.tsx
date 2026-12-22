"use client";

import { useState } from "react";
import { Plus, Trash2, Save, Loader2, CheckCircle2 } from "lucide-react";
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
import {
  DEFAULT_SHOP_PRICING,
  type AdditionalPrintService,
  type ShopPricing,
} from "@/types/domain";

interface PricingFormProps {
  initialPricing?: ShopPricing;
  submitLabel?: string;
  onSave: (pricing: ShopPricing) => Promise<void>;
}

export function PricingForm({
  initialPricing,
  submitLabel = "Save Pricing Configuration",
  onSave,
}: PricingFormProps) {
  const base = { ...DEFAULT_SHOP_PRICING, ...(initialPricing || {}) };
  const [pricing, setPricing] = useState<ShopPricing>({
    ...base,
    additionalServices: base.additionalServices || [],
  });
  const [newServiceName, setNewServiceName] = useState("");
  const [newServicePrice, setNewServicePrice] = useState("");
  const [newServiceUnit, setNewServiceUnit] = useState("per document");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  function updateNumericField(
    field: keyof Omit<ShopPricing, "currency" | "additionalServices">,
    raw: string
  ) {
    const val = raw === "" ? 0 : Number(raw);
    if (Number.isNaN(val) || val < 0) return;
    setPricing((prev) => ({ ...prev, [field]: val }));
  }

  function addCustomService() {
    setError(null);
    const trimmedName = newServiceName.trim();
    const trimmedUnit = newServiceUnit.trim();
    const parsedPrice = Number(newServicePrice);
    if (trimmedName.length < 2) {
      setError("Custom service name must be at least 2 characters.");
      return;
    }
    if (Number.isNaN(parsedPrice) || parsedPrice < 0) {
      setError("Custom service price must be 0 or greater.");
      return;
    }
    if (!trimmedUnit) {
      setError("Custom service unit is required (e.g., per page).");
      return;
    }
    const item: AdditionalPrintService = {
      name: trimmedName,
      price: parsedPrice,
      unit: trimmedUnit,
    };
    setPricing((prev) => ({
      ...prev,
      additionalServices: [...prev.additionalServices, item],
    }));
    setNewServiceName("");
    setNewServicePrice("");
    setNewServiceUnit("per document");
  }

  function removeCustomService(index: number) {
    setPricing((prev) => ({
      ...prev,
      additionalServices: prev.additionalServices.filter((_, i) => i !== index),
    }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setSaving(true);
    try {
      await onSave(pricing);
      setSuccess("Printing prices saved to MongoDB Atlas.");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to save pricing configuration."
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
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

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              A4 Black &amp; White Printing
            </CardTitle>
            <CardDescription>
              Per-page rates for standard A4 monochrome printouts (₹).
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="bwSingle">Single-Sided (₹ / page)</Label>
              <Input
                id="bwSingle"
                type="number"
                step="0.5"
                min="0"
                required
                value={pricing.bwSinglePerPage}
                onChange={(e) =>
                  updateNumericField("bwSinglePerPage", e.target.value)
                }
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="bwDouble">Double-Sided (₹ / sheet)</Label>
              <Input
                id="bwDouble"
                type="number"
                step="0.5"
                min="0"
                required
                value={pricing.bwDoublePerPage}
                onChange={(e) =>
                  updateNumericField("bwDoublePerPage", e.target.value)
                }
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">A4 Colour Printing</CardTitle>
            <CardDescription>
              Per-page rates for A4 full-colour printouts (₹).
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="colorSingle">Single-Sided (₹ / page)</Label>
              <Input
                id="colorSingle"
                type="number"
                step="0.5"
                min="0"
                required
                value={pricing.colorSinglePerPage}
                onChange={(e) =>
                  updateNumericField("colorSinglePerPage", e.target.value)
                }
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="colorDouble">Double-Sided (₹ / sheet)</Label>
              <Input
                id="colorDouble"
                type="number"
                step="0.5"
                min="0"
                required
                value={pricing.colorDoublePerPage}
                onChange={(e) =>
                  updateNumericField("colorDoublePerPage", e.target.value)
                }
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Photocopy (Xerox) Pricing</CardTitle>
            <CardDescription>
              Walk-in and counter photocopy rates per page (₹).
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="photocopyBw">B&amp;W Photocopy (₹ / page)</Label>
              <Input
                id="photocopyBw"
                type="number"
                step="0.5"
                min="0"
                required
                value={pricing.photocopyBwPerPage}
                onChange={(e) =>
                  updateNumericField("photocopyBwPerPage", e.target.value)
                }
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="photocopyColor">
                Colour Photocopy (₹ / page)
              </Label>
              <Input
                id="photocopyColor"
                type="number"
                step="0.5"
                min="0"
                required
                value={pricing.photocopyColorPerPage}
                onChange={(e) =>
                  updateNumericField("photocopyColorPerPage", e.target.value)
                }
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Finishing &amp; Other Services
            </CardTitle>
            <CardDescription>
              Binding, lamination, and document scanning charges (₹).
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="spiralBinding">Spiral Binding (₹ / book)</Label>
              <Input
                id="spiralBinding"
                type="number"
                step="1"
                min="0"
                required
                value={pricing.spiralBinding}
                onChange={(e) =>
                  updateNumericField("spiralBinding", e.target.value)
                }
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="laminationA4">A4 Lamination (₹)</Label>
                <Input
                  id="laminationA4"
                  type="number"
                  step="1"
                  min="0"
                  required
                  value={pricing.laminationA4}
                  onChange={(e) =>
                    updateNumericField("laminationA4", e.target.value)
                  }
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="scanningPerPage">Scanning (₹ / page)</Label>
                <Input
                  id="scanningPerPage"
                  type="number"
                  step="1"
                  min="0"
                  required
                  value={pricing.scanningPerPage}
                  onChange={(e) =>
                    updateNumericField("scanningPerPage", e.target.value)
                  }
                />
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            Additional Custom Printing Services
          </CardTitle>
          <CardDescription>
            Add extra services offered at your shop (e.g., Glossy Photo Print,
            ID Card Print, Hard Binding).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {pricing.additionalServices.length > 0 && (
            <div className="divide-y rounded-lg border">
              {pricing.additionalServices.map((svc, idx) => (
                <div
                  key={`${svc.name}-${idx}`}
                  className="flex items-center justify-between px-4 py-2.5 text-sm"
                >
                  <div>
                    <span className="font-medium text-foreground">
                      {svc.name}
                    </span>
                    <span className="ml-2 text-xs text-muted-foreground">
                      ({svc.unit})
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-semibold text-foreground">
                      ₹{svc.price.toFixed(2)}
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => removeCustomService(idx)}
                      aria-label={`Remove ${svc.name}`}
                    >
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-4">
            <Input
              placeholder="Service name (e.g. A3 Print)"
              value={newServiceName}
              onChange={(e) => setNewServiceName(e.target.value)}
            />
            <Input
              type="number"
              min="0"
              step="0.5"
              placeholder="Price (₹)"
              value={newServicePrice}
              onChange={(e) => setNewServicePrice(e.target.value)}
            />
            <Input
              placeholder="Unit (e.g. per page)"
              value={newServiceUnit}
              onChange={(e) => setNewServiceUnit(e.target.value)}
            />
            <Button type="button" variant="outline" onClick={addCustomService}>
              <Plus className="h-4 w-4" />
              Add Service
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card className="border-emerald-200 bg-emerald-50/40">
        <CardContent className="flex flex-wrap items-center justify-between gap-4 pt-6">
          <div className="space-y-1 text-sm">
            <p className="font-semibold text-foreground">
              Sample 10-Page Estimate Preview
            </p>
            <p className="text-xs text-muted-foreground">
              B&amp;W Single: ₹{(pricing.bwSinglePerPage * 10).toFixed(2)} &bull;
              B&amp;W Double (5 sheets): ₹
              {(pricing.bwDoublePerPage * 5).toFixed(2)} &bull; Colour Single: ₹
              {(pricing.colorSinglePerPage * 10).toFixed(2)}
            </p>
          </div>
          <Button type="submit" disabled={saving}>
            {saving ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Saving...
              </>
            ) : (
              <>
                <Save className="h-4 w-4" />
                {submitLabel}
              </>
            )}
          </Button>
        </CardContent>
      </Card>
    </form>
  );
}
