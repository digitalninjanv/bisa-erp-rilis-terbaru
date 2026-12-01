/**
 * Rekomendasi pembelian (D-6): definisi stok menipis kanonik (D-4)
 * diterapkan pada stok efektif (on-hand + sisa PO terbuka) agar barang
 * yang sudah dipesan tidak dipesan dua kali. Dipisah dari
 * server/purchasing.ts untuk menjaga ratchet ukuran berkas.
 */
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { Tx } from "@/db";
import {
  products,
  purchaseOrderLines,
  purchaseOrders,
  stockOnHand,
  suppliers,
} from "@/db/schema";
import { d, toDb } from "@/lib/money";
import { suggestedPackagingLabel } from "@/lib/packaging";
import { listPackagingsForProducts } from "@/server/catalog";

export type PurchaseRecommendation = {
  productId: string;
  sku: string;
  name: string;
  totalStock: string;
  onOrderQty: string;
  minStock: string;
  suggestedQty: string;
  /** S6: petunjuk "≈ X Dus" dari kemasan bawaan beli (display-only). */
  suggestedPackaging: string | null;
  /** null bila pemanggil tidak memegang izin inventory.cost. */
  costPrice: string | null;
  supplierId: string | null;
  supplierName: string | null;
};

export async function listPurchaseRecommendations(
  tx: Tx,
  companyId: string,
  options: { includeCost?: boolean } = {},
): Promise<PurchaseRecommendation[]> {
  const [rows, openPoRows] = await Promise.all([
    tx
      .select({
        productId: products.id,
        sku: products.sku,
        name: products.name,
        minStock: products.minStock,
        costPrice: products.costPrice,
        supplierId: products.supplierId,
        supplierName: suppliers.name,
        totalStock: sql<string>`coalesce(sum(${stockOnHand.qty}), 0)`,
      })
      .from(products)
      .leftJoin(stockOnHand, eq(stockOnHand.productId, products.id))
      .leftJoin(suppliers, eq(products.supplierId, suppliers.id))
      .where(
        and(
          eq(products.companyId, companyId),
          eq(products.isActive, true),
          eq(products.trackStock, true),
        ),
      )
      .groupBy(
        products.id,
        products.sku,
        products.name,
        products.minStock,
        products.costPrice,
        products.supplierId,
        suppliers.name,
      )
      .orderBy(asc(products.name)),
    tx
      .select({
        productId: purchaseOrderLines.productId,
        pendingQty: sql<string>`coalesce(sum(greatest(0, ${purchaseOrderLines.qty} - ${purchaseOrderLines.receivedQty})), 0)`,
      })
      .from(purchaseOrderLines)
      .innerJoin(purchaseOrders, eq(purchaseOrderLines.orderId, purchaseOrders.id))
      .where(
        and(
          eq(purchaseOrders.companyId, companyId),
          inArray(purchaseOrders.status, ["draft", "sent", "partial"]),
        ),
      )
      .groupBy(purchaseOrderLines.productId),
  ]);

  const onOrderByProduct = new Map(openPoRows.map((row) => [row.productId, d(row.pendingQty)]));
  const recommendations: PurchaseRecommendation[] = [];
  for (const row of rows) {
    const totalStock = d(row.totalStock);
    const onOrderQty = onOrderByProduct.get(row.productId) ?? d(0);
    const effectiveStock = totalStock.plus(onOrderQty);
    const minStock = d(row.minStock);
    if (!effectiveStock.lte(minStock)) continue;
    const suggested = d(2).mul(minStock).minus(effectiveStock);
    if (!suggested.gt(0)) continue;
    recommendations.push({
      productId: row.productId,
      sku: row.sku,
      name: row.name,
      totalStock: toDb(totalStock),
      onOrderQty: toDb(onOrderQty),
      minStock: toDb(minStock),
      suggestedQty: toDb(suggested),
      suggestedPackaging: null,
      costPrice: options.includeCost === false ? null : row.costPrice,
      supplierId: row.supplierId,
      supplierName: row.supplierName,
    });
  }
  // S6: hanya kemasan AKTIF bertanda bawaan beli yang dipakai.
  if (recommendations.length > 0) {
    const packagings = await listPackagingsForProducts(
      tx,
      companyId,
      recommendations.map((row) => row.productId),
    );
    for (const row of recommendations) {
      const def = (packagings.get(row.productId) ?? []).find(
        (pack) => pack.isActive && pack.isDefaultPurchase,
      );
      row.suggestedPackaging = suggestedPackagingLabel(row.suggestedQty, def ?? null);
    }
  }
  return recommendations;
}
