/**
 * Fase jurnal impor produk: saldo awal persediaan hasil satu batch impor.
 * Dipisah dari commit-phases.ts agar berkas orkestrasi tetap di bawah
 * plafon ukuran; perilaku dan kunci idempotensi tidak berubah.
 */
import type { Tx } from "@/db";
import type { importRows } from "@/db/schema";
import { getAccountMap, postJournal } from "@/server/accounting";
import { todayISO } from "@/lib/format";
import type { Decimal } from "@/lib/money";
import type { JobRow } from "./commit-phases";

type ImportRowRow = typeof importRows.$inferSelect;

/** Saldo awal persediaan hasil impor batch ini (kunci idempotensi per batch). */
export async function postImportStockJournal(
  tx: Tx,
  input: {
    companyId: string;
    userId: string;
    job: JobRow;
    jobId: string;
    rows: ImportRowRow[];
    stockValue: Decimal;
    date?: string;
    /** Nilai neto per tanggal (file Accurate multi-tanggal). */
    stockByDate?: ReadonlyMap<string, Decimal>;
  },
) {
  const byDate =
    input.stockByDate && input.stockByDate.size > 0
      ? [...input.stockByDate.entries()]
      : [[input.date ?? todayISO(), input.stockValue] as const];
  const nonZero = byDate.filter(([, value]) => !value.isZero());
  if (nonZero.length === 0) return;
  const map = await getAccountMap(tx, input.companyId);
  const rowStart = input.rows[0]?.rowNumber ?? 0;
  const rowEnd = input.rows[input.rows.length - 1]?.rowNumber ?? 0;
  for (const [date, stockValue] of nonZero) {
    // GUD-23: mode "set" dapat MENURUNKAN saldo. Jurnal harus mengikuti
    // arah nilai neto: kenaikan Dr Persediaan/Cr Modal, penurunan
    // Dr Modal/Cr Persediaan. Tanpa cabang negatif, stok turun tanpa jurnal.
    const amount = stockValue.abs();
    const positive = stockValue.gt(0);
    // Kunci lama dipertahankan bila hanya satu tanggal; multi-tanggal
    // memakai sufiks tanggal agar setiap jurnal unik dan idempoten.
    const keySuffix = nonZero.length > 1 ? `:${date}` : "";
    await postJournal(tx, {
      companyId: input.companyId,
      date,
      description: `Saldo awal persediaan hasil impor ${input.job.fileName} (${rowStart}-${rowEnd})`,
      sourceType: "opening",
      sourceId: input.jobId,
      createdBy: input.userId,
      idempotencyKey: `import:${input.jobId}:${rowStart}${keySuffix}`,
      lines: positive
        ? [
            { accountId: map.inventory, debit: amount, description: "Persediaan awal impor" },
            { accountId: map.equity, credit: amount, description: "Modal awal impor" },
          ]
        : [
            { accountId: map.equity, debit: amount, description: "Koreksi modal awal impor" },
            { accountId: map.inventory, credit: amount, description: "Persediaan awal impor turun" },
          ],
    });
  }
}
