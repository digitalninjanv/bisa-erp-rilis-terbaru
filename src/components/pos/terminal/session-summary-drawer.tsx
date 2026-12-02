"use client";

import { useEffect, useState, type CSSProperties } from "react";
import Link from "next/link";
import { ArrowDownUp, ArrowLeftRight, RefreshCw, Wallet } from "lucide-react";
import { toast } from "sonner";
import { getCurrentSessionSummaryAction } from "@/server/actions/pos-sessions";
import { formatIDR } from "@/lib/money";
import { formatDateTime } from "@/lib/format";
import { CashMovementDialog } from "@/components/pos/terminal/cash-movement-dialog";
import { ShiftSwitchDialog } from "@/components/pos/terminal/shift-switch-dialog";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";

type SessionSummary = {
  session: {
    id: string;
    openingCash: string | number;
    openedAt: string;
    branchName: string | null;
  } | null;
  movements: {
    id: string;
    type: string;
    amount: string | number;
    notes: string | null;
    createdAt: string;
  }[];
};

function movementLabel(type: string): string {
  switch (type) {
    case "deposit":
      return "Tarik dari Bank (masuk)";
    case "withdrawal":
      return "Setor ke Bank (keluar)";
    case "refund":
      return "Refund retur tunai";
    default:
      return type;
  }
}

/**
 * Drawer ringkasan sesi kas & mutasi laci cepat di dalam terminal POS
 * (/app/pos) tanpa membocorkan target expectedCash (blind count tetap terjaga).
 */
