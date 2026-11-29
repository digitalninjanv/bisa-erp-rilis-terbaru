import { describe, expect, it } from "vitest";
import {
  companySettings,
  products,
  purchaseRequests,
  stockBatches,
  stockDocuments,
  stockOnHand,
  warehouses,
} from "@/db/schema";
import { getOperationQueue } from "@/server/inventory";
import { todayISO } from "@/lib/format";
import { makeRollbackTransaction } from "../helpers/rollback-transaction";

// Kartu agregat Mode Operasi: angka harus berasal dari data nyata —
// stok menipis, batch kedaluwarsa/mendekati (jendela pengaturan), dan
// persetujuan tertunda. Perusahaan fixture baru dibuat di dalam
// transaksi rollback agar hitungannya eksak.

const COMPANY = crypto.randomUUID();
const rollbackTransaction = makeRollbackTransaction(COMPANY);

function dateOffset(days: number): string {
  const date = new Date(`${todayISO()}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

describe("kartu agregat antrean operasi gudang", () => {
  it("menghitung stok menipis, batch, dan persetujuan lalu menghilangkan yang nol", async () => {
    await rollbackTransaction(async (tx) => {
      await tx.insert(companySettings).values({
        companyId: COMPANY,
        legalName: "Uji Operasi Gudang",
        taxRate: "0",
        taxEnabled: false,
        expiryWarningDays: 30,
      });
      const [warehouse] = await tx
        .insert(warehouses)
        .values({
          companyId: COMPANY,
          code: "GD-OPS",
          name: "Gudang Operasi",
          type: "warehouse",
          isDefault: true,
        })
        .returning({ id: warehouses.id });
      const [product] = await tx
        .insert(products)
        .values({
          companyId: COMPANY,
          sku: "SKU-OPS-1",
          name: "Produk Menipis",
          minStock: "10",
          costPrice: "1000",
          salePrice: "2000",
        })
        .returning({ id: products.id });
      await tx.insert(stockOnHand).values({
        companyId: COMPANY,
        warehouseId: warehouse.id,
        productId: product.id,
        qty: "2",
      });
      await tx.insert(stockBatches).values([
        {
          companyId: COMPANY,
          productId: product.id,
          warehouseId: warehouse.id,
          batchNumber: "ED-LEWAT",
          expiryDate: dateOffset(-1),
          qty: "1",
        },
        {
          companyId: COMPANY,
          productId: product.id,
          warehouseId: warehouse.id,
          batchNumber: "ED-DEKAT",
          expiryDate: dateOffset(5),
          qty: "1",
        },
        {
          companyId: COMPANY,
          productId: product.id,
          warehouseId: warehouse.id,
          batchNumber: "ED-JAUH",
          expiryDate: dateOffset(90),
          qty: "1",
        },
      ]);
      await tx.insert(stockDocuments).values([
        {
          companyId: COMPANY,
          type: "adjustment",
          number: "ADJ-OPS-PENDING",
          date: todayISO(),
          warehouseId: warehouse.id,
          status: "pending",
        },
        {
          companyId: COMPANY,
          type: "opname",
          number: "OPN-OPS-PENDING",
          date: todayISO(),
          warehouseId: warehouse.id,
          status: "pending",
        },
      ]);
      await tx.insert(purchaseRequests).values({
        companyId: COMPANY,
        number: "PR-OPS-1",
        date: todayISO(),
        status: "submitted",
        totalEstimate: "50000",
      });

      const queue = await getOperationQueue(tx, COMPANY, "user-ops");

      expect(queue.myTasks).toEqual([]);
      expect(queue.queue.map((card) => card.kind)).toEqual([
        "low_stock",
        "expiry",
        "approval",
      ]);

      const lowStock = queue.queue.find((card) => card.kind === "low_stock");
      expect(lowStock?.href).toBe("/app/gudang/produk?lowStock=1");
      expect(lowStock?.detail).toContain("1 produk");

      const expiry = queue.queue.find((card) => card.kind === "expiry");
      expect(expiry?.href).toBe("/app/gudang#kedaluwarsa");
      expect(expiry?.detail).toContain("1 batch sudah kedaluwarsa");
      expect(expiry?.detail).toContain("1 mendekati");

      const approval = queue.queue.find((card) => card.kind === "approval");
      expect(approval?.href).toBe("/app/gudang/persetujuan");
      expect(approval?.detail).toContain("1 penyesuaian");
      expect(approval?.detail).toContain("1 opname");
      expect(approval?.detail).toContain("1 permintaan pembelian");
    });
  });

  it("perusahaan tanpa data tidak menampilkan kartu agregat", async () => {
    await rollbackTransaction(async (tx) => {
      await tx.insert(companySettings).values({
        companyId: COMPANY,
        legalName: "Uji Operasi Kosong",
        taxRate: "0",
        taxEnabled: false,
      });
      const queue = await getOperationQueue(tx, COMPANY, "user-ops");
      expect(queue.myTasks).toEqual([]);
      expect(queue.queue).toEqual([]);
    });
  });
});
