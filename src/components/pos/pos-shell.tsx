"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  ArrowLeftRight,
  CloudOff,
  LayoutDashboard,
  MonitorSmartphone,
  MoreHorizontal,
  PauseCircle,
  ReceiptText,
  RotateCcw,
  ShoppingCart,
  Tag,
  Users,
  Wallet,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { UserMenu } from "@/components/shell/user-menu";
import { PosOverlayHistory } from "@/components/pos/pos-overlay-history";
import { ShiftSwitchDialog } from "@/components/pos/terminal/shift-switch-dialog";
import { POS_DISPLAY_DEFAULTS, posDisplayStyle, resolvePosActionTheme, useHydrated, usePosDisplayPrefs } from "@/components/pos/pos-display";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { SidebarFooter, SidebarHeader, sidebarMenuButtonVariants } from "@/components/ui/sidebar";
import type { CompanyContext } from "@/lib/session";

const PRIMARY = [
  { href: "/app/pos", label: "Kasir", icon: ShoppingCart },
  { href: "/app/pos/retur", label: "Retur", icon: RotateCcw },
  { href: "/app/pos/riwayat", label: "Riwayat", icon: ReceiptText },
  { href: "/app/pos/ditahan", label: "Ditahan", icon: PauseCircle },
  { href: "/app/pos/sesi", label: "Sesi", icon: Wallet },
] as const;

const MOBILE_PRIMARY = [
  { href: "/app/pos", label: "Kasir", icon: ShoppingCart },
  { href: "/app/pos/retur", label: "Retur", icon: RotateCcw },
  { href: "/app/pos/riwayat", label: "Riwayat", icon: ReceiptText },
  { href: "/app/pos/sesi", label: "Sesi", icon: Wallet },
] as const;

const MORE = [
  { href: "/app/pos/ditahan", label: "Pesanan ditahan", icon: PauseCircle },
  { href: "/app/pos/offline", label: "Peninjauan offline", icon: CloudOff },
  { href: "/app/pos/piutang", label: "Piutang pelanggan", icon: Users },
  { href: "/app/pos/promo", label: "Promo penjualan", icon: Tag },
  { href: "/app/pos/grup", label: "Kelompok harga", icon: Users },
  { href: "/app/pos/terminal", label: "Terminal desktop", icon: MonitorSmartphone },
] as const;

const TITLES: Record<string, string> = {
  "/app/pos/sesi": "Sesi kas",
  "/app/pos/sesi/riwayat": "Riwayat sesi",
  "/app/pos/riwayat": "Riwayat transaksi",
  "/app/pos/retur": "Retur penjualan",
  "/app/pos/ditahan": "Pesanan ditahan",
  "/app/pos/offline": "Peninjauan offline",
  "/app/pos/piutang": "Piutang pelanggan",
  "/app/pos/promo": "Promo penjualan",
  "/app/pos/grup": "Kelompok harga",
  "/app/pos/terminal": "Terminal desktop",
};

function isActive(pathname: string, href: string) {
  return href === "/app/pos" ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
}

function pageTitle(pathname: string) {
  if (TITLES[pathname]) return TITLES[pathname];
  if (pathname.startsWith("/app/pos/sesi/riwayat/")) return "Detail sesi";
  if (pathname.startsWith("/app/pos/nota/")) return "Nota";
  if (pathname.startsWith("/app/pos/retur/")) return "Cetak retur";
  return "POS";
}

