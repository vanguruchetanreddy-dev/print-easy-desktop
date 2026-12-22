"use client";

import { DesktopShell } from "@/components/desktop/desktop-shell";
import { OrdersListView } from "@/components/desktop/orders-list-view";

export default function DesktopOrderHistoryPage() {
  return (
    <DesktopShell
      title="Order History"
      description="Archive of completed and rejected printing orders with timestamps"
    >
      {({ session }) => (
        <OrdersListView mode="history" hasShop={Boolean(session.shop)} />
      )}
    </DesktopShell>
  );
}
