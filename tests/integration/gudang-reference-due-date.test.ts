import { describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { products, stockOnHand, stockReceipts, suppliers, warehouses } from "@/db/schema";
import { receiveStockAction } from "@/server/actions/inventory/penerimaan";
import { createReceipt, recordReceiptInvoiceNumber } from "@/server/inventory";
import { addDaysISO } from "@/lib/due-date";
import { todayISO } from "@/lib/format";
import { makeRollbackTransaction } from "../helpers/rollback-transaction";

vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/session", () => {
  const ctx = async () => ({
    company: { id: "01900000-0000-7000-8000-000000000001" },
    user: { id: "01900000-0000-7000-8000-000000000010" },
    role: "owner",
  });
  return { requirePermission: ctx, requirePermissionInModule: ctx, requireAuth: ctx };
});

const ORG_ID = "01900000-0000-7000-8000-000000000001";
const USER_ID = "01900000-0000-7000-8000-000000000010";
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const rollbackTransaction = makeRollbackTransaction(ORG_ID);

async function fixture(tx: Tx) {
  const [warehouse] = await tx
    .select()
    .from(warehouses)
    .where(and(eq(warehouses.companyId, ORG_ID), eq(warehouses.isDefault, true)))
    .limit(1);
  const [supplier] = await tx
    .select()
    .from(suppliers)
    .where(eq(suppliers.companyId, ORG_ID))
    .limit(1);
  const [product] = await tx
    .select({ id: products.id })
    .from(products)
    .where(and(eq(products.companyId, ORG_ID), eq(products.isActive, true)))
    .limit(1);
  expect(warehouse).toBeDefined();
  expect(supplier).toBeDefined();
  return { warehouse, supplier, product };
}

async function stockQty(tx: Tx, warehouseId: string, productId: string) {
  const [row] = await tx
    .select({ qty: stockOnHand.qty })
    .from(stockOnHand)
    .where(
      and(
        eq(stockOnHand.companyId, ORG_ID),
        eq(stockOnHand.warehouseId, warehouseId),
        eq(stockOnHand.productId, productId),
      ),
    );
  return row?.qty ?? "0";
}

describe("T1 — referensi pemasok wajib pada penerimaan pembelian", () => {
  it("aksi menolak pembelian tanpa nomor surat jalan/faktur dan tidak mengubah stok", async () => {
    await rollbackTransaction(async (tx) => {
      const f = await fixture(tx);
      const before = await stockQty(tx, f.warehouse.id, f.product.id);
      const result = await receiveStockAction({
        warehouseId: f.warehouse.id,
        supplierId: f.supplier.id,
        date: todayISO(),
        lines: [{ productId: f.product.id, qty: 2, unitCost: 10000 }],
      });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe("VALIDATION");
        expect(result.message).toMatch(/surat jalan|faktur/i);
      }
      expect(await stockQty(tx, f.warehouse.id, f.product.id)).toBe(before);
    });
  });

  it("titipan/bonus tetap bisa dicatat tanpa nomor faktur", async () => {
    await rollbackTransaction(async (tx) => {
      const f = await fixture(tx);
      const receipt = await createReceipt(tx, {
        companyId: ORG_ID,
        userId: USER_ID,
        warehouseId: f.warehouse.id,
        source: "bonus",
        date: todayISO(),
        lines: [{ productId: f.product.id, qty: 1, unitCost: 10000 }],
      });
      expect(receipt.number).toBeTruthy();
    });
  });

  it("nomor 'faktur menyusul' diterima, tapi pemakaian ulang untuk pemasok sama ditolak", async () => {
    await rollbackTransaction(async (tx) => {
      const f = await fixture(tx);
      const reference = `SJ-MENYUSUL-${crypto.randomUUID().slice(0, 8)}`;
      const first = await createReceipt(tx, {
        companyId: ORG_ID,
        userId: USER_ID,
        warehouseId: f.warehouse.id,
        supplierId: f.supplier.id,
        source: "purchase",
        supplierInvoiceNumber: reference,
        date: todayISO(),
        lines: [{ productId: f.product.id, qty: 1, unitCost: 10000 }],
      });
      expect(first.number).toBeTruthy();
      await expect(
        createReceipt(tx, {
          companyId: ORG_ID,
          userId: USER_ID,
          warehouseId: f.warehouse.id,
          supplierId: f.supplier.id,
          source: "purchase",
          supplierInvoiceNumber: reference.toLowerCase(),
          date: todayISO(),
          lines: [{ productId: f.product.id, qty: 1, unitCost: 10000 }],
        }),
      ).rejects.toMatchObject({ code: "VALIDATION", message: /sudah dipakai/ });
    });
  });
});

