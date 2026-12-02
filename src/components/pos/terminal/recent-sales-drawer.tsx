"use client";

import { useEffect, useState, type CSSProperties } from "react";
import Link from "next/link";
import { ExternalLink, Printer, ReceiptText, RefreshCw, Search } from "lucide-react";
import { toast } from "sonner";
import { listRecentSalesAction } from "@/server/actions/pos";
import { formatIDR, formatNumber } from "@/lib/money";
import { formatDateTime } from "@/lib/format";
import { receiptHref } from "@/lib/pos/receipt-links";
import { getDesktopPrintBridge } from "@/lib/pos/desktop-print";
import { printReceiptViaPopup } from "@/components/pos/receipt-print-window";
import { StatusBadge } from "@/components/blocks/status-badge";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";

type RecentSaleRow = {
  id: string;
  number: string;
  date: string;
  createdAt: string;
  status: string;
  paymentStatus: string;
  total: string | number;
  paidTotal: string | number;
  cashierName: string | null;
  customerName: string | null;
  itemCount: number;
};

/**
 * Drawer riwayat transaksi & cetak ulang cepat langsung di terminal POS
 * (/app/pos) agar kasir dapat memeriksa nota terakhir dan mencetak salinan
 * tanpa meninggalkan layar kasir.
 */
export function RecentSalesDrawer({
  open,
  onOpenChange,
  canReprint,
  themeStyle,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canReprint: boolean;
  themeStyle?: CSSProperties;
}) {
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<RecentSaleRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void listRecentSalesAction(query)
        .then((result) => {
          if (cancelled) return;
          if (!result.ok) {
            toast.error(result.message);
            return;
          }
          setRows(result.data);
        })
        .catch(() => {
          if (!cancelled) toast.error("Gagal memuat riwayat transaksi.");
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, query ? 200 : 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, query, nonce]);

  async function handleReprint(saleId: string, saleNumber: string) {
    const desktop = getDesktopPrintBridge();
    if (desktop) {
      const res = await desktop.printReceipt(saleId, true);
      if (res.ok) toast.success(`Salinan nota ${saleNumber} dikirim ke printer.`);
      else toast.error(res.message ?? "Gagal mencetak salinan nota.");
      return;
    }
    const opened = printReceiptViaPopup(saleId);
    if (!opened) {
      toast.error("Popup cetak diblokir browser. Izinkan pop-up lalu coba lagi.");
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        overlayClassName="z-[74]"
        style={themeStyle}
        aria-label="Riwayat transaksi terakhir"
        className="pos-terminal-surface z-[75] flex w-full flex-col gap-0 p-0 sm:max-w-md"
      >
        <SheetHeader className="border-b border-border px-4 py-3.5">
          <div className="flex items-center justify-between gap-2 pr-8">
            <div className="min-w-0">
              <SheetTitle className="flex items-center gap-2 text-base">
                <ReceiptText className="size-4 text-[var(--pos-action)]" aria-hidden="true" />
                Riwayat transaksi
              </SheetTitle>
              <SheetDescription className="text-xs">
                15 transaksi terbaru untuk cek cepat & cetak ulang.
              </SheetDescription>
            </div>
            <button
              type="button"
              onClick={() => {
                setLoading(true);
                setNonce((n) => n + 1);
              }}
              disabled={loading}
              aria-label="Muat ulang riwayat transaksi"
              className="grid size-9 shrink-0 place-items-center rounded-md border border-border bg-card text-foreground hover:bg-muted disabled:opacity-50"
            >
              <RefreshCw className={loading ? "size-4 animate-spin" : "size-4"} />
            </button>
          </div>
          <div className="relative mt-2.5">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={query}
              onChange={(e) => {
                setLoading(true);
                setQuery(e.target.value);
              }}
              placeholder="Cari nomor nota atau nama pelanggan…"
              aria-label="Cari riwayat transaksi"
              className="h-10 w-full rounded-md border border-input bg-background pl-9 pr-3 text-sm outline-none focus:border-ring"
            />
          </div>
        </SheetHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {loading && rows.length === 0 ? (
            <div className="space-y-2.5" aria-busy="true">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="h-24 animate-pulse rounded-lg border border-border bg-muted/40" />
              ))}
            </div>
          ) : rows.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border px-4 py-10 text-center">
              <ReceiptText className="size-8 text-muted-foreground/60" aria-hidden="true" />
              <p className="mt-2 text-sm font-medium text-foreground">Belum ada transaksi</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Transaksi selesai akan langsung muncul di sini.
              </p>
            </div>
          ) : (
            <ul className="space-y-2.5">
              {rows.map((row) => (
                <li
                  key={row.id}
                  className="rounded-lg border border-border bg-card p-3 shadow-xs transition-colors hover:border-[var(--pos-command)]/40"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="num text-sm font-semibold text-foreground">{row.number}</span>
                        <StatusBadge status={row.status} />
                      </div>
                      <p className="num mt-0.5 text-xs text-muted-foreground">
                        {formatDateTime(row.createdAt)} · {row.customerName ?? "Umum"} ·{" "}
                        {formatNumber(row.itemCount)} item
                      </p>
                    </div>
                    <span className="num shrink-0 text-sm font-bold text-[var(--pos-action-text)]">
                      {formatIDR(row.total)}
                    </span>
                  </div>
                  <div className="mt-2.5 flex items-center justify-end gap-2">
                    <Link
                      href={receiptHref(row.id)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-9 items-center gap-1 rounded-md border border-border px-2.5 text-xs font-medium text-foreground hover:bg-muted"
                    >
                      <ExternalLink className="size-3.5" aria-hidden="true" />
                      Buka nota
                    </Link>
                    {canReprint && row.status !== "held" && row.status !== "void" ? (
                      <button
                        type="button"
                        onClick={() => void handleReprint(row.id, row.number)}
                        className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[var(--pos-action)] px-3 text-xs font-semibold text-[var(--pos-action-fg)] hover:bg-[var(--pos-action-deep)]"
                      >
                        <Printer className="size-3.5" aria-hidden="true" />
                        Cetak ulang
                      </button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="border-t border-border bg-muted/30 px-4 py-2.5 text-right">
          <Link
            href="/app/pos/riwayat"
            onClick={() => onOpenChange(false)}
            className="text-xs font-medium text-primary hover:underline"
          >
            Buka riwayat transaksi lengkap →
          </Link>
        </div>
      </SheetContent>
    </Sheet>
  );
}
