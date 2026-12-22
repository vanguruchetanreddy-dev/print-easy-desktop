import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";

import { connectDB, disconnectDB } from "../src/lib/db";
import { AUTH_COOKIE_NAME } from "../src/lib/auth";
import { resetRateLimitStoreForTests } from "../src/lib/rate-limit";
import { User } from "../src/models/User";
import { Shop } from "../src/models/Shop";
import { Order } from "../src/models/Order";

import { POST as registerPOST } from "../src/app/api/auth/register/route";
import {
  GET as shopGET,
  POST as shopPOST,
  PATCH as shopPATCH,
} from "../src/app/api/owner/shop/route";
import { GET as dashboardGET } from "../src/app/api/owner/dashboard/route";

let mongod: MongoMemoryServer | null = null;
const originalMongoUri = process.env.MONGODB_URI;
const originalJwtSecret = process.env.JWT_SECRET;

function extractCookie(res: Response): string {
  const header = res.headers.get("set-cookie");
  assert.ok(header, "Expected Set-Cookie header");
  const match = header.match(new RegExp(`${AUTH_COOKIE_NAME}=([^;]+)`));
  assert.ok(match && match[1], "Expected session cookie value");
  return `${AUTH_COOKIE_NAME}=${match[1]}`;
}

async function createOwnerSession(name: string, email: string) {
  const res = await registerPOST(
    new Request("http://localhost:3000/api/auth/register", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": `10.0.0.${Math.floor(Math.random() * 200) + 1}`,
      },
      body: JSON.stringify({ name, email, password: "OwnerPass2026" }),
    })
  );
  assert.equal(res.status, 201);
  const body = (await res.json()) as { user: { id: string } };
  return { userId: body.user.id, cookie: extractCookie(res) };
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

test("1. Unauthenticated access to owner shop and dashboard APIs returns 401", async () => {
  const r1 = await dashboardGET(
    new Request("http://localhost:3000/api/owner/dashboard")
  );
  assert.equal(r1.status, 401);

  const r2 = await shopGET(new Request("http://localhost:3000/api/owner/shop"));
  assert.equal(r2.status, 401);

  const r3 = await shopPOST(
    new Request("http://localhost:3000/api/owner/shop", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    })
  );
  assert.equal(r3.status, 401);

  const r4 = await shopPATCH(
    new Request("http://localhost:3000/api/owner/shop", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ shopName: "Hack" }),
    })
  );
  assert.equal(r4.status, 401);
});

test("2. Shop registration, duplicate prevention, updates, and pricing config", async () => {
  const ownerA = await createOwnerSession(
    "Ananya Sharma",
    "ananya@xeroxhub.test"
  );

  // Dashboard before shop registration shows shopRegistered: false
  const preDash = await dashboardGET(
    new Request("http://localhost:3000/api/owner/dashboard", {
      headers: { cookie: ownerA.cookie },
    })
  );
  assert.equal(preDash.status, 200);
  const preDashJson = await preDash.json();
  assert.equal(preDashJson.shopRegistered, false);

  // Invalid shop registration rejected (400)
  const badShop = await shopPOST(
    new Request("http://localhost:3000/api/owner/shop", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        cookie: ownerA.cookie,
      },
      body: JSON.stringify({
        shopName: "A",
        ownerName: "Ananya",
        phone: "bad",
        address: "1",
        email: "not-an-email",
      }),
    })
  );
  assert.equal(badShop.status, 400);

  // Valid shop registration succeeds (201)
  const createRes = await shopPOST(
    new Request("http://localhost:3000/api/owner/shop", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        cookie: ownerA.cookie,
      },
      body: JSON.stringify({
        shopName: "GreenLeaf Xerox & Prints",
        ownerName: "Ananya Sharma",
        phone: "+91 98765 43210",
        address: "14 MG Road, Near University Gate",
        email: "contact@greenleafprints.test",
      }),
    })
  );
  assert.equal(createRes.status, 201);
  const createdJson = await createRes.json();
  const shopIdA = createdJson.shop.shopId as string;
  assert.ok(shopIdA.startsWith("PE-"));

  // User document updated with shopId
  const dbUser = await User.findById(ownerA.userId).lean();
  assert.equal(dbUser?.shopId, shopIdA);

  // Duplicate shop registration by same owner blocked with 409
  const dupRes = await shopPOST(
    new Request("http://localhost:3000/api/owner/shop", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        cookie: ownerA.cookie,
      },
      body: JSON.stringify({
        shopName: "Second Shop Attempt",
        ownerName: "Ananya Sharma",
        phone: "+91 98765 43210",
        address: "22 Another Road",
        email: "second@greenleafprints.test",
      }),
    })
  );
  assert.equal(dupRes.status, 409);

  // Update shop details & pricing configuration via PATCH
  const patchRes = await shopPATCH(
    new Request("http://localhost:3000/api/owner/shop", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        cookie: ownerA.cookie,
      },
      body: JSON.stringify({
        shopName: "GreenLeaf Express Xerox",
        phone: "+91 99887 76655",
        pricing: {
          bwSinglePerPage: 1.5,
          bwDoublePerPage: 2.5,
          colorSinglePerPage: 12,
          colorDoublePerPage: 20,
          photocopyBwPerPage: 1,
          photocopyColorPerPage: 7,
          spiralBinding: 35,
          laminationA4: 30,
          scanningPerPage: 4,
          currency: "INR",
          additionalServices: [
            { name: "Glossy Photo Print", price: 40, unit: "per sheet" },
          ],
        },
      }),
    })
  );
  assert.equal(patchRes.status, 200);
  const patched = await patchRes.json();
  assert.equal(patched.shop.shopName, "GreenLeaf Express Xerox");
  assert.equal(patched.shop.shopId, shopIdA);
  assert.equal(patched.shop.pricing.bwSinglePerPage, 1.5);
  assert.equal(patched.shop.pricing.photocopyBwPerPage, 1);
  assert.equal(patched.shop.pricing.additionalServices.length, 1);
  assert.equal(
    patched.shop.pricing.additionalServices[0].name,
    "Glossy Photo Print"
  );
});