export function PosShell({ ctx, children }: { ctx: CompanyContext; children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { prefs: display } = usePosDisplayPrefs();
  const hydrated = useHydrated();
  const activePrefs = hydrated ? display : POS_DISPLAY_DEFAULTS;
  const activeTheme = resolvePosActionTheme(activePrefs);
  const [moreOpen, setMoreOpen] = useState(false);
  const [shiftOpen, setShiftOpen] = useState(false);
  const isTerminal = pathname === "/app/pos";
  const title = pageTitle(pathname);
  const moreActive = MORE.some((item) => isActive(pathname, item.href));
  const lastPath = useRef<string | null>(null);
  const previousPath = useRef<string | null>(null);

  useEffect(() => {
    if (lastPath.current !== pathname) {
      previousPath.current = lastPath.current;
      lastPath.current = pathname;
    }
  }, [pathname]);

  function goBack() {
    // Back native: kembali ke layar POS sebelumnya (terminal/daftar)
    // bila ada; deep link langsung ke subhalaman tetap mendarat di kasir
    // dan tidak melempar kasir keluar aplikasi.
    if (previousPath.current?.startsWith("/app/pos")) {
      router.back();
      return;
    }
    router.push("/app/pos");
  }

  return (
    <div
      className="pos-native-shell min-h-dvh bg-[var(--pos-canvas)] text-[var(--pos-ink)]"
      style={
        {
          ...posDisplayStyle(activePrefs),
          "--pos-gold": "#f3b63f",
          "--pos-gold-soft": "#fde68a",
          "--pos-gold-ink": "#3f2c05",
          "--secondary": "#f6f0e4",
          "--secondary-foreground": "#1c1917",
          "--primary": activeTheme.primary,
          "--primary-foreground": activeTheme.foreground,
          "--ring": "#b7791f",
        } as React.CSSProperties
      }
    >
      <aside className="no-print fixed inset-y-0 left-0 z-30 hidden w-[88px] flex-col bg-[var(--pos-command)] text-[var(--pos-command-fg)] md:flex xl:w-[220px]">
        <SidebarHeader className="flex h-14 items-center gap-2.5 border-b border-white/10 px-3 xl:px-4">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-[var(--pos-gold)] text-base font-black text-[var(--pos-gold-ink)]">
            b
          </span>
          <div className="min-w-0 leading-tight xl:block">
            <p className="hidden truncate text-[13px] font-bold xl:block">POS</p>
            <p className="hidden truncate text-xs text-[var(--pos-command-muted)] xl:block">
              {ctx.company.name}
            </p>
          </div>
        </SidebarHeader>

        <nav aria-label="Navigasi POS" className="flex-1 space-y-1 p-2">
          {PRIMARY.map((item) => {
            const Icon = item.icon;
            const active = isActive(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={sidebarMenuButtonVariants({ variant: "pos", active })}
              >
                <Icon className="size-5 shrink-0" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </Link>
            );
          })}

          <div className="my-2 border-t border-white/10" />
          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            aria-current={moreActive ? "page" : undefined}
            className={cn(sidebarMenuButtonVariants({ variant: "pos", active: moreActive }), "w-full")}
          >
            <MoreHorizontal className="size-5 shrink-0" aria-hidden="true" />
            <span className="truncate">Lainnya</span>
          </button>
        </nav>

        <SidebarFooter className="border-white/10 p-2 xl:p-3">
          <div className="hidden items-center gap-2 xl:flex">
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[var(--pos-gold)] text-[11px] font-bold text-[var(--pos-gold-ink)]">
              {ctx.user.name.slice(0, 1).toUpperCase()}
            </span>
            <div className="min-w-0">
              <p className="truncate text-[12px] font-semibold">{ctx.user.name}</p>
              <p className="truncate text-[11px] text-[var(--pos-command-muted)]">{ctx.roleName}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShiftOpen(true)}
            title="Ganti Shift / Kasir"
            aria-label="Ganti Shift atau Kasir"
            className="mt-2 flex min-h-10 w-full items-center justify-center gap-2 rounded-lg bg-white/10 text-xs font-semibold text-white hover:bg-white/15 xl:justify-start xl:px-2.5 xl:text-[12px]"
          >
            <ArrowLeftRight className="size-4 shrink-0" aria-hidden="true" />
            <span className="truncate xl:hidden">Shift</span>
            <span className="hidden truncate xl:inline">Ganti Shift</span>
          </button>
          <Link
            href="/app"
            className="mt-1 flex min-h-10 items-center justify-center gap-2 rounded-lg text-xs font-medium text-[var(--pos-command-muted)] hover:bg-white/8 hover:text-white xl:justify-start xl:px-2 xl:text-[12px]"
          >
            <LayoutDashboard className="size-4" aria-hidden="true" />
            <span className="truncate xl:hidden">ERP</span>
            <span className="hidden truncate xl:inline">Dashboard ERP</span>
          </Link>
        </SidebarFooter>
      </aside>

      <div className="flex min-h-dvh min-w-0 flex-col md:pl-[88px] xl:pl-[220px]">
        {!isTerminal ? (
          <header className="no-print sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-[var(--pos-border-strong)] bg-[var(--pos-panel)] px-3 md:px-4">
            <button
              type="button"
              onClick={goBack}
              aria-label="Kembali ke kasir"
              className="grid size-11 shrink-0 place-items-center rounded-lg text-[var(--pos-ink)] hover:bg-[var(--pos-tray)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--pos-gold)]"
            >
              <ArrowLeft className="size-5" aria-hidden="true" />
            </button>
            <div className="min-w-0 flex-1">
              <h1 className="truncate text-[15px] font-bold">{title}</h1>
              <p className="truncate text-[11px] text-[var(--pos-muted)]">
                {ctx.user.name} · {ctx.roleName}
              </p>
            </div>
          </header>
        ) : null}

        <main
          key={pathname}
          className={cn(
            "pos-page min-w-0 flex-1",
            !isTerminal && "px-3 pb-24 pt-3 md:px-4 md:pb-6 md:pt-4",
          )}
        >
          {children}
        </main>

        {!isTerminal ? (
          <nav
            aria-label="Navigasi POS bawah"
            className="no-print fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-[var(--pos-border-strong)] bg-[var(--pos-panel)] pb-[env(safe-area-inset-bottom)] md:hidden"
          >
            {MOBILE_PRIMARY.map((item) => {
              const Icon = item.icon;
              const active = isActive(pathname, item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex min-h-14 flex-col items-center justify-center gap-0.5 text-[12px] font-semibold",
                    active ? "text-[var(--pos-command)]" : "text-[var(--pos-muted)]",
                  )}
                >
                  <span
                    className={cn(
                      "grid h-7 w-10 place-items-center rounded-full",
                      active && "bg-[var(--pos-gold-soft)]",
                    )}
                  >
                    <Icon className="size-5" aria-hidden="true" />
                  </span>
                  {item.label}
                </Link>
              );
            })}
            <button
              type="button"
              onClick={() => setMoreOpen(true)}
              aria-current={moreActive ? "page" : undefined}
              className={cn(
                "flex min-h-14 flex-col items-center justify-center gap-0.5 text-[12px] font-semibold",
                moreActive ? "text-[var(--pos-command)]" : "text-[var(--pos-muted)]",
              )}
            >
              <span
                className={cn(
                  "grid h-7 w-10 place-items-center rounded-full",
                  moreActive && "bg-[var(--pos-gold-soft)]",
                )}
              >
                <MoreHorizontal className="size-5" aria-hidden="true" />
              </span>
              Lainnya
            </button>
          </nav>
        ) : null}
      </div>

      <PosOverlayHistory />

      <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
        <SheetContent side="right" className="w-[min(92vw,360px)] gap-0 p-0">
          <SheetHeader className="border-b border-border px-4 py-3">
            <SheetTitle className="text-[15px]">Menu POS</SheetTitle>
          </SheetHeader>
          <nav aria-label="Menu POS lainnya" className="p-2">
            {MORE.map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={isActive(pathname, item.href) ? "page" : undefined}
                  onClick={() => setMoreOpen(false)}
                  className={cn(
                    "flex min-h-11 items-center gap-3 rounded-lg px-3 text-[13px] font-medium hover:bg-muted",
                    isActive(pathname, item.href) && "bg-[var(--pos-surface-alt)] text-[var(--pos-command)]",
                  )}
                >
                  <Icon className="size-4" aria-hidden="true" />
                  {item.label}
                </Link>
              );
            })}
            <div className="my-2 border-t border-border" />
            <Link
              href="/app"
              onClick={() => setMoreOpen(false)}
              className="flex min-h-11 items-center gap-3 rounded-lg px-3 text-[13px] font-medium text-muted-foreground hover:bg-muted"
            >
              <LayoutDashboard className="size-4" aria-hidden="true" />
              Dashboard ERP
            </Link>
            <button
              type="button"
              onClick={() => {
                setMoreOpen(false);
                setShiftOpen(true);
              }}
              className="mt-1 flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-[13px] font-semibold text-foreground hover:bg-muted"
            >
              <ArrowLeftRight className="size-4 text-[var(--pos-action)]" aria-hidden="true" />
              Ganti Shift / Kasir
            </button>
            <div className="mt-2 border-t border-border pt-2">
              <UserMenu
                name={ctx.user.name}
                email={ctx.user.email}
                role={ctx.roleName}
                showSettings={ctx.permissions.includes("settings.manage")}
                signOutNext="/app/pos"
              />
            </div>
          </nav>
        </SheetContent>
      </Sheet>

      <ShiftSwitchDialog open={shiftOpen} onOpenChange={setShiftOpen} />
    </div>
  );
}
