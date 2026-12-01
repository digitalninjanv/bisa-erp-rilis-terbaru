// FIX-ARS Tahap 4: bagian dari pemecahan src/server/inventory.ts mengikuti jahitan
// domain yang sudah ada di dalamnya. Perilaku tidak berubah;
// jalur impor publik tetap lewat src/server/inventory.ts.

import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { Tx } from "@/db";
import {
  products,
  stockBatches,
  stockMovements,
  stockOnHand,
  stockReceipts,
  suppliers,
  warehouses,
} from "@/db/schema";
import { AppError } from "@/lib/errors";
import { Decimal, d, toDb, type MoneyInput } from "@/lib/money";
import { stockTransitSql } from "./transit";
import { todayISO } from "@/lib/format";
import { applyBatchDelta, isBatchTracked } from "@/server/batches";
import { isSerialTracked, pickSerialsOut } from "@/server/serials";

export async function applyStockMovement(
  tx: Tx,
  input: {
    companyId: string;
    warehouseId: string;
    productId: string;
    delta: MoneyInput;
    unitCost?: MoneyInput;
    movementType: string;
    referenceType?: string;
    referenceId?: string;
    referenceNumber?: string;
    reason?: string;
    userId?: string;
    allowNegative?: boolean;
    // FIX-GDG Tahap 2 (GDG3-03): tanggal bisnis gerakan = tanggal
    // dokumen sumber. Wajib diisi pemanggil dokumen; bawaan hari ini
    // (WIB) hanya untuk pemanggil tanpa dokumen (penyesuaian langsung
    // di test/utilitas lama).
    date?: string;
    // Batch slice this movement belongs to (G8/D-7); batch quantities
    // themselves are mutated through src/server/batches.ts helpers.
    batchId?: string | null;
  },
): Promise<{ before: number; after: number }> {
  const delta = d(input.delta);
  if (!delta.isFinite() || !d(input.unitCost).isFinite() || d(input.unitCost).lt(0)) {
    throw new AppError("VALIDATION", "Jumlah dan biaya mutasi stok harus valid; biaya tidak boleh negatif.");
  }
  // All stock writers use product -> on-hand lock order. Checkout takes
  // this same product lock before reading the cost snapshot.
  const [costProduct] = await tx
    .select({
      costPrice: products.costPrice,
      name: products.name,
      trackStock: products.trackStock,
    })
    .from(products)
    .where(and(eq(products.companyId, input.companyId), eq(products.id, input.productId)))
    .for("update");
  if (!costProduct) throw new AppError("NOT_FOUND", "Produk mutasi stok tidak ditemukan.");
  // GUD-01: dokumen stok tidak boleh membuat saldo untuk jasa/non-persediaan.
  // Jalur POS sudah melewati produk ini; guard di sini menutup penerimaan,
  // penyesuaian, transfer, opname, retur, dan pemanggil domain lain.
  if (!costProduct.trackStock) {
    throw new AppError(
      "VALIDATION",
      `${costProduct.name} adalah produk non-persediaan/jasa dan tidak dapat mengubah stok. ` +
        "Gunakan pembelian jasa/beban atau ubah jenis produk menjadi produk persediaan bila memang dilacak.",
    );
  }

  await tx
    .insert(stockOnHand)
    .values({
      companyId: input.companyId,
      warehouseId: input.warehouseId,
      productId: input.productId,
      qty: "0",
    })
    .onConflictDoNothing();

  const [locked] = await tx
    .select({ qty: stockOnHand.qty })
    .from(stockOnHand)
    .where(
      and(
        eq(stockOnHand.companyId, input.companyId),
        eq(stockOnHand.warehouseId, input.warehouseId),
        eq(stockOnHand.productId, input.productId),
      ),
    )
    .for("update");

  const before = d(locked?.qty ?? 0);
  const after = before.plus(delta);

  if (after.lt(0) && delta.lte(0) && !input.allowNegative) {
    throw new AppError("INSUFFICIENT_STOCK", `Stok tidak cukup. Tersedia ${before.toFixed(2)}.`);
  }

  await tx
    .update(stockOnHand)
    .set({ qty: toDb(after), updatedAt: new Date() })
    .where(
      and(
        eq(stockOnHand.companyId, input.companyId),
        eq(stockOnHand.warehouseId, input.warehouseId),
        eq(stockOnHand.productId, input.productId),
      ),
    );

  await tx.insert(stockMovements).values({
    companyId: input.companyId,
    warehouseId: input.warehouseId,
    productId: input.productId,
    batchId: input.batchId ?? null,
    movementType: input.movementType,
    date: input.date ?? todayISO(),
    qty: toDb(delta),
    unitCost: toDb(input.unitCost ?? 0),
    referenceType: input.referenceType ?? null,
    referenceId: input.referenceId ?? null,
    referenceNumber: input.referenceNumber ?? null,
    reason: input.reason ?? null,
    createdBy: input.userId ?? null,
  });

  // FIX-P1 (AK4-06a): the moving average re-blends on every inbound
  // movement that carries a REAL cost basis — purchases at invoice cost
  // and sale returns at the ORIGINAL cost of the sale they reverse.
  // Before this fix only "purchase" blended, so returned goods entered
  // the valuation at their historical cost while products.costPrice
  // stayed at the current average: Σ qty × costPrice drifted away from
  // the GL inventory balance (which the return journal credits at the
  // original cost) with no explaining entry. The blend below weights
  // exactly as the mandate formula: (on-hand value + returned qty ×
  // original cost) / (on-hand qty + returned qty).
  if (
    delta.gt(0) &&
    input.unitCost &&
    (input.movementType === "purchase" || input.movementType === "sale_return")
  ) {
    // GDG1-02: baris produk DIKUNCI selama blend. Tanpa kunci ini dua
    // penerimaan bersamaan di gudang berbeda sama-sama membaca
    // costPrice yang sama dan yang menulis terakhir menimpa blend yang
    // lain (audit GDG-1 catatan A3: benar secara empiris 4/4, tetapi
    // jendela balapannya nyata). Urutan kunci selalu produk → on-hand,
    // sama di semua pemanggil, jadi tidak ada siklus kunci baru.
    const product = costProduct;
    if (product) {
      // products.costPrice is GLOBAL per product, so the moving average must
      // be weighted by the product's stock across ALL warehouses. Using only
      // this warehouse's `before` resets the average to the latest receipt
      // price whenever goods land in an empty warehouse while stock exists
      // elsewhere. stock_on_hand for the target warehouse was already updated
      // above, so the sum below is the global qty AFTER this movement.
      const [globalRow] = await tx
        .select({ total: sql<string>`coalesce(sum(${stockOnHand.qty}), 0)` })
        .from(stockOnHand)
        .where(
          and(
            eq(stockOnHand.companyId, input.companyId),
            eq(stockOnHand.productId, input.productId),
          ),
        );
      const [transit] = await tx.select({ qty: stockTransitSql(input.companyId, sql`${input.productId}::uuid`, "qty") }).from(products)
        .where(and(eq(products.companyId, input.companyId), eq(products.id, input.productId))).limit(1);
      const globalAfter = d(globalRow?.total ?? 0).plus(transit?.qty ?? 0);
      const globalBefore = globalAfter.minus(delta);
      if (globalBefore.lt(0)) {
        const [migration] = await tx.select({ id: stockMovements.id }).from(stockMovements)
          .innerJoin(stockReceipts, and(
            eq(stockReceipts.id, stockMovements.referenceId),
            eq(stockReceipts.companyId, input.companyId),
            eq(stockReceipts.status, "posted"),
          )).where(and(
            eq(stockMovements.companyId, input.companyId),
            eq(stockMovements.productId, input.productId),
            eq(stockMovements.movementType, "opening_migration"),
            sql`${stockMovements.qty} < 0`,
          )).limit(1);
        if (migration) {
          await recomputeCostFromLedger(tx, input.companyId, input.productId, true);
          return { before: before.toNumber(), after: after.toNumber() };
        }
      }
      // GDG1-02: rumus tertimbang berlaku untuk SETIAP globalAfter > 0 —
      // termasuk globalBefore NEGATIF. Invariant nilainya: nilai akhir =
      // nilai sebelum + qty masuk × biaya masuk, dengan nilai sebelum =
      // globalBefore × costPrice berjalan TANPA memandang tandanya.
      // Lubang negatif membawa nilai pada AVCO lama (penjualannya sudah
      // mengkredit persediaan di GL sebesar itu), jadi isi ulang pertama
      // menutup defisit pada biaya lama sebelum memadukan sisanya:
      // (−5 × 10.000 + 10 × 20.000) / 5 = 30.000, dan qty akhir × biaya
      // baru = nilai ledger = saldo GL. Rumus lama melewati blend saat
      // globalBefore <= 0 dan menyetel biaya = biaya masuk, membiarkan
      // subledger menyimpang permanen dari GL. Kasus globalAfter <= 0
      // tetap pengecualian (belum ada stok positif untuk dihargai;
      // biaya disetel ke biaya masuk seperti sebelumnya).
      const newCost = globalAfter.gt(0)
        ? globalBefore
            .mul(d(product.costPrice))
            .plus(delta.mul(d(input.unitCost)))
            .div(globalAfter)
        : d(input.unitCost);
      await tx
        .update(products)
        .set({ costPrice: toDb(newCost), updatedAt: new Date() })
        .where(and(eq(products.companyId, input.companyId), eq(products.id, input.productId)));
    }
  }

  return { before: before.toNumber(), after: after.toNumber() };
}

