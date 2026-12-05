"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCheck, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { manualReconcileLinesAction } from "@/server/actions/bank-reconciliation";
import { d, formatIDR } from "@/lib/money";
import { formatDate } from "@/lib/format";
import { MoneyInput } from "@/components/money-input";
import { useActionRunner } from "@/components/use-action-runner";
import { Button } from "@/components/ui/button";

export type ManualBookLine = {
  id: string;
  entryId: string;
  entryNumber: string;
  date: string;
  description: string | null;
  debit: string;
  credit: string;
  matched: boolean;
  manualReconciled: boolean;
  manualReconciliationNote: string | null;
  statementLineId: string | null;
};

export function ManualReconciliationPanel({
  accountId,
  accountLabel,
  rows,
  canManage,
}: {
  accountId: string;
  accountLabel: string;
  rows: ManualBookLine[];
  canManage: boolean;
}) {
  const router = useRouter();
  const { busy, run } = useActionRunner();
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [targetAmount, setTargetAmount] = useState("");
  const [note, setNote] = useState("");

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedRows = useMemo(
    () => rows.filter((row) => selectedSet.has(row.id)),
    [rows, selectedSet],
  );

  const selectedNet = useMemo(
    () =>
      selectedRows.reduce(
        (acc, row) => acc.plus(d(row.debit)).minus(d(row.credit)),
        d(0),
      ),
    [selectedRows],
  );

  const hasTarget = targetAmount.trim() !== "";
  const targetDecimal = hasTarget ? d(targetAmount) : null;
  const difference = targetDecimal ? selectedNet.minus(targetDecimal) : null;

  const unmatchedSelected = selectedRows.filter((row) => !row.matched);
  const manualMatchedSelected = selectedRows.filter(
    (row) => row.matched && row.manualReconciled,
  );
  const unmatchedRows = useMemo(() => rows.filter((row) => !row.matched), [rows]);

  function toggleRow(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }

  function selectAllUnmatched() {
    setSelectedIds(unmatchedRows.map((row) => row.id));
  }

  function clearSelection() {
    setSelectedIds([]);
  }

  async function submitReconcile(action: "reconcile" | "unreconcile") {
    const ids =
      action === "reconcile"
        ? unmatchedSelected.map((row) => row.id)
        : manualMatchedSelected.map((row) => row.id);
    if (ids.length === 0) return;
    const res = await run(
      manualReconcileLinesAction({
        accountId,
        journalLineIds: ids,
        note: action === "reconcile" ? note.trim() || undefined : undefined,
        action,
      }),
    );
    if (res) {
      toast.success(
        action === "reconcile"
          ? `${res.count} baris ditandai cocok secara manual.`
          : `${res.count} baris dibatalkan status cocoknya.`,
      );
      setSelectedIds([]);
      if (action === "reconcile") setNote("");
      router.refresh();
    }
  }

  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-border bg-card p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[13px] font-semibold">
              Rekonsiliasi manual — {accountLabel}
            </h2>
            <p className="text-[11px] text-muted-foreground">
              Centang satu atau beberapa baris buku besar (misalnya pelunasan piutang per nota untuk
              dibandingkan dengan transfer gelondongan BMT atau batch Flip + retur), lalu tandai cocok.
            </p>
          </div>
          {canManage ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={selectAllUnmatched}
                disabled={unmatchedRows.length === 0 || busy}
              >
                Pilih semua belum cocok ({unmatchedRows.length})
              </Button>
              {selectedIds.length > 0 ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={clearSelection}
                  disabled={busy}
                >
                  Bersihkan ({selectedIds.length})
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="grid gap-3 rounded-md border border-border/70 bg-muted/20 p-3 sm:grid-cols-3">
          <div>
            <p className="text-[11px] font-medium text-muted-foreground">
              Total baris terpilih ({selectedRows.length} baris)
            </p>
            <p className="num mt-0.5 text-[15px] font-semibold">
              {formatIDR(selectedNet)}
            </p>
            <p className="text-[11px] text-muted-foreground">Masuk (debit) dikurangi keluar (kredit)</p>
          </div>
          <div>
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-muted-foreground">
                Nominal mutasi bank / BMT / Flip (opsional)
              </span>
              <MoneyInput
                value={targetAmount}
                onChange={setTargetAmount}
                placeholder="0"
                aria-label="Nominal mutasi bank"
              />
            </label>
          </div>
          <div>
            <p className="text-[11px] font-medium text-muted-foreground">Selisih cek</p>
            <p
              className={`num mt-0.5 text-[15px] font-semibold ${
                difference === null
                  ? "text-muted-foreground"
                  : difference.abs().lte("0.005")
                    ? "text-tone-green"
                    : "text-destructive"
              }`}
            >
              {difference === null ? "—" : formatIDR(difference)}
            </p>
            <p className="text-[11px] text-muted-foreground">
              {difference === null
                ? "Isi nominal mutasi jika ingin cek selisih"
                : difference.abs().lte("0.005")
                  ? "Cocok tepat"
                  : "Ada selisih — boleh tetap ditandai cocok jika ada biaya/retur"}
            </p>
          </div>
        </div>

        {canManage ? (
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <label className="min-w-[240px] flex-1 space-y-1">
              <span className="text-[11px] font-medium text-muted-foreground">
                Catatan rekonsiliasi (opsional)
              </span>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={300}
                placeholder="Contoh: Transfer gelondongan BMT tgl 05/12 atau Batch Flip + retur"
                className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-[12px] outline-none placeholder:text-muted-foreground focus:border-ring"
              />
            </label>
            <Button
              type="button"
              size="sm"
              disabled={busy || unmatchedSelected.length === 0}
              onClick={() => submitReconcile("reconcile")}
              className="h-9 gap-1.5"
            >
              <CheckCheck className="size-3.5" />
              Tandai cocok ({unmatchedSelected.length})
            </Button>
            {manualMatchedSelected.length > 0 ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => submitReconcile("unreconcile")}
                className="h-9 gap-1.5"
              >
                <RotateCcw className="size-3.5" />
                Batalkan cocok ({manualMatchedSelected.length})
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>

      {rows.length === 0 ? (
        <div className="rounded-lg border border-border bg-card p-8 text-center text-[12px] text-muted-foreground">
          Tidak ada baris jurnal pada filter ini untuk rekening terpilih.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-card contain-paint">
          <table className="data-table">
            <thead>
              <tr>
                {canManage ? <th className="w-10 text-center">Pilih</th> : null}
                <th>Tanggal</th>
                <th>Jurnal</th>
                <th className="text-right">Debit (Masuk)</th>
                <th className="text-right">Kredit (Keluar)</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const checked = selectedSet.has(row.id);
                const lockedByCsv = row.matched && !row.manualReconciled;
                return (
                  <tr
                    key={row.id}
                    className={checked ? "bg-primary/5" : undefined}
                  >
                    {canManage ? (
                      <td className="text-center">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={lockedByCsv || busy}
                          onChange={() => toggleRow(row.id)}
                          aria-label={`Pilih ${row.entryNumber}`}
                          className="size-4 rounded border-input accent-primary"
                        />
                      </td>
                    ) : null}
                    <td className="num whitespace-nowrap text-[12px]">{formatDate(row.date)}</td>
                    <td className="text-[12px]">
                      <Link
                        href={`/app/akuntansi/jurnal/${row.entryId}`}
                        className="font-medium text-primary hover:underline"
                      >
                        {row.entryNumber}
                      </Link>
                      {row.description ? (
                        <span className="block text-[11px] text-muted-foreground">
                          {row.description}
                        </span>
                      ) : null}
                      {row.manualReconciliationNote ? (
                        <span className="block text-[11px] text-tone-green">
                          Catatan: {row.manualReconciliationNote}
                        </span>
                      ) : null}
                    </td>
                    <td className="num whitespace-nowrap text-right text-[12px]">
                      {Number(row.debit) > 0 ? formatIDR(row.debit) : "—"}
                    </td>
                    <td className="num whitespace-nowrap text-right text-[12px]">
                      {Number(row.credit) > 0 ? formatIDR(row.credit) : "—"}
                    </td>
                    <td className="whitespace-nowrap">
                      {row.manualReconciled ? (
                        <span className="inline-flex items-center rounded-full bg-tone-green-soft px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-tone-green">
                          Cocok manual
                        </span>
                      ) : row.matched ? (
                        <span className="inline-flex items-center rounded-full bg-tone-green-soft px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-tone-green">
                          Tertaut CSV
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                          Belum
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
