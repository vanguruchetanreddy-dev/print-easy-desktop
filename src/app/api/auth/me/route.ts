import { NextResponse } from "next/server";
import { requireAuthenticatedOwner } from "@/lib/auth";
import { Shop } from "@/models/Shop";
import { handleApiError } from "@/lib/api-error";

export async function GET(req: Request) {
  try {
    const owner = await requireAuthenticatedOwner(req);
    const shop = await Shop.findOne({ ownerId: owner.id }).lean();

    return NextResponse.json({
      user: owner,
      shop: shop
        ? {
            id: String(shop._id),
            shopId: shop.shopId,
            shopName: shop.shopName,
            ownerName: shop.ownerName,
            email: shop.email,
            phone: shop.phone,
            address: shop.address,
            defaultPrinter: shop.defaultPrinter || "",
            pricing: shop.pricing,
            createdAt: shop.createdAt,
          }
        : null,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
