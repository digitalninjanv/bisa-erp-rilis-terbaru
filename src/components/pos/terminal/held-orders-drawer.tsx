"use client";

import { useCallback, useEffect, useState, type CSSProperties } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PauseCircle, Play, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { deleteHeldSaleAction, listHeldSalesAction } from "@/server/actions/pos";
import { formatIDR, formatNumber } from "@/lib/money";
import { formatDateTime } from "@/lib/format";
import { HeldAge } from "@/components/pos/held-age";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";

type HeldRow = {
  id: string;
  number: string;
  heldLabel: string | null;
  createdAt: string;
  customerName: string | null;
  cashierName: string | null;
  itemCount: string | number;
  total: string | number;
  canResume: boolean;
  canDelete: boolean;
};

/**
 * Drawer pesanan ditahan langsung di dalam terminal kasir (/app/pos)
 * sehingga kasir dapat melihat dan melanjutkan transaksi tanpa keluar
 * dari layar kasir (zero full-page transition).
 */
export function HeldOrdersDrawer({
  open,
  onOpenChange,
  onResumeHeld,
  themeStyle,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onResumeHeld: (id: string) => Promise<boolean>;
  themeStyle?: CSSProperties;
}) {
  const router = useRouter();
  const [rows, setRows] = useState<HeldRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await listHeldSalesAction();
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      setRows(result.data);
    } catch {
      toast.error("Gagal memuat pesanan ditahan.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void listHeldSalesAction()
      .then((result) => {
        if (cancelled) return;
        if (!result.ok) {
          toast.error(result.message);
          return;
        }
        setRows(result.data);
      })
      .catch(() => {
        if (!cancelled) toast.error("Gagal memuat pesanan ditahan.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  async function handleResume(id: string) {
    setBusyId(id);
    try {
      const ok = await onResumeHeld(id);
      if (ok) onOpenChange(false);
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(id: string, label: string) {
    setBusyId(id);
    try {
      const result = await deleteHeldSaleAction(id);
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      setRows((current) => current.filter((row) => row.id !== id));
      toast.success(`Pesanan ditahan "${label}" dihapus.`);
      router.refresh();
    } catch {
      toast.error("Gagal menghapus pesanan ditahan.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        overlayClassName="z-[74]"
        style={themeStyle}
        aria-label="Daftar pesanan ditahan"
        className="pos-terminal-surface z-[75] flex w-full flex-col gap-0 p-0 sm:max-w-md"
      >
        <SheetHeader className="border-b border-border px-4 py-3.5">
          <div className="flex items-center justify-between gap-2 pr-8">
            <div className="min-w-0">
              <SheetTitle className="flex items-center gap-2 text-base">
                <PauseCircle className="size-4 text-[var(--pos-action)]" aria-hidden="true" />
                Pesanan ditahan
              </SheetTitle>
              <SheetDescription className="text-xs">
                Pilih untuk melanjutkan langsung ke keranjang aktif.
              </SheetDescription>
            </div>
            <button
              type="button"
              onClick={() => void load()}
              disabled={loading}
              aria-label="Muat ulang pesanan ditahan"
              className="grid size-9 shrink-0 place-items-center rounded-md border border-border bg-card text-foreground hover:bg-muted disabled:opacity-50"
            >
              <RefreshCw className={loading ? "size-4 animate-spin" : "size-4"} />
            </button>
          </div>
        </SheetHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {loading && rows.length === 0 ? (
            <div className="space-y-2.5" aria-busy="true">
              {Array.from({ length: 4 }).map((_, index) => (
                <div key={index} className="h-24 animate-pulse rounded-lg border border-border bg-muted/40" />
              ))}
            </div>
          ) : rows.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border px-4 py-10 text-center">
              <PauseCircle className="size-8 text-muted-foreground/60" aria-hidden="true" />
              <p className="mt-2 text-sm font-medium text-foreground">Tidak ada pesanan ditahan</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Tekan F8 atau tombol Tahan di keranjang untuk menyimpan sementara.
              </p>
            </div>
          ) : (
            <ul className="space-y-2.5">
              {rows.map((row) => {
                const label = row.heldLabel ?? row.number;
                const busy = busyId === row.id;
                return (
                  <li
                    key={row.id}
                    className="rounded-lg border border-border bg-card p-3 shadow-xs transition-colors hover:border-[var(--pos-command)]/40"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-foreground">{label}</p>
                        <p className="num mt-0.5 text-xs text-muted-foreground">
                          {row.number} · {formatDateTime(row.createdAt)}
                          <HeldAge createdAt={row.createdAt} />
                        </p>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {row.customerName ?? "Umum"} · {formatNumber(Number(row.itemCount))} item
                          {row.cashierName ? ` · ${row.cashierName}` : ""}
                        </p>
                      </div>
                      <span className="num shrink-0 text-sm font-bold text-[var(--pos-action-text)]">
                        {formatIDR(row.total)}
                      </span>
                    </div>
                    <div className="mt-2.5 flex items-center justify-end gap-2">
                      {row.canDelete ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDelete(row.id, label)}
                          className="inline-flex h-9 items-center gap-1 rounded-md border border-border px-2.5 text-xs font-medium text-muted-foreground hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
                        >
                          <Trash2 className="size-3.5" aria-hidden="true" />
                          Hapus
                        </button>
                      ) : null}
                      {row.canResume ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleResume(row.id)}
                          className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[var(--pos-action)] px-3 text-xs font-semibold text-[var(--pos-action-fg)] hover:bg-[var(--pos-action-deep)] disabled:opacity-50"
                        >
                          <Play className="size-3.5" aria-hidden="true" />
                          Lanjutkan
                        </button>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="border-t border-border bg-muted/30 px-4 py-2.5 text-right">
          <Link
            href="/app/pos/ditahan"
            onClick={() => onOpenChange(false)}
            className="text-xs font-medium text-primary hover:underline"
          >
            Buka halaman penuh pesanan ditahan →
          </Link>
        </div>
      </SheetContent>
    </Sheet>
  );
}
