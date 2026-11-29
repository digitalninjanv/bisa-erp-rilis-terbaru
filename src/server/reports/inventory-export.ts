// F-30 (Batch 1 Gudang): pembacaan keyset untuk ekspor CSV gudang.
//
// Route ekspor memuat satu halaman keyset per transaksi tenant dan
// men-stream hasilnya, sehingga tidak pernah menarik seluruh baris ke
// memori sekaligus. Urutan & filter mengikuti daftar halaman asal.

import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  ilike,
  lt,
  lte,
  or,
  sql,
} from "drizzle-orm";
import type { Tx } from "@/db";
import {
  products,
  purchaseOrders,
  stockMovements,
  stockReceipts,
  suppliers,
  warehouses,
} from "@/db/schema";
import { POSTED_RETURN_STATUSES } from "@/lib/supplier-return-status";

// Timestamp cursor disimpan sebagai string mikrodetik (to_char), bukan
// JS Date: driver hanya membawa milidetik, sehingga grup movement dalam
// satu transaksi (created_at sama) bisa terlewat/terduplikasi di batas
// halaman. String ini dibandingkan sebagai timestamptz di SQL.
export type MovementExportCursor = { createdAt: string; id: string };
export type PurchaseOrderExportCursor = { createdAt: string; id: string };
export type ReceiptExportCursor = { createdAt: string; id: string };
export type StockCardExportCursor = { date: string; createdAt: string; id: string };

function takePage<T>(rows: T[], pageSize: number) {
  const hasMore = rows.length > pageSize;
  const pageRows = hasMore ? rows.slice(0, pageSize) : rows;
  return { pageRows, hasMore, last: pageRows.at(-1) };
}

