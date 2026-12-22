import { NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { requireAuthenticatedOwner } from "@/lib/auth";
import { handleApiError } from "@/lib/api-error";
import { Shop } from "@/models/Shop";
import { ensureShopQrCode } from "@/lib/shop-qr-service";
import { generateShopQrPngBuffer } from "@/lib/qr";
import { generateShopPosterPdf } from "@/lib/qr-poster-pdf";

export async function GET(req: Request) {
  try {
    const owner = await requireAuthenticatedOwner(req);
    const { searchParams } = new URL(req.url);
    const format = (searchParams.get("format") || "png").toLowerCase();

    if (format !== "png" && format !== "pdf") {
      return NextResponse.json(
        { error: "Invalid download format. Use 'png' or 'pdf'." },
        { status: 400 }
      );
    }

    await connectDB();

    const shop = await Shop.findOne({ ownerId: owner.id });
    if (!shop) {
      return NextResponse.json(
        { error: "No shop registered yet. Complete Shop Setup first." },
        { status: 404 }
      );
    }

    const qrMeta = await ensureShopQrCode(shop, req, false);
    const safeShopId = shop.shopId.replace(/[^A-Za-z0-9_-]/g, "");

    if (format === "png") {
      const pngBuffer = await generateShopQrPngBuffer(qrMeta.qrTargetUrl);
      return new NextResponse(new Uint8Array(pngBuffer), {
        status: 200,
        headers: {
          "Content-Type": "image/png",
          "Content-Disposition": `attachment; filename="print-easy-qr-${safeShopId}.png"`,
          "Cache-Control": "no-store",
        },
      });
    }

    const pdfBytes = await generateShopPosterPdf({
      shopName: shop.shopName,
      shopId: shop.shopId,
      phone: shop.phone,
      address: shop.address,
      email: shop.email,
      qrTargetUrl: qrMeta.qrTargetUrl,
    });

    return new NextResponse(new Uint8Array(pdfBytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="print-easy-poster-${safeShopId}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
