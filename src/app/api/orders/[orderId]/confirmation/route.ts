import { NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { handleApiError } from "@/lib/api-error";
import { Order } from "@/models/Order";
import { Shop } from "@/models/Shop";

export async function GET(
  _req: Request,
  context: { params: Promise<{ orderId: string }> }
) {
  try {
    const { orderId } = await context.params;
    const cleanOrderId = orderId.trim();
    if (!cleanOrderId || !/^[A-Za-z0-9_-]{4,50}$/.test(cleanOrderId)) {
      return NextResponse.json({ error: "Invalid order ID." }, { status: 400 });
    }

    await connectDB();

    const order = await Order.findOne({ orderId: cleanOrderId }).lean();
    if (!order) {
      return NextResponse.json({ error: "Order not found." }, { status: 404 });
    }

    const shop = await Shop.findOne(
      { shopId: order.shopId },
      { shopId: 1, shopName: 1, phone: 1, address: 1 }
    ).lean();

    // Return sanitized confirmation without private filesystem paths or personal phone
    return NextResponse.json({
      order: {
        orderId: order.orderId,
        shopId: order.shopId,
        shopName: shop?.shopName || "Print Easy Shop",
        shopPhone: shop?.phone || "",
        shopAddress: shop?.address || "",
        orderStatus: order.orderStatus,
        paymentStatus: order.paymentStatus,
        numberOfPages: order.numberOfPages,
        numberOfCopies: order.numberOfCopies,
        totalAmount: order.totalAmount,
        createdAt: order.createdAt,
        items: (order.items || []).map((it) => ({
          originalFilename: it.originalFilename,
          fileType: it.fileType,
          fileSize: it.fileSize,
          pageCount: it.pageCount,
          pageCountEstimated: it.pageCountEstimated,
          copies: it.copies,
          colorMode: it.colorMode,
          sideMode: it.sideMode,
          paperSize: it.paperSize,
          pageRange: it.pageRange,
          finishing: it.finishing,
          estimatedCost: it.estimatedCost,
        })),
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
