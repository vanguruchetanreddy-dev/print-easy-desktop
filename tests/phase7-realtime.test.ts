import test from "node:test";
import assert from "node:assert/strict";
import fs from "fs/promises";
import path from "path";
import http from "http";
import express from "express";
import { io as ioClient, type Socket as ClientSocket } from "socket.io-client";
import { MongoMemoryServer } from "mongodb-memory-server";
import { PDFDocument } from "pdf-lib";

import { connectDB, disconnectDB } from "../src/lib/db";
import { AUTH_COOKIE_NAME } from "../src/lib/auth";
import { resetRateLimitStoreForTests } from "../src/lib/rate-limit";
import { createOrderUploadRouter } from "../server/upload-router";
import { emitOrderUpdated, initSocketIO } from "../server/socket";

import { POST as registerPOST } from "../src/app/api/auth/register/route";
import { POST as shopPOST } from "../src/app/api/owner/shop/route";
import { GET as dashboardGET } from "../src/app/api/owner/dashboard/route";

let mongod: MongoMemoryServer | null = null;
let server: http.Server | null = null;
let baseUrl = "";

const originalMongoUri = process.env.MONGODB_URI;
const originalJwtSecret = process.env.JWT_SECRET;
const originalStorageDir = process.env.STORAGE_DIR;
const testStorageDir = path.resolve(
  process.cwd(),
  "storage",
  `test-phase7-${Date.now()}`
);

function extractCookie(res: Response): string {
  const header = res.headers.get("set-cookie");
  assert.ok(header, "Expected Set-Cookie header");
  const match = header.match(new RegExp(`${AUTH_COOKIE_NAME}=([^;]+)`));
  assert.ok(match && match[1]);
  return `${AUTH_COOKIE_NAME}=${match[1]}`;
}

async function createPdfBuffer(pages = 2): Promise<Buffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage([595, 842]);
  return Buffer.from(await doc.save());
}

async function setupShop(name: string, email: string, shopName: string) {
  const regRes = await registerPOST(
    new Request("http://localhost:3000/api/auth/register", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": `10.7.0.${Math.floor(Math.random() * 200) + 1}`,
      },
      body: JSON.stringify({ name, email, password: "SocketOwner2026" }),
    })
  );
  const cookie = extractCookie(regRes);
  const shopRes = await shopPOST(
    new Request("http://localhost:3000/api/owner/shop", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({
        shopName,
        ownerName: name,
        phone: "9876543210",
        address: "77 Realtime Plaza",
        email,
      }),
    })
  );
  assert.equal(shopRes.status, 201);
  return { cookie, shop: (await shopRes.json()).shop };
}

function connectSocket(cookie?: string): Promise<ClientSocket> {
  return new Promise((resolve, reject) => {
    const client = ioClient(baseUrl, {
      path: "/socket.io",
      transports: ["websocket", "polling"],
      extraHeaders: cookie ? { cookie } : undefined,
    });
    client.once("connect", () => resolve(client));
    client.once("connect_error", (err) => reject(err));
  });
}

function emitWithAck<T>(
  socket: ClientSocket,
  event: string,
  arg: string
): Promise<T> {
  return new Promise((resolve) => {
    socket.emit(event, arg, (ack: T) => resolve(ack));
  });
}

async function submitOrder(params: {
  shopId: string;
  customerName: string;
  idempotencyKey: string;
}) {
  const pdf = await createPdfBuffer(2);
  const form = new FormData();
  form.append("shopId", params.shopId);
  form.append("customerName", params.customerName);
  form.append("customerPhone", "9876509876");
  form.append("idempotencyKey", params.idempotencyKey);
  form.append(
    "preferences",
    JSON.stringify([
      {
        copies: 1,
        colorMode: "bw",
        sideMode: "single",
        paperSize: "A4",
        pageRange: "all",
        finishing: "none",
      },
    ])
  );
  form.append(
    "files",
    new Blob([new Uint8Array(pdf)], { type: "application/pdf" }),
    "notes.pdf"
  );
  return fetch(`${baseUrl}/api/orders/submit`, {
    method: "POST",
    body: form,
  });
}

