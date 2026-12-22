import { NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { requireAuthenticatedOwner } from "@/lib/auth";
import { handleApiError } from "@/lib/api-error";
import { Shop } from "@/models/Shop";
import { ensureShopQrCode } from "@/lib/shop-qr-service";

export async function POST(req: Request) {
  try {
    const owner = await requireAuthenticatedOwner(req);
    await connectDB();

    const shop = await Shop.findOne({ ownerId: owner.id });
    if (!shop) {
      return NextResponse.json(
        { error: "No shop registered yet. Complete Shop Setup first." },
        { status: 404 }
      );
    }

    const qr = await ensureShopQrCode(shop, req, true);

    return NextResponse.json({
      shop: {
        shopId: shop.shopId,
        shopName: shop.shopName,
        ownerName: shop.ownerName,
        phone: shop.phone,
        address: shop.address,
        email: shop.email,
      },
      qr,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
