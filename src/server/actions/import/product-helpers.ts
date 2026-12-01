/**
 * Helper master produk untuk fase batch impor: tulis status baris dan
 * resolusi kategori/satuan/pemasok (temukan-atau-buat). Dipisah agar
 * product-import.ts tetap di bawah plafon ukuran.
 */
import { and, eq } from "drizzle-orm";
import type { Tx } from "@/db";
import { categories, importRows, suppliers, units } from "@/db/schema";

type BatchMasterMaps = {
  categoryMap: Map<string, string>;
  unitMap: Map<string, string>;
  supplierMap: Map<string, string>;
  nextSupplierSeq: number;
};

export async function setRowResult(
  tx: Tx,
  rowId: string,
  result: { status: string; error: string | null; entityId?: string },
) {
  await tx
    .update(importRows)
    .set({ status: result.status, error: result.error, ...(result.entityId ? { entityId: result.entityId } : {}) })
    .where(eq(importRows.id, rowId));
}

export async function resolveCategoryId(
  tx: Tx,
  companyId: string,
  batch: BatchMasterMaps,
  categoryName: string,
): Promise<string | null> {
  const lookup = categoryName.toLowerCase();
  const known = batch.categoryMap.get(lookup);
  if (known) return known;
  const [created] = await tx
    .insert(categories)
    .values({ companyId, name: categoryName })
    .onConflictDoNothing()
    .returning({ id: categories.id });
  if (created) {
    batch.categoryMap.set(lookup, created.id);
    return created.id;
  }
  const [existing] = await tx
    .select({ id: categories.id })
    .from(categories)
    .where(and(eq(categories.companyId, companyId), eq(categories.name, categoryName)))
    .limit(1);
  const id = existing?.id ?? null;
  if (id) batch.categoryMap.set(lookup, id);
  return id;
}

export async function resolveUnitId(
  tx: Tx,
  companyId: string,
  batch: BatchMasterMaps,
  unitName: string,
): Promise<string | null> {
  const code = unitName.toUpperCase().slice(0, 20);
  const lookup = code.toLowerCase();
  const known = batch.unitMap.get(lookup);
  if (known) return known;
  const [created] = await tx
    .insert(units)
    .values({ companyId, code, name: unitName })
    .onConflictDoNothing()
    .returning({ id: units.id });
  if (created) {
    batch.unitMap.set(lookup, created.id);
    return created.id;
  }
  return null;
}

export async function resolveSupplierId(
  tx: Tx,
  companyId: string,
  batch: BatchMasterMaps,
  supplierName: string,
): Promise<string | null> {
  const lookup = supplierName.toLowerCase();
  const known = batch.supplierMap.get(lookup);
  if (known) return known;
  const code = `SUP-${String(batch.nextSupplierSeq).padStart(3, "0")}`;
  batch.nextSupplierSeq += 1;
  const [created] = await tx
    .insert(suppliers)
    .values({ companyId, code, name: supplierName })
    .onConflictDoNothing()
    .returning({ id: suppliers.id });
  if (created) {
    batch.supplierMap.set(lookup, created.id);
    return created.id;
  }
  return null;
}

