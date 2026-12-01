// Batch 1 Gudang (F-01): sesi hitung opname + snapshot stok sistem.
// Snapshot adalah cutoff lembut — movement setelah hitung dimulai tetap
// boleh terjadi dan dilaporkan sebagai pengecualian, bukan diblokir.

import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
import type { Tx } from "@/db";
import {
  categories,
  opnameCountSessions,
  opnameCountSnapshot,
  products,
  stockDocumentLines,
  stockMovements,
  type OpnameCountSnapshotRow,
} from "@/db/schema";
import { AppError } from "@/lib/errors";
import { d } from "@/lib/money";
import { assertWarehouseOwned, lockStockQtyBatch } from "./movements";

/**
 * Guard hapus produk: produk yang pernah masuk snapshot sesi hitung
 * (termasuk sesi yang ditinggalkan) tidak boleh dihapus dengan error FK
 * mentah; arahkan ke nonaktifkan.
 */
export async function assertProductNotInOpnameSnapshot(
  tx: Tx,
  companyId: string,
  productId: string,
): Promise<void> {
  const [row] = await tx
    .select({ value: sql<number>`count(*)::int` })
    .from(opnameCountSnapshot)
    .where(
      and(
        eq(opnameCountSnapshot.companyId, companyId),
        eq(opnameCountSnapshot.productId, productId),
      ),
    );
  if ((row?.value ?? 0) > 0) {
    throw new AppError(
      "CONFLICT",
      "Produk pernah masuk sesi hitung opname. Nonaktifkan produk alih-alih menghapus.",
    );
  }
}

export type OpnameCountMovement = {
  id: string;
  productId: string;
  productName: string;
  qty: string;
  type: string;
  referenceNumber: string | null;
  date: string;
};

/**
 * Mulai sesi hitung: catat waktu mulai lalu isi snapshot stok sistem
 * untuk SEMUA produk aktif yang dilacak pada scope gudang/kategori
 * dengan SATU statement `insert ... select` (bukan loop per produk).
 */
export async function startOpnameCount(
  tx: Tx,
  input: {
    companyId: string;
    userId: string;
    warehouseId: string;
    categoryId?: string | null;
  },
) {
  await assertWarehouseOwned(tx, input.companyId, input.warehouseId);
  if (input.categoryId) {
    const [category] = await tx
      .select({ id: categories.id })
      .from(categories)
      .where(
        and(eq(categories.companyId, input.companyId), eq(categories.id, input.categoryId)),
      )
      .limit(1);
    if (!category) throw new AppError("VALIDATION", "Kategori cakupan hitung tidak ditemukan.");
  }

  const [session] = await tx
    .insert(opnameCountSessions)
    .values({
      companyId: input.companyId,
      warehouseId: input.warehouseId,
      categoryId: input.categoryId ?? null,
      userId: input.userId,
      status: "open",
    })
    .returning({ id: opnameCountSessions.id, startedAt: opnameCountSessions.startedAt });

  await tx.execute(sql`
    insert into ${opnameCountSnapshot} (company_id, session_id, product_id, system_qty)
    select ${input.companyId}, ${session.id}, p.id, coalesce(s.qty, 0)
    from ${products} p
    left join stock_on_hand s
      on s.company_id = p.company_id
      and s.product_id = p.id
      and s.warehouse_id = ${input.warehouseId}
    where p.company_id = ${input.companyId}
      and p.is_active = true
      and p.track_stock = true
      ${input.categoryId ? sql`and p.category_id = ${input.categoryId}` : sql``}
  `);

  return { id: session.id, startedAt: session.startedAt };
}

/**
 * Movement gudang untuk produk yang dihitung setelah hitung dimulai.
 * Inilah exception report cutoff: operator melihat apa yang berubah
 * selama hitung dan memutuskan sadar, tanpa memblokir transaksi.
 */
export async function listOpnameCountMovements(
  tx: Tx,
  input: {
    companyId: string;
    warehouseId: string;
    startedAt: Date;
    productIds: string[];
  },
): Promise<OpnameCountMovement[]> {
  if (input.productIds.length === 0) return [];
  const rows = await tx
    .select({
      id: stockMovements.id,
      productId: stockMovements.productId,
      productName: products.name,
      qty: stockMovements.qty,
      type: stockMovements.movementType,
      referenceNumber: stockMovements.referenceNumber,
      date: stockMovements.date,
    })
    .from(stockMovements)
    .innerJoin(
      products,
      and(
        eq(products.companyId, input.companyId),
        eq(products.id, stockMovements.productId),
      ),
    )
    .where(
      and(
        eq(stockMovements.companyId, input.companyId),
        eq(stockMovements.warehouseId, input.warehouseId),
        inArray(stockMovements.productId, input.productIds),
        gt(stockMovements.createdAt, input.startedAt),
      ),
    )
    .orderBy(asc(stockMovements.createdAt));
  return rows;
}

