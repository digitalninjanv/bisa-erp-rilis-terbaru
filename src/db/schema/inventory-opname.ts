/**
 * Skema domain: tugas & sesi hitung opname (gudang).
 * Dipisah dari inventory.ts agar berkas stok utama tetap di bawah plafon
 * ratchet ukuran berkas; impor publik tetap lewat "@/db/schema".
 */
import { sql } from "drizzle-orm";
import {
  date,
  index,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { categories, products } from "./catalog";
import { stockDocuments } from "./inventory";
import { warehouses } from "./platform";

/**
 * A-24 T3 (pola G3): tugas opname — lapisan penugasan DI ATAS domain
 * opname yang sudah ada, bukan status dokumen baru. Opname tetap
 * dibuat & terposting lewat createOpname seperti sebelumnya; tabel
 * ini hanya mencatat siapa ditugasi menghitung gudang/kategori apa,
 * dan tugas berstatus `open` selesai otomatis saat yang ditugasi
 * memposting opname untuk gudang tugasnya (atau ditandai selesai /
 * dibatalkan manual). Tidak ada baris stok/jurnal yang bergantung
 * pada tabel ini.
 */
export const opnameTasks = pgTable(
  "opname_tasks",
  {
    id: uuid("id").primaryKey().default(sql`uuidv7()`),
    companyId: text("company_id").notNull(),
    warehouseId: uuid("warehouse_id")
      .notNull()
      .references(() => warehouses.id),
    categoryId: uuid("category_id").references(() => categories.id),
    /** Pengguna (member perusahaan) yang ditugasi menghitung. */
    assigneeId: text("assignee_id").notNull(),
    dueDate: date("due_date"),
    status: text("status").notNull().default("open"), // open | done | cancelled
    /** Dokumen opname yang menyelesaikan tugas (terisi saat selesai). */
    documentId: uuid("document_id").references(() => stockDocuments.id),
    notes: text("notes"),
    createdBy: text("created_by"),
    completedBy: text("completed_by"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("opname_tasks_company_status_idx").on(t.companyId, t.status),
    index("opname_tasks_company_assignee_idx").on(t.companyId, t.assigneeId, t.status),
  ],
);
/**
 * Batch 1 Gudang (F-01): sesi hitung opname dengan snapshot stok sistem.
 * Snapshot diambil SEKALI saat hitung dimulai; selisih dihitung terhadap
 * snapshot itu, bukan stok saat posting, sehingga movement yang terjadi
 * setelah hitung tetap ada dan hanya dilaporkan sebagai pengecualian.
 * Bukan hard freeze: penjualan/penerimaan tidak pernah diblokir.
 */
export const opnameCountSessions = pgTable(
  "opname_count_sessions",
  {
    id: uuid("id").primaryKey().default(sql`uuidv7()`),
    companyId: text("company_id").notNull(),
    warehouseId: uuid("warehouse_id")
      .notNull()
      .references(() => warehouses.id),
    categoryId: uuid("category_id").references(() => categories.id),
    userId: text("user_id").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    documentId: uuid("document_id").references(() => stockDocuments.id),
    // open | used | abandoned
    status: text("status").notNull().default("open"),
  },
  (t) => [
    index("opname_count_sessions_company_status_idx").on(t.companyId, t.status),
    index("opname_count_sessions_company_warehouse_idx").on(t.companyId, t.warehouseId),
  ],
);
/** Snapshot stok sistem per produk pada saat sesi hitung dimulai. */
export const opnameCountSnapshot = pgTable(
  "opname_count_snapshot",
  {
    companyId: text("company_id").notNull(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => opnameCountSessions.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id),
    systemQty: numeric("system_qty", { precision: 19, scale: 4 }).notNull().default("0"),
  },
  (t) => [
    primaryKey({ columns: [t.sessionId, t.productId] }),
    index("opname_count_snapshot_company_product_idx").on(t.companyId, t.productId),
  ],
);
