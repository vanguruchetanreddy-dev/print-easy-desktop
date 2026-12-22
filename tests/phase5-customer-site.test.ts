import test from "node:test";
import assert from "node:assert/strict";
import { MongoMemoryServer } from "mongodb-memory-server";

import { connectDB, disconnectDB } from "../src/lib/db";
import { AUTH_COOKIE_NAME } from "../src/lib/auth";
import { resetRateLimitStoreForTests } from "../src/lib/rate-limit";
import { DEFAULT_SHOP_PRICING } from "../src/types/domain";
import {
  MAX_FILE_SIZE_BYTES,
  validateIncomingFiles,
} from "../src/lib/file-validation";
import {
  calculateDocumentCost,
  calculateOrderSummary,
  parsePageRangeCount,
  type DocumentPrintConfig,
} from "../src/lib/pricing-calculator";

import { POST as registerPOST } from "../src/app/api/auth/register/route";
import { POST as shopPOST } from "../src/app/api/owner/shop/route";
import { GET as publicShopGET } from "../src/app/api/shops/[shopId]/route";

let mongod: MongoMemoryServer | null = null;
const originalMongoUri = process.env.MONGODB_URI;
const originalJwtSecret = process.env.JWT_SECRET;

function extractCookie(res: Response): string {
  const header = res.headers.get("set-cookie");
  assert.ok(header, "Expected Set-Cookie header");
  const match = header.match(new RegExp(`${AUTH_COOKIE_NAME}=([^;]+)`));
  assert.ok(match && match[1]);
  return `${AUTH_COOKIE_NAME}=${match[1]}`;
}

test.before(async () => {
  process.env.JWT_SECRET =
    "test-super-secret-jwt-key-with-more-than-32-characters-12345";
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
});

test("1. Public shop API handles valid/invalid shopIds and never exposes private owner fields", async () => {
  const regRes = await registerPOST(
    new Request("http://localhost:3000/api/auth/register", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": "10.2.0.10",
      },
      body: JSON.stringify({
        name: "Private Owner Name",
        email: "private-owner@shop.test",
        password: "ShopOwner2026",
      }),
    })
  );
  const cookie = extractCookie(regRes);

  const createRes = await shopPOST(
    new Request("http://localhost:3000/api/owner/shop", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({
        shopName: "Campus Print Point",
        ownerName: "Private Owner Name",
        phone: "+91 91234 56789",
        address: "Near Engineering Block, City",
        email: "private-owner@shop.test",
        pricing: {
          bwSinglePerPage: 2.5,
          bwDoublePerPage: 4,
          colorSinglePerPage: 15,
          colorDoublePerPage: 25,
        },
      }),
    })
  );
  assert.equal(createRes.status, 201);
  const created = await createRes.json();
  const shopId = created.shop.shopId as string;

  // Valid shop lookup
  const validRes = await publicShopGET(
    new Request(`http://localhost:3000/api/shops/${shopId}`),
    { params: Promise.resolve({ shopId }) }
  );
  assert.equal(validRes.status, 200);
  const validJson = await validRes.json();
  assert.equal(validJson.shop.shopId, shopId);
  assert.equal(validJson.shop.shopName, "Campus Print Point");
  assert.equal(validJson.shop.pricing.bwSinglePerPage, 2.5);
  assert.equal(validJson.offlinePaymentOnly, true);

  // Private owner fields MUST NOT be exposed
  assert.equal("ownerId" in validJson.shop, false);
  assert.equal("ownerName" in validJson.shop, false);
  assert.equal("email" in validJson.shop, false);
  assert.equal("_id" in validJson.shop, false);
  assert.equal("qrCode" in validJson.shop, false);

  // Non-existent shopId -> 404
  const notFoundRes = await publicShopGET(
    new Request("http://localhost:3000/api/shops/PE-NOPE-0000"),
    { params: Promise.resolve({ shopId: "PE-NOPE-0000" }) }
  );
  assert.equal(notFoundRes.status, 404);

  // Malformed shopId -> 404
  const badIdRes = await publicShopGET(
    new Request("http://localhost:3000/api/shops/invalid$id"),
    { params: Promise.resolve({ shopId: "invalid$id" }) }
  );
  assert.equal(badIdRes.status, 404);
});