test("3. Owner data isolation and real MongoDB dashboard metrics", async () => {
  const ownerA = await createOwnerSession("Owner One", "owner1@iso.test");
  const ownerB = await createOwnerSession("Owner Two", "owner2@iso.test");

  const shopARes = await shopPOST(
    new Request("http://localhost:3000/api/owner/shop", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: ownerA.cookie },
      body: JSON.stringify({
        shopName: "Shop Alpha",
        ownerName: "Owner One",
        phone: "9000000001",
        address: "Address Alpha 123",
        email: "alpha@iso.test",
      }),
    })
  );
  const shopAId = (await shopARes.json()).shop.shopId as string;

  const shopBRes = await shopPOST(
    new Request("http://localhost:3000/api/owner/shop", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: ownerB.cookie },
      body: JSON.stringify({
        shopName: "Shop Beta",
        ownerName: "Owner Two",
        phone: "9000000002",
        address: "Address Beta 456",
        email: "beta@iso.test",
      }),
    })
  );
  const shopBId = (await shopBRes.json()).shop.shopId as string;

  // Insert real Order documents for Shop A and Shop B
  await Order.create([
    {
      orderId: "ORD-A1",
      shopId: shopAId,
      files: [],
      printingPreferences: {
        colorMode: "bw",
        sideMode: "single",
        copies: 2,
        pageRange: "all",
        paperSize: "A4",
      },
      numberOfPages: 10,
      numberOfCopies: 2,
      totalAmount: 40,
      orderStatus: "Completed",
      paymentStatus: "Paid",
      paymentMethod: "Cash",
    },
    {
      orderId: "ORD-A2",
      shopId: shopAId,
      files: [],
      printingPreferences: {
        colorMode: "color",
        sideMode: "single",
        copies: 1,
        pageRange: "all",
        paperSize: "A4",
      },
      numberOfPages: 5,
      numberOfCopies: 1,
      totalAmount: 50,
      orderStatus: "New Order",
      paymentStatus: "Unpaid",
      paymentMethod: null,
    },
    {
      orderId: "ORD-B1",
      shopId: shopBId,
      files: [],
      printingPreferences: {
        colorMode: "color",
        sideMode: "double",
        copies: 3,
        pageRange: "all",
        paperSize: "A4",
      },
      numberOfPages: 20,
      numberOfCopies: 3,
      totalAmount: 999,
      orderStatus: "Completed",
      paymentStatus: "Paid",
      paymentMethod: "UPI",
    },
  ]);

  // Verify Owner A dashboard sees ONLY Shop A orders & revenue
  const dashARes = await dashboardGET(
    new Request("http://localhost:3000/api/owner/dashboard", {
      headers: { cookie: ownerA.cookie },
    })
  );
  assert.equal(dashARes.status, 200);
  const dashA = await dashARes.json();
  assert.equal(dashA.shop.shopId, shopAId);
  assert.equal(dashA.stats.totalOrders, 2);
  assert.equal(dashA.stats.pendingOrders, 1);
  assert.equal(dashA.stats.completedOrders, 1);
  assert.equal(dashA.stats.unpaidOrders, 1);
  assert.equal(dashA.stats.dailyRevenue, 40);
  assert.equal(dashA.recentOrders.length, 2);
  assert.ok(
    dashA.recentOrders.every((o: { orderId: string }) =>
      o.orderId.startsWith("ORD-A")
    )
  );

  // Verify Owner B sees ONLY Shop B
  const dashBRes = await dashboardGET(
    new Request("http://localhost:3000/api/owner/dashboard", {
      headers: { cookie: ownerB.cookie },
    })
  );
  assert.equal(dashBRes.status, 200);
  const dashB = await dashBRes.json();
  assert.equal(dashB.shop.shopId, shopBId);
  assert.equal(dashB.stats.totalOrders, 1);
  assert.equal(dashB.stats.dailyRevenue, 999);

  // Verify /api/owner/shop isolates shop lookup by ownerId
  const getBShop = await shopGET(
    new Request("http://localhost:3000/api/owner/shop", {
      headers: { cookie: ownerB.cookie },
    })
  );
  const getBJson = await getBShop.json();
  assert.equal(getBJson.shop.shopId, shopBId);
  assert.notEqual(getBJson.shop.shopId, shopAId);
  assert.equal((await Shop.countDocuments({ shopId: shopAId })), 1);
});
