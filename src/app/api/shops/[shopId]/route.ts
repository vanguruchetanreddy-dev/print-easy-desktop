import { NextResponse } from "next/server";
import { findPublicShopByShopId } from "@/lib/public-shop";
import { handleApiError } from "@/lib/api-error";

export async function GET(
  _req: Request,
  context: { params: Promise<{ shopId: string }> }
) {
  try {
    const { shopId } = await context.params;
    const shop = await findPublicShopByShopId(shopId);

    if (!shop) {
      return NextResponse.json(
        { error: "Printing shop not found." },
        { status: 404 }
      );
    }

    return NextResponse.json({
      shop,
      offlinePaymentOnly: true,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