test("2. Document selection & client validation enforces supported types, size, duplicates, and max count", () => {
  const validFiles = [
    { name: "notes.pdf", size: 512_000, type: "application/pdf" },
    {
      name: "resume.docx",
      size: 120_000,
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    },
    { name: "id-front.jpg", size: 250_000, type: "image/jpeg" },
    { name: "diagram.png", size: 180_000, type: "image/png" },
  ];

  const ok = validateIncomingFiles(validFiles, []);
  assert.equal(ok.accepted.length, 4);
  assert.equal(ok.errors.length, 0);

  const badFiles = [
    { name: "script.exe", size: 50_000, type: "application/octet-stream" },
    { name: "empty.pdf", size: 0, type: "application/pdf" },
    {
      name: "huge.pdf",
      size: MAX_FILE_SIZE_BYTES + 1,
      type: "application/pdf",
    },
    { name: "notes.pdf", size: 512_000, type: "application/pdf" }, // duplicate
  ];

  const badResult = validateIncomingFiles(badFiles, ok.accepted);
  assert.equal(badResult.accepted.length, 0);
  assert.equal(badResult.errors.length, 4);

  // Max 10 files per order limit
  const existingTen = Array.from({ length: 10 }, (_, i) => ({
    name: `doc-${i}.pdf`,
    size: 1000 + i,
    type: "application/pdf",
  }));
  const overflow = validateIncomingFiles(
    [{ name: "doc-11.pdf", size: 5000, type: "application/pdf" }],
    existingTen
  );
  assert.equal(overflow.accepted.length, 0);
  assert.ok(overflow.errors[0].includes("Maximum 10"));
});

test("3. Page range unique count, bounds check, and order summary calculations", () => {
  const uniqueFive = parsePageRangeCount("1-3, 5, 2-4", 10);
  assert.equal(uniqueFive.valid, true);
  assert.equal(uniqueFive.selectedPages, 5);

  const outOfBounds = parsePageRangeCount("1-12", 8);
  assert.equal(outOfBounds.valid, false);

  const customPricing = {
    ...DEFAULT_SHOP_PRICING,
    bwSinglePerPage: 3,
    bwDoublePerPage: 5,
    colorSinglePerPage: 12,
    colorDoublePerPage: 22,
    spiralBinding: 40,
    laminationA4: 20,
  };

  const docs: DocumentPrintConfig[] = [
    {
      id: "1",
      fileName: "thesis.pdf",
      fileSize: 400_000,
      fileType: "application/pdf",
      detectedPages: 10,
      copies: 2,
      colorMode: "bw",
      sideMode: "double",
      paperSize: "A4",
      pageRange: "all",
      finishing: "spiralBinding",
    },
    {
      id: "2",
      fileName: "cover.png",
      fileSize: 150_000,
      fileType: "image/png",
      detectedPages: 1,
      copies: 2,
      colorMode: "color",
      sideMode: "single",
      paperSize: "A4",
      pageRange: "all",
      finishing: "laminationA4",
    },
  ];

  // Doc 1: 10 pages double-sided = 5 sheets * 2 copies * ₹5 = ₹50 + spiral (2 * ₹40 = ₹80) => ₹130
  const cost1 = calculateDocumentCost(docs[0], customPricing);
  assert.equal(cost1.printCost, 50);
  assert.equal(cost1.finishingCost, 80);
  assert.equal(cost1.totalCost, 130);

  // Doc 2: 1 page color single * 2 copies * ₹12 = ₹24 + lamination (1*2*₹20 = ₹40) => ₹64
  const cost2 = calculateDocumentCost(docs[1], customPricing);
  assert.equal(cost2.printCost, 24);
  assert.equal(cost2.finishingCost, 40);
  assert.equal(cost2.totalCost, 64);

  const summary = calculateOrderSummary(docs, customPricing);
  assert.equal(summary.totalDocuments, 2);
  assert.equal(summary.totalCopies, 4);
  assert.equal(summary.totalPages, 11);
  assert.equal(summary.totalEstimatedAmount, 194);
  assert.equal(summary.hasEstimatedPageCount, false);
  assert.equal(summary.hasInvalidRange, false);
});