/**
 * Apply one warehouse document line's stock delta (G8/D-7). Untracked
 * products keep the single-movement behavior. Batch-tracked products are
 * split into one movement per batch slice: outbound deltas allocate FEFO
 * across batches, inbound deltas credit the batch-null remainder.
 * Returns the slices so transfer-like flows can mirror the same batches
 * at the destination.
 *
 * A-28 Tahap 2 (H-GDG-01): WHICH batches an outbound delta may touch is
 * decided by `purpose`, judged at the DOCUMENT date (`date`, forwarded
 * as the allocation's as-of date — never silently "today"):
 * - "sale" (productive outflow): batches whose expiry is BEFORE the
 *   document date are skipped — expired stock can never leave through
 *   this path; a batch expiring exactly ON the document date is still
 *   eligible. When only expired stock remains, the allocation throws
 *   the INSUFFICIENT_STOCK error that names the expiry and points at
 *   the stock-adjustment document as the way out.
 * - "correction" (the default; adjustments incl. the `expired` family,
 *   opname): expired batches ARE included — those documents are exactly
 *   how expired stock is written off, so they must be able to take it.
 * Every current caller is a correction flow and keeps the default; a
 * productive outflow must opt into "sale" explicitly.
 */


export async function applyDocumentMovement(
  tx: Tx,
  input: {
    companyId: string;
    userId: string;
    warehouseId: string;
    productId: string;
    delta: Decimal;
    unitCost: MoneyInput;
    movementType: string;
    referenceType?: string;
    referenceId?: string;
    referenceNumber?: string;
    reason?: string;
    // FIX-GDG Tahap 2 (GDG3-03): tanggal dokumen diteruskan ke gerakan.
    date?: string;
    // A-28 Tahap 2 (H-GDG-01): semantik alokasi batch keluar — lihat
    // komentar fungsi. Bawaan "correction" mempertahankan perilaku
    // semua pemanggil yang ada (penyesuaian & opname).
    purpose?: "sale" | "correction";
    // Batch eksplisit untuk dokumen yang menunjuk batch tertentu
    // (aksi kedaluwarsa). Keluar WAJIB dari batch ini; qty berlebih
    // ditolak, bukan dialihkan diam-diam ke FEFO batch lain.
    batchId?: string | null;
  },
): Promise<{ batchId: string; batchNumber: string | null; expiryDate: string | null; qty: Decimal }[]> {
  // SIM-2 S7B-2 Batch 5: produk serial — keluar mengonsumsi seri
  // tertua; masuk lewat jalur dokumen generik DITOLAK karena seri hanya
  // boleh masuk lewat penerimaan dengan daftar seri eksplisit.
  const serialTracked = await isSerialTracked(tx, input.companyId, input.productId);
  if (serialTracked) {
    if (input.delta.gt(0)) {
      throw new AppError(
        "VALIDATION",
        "Stok masuk produk bernomor seri hanya dapat lewat Penerimaan dengan daftar nomor seri per unit.",
      );
    }
    if (input.delta.lt(0)) {
      const [product] = await tx
        .select({ name: products.name })
        .from(products)
        .where(and(eq(products.companyId, input.companyId), eq(products.id, input.productId)))
        .limit(1);
      await pickSerialsOut(tx, {
        companyId: input.companyId,
        userId: input.userId,
        productId: input.productId,
        productName: product?.name ?? "Produk serial",
        warehouseId: input.warehouseId,
        qty: input.delta.abs(),
        referenceType: input.referenceType ?? "stock_document",
        referenceId: input.referenceId ?? "",
        referenceNumber: input.referenceNumber ?? "",
      });
    }
  }
  const tracked = await isBatchTracked(tx, input.companyId, input.productId);
  if (!tracked) {
    if (input.batchId) {
      throw new AppError(
        "VALIDATION",
        "Batch hanya dapat dipilih untuk produk yang melacak batch.",
      );
    }
    await applyStockMovement(tx, { ...input, allowNegative: false });
    return [];
  }
  if (input.batchId) {
    const [batch] = await tx
      .select({ qty: stockBatches.qty, batchNumber: stockBatches.batchNumber })
      .from(stockBatches)
      .where(
        and(
          eq(stockBatches.companyId, input.companyId),
          eq(stockBatches.id, input.batchId),
          eq(stockBatches.productId, input.productId),
          eq(stockBatches.warehouseId, input.warehouseId),
        ),
      )
      .limit(1)
      .for("update");
    if (!batch) {
      throw new AppError("VALIDATION", "Batch tidak ditemukan di gudang produk ini.");
    }
    if (input.delta.lt(0) && d(batch.qty).lt(input.delta.abs())) {
      throw new AppError(
        "INSUFFICIENT_STOCK",
        `Batch ${batch.batchNumber ?? "tanpa nomor"} hanya tersedia ${d(batch.qty).toFixed(2)}; qty keluar melebihi batch.`,
      );
    }
  }
  const slices = await applyBatchDelta(tx, {
    companyId: input.companyId,
    productId: input.productId,
    warehouseId: input.warehouseId,
    delta: input.delta,
    batchId: input.batchId ?? null,
    // A-28 Tahap 2 (H-GDG-01): kedaluwarsa dinilai pada tanggal
    // dokumen, bukan hari pemrosesan — dokumen bertanggal mundur
    // mengalokasi seperti pada hari dokumen itu berlaku.
    asOfDate: input.date,
    purpose: input.purpose ?? "correction",
  });
  for (const slice of slices) {
    await applyStockMovement(tx, {
      companyId: input.companyId,
      warehouseId: input.warehouseId,
      productId: input.productId,
      delta: input.delta.lt(0) ? slice.qty.negated() : slice.qty,
      unitCost: input.unitCost,
      movementType: input.movementType,
      referenceType: input.referenceType,
      referenceId: input.referenceId,
      referenceNumber: input.referenceNumber,
      reason: input.reason,
      userId: input.userId,
      allowNegative: false,
      batchId: slice.batchId,
      date: input.date,
    });
  }
  return slices;
}


