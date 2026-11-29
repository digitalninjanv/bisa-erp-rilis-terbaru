import { describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { stockMovements, stockOnHand, warehouses } from "@/db/schema";
import { listMovementExportPage } from "@/server/reports";
import { todayISO } from "@/lib/format";
import { makeRollbackTransaction } from "../helpers/rollback-transaction";

const ORG_ID = "01900000-0000-7000-8000-000000000001";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const rollbackTransaction = makeRollbackTransaction(ORG_ID);

async function seedMovements(tx: Tx, count: number) {
  const [warehouse] = await tx
    .select({ id: warehouses.id })
    .from(warehouses)
    .where(and(eq(warehouses.companyId, ORG_ID), eq(warehouses.isDefault, true)))
    .limit(1);
  const [stock] = await tx
    .select({ productId: stockOnHand.productId })
    .from(stockOnHand)
    .where(
      and(
        eq(stockOnHand.companyId, ORG_ID),
        eq(stockOnHand.warehouseId, warehouse.id),
      ),
    )
    .limit(1);
  expect(stock).toBeDefined();

  // now() adalah waktu mulai transaksi: semua baris berbagi timestamp
  // mikrodetik yang sama, tepat skenario batas halaman yang dulu hilang.
  await tx.insert(stockMovements).values(
    Array.from({ length: count }, () => ({
      companyId: ORG_ID,
      warehouseId: warehouse.id,
      productId: stock.productId,
      movementType: "adjustment",
      date: todayISO(),
      qty: "1",
      unitCost: "0",
      referenceNumber: "KEYTEST",
      reason: "uji keyset ekspor",
      createdAt: sql`now()`,
    })),
  );
  return { warehouseId: warehouse.id, productId: stock.productId };
}

describe("keyset ekspor gudang", () => {
  it("tidak kehilangan baris saat beberapa movement berbagi created_at yang sama", async () => {
    const result = await rollbackTransaction(async (tx) => {
      const { warehouseId, productId } = await seedMovements(tx, 5);
      const seen: string[] = [];
      let cursor: { createdAt: string; id: string } | null = null;
      for (let page = 0; page < 10; page += 1) {
        const chunk = await listMovementExportPage(
          tx,
          { companyId: ORG_ID, warehouseId, productId, q: "KEYTEST" },
          cursor,
          2,
        );
        seen.push(...chunk.rows.map((row) => row.id));
        cursor = chunk.nextCursor;
        if (!cursor) break;
      }
      return seen;
    });

    expect(result).toHaveLength(5);
    expect(new Set(result).size).toBe(5);
  });
});