test.before(async () => {
  process.env.JWT_SECRET =
    "test-super-secret-jwt-key-with-more-than-32-characters-12345";
  process.env.STORAGE_DIR = path.join(testStorageDir, "uploads");
  mongod = await MongoMemoryServer.create();
  process.env.MONGODB_URI = mongod.getUri("print_easy");
  await disconnectDB();
  await connectDB();
  resetRateLimitStoreForTests();

  const app = express();
  app.use(createOrderUploadRouter());
  server = http.createServer(app);
  globalThis.__printEasyIO = undefined;
  initSocketIO(server);

  await new Promise<void>((resolve) => {
    server!.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

test.after(async () => {
  if (server) {
    await new Promise<void>((resolve) => server!.close(() => resolve()));
  }
  globalThis.__printEasyIO = undefined;
  await disconnectDB();
  if (mongod) await mongod.stop();
  await fs.rm(testStorageDir, { recursive: true, force: true }).catch(() => {});
  process.env.MONGODB_URI = originalMongoUri;
  process.env.JWT_SECRET = originalJwtSecret;
  process.env.STORAGE_DIR = originalStorageDir;
});

test("1. Unauthenticated socket is rejected from shop rooms; cross-shop access is blocked", async () => {
  const ownerA = await setupShop("RT Owner A", "rta@socket.test", "RT Shop A");
  const ownerB = await setupShop("RT Owner B", "rtb@socket.test", "RT Shop B");

  const anonSocket = await connectSocket();
  const ownerBSocket = await connectSocket(ownerB.cookie);

  try {
    // Unauthenticated client cannot join Shop A's room
    const anonAck = await emitWithAck<{ ok: boolean; error?: string }>(
      anonSocket,
      "join:shop",
      ownerA.shop.shopId
    );
    assert.equal(anonAck.ok, false);

    // Owner B cannot join Owner A's room
    const crossAck = await emitWithAck<{ ok: boolean; error?: string }>(
      ownerBSocket,
      "join:shop",
      ownerA.shop.shopId
    );
    assert.equal(crossAck.ok, false);

    // Owner B joins their own room cleanly
    const ownBAck = await emitWithAck<{ ok: boolean; shopId?: string }>(
      ownerBSocket,
      "join:shop",
      ownerB.shop.shopId
    );
    assert.equal(ownBAck.ok, true);
    assert.equal(ownBAck.shopId, ownerB.shop.shopId);
  } finally {
    anonSocket.disconnect();
    ownerBSocket.disconnect();
  }
});

test("2. Real-time order:created delivery, shop isolation, duplicate prevention, and customer order:updated sync", async () => {
  const ownerA = await setupShop("RT Owner 1", "rt1@socket.test", "RT Shop 1");
  const ownerB = await setupShop("RT Owner 2", "rt2@socket.test", "RT Shop 2");

  const sockA = await connectSocket(ownerA.cookie);
  const sockB = await connectSocket(ownerB.cookie);
  const anonSock = await connectSocket();

  const receivedA: Array<Record<string, unknown>> = [];
  const receivedB: Array<Record<string, unknown>> = [];
  const receivedAnon: Array<Record<string, unknown>> = [];

  sockA.on("order:created", (d) => receivedA.push(d));
  sockB.on("order:created", (d) => receivedB.push(d));
  anonSock.on("order:created", (d) => receivedAnon.push(d));

  try {
    const ackA = await emitWithAck<{ ok: boolean; shopId?: string }>(
      sockA,
      "join:shop",
      ownerA.shop.shopId
    );
    const ackB = await emitWithAck<{ ok: boolean; shopId?: string }>(
      sockB,
      "join:shop",
      ownerB.shop.shopId
    );
    assert.equal(ackA.ok, true);
    assert.equal(ackB.ok, true);

    // Customer submits order to Shop 1
    const res1 = await submitOrder({
      shopId: ownerA.shop.shopId,
      customerName: "Priya Nair",
      idempotencyKey: "rt-idem-001",
    });
    assert.equal(res1.status, 201);
    const order1 = (await res1.json()).order;

    await new Promise((r) => setTimeout(r, 250));

    assert.equal(receivedA.length, 1);
    assert.equal(receivedA[0].orderId, order1.orderId);
    assert.equal(receivedA[0].customerName, "Priya Nair");
    assert.equal(receivedA[0].documentCount, 1);
    assert.equal("customerPhone" in receivedA[0], false);
    assert.equal("storagePath" in receivedA[0], false);

    // Shop 2 and unauthenticated sockets must receive zero events
    assert.equal(receivedB.length, 0);
    assert.equal(receivedAnon.length, 0);

    // Duplicate retry with same idempotencyKey must NOT emit another order:created
    const dupRes = await submitOrder({
      shopId: ownerA.shop.shopId,
      customerName: "Priya Nair",
      idempotencyKey: "rt-idem-001",
    });
    assert.equal(dupRes.status, 200);
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(receivedA.length, 1);

    // Customer joins order:<orderId> room for tracking updates
    const customerSock = await connectSocket();
    const customerUpdates: Array<Record<string, unknown>> = [];
    customerSock.on("order:updated", (u) => customerUpdates.push(u));

    const badOrderAck = await emitWithAck<{ ok: boolean }>(
      customerSock,
      "join:order",
      "ORD-NONEXISTENT-999"
    );
    assert.equal(badOrderAck.ok, false);

    const goodOrderAck = await emitWithAck<{ ok: boolean; orderId?: string }>(
      customerSock,
      "join:order",
      order1.orderId
    );
    assert.equal(goodOrderAck.ok, true);

    emitOrderUpdated({
      orderId: order1.orderId,
      shopId: ownerA.shop.shopId,
      orderStatus: "Approved",
      paymentStatus: "Unpaid",
      updatedAt: new Date().toISOString(),
    });

    await new Promise((r) => setTimeout(r, 200));
    assert.equal(customerUpdates.length, 1);
    assert.equal(customerUpdates[0].orderStatus, "Approved");
    assert.equal("customerName" in customerUpdates[0], false);
    assert.equal("customerPhone" in customerUpdates[0], false);

    customerSock.disconnect();
  } finally {
    sockA.disconnect();
    sockB.disconnect();
    anonSock.disconnect();
  }
});

test("3. Reconnection & missed-order recovery syncs missed orders from MongoDB", async () => {
  const owner = await setupShop(
    "Recovery Owner",
    "rec@socket.test",
    "Recovery Shop"
  );

  // Connect then disconnect to simulate temporary offline state
  const sock = await connectSocket(owner.cookie);
  const ack1 = await emitWithAck<{ ok: boolean }>(
    sock,
    "join:shop",
    owner.shop.shopId
  );
  assert.equal(ack1.ok, true);
  sock.disconnect();

  // Order submitted while owner desktop is offline
  const missedRes = await submitOrder({
    shopId: owner.shop.shopId,
    customerName: "Offline Window Customer",
    idempotencyKey: "rt-missed-001",
  });
  assert.equal(missedRes.status, 201);
  const missedOrder = (await missedRes.json()).order;

  // Owner reconnects & recovers via /api/owner/dashboard
  const sockReconnected = await connectSocket(owner.cookie);
  const ack2 = await emitWithAck<{ ok: boolean; shopId?: string }>(
    sockReconnected,
    "join:shop",
    owner.shop.shopId
  );
  assert.equal(ack2.ok, true);
  assert.equal(ack2.shopId, owner.shop.shopId);

  const dashRes = await dashboardGET(
    new Request("http://localhost:3000/api/owner/dashboard", {
      headers: { cookie: owner.cookie },
    })
  );
  assert.equal(dashRes.status, 200);
  const dash = await dashRes.json();
  assert.equal(dash.stats.totalOrders, 1);
  assert.equal(dash.recentOrders[0].orderId, missedOrder.orderId);
  assert.equal(dash.recentOrders[0].customerName, "Offline Window Customer");

  sockReconnected.disconnect();
});