describe("T2 — koreksi tanggal faktur menghitung ulang jatuh tempo", () => {
  it("tanpa dueDate eksplisit, tempo mengikuti tanggal faktur baru + termin pemasok", async () => {
    await rollbackTransaction(async (tx) => {
      const f = await fixture(tx);
      await tx
        .update(suppliers)
        .set({ paymentTermDays: 7 })
        .where(and(eq(suppliers.companyId, ORG_ID), eq(suppliers.id, f.supplier.id)));
      const receipt = await createReceipt(tx, {
        companyId: ORG_ID,
        userId: USER_ID,
        warehouseId: f.warehouse.id,
        supplierId: f.supplier.id,
        source: "purchase",
        supplierInvoiceNumber: `INV-T2-${crypto.randomUUID().slice(0, 8)}`,
        supplierInvoiceDate: "2026-11-01",
        date: "2026-11-01",
        lines: [{ productId: f.product.id, qty: 1, unitCost: 10000 }],
      });
      const [before] = await tx
        .select({ dueDate: stockReceipts.dueDate })
        .from(stockReceipts)
        .where(eq(stockReceipts.id, receipt.id));
      expect(before?.dueDate).toBe("2026-11-08");

      const updated = await recordReceiptInvoiceNumber(tx, {
        companyId: ORG_ID,
        userId: USER_ID,
        receiptId: receipt.id,
        supplierInvoiceNumber: `INV-T2-BARU-${crypto.randomUUID().slice(0, 8)}`,
        supplierInvoiceDate: "2026-11-20",
      });
      expect(updated.dueDate).toBe(addDaysISO("2026-11-20", 7));
      const [after] = await tx
        .select({ dueDate: stockReceipts.dueDate })
        .from(stockReceipts)
        .where(eq(stockReceipts.id, receipt.id));
      expect(after?.dueDate).toBe("2026-11-27");
    });
  });

  it("dueDate eksplisit tetap dipakai (override operator)", async () => {
    await rollbackTransaction(async (tx) => {
      const f = await fixture(tx);
      await tx
        .update(suppliers)
        .set({ paymentTermDays: 7 })
        .where(and(eq(suppliers.companyId, ORG_ID), eq(suppliers.id, f.supplier.id)));
      const receipt = await createReceipt(tx, {
        companyId: ORG_ID,
        userId: USER_ID,
        warehouseId: f.warehouse.id,
        supplierId: f.supplier.id,
        source: "purchase",
        supplierInvoiceNumber: `INV-T2-OVR-${crypto.randomUUID().slice(0, 8)}`,
        supplierInvoiceDate: "2026-11-01",
        date: "2026-11-01",
        lines: [{ productId: f.product.id, qty: 1, unitCost: 10000 }],
      });
      const updated = await recordReceiptInvoiceNumber(tx, {
        companyId: ORG_ID,
        userId: USER_ID,
        receiptId: receipt.id,
        supplierInvoiceNumber: `INV-T2-OVR2-${crypto.randomUUID().slice(0, 8)}`,
        supplierInvoiceDate: "2026-12-20",
        dueDate: "2026-12-31",
      });
      expect(updated.dueDate).toBe("2026-12-31");
    });
  });
});