export async function getStock(
  tx: Tx,
  companyId: string,
  warehouseId: string,
  productIds: string[],
): Promise<Map<string, number>> {
  if (productIds.length === 0) return new Map();
  const rows = await tx
    .select({ productId: stockOnHand.productId, qty: stockOnHand.qty })
    .from(stockOnHand)
    .where(
      and(
        eq(stockOnHand.companyId, companyId),
        eq(stockOnHand.warehouseId, warehouseId),
        inArray(stockOnHand.productId, productIds),
      ),
    );
  return new Map(rows.map((r) => [r.productId, d(r.qty).toNumber()]));
}

/**
 * GDG3-07: validasi kepemilikan setenant untuk referensi yang masuk
 * dari klien. FK basis data hanya membuktikan baris itu ada di SUATU
 * perusahaan; tanpa pemeriksaan ini, dokumen perusahaan A dapat
 * menanam stok di gudang perusahaan B atau menagih pemasok perusahaan
 * B (RLS tidak menolong karena baris ditulis ber-company_id pemanggil).
 * Pola yang sama seperti validasi produk/akun pembayaran yang sudah
 * lebih dulu ada di createReceipt.
 */


export async function assertWarehouseOwned(
  tx: Tx,
  companyId: string,
  warehouseId: string,
  label = "Gudang",
  options: { requireActive?: boolean } = {},
): Promise<void> {
  const [row] = await tx
    .select({ id: warehouses.id, isActive: warehouses.isActive, name: warehouses.name })
    .from(warehouses)
    .where(and(eq(warehouses.companyId, companyId), eq(warehouses.id, warehouseId)))
    .limit(1);
  if (!row) throw new AppError("VALIDATION", `${label} tidak ditemukan di perusahaan ini.`);
  // GUD-22: gudang nonaktif tidak boleh menerima dokumen baru. Transfer
  // keluar tetap diizinkan (requireActive=false di sisi asal) agar stok
  // yang tersisa di gudang lama masih bisa dikuras ke gudang aktif.
  if (options.requireActive !== false && !row.isActive) {
    throw new AppError(
      "VALIDATION",
      `${label} ${row.name} sedang nonaktif dan tidak dapat dipakai untuk dokumen baru. ` +
        "Aktifkan kembali gudang atau pilih gudang aktif lain.",
    );
  }
}


