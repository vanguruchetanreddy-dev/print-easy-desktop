import { NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { requireAuthenticatedOwner } from "@/lib/auth";
import { handleApiError } from "@/lib/api-error";
import { Shop } from "@/models/Shop";
import { Order } from "@/models/Order";
import { ensureShopQrCode } from "@/lib/shop-qr-service";
// Ensure File model is registered before populating Order.files
import "@/models/File";

export async function GET(req: Request) {
  try {
    const owner = await requireAuthenticatedOwner(req);
    await connectDB();

    const shop = await Shop.findOne({ ownerId: owner.id });
    if (!shop) {
      return NextResponse.json({
        shopRegistered: false,
        owner: {
          id: owner.id,
          name: owner.name,
          email: owner.email,
        },
        shop: null,
        stats: null,
        recentOrders: [],
      });
    }

    const qrMeta = await ensureShopQrCode(shop, req, false);

    const shopId = shop.shopId;
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const [
      totalOrders,
      newOrders,
      pendingOrders,
      approvedOrders,
      printingOrders,
      completedOrders,
      rejectedOrders,
      unpaidOrders,
      todayOrders,
      revenueAgg,
      recentOrdersRaw,
    ] = await Promise.all([
      Order.countDocuments({ shopId }),
      Order.countDocuments({
        shopId,
        orderStatus: { $in: ["Pending", "New Order"] },
      }),
      Order.countDocuments({
        shopId,
        orderStatus: {
          $in: ["Pending", "New Order", "Under Review", "Approved", "Printing"],
        },
      }),
      Order.countDocuments({ shopId, orderStatus: "Approved" }),
      Order.countDocuments({ shopId, orderStatus: "Printing" }),
      Order.countDocuments({ shopId, orderStatus: "Completed" }),
      Order.countDocuments({ shopId, orderStatus: "Rejected" }),
      Order.countDocuments({
        shopId,
        paymentStatus: "Unpaid",
        orderStatus: { $ne: "Rejected" },
      }),
      Order.countDocuments({
        shopId,
        createdAt: { $gte: startOfToday },
      }),
      Order.aggregate<{ _id: null; totalRevenue: number }>([
        {
          $match: {
            shopId,
            paymentStatus: "Paid",
            createdAt: { $gte: startOfToday },
          },
        },
        {
          $group: {
            _id: null,
            totalRevenue: { $sum: "$totalAmount" },
          },
        },
      ]),
      Order.find({ shopId })
        .sort({ createdAt: -1 })
        .limit(10)
        .populate("files", "originalFilename fileType fileSize")
        .lean(),
    ]);

    const dailyRevenue = revenueAgg[0]?.totalRevenue ?? 0;

    const recentOrders = recentOrdersRaw.map((order) => ({
      id: String(order._id),
      orderId: order.orderId,
      customerName: order.customerName || "Customer",
      documentCount:
        Array.isArray(order.items) && order.items.length > 0
          ? order.items.length
          : Array.isArray(order.files)
          ? order.files.length
          : 1,
      files: Array.isArray(order.files)
        ? order.files.map((f: unknown) => {
            const fileObj = f as {
              originalFilename?: string;
              fileType?: string;
              fileSize?: number;
            };
            return {
              originalFilename: fileObj.originalFilename || "Document",
              fileType: fileObj.fileType || "",
              fileSize: fileObj.fileSize || 0,
            };
          })
        : [],
      printingPreferences: order.printingPreferences,
      numberOfPages: order.numberOfPages,
      numberOfCopies: order.numberOfCopies,
      totalAmount: order.totalAmount,
      orderStatus: order.orderStatus,
      paymentStatus: order.paymentStatus,
      paymentMethod: order.paymentMethod,
      createdAt: order.createdAt,
    }));

    return NextResponse.json({
      shopRegistered: true,
      owner: {
        id: owner.id,
        name: owner.name,
        email: owner.email,
      },
      shop: {
        id: String(shop._id),
        shopId: shop.shopId,
        shopName: shop.shopName,
        ownerName: shop.ownerName,
        email: shop.email,
        phone: shop.phone,
        address: shop.address,
        defaultPrinter: shop.defaultPrinter || "",
        pricing: shop.pricing,
        qrCode: qrMeta.qrCode,
        qrTargetUrl: qrMeta.qrTargetUrl,
        qrVersion: qrMeta.qrVersion,
        isLocalhostWarning: qrMeta.isLocalhostWarning,
        createdAt: shop.createdAt,
      },
      stats: {
        totalOrders,
        newOrders,
        pendingOrders,
        approvedOrders,
        printingOrders,
        completedOrders,
        rejectedOrders,
        unpaidOrders,
        todayOrders,
        dailyRevenue,
      },
      recentOrders,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