export function SessionSummaryDrawer({
  open,
  onOpenChange,
  cashierName,
  canSession,
  themeStyle,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  cashierName: string;
  canSession: boolean;
  themeStyle?: CSSProperties;
}) {
  const [data, setData] = useState<SessionSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [movementOpen, setMovementOpen] = useState(false);
  const [shiftOpen, setShiftOpen] = useState(false);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void getCurrentSessionSummaryAction()
      .then((result) => {
        if (cancelled) return;
        if (!result.ok) {
          toast.error(result.message);
          return;
        }
        setData(result.data);
      })
      .catch(() => {
        if (!cancelled) toast.error("Gagal memuat ringkasan sesi kas.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, nonce]);

  const session = data?.session ?? null;

  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent
          side="right"
          overlayClassName="z-[74]"
          style={themeStyle}
          aria-label="Ringkasan sesi kas"
          className="pos-terminal-surface z-[75] flex w-full flex-col gap-0 p-0 sm:max-w-md"
        >
          <SheetHeader className="border-b border-border px-4 py-3.5">
            <div className="flex items-center justify-between gap-2 pr-8">
              <div className="min-w-0">
                <SheetTitle className="flex items-center gap-2 text-base">
                  <Wallet className="size-4 text-[var(--pos-action)]" aria-hidden="true" />
                  Sesi kas
                </SheetTitle>
                <SheetDescription className="text-xs">
                  Kasir {cashierName}
                  {session?.branchName ? ` · ${session.branchName}` : ""}
                </SheetDescription>
              </div>
              <button
                type="button"
                onClick={() => {
                  setLoading(true);
                  setNonce((n) => n + 1);
                }}
                disabled={loading}
                aria-label="Muat ulang ringkasan sesi"
                className="grid size-9 shrink-0 place-items-center rounded-md border border-border bg-card text-foreground hover:bg-muted disabled:opacity-50"
              >
                <RefreshCw className={loading ? "size-4 animate-spin" : "size-4"} />
              </button>
            </div>
          </SheetHeader>

          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
            {loading && !data ? (
              <div className="space-y-3" aria-busy="true">
                <div className="h-24 animate-pulse rounded-lg border border-border bg-muted/40" />
                <div className="h-32 animate-pulse rounded-lg border border-border bg-muted/40" />
              </div>
            ) : !session ? (
              <div className="rounded-lg border border-dashed border-border p-5 text-center">
                <p className="text-sm font-semibold text-foreground">Belum ada sesi kas terbuka</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Buka sesi kas terlebih dahulu sebelum memproses transaksi pembayaran.
                </p>
                {canSession ? (
                  <Link
                    href="/app/pos/sesi"
                    onClick={() => onOpenChange(false)}
                    className="mt-3 inline-flex h-10 items-center justify-center rounded-md bg-[var(--pos-action)] px-4 text-xs font-semibold text-[var(--pos-action-fg)] hover:bg-[var(--pos-action-deep)]"
                  >
                    Buka sesi kas
                  </Link>
                ) : null}
              </div>
            ) : (
              <>
                <div className="rounded-lg border border-border bg-card p-3.5 shadow-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center rounded-full bg-tone-green-soft px-2.5 py-0.5 text-xs font-semibold text-tone-green">
                      Sesi terbuka
                    </span>
                    <span className="num text-xs text-muted-foreground">
                      Dibuka {formatDateTime(session.openedAt)}
                    </span>
                  </div>
                  <div className="mt-3 flex items-baseline justify-between border-t border-border pt-2.5">
                    <span className="text-xs text-muted-foreground">Modal awal laci</span>
                    <span className="num text-base font-bold text-foreground">
                      {formatIDR(session.openingCash)}
                    </span>
                  </div>
                  {canSession ? (
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setMovementOpen(true)}
                        className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-semibold text-foreground hover:bg-muted"
                      >
                        <ArrowDownUp className="size-3.5" aria-hidden="true" />
                        Mutasi kas
                      </button>
                      <Link
                        href="/app/pos/sesi"
                        onClick={() => onOpenChange(false)}
                        className="inline-flex h-10 flex-1 items-center justify-center rounded-md bg-[var(--pos-action)] px-3 text-xs font-semibold text-[var(--pos-action-fg)] hover:bg-[var(--pos-action-deep)]"
                      >
                        Tutup / kelola sesi
                      </Link>
                    </div>
                  ) : null}
                </div>

                <div>
                  <h3 className="mb-2 text-xs font-semibold text-muted-foreground">
                    Mutasi laci terbaru
                  </h3>
                  {data?.movements.length ? (
                    <ul className="divide-y divide-border rounded-lg border border-border bg-card">
                      {data.movements.map((m) => {
                        const amountNum = Number(m.amount);
                        return (
                          <li key={m.id} className="flex items-start justify-between gap-2 px-3 py-2.5">
                            <div className="min-w-0">
                              <p className="text-xs font-medium text-foreground">
                                {movementLabel(m.type)}
                              </p>
                              <p className="num mt-0.5 text-xs text-muted-foreground">
                                {formatDateTime(m.createdAt)}
                                {m.notes ? ` · ${m.notes}` : ""}
                              </p>
                            </div>
                            <span
                              className={`num shrink-0 text-xs font-semibold ${
                                amountNum < 0 ? "text-destructive" : "text-tone-teal"
                              }`}
                            >
                              {amountNum >= 0 ? "+" : ""}
                              {formatIDR(amountNum)}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
                      Belum ada mutasi kas pada sesi ini.
                    </p>
                  )}
                </div>
              </>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-border bg-muted/30 px-4 py-2.5">
            <button
              type="button"
              onClick={() => setShiftOpen(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs font-semibold text-foreground hover:bg-muted"
            >
              <ArrowLeftRight className="size-3.5 text-[var(--pos-action)]" aria-hidden="true" />
              Ganti Shift / Kasir
            </button>
            <Link
              href="/app/pos/sesi"
              onClick={() => onOpenChange(false)}
              className="text-xs font-medium text-primary hover:underline"
            >
              Buka halaman sesi kas →
            </Link>
          </div>
        </SheetContent>
      </Sheet>

      <CashMovementDialog
        open={movementOpen}
        onOpenChange={(next) => {
          setMovementOpen(next);
          if (!next) setNonce((n) => n + 1);
        }}
        sessionId={session?.id ?? null}
      />

      <ShiftSwitchDialog
        open={shiftOpen}
        onOpenChange={setShiftOpen}
        themeStyle={themeStyle}
        onSwitched={() => {
          onOpenChange(false);
          setNonce((n) => n + 1);
        }}
      />
    </>
  );
}
