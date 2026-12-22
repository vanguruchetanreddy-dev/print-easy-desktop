import test from "node:test";
import assert from "node:assert/strict";
import { MongoMemoryServer } from "mongodb-memory-server";
import { PDFDocument } from "pdf-lib";
import { PNG } from "pngjs";
import jsQR from "jsqr";

import { connectDB, disconnectDB } from "../src/lib/db";
import { AUTH_COOKIE_NAME } from "../src/lib/auth";
import { resetRateLimitStoreForTests } from "../src/lib/rate-limit";
import { Shop } from "../src/models/Shop";

import { POST as registerPOST } from "../src/app/api/auth/register/route";
import { POST as shopPOST } from "../src/app/api/owner/shop/route";
import { GET as dashboardGET } from "../src/app/api/owner/dashboard/route";
import { GET as qrGET } from "../src/app/api/owner/qr/route";
import { POST as qrRegeneratePOST } from "../src/app/api/owner/qr/regenerate/route";
import { GET as qrDownloadGET } from "../src/app/api/owner/qr/download/route";

let mongod: MongoMemoryServer | null = null;
const originalMongoUri = process.env.MONGODB_URI;
const originalJwtSecret = process.env.JWT_SECRET;
const originalPublicUrl = process.env.NEXT_PUBLIC_APP_URL;

function extractCookie(res: Response): string {
  const header = res.headers.get("set-cookie");
  assert.ok(header, "Expected Set-Cookie header");
  const match = header.match(new RegExp(`${AUTH_COOKIE_NAME}=([^;]+)`));
  assert.ok(match && match[1], "Expected session cookie value");
  return `${AUTH_COOKIE_NAME}=${match[1]}`;
}

async function registerOwner(name: string, email: string) {
  const res = await registerPOST(
    new Request("http://localhost:3000/api/auth/register", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": `10.1.0.${Math.floor(Math.random() * 200) + 1}`,
      },
      body: JSON.stringify({ name, email, password: "QrOwner2026" }),
    })
  );
  assert.equal(res.status, 201);
  return extractCookie(res);
}

function decodeQrFromPngBuffer(buf: Buffer): string {
  const png = PNG.sync.read(buf);
  const decoded = jsQR(
    new Uint8ClampedArray(png.data),
    png.width,
    png.height
  );
  assert.ok(decoded, "Expected QR code PNG to be decodable by jsQR");
  return decoded.data;
}

test.before(async () => {
  process.env.JWT_SECRET =
    "test-super-secret-jwt-key-with-more-than-32-characters-12345";
  process.env.NEXT_PUBLIC_APP_URL = "https://printeasy.example.com";
  mongod = await MongoMemoryServer.create();
  process.env.MONGODB_URI = mongod.getUri("print_easy");
  await disconnectDB();
  await connectDB();
  resetRateLimitStoreForTests();
});

test.after(async () => {
  await disconnectDB();
  if (mongod) await mongod.stop();
  process.env.MONGODB_URI = originalMongoUri;
  process.env.JWT_SECRET = originalJwtSecret;
  process.env.NEXT_PUBLIC_APP_URL = originalPublicUrl;
});

test("1. Unauthenticated QR endpoints return 401 and missing-shop returns 404", async () => {
  assert.equal(
    (await qrGET(new Request("http://localhost:3000/api/owner/qr"))).status,
    401
  );
  assert.equal(
    (
      await qrRegeneratePOST(
        new Request("http://localhost:3000/api/owner/qr/regenerate", {
          method: "POST",
        })
      )
    ).status,
    401
  );
  assert.equal(
    (
      await qrDownloadGET(
        new Request("http://localhost:3000/api/owner/qr/download?format=png")
      )
    ).status,
    401
  );

  const noShopCookie = await registerOwner("No Shop", "noshop@qr.test");
  const noShopRes = await qrGET(
    new Request("http://localhost:3000/api/owner/qr", {
      headers: { cookie: noShopCookie },
    })
  );
  assert.equal(noShopRes.status, 404);
});

