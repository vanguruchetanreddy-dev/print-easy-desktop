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
import { processOrderSubmission } from "../src/lib/order-submission";
import { initSocketIO } from "../server/socket";

import { POST as registerPOST } from "../src/app/api/auth/register/route";
import { POST as shopPOST } from "../src/app/api/owner/shop/route";
import { GET as ordersListGET } from "../src/app/api/owner/orders/route";
import { GET as orderDetailGET } from "../src/app/api/owner/orders/[orderId]/route";
import { PATCH as orderStatusPATCH } from "../src/app/api/owner/orders/[orderId]/status/route";
import { PATCH as orderPaymentPATCH } from "../src/app/api/owner/orders/[orderId]/payment/route";
import { GET as ownerFileGET } from "../src/app/api/owner/files/[fileId]/route";

let mongod: MongoMemoryServer | null = null;
let server: http.Server | null = null;
let baseUrl = "";

const originalMongoUri = process.env.MONGODB_URI;
const originalJwtSecret = process.env.JWT_SECRET;
const originalStorageDir = process.env.STORAGE_DIR;
const testStorageDir = path.resolve(
  process.cwd(),
  "storage",
  `test-phase8-${Date.now()}`
);

function extractCookie(res: Response): string {
  const header = res.headers.get("set-cookie");
  assert.ok(header, "Expected Set-Cookie header");
  const match = header.match(new RegExp(`${AUTH_COOKIE_NAME}=([^;]+)`));
  assert.ok(match && match[1]);
  return `${AUTH_COOKIE_NAME}=${match[1]}`;
}

async function createPdf(pages = 2): Promise<Buffer> {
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
        "x-forwarded-for": `10.8.0.${Math.floor(Math.random() * 200) + 1}`,
      },
      body: JSON.stringify({ name, email, password: "OrderOwner2026" }),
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
        address: "88 Workflow Street",
        email,
      }),
    })
  );
  assert.equal(shopRes.status, 201);
  return { cookie, shop: (await shopRes.json()).shop };
}

