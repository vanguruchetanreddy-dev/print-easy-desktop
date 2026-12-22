"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ClipboardList,
  Clock,
  CheckCircle2,
  IndianRupee,
  Store,
  Printer,
  ArrowRight,
  RefreshCw,
  AlertCircle,
  Loader2,
  FileText,
  QrCode,
  Download,
  WifiOff,
} from "lucide-react";
import { DesktopShell } from "@/components/desktop/desktop-shell";
import { useLiveOrders } from "@/components/desktop/live-orders-context";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import type { OrderStatus, PaymentStatus, ShopPricing } from "@/types/domain";

interface DashboardOrderRow {
  id: string;
  orderId: string;
  customerName: string;
  documentCount: number;
  files: Array<{
    originalFilename: string;
    fileType: string;
    fileSize: number;
  }>;
  printingPreferences: {
    colorMode: "bw" | "color";
    sideMode: "single" | "double";
    copies: number;
  };
  numberOfPages: number;
  numberOfCopies: number;
  totalAmount: number;
  orderStatus: OrderStatus;
  paymentStatus: PaymentStatus;
  paymentMethod: "Cash" | "UPI" | null;
  createdAt: string;
}

interface DashboardResponse {
  shopRegistered: boolean;
  owner: {
    id: string;
    name: string;
    email: string;
  };
  shop: {
    id: string;
    shopId: string;
    shopName: string;
    ownerName: string;
    email: string;
    phone: string;
    address: string;
    pricing: ShopPricing;
    qrCode: string;
    qrTargetUrl: string;
    qrVersion: number;
    isLocalhostWarning: boolean;
  } | null;
  stats: {
    totalOrders: number;
    newOrders: number;
    pendingOrders: number;
    approvedOrders: number;
    printingOrders: number;
    completedOrders: number;
    rejectedOrders: number;
    unpaidOrders: number;
    todayOrders: number;
    dailyRevenue: number;
  } | null;
  recentOrders: DashboardOrderRow[];
}

type QueueFilter = "all" | "pending" | "approved" | "completed" | "rejected";