/** Snapshot system qty untuk produk yang sedang ditinjau di UI. */
export async function listOpnameCountSnapshotForProducts(
  tx: Tx,
  input: { companyId: string; sessionId: string; productIds: string[] },
) {
  if (input.productIds.length === 0) return [];
  return tx
    .select({
      productId: opnameCountSnapshot.productId,
      systemQty: opnameCountSnapshot.systemQty,
    })
    .from(opnameCountSnapshot)
    .where(
      and(
        eq(opnameCountSnapshot.companyId, input.companyId),
        eq(opnameCountSnapshot.sessionId, input.sessionId),
        inArray(opnameCountSnapshot.productId, input.productIds),
      ),
    );
}

/** Pilihan editor alasan/ambang tidak butuh helper lain di sini. */
export async function listOpnameCountMovementsForSession(
  tx: Tx,
  input: { companyId: string; sessionId: string; productIds: string[] },
) {
  const [session] = await tx
    .select({
      warehouseId: opnameCountSessions.warehouseId,
      startedAt: opnameCountSessions.startedAt,
    })
    .from(opnameCountSessions)
    .where(
      and(
        eq(opnameCountSessions.companyId, input.companyId),
        eq(opnameCountSessions.id, input.sessionId),
      ),
    )
    .limit(1);
  if (!session) throw new AppError("NOT_FOUND", "Sesi hitung opname tidak ditemukan.");
  return listOpnameCountMovements(tx, {
    companyId: input.companyId,
    warehouseId: session.warehouseId,
    startedAt: session.startedAt,
    productIds: input.productIds,
  });
}

/**
 * GUD-02: periksa apakah stok produk pada snapshot opname berubah sejak
 * dokumen dibuat. Bila `reconcileDrift` aktif, kembalikan jumlah produk
 * yang bergerak agar approval tetap dapat menerapkan selisih di atas
 * mutasi terbaru (POS/penerimaan yang berjalan saat toko buka).
 */
export async function checkOpnameSnapshotDrift(
  tx: Tx,
  input: {
    companyId: string;
    documentId: string;
    documentNumber: string;
    warehouseId: string;
    countSnapshot: OpnameCountSnapshotRow[] | null;
    reconcileDrift?: boolean;
  },
): Promise<number> {
  const snapshot: OpnameCountSnapshotRow[] =
    input.countSnapshot ??
    (await tx
      .select({
        productId: stockDocumentLines.productId,
        countedQty: stockDocumentLines.qtyInput,
        systemQty: stockDocumentLines.systemQty,
      })
      .from(stockDocumentLines)
      .where(
        and(
          eq(stockDocumentLines.companyId, input.companyId),
          eq(stockDocumentLines.documentId, input.documentId),
        ),
      )
      .then((rows) =>
        rows
          .filter((row) => row.systemQty !== null)
          .map((row) => ({
            productId: row.productId,
            countedQty: row.countedQty,
            systemQty: row.systemQty as string,
            systemSource: "current" as const,
            reason: null,
            components: null,
          })),
      ));
  const productIds = snapshot.map((row) => row.productId);
  if (productIds.length === 0) return 0;
  const current = await lockStockQtyBatch(
    tx,
    input.companyId,
    input.warehouseId,
    productIds,
  );
  const drifted = snapshot.filter((row) => {
    const now = current.get(row.productId) ?? d(0);
    return !now.eq(d(row.systemQty));
  });
  if (drifted.length > 0 && !input.reconcileDrift) {
    throw new AppError(
      "CONFLICT",
      `Stok berubah setelah hitung opname ${input.documentNumber} dimulai (${drifted.length} produk). ` +
        "Hitung ulang atau tolak dokumen ini; memposting delta lama akan membuat stok fisik dan sistem berbeda.",
      { products: drifted.slice(0, 5).map((row) => row.productId), count: drifted.length },
    );
  }
  return drifted.length;
}