export async function assertSupplierOwned(tx: Tx, companyId: string, supplierId: string): Promise<void> {
  const [row] = await tx
    .select({ id: suppliers.id })
    .from(suppliers)
    .where(and(eq(suppliers.companyId, companyId), eq(suppliers.id, supplierId)))
    .limit(1);
  if (!row) throw new AppError("VALIDATION", "Pemasok tidak ditemukan di perusahaan ini.");
}


export async function lockStockQty(
  tx: Tx,
  companyId: string,
  warehouseId: string,
  productId: string,
): Promise<ReturnType<typeof d>> {
  await tx.select({ id: products.id }).from(products)
    .where(and(eq(products.companyId, companyId), eq(products.id, productId))).for("update");
  await tx
    .insert(stockOnHand)
    .values({ companyId, warehouseId, productId, qty: "0" })
    .onConflictDoNothing();
  const [row] = await tx
    .select({ qty: stockOnHand.qty })
    .from(stockOnHand)
    .where(
      and(
        eq(stockOnHand.companyId, companyId),
        eq(stockOnHand.warehouseId, warehouseId),
        eq(stockOnHand.productId, productId),
      ),
    )
    .for("update");
  return d(row?.qty ?? 0);
}

/**
 * Batch version of lockStockQty: locks products in sorted order to prevent deadlocks,
 * ensures stock_on_hand rows exist via onConflictDoNothing, and locks all stockOnHand
 * rows in chunks, turning an O(N*3) sequential round-trip loop into O(1) batched queries.
 */