test("2. Auto QR generation, public URL destination, PNG decode, PDF poster, and shop isolation", async () => {
  const cookieA = await registerOwner("Owner Alpha", "alpha@qr.test");
  const cookieB = await registerOwner("Owner Beta", "beta@qr.test");

  const shopARes = await shopPOST(
    new Request("http://localhost:3000/api/owner/shop", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: cookieA },
      body: JSON.stringify({
        shopName: "Alpha Print Studio",
        ownerName: "Owner Alpha",
        phone: "+91 98765 11111",
        address: "101 Main Market, Hyderabad",
        email: "alpha@qr.test",
      }),
    })
  );
  assert.equal(shopARes.status, 201);
  const shopA = (await shopARes.json()).shop;
  assert.ok(shopA.qrCode.startsWith("data:image/png;base64,"));
  assert.equal(
    shopA.qrTargetUrl,
    `https://printeasy.example.com/shop/${shopA.shopId}`
  );

  const shopBRes = await shopPOST(
    new Request("http://localhost:3000/api/owner/shop", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: cookieB },
      body: JSON.stringify({
        shopName: "Beta Xerox Center",
        ownerName: "Owner Beta",
        phone: "+91 98765 22222",
        address: "202 College Road, Pune",
        email: "beta@qr.test",
      }),
    })
  );
  assert.equal(shopBRes.status, 201);
  const shopB = (await shopBRes.json()).shop;

  // QR codes must be unique per shop
  assert.notEqual(shopA.shopId, shopB.shopId);
  assert.notEqual(shopA.qrTargetUrl, shopB.qrTargetUrl);
  assert.notEqual(shopA.qrCode, shopB.qrCode);

  // Dashboard exposes shop QR preview
  const dashA = await (
    await dashboardGET(
      new Request("http://localhost:3000/api/owner/dashboard", {
        headers: { cookie: cookieA },
      })
    )
  ).json();
  assert.equal(dashA.shop.qrTargetUrl, shopA.qrTargetUrl);
  assert.equal(dashA.shop.qrCode, shopA.qrCode);

  // PNG download returns 1024x1024 PNG whose decoded QR matches /shop/[shopId]
  const pngRes = await qrDownloadGET(
    new Request("http://localhost:3000/api/owner/qr/download?format=png", {
      headers: { cookie: cookieA },
    })
  );
  assert.equal(pngRes.status, 200);
  assert.equal(pngRes.headers.get("content-type"), "image/png");
  assert.ok(
    pngRes.headers
      .get("content-disposition")
      ?.includes(`print-easy-qr-${shopA.shopId}.png`)
  );
  const pngBuf = Buffer.from(await pngRes.arrayBuffer());
  const parsedPng = PNG.sync.read(pngBuf);
  assert.equal(parsedPng.width, 1024);
  assert.equal(parsedPng.height, 1024);
  assert.equal(decodeQrFromPngBuffer(pngBuf), shopA.qrTargetUrl);

  // Owner B's PNG decodes to Owner B's shop URL, never Owner A's
  const pngBRes = await qrDownloadGET(
    new Request("http://localhost:3000/api/owner/qr/download?format=png", {
      headers: { cookie: cookieB },
    })
  );
  const decodedB = decodeQrFromPngBuffer(
    Buffer.from(await pngBRes.arrayBuffer())
  );
  assert.equal(decodedB, shopB.qrTargetUrl);
  assert.notEqual(decodedB, shopA.qrTargetUrl);

  // PDF poster download returns valid A4 PDF
  const pdfRes = await qrDownloadGET(
    new Request("http://localhost:3000/api/owner/qr/download?format=pdf", {
      headers: { cookie: cookieA },
    })
  );
  assert.equal(pdfRes.status, 200);
  assert.equal(pdfRes.headers.get("content-type"), "application/pdf");
  const pdfBytes = new Uint8Array(await pdfRes.arrayBuffer());
  assert.equal(Buffer.from(pdfBytes.slice(0, 5)).toString("utf8"), "%PDF-");
  const loadedPdf = await PDFDocument.load(pdfBytes);
  assert.equal(loadedPdf.getPageCount(), 1);
  const size = loadedPdf.getPage(0).getSize();
  assert.ok(Math.abs(size.width - 595.28) < 1);
  assert.ok(Math.abs(size.height - 841.89) < 1);

  // Invalid format returns 400
  const badFmt = await qrDownloadGET(
    new Request("http://localhost:3000/api/owner/qr/download?format=svg", {
      headers: { cookie: cookieA },
    })
  );
  assert.equal(badFmt.status, 400);
});

test("3. QR regeneration updates version/destination and persists across DB reconnect", async () => {
  const cookie = await registerOwner("Persist Owner", "persist@qr.test");
  const shopRes = await shopPOST(
    new Request("http://localhost:3000/api/owner/shop", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({
        shopName: "Persist Xerox",
        ownerName: "Persist Owner",
        phone: "9876543210",
        address: "50 Station Road",
        email: "persist@qr.test",
      }),
    })
  );
  const shop = (await shopRes.json()).shop;
  assert.equal(shop.qrVersion, 1);

  // Change configured public URL and regenerate QR
  process.env.NEXT_PUBLIC_APP_URL = "https://shop-portal.printeasy.in";
  const regenRes = await qrRegeneratePOST(
    new Request("http://localhost:3000/api/owner/qr/regenerate", {
      method: "POST",
      headers: { cookie },
    })
  );
  assert.equal(regenRes.status, 200);
  const regenJson = await regenRes.json();
  assert.equal(regenJson.qr.qrVersion, 2);
  assert.equal(
    regenJson.qr.qrTargetUrl,
    `https://shop-portal.printeasy.in/shop/${shop.shopId}`
  );

  // Simulate server restart by disconnecting and reconnecting Mongoose
  await disconnectDB();
  await connectDB();

  const afterRestartRes = await qrGET(
    new Request("http://localhost:3000/api/owner/qr", {
      headers: { cookie },
    })
  );
  assert.equal(afterRestartRes.status, 200);
  const afterRestart = await afterRestartRes.json();
  assert.equal(afterRestart.qr.qrVersion, 2);
  assert.equal(
    afterRestart.qr.qrTargetUrl,
    `https://shop-portal.printeasy.in/shop/${shop.shopId}`
  );

  const dbShop = await Shop.findOne({ shopId: shop.shopId }).lean();
  assert.equal(dbShop?.qrVersion, 2);
});
