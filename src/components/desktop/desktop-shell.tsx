"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard,
  ClipboardList,
  History,
  Store,
  QrCode,
  IndianRupee,
  Printer,
  ListChecks,
  Settings,
  LogOut,
  Loader2,
  Menu,
  X,
  Monitor,
  ShieldCheck,
  Wifi,
  WifiOff,
  Volume2,
  VolumeX,
  Wrench,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  LiveOrdersProvider,
  useLiveOrders,
} from "@/components/desktop/live-orders-context";
import type { ShopPricing } from "@/types/domain";

export interface OwnerShopSummary {
  id: string;
  shopId: string;
  shopName: string;
  ownerName: string;
  email: string;
  phone: string;
  address: string;
  defaultPrinter?: string;
  pricing: ShopPricing;
  createdAt: string;
}

export interface OwnerSessionData {
  user: {
    id: string;
    name: string;
    email: string;
    shopId: string | null;
  };
  shop: OwnerShopSummary | null;
}

interface DesktopShellProps {
  title: string;
  description?: string;
  children: (ctx: {
    session: OwnerSessionData;
    refreshSession: () => Promise<void>;
  }) => React.ReactNode;
}

const NAV_ITEMS = [
  { href: "/desktop", label: "Dashboard", icon: LayoutDashboard },
  { href: "/desktop/orders", label: "Orders", icon: ClipboardList },
  { href: "/desktop/print-queue", label: "Print Queue", icon: ListChecks },
  { href: "/desktop/history", label: "Order History", icon: History },
  { href: "/desktop/setup", label: "Shop Setup", icon: Store },
  { href: "/desktop/qr", label: "QR Code", icon: QrCode },
  { href: "/desktop/pricing", label: "Pricing Config", icon: IndianRupee },
  { href: "/desktop/printers", label: "Printers", icon: Printer },
  { href: "/desktop/settings", label: "Shop Settings", icon: Settings },
  { href: "/desktop/system", label: "System & Setup", icon: Wrench },
];

function LiveHeaderControls({ hasShop }: { hasShop: boolean }) {
  const { connectionState, roomJoined, muted, toggleMute, reconnectNow } =
    useLiveOrders();

  if (!hasShop) return null;

  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={connectionState === "disconnected" ? reconnectNow : undefined}
        title={
          connectionState === "connected" && roomJoined
            ? "Connected to real-time shop order stream"
            : "Click to reconnect"
        }
        className="inline-flex items-center"
      >
        <Badge
          variant={
            connectionState === "connected" && roomJoined
              ? "success"
              : connectionState === "reconnecting" ||
                connectionState === "connecting"
              ? "warning"
              : "destructive"
          }
          className="gap-1"
        >
          {connectionState === "connected" && roomJoined ? (
            <Wifi className="h-3.5 w-3.5" />
          ) : (
            <WifiOff className="h-3.5 w-3.5" />
          )}
          {connectionState === "connected" && roomJoined
            ? "Live Queue"
            : connectionState === "reconnecting" ||
              connectionState === "connecting"
            ? "Reconnecting..."
            : "Offline (Retry)"}
        </Badge>
      </button>

      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={toggleMute}
        title={muted ? "Unmute new order alert sound" : "Mute new order alert sound"}
        className="h-7 gap-1 px-2.5 text-xs"
      >
        {muted ? (
          <>
            <VolumeX className="h-3.5 w-3.5 text-muted-foreground" />
            Muted
          </>
        ) : (
          <>
            <Volume2 className="h-3.5 w-3.5 text-primary" />
            Sound On
          </>
        )}
      </Button>
    </div>
  );
}