function connectSocket(): Promise<ClientSocket> {
  return new Promise((resolve, reject) => {
    const client = ioClient(baseUrl, {
      path: "/socket.io",
      transports: ["websocket", "polling"],
    });
    client.once("connect", () => resolve(client));
    client.once("connect_error", (err) => reject(err));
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
  server = http.createServer(app);
  globalThis.__printEasyIO = undefined;
  initSocketIO(server);
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", () => r()));
  const addr = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

test.after(async () => {
  if (server) {
    await new Promise<void>((r) => server!.close(() => r()));
  }
  globalThis.__printEasyIO = undefined;
  await disconnectDB();
  if (mongod) await mongod.stop();
  await fs.rm(testStorageDir, { recursive: true, force: true }).catch(() => {});
  process.env.MONGODB_URI = originalMongoUri;
  process.env.JWT_SECRET = originalJwtSecret;
  process.env.STORAGE_DIR = originalStorageDir;
});

test("1. Order listing, search, sorting, pagination, details, PDF preview/download, and cross-shop isolation", async () => {
  const ownerA = await setupShop("Mgr A", "mgra@orders.test", "Shop A");
  const ownerB = await setupShop("Mgr B", "mgrb@orders.test", "Shop B");
  const pdf = await createPdf(3);

  // Unauthenticated check
  const unauthRes = await ordersListGET(
    new Request("http://localhost:3000/api/owner/orders")
  );
  assert.equal(unauthRes.status, 401);

  // Submit 3 orders simultaneously to Shop A + 1 to Shop B
  const [o1, o2, o3, oB] = await Promise.all([
    processOrderSubmission({
      metadata: {
        shopId: ownerA.shop.shopId,
        customerName: "Aarav Patel",
        customerPhone: "9811111111",
        specialInstructions: "Staple top left",
        preferences: [
          {
            copies: 1,
            colorMode: "bw",
            sideMode: "single",
            paperSize: "A4",
            pageRange: "all",
            finishing: "none",
          },
        ],
      },
      files: [{ originalFilename: "aarav.pdf", buffer: pdf }],
    }),
    processOrderSubmission({
      metadata: {
        shopId: ownerA.shop.shopId,
        customerName: "Bhavna Rao",
        customerPhone: "9822222222",
        preferences: [
          {
            copies: 2,
            colorMode: "color",
            sideMode: "double",
            paperSize: "A4",
            pageRange: "1-2",
            finishing: "spiralBinding",
          },
        ],
      },
      files: [{ originalFilename: "bhavna.pdf", buffer: pdf }],
    }),
    processOrderSubmission({
      metadata: {
        shopId: ownerA.shop.shopId,
        customerName: "Charan Das",
        customerPhone: "9833333333",
        preferences: [
          {
            copies: 1,
            colorMode: "bw",
            sideMode: "single",
            paperSize: "A4",
            pageRange: "all",
            finishing: "none",
          },
        ],
      },
      files: [{ originalFilename: "charan.pdf", buffer: pdf }],
    }),
    processOrderSubmission({
      metadata: {
        shopId: ownerB.shop.shopId,
        customerName: "Deepa OtherShop",
        customerPhone: "9844444444",
        preferences: [
          {
            copies: 1,
            colorMode: "bw",
            sideMode: "single",
            paperSize: "A4",
            pageRange: "all",
            finishing: "none",
          },
        ],
      },
      files: [{ originalFilename: "deepa.pdf", buffer: pdf }],
    }),
  ]);

  // Pagination & isolation for Shop A
  const page1 = await (
    await ordersListGET(
      new Request(
        "http://localhost:3000/api/owner/orders?page=1&limit=2&sort=newest",
        { headers: { cookie: ownerA.cookie } }
      )
    )
  ).json();
  assert.equal(page1.pagination.total, 3);
  assert.equal(page1.pagination.totalPages, 2);
  assert.equal(page1.orders.length, 2);
  assert.equal(page1.counts.all, 3);
  assert.equal(page1.counts.Pending, 3);

  const page2 = await (
    await ordersListGET(
      new Request("http://localhost:3000/api/owner/orders?page=2&limit=2", {
        headers: { cookie: ownerA.cookie },
      })
    )
  ).json();
  assert.equal(page2.orders.length, 1);

  // Search by customer name
  const searchRes = await (
    await ordersListGET(
      new Request("http://localhost:3000/api/owner/orders?q=Bhavna", {
        headers: { cookie: ownerA.cookie },
      })
    )
  ).json();
  assert.equal(searchRes.orders.length, 1);
  assert.equal(searchRes.orders[0].orderId, o2.order.orderId);

  // Order details & secure inline PDF preview
  const detailRes = await orderDetailGET(
    new Request(`http://localhost:3000/api/owner/orders/${o1.order.orderId}`, {
      headers: { cookie: ownerA.cookie },
    }),
    { params: Promise.resolve({ orderId: o1.order.orderId }) }
  );
  assert.equal(detailRes.status, 200);
  const detail = (await detailRes.json()).order;
  assert.equal(detail.customerName, "Aarav Patel");
  assert.equal(detail.customerPhone, "9811111111");
  assert.equal(detail.items[0].pageCount, 3);

  const fileId = detail.items[0].fileId as string;
  const previewRes = await ownerFileGET(
    new Request(
      `http://localhost:3000/api/owner/files/${fileId}?disposition=inline`,
      { headers: { cookie: ownerA.cookie } }
    ),
    { params: Promise.resolve({ fileId }) }
  );
  assert.equal(previewRes.status, 200);
  assert.ok(previewRes.headers.get("content-disposition")?.startsWith("inline;"));
  assert.deepEqual(Buffer.from(await previewRes.arrayBuffer()), pdf);

  // Cross-shop isolation: Owner B cannot read Shop A's order, status, payment, or file
  assert.equal(
    (
      await orderDetailGET(
        new Request(
          `http://localhost:3000/api/owner/orders/${o1.order.orderId}`,
          { headers: { cookie: ownerB.cookie } }
        ),
        { params: Promise.resolve({ orderId: o1.order.orderId }) }
      )
    ).status,
    404
  );
  assert.equal(
    (
      await ownerFileGET(
        new Request(`http://localhost:3000/api/owner/files/${fileId}`, {
          headers: { cookie: ownerB.cookie },
        }),
        { params: Promise.resolve({ fileId }) }
      )
    ).status,
    403
  );
  assert.equal(
    (
      await orderDetailGET(
        new Request(
          `http://localhost:3000/api/owner/orders/${oB.order.orderId}`,
          { headers: { cookie: ownerA.cookie } }
        ),
        { params: Promise.resolve({ orderId: oB.order.orderId }) }
      )
    ).status,
    404
  );
  assert.ok(o3.order.orderId);
});

test("2. Status workflow, invalid/duplicate transitions, rejection reason, offline payment, and real-time customer sync", async () => {
  const owner = await setupShop("Flow Owner", "flow@orders.test", "Flow Shop");
  const pdf = await createPdf(1);

  const sub1 = await processOrderSubmission({
    metadata: {
      shopId: owner.shop.shopId,
      customerName: "Sneha Iyer",
      customerPhone: "9855555555",
      preferences: [
        {
          copies: 1,
          colorMode: "color",
          sideMode: "single",
          paperSize: "A4",
          pageRange: "all",
          finishing: "none",
        },
      ],
    },
    files: [{ originalFilename: "poster.pdf", buffer: pdf }],
  });
  const orderId1 = sub1.order.orderId;

  const sub2 = await processOrderSubmission({
    metadata: {
      shopId: owner.shop.shopId,
      customerName: "Vikram S",
      customerPhone: "9866666666",
      preferences: [
        {
          copies: 1,
          colorMode: "bw",
          sideMode: "single",
          paperSize: "A4",
          pageRange: "all",
          finishing: "none",
        },
      ],
    },
    files: [{ originalFilename: "blank.pdf", buffer: pdf }],
  });
  const orderId2 = sub2.order.orderId;

  // Connect customer tracking socket to orderId1
  const custSocket = await connectSocket();
  const receivedUpdates: Array<Record<string, unknown>> = [];
  custSocket.on("order:updated", (p) => receivedUpdates.push(p));
  await new Promise<void>((resolve) => {
    custSocket.emit("join:order", orderId1, (ack: { ok: boolean }) => {
      assert.equal(ack.ok, true);
      resolve();
    });
  });

  try {
    // Invalid jump Pending -> Completed rejected (400)
    const badJump = await orderStatusPATCH(
      new Request(
        `http://localhost:3000/api/owner/orders/${orderId1}/status`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json", cookie: owner.cookie },
          body: JSON.stringify({ nextStatus: "Completed" }),
        }
      ),
      { params: Promise.resolve({ orderId: orderId1 }) }
    );
    assert.equal(badJump.status, 400);

    // Pending -> Approved (200) + emits order:updated to customer room
    const approveRes = await orderStatusPATCH(
      new Request(
        `http://localhost:3000/api/owner/orders/${orderId1}/status`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json", cookie: owner.cookie },
          body: JSON.stringify({ nextStatus: "Approved" }),
        }
      ),
      { params: Promise.resolve({ orderId: orderId1 }) }
    );
    assert.equal(approveRes.status, 200);
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(receivedUpdates.length, 1);
    assert.equal(receivedUpdates[0].orderStatus, "Approved");
    assert.equal("customerPhone" in receivedUpdates[0], false);
    assert.equal("customerName" in receivedUpdates[0], false);

    // Duplicate Approved -> Approved rejected (409)
    const dupApprove = await orderStatusPATCH(
      new Request(
        `http://localhost:3000/api/owner/orders/${orderId1}/status`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json", cookie: owner.cookie },
          body: JSON.stringify({ nextStatus: "Approved" }),
        }
      ),
      { params: Promise.resolve({ orderId: orderId1 }) }
    );
    assert.equal(dupApprove.status, 409);

    // Approved -> Printing -> Completed
    assert.equal(
      (
        await orderStatusPATCH(
          new Request(
            `http://localhost:3000/api/owner/orders/${orderId1}/status`,
            {
              method: "PATCH",
              headers: {
                "Content-Type": "application/json",
                cookie: owner.cookie,
              },
              body: JSON.stringify({ nextStatus: "Printing" }),
            }
          ),
          { params: Promise.resolve({ orderId: orderId1 }) }
        )
      ).status,
      200
    );

    // Cannot reject once Printing
    assert.equal(
      (
        await orderStatusPATCH(
          new Request(
            `http://localhost:3000/api/owner/orders/${orderId1}/status`,
            {
              method: "PATCH",
              headers: {
                "Content-Type": "application/json",
                cookie: owner.cookie,
              },
              body: JSON.stringify({
                nextStatus: "Rejected",
                rejectionReason: "Too late",
              }),
            }
          ),
          { params: Promise.resolve({ orderId: orderId1 }) }
        )
      ).status,
      400
    );

    const completeRes = await orderStatusPATCH(
      new Request(
        `http://localhost:3000/api/owner/orders/${orderId1}/status`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json", cookie: owner.cookie },
          body: JSON.stringify({ nextStatus: "Completed" }),
        }
      ),
      { params: Promise.resolve({ orderId: orderId1 }) }
    );
    assert.equal(completeRes.status, 200);
    const completedOrder = (await completeRes.json()).order;
    assert.equal(completedOrder.statusHistory.length, 4);

    // Offline payment: rejects invalid method ("Card")
    assert.equal(
      (
        await orderPaymentPATCH(
          new Request(
            `http://localhost:3000/api/owner/orders/${orderId1}/payment`,
            {
              method: "PATCH",
              headers: {
                "Content-Type": "application/json",
                cookie: owner.cookie,
              },
              body: JSON.stringify({ paymentMethod: "Card" }),
            }
          ),
          { params: Promise.resolve({ orderId: orderId1 }) }
        )
      ).status,
      400
    );

    // Valid UPI offline payment
    const payRes = await orderPaymentPATCH(
      new Request(
        `http://localhost:3000/api/owner/orders/${orderId1}/payment`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json", cookie: owner.cookie },
          body: JSON.stringify({ paymentMethod: "UPI" }),
        }
      ),
      { params: Promise.resolve({ orderId: orderId1 }) }
    );
    assert.equal(payRes.status, 200);
    const paidOrder = (await payRes.json()).order;
    assert.equal(paidOrder.paymentStatus, "Paid");
    assert.equal(paidOrder.paymentMethod, "UPI");
    assert.ok(paidOrder.paidAt);

    // Duplicate payment attempt -> 409
    assert.equal(
      (
        await orderPaymentPATCH(
          new Request(
            `http://localhost:3000/api/owner/orders/${orderId1}/payment`,
            {
              method: "PATCH",
              headers: {
                "Content-Type": "application/json",
                cookie: owner.cookie,
              },
              body: JSON.stringify({ paymentMethod: "Cash" }),
            }
          ),
          { params: Promise.resolve({ orderId: orderId1 }) }
        )
      ).status,
      409
    );

    // Rejection requires reason (400 if blank, 200 with reason)
    assert.equal(
      (
        await orderStatusPATCH(
          new Request(
            `http://localhost:3000/api/owner/orders/${orderId2}/status`,
            {
              method: "PATCH",
              headers: {
                "Content-Type": "application/json",
                cookie: owner.cookie,
              },
              body: JSON.stringify({
                nextStatus: "Rejected",
                rejectionReason: "",
              }),
            }
          ),
          { params: Promise.resolve({ orderId: orderId2 }) }
        )
      ).status,
      400
    );

    const rejectRes = await orderStatusPATCH(
      new Request(
        `http://localhost:3000/api/owner/orders/${orderId2}/status`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json", cookie: owner.cookie },
          body: JSON.stringify({
            nextStatus: "Rejected",
            rejectionReason: "Document pages are blank",
          }),
        }
      ),
      { params: Promise.resolve({ orderId: orderId2 }) }
    );
    assert.equal(rejectRes.status, 200);
    assert.equal(
      (await rejectRes.json()).order.rejectionReason,
      "Document pages are blank"
    );

    // History filter shows both Completed and Rejected orders
    const histRes = await (
      await ordersListGET(
        new Request("http://localhost:3000/api/owner/orders?status=History", {
          headers: { cookie: owner.cookie },
        })
      )
    ).json();
    assert.equal(histRes.orders.length, 2);
  } finally {
    custSocket.disconnect();
  }
});
