import { NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { requireAuthenticatedOwner } from "@/lib/auth";
import { handleApiError } from "@/lib/api-error";
import { Shop } from "@/models/Shop";
import { Order } from "@/models/Order";
import "@/models/File";
import { updateOrderPaymentSchema } from "@/lib/order-workflow";
import { serializeOwnerOrder } from "@/lib/owner-orders-serializer";
import { emitOrderUpdatedFromApi } from "@/lib/socket-emit";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ orderId: string }> }
) {
  try {
    const owner = await requireAuthenticatedOwner(req);
    const { orderId } = await context.params;
    const body = await req.json();
    const parsed = updateOrderPaymentSchema.parse(body);

    await connectDB();

    const shop = await Shop.findOne({ ownerId: owner.id }).lean();
    if (!shop) {
      return NextResponse.json(
        { error: "Shop registration required." },
        { status: 404 }
      );
    }

    const existing = await Order.findOne({
      orderId: orderId.trim(),
      shopId: shop.shopId,
    }).lean();

    if (!existing) {
      return NextResponse.json(
        { error: "Order not found for your shop." },
        { status: 404 }
      );
    }

    if (existing.orderStatus === "Rejected") {
      return NextResponse.json(
        { error: "Cannot record payment for a rejected order." },
        { status: 400 }
      );
    }

    if (existing.paymentStatus === "Paid") {
      return NextResponse.json(
        {
          error: `Order is already marked Paid (${existing.paymentMethod || "Offline"}).`,
        },
        { status: 409 }
      );
    }

    const now = new Date();
    const updated = await Order.findOneAndUpdate(
      {
        orderId: existing.orderId,
        shopId: shop.shopId,
        paymentStatus: "Unpaid",
      },
      {
        $set: {
          paymentStatus: "Paid",
          paymentMethod: parsed.paymentMethod,
          paidAt: now,
        },
      },
      { new: true }
    )
      .populate("files", "originalFilename fileType fileSize")
      .lean();

    if (!updated) {
      return NextResponse.json(
        { error: "Payment status was already updated." },
        { status: 409 }
      );
    }

    emitOrderUpdatedFromApi({
      orderId: updated.orderId,
      shopId: updated.shopId,
      orderStatus: updated.orderStatus,
      paymentStatus: updated.paymentStatus,
      paymentMethod: updated.paymentMethod,
      updatedAt: updated.updatedAt.toISOString(),
    });

    return NextResponse.json({
      order: serializeOwnerOrder(updated),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
