import { NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { requireAuthenticatedOwner } from "@/lib/auth";
import { handleApiError } from "@/lib/api-error";
import { Shop } from "@/models/Shop";
import { Order } from "@/models/Order";
import "@/models/File";
import { serializeOwnerOrder } from "@/lib/owner-orders-serializer";

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export async function GET(req: Request) {
  try {
    const owner = await requireAuthenticatedOwner(req);
    await connectDB();

    const shop = await Shop.findOne({ ownerId: owner.id }).lean();
    if (!shop) {
      return NextResponse.json(
        { error: "Shop registration required before viewing orders." },
        { status: 404 }
      );
    }

    const { searchParams } = new URL(req.url);
    const statusParam = (searchParams.get("status") || "all").trim();
    const searchQ = (searchParams.get("q") || "").trim();
    const sortParam = searchParams.get("sort") === "oldest" ? 1 : -1;
    const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10) || 1);
    const limit = Math.min(
      50,
      Math.max(1, parseInt(searchParams.get("limit") || "10", 10) || 10)
    );

    const baseFilter: Record<string, unknown> = { shopId: shop.shopId };

    if (statusParam === "Pending") {
      baseFilter.orderStatus = { $in: ["Pending", "New Order", "Under Review"] };
    } else if (statusParam === "History") {
      baseFilter.orderStatus = { $in: ["Completed", "Rejected"] };
    } else if (
      ["Approved", "Printing", "Completed", "Rejected"].includes(statusParam)
    ) {
      baseFilter.orderStatus = statusParam;
    }

    if (searchQ) {
      const safePattern = new RegExp(escapeRegex(searchQ), "i");
      baseFilter.$or = [
        { orderId: safePattern },
        { customerName: safePattern },
      ];
    }

    const shopScope = { shopId: shop.shopId };

    const [
      totalMatched,
      ordersRaw,
      allCount,
      pendingCount,
      approvedCount,
      printingCount,
      completedCount,
      rejectedCount,
    ] = await Promise.all([
      Order.countDocuments(baseFilter),
      Order.find(baseFilter)
        .sort({ createdAt: sortParam })
        .skip((page - 1) * limit)
        .limit(limit)
        .populate("files", "originalFilename fileType fileSize")
        .lean(),
      Order.countDocuments(shopScope),
      Order.countDocuments({
        ...shopScope,
        orderStatus: { $in: ["Pending", "New Order", "Under Review"] },
      }),
      Order.countDocuments({ ...shopScope, orderStatus: "Approved" }),
      Order.countDocuments({ ...shopScope, orderStatus: "Printing" }),
      Order.countDocuments({ ...shopScope, orderStatus: "Completed" }),
      Order.countDocuments({ ...shopScope, orderStatus: "Rejected" }),
    ]);

    return NextResponse.json({
      orders: ordersRaw.map((o) => serializeOwnerOrder(o)),
      pagination: {
        page,
        limit,
        total: totalMatched,
        totalPages: Math.max(1, Math.ceil(totalMatched / limit)),
      },
      counts: {
        all: allCount,
        Pending: pendingCount,
        Approved: approvedCount,
        Printing: printingCount,
        Completed: completedCount,
        Rejected: rejectedCount,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
