import { describe, expect, it } from "vitest";
import { and, eq, gt } from "drizzle-orm";
import { db } from "@/db";
import { products, stockBatches, stockOnHand, warehouses } from "@/db/schema";
import { createAdjustment } from "@/server/inventory";
import { AppError } from "@/lib/errors";
import { d } from "@/lib/money";
import { todayISO } from "@/lib/format";
import { makeRollbackTransaction } from "../helpers/rollback-transaction";

const ORG_ID = "01900000-0000-7000-8000-000000000001";
const USER_ID = "01900000-0000-7000-8000-000000000010";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const rollbackTransaction = makeRollbackTransaction(ORG_ID);

async function setupTwoBatches(tx: Tx) {
  const [warehouse] = await tx
    .select({ id: warehouses.id })
    .from(warehouses)
    .where(and(eq(warehouses.companyId, ORG_ID), eq(warehouses.isDefault, true)))
    .limit(1);
  expect(warehouse).toBeDefined();

  const [stock] = await tx
    .select({
      productId: stockOnHand.productId,
      name: products.name,
      costPrice: products.costPrice,
    })
    .from(stockOnHand)
    .innerJoin(products, eq(stockOnHand.productId, products.id))
    .where(
      and(
        eq(stockOnHand.companyId, ORG_ID),
        eq(stockOnHand.warehouseId, warehouse.id),
        gt(stockOnHand.qty, "20"),
        eq(products.trackSerial, false),
      ),
    )
    .limit(1);
  expect(stock).toBeDefined();

  await tx
    .update(products)
    .set({ trackBatch: true })
    .where(and(eq(products.companyId, ORG_ID), eq(products.id, stock.productId)));

  // Dua batch: yang lebih awal (FEFO) dan yang diklik pengguna.
  const [early, late] = await tx
    .insert(stockBatches)
    .values([
      {
        companyId: ORG_ID,
        productId: stock.productId,
        warehouseId: warehouse.id,
        batchNumber: "B-EARLY",
        expiryDate: "2026-01-01",
        qty: "2",
      },
      {
        companyId: ORG_ID,
        productId: stock.productId,
        warehouseId: warehouse.id,
        batchNumber: "B-LATE",
        expiryDate: "2027-01-01",
        qty: "10",
      },
    ])
    .returning({ id: stockBatches.id, batchNumber: stockBatches.batchNumber });

  await tx
    .update(stockOnHand)
    .set({ qty: "12" })
    .where(
      and(
        eq(stockOnHand.companyId, ORG_ID),
        eq(stockOnHand.warehouseId, warehouse.id),
        eq(stockOnHand.productId, stock.productId),
      ),
    );

  return { warehouse, stock, early, late };
}

describe("penyesuaian batch eksplisit (aksi kedaluwarsa)", () => {
  it("mengurangi batch yang diklik, bukan batch FEFO lain", async () => {
    const outcome = await rollbackTransaction(async (tx) => {
      const { warehouse, stock, early, late } = await setupTwoBatches(tx);

      await createAdjustment(tx, {
        companyId: ORG_ID,
        userId: USER_ID,
        warehouseId: warehouse.id,
        date: todayISO(),
        type: "expired",
        reason: "Batch kedaluwarsa dari tautan beranda",
        lines: [
          {
            productId: stock.productId,
            qty: 2,
            batchId: late.id,
          },
        ],
      });

      const batches = await tx
        .select({ id: stockBatches.id, qty: stockBatches.qty })
        .from(stockBatches)
        .where(
          and(
            eq(stockBatches.companyId, ORG_ID),
            eq(stockBatches.productId, stock.productId),
            eq(stockBatches.warehouseId, warehouse.id),
          ),
        );
      const [onHand] = await tx
        .select({ qty: stockOnHand.qty })
        .from(stockOnHand)
        .where(
          and(
            eq(stockOnHand.companyId, ORG_ID),
            eq(stockOnHand.warehouseId, warehouse.id),
            eq(stockOnHand.productId, stock.productId),
          ),
        );
      return {
        earlyQty: d(batches.find((row) => row.id === early.id)?.qty ?? 0),
        lateQty: d(batches.find((row) => row.id === late.id)?.qty ?? 0),
        onHand: d(onHand?.qty ?? 0),
      };
    });

    expect(outcome.earlyQty.toFixed(4)).toBe("2.0000");
    expect(outcome.lateQty.toFixed(4)).toBe("8.0000");
    expect(outcome.onHand.toFixed(4)).toBe("10.0000");
  });

  it("menolak qty yang melebihi batch terpilih", async () => {
    await expect(
      rollbackTransaction(async (tx) => {
        const { warehouse, stock, late } = await setupTwoBatches(tx);
        await createAdjustment(tx, {
          companyId: ORG_ID,
          userId: USER_ID,
          warehouseId: warehouse.id,
          date: todayISO(),
          type: "expired",
          reason: "Qty melebihi batch",
          lines: [
            {
              productId: stock.productId,
              qty: 11,
              batchId: late.id,
            },
          ],
        });
      }),
    ).rejects.toBeInstanceOf(AppError);
  });
});
