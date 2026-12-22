"use client";

import { useEffect, useState } from "react";
import { Wifi } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { getSocket } from "@/lib/socket-client";

interface LiveOrderStatusProps {
  orderId: string;
  initialOrderStatus: string;
  initialPaymentStatus: string;
}

export function LiveOrderStatus({
  orderId,
  initialOrderStatus,
  initialPaymentStatus,
}: LiveOrderStatusProps) {
  const [orderStatus, setOrderStatus] = useState(initialOrderStatus);
  const [paymentStatus, setPaymentStatus] = useState(initialPaymentStatus);
  const [liveConnected, setLiveConnected] = useState(false);

  useEffect(() => {
    const socket = getSocket();

    const joinRoom = () => {
      socket.emit(
        "join:order",
        orderId,
        (ack?: { ok: boolean }) => {
          setLiveConnected(Boolean(ack?.ok));
        }
      );
    };

    const onOrderUpdated = (payload: {
      orderId?: string;
      orderStatus?: string;
      paymentStatus?: string;
    }) => {
      if (payload?.orderId !== orderId) return;
      if (payload.orderStatus) setOrderStatus(payload.orderStatus);
      if (payload.paymentStatus) setPaymentStatus(payload.paymentStatus);
    };

    if (socket.connected) {
      joinRoom();
    }

    socket.on("connect", joinRoom);
    socket.on("order:updated", onOrderUpdated);

    return () => {
      socket.off("connect", joinRoom);
      socket.off("order:updated", onOrderUpdated);
    };
  }, [orderId]);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-secondary/50 px-4 py-3 text-xs">
        <div>
          <span className="text-muted-foreground">Order Status: </span>
          <Badge
            variant={
              orderStatus === "Completed"
                ? "success"
                : orderStatus === "Rejected"
                ? "destructive"
                : "warning"
            }
          >
            {orderStatus}
          </Badge>
        </div>
        <div>
          <span className="text-muted-foreground">Payment Status: </span>
          <Badge variant={paymentStatus === "Paid" ? "success" : "secondary"}>
            {paymentStatus}
          </Badge>
        </div>
      </div>

      <p className="flex items-center justify-center gap-1.5 text-[11px] text-muted-foreground">
        <Wifi
          className={`h-3 w-3 ${
            liveConnected ? "text-emerald-600" : "text-slate-400"
          }`}
        />
        {liveConnected
          ? "Live order updates enabled"
          : "Connecting for live status updates..."}
      </p>
    </div>
  );
}