function DashboardContent() {
  const {
    connectionState,
    reconnectNow,
    lastRecoveredAt,
    latestCreatedOrder,
    latestUpdatedOrder,
  } = useLiveOrders();

  const [data, setData] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [printerCount, setPrinterCount] = useState<number | null>(null);
  const [statusFilter, setStatusFilter] = useState<QueueFilter>("all");

  const loadDashboard = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
    }
    setError(null);
    try {
      const res = await fetch("/api/owner/dashboard", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) {
        if (!silent) {
          setError(json.error || "Failed to load dashboard data.");
        }
        return;
      }
      setData(json as DashboardResponse);
    } catch {
      if (!silent) {
        setError("Unable to reach server while loading dashboard.");
      }
    } finally {
      if (!silent) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    loadDashboard(false);
    if (typeof window !== "undefined" && window.electronAPI?.isElectron) {
      window.electronAPI
        .getPrinters()
        .then((list) => setPrinterCount(list.length))
        .catch(() => setPrinterCount(0));
    }
  }, [loadDashboard]);

  // Missed-order recovery after Socket.IO reconnect
  useEffect(() => {
    if (lastRecoveredAt > 0) {
      loadDashboard(true);
    }
  }, [lastRecoveredAt, loadDashboard]);

  // Real-time prepend & counter update when a new order arrives via Socket.IO
  useEffect(() => {
    if (!latestCreatedOrder) return;

    setData((prev) => {
      if (!prev || !prev.shop || !prev.stats) return prev;
      if (prev.shop.shopId !== latestCreatedOrder.shopId) return prev;

      const alreadyExists = prev.recentOrders.some(
        (o) => o.orderId === latestCreatedOrder.orderId
      );
      if (alreadyExists) return prev;

      const newRow: DashboardOrderRow = {
        id: latestCreatedOrder.orderId,
        orderId: latestCreatedOrder.orderId,
        customerName: latestCreatedOrder.customerName || "Customer",
        documentCount: latestCreatedOrder.documentCount,
        files: latestCreatedOrder.items.map((it) => ({
          originalFilename: it.originalFilename,
          fileType: it.fileType,
          fileSize: it.fileSize,
        })),
        printingPreferences: {
          colorMode: latestCreatedOrder.items[0]?.colorMode || "bw",
          sideMode: latestCreatedOrder.items[0]?.sideMode || "single",
          copies: latestCreatedOrder.items[0]?.copies || 1,
        },
        numberOfPages: latestCreatedOrder.numberOfPages,
        numberOfCopies: latestCreatedOrder.numberOfCopies,
        totalAmount: latestCreatedOrder.totalAmount,
        orderStatus: latestCreatedOrder.orderStatus,
        paymentStatus: latestCreatedOrder.paymentStatus,
        paymentMethod: latestCreatedOrder.paymentMethod,
        createdAt: latestCreatedOrder.createdAt,
      };

      return {
        ...prev,
        stats: {
          ...prev.stats,
          totalOrders: prev.stats.totalOrders + 1,
          newOrders: prev.stats.newOrders + 1,
          pendingOrders: prev.stats.pendingOrders + 1,
          todayOrders: prev.stats.todayOrders + 1,
          unpaidOrders:
            latestCreatedOrder.paymentStatus === "Unpaid"
              ? prev.stats.unpaidOrders + 1
              : prev.stats.unpaidOrders,
        },
        recentOrders: [newRow, ...prev.recentOrders].slice(0, 25),
      };
    });
  }, [latestCreatedOrder]);

  // Real-time status sync when an order is updated
  useEffect(() => {
    if (!latestUpdatedOrder) return;
    loadDashboard(true);
  }, [latestUpdatedOrder, loadDashboard]);

  const filteredOrders = useMemo(() => {
    if (!data) return [];
    return data.recentOrders.filter((order) => {
      if (statusFilter === "all") return true;
      if (statusFilter === "pending") {
        return ["Pending", "New Order", "Under Review", "Printing"].includes(
          order.orderStatus
        );
      }
      if (statusFilter === "approved") return order.orderStatus === "Approved";
      if (statusFilter === "completed")
        return order.orderStatus === "Completed";
      if (statusFilter === "rejected") return order.orderStatus === "Rejected";
      return true;
    });
  }, [data, statusFilter]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-sm text-muted-foreground">
        <Loader2 className="mr-2 h-5 w-5 animate-spin text-primary" />
        Fetching live shop statistics from MongoDB Atlas...
      </div>
    );
  }

  if (error) {
    return (
      <Card className="border-destructive/40">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-destructive">
            <AlertCircle className="h-5 w-5" />
            Dashboard Error
          </CardTitle>
          <CardDescription>{error}</CardDescription>
        </CardHeader>
        <CardContent>
          <Button
            variant="outline"
            size="sm"
            onClick={() => loadDashboard(false)}
          >
            <RefreshCw className="h-4 w-4" />
            Retry
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (!data) return null;

  if (!data.shopRegistered || !data.shop || !data.stats) {
    return (
      <div className="space-y-6">
        <Card className="border-emerald-200 bg-gradient-to-r from-emerald-50/80 to-card">
          <CardHeader>
            <Badge variant="success" className="mb-2 w-fit">
              Welcome, {data.owner.name}
            </Badge>
            <CardTitle className="text-2xl">
              Register your Xerox &amp; Printing Shop to get started
            </CardTitle>
            <CardDescription className="max-w-2xl text-sm">
              Your owner account is active. Complete shop registration with your
              shop details and printing rates so we can generate your unique Shop
              ID and prepare your dashboard for incoming customer orders.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-3">
            <Link href="/desktop/setup">
              <Button>
                <Store className="h-4 w-4" />
                Register Your Shop
                <ArrowRight className="h-4 w-4" />
              </Button>
            </Link>
            <Link href="/desktop/printers">
              <Button variant="outline">
                <Printer className="h-4 w-4" />
                Check Windows Printers
              </Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  const { shop, stats } = data;

  return (
    <div className="space-y-6">
      {connectionState === "disconnected" && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950">
          <div className="flex items-center gap-2">
            <WifiOff className="h-4 w-4 shrink-0 text-amber-700" />
            <span>
              Real-time connection temporarily offline. Reconnecting
              automatically — any missed orders will sync once restored.
            </span>
          </div>
          <Button variant="outline" size="sm" onClick={reconnectNow}>
            Reconnect Now
          </Button>
        </div>
      )}

      {/* Welcome Banner */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border bg-card p-5 shadow-sm">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">
            Welcome back, {data.owner.name}
          </p>
          <h2 className="mt-1 text-xl font-bold text-foreground">
            {shop.shopName}
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Shop ID:{" "}
            <span className="font-mono font-semibold text-foreground">
              {shop.shopId}
            </span>{" "}
            &bull; {shop.address}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => loadDashboard(false)}
          >
            <RefreshCw className="h-4 w-4" />
            Refresh
          </Button>
          <Link href="/desktop/pricing">
            <Button variant="secondary" size="sm">
              <IndianRupee className="h-4 w-4" />
              Configure Pricing
            </Button>
          </Link>
          <Link href="/desktop/settings">
            <Button size="sm">Shop Settings</Button>
          </Link>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Total Orders
            </CardTitle>
            <ClipboardList className="h-4 w-4 text-primary" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold text-foreground">
              {stats.totalOrders}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {stats.todayOrders} received today
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Pending Orders
            </CardTitle>
            <Clock className="h-4 w-4 text-amber-600" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold text-foreground">
              {stats.pendingOrders}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {stats.newOrders} new &bull; {stats.approvedOrders} approved &bull;{" "}
              {stats.printingOrders} printing
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Completed Orders
            </CardTitle>
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold text-foreground">
              {stats.completedOrders}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {stats.rejectedOrders} rejected
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Daily Revenue (Offline)
            </CardTitle>
            <IndianRupee className="h-4 w-4 text-emerald-600" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold text-foreground">
              ₹{stats.dailyRevenue.toFixed(2)}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {stats.unpaidOrders} unpaid orders awaiting counter settlement
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Live Incoming Orders + Quick Shop Summary */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle>Live Incoming Orders</CardTitle>
                <CardDescription>
                  Updates instantly via Socket.IO when customers submit orders.
                </CardDescription>
              </div>
              <div className="flex items-center gap-2">
                <Badge variant="secondary">
                  {filteredOrders.length} shown
                </Badge>
                <Link href="/desktop/orders">
                  <Button variant="outline" size="sm">
                    Manage All Orders
                  </Button>
                </Link>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: "all", label: "All" },
                  { id: "pending", label: "Pending" },
                  { id: "approved", label: "Approved" },
                  { id: "completed", label: "Completed" },
                  { id: "rejected", label: "Rejected" },
                ] as Array<{ id: QueueFilter; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                    statusFilter === tab.id
                      ? "bg-primary text-primary-foreground"
                      : "bg-secondary text-secondary-foreground hover:bg-secondary/80"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </CardHeader>
          <CardContent>
            {filteredOrders.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-xl border border-dashed bg-secondary/40 px-6 py-12 text-center">
                <FileText className="mb-3 h-10 w-10 text-muted-foreground/60" />
                <p className="text-sm font-semibold text-foreground">
                  {statusFilter === "all"
                    ? "No customer orders yet"
                    : `No ${statusFilter} orders`}
                </p>
                <p className="mt-1 max-w-md text-xs text-muted-foreground">
                  {statusFilter === "all"
                    ? "When customers scan your shop QR code and submit documents, orders will appear here immediately without refreshing."
                    : "Switch status filters to view other orders in your shop queue."}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b text-xs uppercase text-muted-foreground">
                      <th className="pb-2.5 pr-4 font-medium">Order</th>
                      <th className="pb-2.5 pr-4 font-medium">Customer</th>
                      <th className="pb-2.5 pr-4 font-medium">Documents</th>
                      <th className="pb-2.5 pr-4 font-medium">Amount</th>
                      <th className="pb-2.5 pr-4 font-medium">Status</th>
                      <th className="pb-2.5 font-medium">Payment</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {filteredOrders.map((order) => (
                      <tr key={order.id} className="hover:bg-secondary/30">
                        <td className="py-3 pr-4">
                          <Link
                            href={`/desktop/orders/${encodeURIComponent(order.orderId)}`}
                            className="font-mono text-xs font-semibold text-primary hover:underline"
                          >
                            {order.orderId}
                          </Link>
                          <p className="text-[11px] text-muted-foreground">
                            {new Date(order.createdAt).toLocaleTimeString([], {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </p>
                        </td>
                        <td className="py-3 pr-4 text-xs font-medium">
                          {order.customerName}
                        </td>
                        <td className="py-3 pr-4 text-xs">
                          <p className="font-medium">
                            {order.documentCount} doc(s) &bull;{" "}
                            {order.numberOfPages} pg
                          </p>
                          <p className="max-w-[200px] truncate text-[11px] text-muted-foreground">
                            {order.files.length > 0
                              ? order.files
                                  .map((f) => f.originalFilename)
                                  .join(", ")
                              : `${order.numberOfCopies}x`}
                          </p>
                        </td>
                        <td className="py-3 pr-4 font-medium">
                          ₹{order.totalAmount.toFixed(2)}
                        </td>
                        <td className="py-3 pr-4">
                          <Badge
                            variant={
                              order.orderStatus === "Completed"
                                ? "success"
                                : order.orderStatus === "Rejected"
                                ? "destructive"
                                : order.orderStatus === "Approved"
                                ? "default"
                                : "warning"
                            }
                          >
                            {order.orderStatus}
                          </Badge>
                        </td>
                        <td className="py-3">
                          <Badge
                            variant={
                              order.paymentStatus === "Paid"
                                ? "success"
                                : "secondary"
                            }
                          >
                            {order.paymentStatus}
                            {order.paymentMethod
                              ? ` (${order.paymentMethod})`
                              : ""}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>

        <div className="space-y-6">
          <Card className="border-emerald-200/80">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <CardTitle className="flex items-center gap-2 text-base">
                  <QrCode className="h-4 w-4 text-primary" />
                  Shop Upload QR Code
                </CardTitle>
                <Badge variant="success">v{shop.qrVersion}</Badge>
              </div>
              <CardDescription>
                Customers scan this to upload documents to your shop.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {shop.qrCode && (
                <div className="flex justify-center rounded-xl border bg-white p-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={shop.qrCode}
                    alt={`QR code for ${shop.shopName}`}
                    className="h-40 w-40 object-contain"
                  />
                </div>
              )}
              <p className="truncate rounded-md bg-secondary px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground">
                {shop.qrTargetUrl}
              </p>
              <div className="grid grid-cols-2 gap-2">
                <a href="/api/owner/qr/download?format=png" download>
                  <Button variant="outline" size="sm" className="w-full">
                    <Download className="h-3.5 w-3.5" />
                    PNG
                  </Button>
                </a>
                <a href="/api/owner/qr/download?format=pdf" download>
                  <Button variant="outline" size="sm" className="w-full">
                    <Download className="h-3.5 w-3.5" />
                    PDF Poster
                  </Button>
                </a>
              </div>
              <Link href="/desktop/qr" className="block">
                <Button size="sm" className="w-full">
                  Manage &amp; Print QR Poster
                </Button>
              </Link>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Active Rate Card</CardTitle>
              <CardDescription>
                Current A4 printing &amp; Xerox rates
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2.5 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">A4 B&amp;W Single</span>
                <span className="font-semibold">
                  ₹{shop.pricing.bwSinglePerPage}/page
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">A4 B&amp;W Double</span>
                <span className="font-semibold">
                  ₹{shop.pricing.bwDoublePerPage}/page
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">A4 Colour Single</span>
                <span className="font-semibold">
                  ₹{shop.pricing.colorSinglePerPage}/page
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">A4 Colour Double</span>
                <span className="font-semibold">
                  ₹{shop.pricing.colorDoublePerPage}/page
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Photocopy (B&amp;W)</span>
                <span className="font-semibold">
                  ₹{shop.pricing.photocopyBwPerPage}/page
                </span>
              </div>
              <div className="pt-2">
                <Link href="/desktop/pricing">
                  <Button variant="outline" size="sm" className="w-full">
                    Edit All Prices
                  </Button>
                </Link>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Connected Printers</CardTitle>
              <CardDescription>
                Windows print spooler detection
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <p className="text-muted-foreground">
                {printerCount === null
                  ? "Open in Print Easy Windows Desktop to inspect connected printers."
                  : `${printerCount} Windows printer(s) detected on this machine.`}
              </p>
              <Link href="/desktop/printers">
                <Button variant="outline" size="sm" className="w-full">
                  <Printer className="h-4 w-4" />
                  Manage Printers
                </Button>
              </Link>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

export default function DesktopDashboardPage() {
  return (
    <DesktopShell
      title="Owner Dashboard"
      description="Live shop overview, order metrics, and offline counter revenue"
    >
      {() => <DashboardContent />}
    </DesktopShell>
  );
}