export function DesktopShell({
  title,
  description,
  children,
}: DesktopShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [session, setSession] = useState<OwnerSessionData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loggingOut, setLoggingOut] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [isElectron, setIsElectron] = useState(false);

  const loadSession = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/me", { cache: "no-store" });
      if (!res.ok) {
        router.replace("/desktop/login");
        return;
      }
      const data = (await res.json()) as OwnerSessionData;
      setSession(data);
    } catch {
      router.replace("/desktop/login");
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    loadSession();
    if (typeof window !== "undefined" && window.electronAPI?.isElectron) {
      setIsElectron(true);
    }
  }, [loadSession]);

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      router.replace("/desktop/login");
      router.refresh();
    } finally {
      setLoggingOut(false);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin text-primary" />
          Loading Print Easy Desktop...
        </div>
      </div>
    );
  }

  if (!session) return null;

  const sidebarContent = (
    <div className="flex h-full flex-col bg-slate-900 text-slate-100">
      <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
        <Link href="/desktop" className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-600 text-white shadow-sm">
            <Printer className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm font-bold leading-tight text-white">
              Print Easy
            </p>
            <p className="text-[11px] text-slate-400">Owner Desktop</p>
          </div>
        </Link>
        <button
          type="button"
          className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-white lg:hidden"
          onClick={() => setMobileNavOpen(false)}
          aria-label="Close navigation"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="border-b border-slate-800 px-4 py-3">
        {session.shop ? (
          <div className="rounded-lg bg-slate-800/80 px-3 py-2.5">
            <p className="truncate text-xs font-semibold text-white">
              {session.shop.shopName}
            </p>
            <p className="mt-0.5 text-[11px] font-mono text-emerald-400">
              ID: {session.shop.shopId}
            </p>
          </div>
        ) : (
          <Link
            href="/desktop/setup"
            className="block rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 hover:bg-amber-500/20"
          >
            <p className="text-xs font-semibold text-amber-300">
              Shop Setup Pending
            </p>
            <p className="mt-0.5 text-[11px] text-amber-200/80">
              Register your Xerox shop →
            </p>
          </Link>
        )}
      </div>

      <nav className="flex-1 space-y-1 px-3 py-4">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active =
            item.href === "/desktop"
              ? pathname === "/desktop"
              : pathname.startsWith(item.href);

          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileNavOpen(false)}
              className={cn(
                "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors",
                active
                  ? "bg-emerald-600 text-white shadow-sm"
                  : "text-slate-300 hover:bg-slate-800 hover:text-white"
              )}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>

      <div className="border-t border-slate-800 p-4">
        <div className="mb-3 px-1">
          <p className="truncate text-xs font-semibold text-white">
            {session.user.name}
          </p>
          <p className="truncate text-[11px] text-slate-400">
            {session.user.email}
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={handleLogout}
          disabled={loggingOut}
          className="w-full border-slate-700 bg-slate-800 text-slate-100 hover:bg-slate-700 hover:text-white"
        >
          <LogOut className="h-4 w-4" />
          {loggingOut ? "Signing Out..." : "Logout"}
        </Button>
      </div>
    </div>
  );

  return (
    <LiveOrdersProvider shopId={session.shop?.shopId ?? null}>
      <div className="flex min-h-screen bg-background">
        {/* Desktop fixed sidebar */}
        <aside className="hidden w-64 shrink-0 print:hidden lg:block">
          {sidebarContent}
        </aside>

        {/* Mobile / narrow drawer */}
        {mobileNavOpen && (
          <div className="fixed inset-0 z-50 flex print:hidden lg:hidden">
            <div
              className="fixed inset-0 bg-slate-950/60"
              onClick={() => setMobileNavOpen(false)}
            />
            <aside className="relative z-10 w-64 max-w-[80vw] shrink-0">
              {sidebarContent}
            </aside>
          </div>
        )}

        {/* Main workspace */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b bg-card/95 px-6 py-4 backdrop-blur-sm print:hidden">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                className="rounded-lg border p-2 text-foreground hover:bg-secondary lg:hidden"
                aria-label="Open navigation"
              >
                <Menu className="h-5 w-5" />
              </button>
              <div>
                <h1 className="text-xl font-bold tracking-tight text-foreground">
                  {title}
                </h1>
                {description && (
                  <p className="text-xs text-muted-foreground">{description}</p>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <LiveHeaderControls hasShop={Boolean(session.shop)} />
              <Badge variant={isElectron ? "success" : "secondary"} className="gap-1">
                <Monitor className="h-3.5 w-3.5" />
                {isElectron ? "Windows Desktop" : "Web Preview"}
              </Badge>
              <Badge variant="success" className="gap-1">
                <ShieldCheck className="h-3.5 w-3.5" />
                Offline Payments Only
              </Badge>
            </div>
          </header>

          <main className="flex-1 p-6">
            <div className="mx-auto max-w-6xl">
              {children({ session, refreshSession: loadSession })}
            </div>
          </main>
        </div>
      </div>
    </LiveOrdersProvider>
  );
}