export async function lockStockQtyBatch(
  tx: Tx,
  companyId: string,
  warehouseId: string,
  productIds: string[],
): Promise<Map<string, ReturnType<typeof d>>> {
  if (productIds.length === 0) return new Map();
  const sortedIds = [...new Set(productIds)].sort();

  const CHUNK_SIZE = 500;
  for (let i = 0; i < sortedIds.length; i += CHUNK_SIZE) {
    const chunk = sortedIds.slice(i, i + CHUNK_SIZE);
    await tx
      .select({ id: products.id })
      .from(products)
      .where(and(eq(products.companyId, companyId), inArray(products.id, chunk)))
      .orderBy(asc(products.id))
      .for("update");
  }

  for (let i = 0; i < sortedIds.length; i += CHUNK_SIZE) {
    const chunk = sortedIds.slice(i, i + CHUNK_SIZE);
    await tx
      .insert(stockOnHand)
      .values(chunk.map((productId) => ({ companyId, warehouseId, productId, qty: "0" })))
      .onConflictDoNothing();
  }

  const result = new Map<string, ReturnType<typeof d>>();
  for (let i = 0; i < sortedIds.length; i += CHUNK_SIZE) {
    const chunk = sortedIds.slice(i, i + CHUNK_SIZE);
    const rows = await tx
      .select({ productId: stockOnHand.productId, qty: stockOnHand.qty })
      .from(stockOnHand)
      .where(
        and(
          eq(stockOnHand.companyId, companyId),
          eq(stockOnHand.warehouseId, warehouseId),
          inArray(stockOnHand.productId, chunk),
        ),
      )
      .orderBy(asc(stockOnHand.productId))
      .for("update");
    for (const row of rows) {
      result.set(row.productId, d(row.qty));
    }
  }

  for (const id of sortedIds) {
    if (!result.has(id)) result.set(id, d(0));
  }
  return result;
}

