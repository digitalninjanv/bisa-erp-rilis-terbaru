import { describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { importJobs, importRows, journalEntries, journalLines, productPackagings, products, stockMovements, stockOnHand, units, warehouses } from "@/db/schema";
import { suggestMapping } from "@/lib/import-parse";
import { ensureFiscalPeriods } from "@/server/accounting";
import { prepareProductBatch, processProductBatch } from "@/server/actions/import/commit-phases";
import { postImportStockJournal } from "@/server/actions/import/commit-journal";
import { d } from "@/lib/money";
import { rollbackTransaction } from "../helpers/rollback-transaction";

const ORG_ID = "01900000-0000-7000-8000-000000000001";
const USER_ID = "01900000-0000-7000-8000-000000000010";

const HEADERS = [
  "Kode Barang",
  "Nama Barang",
  "Satuan",
  "Harga Beli",
  "Def. Hrg. Jual Satuan #1",
  "Gudang Saldo Awal",
  "Kuantitas Saldo Awal",
  "Satuan Saldo Awal",
  "Nilai Satuan",
  "Per Tanggal",
  "Jenis Barang",
];

async function setup(tx: Parameters<Parameters<typeof rollbackTransaction>[1]>[0], suffix: string) {
  const [warehouseA] = await tx
    .insert(warehouses)
    .values({ companyId: ORG_ID, code: `WHA-${suffix}`, name: `Gudang Uji A ${suffix}` })
    .returning({ id: warehouses.id, name: warehouses.name });
  const [warehouseB] = await tx
    .insert(warehouses)
    .values({ companyId: ORG_ID, code: `WHB-${suffix}`, name: `Gudang Uji B ${suffix}` })
    .returning({ id: warehouses.id, name: warehouses.name });
  const [job] = await tx
    .insert(importJobs)
    .values({
      companyId: ORG_ID,
      entity: "products",
      fileName: "accurate-multigudang.xlsx",
      status: "preview",
      totalRows: 0,
      mapping: suggestMapping(HEADERS),
      createdBy: USER_ID,
    })
    .returning();
  return { warehouseA, warehouseB, job };
}

describe("impor produk + saldo awal per gudang format Accurate", () => {
  it("membuat dua produk dari empat baris (2 SKU x 2 gudang) seperti contoh Accurate", async () => {
    const suffix = crypto.randomUUID().slice(0, 8).toUpperCase();
    const sku1 = `ACC-MW1-${suffix}`;
    const sku2 = `ACC-MW2-${suffix}`;
    const result = await rollbackTransaction(ORG_ID, async (tx) => {
      const { warehouseA, warehouseB, job } = await setup(tx, suffix);
      const mapping = suggestMapping(HEADERS);
      const master = (sku: string, name: string) => ({
        "Kode Barang": sku,
        "Nama Barang": name,
        Satuan: "PCS",
        "Harga Beli": "1000",
        "Def. Hrg. Jual Satuan #1": "2000",
        "Jenis Barang": "INV",
      });
      const rows = await tx
        .insert(importRows)
        .values([
          {
            companyId: ORG_ID,
            jobId: job.id,
            rowNumber: 1,
            status: "pending",
            data: {
              ...master(sku1, "Celana Koboy"),
              "Gudang Saldo Awal": warehouseA.name,
              "Kuantitas Saldo Awal": "10",
              "Satuan Saldo Awal": "PCS",
              "Nilai Satuan": "35000",
              "Per Tanggal": "30/10/2026",
            },
          },
          {
            companyId: ORG_ID,
            jobId: job.id,
            rowNumber: 2,
            status: "pending",
            data: {
              // Baris lanjutan hanya berisi kolom stok; kolom master
              // diwarisi dari baris pertama SKU yang sama.
              "Kode Barang": sku1,
              "Gudang Saldo Awal": warehouseB.name,
              "Kuantitas Saldo Awal": "15",
              "Satuan Saldo Awal": "PCS",
              "Nilai Satuan": "40000",
              "Per Tanggal": "30/10/2026",
            },
          },
          {
            companyId: ORG_ID,
            jobId: job.id,
            rowNumber: 3,
            status: "pending",
            data: {
              ...master(sku2, "Farisa Hijab"),
              "Gudang Saldo Awal": warehouseA.name,
              "Kuantitas Saldo Awal": "17",
              "Satuan Saldo Awal": "PCS",
              "Nilai Satuan": "45000",
              "Per Tanggal": "30/10/2026",
            },
          },
          {
            companyId: ORG_ID,
            jobId: job.id,
            rowNumber: 4,
            status: "pending",
            data: {
              ...master(sku2, "Farisa Hijab"),
              "Gudang Saldo Awal": warehouseB.name,
              "Kuantitas Saldo Awal": "20",
              "Satuan Saldo Awal": "PCS",
              "Nilai Satuan": "47000",
              "Per Tanggal": "30/10/2026",
            },
          },
        ])
        .returning();

      const batch = await prepareProductBatch(tx, {
        companyId: ORG_ID,
        rows,
        mapping,
      });
      const outcome = await processProductBatch(tx, {
        companyId: ORG_ID,
        userId: USER_ID,
        job,
        data: {
          jobId: job.id,
          mapping,
          limit: 100,
          updateExisting: true,
          importStock: true,
          stockMode: "add",
          warehouseId: warehouseA.id,
          date: "2026-10-30",
        },
        warehouseId: warehouseA.id,
        batch,
      });
      const productRows = await tx
        .select()
        .from(products)
        .where(and(eq(products.companyId, ORG_ID), inArray(products.sku, [sku1, sku2])));
      const stock = await tx
        .select({ productId: stockOnHand.productId, warehouseId: stockOnHand.warehouseId, qty: stockOnHand.qty })
        .from(stockOnHand)
        .where(and(eq(stockOnHand.companyId, ORG_ID), inArray(stockOnHand.productId, productRows.map((row) => row.id))));
      const movements = await tx
        .select({
          productId: stockMovements.productId,
          warehouseId: stockMovements.warehouseId,
          qty: stockMovements.qty,
          unitCost: stockMovements.unitCost,
          date: stockMovements.date,
        })
        .from(stockMovements)
        .where(and(eq(stockMovements.companyId, ORG_ID), inArray(stockMovements.productId, productRows.map((row) => row.id))));
      return { outcome, productRows, stock, movements, warehouseA, warehouseB, sku1, sku2 };
    });

    expect(result.outcome.failed).toBe(0);
    expect(result.outcome.imported).toBe(4);
    expect(result.productRows).toHaveLength(2);
    const product1 = result.productRows.find((row) => row.sku === result.sku1)!;
    const product2 = result.productRows.find((row) => row.sku === result.sku2)!;
    expect(product1.name).toBe("Celana Koboy");
    expect(product2.name).toBe("Farisa Hijab");

    const stockOf = (productId: string, warehouseId: string) =>
      Number(result.stock.find((row) => row.productId === productId && row.warehouseId === warehouseId)?.qty ?? 0);
    expect(stockOf(product1.id, result.warehouseA.id)).toBe(10);
    expect(stockOf(product1.id, result.warehouseB.id)).toBe(15);
    expect(stockOf(product2.id, result.warehouseA.id)).toBe(17);
    expect(stockOf(product2.id, result.warehouseB.id)).toBe(20);

    expect(result.movements).toHaveLength(4);
    expect(result.movements.every((row) => String(row.date).slice(0, 10) === "2026-10-30")).toBe(true);
    const valueOf = (productId: string) =>
      result.movements
        .filter((row) => row.productId === productId)
        .reduce((sum, row) => sum + Number(row.qty) * Number(row.unitCost), 0);
    expect(valueOf(product1.id)).toBe(950_000);
    expect(Number(product1.costPrice)).toBeCloseTo(38_000, 4);
    expect(valueOf(product2.id)).toBe(1_705_000);
    expect(Number(product2.costPrice)).toBeCloseTo(1_705_000 / 37, 4);
  });

  it("tetap memproses baris stok walau SKU terbelah ke batch berikutnya", async () => {
    const suffix = crypto.randomUUID().slice(0, 8).toUpperCase();
    const sku = `ACC-BATCH-${suffix}`;
    const result = await rollbackTransaction(ORG_ID, async (tx) => {
      const { warehouseA, warehouseB, job } = await setup(tx, suffix);
      const mapping = suggestMapping(HEADERS);
      const rows = await tx
        .insert(importRows)
        .values([
          {
            companyId: ORG_ID,
            jobId: job.id,
            rowNumber: 1,
            status: "pending",
            data: {
              "Kode Barang": sku,
              "Nama Barang": "Produk Batch Boundary",
              Satuan: "PCS",
              "Harga Beli": "1000",
              "Def. Hrg. Jual Satuan #1": "2000",
              "Gudang Saldo Awal": warehouseA.name,
              "Kuantitas Saldo Awal": "10",
              "Nilai Satuan": "1000",
              "Per Tanggal": "30/10/2026",
              "Jenis Barang": "INV",
            },
          },
          {
            companyId: ORG_ID,
            jobId: job.id,
            rowNumber: 2,
            status: "pending",
            data: {
              "Kode Barang": sku,
              "Gudang Saldo Awal": warehouseB.name,
              "Kuantitas Saldo Awal": "15",
              "Per Tanggal": "30/10/2026",
            },
          },
        ])
        .returning();
      const data = {
        jobId: job.id,
        mapping,
        limit: 100,
        updateExisting: false,
        importStock: true,
        stockMode: "add" as const,
        warehouseId: warehouseA.id,
        date: "2026-10-30",
      };
      for (const row of rows) {
        const batch = await prepareProductBatch(tx, { companyId: ORG_ID, rows: [row], mapping });
        await processProductBatch(tx, {
          companyId: ORG_ID,
          userId: USER_ID,
          job,
          data,
          warehouseId: warehouseA.id,
          batch,
        });
      }
      const [product] = await tx
        .select()
        .from(products)
        .where(and(eq(products.companyId, ORG_ID), eq(products.sku, sku)));
      const stock = await tx
        .select({ warehouseId: stockOnHand.warehouseId, qty: stockOnHand.qty })
        .from(stockOnHand)
        .where(and(eq(stockOnHand.companyId, ORG_ID), eq(stockOnHand.productId, product.id)));
      return { product, stock, warehouseA, warehouseB };
    });
    const byWarehouse = new Map(result.stock.map((row) => [row.warehouseId, Number(row.qty)]));
    expect(byWarehouse.get(result.warehouseA.id)).toBe(10);
    expect(byWarehouse.get(result.warehouseB.id)).toBe(15);
  });

  it("mengonversi Satuan Saldo Awal kemasan ke satuan dasar", async () => {
    const suffix = crypto.randomUUID().slice(0, 8).toUpperCase();
    const sku = `ACC-UNIT-${suffix}`;
    const result = await rollbackTransaction(ORG_ID, async (tx) => {
      const { warehouseA, job } = await setup(tx, suffix);
      const headers = [...HEADERS, "Satuan #2", "Rasio Satuan #2", "Def. Hrg. Jual Satuan #2"];
      const mapping = suggestMapping(headers);
      const [row] = await tx
        .insert(importRows)
        .values({
          companyId: ORG_ID,
          jobId: job.id,
          rowNumber: 1,
          status: "pending",
          data: {
            "Kode Barang": sku,
            "Nama Barang": "Produk Saldo Kemasan",
            Satuan: "PCS",
            "Harga Beli": "1900",
            "Def. Hrg. Jual Satuan #1": "2500",
            "Satuan #2": "Renceng",
            "Rasio Satuan #2": "10",
            "Def. Hrg. Jual Satuan #2": "19000",
            "Gudang Saldo Awal": warehouseA.name,
            "Kuantitas Saldo Awal": "2",
            "Satuan Saldo Awal": "Renceng",
            "Nilai Satuan": "19000",
            "Per Tanggal": "30/10/2026",
            "Jenis Barang": "INV",
          },
        })
        .returning();
      const batch = await prepareProductBatch(tx, { companyId: ORG_ID, rows: [row], mapping });
      const outcome = await processProductBatch(tx, {
        companyId: ORG_ID,
        userId: USER_ID,
        job,
        data: {
          jobId: job.id,
          mapping,
          limit: 100,
          updateExisting: true,
          importStock: true,
          stockMode: "add",
          warehouseId: warehouseA.id,
          date: "2026-10-30",
        },
        warehouseId: warehouseA.id,
        batch,
      });
      const [product] = await tx
        .select()
        .from(products)
        .where(and(eq(products.companyId, ORG_ID), eq(products.sku, sku)));
      const [stock] = await tx
        .select({ qty: stockOnHand.qty })
        .from(stockOnHand)
        .where(and(eq(stockOnHand.companyId, ORG_ID), eq(stockOnHand.productId, product.id)));
      const [movement] = await tx
        .select({ qty: stockMovements.qty, unitCost: stockMovements.unitCost })
        .from(stockMovements)
        .where(and(eq(stockMovements.companyId, ORG_ID), eq(stockMovements.productId, product.id)));
      const packs = await tx
        .select()
        .from(productPackagings)
        .where(eq(productPackagings.productId, product.id));
      return { outcome, stock, movement, packs };
    });

    expect(result.outcome.failed).toBe(0);
    expect(Number(result.stock.qty)).toBe(20);
    expect(Number(result.movement.qty)).toBe(20);
    expect(Number(result.movement.unitCost)).toBe(1900);
    expect(result.packs).toHaveLength(1);
    expect(result.packs[0]).toMatchObject({ name: "Renceng", isi: "10.0000" });
  });

  it("mengisi satuan dasar dari produk lama saat kolom Satuan kosong", async () => {
    const suffix = crypto.randomUUID().slice(0, 8).toUpperCase();
    const sku = `ACC-UNITDB-${suffix}`;
    const unitCode = `U${suffix}`;
    const result = await rollbackTransaction(ORG_ID, async (tx) => {
      const { warehouseA, job } = await setup(tx, suffix);
      const [unit] = await tx
        .insert(units)
        .values({ companyId: ORG_ID, code: unitCode, name: "Satuan Uji" })
        .returning({ id: units.id });
      await tx.insert(products).values({
        companyId: ORG_ID,
        sku,
        name: "Produk Unit Lama",
        unitId: unit.id,
        costPrice: "1000",
        salePrice: "2000",
        trackStock: true,
      });
      const mapping = suggestMapping(HEADERS);
      const [row] = await tx
        .insert(importRows)
        .values({
          companyId: ORG_ID,
          jobId: job.id,
          rowNumber: 1,
          status: "pending",
          data: {
            "Kode Barang": sku,
            "Nama Barang": "Produk Unit Lama",
            "Gudang Saldo Awal": warehouseA.name,
            "Kuantitas Saldo Awal": "5",
            "Satuan Saldo Awal": unitCode,
            "Nilai Satuan": "1000",
            "Per Tanggal": "30/10/2026",
            "Jenis Barang": "INV",
          },
        })
        .returning();
      const batch = await prepareProductBatch(tx, { companyId: ORG_ID, rows: [row], mapping });
      const outcome = await processProductBatch(tx, {
        companyId: ORG_ID,
        userId: USER_ID,
        job,
        data: {
          jobId: job.id,
          mapping,
          limit: 100,
          updateExisting: true,
          importStock: true,
          stockMode: "add",
          warehouseId: warehouseA.id,
          date: "2026-10-30",
        },
        warehouseId: warehouseA.id,
        batch,
      });
      const [product] = await tx
        .select({ id: products.id, unitId: products.unitId })
        .from(products)
        .where(and(eq(products.companyId, ORG_ID), eq(products.sku, sku)));
      const [stock] = await tx
        .select({ qty: stockOnHand.qty })
        .from(stockOnHand)
        .where(and(eq(stockOnHand.companyId, ORG_ID), eq(stockOnHand.productId, product.id)));
      return { outcome, product, stock };
    });
    expect(result.outcome.failed).toBe(0);
    expect(result.product.unitId).toBeTruthy();
    expect(Number(result.stock.qty)).toBe(5);
  });

  it("tetap menolak nama kosong untuk kemunculan pertama SKU lama", async () => {
    const suffix = crypto.randomUUID().slice(0, 8).toUpperCase();
    const sku = `ACC-NONAME-${suffix}`;
    const result = await rollbackTransaction(ORG_ID, async (tx) => {
      const { job } = await setup(tx, suffix);
      await tx.insert(products).values({
        companyId: ORG_ID,
        sku,
        name: "Produk Lama Bernama",
        costPrice: "1000",
        salePrice: "2000",
        trackStock: true,
      });
      const mapping = suggestMapping(HEADERS);
      const [row] = await tx
        .insert(importRows)
        .values({
          companyId: ORG_ID,
          jobId: job.id,
          rowNumber: 1,
          status: "pending",
          data: {
            "Kode Barang": sku,
            "Nama Barang": "",
            "Kuantitas Saldo Awal": "5",
            "Nilai Satuan": "1000",
            "Jenis Barang": "INV",
          },
        })
        .returning();
      const batch = await prepareProductBatch(tx, { companyId: ORG_ID, rows: [row], mapping });
      return batch.mappedRows[0]?.mapped;
    });
    expect(result?.error).toContain("Nama barang kosong");
  });

  it("menolak gudang saldo awal yang tidak ada tanpa membuat produk", async () => {
    const suffix = crypto.randomUUID().slice(0, 8).toUpperCase();
    const sku = `ACC-BADWH-${suffix}`;
    const result = await rollbackTransaction(ORG_ID, async (tx) => {
      const { warehouseA, job } = await setup(tx, suffix);
      const mapping = suggestMapping(HEADERS);
      const [row] = await tx
        .insert(importRows)
        .values({
          companyId: ORG_ID,
          jobId: job.id,
          rowNumber: 1,
          status: "pending",
          data: {
            "Kode Barang": sku,
            "Nama Barang": "Produk Gudang Hilang",
            Satuan: "PCS",
            "Harga Beli": "1000",
            "Def. Hrg. Jual Satuan #1": "2000",
            "Gudang Saldo Awal": "Gudang Tidak Ada",
            "Kuantitas Saldo Awal": "5",
            "Nilai Satuan": "1000",
            "Per Tanggal": "30/10/2026",
            "Jenis Barang": "INV",
          },
        })
        .returning();
      const batch = await prepareProductBatch(tx, { companyId: ORG_ID, rows: [row], mapping });
      const outcome = await processProductBatch(tx, {
        companyId: ORG_ID,
        userId: USER_ID,
        job,
        data: {
          jobId: job.id,
          mapping,
          limit: 100,
          updateExisting: true,
          importStock: true,
          stockMode: "add",
          warehouseId: warehouseA.id,
        },
        warehouseId: warehouseA.id,
        batch,
      });
      const [product] = await tx
        .select({ id: products.id })
        .from(products)
        .where(and(eq(products.companyId, ORG_ID), eq(products.sku, sku)));
      return { outcome, product };
    });
    expect(result.outcome.failed).toBe(1);
    expect(result.product).toBeUndefined();
  });

  it("memposting jurnal saldo awal per tanggal untuk file multi-tanggal", async () => {
    const suffix = crypto.randomUUID().slice(0, 8).toUpperCase();
    const result = await rollbackTransaction(ORG_ID, async (tx) => {
      const { job } = await setup(tx, suffix);
      await ensureFiscalPeriods(tx, ORG_ID, 2099);
      await postImportStockJournal(tx, {
        companyId: ORG_ID,
        userId: USER_ID,
        job,
        jobId: job.id,
        rows: [],
        stockValue: d(1_050_000),
        stockByDate: new Map([
          ["2099-09-10", d(950_000)],
          ["2099-09-11", d(100_000)],
        ]),
      });
      const entries = await tx
        .select({ id: journalEntries.id, date: journalEntries.date })
        .from(journalEntries)
        .where(and(eq(journalEntries.companyId, ORG_ID), eq(journalEntries.sourceType, "opening"), eq(journalEntries.sourceId, job.id)));
      const lines = await tx
        .select({ debit: journalLines.debit, credit: journalLines.credit })
        .from(journalLines)
        .where(and(eq(journalLines.companyId, ORG_ID), inArray(journalLines.entryId, entries.map((entry) => entry.id))));
      return { entries, lines };
    });
    expect(result.entries).toHaveLength(2);
    expect(new Set(result.entries.map((entry) => String(entry.date)))).toEqual(new Set(["2099-09-10", "2099-09-11"]));
    const debit = result.lines.reduce((sum, line) => sum + Number(line.debit), 0);
    const credit = result.lines.reduce((sum, line) => sum + Number(line.credit), 0);
    expect(debit).toBe(1_050_000);
    expect(credit).toBe(1_050_000);
  });

  it("menolak biaya 0 tanpa konfirmasi dan menerimanya dengan konfirmasi", async () => {
    const suffix = crypto.randomUUID().slice(0, 8).toUpperCase();
    const sku = `ACC-ZERO-${suffix}`;
    const result = await rollbackTransaction(ORG_ID, async (tx) => {
      const { warehouseA, job } = await setup(tx, suffix);
      const mapping = suggestMapping(HEADERS);
      const [row] = await tx
        .insert(importRows)
        .values({
          companyId: ORG_ID,
          jobId: job.id,
          rowNumber: 1,
          status: "pending",
          data: {
            "Kode Barang": sku,
            "Nama Barang": "Produk Biaya Nol",
            Satuan: "PCS",
            "Harga Beli": "0",
            "Def. Hrg. Jual Satuan #1": "2000",
            "Gudang Saldo Awal": warehouseA.name,
            "Kuantitas Saldo Awal": "5",
            "Satuan Saldo Awal": "PCS",
            "Nilai Satuan": "0",
            "Per Tanggal": "30/10/2026",
            "Jenis Barang": "INV",
          },
        })
        .returning();
      const base = {
        jobId: job.id,
        mapping,
        limit: 100,
        updateExisting: true,
        importStock: true,
        stockMode: "add" as const,
        warehouseId: warehouseA.id,
        date: "2026-10-30",
      };
      const batch = await prepareProductBatch(tx, { companyId: ORG_ID, rows: [row], mapping });
      const rejected = await processProductBatch(tx, {
        companyId: ORG_ID,
        userId: USER_ID,
        job,
        data: base,
        warehouseId: warehouseA.id,
        batch,
      });
      const [afterReject] = await tx
        .select({ id: products.id })
        .from(products)
        .where(and(eq(products.companyId, ORG_ID), eq(products.sku, sku)));

      const [rowRetry] = await tx
        .update(importRows)
        .set({ status: "pending", error: null })
        .where(eq(importRows.id, row.id))
        .returning();
      const batchRetry = await prepareProductBatch(tx, { companyId: ORG_ID, rows: [rowRetry], mapping });
      const accepted = await processProductBatch(tx, {
        companyId: ORG_ID,
        userId: USER_ID,
        job,
        data: { ...base, allowZeroCost: true },
        warehouseId: warehouseA.id,
        batch: batchRetry,
      });
      const [product] = await tx
        .select()
        .from(products)
        .where(and(eq(products.companyId, ORG_ID), eq(products.sku, sku)));
      const [stock] = await tx
        .select({ qty: stockOnHand.qty })
        .from(stockOnHand)
        .where(and(eq(stockOnHand.companyId, ORG_ID), eq(stockOnHand.productId, product.id)));
      return { rejected, afterReject, accepted, stock };
    });
    expect(result.rejected.failed).toBe(1);
    expect(result.afterReject).toBeUndefined();
    expect(result.accepted.failed).toBe(0);
    expect(Number(result.stock.qty)).toBe(5);
  });

  it("tetap menolak SKU duplikat tanpa kolom gudang saldo awal", async () => {
    const suffix = crypto.randomUUID().slice(0, 8).toUpperCase();
    const sku = `ACC-DUP-${suffix}`;
    const result = await rollbackTransaction(ORG_ID, async (tx) => {
      const { warehouseA, job } = await setup(tx, suffix);
      const headers = HEADERS.filter((header) => header !== "Gudang Saldo Awal");
      const mapping = suggestMapping(headers);
      const rows = await tx
        .insert(importRows)
        .values([
          {
            companyId: ORG_ID,
            jobId: job.id,
            rowNumber: 1,
            status: "pending",
            data: {
              "Kode Barang": sku,
              "Nama Barang": "Produk Duplikat Biasa",
              Satuan: "PCS",
              "Harga Beli": "1000",
              "Def. Hrg. Jual Satuan #1": "2000",
              "Kuantitas Saldo Awal": "5",
              "Nilai Satuan": "1000",
              "Jenis Barang": "INV",
            },
          },
          {
            companyId: ORG_ID,
            jobId: job.id,
            rowNumber: 2,
            status: "pending",
            data: {
              "Kode Barang": sku,
              "Kuantitas Saldo Awal": "3",
              "Nilai Satuan": "1000",
            },
          },
        ])
        .returning();
      const batch = await prepareProductBatch(tx, { companyId: ORG_ID, rows, mapping });
      const outcome = await processProductBatch(tx, {
        companyId: ORG_ID,
        userId: USER_ID,
        job,
        data: {
          jobId: job.id,
          mapping,
          limit: 100,
          updateExisting: true,
          importStock: true,
          stockMode: "add",
          warehouseId: warehouseA.id,
        },
        warehouseId: warehouseA.id,
        batch,
      });
      return outcome;
    });
    expect(result.imported).toBe(1);
    expect(result.failed).toBe(1);
  });
});
