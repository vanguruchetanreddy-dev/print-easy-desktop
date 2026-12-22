import { NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { requireAuthenticatedOwner } from "@/lib/auth";
import { handleApiError } from "@/lib/api-error";
import { Shop } from "@/models/Shop";
import { Order } from "@/models/Order";
import "@/models/File";
import { serializeOwnerOrder } from "@/lib/owner-orders-serializer";

export async function GET(
  req: Request,
  context: { params: Promise<{ orderId: string }> }
) {
  try {
    const owner = await requireAuthenticatedOwner(req);
    const { orderId } = await context.params;

    await connectDB();

    const shop = await Shop.findOne({ ownerId: owner.id }).lean();
    if (!shop) {
      return NextResponse.json(
        { error: "Shop registration required." },
        { status: 404 }
      );
    }

    const order = await Order.findOne({
      orderId: orderId.trim(),
      shopId: shop.shopId,
    })
      .populate("files", "originalFilename fileType fileSize")
      .lean();

    if (!order) {
      return NextResponse.json(
        { error: "Order not found for your shop." },
        { status: 404 }
      );
    }

    return NextResponse.json({
      order: serializeOwnerOrder(order),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
