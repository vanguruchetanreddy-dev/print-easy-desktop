import type { IShop } from "@/models/Shop";
import { buildShopUploadUrl, generateShopQrDataUrl } from "@/lib/qr";

export interface ShopQrMetadata {
  qrCode: string;
  qrTargetUrl: string;
  qrVersion: number;
  qrUpdatedAt: Date;
  isLocalhostWarning: boolean;
}

export async function ensureShopQrCode(
  shop: IShop,
  req?: Request,
  forceRegenerate = false
): Promise<ShopQrMetadata> {
  const resolved = buildShopUploadUrl(shop.shopId, req);

  if (forceRegenerate || !shop.qrCode || !shop.qrTargetUrl) {
    const targetUrl = resolved.url;
    const dataUrl = await generateShopQrDataUrl(targetUrl);
    shop.qrCode = dataUrl;
    shop.qrTargetUrl = targetUrl;
    shop.qrVersion = forceRegenerate ? (shop.qrVersion || 1) + 1 : shop.qrVersion || 1;
    shop.qrUpdatedAt = new Date();
    await shop.save();
  }

  return {
    qrCode: shop.qrCode,
    qrTargetUrl: shop.qrTargetUrl,
    qrVersion: shop.qrVersion || 1,
    qrUpdatedAt: shop.qrUpdatedAt || shop.updatedAt || new Date(),
    isLocalhostWarning: resolved.isLocalhostWarning,
  };
}
