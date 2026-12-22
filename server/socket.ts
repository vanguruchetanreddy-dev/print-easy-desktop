import type { Server as HttpServer } from "http";
import { Server as SocketIOServer } from "socket.io";
import { verifyOwnerSessionFromCookieHeader } from "../src/lib/session-verify";
import { connectDB } from "../src/lib/db";
import { Order } from "../src/models/Order";

export interface SocketOrderCreatedPayload {
  eventId: string;
  orderId: string;
  shopId: string;
  customerName: string;
  documentCount: number;
  numberOfPages: number;
  numberOfCopies: number;
  totalAmount: number;
  orderStatus: string;
  paymentStatus: string;
  paymentMethod: "Cash" | "UPI" | null;
  createdAt: string;
  items: Array<{
    originalFilename: string;
    fileType: string;
    fileSize: number;
    pageCount: number;
    copies: number;
    colorMode: "bw" | "color";
    sideMode: "single" | "double";
    estimatedCost: number;
  }>;
}

export interface SocketOrderUpdatedPayload {
  orderId: string;
  shopId: string;
  orderStatus: string;
  paymentStatus: string;
  paymentMethod?: "Cash" | "UPI" | null;
  updatedAt: string;
}

declare global {
  var __printEasyIO: SocketIOServer | undefined;
}

export function initSocketIO(httpServer: HttpServer): SocketIOServer {
  if (globalThis.__printEasyIO) {
    return globalThis.__printEasyIO;
  }

  const io = new SocketIOServer(httpServer, {
    path: "/socket.io",
    cors: {
      origin: "*",
      methods: ["GET", "POST"],
    },
  });

  io.on("connection", (socket) => {
    socket.on(
      "join:shop",
      async (
        requestedShopId?: string | ((ack: { ok: boolean; shopId?: string; error?: string }) => void),
        maybeAck?: (ack: { ok: boolean; shopId?: string; error?: string }) => void
      ) => {
        const ack =
          typeof requestedShopId === "function" ? requestedShopId : maybeAck;
        const requestedId =
          typeof requestedShopId === "string" ? requestedShopId.trim() : "";

        try {
          const session = await verifyOwnerSessionFromCookieHeader(
            socket.handshake.headers.cookie
          );

          if (!session || !session.shopId) {
            ack?.({
              ok: false,
              error: "Unauthorized: valid owner session and shop required.",
            });
            return;
          }

          // Never trust client-supplied shopId if it doesn't match the authenticated owner's shop
          if (requestedId && requestedId !== session.shopId) {
            ack?.({
              ok: false,
              error: "Forbidden: shop ownership mismatch.",
            });
            return;
          }

          // Leave any prior shop:* rooms before joining the verified owner shop room
          for (const room of socket.rooms) {
            if (room.startsWith("shop:")) {
              socket.leave(room);
            }
          }

          const verifiedRoom = `shop:${session.shopId}`;
          await socket.join(verifiedRoom);
          ack?.({ ok: true, shopId: session.shopId });
        } catch {
          ack?.({ ok: false, error: "Unable to verify shop access." });
        }
      }
    );

    socket.on(
      "join:order",
      async (
        rawOrderId: string,
        ack?: (res: { ok: boolean; orderId?: string; error?: string }) => void
      ) => {
        const orderId =
          typeof rawOrderId === "string" ? rawOrderId.trim() : "";

        if (!orderId || !/^[A-Za-z0-9_-]{4,50}$/.test(orderId)) {
          ack?.({ ok: false, error: "Invalid order ID." });
          return;
        }

        try {
          await connectDB();
          const exists = await Order.exists({ orderId });
          if (!exists) {
            ack?.({ ok: false, error: "Order not found." });
            return;
          }

          for (const room of socket.rooms) {
            if (room.startsWith("order:")) {
              socket.leave(room);
            }
          }

          await socket.join(`order:${orderId}`);
          ack?.({ ok: true, orderId });
        } catch {
          ack?.({ ok: false, error: "Unable to join order tracking room." });
        }
      }
    );
  });

  globalThis.__printEasyIO = io;
  return io;
}

export function getSocketIO(): SocketIOServer | null {
  return globalThis.__printEasyIO ?? null;
}

export function emitOrderCreated(payload: SocketOrderCreatedPayload): boolean {
  const io = getSocketIO();
  if (!io) return false;
  io.to(`shop:${payload.shopId}`).emit("order:created", payload);
  return true;
}

export function emitOrderUpdated(payload: SocketOrderUpdatedPayload): boolean {
  const io = getSocketIO();
  if (!io) return false;

  // Customer room receives ONLY sanitized status info (no personal customer data)
  io.to(`order:${payload.orderId}`).emit("order:updated", {
    orderId: payload.orderId,
    shopId: payload.shopId,
    orderStatus: payload.orderStatus,
    paymentStatus: payload.paymentStatus,
    updatedAt: payload.updatedAt,
  });

  // Owner shop room receives status + offline payment update
  io.to(`shop:${payload.shopId}`).emit("order:updated", payload);
  return true;
}
