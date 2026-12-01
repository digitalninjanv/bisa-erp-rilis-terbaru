/**
 * Buku penyelesaian klaim retur pemasok: sisa klaim, pencatatan
 * resolusi, penulisan resolvedAmount/status, dan idempotensi per aksi.
 * Dipisah dari resolutions.ts agar berkas orkestrasi tetap di bawah
 * plafon ukuran; perilaku tidak berubah.
 */
import { and, eq } from "drizzle-orm";
import type { Tx } from "@/db";
import {
  idempotencyKeys,
  supplierReturnResolutions,
  supplierReturns,
} from "@/db/schema";
import { AppError } from "@/lib/errors";
import { d, toDb, type Decimal } from "@/lib/money";
import { writeAudit } from "@/server/audit";
import { claimIdempotencyKey, paymentRequestFingerprint } from "@/server/idempotency";
import { syncPartyCreditFromReturnResolution } from "@/server/party-credits";
import type { SupplierReturnRow } from "./shared";

export function claimRemaining(header: SupplierReturnRow): Decimal {
  return d(header.creditAmount).minus(d(header.resolvedAmount));
}

const RESOLUTION_IDEMPOTENCY_SCOPE = "supplier_return.resolution";
const RESOLUTION_RESULT_TYPE = "supplier-return-resolution-result";

type StoredResolutionResult = {
  type: typeof RESOLUTION_RESULT_TYPE;
  fingerprint: string;
  result: unknown;
};

/**
 * INV-04: satu aksi penyelesaian klaim retur (refund/apply-credit/
 * replacement/advance/other) dijalankan sekali per kunci klien, dalam
 * transaksi yang sama dengan jurnal, alokasi, dan perubahan klaim.
 * Retry jaringan dengan kunci sama mengembalikan hasil pertama; kunci
 * yang dipakai ulang untuk data berbeda ditolak. Tanpa kunci,
 * perilaku lama dipertahankan untuk pemanggil domain/test lama.
 */
export async function runIdempotentResolution<T>(
  tx: Tx,
  input: { companyId: string; key?: string | null; request: unknown },
  run: () => Promise<T>,
): Promise<T> {
  const key = input.key?.trim();
  if (!key) return run();
  const fingerprint = paymentRequestFingerprint(input.request);
  const claimed = await claimIdempotencyKey(tx, {
    companyId: input.companyId,
    key,
    scope: RESOLUTION_IDEMPOTENCY_SCOPE,
  });
  if (!claimed) {
    const [existing] = await tx
      .select({ resultRef: idempotencyKeys.resultRef })
      .from(idempotencyKeys)
      .where(
        and(
          eq(idempotencyKeys.companyId, input.companyId),
          eq(idempotencyKeys.scope, RESOLUTION_IDEMPOTENCY_SCOPE),
          eq(idempotencyKeys.key, key),
        ),
      )
      .limit(1);
    if (!existing?.resultRef) {
      throw new AppError(
        "CONFLICT",
        "Penyelesaian retur dengan kunci ini belum memiliki hasil tersimpan. Muat ulang sebelum mencoba lagi.",
      );
    }
    let stored: StoredResolutionResult;
    try {
      stored = JSON.parse(existing.resultRef) as StoredResolutionResult;
    } catch {
      throw new AppError(
        "CONFLICT",
        "Hasil penyelesaian retur sebelumnya tidak dapat dibaca. Jangan kirim ulang transaksi ini.",
      );
    }
    if (
      stored?.type !== RESOLUTION_RESULT_TYPE ||
      stored.fingerprint !== fingerprint ||
      !("result" in stored)
    ) {
      throw new AppError(
        "CONFLICT",
        "Kunci penyelesaian retur sudah digunakan untuk data yang berbeda.",
      );
    }
    return stored.result as T;
  }
  const result = await run();
  await tx
    .update(idempotencyKeys)
    .set({
      resultRef: JSON.stringify({
        type: RESOLUTION_RESULT_TYPE,
        fingerprint,
        result,
      } satisfies StoredResolutionResult),
    })
    .where(
      and(
        eq(idempotencyKeys.companyId, input.companyId),
        eq(idempotencyKeys.scope, RESOLUTION_IDEMPOTENCY_SCOPE),
        eq(idempotencyKeys.key, key),
      ),
    );
  return result;
}

