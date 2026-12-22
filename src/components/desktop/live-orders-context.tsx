"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import { Bell, X, FileText, ArrowRight } from "lucide-react";
import { getSocket } from "@/lib/socket-client";
import { playNewOrderChime } from "@/lib/notification-sound";
import type { OrderStatus, PaymentStatus } from "@/types/domain";

export type SocketConnectionState =
  | "connecting"
  | "connected"
  | "reconnecting"
  | "disconnected";

export interface LiveOrderEvent {
  eventId: string;
  orderId: string;
  shopId: string;
  customerName: string;
  documentCount: number;
  numberOfPages: number;
  numberOfCopies: number;
  totalAmount: number;
  orderStatus: OrderStatus;
  paymentStatus: PaymentStatus;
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

export interface LiveOrderUpdatedEvent {
  orderId: string;
  shopId: string;
  orderStatus: OrderStatus;
  paymentStatus: PaymentStatus;
  paymentMethod?: "Cash" | "UPI" | null;
  updatedAt: string;
}

interface OrderToast {
  orderId: string;
  customerName: string;
  documentCount: number;
  totalAmount: number;
}

interface LiveOrdersContextValue {
  connectionState: SocketConnectionState;
  roomJoined: boolean;
  muted: boolean;
  toggleMute: () => void;
  reconnectNow: () => void;
  lastRecoveredAt: number;
  latestCreatedOrder: LiveOrderEvent | null;
  latestUpdatedOrder: LiveOrderUpdatedEvent | null;
}

const LiveOrdersContext = createContext<LiveOrdersContextValue>({
  connectionState: "disconnected",
  roomJoined: false,
  muted: false,
  toggleMute: () => {},
  reconnectNow: () => {},
  lastRecoveredAt: 0,
  latestCreatedOrder: null,
  latestUpdatedOrder: null,
});

export function useLiveOrders() {
  return useContext(LiveOrdersContext);
}

const MUTE_STORAGE_KEY = "print_easy_sound_muted";

export function LiveOrdersProvider({
  shopId,
  children,
}: {
  shopId: string | null;
  children: React.ReactNode;
}) {
  const [connectionState, setConnectionState] =
    useState<SocketConnectionState>("connecting");
  const [roomJoined, setRoomJoined] = useState(false);
  const [muted, setMuted] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    return window.localStorage.getItem(MUTE_STORAGE_KEY) === "1";
  });
  const [toasts, setToasts] = useState<OrderToast[]>([]);
  const [lastRecoveredAt, setLastRecoveredAt] = useState(0);
  const [latestCreatedOrder, setLatestCreatedOrder] =
    useState<LiveOrderEvent | null>(null);
  const [latestUpdatedOrder, setLatestUpdatedOrder] =
    useState<LiveOrderUpdatedEvent | null>(null);

  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const seenEventsRef = useRef<Set<string>>(new Set());
  const wasDisconnectedRef = useRef(false);

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      if (typeof window !== "undefined") {
        window.localStorage.setItem(MUTE_STORAGE_KEY, next ? "1" : "0");
      }
      return next;
    });
  }, []);

  const dismissToast = useCallback((orderId: string) => {
    setToasts((prev) => prev.filter((t) => t.orderId !== orderId));
  }, []);

  const reconnectNow = useCallback(() => {
    const socket = getSocket();
    setConnectionState("reconnecting");
    if (!socket.connected) {
      socket.connect();
    }
  }, []);

  useEffect(() => {
    if (!shopId) {
      setConnectionState("disconnected");
      setRoomJoined(false);
      return;
    }

    const socket = getSocket();

    const joinShopRoom = () => {
      socket.emit(
        "join:shop",
        shopId,
        (ack?: { ok: boolean; shopId?: string; error?: string }) => {
          if (ack?.ok && ack.shopId === shopId) {
            setRoomJoined(true);
            if (wasDisconnectedRef.current) {
              wasDisconnectedRef.current = false;
              setLastRecoveredAt(Date.now());
            }
          } else {
            setRoomJoined(false);
          }
        }
      );
    };

    const onConnect = () => {
      setConnectionState("connected");
      joinShopRoom();
    };

    const onDisconnect = () => {
      wasDisconnectedRef.current = true;
      setRoomJoined(false);
      setConnectionState("disconnected");
    };

    const onReconnectAttempt = () => {
      wasDisconnectedRef.current = true;
      setConnectionState("reconnecting");
    };

    const onConnectError = () => {
      wasDisconnectedRef.current = true;
      setRoomJoined(false);
      setConnectionState("reconnecting");
    };

    const onOrderCreated = (payload: LiveOrderEvent) => {
      if (!payload || payload.shopId !== shopId) return;
      const dedupKey = payload.eventId || payload.orderId;
      if (seenEventsRef.current.has(dedupKey)) return;

      seenEventsRef.current.add(dedupKey);
      if (seenEventsRef.current.size > 500) {
        const first = seenEventsRef.current.values().next().value;
        if (first) seenEventsRef.current.delete(first);
      }

      setLatestCreatedOrder(payload);

      setToasts((prev) => [
        {
          orderId: payload.orderId,
          customerName: payload.customerName,
          documentCount: payload.documentCount,
          totalAmount: payload.totalAmount,
        },
        ...prev.slice(0, 3),
      ]);

      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.orderId !== payload.orderId));
      }, 9000);

      if (!mutedRef.current) {
        playNewOrderChime();
      }

      if (typeof window !== "undefined" && window.electronAPI?.showNotification) {
        window.electronAPI
          .showNotification(
            `New Print Order — ${payload.orderId}`,
            `${payload.customerName} • ${payload.documentCount} document(s) • ₹${payload.totalAmount.toFixed(2)}`
          )
          .catch(() => {});
      }
    };

    const onOrderUpdated = (payload: LiveOrderUpdatedEvent) => {
      if (!payload || payload.shopId !== shopId) return;
      setLatestUpdatedOrder(payload);
    };

    const onBrowserOnline = () => {
      if (!socket.connected) {
        wasDisconnectedRef.current = true;
        setConnectionState("reconnecting");
        socket.connect();
      } else {
        setLastRecoveredAt(Date.now());
      }
    };

    if (socket.connected) {
      onConnect();
    } else {
      setConnectionState("connecting");
    }

    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("connect_error", onConnectError);
    socket.io.on("reconnect_attempt", onReconnectAttempt);
    socket.on("order:created", onOrderCreated);
    socket.on("order:updated", onOrderUpdated);
    window.addEventListener("online", onBrowserOnline);

    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("connect_error", onConnectError);
      socket.io.off("reconnect_attempt", onReconnectAttempt);
      socket.off("order:created", onOrderCreated);
      socket.off("order:updated", onOrderUpdated);
      window.removeEventListener("online", onBrowserOnline);
    };
  }, [shopId]);

  return (
    <LiveOrdersContext.Provider
      value={{
        connectionState,
        roomJoined,
        muted,
        toggleMute,
        reconnectNow,
        lastRecoveredAt,
        latestCreatedOrder,
        latestUpdatedOrder,
      }}
    >
      {children}

      {/* Floating Desktop New-Order Toasts */}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 flex w-88 max-w-[calc(100vw-2rem)] flex-col gap-3 print:hidden"
        >
          {toasts.map((toast) => (
            <div
              key={toast.orderId}
              className="rounded-xl border border-emerald-300 bg-card p-4 shadow-lg ring-1 ring-emerald-500/20"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
                    <Bell className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                      New Print Order
                    </p>
                    <p className="font-mono text-xs font-semibold text-foreground">
                      {toast.orderId}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => dismissToast(toast.orderId)}
                  className="rounded-md p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
                  aria-label="Dismiss notification"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-2.5 space-y-1 text-xs">
                <p className="font-semibold text-foreground">
                  {toast.customerName}
                </p>
                <p className="flex items-center justify-between text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <FileText className="h-3.5 w-3.5 text-primary" />
                    {toast.documentCount} document(s)
                  </span>
                  <span className="font-bold text-foreground">
                    Est. ₹{toast.totalAmount.toFixed(2)}
                  </span>
                </p>
              </div>

              <div className="mt-3 flex justify-end">
                <Link
                  href={`/desktop/orders/${encodeURIComponent(toast.orderId)}`}
                  onClick={() => dismissToast(toast.orderId)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
                >
                  Open Order
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}
    </LiveOrdersContext.Provider>
  );
}
