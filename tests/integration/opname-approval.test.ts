import { describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  companySettings,
  journalEntries,
  opnameCountSessions,
  opnameCountSnapshot,
  products,
  stockDocuments,
  stockDocumentLines,
  stockMovements,
  stockOnHand,
  warehouses,
} from "@/db/schema";
import {
  applyStockMovement,
  approveOpname,
  createAdjustment,
  createOpname,
  listWarehouseApprovalInbox,
  rejectOpname,
  startOpnameCount,
} from "@/server/inventory";
import { createPurchaseRequest } from "@/server/purchase-requests";
import { AppError } from "@/lib/errors";
import { d } from "@/lib/money";
import { todayISO } from "@/lib/format";
import { makeRollbackTransaction } from "../helpers/rollback-transaction";

// Batch 1 Gudang (F-01/F-02/F-03/F-38): approval opname, alasan selisih
// per baris, snapshot/cutoff hitung, dan inbox persetujuan gudang.
// Semua skenario berjalan dalam transaksi rollback di perusahaan demo.

const ORG_ID = "01900000-0000-7000-8000-000000000001";
const MAKER = "01900000-0000-7000-8000-000000000010";
const CHECKER = "01900000-0000-7000-8000-000000000011";
const suffix = crypto.randomUUID().slice(0, 8);
const today = todayISO();

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const rollbackTransaction = makeRollbackTransaction(ORG_ID);

async function defaultWarehouse(tx: Tx) {
  const [warehouse] = await tx
    .select()
    .from(warehouses)
    .where(and(eq(warehouses.companyId, ORG_ID), eq(warehouses.isDefault, true)))
    .limit(1);
  expect(warehouse).toBeDefined();
  return warehouse;
}

async function setThresholds(
  tx: Tx,
  value: { opname: string | null; adjustment?: string | null },
) {
  await tx
    .update(companySettings)
    .set({
      opnameApprovalThreshold: value.opname,
      ...(value.adjustment !== undefined
        ? { adjustmentApprovalThreshold: value.adjustment }
        : {}),
    })
    .where(eq(companySettings.companyId, ORG_ID));
}

async function makeStockedProduct(
  tx: Tx,
  input: { warehouseId: string; cost: string; qty: string; label: string; openedAt?: Date },
) {
  const [product] = await tx
    .insert(products)
    .values({
      companyId: ORG_ID,
      sku: `OPN-APP-${input.label}-${suffix}`,
      name: `Produk Uji Opname ${input.label} ${suffix}`,
      costPrice: input.cost,
      salePrice: input.cost,
      trackStock: true,
    })
    .returning({ id: products.id, name: products.name });
  if (input.openedAt) {
    // Stempel pembukaan eksplisit (dipakai skenario snapshot): baris
    // stock_movements append-only tidak dapat di-update, jadi waktu
    // dibekukan saat INSERT.
    await tx.insert(stockOnHand).values({
      companyId: ORG_ID,
      warehouseId: input.warehouseId,
      productId: product.id,
      qty: input.qty,
    });
    await tx.insert(stockMovements).values({
      companyId: ORG_ID,
      warehouseId: input.warehouseId,
      productId: product.id,
      movementType: "opening",
      date: today,
      qty: input.qty,
      unitCost: input.cost,
      createdBy: MAKER,
      createdAt: input.openedAt,
    });
  } else {
    await applyStockMovement(tx, {
      companyId: ORG_ID,
      warehouseId: input.warehouseId,
      productId: product.id,
      delta: input.qty,
      unitCost: input.cost,
      movementType: "opening",
      userId: MAKER,
    });
  }
  return product;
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
    )
    .limit(1);
  return d(row?.qty ?? 0);
}

async function opnameJournal(tx: Tx, documentId: string) {
  const [entry] = await tx
    .select({ id: journalEntries.id })
    .from(journalEntries)
    .where(
      and(
        eq(journalEntries.companyId, ORG_ID),
        eq(journalEntries.sourceType, "opname"),
        eq(journalEntries.sourceId, documentId),
      ),
    )
    .limit(1);
  return entry;
}

