"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Search,
  RefreshCw,
  Loader2,
  AlertCircle,
  FileText,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Eye,
  Store,
} from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { useLiveOrders } from "@/components/desktop/live-orders-context";
import type { SerializedOwnerOrder } from "@/lib/owner-orders-serializer";

interface OrdersApiResponse {
  orders: SerializedOwnerOrder[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  counts: {
    all: number;
    Pending: number;
    Approved: number;
    Printing: number;
    Completed: number;
    Rejected: number;
  };
}

function getStatusVariant(
  status: string
): "success" | "warning" | "destructive" | "default" | "secondary" {
  if (status === "Completed") return "success";
  if (status === "Rejected") return "destructive";
  if (status === "Approved") return "default";
  return "warning";
}

export function OrdersListView({
  mode,
  hasShop,
}: {
  mode: "orders" | "history";
  hasShop: boolean;
}) {
  const { latestCreatedOrder, latestUpdatedOrder, lastRecoveredAt } =
    useLiveOrders();

  const defaultStatus = mode === "history" ? "History" : "all";
  const [statusFilter, setStatusFilter] = useState<string>(defaultStatus);
  const [searchInput, setSearchInput] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [sortOrder, setSortOrder] = useState<"newest" | "oldest">("newest");
  const [page, setPage] = useState(1);

  const [data, setData] = useState<OrdersApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchOrders = useCallback(
    async (silent = false) => {
      if (!hasShop) {
        setLoading(false);
        return;
      }
      if (!silent) setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({
          status: statusFilter,
          sort: sortOrder,
          page: String(page),
          limit: "10",
        });
        if (appliedSearch) params.set("q", appliedSearch);

        const res = await fetch(`/api/owner/orders?${params.toString()}`, {
          cache: "no-store",
        });
        const json = await res.json();
        if (!res.ok) {
          if (!silent) setError(json.error || "Unable to load orders.");
          return;
        }
        setData(json as OrdersApiResponse);
      } catch {
        if (!silent) setError("Network error while loading orders.");
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [hasShop, statusFilter, sortOrder, page, appliedSearch]
  );

  useEffect(() => {
    fetchOrders(false);
  }, [fetchOrders]);

  // Refresh quietly when real-time socket events arrive
  useEffect(() => {
    if (latestCreatedOrder || latestUpdatedOrder || lastRecoveredAt > 0) {
      fetchOrders(true);
    }
  }, [latestCreatedOrder, latestUpdatedOrder, lastRecoveredAt, fetchOrders]);

  if (!hasShop) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Register Your Shop First</CardTitle>
          <CardDescription>
            Complete shop registration to start receiving and managing orders.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Link href="/desktop/setup">
            <Button>
              <Store className="h-4 w-4" />
              Go to Shop Setup
            </Button>
          </Link>
        </CardContent>
      </Card>
    );
  }