/**
 * FIX-P1 (AK4-06b): recompute a product's moving average (costPrice)
 * from its remaining movement ledger after a receipt void.
 *
 * Definition: costPrice = Σ(qty × unitCost over ALL stock_movements of
 * the product, every warehouse) ÷ Σ(qty over the same set) — the net
 * ledger value still carried by the remaining quantity. Every movement
 * records the cost at which value entered or left (receipts at invoice
 * cost, sales at the AVCO of their moment, sale returns at original
 * cost, reversals mirroring their original documents), so the quotient
 * is exactly the average cost of what remains — the same value the GL
 * inventory balance carries after the void's reversal journal. When
 * the net quantity is ≤ 0 there is no remaining stock to value: the
 * last costPrice is kept on purpose (an empty product's cost is reset
 * by the next inbound blend anyway, and zeroing it would erase the
 * reference cost users see). Batch rows carry quantities only, so this
 * recompute cannot disturb the Σ batch qty = stock_on_hand invariant.
 */


export async function recomputeCostFromLedger(tx: Tx, companyId: string, productId: string, signedOpening = false) {
  await tx.select({ id: products.id }).from(products)
    .where(and(eq(products.companyId, companyId), eq(products.id, productId))).for("update");
  const [row] = await tx
    .select({
      value: sql<string>`coalesce(sum(${stockMovements.qty} * ${stockMovements.unitCost}), 0)`,
      qty: sql<string>`coalesce(sum(${stockMovements.qty}), 0)`,
    })
    .from(stockMovements)
    .where(
      and(
        eq(stockMovements.companyId, companyId),
        eq(stockMovements.productId, productId),
      ),
    );
  const [transit] = await tx.select({
    qty: stockTransitSql(companyId, sql`${productId}::uuid`, "qty"),
    value: stockTransitSql(companyId, sql`${productId}::uuid`, "value"),
  }).from(products).where(and(eq(products.companyId, companyId), eq(products.id, productId))).limit(1);
  const qty = d(row?.qty ?? 0).plus(transit?.qty ?? 0);
  const value = d(row?.value ?? 0).plus(transit?.value ?? 0);
  if (signedOpening && (qty.isZero() ? !value.isZero() : value.div(qty).lt(0))) {
    throw new AppError("VALIDATION", "Nilai persediaan tidak dapat direpresentasikan dengan biaya rata-rata per produk. Rekonsiliasi saldo dan nilai SKU di semua gudang terlebih dahulu.");
  }
  if (qty.isZero() || (!signedOpening && qty.lt(0))) return;
  await tx
    .update(products)
    .set({ costPrice: toDb(value.div(qty)), updatedAt: new Date() })
    .where(and(eq(products.companyId, companyId), eq(products.id, productId)));
}

/**
 * Void a posted goods receipt (GD-P1-5, generalized for D-5 sources).
 * Corrections stay append-only: the received quantities leave the same
 * warehouse again as "reversal" movements valued at the original receipt
 * cost, and the receipt's own journal — whatever source posted it — is
 * reversed. Afterwards each affected product's moving average IS
 * recomputed from the remaining movement ledger (FIX-P1 AK4-06b,
 * recomputeCostFromLedger): without it the average kept blending
 * against a receipt that no longer exists, and Σ qty × costPrice
 * drifted permanently away from the GL inventory balance.
 */
