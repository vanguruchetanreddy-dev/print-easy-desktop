import crypto from "crypto";
import { NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { requireAuthenticatedOwner } from "@/lib/auth";
import { handleApiError } from "@/lib/api-error";
import { Shop } from "@/models/Shop";
import { User } from "@/models/User";
import {
  shopRegistrationSchema,
  shopUpdateSchema,
} from "@/lib/validations/shop";
import { DEFAULT_SHOP_PRICING } from "@/types/domain";
import { buildShopUploadUrl, generateShopQrDataUrl } from "@/lib/qr";

async function generateUniqueShopId(shopName: string): Promise<string> {
  const slug = shopName
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "")
    .slice(0, 6)
    .padEnd(3, "X");

  for (let attempt = 0; attempt < 5; attempt++) {
    const suffix = crypto.randomBytes(2).toString("hex").toUpperCase();
    const candidate = `PE-${slug}-${suffix}`;
    const exists = await Shop.exists({ shopId: candidate });
    if (!exists) return candidate;
  }
  return `PE-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
}

function serializeShop(shop: {
  _id: unknown;
  shopName: string;
  shopId: string;
  ownerId: unknown;
  ownerName: string;
  email: string;
  phone: string;
  address: string;
  qrCode: string;
  qrTargetUrl?: string;
  qrVersion?: number;
  qrUpdatedAt?: Date | null;
  defaultPrinter?: string;
  pricing: unknown;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: String(shop._id),
    shopId: shop.shopId,
    shopName: shop.shopName,
    ownerId: String(shop.ownerId),
    ownerName: shop.ownerName,
    email: shop.email,
    phone: shop.phone,
    address: shop.address,
    qrCode: shop.qrCode,
    qrTargetUrl: shop.qrTargetUrl || "",
    qrVersion: shop.qrVersion || 1,
    qrUpdatedAt: shop.qrUpdatedAt || null,
    defaultPrinter: shop.defaultPrinter || "",
    pricing: shop.pricing,
    createdAt: shop.createdAt,
    updatedAt: shop.updatedAt,
  };
}

export async function GET(req: Request) {
  try {
    const owner = await requireAuthenticatedOwner(req);
    await connectDB();

    const shop = await Shop.findOne({ ownerId: owner.id }).lean();
    return NextResponse.json({
      shop: shop ? serializeShop(shop) : null,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const owner = await requireAuthenticatedOwner(req);
    const body = await req.json();
    const parsed = shopRegistrationSchema.parse(body);

    await connectDB();

    const existingShop = await Shop.findOne({ ownerId: owner.id }).lean();
    if (existingShop || owner.shopId) {
      return NextResponse.json(
        { error: "A printing shop is already registered for your account." },
        { status: 409 }
      );
    }

    const shopId = await generateUniqueShopId(parsed.shopName);
    const mergedPricing = {
      ...DEFAULT_SHOP_PRICING,
      ...(parsed.pricing || {}),
    };

    // Automatically generate unique permanent QR code for the new shop
    const { url: qrTargetUrl } = buildShopUploadUrl(shopId, req);
    const qrCode = await generateShopQrDataUrl(qrTargetUrl);
    const qrUpdatedAt = new Date();

    const createdShop = await Shop.create({
      shopName: parsed.shopName,
      shopId,
      ownerId: owner.id,
      ownerName: parsed.ownerName,
      email: parsed.email,
      phone: parsed.phone,
      address: parsed.address,
      qrCode,
      qrTargetUrl,
      qrVersion: 1,
      qrUpdatedAt,
      pricing: mergedPricing,
    });

    await User.updateOne({ _id: owner.id }, { $set: { shopId } });

    return NextResponse.json(
      { shop: serializeShop(createdShop) },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: Request) {
  try {
    const owner = await requireAuthenticatedOwner(req);
    const body = await req.json();
    const parsed = shopUpdateSchema.parse(body);

    await connectDB();

    const shop = await Shop.findOne({ ownerId: owner.id });
    if (!shop) {
      return NextResponse.json(
        { error: "No registered shop found for this owner. Complete shop setup first." },
        { status: 404 }
      );
    }

    if (parsed.shopName !== undefined) shop.shopName = parsed.shopName;
    if (parsed.ownerName !== undefined) shop.ownerName = parsed.ownerName;
    if (parsed.phone !== undefined) shop.phone = parsed.phone;
    if (parsed.address !== undefined) shop.address = parsed.address;
    if (parsed.email !== undefined) shop.email = parsed.email;

    if (parsed.pricing !== undefined) {
      const currentPricing =
        typeof (shop.pricing as unknown as { toObject?: () => unknown })
          ?.toObject === "function"
          ? (shop.pricing as unknown as { toObject: () => Record<string, unknown> }).toObject()
          : { ...DEFAULT_SHOP_PRICING, ...(shop.pricing || {}) };

      shop.pricing = {
        ...DEFAULT_SHOP_PRICING,
        ...currentPricing,
        ...parsed.pricing,
      };
    }

    await shop.save();

    return NextResponse.json({ shop: serializeShop(shop) });
  } catch (err) {
    return handleApiError(err);
  }
}