  const tabs =
    mode === "history"
      ? [
          {
            key: "History",
            label: "All History",
            count:
              (data?.counts.Completed ?? 0) + (data?.counts.Rejected ?? 0),
          },
          {
            key: "Completed",
            label: "Completed",
            count: data?.counts.Completed ?? 0,
          },
          {
            key: "Rejected",
            label: "Rejected",
            count: data?.counts.Rejected ?? 0,
          },
        ]
      : [
          { key: "all", label: "All", count: data?.counts.all ?? 0 },
          {
            key: "Pending",
            label: "Pending",
            count: data?.counts.Pending ?? 0,
          },
          {
            key: "Approved",
            label: "Approved",
            count: data?.counts.Approved ?? 0,
          },
          {
            key: "Printing",
            label: "Printing",
            count: data?.counts.Printing ?? 0,
          },
          {
            key: "Completed",
            label: "Completed",
            count: data?.counts.Completed ?? 0,
          },
          {
            key: "Rejected",
            label: "Rejected",
            count: data?.counts.Rejected ?? 0,
          },
        ];

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    setPage(1);
    setAppliedSearch(searchInput.trim());
  }

  return (
    <div className="space-y-5">
      {/* Controls Card */}
      <Card>
        <CardContent className="space-y-4 pt-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <form
              onSubmit={handleSearchSubmit}
              className="flex flex-1 min-w-[240px] max-w-md items-center gap-2"
            >
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Search by Order ID or customer name..."
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  className="pl-9"
                />
              </div>
              <Button type="submit" size="sm">
                Search
              </Button>
              {appliedSearch && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setSearchInput("");
                    setAppliedSearch("");
                    setPage(1);
                  }}
                >
                  Clear
                </Button>
              )}
            </form>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setPage(1);
                  setSortOrder((s) => (s === "newest" ? "oldest" : "newest"));
                }}
              >
                <ArrowUpDown className="h-4 w-4" />
                {sortOrder === "newest" ? "Newest First" : "Oldest First"}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => fetchOrders(false)}
              >
                <RefreshCw className="h-4 w-4" />
                Refresh
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {tabs.map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => {
                  setStatusFilter(tab.key);
                  setPage(1);
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                  statusFilter === tab.key
                    ? "bg-primary text-primary-foreground"
                    : "bg-secondary text-secondary-foreground hover:bg-secondary/80"
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] ${
                    statusFilter === tab.key
                      ? "bg-white/20 text-white"
                      : "bg-background text-muted-foreground"
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Orders Table */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">
            {mode === "history"
              ? "Completed & Rejected Order History"
              : "Shop Print Orders"}
          </CardTitle>
          <CardDescription>
            {data
              ? `Showing ${data.orders.length} of ${data.pagination.total} matching order(s)`
              : "Loading orders from MongoDB Atlas..."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex items-center justify-center py-14 text-sm text-muted-foreground">
              <Loader2 className="mr-2 h-5 w-5 animate-spin text-primary" />
              Loading orders...
            </div>
          ) : error ? (
            <div className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          ) : !data || data.orders.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed bg-secondary/40 px-6 py-12 text-center">
              <FileText className="mb-3 h-10 w-10 text-muted-foreground/60" />
              <p className="text-sm font-semibold text-foreground">
                No matching orders found
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Try changing the status filter or search query.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b text-xs uppercase text-muted-foreground">
                      <th className="pb-2.5 pr-4 font-medium">Order ID</th>
                      <th className="pb-2.5 pr-4 font-medium">Date</th>
                      <th className="pb-2.5 pr-4 font-medium">Customer</th>
                      <th className="pb-2.5 pr-4 font-medium">Documents</th>
                      <th className="pb-2.5 pr-4 font-medium">Amount</th>
                      <th className="pb-2.5 pr-4 font-medium">Status</th>
                      <th className="pb-2.5 pr-4 font-medium">Payment</th>
                      <th className="pb-2.5 text-right font-medium">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {data.orders.map((order) => (
                      <tr key={order.id} className="hover:bg-secondary/30">
                        <td className="py-3 pr-4 font-mono text-xs font-semibold">
                          {order.orderId}
                        </td>
                        <td className="py-3 pr-4 text-xs text-muted-foreground">
                          <p>
                            {new Date(order.createdAt).toLocaleDateString()}
                          </p>
                          <p className="text-[11px]">
                            {new Date(order.createdAt).toLocaleTimeString([], {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </p>
                        </td>
                        <td className="py-3 pr-4 text-xs">
                          <p className="font-semibold text-foreground">
                            {order.customerName}
                          </p>
                          <p className="text-muted-foreground">
                            {order.customerPhone || "—"}
                          </p>
                        </td>
                        <td className="py-3 pr-4 text-xs">
                          <p className="font-medium">
                            {order.documentCount} doc(s) &bull;{" "}
                            {order.numberOfPages} pg
                          </p>
                          {order.orderStatus === "Rejected" &&
                            order.rejectionReason && (
                              <p className="max-w-[200px] truncate text-[11px] text-destructive">
                                Reason: {order.rejectionReason}
                              </p>
                            )}
                        </td>
                        <td className="py-3 pr-4 font-semibold">
                          ₹{order.totalAmount.toFixed(2)}
                        </td>
                        <td className="py-3 pr-4">
                          <Badge variant={getStatusVariant(order.orderStatus)}>
                            {order.orderStatus}
                          </Badge>
                        </td>
                        <td className="py-3 pr-4">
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
                        <td className="py-3 text-right">
                          <Link
                            href={`/desktop/orders/${encodeURIComponent(order.orderId)}`}
                          >
                            <Button variant="outline" size="sm">
                              <Eye className="h-3.5 w-3.5" />
                              Details
                            </Button>
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Pagination */}
              {data.pagination.totalPages > 1 && (
                <div className="flex items-center justify-between border-t pt-4 text-xs">
                  <span className="text-muted-foreground">
                    Page {data.pagination.page} of {data.pagination.totalPages}
                  </span>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                    >
                      <ChevronLeft className="h-4 w-4" />
                      Previous
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={page >= data.pagination.totalPages}
                      onClick={() => setPage((p) => p + 1)}
                    >
                      Next
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
