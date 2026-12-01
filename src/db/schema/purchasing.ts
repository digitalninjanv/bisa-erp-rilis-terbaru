/**
 * Skema domain: pesanan pembelian (PO) dan barisnya.
 *
 * Dipisah dari inventory.ts agar berkas persediaan tetap di bawah plafon
 * ratchet arsitektur. Impor publik tetap lewat barrel "@/db/schema".
 */
import { sql } from "drizzle-orm";
import {
  date,
  foreignKey,
  index,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { productPackagings, products, suppliers } from "./catalog";

/**
 * Purchase order (G7/D-6). A commitment document, not a stock/accounting
 * document: it moves nothing by itself. Receipts may link to an open order
 * of the same supplier; posting a receipt grows `receivedQty` per line and
 * the order status is derived from the lines (sent → partial → received).
 * Cancellation is only possible before any receipt exists.
 */
export const purchaseOrders = pgTable(
  "purchase_orders",
  {
    id: uuid("id").primaryKey().default(sql`uuidv7()`),
    companyId: text("company_id").notNull(),
    number: text("number").notNull(),
    supplierId: uuid("supplier_id").notNull(),
    date: date("date").notNull(),
    expectedDate: date("expected_date"),
    // draft | sent | partial | received | cancelled
    status: text("status").notNull().default("draft"),
    total: numeric("total", { precision: 19, scale: 4 }).notNull().default("0"),
    notes: text("notes"),
    createdBy: text("created_by"),
    // GUD-04: jejak maker-checker PO di atas ambang. approvedBy diisi
    // pengguna selain pembuat; nilainya dipertahankan sebagai bukti
    // persetujuan bahkan bila ambang diubah kemudian.
    approvedBy: text("approved_by"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    // Alasan penolakan / catatan keputusan approval PO.
    approvalNote: text("approval_note"),
    postedAt: timestamp("posted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "purchase_orders_company_supplier_fk",
      columns: [t.companyId, t.supplierId],
      foreignColumns: [suppliers.companyId, suppliers.id],
    }),
    uniqueIndex("purchase_orders_company_number_uq").on(t.companyId, t.number),
    uniqueIndex("purchase_orders_company_id_id_uq").on(t.companyId, t.id),
    index("purchase_orders_company_supplier_idx").on(t.companyId, t.supplierId, t.status),
    index("purchase_orders_company_date_idx").on(t.companyId, t.date),
  ],
);

export const purchaseOrderLines = pgTable(
  "purchase_order_lines",
  {
    id: uuid("id").primaryKey().default(sql`uuidv7()`),
    companyId: text("company_id").notNull(),
    orderId: uuid("order_id").notNull(),
    productId: uuid("product_id").notNull(),
    // SIM-2 S7 (REM-02): name/SKU snapshot frozen at creation, like
    // sale_lines — renaming the master must not rewrite history.
    productName: text("product_name"),
    productSku: text("product_sku"),
    qty: numeric("qty", { precision: 19, scale: 4 }).notNull(),
    unitCost: numeric("unit_cost", { precision: 19, scale: 4 }).notNull(),
    receivedQty: numeric("received_qty", { precision: 19, scale: 4 }).notNull().default("0"),
    lineTotal: numeric("line_total", { precision: 19, scale: 4 }).notNull(),
    // Program Satuan Kemasan S2: cuplikan kemasan baris. packagingId
    // null = satuan dasar; qtyInput = qty sebagaimana dimasukkan
    // ("10" untuk 10 Dus); isiSnapshot = faktor cuplikan saat baris
    // dibuat. `qty`/`unitCost` di atas SELALU satuan dasar
    // (qty = qtyInput × isiSnapshot, unitCost = harga kemasan ÷ isi)
    // — ledger, AVCO & pencocokan tiga arah hanya membaca qty dasar.
    packagingId: uuid("packaging_id"),
    qtyInput: numeric("qty_input", { precision: 19, scale: 4 }).notNull(),
    isiSnapshot: numeric("isi_snapshot", { precision: 19, scale: 4 }).notNull().default("1"),
  },
  (t) => [
    foreignKey({
      name: "purchase_order_lines_company_order_fk",
      columns: [t.companyId, t.orderId],
      foreignColumns: [purchaseOrders.companyId, purchaseOrders.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "purchase_order_lines_company_product_fk",
      columns: [t.companyId, t.productId],
      foreignColumns: [products.companyId, products.id],
    }),
    foreignKey({
      name: "purchase_order_lines_company_packaging_fk",
      columns: [t.companyId, t.packagingId],
      foreignColumns: [productPackagings.companyId, productPackagings.id],
    }),
    index("purchase_order_lines_order_idx").on(t.orderId),
  ],
);
