// F-29 (Batch 1 Gudang): diagnostik integritas stok.
//
// `stock_on_hand` adalah cache yang ditulis aplikasi; sumber kebenaran
// kuantitas adalah ledger `stock_movements`. Fungsi baca ini hanya
// MEMBANDINGKAN keduanya (plus Σ batch untuk produk track-batch) dan
// mengembalikan baris yang berselisih — tidak ada repair otomatis.

import { sql } from "drizzle-orm";
import type { Tx } from "@/db";

export type StockIntegrityRow = {
  productId: string;
  sku: string;
  productName: string;
  warehouseId: string;
  warehouseName: string | null;
  /** Σ stock_on_hand untuk produk+gudang. */
  onHandQty: string;
  /** Σ stock_movements untuk produk+gudang. */
  ledgerQty: string;
  /** on-hand − ledger; ≠ 0 berarti cache menyimpang. */
  qtyDifference: string;
  /** Σ stock_batches; hanya diisi untuk produk track-batch. */
  batchQty: string | null;
  /** on-hand − batch; hanya diisi untuk produk track-batch. */
  batchDifference: string | null;
};

type StockIntegrityRawRow = {
  product_id: string;
  sku: string;
  product_name: string;
  warehouse_id: string;
  warehouse_name: string | null;
  on_hand_qty: string;
  ledger_qty: string;
  qty_difference: string;
  batch_qty: string | null;
  batch_difference: string | null;
  total_count: string;
};

/**
 * Baris drift stok per produk × gudang, terpaginasi.
 *
 * Himpunan kunci = UNION produk/gudang yang muncul di on-hand, ledger,
 * dan batch, sehingga kasus "on-hand tanpa movement", "movement tanpa
 * on-hand", dan "batch tanpa on-hand" semuanya ikut terdeteksi. Baris
 * tanpa selisih tidak pernah dikembalikan.
 */
export async function getStockIntegrity(
  tx: Tx,
  companyId: string,
  opts: { warehouseId?: string; q?: string; page?: number; pageSize?: number } = {},
) {
  const page = Math.max(1, opts.page ?? 1);
  const pageSize = Math.min(200, Math.max(1, opts.pageSize ?? 50));
  const offset = (page - 1) * pageSize;
  const q = opts.q?.trim();
  const warehouseId = opts.warehouseId;

  const onHandWarehouse = warehouseId ? sql`and soh.warehouse_id = ${warehouseId}` : sql``;
  const ledgerWarehouse = warehouseId ? sql`and sm.warehouse_id = ${warehouseId}` : sql``;
  const batchWarehouse = warehouseId ? sql`and sb.warehouse_id = ${warehouseId}` : sql``;
  const search = q
    ? sql`and (
        p.name ilike ${`%${q}%`}
        or p.sku ilike ${`%${q}%`}
        or w.name ilike ${`%${q}%`}
      )`
    : sql``;

  const result = await tx.execute(sql`
    with on_hand as (
      select soh.product_id, soh.warehouse_id, sum(soh.qty) as qty
      from stock_on_hand soh
      where soh.company_id = ${companyId} ${onHandWarehouse}
      group by soh.product_id, soh.warehouse_id
    ),
    ledger as (
      select sm.product_id, sm.warehouse_id, sum(sm.qty) as qty
      from stock_movements sm
      where sm.company_id = ${companyId} ${ledgerWarehouse}
      group by sm.product_id, sm.warehouse_id
    ),
    batch as (
      select sb.product_id, sb.warehouse_id, sum(sb.qty) as qty
      from stock_batches sb
      where sb.company_id = ${companyId} ${batchWarehouse}
      group by sb.product_id, sb.warehouse_id
    ),
    keys as (
      select product_id, warehouse_id from on_hand
      union
      select product_id, warehouse_id from ledger
      union
      select product_id, warehouse_id from batch
    ),
    compared as (
      select
        k.product_id,
        k.warehouse_id,
        coalesce(oh.qty, 0) as on_hand_qty,
        coalesce(l.qty, 0) as ledger_qty,
        coalesce(oh.qty, 0) - coalesce(l.qty, 0) as qty_difference,
        case when p.track_batch then coalesce(b.qty, 0) end as batch_qty,
        case when p.track_batch then coalesce(oh.qty, 0) - coalesce(b.qty, 0) end as batch_difference
      from keys k
      inner join products p
        on p.company_id = ${companyId} and p.id = k.product_id
      left join on_hand oh
        on oh.product_id = k.product_id and oh.warehouse_id = k.warehouse_id
      left join ledger l
        on l.product_id = k.product_id and l.warehouse_id = k.warehouse_id
      left join batch b
        on b.product_id = k.product_id and b.warehouse_id = k.warehouse_id
      where
        coalesce(oh.qty, 0) <> coalesce(l.qty, 0)
        or (p.track_batch and coalesce(oh.qty, 0) <> coalesce(b.qty, 0))
    )
    select
      c.product_id,
      p.sku,
      p.name as product_name,
      c.warehouse_id,
      w.name as warehouse_name,
      c.on_hand_qty,
      c.ledger_qty,
      c.qty_difference,
      c.batch_qty,
      c.batch_difference,
      count(*) over () as total_count
    from compared c
    inner join products p
      on p.company_id = ${companyId} and p.id = c.product_id
    left join warehouses w
      on w.company_id = ${companyId} and w.id = c.warehouse_id
    where true ${search}
    order by p.name asc, w.name asc, c.product_id asc, c.warehouse_id asc
    limit ${pageSize} offset ${offset}
  `);

  const rows = result as unknown as StockIntegrityRawRow[];
  let total = Number(rows[0]?.total_count ?? 0);
  // Window count hilang saat offset melewati akhir hasil. Ambil total
  // dari halaman pertama agar UI tidak salah menyimpulkan "stok
  // konsisten" hanya karena halaman terakhir kosong.
  if (rows.length === 0 && page > 1) {
    const first = await getStockIntegrity(tx, companyId, {
      ...opts,
      page: 1,
      pageSize: 1,
    });
    total = first.total;
  }
  return {
    items: rows.map(
      (row): StockIntegrityRow => ({
        productId: row.product_id,
        sku: row.sku,
        productName: row.product_name,
        warehouseId: row.warehouse_id,
        warehouseName: row.warehouse_name,
        onHandQty: row.on_hand_qty,
        ledgerQty: row.ledger_qty,
        qtyDifference: row.qty_difference,
        batchQty: row.batch_qty,
        batchDifference: row.batch_difference,
      }),
    ),
    total,
    page,
    pageSize,
  };
}
