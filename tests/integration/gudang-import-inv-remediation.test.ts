import { describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import type { Tx } from "@/db";
import {
  companySettings,
  importJobs,
  importRows,
  products,
  stockMovements,
  stockOnHand,
  warehouses,
} from "@/db/schema";
import { createTransfer, receiveTransfer } from "@/server/inventory";
import { applyImportedStock } from "@/server/actions/import/apply-imported-stock";
import { prepareProductBatch, processProductBatch } from "@/server/actions/import/commit-phases";
import { mapProductRow, type MappedProduct } from "@/lib/import-parse";
import { d } from "@/lib/money";
import { todayISO } from "@/lib/format";
import { makeRollbackTransaction } from "../helpers/rollback-transaction";

// IMP-01..03 + INV-03 remediation: flag batch/seri dari produk tersimpan,
// mode set dengan sel kosong, harga file ≠ biaya buku, presence per
// field, dan recompute AVCO setelah selisih transfer.
const companyId = "01900000-0000-7000-8000-000000000001";
const userId = "01900000-0000-7000-8000-000000000010";
const date = todayISO();
const rollback = makeRollbackTransaction(companyId);

type ProductFlags = {
  trackStock?: boolean;
  trackBatch?: boolean;
  trackSerial?: boolean;
  costPrice?: string;
  salePrice?: string;
  minStock?: string;
  notes?: string | null;
  isActive?: boolean;
};

async function defaultWarehouse(tx: Tx) {
  const [row] = await tx
    .select()
    .from(warehouses)
    .where(and(eq(warehouses.companyId, companyId), eq(warehouses.isDefault, true)))
    .limit(1);
  expect(row).toBeDefined();
  return row;
}

async function makeProduct(tx: Tx, flags: ProductFlags = {}) {
  const [product] = await tx
    .insert(products)
    .values({
      companyId,
      sku: `IMP-INV-${crypto.randomUUID().slice(0, 8)}`,
      name: "Produk Uji Impor Remediasi",
      costPrice: flags.costPrice ?? "10000",
      salePrice: flags.salePrice ?? "15000",
      minStock: flags.minStock ?? "0",
      notes: flags.notes ?? null,
      isActive: flags.isActive ?? true,
      trackStock: flags.trackStock ?? true,
      trackBatch: flags.trackBatch ?? false,
      trackSerial: flags.trackSerial ?? false,
    })
    .returning();
  return product;
}

async function onHand(tx: Tx, warehouseId: string, productId: string) {
  const [row] = await tx
    .select({ qty: stockOnHand.qty })
    .from(stockOnHand)
    .where(
      and(
        eq(stockOnHand.companyId, companyId),
        eq(stockOnHand.warehouseId, warehouseId),
        eq(stockOnHand.productId, productId),
      ),
    );
  return d(row?.qty ?? 0);
}

async function ledgerValue(tx: Tx, productId: string) {
  const [row] = await tx
    .select({
      value: sql<string>`coalesce(sum(${stockMovements.qty} * ${stockMovements.unitCost}), 0)`,
      qty: sql<string>`coalesce(sum(${stockMovements.qty}), 0)`,
    })
    .from(stockMovements)
    .where(and(eq(stockMovements.companyId, companyId), eq(stockMovements.productId, productId)));
  return { value: d(row?.value ?? 0), qty: d(row?.qty ?? 0) };
}

async function runImport(
  tx: Tx,
  input: {
    warehouseId: string;
    mapping: Record<string, string>;
    data: Record<string, string>;
    updateExisting?: boolean;
    importStock?: boolean;
    stockMode?: "add" | "set";
  },
) {
  const [job] = await tx
    .insert(importJobs)
    .values({
      companyId,
      entity: "products",
      fileName: `remediasi-${crypto.randomUUID().slice(0, 6)}.csv`,
      status: "preview",
      totalRows: 1,
      mapping: input.mapping,
      createdBy: userId,
    })
    .returning();
  const rows = await tx
    .insert(importRows)
    .values({
      companyId,
      jobId: job.id,
      rowNumber: 1,
      status: "pending",
      data: input.data,
    })
    .returning();
  const batch = await prepareProductBatch(tx, { companyId, rows, mapping: input.mapping });
  const result = await processProductBatch(tx, {
    companyId,
    userId,
    job,
    warehouseId: input.warehouseId,
    batch,
    data: {
      jobId: job.id,
      mapping: input.mapping,
      limit: 10,
      updateExisting: input.updateExisting ?? true,
      importStock: input.importStock ?? true,
      stockMode: input.stockMode ?? "add",
      warehouseId: input.warehouseId,
      date,
    },
  });
  const [row] = await tx
    .select()
    .from(importRows)
    .where(and(eq(importRows.jobId, job.id), eq(importRows.rowNumber, 1)));
  return { result, row };
}

const stockMapping = {
  sku: "SKU",
  name: "Nama",
  stock: "Stok",
  costPrice: "Harga Beli",
  salePrice: "Harga Jual",
  minStock: "Min",
  notes: "Catatan",
  activeStatus: "Status",
};

describe("IMP remediasi impor produk", () => {
  const batchFlags = [
    { label: "batch", flags: { trackBatch: true } },
    { label: "serial", flags: { trackSerial: true } },
  ] as const;

  it.each(batchFlags)(
    "IMP-01: flag $label dari produk TERSIMPAN menolak delta stok walau file tidak memetakan kolomnya",
    async ({ flags }) => {
      await rollback(async (tx) => {
        const warehouse = await defaultWarehouse(tx);
        const product = await makeProduct(tx, flags);
        const { result, row } = await runImport(tx, {
          warehouseId: warehouse.id,
          mapping: stockMapping,
          data: {
            SKU: product.sku,
            Nama: "Nama Baru Dari File",
            Stok: "5",
            "Harga Beli": "10000",
            "Harga Jual": "15000",
          },
        });

        expect(result.failed).toBe(1);
        expect(row.status).toBe("error");
        expect(row.error).toMatch(/batch|seri/i);
        expect((await onHand(tx, warehouse.id, product.id)).toFixed(4)).toBe("0.0000");
        const movements = await tx
          .select({ id: stockMovements.id })
          .from(stockMovements)
          .where(eq(stockMovements.productId, product.id));
        expect(movements).toHaveLength(0);
      });
    },
  );

  it("IMP-01: guard domain applyImportedStock menolak delta batch walau pemanggil melewati guard baris", async () => {
    await rollback(async (tx) => {
      const warehouse = await defaultWarehouse(tx);
      const product = await makeProduct(tx, { trackBatch: true });
      const mapped = mapProductRow(
        {
          SKU: product.sku,
          Nama: product.name,
          Stok: "1",
          "Harga Beli": "10000",
          "Harga Jual": "15000",
        },
        stockMapping,
        "IMP-GUARD-000001",
      );
      expect(mapped.value).toBeDefined();

      await expect(
        applyImportedStock(tx, {
          companyId,
          userId,
          jobId: crypto.randomUUID(),
          fileName: "guard.csv",
          warehouseId: warehouse.id,
          productId: product.id,
          value: mapped.value as MappedProduct,
        }),
      ).rejects.toMatchObject({ code: "VALIDATION" });
      expect((await onHand(tx, warehouse.id, product.id)).toFixed(4)).toBe("0.0000");
    });
  });

  it("IMP-02: mode set dengan sel Stok kosong menolak baris tanpa mengosongkan stok/nama lama", async () => {
    await rollback(async (tx) => {
      const warehouse = await defaultWarehouse(tx);
      const product = await makeProduct(tx, { costPrice: "10000" });
      await tx.insert(stockOnHand).values({
        companyId,
        warehouseId: warehouse.id,
        productId: product.id,
        qty: "10",
      });
      await tx.insert(stockMovements).values({
        companyId,
        warehouseId: warehouse.id,
        productId: product.id,
        movementType: "opening",
        date,
        qty: "10",
        unitCost: "10000",
        createdBy: userId,
      });

      const { result, row } = await runImport(tx, {
        warehouseId: warehouse.id,
        mapping: stockMapping,
        data: {
          SKU: product.sku,
          Nama: "Nama Seharusnya Tidak Tersimpan",
          Stok: "   ",
          "Harga Beli": "10000",
          "Harga Jual": "15000",
        },
        stockMode: "set",
      });

      expect(result.failed).toBe(1);
      expect(row.status).toBe("error");
      expect(row.error).toMatch(/Stok.*terisi|sel kosong/i);
      expect((await onHand(tx, warehouse.id, product.id)).toFixed(4)).toBe("10.0000");
      const [stored] = await tx.select().from(products).where(eq(products.id, product.id));
      expect(stored.name).toBe("Produk Uji Impor Remediasi");
    });
  });

  it("IMP-02: mode set menilai penurunan pada biaya buku, bukan harga file", async () => {
    await rollback(async (tx) => {
      const warehouse = await defaultWarehouse(tx);
      const product = await makeProduct(tx, { costPrice: "10000" });
      await tx.insert(stockOnHand).values({
        companyId,
        warehouseId: warehouse.id,
        productId: product.id,
        qty: "10",
      });
      await tx.insert(stockMovements).values({
        companyId,
        warehouseId: warehouse.id,
        productId: product.id,
        movementType: "opening",
        date,
        qty: "10",
        unitCost: "10000",
        createdBy: userId,
      });

      const { result } = await runImport(tx, {
        warehouseId: warehouse.id,
        mapping: stockMapping,
        data: {
          SKU: product.sku,
          Nama: product.name,
          Stok: "5",
          // Harga file sengaja 2× biaya buku.
          "Harga Beli": "20000",
          "Harga Jual": "15000",
        },
        stockMode: "set",
      });

      expect(result.imported).toBe(1);
      expect(result.stockValue.toFixed(2)).toBe("-50000.00");
      expect((await onHand(tx, warehouse.id, product.id)).toFixed(4)).toBe("5.0000");
      const [movement] = await tx
        .select()
        .from(stockMovements)
        .where(
          and(
            eq(stockMovements.productId, product.id),
            eq(stockMovements.movementType, "opening"),
            sql`${stockMovements.qty} < 0`,
          ),
        );
      expect(d(movement.unitCost).toFixed(4)).toBe("10000.0000");
      const [stored] = await tx.select().from(products).where(eq(products.id, product.id));
      // AVCO tetap 10.000: 10 × 10.000 − 5 × 10.000 = 50.000 / 5.
      expect(d(stored.costPrice).toFixed(4)).toBe("10000.0000");
    });
  });

  it("IMP-03: updateExisting tidak menimpa harga/status/catatan dengan sel kosong", async () => {
    await rollback(async (tx) => {
      const warehouse = await defaultWarehouse(tx);
      const product = await makeProduct(tx, {
        salePrice: "5000",
        minStock: "3",
        notes: "Catatan lama",
        isActive: false,
      });

      const { result } = await runImport(tx, {
        warehouseId: warehouse.id,
        mapping: stockMapping,
        data: {
          SKU: product.sku,
          Nama: "Nama Diperbarui",
          Stok: "",
          "Harga Beli": "",
          "Harga Jual": "",
          Min: "",
          Catatan: "",
          Status: "",
        },
        importStock: false,
      });

      expect(result.imported).toBe(1);
      const [stored] = await tx.select().from(products).where(eq(products.id, product.id));
      expect(stored.name).toBe("Nama Diperbarui");
      expect(d(stored.costPrice).toFixed(4)).toBe("10000.0000");
      expect(d(stored.salePrice).toFixed(4)).toBe("5000.0000");
      expect(d(stored.minStock).toFixed(4)).toBe("3.0000");
      expect(stored.notes).toBe("Catatan lama");
      expect(stored.isActive).toBe(false);
    });
  });
});

describe("INV-03 AVCO setelah selisih transfer", () => {
  it("selisih perjalanan dihitung ulang ke AVCO terbaru, bukan HPP beku", async () => {
    await rollback(async (tx) => {
      await tx
        .update(companySettings)
        .set({ transferTwoStepEnabled: true })
        .where(eq(companySettings.companyId, companyId));
      const source = await defaultWarehouse(tx);
      const [destination] = await tx
        .insert(warehouses)
        .values({
          companyId,
          code: `GD-INV-${crypto.randomUUID().slice(0, 6)}`,
          name: "Gudang Tujuan Uji INV-03",
        })
        .returning();
      const product = await makeProduct(tx, { costPrice: "10000" });

      await tx.insert(stockOnHand).values({
        companyId,
        warehouseId: source.id,
        productId: product.id,
        qty: "10",
      });
      await tx.insert(stockMovements).values({
        companyId,
        warehouseId: source.id,
        productId: product.id,
        movementType: "opening",
        date,
        qty: "10",
        unitCost: "10000",
        createdBy: userId,
      });

      const transfer = await createTransfer(tx, {
        companyId,
        userId,
        date,
        fromWarehouseId: source.id,
        toWarehouseId: destination.id,
        lines: [{ productId: product.id, qty: 10 }],
      });

      // AVCO berubah selama barang di perjalanan: pembelian 10 @ 20.000
      // membuat rata-rata global (termasuk transit) menjadi 15.000.
      await tx
        .update(stockOnHand)
        .set({ qty: "10", updatedAt: new Date() })
        .where(
          and(
            eq(stockOnHand.companyId, companyId),
            eq(stockOnHand.warehouseId, source.id),
            eq(stockOnHand.productId, product.id),
          ),
        );
      await tx.insert(stockMovements).values({
        companyId,
        warehouseId: source.id,
        productId: product.id,
        movementType: "purchase",
        date,
        qty: "10",
        unitCost: "20000",
        createdBy: userId,
      });
      await tx
        .update(products)
        .set({ costPrice: "15000" })
        .where(eq(products.id, product.id));

      await receiveTransfer(tx, {
        companyId,
        userId,
        date,
        documentId: transfer.id,
        lines: [{ productId: product.id, receivedQty: 8 }],
        closeRemainder: true,
        differenceReason: "Dua unit hilang dalam perjalanan",
      });

      const state = await ledgerValue(tx, product.id);
      const [stored] = await tx.select().from(products).where(eq(products.id, product.id));
      expect(state.qty.toFixed(4)).toBe("18.0000");
      expect(state.value.toFixed(4)).toBe("280000.0000");
      expect(d(stored.costPrice).toFixed(4)).toBe("15555.5556");
      expect(d(stored.costPrice).mul(state.qty).toNumber()).toBeCloseTo(state.value.toNumber(), 0);
    });
  });
});