async function opnameMovementCount(tx: Tx, documentId: string) {
  const rows = await tx
    .select({ id: stockMovements.id })
    .from(stockMovements)
    .where(
      and(
        eq(stockMovements.companyId, ORG_ID),
        eq(stockMovements.referenceType, "opname"),
        eq(stockMovements.referenceId, documentId),
      ),
    );
  return rows.length;
}

describe("approval opname (F-02)", () => {
  it("di atas ambang → pending tanpa stok/jurnal; pembuat tidak bisa approve sendiri; checker memposting sekali", async () => {
    await rollbackTransaction(async (tx) => {
      await setThresholds(tx, { opname: "1000" });
      const warehouse = await defaultWarehouse(tx);
      const product = await makeStockedProduct(tx, {
        warehouseId: warehouse.id,
        cost: "10000",
        qty: "10",
        label: "A",
      });

      const created = await createOpname(tx, {
        companyId: ORG_ID,
        userId: MAKER,
        warehouseId: warehouse.id,
        date: today,
        lines: [{ productId: product.id, countedQty: 0, reason: "Barang hilang" }],
      });
      expect(created.status).toBe("pending");

      // Pending = belum ada gerakan/jurnal; stok fisik belum berubah.
      expect((await stockQty(tx, warehouse.id, product.id)).toFixed(2)).toBe("10.00");
      expect(await opnameJournal(tx, created.id)).toBeUndefined();
      expect(await opnameMovementCount(tx, created.id)).toBe(0);

      const [doc] = await tx
        .select()
        .from(stockDocuments)
        .where(eq(stockDocuments.id, created.id));
      expect(doc.status).toBe("pending");
      expect(d(doc.total).toFixed(2)).toBe("100000.00");
      const [line] = await tx
        .select()
        .from(stockDocumentLines)
        .where(eq(stockDocumentLines.documentId, doc.id));
      expect(line.reason).toBe("Barang hilang");
      expect(d(line.systemQty ?? "0").toFixed(2)).toBe("10.00");
      expect(d(line.qty).toFixed(2)).toBe("-10.00");

      await expect(
        approveOpname(tx, { companyId: ORG_ID, userId: MAKER, documentId: doc.id }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      const approved = await approveOpname(tx, {
        companyId: ORG_ID,
        userId: CHECKER,
        documentId: doc.id,
      });
      expect(approved.status).toBe("posted");
      expect((await stockQty(tx, warehouse.id, product.id)).toFixed(2)).toBe("0.00");
      expect(await opnameMovementCount(tx, doc.id)).toBe(1);
      expect(await opnameJournal(tx, doc.id)).toBeDefined();

      const [posted] = await tx
        .select()
        .from(stockDocuments)
        .where(eq(stockDocuments.id, doc.id));
      expect(posted.status).toBe("posted");
      expect(posted.approvedBy).toBe(CHECKER);
      expect(posted.approvedAt).not.toBeNull();
      expect(posted.postedAt).not.toBeNull();

      await expect(
        approveOpname(tx, { companyId: ORG_ID, userId: CHECKER, documentId: doc.id }),
      ).rejects.toBeInstanceOf(AppError);
    });
  });

  it("GUD-02: stok bergerak setelah hitung — termasuk baris selisih nol — memblokir approval", async () => {
    await rollbackTransaction(async (tx) => {
      await setThresholds(tx, { opname: "1000" });
      const warehouse = await defaultWarehouse(tx);
      // Produk A dihitung cocok (tidak punya baris dokumen); produk B
      // selisih. Tanpa snapshot lengkap, drift pada A tak terlihat.
      const productA = await makeStockedProduct(tx, {
        warehouseId: warehouse.id,
        cost: "10000",
        qty: "10",
        label: "ZERO-DIFF",
      });
      const productB = await makeStockedProduct(tx, {
        warehouseId: warehouse.id,
        cost: "10000",
        qty: "10",
        label: "DIFF",
      });

      const created = await createOpname(tx, {
        companyId: ORG_ID,
        userId: MAKER,
        warehouseId: warehouse.id,
        date: today,
        lines: [
          { productId: productA.id, countedQty: 10 },
          { productId: productB.id, countedQty: 0, reason: "Barang hilang" },
        ],
      });
      expect(created.status).toBe("pending");

      const [doc] = await tx
        .select()
        .from(stockDocuments)
        .where(eq(stockDocuments.id, created.id));
      expect(doc.countSnapshot).toHaveLength(2);
      expect(doc.countSnapshot?.find((row) => row.productId === productA.id)).toMatchObject({
        countedQty: "10.0000",
        systemQty: "10.0000",
      });

      // Stok A bergerak setelah dokumen pending dibuat. A tidak punya
      // baris stock_document_lines, jadi hanya snapshot lengkap yang
      // dapat mendeteksinya.
      await applyStockMovement(tx, {
        companyId: ORG_ID,
        warehouseId: warehouse.id,
        productId: productA.id,
        delta: "1",
        unitCost: "10000",
        movementType: "adjustment",
        userId: MAKER,
      });

      await expect(
        approveOpname(tx, { companyId: ORG_ID, userId: CHECKER, documentId: doc.id }),
      ).rejects.toMatchObject({ code: "CONFLICT" });

      expect((await stockQty(tx, warehouse.id, productA.id)).toFixed(2)).toBe("11.00");
      expect((await stockQty(tx, warehouse.id, productB.id)).toFixed(2)).toBe("10.00");
      expect(await opnameMovementCount(tx, doc.id)).toBe(0);
    });
  });

  it("INV-02: AVCO dihitung ulang setelah movement opname (bukan HPP beku)", async () => {
    await rollbackTransaction(async (tx) => {
      await setThresholds(tx, { opname: "1000" });
      const warehouse = await defaultWarehouse(tx);
      const [otherWarehouse] = await tx
        .insert(warehouses)
        .values({
          companyId: ORG_ID,
          code: `GD-OPN-AVCO-${crypto.randomUUID().slice(0, 6)}`,
          name: "Gudang Lain Uji AVCO Opname",
        })
        .returning();
      const product = await makeStockedProduct(tx, {
        warehouseId: warehouse.id,
        cost: "10000",
        qty: "10",
        label: "AVCO",
      });

      const created = await createOpname(tx, {
        companyId: ORG_ID,
        userId: MAKER,
        warehouseId: warehouse.id,
        date: today,
        lines: [{ productId: product.id, countedQty: 5, reason: "Lima unit rusak" }],
      });
      expect(created.status).toBe("pending");

      // Pembelian di gudang lain mengubah AVCO global tanpa mengubah
      // stok gudang yang dihitung — drift checker opname tidak terpicu.
      await applyStockMovement(tx, {
        companyId: ORG_ID,
        warehouseId: otherWarehouse.id,
        productId: product.id,
        delta: "10",
        unitCost: "20000",
        movementType: "purchase",
        userId: MAKER,
      });
      const [beforeApproval] = await tx
        .select({ costPrice: products.costPrice })
        .from(products)
        .where(eq(products.id, product.id));
      expect(d(beforeApproval.costPrice).toFixed(2)).toBe("15000.00");

      await approveOpname(tx, {
        companyId: ORG_ID,
        userId: CHECKER,
        documentId: created.id,
      });

      const movements = await tx
        .select({ qty: stockMovements.qty, unitCost: stockMovements.unitCost })
        .from(stockMovements)
        .where(eq(stockMovements.productId, product.id));
      const ledgerQty = movements.reduce((acc, row) => acc.plus(d(row.qty)), d(0));
      const ledgerValue = movements.reduce(
        (acc, row) => acc.plus(d(row.qty).mul(d(row.unitCost))),
        d(0),
      );
      const [afterApproval] = await tx
        .select({ costPrice: products.costPrice })
        .from(products)
        .where(eq(products.id, product.id));

      expect(ledgerQty.toFixed(4)).toBe("15.0000");
      expect(ledgerValue.toFixed(4)).toBe("250000.0000");
      // 250.000 / 15 = 16.666,6667 — tanpa recompute AVCO tertinggal
      // di 15.000 dan nilai persediaan (225.000) menyimpang dari GL.
      expect(d(afterApproval.costPrice).toFixed(4)).toBe("16666.6667");
    });
  });

  it("tolak pending → rejected beralasan tanpa stok/jurnal", async () => {
    await rollbackTransaction(async (tx) => {
      await setThresholds(tx, { opname: "1000" });
      const warehouse = await defaultWarehouse(tx);
      const product = await makeStockedProduct(tx, {
        warehouseId: warehouse.id,
        cost: "10000",
        qty: "5",
        label: "B",
      });
      const created = await createOpname(tx, {
        companyId: ORG_ID,
        userId: MAKER,
        warehouseId: warehouse.id,
        date: today,
        lines: [{ productId: product.id, countedQty: 0, reason: "Rak kosong" }],
      });
      expect(created.status).toBe("pending");

      const rejected = await rejectOpname(tx, {
        companyId: ORG_ID,
        userId: CHECKER,
        documentId: created.id,
        reason: "Salah hitung — hitung ulang",
      });
      expect(rejected.status).toBe("rejected");
      expect((await stockQty(tx, warehouse.id, product.id)).toFixed(2)).toBe("5.00");
      expect(await opnameJournal(tx, created.id)).toBeUndefined();
      expect(await opnameMovementCount(tx, created.id)).toBe(0);

      const [doc] = await tx
        .select()
        .from(stockDocuments)
        .where(eq(stockDocuments.id, created.id));
      expect(doc.status).toBe("rejected");
      expect(doc.rejectionReason).toBe("Salah hitung — hitung ulang");
    });
  });

  it("ambang kosong → langsung posted seperti perilaku lama", async () => {
    await rollbackTransaction(async (tx) => {
      await setThresholds(tx, { opname: null });
      const warehouse = await defaultWarehouse(tx);
      const product = await makeStockedProduct(tx, {
        warehouseId: warehouse.id,
        cost: "10000",
        qty: "4",
        label: "C",
      });
      const created = await createOpname(tx, {
        companyId: ORG_ID,
        userId: MAKER,
        warehouseId: warehouse.id,
        date: today,
        lines: [{ productId: product.id, countedQty: 0, reason: "Stok habis" }],
      });
      expect(created.status).toBe("posted");
      expect((await stockQty(tx, warehouse.id, product.id)).toFixed(2)).toBe("0.00");
      expect(await opnameJournal(tx, created.id)).toBeDefined();
    });
  });

  it("alasan per baris tersimpan apa adanya untuk setiap baris selisih", async () => {
    await rollbackTransaction(async (tx) => {
      await setThresholds(tx, { opname: "1000000" });
      const warehouse = await defaultWarehouse(tx);
      const first = await makeStockedProduct(tx, {
        warehouseId: warehouse.id,
        cost: "1000",
        qty: "10",
        label: "D1",
      });
      const second = await makeStockedProduct(tx, {
        warehouseId: warehouse.id,
        cost: "1000",
        qty: "8",
        label: "D2",
      });
      const created = await createOpname(tx, {
        companyId: ORG_ID,
        userId: MAKER,
        warehouseId: warehouse.id,
        date: today,
        lines: [
          { productId: first.id, countedQty: 9, reason: "Satu unit rusak" },
          { productId: second.id, countedQty: 10, reason: "Salah input penerimaan" },
        ],
      });
      const lines = await tx
        .select()
        .from(stockDocumentLines)
        .where(eq(stockDocumentLines.documentId, created.id));
      const reasonByProduct = new Map(lines.map((line) => [line.productId, line.reason]));
      expect(reasonByProduct.get(first.id)).toBe("Satu unit rusak");
      expect(reasonByProduct.get(second.id)).toBe("Salah input penerimaan");
    });
  });
});

describe("penarikan opname pending oleh pembuat", () => {
  it("pembuat dapat menarik dokumennya sendiri tanpa movement/jurnal", async () => {
    await rollbackTransaction(async (tx) => {
      await setThresholds(tx, { opname: "1000" });
      const warehouse = await defaultWarehouse(tx);
      const product = await makeStockedProduct(tx, {
        warehouseId: warehouse.id,
        cost: "10000",
        qty: "5",
        label: "B2",
      });
      const created = await createOpname(tx, {
        companyId: ORG_ID,
        userId: MAKER,
        warehouseId: warehouse.id,
        date: today,
        lines: [{ productId: product.id, countedQty: 0, reason: "Salah hitung" }],
      });
      expect(created.status).toBe("pending");

      const withdrawn = await rejectOpname(tx, {
        companyId: ORG_ID,
        userId: MAKER,
        documentId: created.id,
        reason: "Ditarik pembuat untuk hitung ulang",
      });
      expect(withdrawn.status).toBe("rejected");
      expect((await stockQty(tx, warehouse.id, product.id)).toFixed(2)).toBe("5.00");
      expect(await opnameJournal(tx, created.id)).toBeUndefined();
      expect(await opnameMovementCount(tx, created.id)).toBe(0);
    });
  });
});

describe("snapshot/cutoff opname (F-01)", () => {
  it("stok berubah setelah sesi dimulai tidak dihitung ganda saat hitung fisik mengikuti stok terkini", async () => {
    await rollbackTransaction(async (tx) => {
      await setThresholds(tx, { opname: "1000000" });
      const warehouse = await defaultWarehouse(tx);
      const product = await makeStockedProduct(tx, {
        warehouseId: warehouse.id,
        cost: "1000",
        qty: "10",
        label: "E",
        // Urutan waktu nyata: movement pembukaan terjadi SEBELUM sesi
        // hitung, sehingga hanya penjualan setelah hitung yang menjadi
        // pengecualian.
        openedAt: new Date(Date.now() - 120_000),
      });

      const session = await startOpnameCount(tx, {
        companyId: ORG_ID,
        userId: MAKER,
        warehouseId: warehouse.id,
      });
      const snapshots = await tx
        .select()
        .from(opnameCountSnapshot)
        .where(
          and(
            eq(opnameCountSnapshot.companyId, ORG_ID),
            eq(opnameCountSnapshot.sessionId, session.id),
            eq(opnameCountSnapshot.productId, product.id),
          ),
        );
      expect(snapshots).toHaveLength(1);
      expect(d(snapshots[0].systemQty).toFixed(2)).toBe("10.00");

      // Simulasikan hitung berjalan lama: snapshots. Mulai waktu sesi
      // dimundurkan agar movement berikutnya jelas "setelah hitung mulai".
      await tx
        .update(opnameCountSessions)
        .set({ startedAt: new Date(Date.now() - 60_000) })
        .where(eq(opnameCountSessions.id, session.id));
      await applyStockMovement(tx, {
        companyId: ORG_ID,
        warehouseId: warehouse.id,
        productId: product.id,
        delta: "-2",
        unitCost: "1000",
        movementType: "sale",
        referenceType: "sale",
        referenceNumber: `SALE-${suffix}`,
        userId: MAKER,
      });
      expect((await stockQty(tx, warehouse.id, product.id)).toFixed(2)).toBe("8.00");

      // Hitung fisik 8 (mengikuti stok terkini setelah penjualan) →
      // delta 0. Snapshot 10 tidak boleh dipakai sebagai basis delta:
      // 8 − 10 = −2 akan mengurangi stok menjadi 6 dan mencatat jurnal
      // selisih palsu, padahal fisik sudah 8.
      const created = await createOpname(tx, {
        companyId: ORG_ID,
        userId: MAKER,
        warehouseId: warehouse.id,
        date: today,
        sessionId: session.id,
        acknowledgeMovements: true,
        lines: [{ productId: product.id, countedQty: 8 }],
      });
      expect(created.status).toBe("posted");
      expect((await stockQty(tx, warehouse.id, product.id)).toFixed(2)).toBe("8.00");
      expect(await opnameMovementCount(tx, created.id)).toBe(0);

      const [doc] = await tx
        .select()
        .from(stockDocuments)
        .where(eq(stockDocuments.id, created.id));
      expect(doc.countStartedAt).not.toBeNull();
      expect(doc.countExceptions).toHaveLength(1);
      expect(doc.countExceptions?.[0]?.productId).toBe(product.id);
      // INV-01: semantik yang disepakati adalah stok TERKINI saat
      // submit; snapshot sesi hanya dipakai sebagai pengecualian yang
      // wajib diperiksa, bukan basis delta.
      expect(doc.countSnapshot?.[0]?.systemSource).toBe("current");

      const [usedSession] = await tx
        .select()
        .from(opnameCountSessions)
        .where(eq(opnameCountSessions.id, session.id));
      expect(usedSession.status).toBe("used");
      expect(usedSession.documentId).toBe(created.id);
    });
  });

  it("movement setelah mulai tanpa acknowledge → CONFLICT; dengan acknowledge → posted + countExceptions", async () => {
    await rollbackTransaction(async (tx) => {
      await setThresholds(tx, { opname: "1000000" });
      const warehouse = await defaultWarehouse(tx);
      const product = await makeStockedProduct(tx, {
        warehouseId: warehouse.id,
        cost: "1000",
        qty: "10",
        label: "F",
        // Sama seperti skenario E: pembukaan mendahului sesi hitung.
        openedAt: new Date(Date.now() - 120_000),
      });
      const session = await startOpnameCount(tx, {
        companyId: ORG_ID,
        userId: MAKER,
        warehouseId: warehouse.id,
        categoryId: null,
      });
      await tx
        .update(opnameCountSessions)
        .set({ startedAt: new Date(Date.now() - 60_000) })
        .where(eq(opnameCountSessions.id, session.id));
      await applyStockMovement(tx, {
        companyId: ORG_ID,
        warehouseId: warehouse.id,
        productId: product.id,
        delta: "-1",
        unitCost: "1000",
        movementType: "sale",
        referenceType: "sale",
        referenceNumber: `SALE-CONFLICT-${suffix}`,
        userId: MAKER,
      });

      await expect(
        createOpname(tx, {
          companyId: ORG_ID,
          userId: MAKER,
          warehouseId: warehouse.id,
          date: today,
          sessionId: session.id,
          lines: [{ productId: product.id, countedQty: 10 }],
        }),
      ).rejects.toMatchObject({
        code: "CONFLICT",
        message: expect.stringContaining("1 pergerakan"),
      });

      const created = await createOpname(tx, {
        companyId: ORG_ID,
        userId: MAKER,
        warehouseId: warehouse.id,
        date: today,
        sessionId: session.id,
        acknowledgeMovements: true,
        lines: [{ productId: product.id, countedQty: 10 }],
      });
      expect(created.status).toBe("posted");
      // Hitungan 10 adalah klaim fisik pada saat submit (stok sistem 9
      // setelah penjualan). Delta +1 benar untuk klaim itu; exception
      // penjualan tetap tercatat agar checker bisa menilai.
      expect((await stockQty(tx, warehouse.id, product.id)).toFixed(2)).toBe("10.00");
      const [doc] = await tx
        .select()
        .from(stockDocuments)
        .where(eq(stockDocuments.id, created.id));
      expect(doc.countExceptions).toHaveLength(1);
      expect(doc.countExceptions?.[0]?.type).toBe("sale");
      expect(doc.countExceptions?.[0]?.referenceNumber).toBe(`SALE-CONFLICT-${suffix}`);
    });
  });
});

describe("serialisasi opname pending (F-01/P1)", () => {
  it("menolak opname baru selama masih ada opname pending di gudang yang sama", async () => {
    await rollbackTransaction(async (tx) => {
      await setThresholds(tx, { opname: "0" });
      const warehouse = await defaultWarehouse(tx);
      const first = await makeStockedProduct(tx, {
        warehouseId: warehouse.id,
        cost: "1000",
        qty: "10",
        label: "G",
      });
      const second = await makeStockedProduct(tx, {
        warehouseId: warehouse.id,
        cost: "1000",
        qty: "10",
        label: "H",
      });

      const pending = await createOpname(tx, {
        companyId: ORG_ID,
        userId: MAKER,
        warehouseId: warehouse.id,
        date: today,
        notes: "pending pertama",
        lines: [{ productId: first.id, countedQty: 5, reason: "Hitung pertama" }],
      });
      expect(pending.status).toBe("pending");

      await expect(
        createOpname(tx, {
          companyId: ORG_ID,
          userId: MAKER,
          warehouseId: warehouse.id,
          date: today,
          notes: "pending kedua",
          lines: [{ productId: second.id, countedQty: 5, reason: "Hitung kedua" }],
        }),
      ).rejects.toMatchObject({ code: "CONFLICT" });
    });
  });
});

describe("inbox persetujuan gudang (F-38)", () => {
  it("mengagregasi penyesuaian pending, opname pending, dan PR submitted", async () => {
    await rollbackTransaction(async (tx) => {
      await setThresholds(tx, { opname: "1000", adjustment: "1000" });
      const warehouse = await defaultWarehouse(tx);
      const product = await makeStockedProduct(tx, {
        warehouseId: warehouse.id,
        cost: "10000",
        qty: "10",
        label: "G",
      });

      const adjustment = await createAdjustment(tx, {
        companyId: ORG_ID,
        userId: MAKER,
        warehouseId: warehouse.id,
        date: today,
        type: "adjustment",
        reason: "Uji inbox penyesuaian",
        lines: [{ productId: product.id, qty: "-1" }],
      });
      expect(adjustment.status).toBe("pending");

      const opname = await createOpname(tx, {
        companyId: ORG_ID,
        userId: MAKER,
        warehouseId: warehouse.id,
        date: today,
        lines: [{ productId: product.id, countedQty: 8, reason: "Uji inbox opname" }],
      });
      expect(opname.status).toBe("pending");

      const request = await createPurchaseRequest(tx, {
        companyId: ORG_ID,
        userId: MAKER,
        date: today,
        notes: "Uji inbox PR",
        lines: [{ productId: product.id, qty: "1", estimatedPrice: "25000" }],
      });
      expect(request.status).toBe("submitted");

      const inbox = await listWarehouseApprovalInbox(tx, ORG_ID);
      const mine = inbox.filter((row) =>
        [adjustment.id, opname.id, request.id].includes(row.id),
      );
      expect(mine).toHaveLength(3);
      expect(mine.find((row) => row.id === adjustment.id)?.kind).toBe("stock_adjustment");
      expect(mine.find((row) => row.id === opname.id)?.kind).toBe("opname");
      expect(mine.find((row) => row.id === request.id)?.kind).toBe("purchase_request");
      expect(mine.find((row) => row.id === opname.id)?.amount).toBe("20000.0000");
      expect(mine.find((row) => row.id === request.id)?.amount).toBe("25000.0000");
      expect(mine.every((row) => row.ageDays >= 0)).toBe(true);
    });
  });
});
