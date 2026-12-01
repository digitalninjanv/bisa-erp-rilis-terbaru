/**
 * GUD-05: satu saldo klaim retur pemasok.
 *
 * Kredit retur dapat dipakai sebagai sumber dana pembayaran utang
 * (party_credits.used_amount), sementara detail retur membaca
 * supplier_returns.resolved_amount. Tanpa sinkronisasi, klaim yang sudah
 * terpakai lewat AP tetap terlihat utuh dan bisa dipakai lagi untuk
 * refund/replacement. Helper ini adalah satu-satunya jembatan tulis
 * antara kedua ledger untuk pemakaian/pemulihan kredit retur.
 */
import { and, eq } from "drizzle-orm";
import type { Tx } from "@/db";
import { supplierReturns, type partyCredits } from "@/db/schema";
import { AppError } from "@/lib/errors";
import { d, toDb, type Decimal } from "@/lib/money";

type PartyCreditRow = typeof partyCredits.$inferSelect;

export async function syncSupplierReturnClaimFromCredit(
  tx: Tx,
  credit: PartyCreditRow,
  amount: Decimal,
  mode: "consume" | "restore",
): Promise<void> {
  if (credit.partyType !== "supplier") return;
  const prefix = "Retur ";
  if (!credit.originLabel?.startsWith(prefix)) return;
  const returnNumber = credit.originLabel.slice(prefix.length).trim();
  if (!returnNumber) return;
  const [ret] = await tx
    .select({
      id: supplierReturns.id,
      number: supplierReturns.number,
      status: supplierReturns.status,
      creditAmount: supplierReturns.creditAmount,
      resolvedAmount: supplierReturns.resolvedAmount,
      closedWithRemainder: supplierReturns.closedWithRemainder,
    })
    .from(supplierReturns)
    .where(
      and(
        eq(supplierReturns.companyId, credit.companyId),
        eq(supplierReturns.number, returnNumber),
        eq(supplierReturns.supplierId, credit.partyId),
      ),
    )
    .limit(1);
  // Retur void tidak punya klaim; kreditnya seharusnya sudah void lebih
  // dulu. Jangan menghidupkan kembali angka header.
  if (!ret || ret.status === "void") return;

  const delta = d(amount);
  if (!delta.isFinite() || delta.lte(0)) return;
  const resolved =
    mode === "consume"
      ? d(ret.resolvedAmount).plus(delta)
      : d(ret.resolvedAmount).minus(delta);
  if (mode === "consume" && resolved.gt(d(ret.creditAmount))) {
    throw new AppError(
      "INVALID_STATE",
      `Klaim retur ${ret.number} sudah habis; kredit ${credit.number} tidak dapat dipakai lagi.`,
    );
  }
  const bounded = resolved.lt(0) ? d(0) : resolved;
  const remaining = d(ret.creditAmount).minus(bounded);
  const status = ret.closedWithRemainder
    ? ret.status
    : remaining.lte(0)
      ? "resolved"
      : bounded.gt(0)
        ? "partially_resolved"
        : "posted";
  await tx
    .update(supplierReturns)
    .set({ resolvedAmount: toDb(bounded), status })
    .where(
      and(eq(supplierReturns.companyId, credit.companyId), eq(supplierReturns.id, ret.id)),
    );
}
