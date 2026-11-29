import { describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import {
  products,
  stockBatches,
  stockDocumentLines,
  stockDocuments,
  stockMovements,
  stockOnHand,
  stockReceipts,
  warehouses,
} from "@/db/schema";
import { getExpiringBatchDashboard } from "@/server/batches";
import { getWarehouseDashboardData } from "@/server/catalog";
import { getStockIntegrity } from "@/server/reports";
import { getInTransitSummary } from "@/server/reservations";
import { d } from "@/lib/money";
import { todayISO } from "@/lib/format";
import { makeRollbackTransaction, type Tx } from "../helpers/rollback-transaction";

const ORG = "01900000-0000-7000-8000-000000000001";
const rollback = makeRollbackTransaction(ORG);

async function insertWarehouse(tx: Tx, suffix: string, label: string) {
  const [row] = await tx
    .insert(warehouses)
    .values({
      companyId: ORG,
      code: `GDG-B1-${suffix}-${label}`.slice(0, 40),
      name: `Gudang Batch 1 ${label} ${suffix}`,
    })
    .returning({ id: warehouses.id, code: warehouses.code, name: warehouses.name });
  return row;
}

async function insertProduct(
  tx: Tx,
  suffix: string,
  label: string,
  opts: { trackBatch?: boolean; minStock?: string } = {},
) {
  const [row] = await tx
    .insert(products)
    .values({
      companyId: ORG,
      sku: `B1-${suffix}-${label}`.slice(0, 40),
      name: `Produk Uji Batch 1 ${label} ${suffix}`,
      costPrice: "1000",
      salePrice: "2000",
      minStock: opts.minStock ?? "0",
      trackBatch: opts.trackBatch ?? false,
    })
    .returning({ id: products.id, name: products.name });
  return row;
}

async function addOnHand(tx: Tx, warehouseId: string, productId: string, qty: string) {
  await tx.insert(stockOnHand).values({
    companyId: ORG,
    warehouseId,
    productId,
    qty,
  });
}

async function addMovement(
  tx: Tx,
  warehouseId: string,
  productId: string,
  qty: string,
  date = "2026-02-01",
  createdAt = new Date(),
) {
  await tx.insert(stockMovements).values({
    companyId: ORG,
    warehouseId,
    productId,
    movementType: "purchase",
    date,
    qty,
    unitCost: "1000",
    createdAt,
  });
}

async function addBatch(
  tx: Tx,
  warehouseId: string,
  productId: string,
  qty: string,
  batchNumber: string,
  expiryDate: string | null = null,
) {
  await tx.insert(stockBatches).values({
    companyId: ORG,
    warehouseId,
    productId,
    qty,
    batchNumber,
    expiryDate,
  });
}

describe("F-29 diagnostik integritas stok", () => {
  it("hanya mengembalikan baris yang menyimpang dari ledger dan batch", async () => {
    const outcome = await rollback(async (tx) => {
      const suffix = crypto.randomUUID().slice(0, 8);
      const whA = await insertWarehouse(tx, suffix, "A");
      const whB = await insertWarehouse(tx, suffix, "B");

      const tracked = await insertProduct(tx, suffix, "Lacak", { trackBatch: true });
      await addOnHand(tx, whA.id, tracked.id, "10");
      await addMovement(tx, whA.id, tracked.id, "7");
      await addBatch(tx, whA.id, tracked.id, "4", "LOT-1");
      await addBatch(tx, whA.id, tracked.id, "2", "LOT-2");

      const onHandOnly = await insertProduct(tx, suffix, "Onhand");
      await addOnHand(tx, whA.id, onHandOnly.id, "5");

      const ledgerOnly = await insertProduct(tx, suffix, "Ledger");
      await addMovement(tx, whA.id, ledgerOnly.id, "2");

      const clean = await insertProduct(tx, suffix, "Bersih", { trackBatch: true });
      await addOnHand(tx, whA.id, clean.id, "4");
      await addMovement(tx, whA.id, clean.id, "4");
      await addBatch(tx, whA.id, clean.id, "4", "LOT-BERSIH");

      const batchMismatch = await insertProduct(tx, suffix, "Batch", { trackBatch: true });
      await addOnHand(tx, whB.id, batchMismatch.id, "2");
      await addMovement(tx, whB.id, batchMismatch.id, "2");
      await addBatch(tx, whB.id, batchMismatch.id, "1", "LOT-B");

      const all = await getStockIntegrity(tx, ORG, { q: suffix, pageSize: 50 });
      const onlyA = await getStockIntegrity(tx, ORG, {
        q: suffix,
        warehouseId: whA.id,
        pageSize: 50,
      });
      const cleanOnly = await getStockIntegrity(tx, ORG, {
        q: clean.name,
        pageSize: 50,
      });
      const firstPage = await getStockIntegrity(tx, ORG, {
        q: suffix,
        page: 1,
        pageSize: 1,
      });
      return { all, onlyA, cleanOnly, firstPage, tracked, onHandOnly, ledgerOnly, batchMismatch, whA: whA.id };
    });

    expect(outcome.all.total).toBe(4);
    const tracked = outcome.all.items.find((row) => row.productId === outcome.tracked.id);
    expect(tracked).toBeDefined();
    expect(d(tracked!.onHandQty).toNumber()).toBe(10);
    expect(d(tracked!.ledgerQty).toNumber()).toBe(7);
    expect(d(tracked!.qtyDifference).toNumber()).toBe(3);
    expect(d(tracked!.batchQty).toNumber()).toBe(6);
    expect(d(tracked!.batchDifference).toNumber()).toBe(4);

    const onHandOnly = outcome.all.items.find(
      (row) => row.productId === outcome.onHandOnly.id,
    );
    expect(d(onHandOnly!.onHandQty).toNumber()).toBe(5);
    expect(d(onHandOnly!.ledgerQty).toNumber()).toBe(0);
    expect(onHandOnly!.batchQty).toBeNull();

    const ledgerOnly = outcome.all.items.find(
      (row) => row.productId === outcome.ledgerOnly.id,
    );
    expect(d(ledgerOnly!.onHandQty).toNumber()).toBe(0);
    expect(d(ledgerOnly!.ledgerQty).toNumber()).toBe(2);
    expect(d(ledgerOnly!.qtyDifference).toNumber()).toBe(-2);

    const batchMismatch = outcome.all.items.find(
      (row) => row.productId === outcome.batchMismatch.id,
    );
    expect(d(batchMismatch!.qtyDifference).toNumber()).toBe(0);
    expect(d(batchMismatch!.batchDifference).toNumber()).toBe(1);

    expect(outcome.onlyA.total).toBe(3);
    expect(outcome.onlyA.items.every((row) => row.warehouseId === outcome.whA)).toBe(true);
    expect(outcome.onlyA.items.some((row) => row.productId === outcome.batchMismatch.id)).toBe(
      false,
    );

    expect(outcome.cleanOnly.total).toBe(0);
    expect(outcome.cleanOnly.items).toHaveLength(0);

    expect(outcome.firstPage.total).toBe(4);
    expect(outcome.firstPage.items).toHaveLength(1);
  });
});

describe("F-36 filter gudang dashboard + F-37 umur in-transit", () => {
  it("KPI, movement, penerimaan, dokumen, dan expiry mengikuti gudang terpilih", async () => {
    const outcome = await rollback(async (tx) => {
      const suffix = crypto.randomUUID().slice(0, 8);
      const whA = await insertWarehouse(tx, suffix, "A");
      const whB = await insertWarehouse(tx, suffix, "B");
      const product = await insertProduct(tx, suffix, "Dashboard", {
        trackBatch: true,
        minStock: "5",
      });
      await addOnHand(tx, whA.id, product.id, "0");
      await addMovement(
        tx,
        whA.id,
        product.id,
        "1",
        "2000-01-01",
        new Date("2099-01-01T00:00:00Z"),
      );

      const receiptNumber = `RCV-B1-${suffix}`;
      await tx.insert(stockReceipts).values({
        companyId: ORG,
        warehouseId: whA.id,
        number: receiptNumber,
        date: "2026-02-02",
        source: "other",
        status: "posted",
        total: "1000",
        createdAt: new Date("2099-01-02T00:00:00Z"),
      });

      const transferNumber = `TRF-B1-${suffix}`;
      const [transfer] = await tx
        .insert(stockDocuments)
        .values({
          companyId: ORG,
          type: "transfer",
          number: transferNumber,
          date: "1970-01-01",
          warehouseId: whA.id,
          toWarehouseId: whA.id,
          status: "in_transit",
          total: "3000",
          createdAt: new Date("2099-01-03T00:00:00Z"),
        })
        .returning({ id: stockDocuments.id });
      await tx.insert(stockDocumentLines).values({
        companyId: ORG,
        documentId: transfer.id,
        productId: product.id,
        qty: "3",
        qtyInput: "3",
        unitCost: "1000",
        lineTotal: "3000",
      });

      await addBatch(tx, whA.id, product.id, "1", `LOT-A-${suffix}`, "2027-01-01");
      await addBatch(tx, whB.id, product.id, "1", `LOT-B-${suffix}`, "2027-01-01");

      const dashboardA = await getWarehouseDashboardData(tx, ORG, whA.id);
      const dashboardB = await getWarehouseDashboardData(tx, ORG, whB.id);
      const expiringA = await getExpiringBatchDashboard(tx, ORG, 400, 15, whA.id);
      const expiringB = await getExpiringBatchDashboard(tx, ORG, 400, 15, whB.id);
      const inTransitDocs = await tx
        .select({ date: stockDocuments.date })
        .from(stockDocuments)
        .where(
          and(
            eq(stockDocuments.companyId, ORG),
            eq(stockDocuments.type, "transfer"),
            eq(stockDocuments.status, "in_transit"),
          ),
        );
      const summary = await getInTransitSummary(tx, ORG);
      return {
        dashboardA,
        dashboardB,
        expiringA,
        expiringB,
        summary,
        inTransitDocs,
        receiptNumber,
        transferNumber,
        productName: product.name,
        whA: whA.id,
      };
    });

    expect(outcome.dashboardA.productCount).toBe(1);
    expect(outcome.dashboardA.lowCount).toBe(1);
    expect(outcome.dashboardA.receipts.some((row) => row.number === outcome.receiptNumber)).toBe(
      true,
    );
    expect(outcome.dashboardA.docs.some((row) => row.number === outcome.transferNumber)).toBe(true);
    expect(
      outcome.dashboardA.movements.some((row) => row.productName === outcome.productName),
    ).toBe(true);

    // Gudang baru tanpa data: seluruh kartu nol/kosong.
    expect(outcome.dashboardB.productCount).toBe(0);
    expect(outcome.dashboardB.lowCount).toBe(0);
    expect(outcome.dashboardB.receipts).toHaveLength(0);
    expect(outcome.dashboardB.docs).toHaveLength(0);
    expect(outcome.dashboardB.movements).toHaveLength(0);

    expect(outcome.expiringA.totalCount).toBe(1);
    expect(outcome.expiringA.items[0]?.warehouseId).toBe(outcome.whA);
    expect(outcome.expiringB.totalCount).toBe(1);
    expect(outcome.expiringB.items[0]?.warehouseId).not.toBe(outcome.whA);

    const expectedOldest = outcome.inTransitDocs
      .map((row) => row.date)
      .sort((a, b) => a.localeCompare(b))[0];
    expect(expectedOldest).toBe("1970-01-01");
    expect(outcome.summary.oldestDate).toBe(expectedOldest);
    const expectedDays = Math.max(
      0,
      Math.floor(
        (new Date(`${todayISO()}T00:00:00Z`).getTime() -
          new Date(`${expectedOldest}T00:00:00Z`).getTime()) /
          86_400_000,
      ),
    );
    expect(outcome.summary.oldestDays).toBe(expectedDays);
    expect(d(outcome.summary.totalQty).gte(3)).toBe(true);
  });

  it("tanpa dokumen in-transit, umur tertua null", async () => {
    const summary = await rollback(async (tx) => {
      const suffix = crypto.randomUUID().slice(0, 8);
      const wh = await insertWarehouse(tx, suffix, "Kosong");
      // Gudang sintetis ini tidak punya transfer; jika fixture lain punya
      // in-transit, hasil akan memakai dokumen itu — jadi uji bentuk
      // field hanya pada keadaan yang dapat dikendalikan di bawah.
      const docs = await tx
        .select({ id: stockDocuments.id })
        .from(stockDocuments)
        .where(
          and(
            eq(stockDocuments.companyId, ORG),
            eq(stockDocuments.type, "transfer"),
            eq(stockDocuments.status, "in_transit"),
          ),
        )
        .limit(1);
      const summary = await getInTransitSummary(tx, ORG);
      return { docs: docs.length, summary, warehouseId: wh.id };
    });
    if (summary.docs === 0) {
      expect(summary.summary.oldestDate).toBeNull();
      expect(summary.summary.oldestDays).toBeNull();
      expect(summary.summary.documents).toBe(0);
    } else {
      expect(summary.summary.oldestDate).not.toBeNull();
      expect(summary.summary.oldestDays).not.toBeNull();
    }
  });
});
