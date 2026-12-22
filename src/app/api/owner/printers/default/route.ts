import { NextResponse } from "next/server";
import { z } from "zod";
import { connectDB } from "@/lib/db";
import { requireAuthenticatedOwner } from "@/lib/auth";
import { handleApiError } from "@/lib/api-error";
import { Shop } from "@/models/Shop";

const defaultPrinterSchema = z.object({
  defaultPrinter: z
    .string()
    .trim()
    .min(1, "Please select a valid printer name.")
    .max(200, "Printer name is too long"),
});

export async function PATCH(req: Request) {
  try {
    const owner = await requireAuthenticatedOwner(req);
    const body = await req.json();
    const parsed = defaultPrinterSchema.parse(body);

    await connectDB();

    const updatedShop = await Shop.findOneAndUpdate(
      { ownerId: owner.id },
      { $set: { defaultPrinter: parsed.defaultPrinter } },
      { returnDocument: "after" }
    ).lean();

    if (!updatedShop) {
      return NextResponse.json(
        { error: "Shop registration required before configuring a default printer." },
        { status: 404 }
      );
    }

    return NextResponse.json({
      defaultPrinter: updatedShop.defaultPrinter || "",
      shopId: updatedShop.shopId,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