export function assertResolvable(header: SupplierReturnRow): Decimal {
  if (header.status !== "posted" && header.status !== "partially_resolved") {
    throw new AppError(
      "INVALID_STATE",
      `Retur ${header.number} berstatus ${header.status} dan klaimnya tidak dapat diselesaikan.`,
    );
  }
  const remaining = claimRemaining(header);
  if (remaining.lte(0)) {
    throw new AppError("INVALID_STATE", `Klaim retur ${header.number} sudah habis diselesaikan.`);
  }
  return remaining;
}

export async function recordResolution(
  tx: Tx,
  input: {
    companyId: string;
    userId: string;
    header: SupplierReturnRow;
    kind: string;
    date: string;
    amount: Decimal;
    accountId?: string | null;
    returnLineId?: string | null;
    qty?: Decimal | null;
    note?: string | null;
  },
): Promise<string> {
  const [row] = await tx
    .insert(supplierReturnResolutions)
    .values({
      companyId: input.companyId,
      returnId: input.header.id,
      kind: input.kind,
      date: input.date,
      amount: toDb(input.amount),
      accountId: input.accountId ?? null,
      returnLineId: input.returnLineId ?? null,
      qty: input.qty != null ? toDb(input.qty) : null,
      note: input.note ?? null,
      createdBy: input.userId,
    })
    .returning({ id: supplierReturnResolutions.id });
  return row.id;
}

/**
 * Book one consumed slice of the claim: link the resolution to its
 * journal, grow the header's resolvedAmount from `resolvedBefore`, and
 * derive the header status. Returns the claim remaining afterwards.
 * Callers that settle several slices in one call (replacements) pass
 * their running totals so the header is written once per slice with
 * correct intermediate values.
 */
export async function settleResolution(
  tx: Tx,
  input: {
    companyId: string;
    userId: string;
    header: SupplierReturnRow;
    resolvedBefore: Decimal;
    resolutionId: string;
    journalId: string | null;
    consumed: Decimal;
    action: string;
  },
): Promise<Decimal> {
  await tx
    .update(supplierReturnResolutions)
    .set({ journalId: input.journalId })
    .where(
      and(
        eq(supplierReturnResolutions.companyId, input.companyId),
        eq(supplierReturnResolutions.id, input.resolutionId),
      ),
    );
  const resolved = input.resolvedBefore.plus(input.consumed);
  const remaining = d(input.header.creditAmount).minus(resolved);
  await tx
    .update(supplierReturns)
    .set({
      resolvedAmount: toDb(resolved),
      status: remaining.lte(0) ? "resolved" : "partially_resolved",
    })
    .where(
      and(eq(supplierReturns.companyId, input.companyId), eq(supplierReturns.id, input.header.id)),
    );
  await writeAudit(tx, {
    companyId: input.companyId,
    userId: input.userId,
    action: input.action,
    entityType: "supplier_return",
    entityId: input.header.id,
    after: {
      number: input.header.number,
      amount: toDb(input.consumed),
      remainingClaim: toDb(remaining),
    },
  });
  return remaining;
}

export function assertResolutionAmount(
  header: SupplierReturnRow,
  amount: Decimal,
  remaining: Decimal,
) {
  if (!amount.isFinite() || amount.lte(0)) {
    throw new AppError("VALIDATION", "Nominal penyelesaian harus lebih dari nol.");
  }
  if (amount.gt(remaining)) {
    throw new AppError(
      "VALIDATION",
      `Nominal melebihi sisa klaim retur ${header.number} (${remaining.toFixed(0)}).`,
    );
  }
}

export async function syncPartyCreditResolution(
  tx: Tx,
  companyId: string,
  supplierId: string,
  returnNumber: string,
  amount: Decimal,
  mode: "consume" | "settle_all",
) {
  await syncPartyCreditFromReturnResolution(tx, { companyId, supplierId, returnNumber, amount, mode });
}
