"use client";

import { DesktopShell } from "@/components/desktop/desktop-shell";
import { OrdersListView } from "@/components/desktop/orders-list-view";

export default function DesktopOrdersPage() {
  return (
    <DesktopShell
      title="Order Management"
      description="Review incoming customer orders, preview documents, approve, and manage status"
    >
      {({ session }) => (
        <OrdersListView mode="orders" hasShop={Boolean(session.shop)} />
      )}
    </DesktopShell>
  );
}