/** Pergerakan stok, urutan terbaru dulu — filter sama dengan listMovements. */
export async function listMovementExportPage(
  tx: Tx,
  input: {
    companyId: string;
    productId?: string;
    warehouseId?: string;
    type?: string;
    q?: string;
    from?: string;
    to?: string;
  },
  cursor?: MovementExportCursor | null,
  limit = 500,
) {
  const pageSize = Math.min(Math.max(Math.trunc(limit), 1), 1_000);
  const conditions = [eq(stockMovements.companyId, input.companyId)];
  if (input.productId) conditions.push(eq(stockMovements.productId, input.productId));
  if (input.warehouseId) conditions.push(eq(stockMovements.warehouseId, input.warehouseId));
  if (input.type) conditions.push(eq(stockMovements.movementType, input.type));
  if (input.from) conditions.push(gte(stockMovements.date, input.from));
  if (input.to) conditions.push(lte(stockMovements.date, input.to));
  const q = input.q?.trim();
  if (q) {
    conditions.push(
      or(
        ilike(products.name, `%${q}%`),
        ilike(products.sku, `%${q}%`),
        ilike(stockMovements.referenceNumber, `%${q}%`),
      )!,
    );
  }
  if (cursor) {
    conditions.push(
      or(
        sql`${stockMovements.createdAt} < ${cursor.createdAt}::timestamptz`,
        and(
          sql`${stockMovements.createdAt} = ${cursor.createdAt}::timestamptz`,
          lt(stockMovements.id, cursor.id),
        ),
      )!,
    );
  }

  const rows = await tx
    .select({
      id: stockMovements.id,
      createdAt: stockMovements.createdAt,
      cursorCreatedAt: sql<string>`to_char(${stockMovements.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
      date: stockMovements.date,
      productName: products.name,
      sku: products.sku,
      warehouseName: warehouses.name,
      movementType: stockMovements.movementType,
      qty: stockMovements.qty,
      unitCost: stockMovements.unitCost,
      referenceNumber: stockMovements.referenceNumber,
      reason: stockMovements.reason,
    })
    .from(stockMovements)
    .leftJoin(products, eq(stockMovements.productId, products.id))
    .leftJoin(warehouses, eq(stockMovements.warehouseId, warehouses.id))
    .where(and(...conditions))
    .orderBy(desc(stockMovements.createdAt), desc(stockMovements.id))
    .limit(pageSize + 1);

  const { pageRows, last } = takePage(rows, pageSize);
  return {
    rows: pageRows,
    nextCursor: last && pageRows.length > 0 && rows.length > pageSize
      ? { createdAt: last.cursorCreatedAt, id: last.id }
      : null,
  };
}

/** Pesanan pembelian, urutan terbaru dulu — filter sama dengan daftar PO. */
export async function listPurchaseOrderExportPage(
  tx: Tx,
  input: {
    companyId: string;
    q?: string;
    status?: string;
    supplierId?: string;
    from?: string;
    to?: string;
  },
  cursor?: PurchaseOrderExportCursor | null,
  limit = 500,
) {
  const pageSize = Math.min(Math.max(Math.trunc(limit), 1), 1_000);
  const q = input.q?.trim();
  const conditions = [
    eq(purchaseOrders.companyId, input.companyId),
    input.status ? eq(purchaseOrders.status, input.status) : undefined,
    input.supplierId ? eq(purchaseOrders.supplierId, input.supplierId) : undefined,
    input.from ? gte(purchaseOrders.date, input.from) : undefined,
    input.to ? lte(purchaseOrders.date, input.to) : undefined,
    q
      ? or(ilike(purchaseOrders.number, `%${q}%`), ilike(suppliers.name, `%${q}%`))
      : undefined,
    cursor
      ? or(
          sql`${purchaseOrders.createdAt} < ${cursor.createdAt}::timestamptz`,
          and(
            sql`${purchaseOrders.createdAt} = ${cursor.createdAt}::timestamptz`,
            lt(purchaseOrders.id, cursor.id),
          ),
        )
      : undefined,
  ].filter((condition) => condition !== undefined);

  const rows = await tx
    .select({
      id: purchaseOrders.id,
      createdAt: purchaseOrders.createdAt,
      cursorCreatedAt: sql<string>`to_char(${purchaseOrders.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
      number: purchaseOrders.number,
      date: purchaseOrders.date,
      expectedDate: purchaseOrders.expectedDate,
      status: purchaseOrders.status,
      total: purchaseOrders.total,
      supplierName: suppliers.name,
      orderedQty: sql<string>`(select coalesce(sum(pol.qty), 0) from purchase_order_lines pol where pol.order_id = ${purchaseOrders.id})`,
      receivedQty: sql<string>`(select coalesce(sum(pol.received_qty), 0) from purchase_order_lines pol where pol.order_id = ${purchaseOrders.id})`,
    })
    .from(purchaseOrders)
    .leftJoin(suppliers, eq(purchaseOrders.supplierId, suppliers.id))
    .where(and(...conditions))
    .orderBy(desc(purchaseOrders.createdAt), desc(purchaseOrders.id))
    .limit(pageSize + 1);

  const { pageRows, last } = takePage(rows, pageSize);
  return {
    rows: pageRows,
    nextCursor: last && pageRows.length > 0 && rows.length > pageSize
      ? { createdAt: last.cursorCreatedAt, id: last.id }
      : null,
  };
}

/** Penerimaan barang, urutan terbaru dulu — filter sama dengan riwayat. */
export async function listReceiptExportPage(
  tx: Tx,
  input: {
    companyId: string;
    q?: string;
    from?: string;
    to?: string;
    supplierId?: string;
    warehouseId?: string;
    status?: string;
    source?: string;
    returnStatus?: string;
  },
  cursor?: ReceiptExportCursor | null,
  limit = 500,
) {
  const pageSize = Math.min(Math.max(Math.trunc(limit), 1), 1_000);
  const q = input.q?.trim();
  const postedSqlStatuses = sql.join(
    POSTED_RETURN_STATUSES.map((status) => sql`${status}`),
    sql`, `,
  );
  const conditions = [
    eq(stockReceipts.companyId, input.companyId),
    input.from ? gte(stockReceipts.date, input.from) : undefined,
    input.to ? lte(stockReceipts.date, input.to) : undefined,
    input.supplierId ? eq(stockReceipts.supplierId, input.supplierId) : undefined,
    input.warehouseId ? eq(stockReceipts.warehouseId, input.warehouseId) : undefined,
    input.status ? eq(stockReceipts.status, input.status) : undefined,
    input.source ? eq(stockReceipts.source, input.source) : undefined,
    input.returnStatus === "none"
      ? sql`NOT EXISTS (
          SELECT 1 FROM stock_receipt_lines srl
          INNER JOIN supplier_return_lines srel ON srel.receipt_line_id = srl.id
          INNER JOIN supplier_returns sret ON sret.id = srel.return_id
          WHERE srl.receipt_id = ${stockReceipts.id} AND sret.status != 'void'
        )`
      : input.returnStatus === "returned"
        ? sql`EXISTS (
            SELECT 1 FROM stock_receipt_lines srl
            INNER JOIN supplier_return_lines srel ON srel.receipt_line_id = srl.id
            INNER JOIN supplier_returns sret ON sret.id = srel.return_id
            WHERE srl.receipt_id = ${stockReceipts.id} AND sret.status in (${postedSqlStatuses})
          )`
        : input.returnStatus === "full"
          ? sql`(
              SELECT coalesce(sum(srl.qty), 0) FROM stock_receipt_lines srl WHERE srl.receipt_id = ${stockReceipts.id}
            ) > 0 AND (
              SELECT coalesce(sum(srel.qty), 0)
              FROM stock_receipt_lines srl
              INNER JOIN supplier_return_lines srel ON srel.receipt_line_id = srl.id
              INNER JOIN supplier_returns sret ON sret.id = srel.return_id
              WHERE srl.receipt_id = ${stockReceipts.id} AND sret.status in (${postedSqlStatuses})
            ) >= (
              SELECT coalesce(sum(srl.qty), 0) FROM stock_receipt_lines srl WHERE srl.receipt_id = ${stockReceipts.id}
            )`
          : input.returnStatus === "has_draft"
            ? sql`EXISTS (
                SELECT 1 FROM stock_receipt_lines srl
                INNER JOIN supplier_return_lines srel ON srel.receipt_line_id = srl.id
                INNER JOIN supplier_returns sret ON sret.id = srel.return_id
                WHERE srl.receipt_id = ${stockReceipts.id} AND sret.status = 'draft'
              )`
            : undefined,
    q
      ? or(
          ilike(stockReceipts.number, `%${q}%`),
          ilike(stockReceipts.supplierInvoiceNumber, `%${q}%`),
          ilike(suppliers.name, `%${q}%`),
        )
      : undefined,
    cursor
      ? or(
          sql`${stockReceipts.createdAt} < ${cursor.createdAt}::timestamptz`,
          and(
            sql`${stockReceipts.createdAt} = ${cursor.createdAt}::timestamptz`,
            lt(stockReceipts.id, cursor.id),
          ),
        )
      : undefined,
  ].filter((condition) => condition !== undefined);

  const rows = await tx
    .select({
      id: stockReceipts.id,
      createdAt: stockReceipts.createdAt,
      cursorCreatedAt: sql<string>`to_char(${stockReceipts.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
      number: stockReceipts.number,
      date: stockReceipts.date,
      supplierInvoiceNumber: stockReceipts.supplierInvoiceNumber,
      supplierName: suppliers.name,
      warehouseName: warehouses.name,
      source: stockReceipts.source,
      status: stockReceipts.status,
      total: stockReceipts.total,
      paidAmount: stockReceipts.paidAmount,
      paymentStatus: stockReceipts.paymentStatus,
    })
    .from(stockReceipts)
    .leftJoin(suppliers, eq(stockReceipts.supplierId, suppliers.id))
    .leftJoin(warehouses, eq(stockReceipts.warehouseId, warehouses.id))
    .where(and(...conditions))
    .orderBy(desc(stockReceipts.createdAt), desc(stockReceipts.id))
    .limit(pageSize + 1);

  const { pageRows, last } = takePage(rows, pageSize);
  return {
    rows: pageRows,
    nextCursor: last && pageRows.length > 0 && rows.length > pageSize
      ? { createdAt: last.cursorCreatedAt, id: last.id }
      : null,
  };
}

/**
 * Kartu stok satu produk+gudang untuk ekspor.
 *
 * Urutan memakai tanggal bisnis (`stockMovements.date`) lalu waktu
 * pencatatan, sehingga saldo berjalan konsisten dengan rentang tanggal
 * yang dipilih. Saldo awal = Σ qty sebelum `from`; halaman berikutnya
 * melanjutkan saldo yang dipegang pemanggil (cursor tidak menghitung
 * ulang saldo awal).
 */
export async function listStockCardExportPage(
  tx: Tx,
  companyId: string,
  productId: string,
  input: { warehouseId: string; from?: string; to?: string },
  cursor?: StockCardExportCursor | null,
  limit = 500,
) {
  const pageSize = Math.min(Math.max(Math.trunc(limit), 1), 1_000);
  const baseConditions = [
    eq(stockMovements.companyId, companyId),
    eq(stockMovements.productId, productId),
    eq(stockMovements.warehouseId, input.warehouseId),
    input.from ? gte(stockMovements.date, input.from) : undefined,
    input.to ? lte(stockMovements.date, input.to) : undefined,
  ].filter((condition) => condition !== undefined);
  const baseWhere = and(...baseConditions);

  const openingBalance = cursor
    ? null
    : (
        await tx
          .select({ total: sql<string>`coalesce(sum(${stockMovements.qty}), 0)` })
          .from(stockMovements)
          .where(
            and(
              eq(stockMovements.companyId, companyId),
              eq(stockMovements.productId, productId),
              eq(stockMovements.warehouseId, input.warehouseId),
              input.from ? lt(stockMovements.date, input.from) : undefined,
            ),
          )
      )[0]?.total ?? "0";

  const cursorCondition = cursor
    ? or(
        gt(stockMovements.date, cursor.date),
        and(
          eq(stockMovements.date, cursor.date),
          or(
            sql`${stockMovements.createdAt} > ${cursor.createdAt}::timestamptz`,
            and(
              sql`${stockMovements.createdAt} = ${cursor.createdAt}::timestamptz`,
              gt(stockMovements.id, cursor.id),
            ),
          ),
        ),
      )
    : undefined;

  const rows = await tx
    .select({
      id: stockMovements.id,
      date: stockMovements.date,
      createdAt: stockMovements.createdAt,
      cursorCreatedAt: sql<string>`to_char(${stockMovements.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
      movementType: stockMovements.movementType,
      qty: stockMovements.qty,
      unitCost: stockMovements.unitCost,
      referenceNumber: stockMovements.referenceNumber,
      reason: stockMovements.reason,
    })
    .from(stockMovements)
    .where(cursorCondition ? and(baseWhere, cursorCondition) : baseWhere)
    .orderBy(
      asc(stockMovements.date),
      asc(stockMovements.createdAt),
      asc(stockMovements.id),
    )
    .limit(pageSize + 1);

  const { pageRows, last } = takePage(rows, pageSize);
  return {
    rows: pageRows,
    openingBalance,
    nextCursor: last && pageRows.length > 0 && rows.length > pageSize
      ? { date: last.date, createdAt: last.cursorCreatedAt, id: last.id }
      : null,
  };
}
