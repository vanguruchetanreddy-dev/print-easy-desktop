import { NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { requireAuthenticatedOwner } from "@/lib/auth";
import { handleApiError } from "@/lib/api-error";
import { Shop } from "@/models/Shop";
import { Order } from "@/models/Order";
import "@/models/File";
import {
  updateOrderStatusSchema,
  validateStatusTransition,
} from "@/lib/order-workflow";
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
    const parsed = updateOrderStatusSchema.parse(body);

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

    const transition = validateStatusTransition(
      existing.orderStatus,
      parsed.nextStatus
    );
    if (!transition.valid) {
      return NextResponse.json(
        { error: transition.error },
        { status: transition.statusCode || 400 }
      );
    }

    const now = new Date();
    const note =
      parsed.nextStatus === "Rejected"
        ? parsed.rejectionReason
        : `Marked as ${parsed.nextStatus} by owner`;

    // Atomic optimistic status update prevents duplicate/concurrent transitions
    const updated = await Order.findOneAndUpdate(
      {
        orderId: existing.orderId,
        shopId: shop.shopId,
        orderStatus: existing.orderStatus,
      },
      {
        $set: {
          orderStatus: parsed.nextStatus,
          ...(parsed.nextStatus === "Rejected"
            ? { rejectionReason: parsed.rejectionReason }
            : {}),
        },
        $push: {
          statusHistory: {
            status: parsed.nextStatus,
            timestamp: now,
            note,
          },
        },
      },
      { new: true }
    )
      .populate("files", "originalFilename fileType fileSize")
      .lean();

    if (!updated) {
      return NextResponse.json(
        { error: "Order status was already updated. Please refresh." },
        { status: 409 }
      );
    }

    emitOrderUpdatedFromApi({
      orderId: updated.orderId,
      shopId: updated.shopId,
      orderStatus: updated.orderStatus,
      paymentStatus: updated.paymentStatus,
      paymentMethod: updated.paymentMethod,
      rejectionReason: updated.rejectionReason || "",
      updatedAt: updated.updatedAt.toISOString(),
    });

    return NextResponse.json({
      order: serializeOwnerOrder(updated),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
