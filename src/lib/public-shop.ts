import { connectDB } from "@/lib/db";
import { Shop } from "@/models/Shop";
import { DEFAULT_SHOP_PRICING, type ShopPricing } from "@/types/domain";

export interface PublicShopInfo {
  shopId: string;
  shopName: string;
  phone: string;
  address: string;
  pricing: ShopPricing;
  offlinePaymentOnly: true;
}

export async function findPublicShopByShopId(
  rawShopId: string
): Promise<PublicShopInfo | null> {
  const shopId = rawShopId.trim();
  if (!shopId || shopId.length > 50 || !/^[A-Za-z0-9_-]+$/.test(shopId)) {
    return null;
  }

  await connectDB();

  const shop = await Shop.findOne(
    { shopId },
    {
      _id: 0,
      shopId: 1,
      shopName: 1,
      phone: 1,
      address: 1,
      pricing: 1,
    }
  ).lean();

  if (!shop) return null;

  return {
    shopId: shop.shopId,
    shopName: shop.shopName,
    phone: shop.phone,
    address: shop.address,
    pricing: {
      ...DEFAULT_SHOP_PRICING,
      ...(shop.pricing || {}),
      additionalServices: Array.isArray(shop.pricing?.additionalServices)
        ? shop.pricing.additionalServices
        : [],
    },
    offlinePaymentOnly: true,
  };
}
