import type { Server as SocketIOServer } from "socket.io";
import type { OfflinePaymentMethod, OrderStatus, PaymentStatus } from "@/types/domain";

declare global {
  var __printEasyIO: SocketIOServer | undefined;
}

export function emitOrderUpdatedFromApi(payload: {
  orderId: string;
  shopId: string;
  orderStatus: OrderStatus;
  paymentStatus: PaymentStatus;
  paymentMethod?: OfflinePaymentMethod;
  rejectionReason?: string;
  updatedAt: string;
}): boolean {
  const io = globalThis.__printEasyIO;
  if (!io) return false;

  // Customer room receives ONLY sanitized status info (never customerName, phone, or file paths)
  io.to(`order:${payload.orderId}`).emit("order:updated", {
    orderId: payload.orderId,
    shopId: payload.shopId,
    orderStatus: payload.orderStatus,
    paymentStatus: payload.paymentStatus,
    updatedAt: payload.updatedAt,
  });

  // Shop owner room receives status + offline payment update
  io.to(`shop:${payload.shopId}`).emit("order:updated", payload);
  return true;
}
