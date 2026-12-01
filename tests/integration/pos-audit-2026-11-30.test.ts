import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { adminSql } from "@/db/admin";
import { withCompany, withCompanyReadOnly } from "@/db/tenant";
import {
  auditLog,
  cashMovements,
  companySettings,
  customerGroupPrices,
  customerGroups,
  customers,
  outbox,
  partyCredits,
  partyPayments,
  paymentMethods,
  posPromotions,
  products,
  saleLines,
  salePayments,
  sales,
  warehouses,
} from "@/db/schema";
import { d } from "@/lib/money";
import { todayISO } from "@/lib/format";
import { seedChartOfAccounts } from "@/server/accounting";
import {
  closeCashSession,
  createSale,
  createSaleReturn,
  openCashSession,
  payReceivable,
  previewCashSession,
  quoteCart,
  voidReceivablePayment,
  voidSale,
} from "@/server/pos";
import { postOfflineReviewItem } from "@/server/pos-offline";
import { listRecentPartyPayments } from "@/server/reports";
import type { OfflineSalePayload } from "@/lib/pos-offline";
import { wipeCompanyRows } from "../helpers/wipe-company";

// =====================================================================
// Audit menyeluruh 2026-11-30 — POS-01..POS-08.
// Perusahaan fixture khusus (bukan perusahaan demo) agar residu tidak
// mengontaminasi suite lain.
// =====================================================================

type Fixture = {
  companyId: string;
  userId: string;
  warehouseId: string;
  cashMethodId: string;
  cash2MethodId: string;
  creditMethodId: string;
  productId: string;
  customerId: string;
  groupId: string;
  promotionId: string;
  sessionId: string;
  cashAccountId: string;
};

async function seedFixture(label: string): Promise<Fixture> {
  const companyId = crypto.randomUUID();
  const userId = `pos-audit-${label}-${crypto.randomUUID()}`;
  let fixture!: Fixture;
  await withCompany(companyId, async (tx) => {
    const map = await seedChartOfAccounts(tx, companyId);
    await tx.insert(companySettings).values({
      companyId,
      legalName: `POS Audit ${label}`,
      taxEnabled: false,
      roundingMode: "none",
      posDiscountThresholdPercent: "10",
    });
    const [warehouse] = await tx
      .insert(warehouses)
      .values({ companyId, code: "MAIN", name: "Utama", isDefault: true })
      .returning();
    const methods = await tx
      .insert(paymentMethods)
      .values([
        { companyId, code: "CASH", name: "Tunai", type: "cash", accountId: map.cash },
        { companyId, code: "CASH2", name: "Tunai 2", type: "cash", accountId: map.cash },
        { companyId, code: "CREDIT", name: "Utang", type: "credit", accountId: map.receivable },
      ])
      .returning();
    const [product] = await tx
      .insert(products)
      .values({
        companyId,
        sku: `AUD-${label}`,
        name: `Produk ${label}`,
        salePrice: "10000",
        costPrice: "4000",
        trackStock: false,
      })
      .returning();
    const [group] = await tx
      .insert(customerGroups)
      .values({ companyId, name: `Grosir ${label}`, roundingStep: 0, roundCashTotal: false })
      .returning();
    await tx.insert(customerGroupPrices).values({
      companyId,
      groupId: group.id,
      productId: product.id,
      ruleType: "percent",
      value: "10",
    });
    const [customer] = await tx
      .insert(customers)
      .values({
        companyId,
        code: `CUST-${label}`,
        name: `Pelanggan ${label}`,
        groupId: null,
        creditLimit: "1000000",
        creditLimitUnlimited: false,
      })
      .returning();
    const [promotion] = await tx
      .insert(posPromotions)
      .values({
        companyId,
        name: `Promo ${label}`,
        type: "percent",
        value: "20",
        minSubtotal: "0",
        active: true,
      })
      .returning();
    const session = await openCashSession(tx, { companyId, userId, openingCash: 0 });
    fixture = {
      companyId,
      userId,
      warehouseId: warehouse.id,
      cashMethodId: methods[0].id,
      cash2MethodId: methods[1].id,
      creditMethodId: methods[2].id,
      productId: product.id,
      customerId: customer.id,
      groupId: group.id,
      promotionId: promotion.id,
      sessionId: session.id,
      cashAccountId: map.cash,
    };
  });
  return fixture;
}

let main: Fixture;
let refundOnly: Fixture;

beforeAll(async () => {
  main = await seedFixture("main");
  refundOnly = await seedFixture("nosession");
}, 120_000);

afterAll(async () => {
  for (const fixture of [main, refundOnly]) {
    if (fixture?.companyId) await wipeCompanyRows(adminSql, fixture.companyId);
  }
});

function creditSale(f: Fixture, qty = 2, overrides: { customerId?: string; groupId?: string | null } = {}) {
  return withCompany(f.companyId, (tx) =>
    createSale(tx, {
      companyId: f.companyId,
      userId: f.userId,
      warehouseId: f.warehouseId,
      customerId: overrides.customerId ?? f.customerId,
      groupId: overrides.groupId ?? null,
      date: todayISO(),
      dueDate: todayISO(),
      lines: [{ productId: f.productId, qty }],
      payments: [{ methodId: f.creditMethodId, amount: 10000 * qty }],
      idempotencyKey: crypto.randomUUID(),
    }),
  );
}

function cashSale(f: Fixture, qty = 1) {
  return withCompany(f.companyId, (tx) =>
    createSale(tx, {
      companyId: f.companyId,
      userId: f.userId,
      warehouseId: f.warehouseId,
      date: todayISO(),
      lines: [{ productId: f.productId, qty }],
      payments: [
        { methodId: f.cashMethodId, amount: 10000 * qty, tendered: 10000 * qty },
      ],
      idempotencyKey: crypto.randomUUID(),
    }),
  );
}

describe("POS-01 void penjualan berpiutang", () => {
  it("mengembalikan pembayaran piutang tunai ke laci pada void penjualan", async () => {
    const sale = await creditSale(main);
    await withCompany(main.companyId, (tx) =>
      payReceivable(tx, {
        companyId: main.companyId,
        userId: main.userId,
        saleId: sale.id,
        date: todayISO(),
        amount: 8000,
        accountId: main.cashAccountId,
        idempotencyKey: crypto.randomUUID(),
      }),
    );
    await withCompany(main.companyId, (tx) =>
      voidSale(tx, {
        companyId: main.companyId,
        userId: main.userId,
        saleId: sale.id,
        reason: "Salah pelanggan",
      }),
    );

    const rows = await withCompanyReadOnly(main.companyId, (tx) =>
      tx
        .select({ type: cashMovements.type, amount: cashMovements.amount, referenceType: cashMovements.referenceType })
        .from(cashMovements)
        .where(eq(cashMovements.sessionId, main.sessionId)),
    );
    expect(
      rows
        .filter((row) => row.referenceType === "sale_void")
        .reduce((sum, row) => sum + Number(row.amount), 0),
    ).toBe(-8000);
    // Penerimaan +8.000 dan refund −8.000 bersih nol: laci kembali seperti
    // sebelum pembayaran piutang.
    expect(rows.reduce((sum, row) => sum + Number(row.amount), 0)).toBe(0);
    const [voided] = await withCompanyReadOnly(main.companyId, (tx) =>
      tx.select({ status: sales.status }).from(sales).where(eq(sales.id, sale.id)),
    );
    expect(voided.status).toBe("void");
  });

  it("mengembalikan seluruh uang tunai termasuk kelebihan yang menjadi kredit", async () => {
    const sale = await creditSale(main, 1);
    await withCompany(main.companyId, (tx) =>
      payReceivable(tx, {
        companyId: main.companyId,
        userId: main.userId,
        saleId: sale.id,
        date: todayISO(),
        amount: 15000,
        accountId: main.cashAccountId,
        idempotencyKey: crypto.randomUUID(),
      }),
    );
    await withCompany(main.companyId, (tx) =>
      voidSale(tx, {
        companyId: main.companyId,
        userId: main.userId,
        saleId: sale.id,
        reason: "Salah input",
      }),
    );
    const movements = await withCompanyReadOnly(main.companyId, (tx) =>
      tx
        .select({ amount: cashMovements.amount, referenceType: cashMovements.referenceType })
        .from(cashMovements)
        .where(eq(cashMovements.referenceId, sale.id)),
    );
    expect(
      movements
        .filter((row) => row.referenceType === "sale_void")
        .reduce((sum, row) => sum + Number(row.amount), 0),
    ).toBe(-15000);
    const credits = await withCompanyReadOnly(main.companyId, (tx) =>
      tx.select({ status: partyCredits.status }).from(partyCredits).where(eq(partyCredits.companyId, main.companyId)),
    );
    expect(credits.every((row) => row.status === "void")).toBe(true);
  });

  it("menolak void penjualan bila kredit kelebihan bayarnya sudah terpakai", async () => {
    const origin = await creditSale(main);
    await withCompany(main.companyId, (tx) =>
      payReceivable(tx, {
        companyId: main.companyId,
        userId: main.userId,
        saleId: origin.id,
        date: todayISO(),
        amount: 30000,
        accountId: main.cashAccountId,
        idempotencyKey: crypto.randomUUID(),
      }),
    );
    const [credit] = await withCompanyReadOnly(main.companyId, (tx) =>
      tx
        .select()
        .from(partyCredits)
        .where(and(eq(partyCredits.companyId, main.companyId), eq(partyCredits.status, "open"))),
    );
    expect(d(credit.amount).toNumber()).toBe(10000);

    const second = await creditSale(main, 1);
    await withCompany(main.companyId, (tx) =>
      payReceivable(tx, {
        companyId: main.companyId,
        userId: main.userId,
        saleId: second.id,
        date: todayISO(),
        amount: 10000,
        creditId: credit.id,
        idempotencyKey: crypto.randomUUID(),
      }),
    );

    await expect(
      withCompany(main.companyId, (tx) =>
        voidSale(tx, {
          companyId: main.companyId,
          userId: main.userId,
          saleId: origin.id,
          reason: "Batal",
        }),
      ),
    ).rejects.toMatchObject({ code: "INVALID_STATE" });
    const [stillPosted] = await withCompanyReadOnly(main.companyId, (tx) =>
      tx.select({ status: sales.status }).from(sales).where(eq(sales.id, origin.id)),
    );
    expect(stillPosted.status).toBe("completed");
  });

  it("menolak void tunai bila tidak ada sesi laci yang dapat mencatat refund", async () => {
    const sale = await cashSale(refundOnly, 1);
    const preview = await withCompanyReadOnly(refundOnly.companyId, (tx) =>
      previewCashSession(tx, {
        companyId: refundOnly.companyId,
        userId: refundOnly.userId,
        sessionId: refundOnly.sessionId,
      }),
    );
    await withCompany(refundOnly.companyId, (tx) =>
      closeCashSession(tx, {
        companyId: refundOnly.companyId,
        userId: refundOnly.userId,
        sessionId: refundOnly.sessionId,
        countedCash: preview.expected.toNumber(),
      }),
    );

    await expect(
      withCompany(refundOnly.companyId, (tx) =>
        voidSale(tx, {
          companyId: refundOnly.companyId,
          userId: `${refundOnly.userId}-other`,
          saleId: sale.id,
          reason: "Batal",
        }),
      ),
    ).rejects.toMatchObject({ code: "INVALID_STATE" });
  });
});

describe("POS-02 void penerimaan piutang setelah retur", () => {
  it("menolak void pembayaran bila penjualan sudah memiliki retur posted", async () => {
    const sale = await creditSale(main);
    const payment = await withCompany(main.companyId, (tx) =>
      payReceivable(tx, {
        companyId: main.companyId,
        userId: main.userId,
        saleId: sale.id,
        date: todayISO(),
        amount: 20000,
        accountId: main.cashAccountId,
        idempotencyKey: crypto.randomUUID(),
      }),
    );
    const [paymentRow] = await withCompanyReadOnly(main.companyId, (tx) =>
      tx.select().from(partyPayments).where(eq(partyPayments.number, payment.number)),
    );
    await withCompany(main.companyId, (tx) =>
      createSaleReturn(tx, {
        companyId: main.companyId,
        userId: main.userId,
        saleId: sale.id,
        idempotencyKey: crypto.randomUUID(),
        date: todayISO(),
        reason: "Sebagian rusak",
        refundMethod: "store_credit",
        type: "return",
        lines: [{ productId: main.productId, qty: 1 }],
      }),
    );

    await expect(
      withCompany(main.companyId, (tx) =>
        voidReceivablePayment(tx, {
          companyId: main.companyId,
          userId: main.userId,
          paymentId: paymentRow.id,
          reason: "Batal bayar",
        }),
      ),
    ).rejects.toMatchObject({ code: "INVALID_STATE" });

    const [stillPosted] = await withCompanyReadOnly(main.companyId, (tx) =>
      tx.select({ status: partyPayments.status }).from(partyPayments).where(eq(partyPayments.id, paymentRow.id)),
    );
    expect(stillPosted.status).toBe("posted");
    const refunds = await withCompanyReadOnly(main.companyId, (tx) =>
      tx
        .select({ id: cashMovements.id })
        .from(cashMovements)
        .where(
          and(
            eq(cashMovements.referenceType, "payment_void"),
            eq(cashMovements.referenceId, paymentRow.id),
          ),
        ),
    );
    expect(refunds).toHaveLength(0);

    // POS-02: read model halaman piutang menyembunyikan tombol void.
    const recent = await withCompanyReadOnly(main.companyId, (tx) =>
      listRecentPartyPayments(tx, main.companyId, 20),
    );
    const listed = recent.find((row) => row.id === paymentRow.id);
    expect(listed?.hasPostedReturn).toBe(true);
  });
});

describe("POS-03 batas total offline", () => {
  it("menolak posting bila total terkunci berbeda dari total struk offline", async () => {
    await expect(
      withCompany(main.companyId, (tx) =>
        createSale(tx, {
          companyId: main.companyId,
          userId: main.userId,
          warehouseId: main.warehouseId,
          date: todayISO(),
          lines: [{ productId: main.productId, qty: 1 }],
          payments: [{ methodId: main.cashMethodId, amount: 10000, tendered: 10000 }],
          idempotencyKey: crypto.randomUUID(),
          expectedTotal: 9999,
        }),
      ),
    ).rejects.toMatchObject({ code: "CONFLICT", details: expect.objectContaining({ kind: "price_conflict" }) });
  });
});

describe("POS-04 pembayaran ganda", () => {
  it("tidak menghitung kembalian dari baris yang porsinya nol", async () => {
    const sale = await withCompany(main.companyId, (tx) =>
      createSale(tx, {
        companyId: main.companyId,
        userId: main.userId,
        warehouseId: main.warehouseId,
        date: todayISO(),
        lines: [{ productId: main.productId, qty: 2 }],
        payments: [
          { methodId: main.cashMethodId, amount: 20000, tendered: 20000 },
          { methodId: main.cash2MethodId, amount: 10000, tendered: 10000 },
        ],
        idempotencyKey: crypto.randomUUID(),
      }),
    );
    expect(sale.total).toBe(20000);
    expect(sale.change).toBe(0);
    const payments = await withCompanyReadOnly(main.companyId, (tx) =>
      tx.select().from(salePayments).where(eq(salePayments.saleId, sale.id)),
    );
    expect(payments).toHaveLength(1);
  });

  it("menolak metode pembayaran duplikat dan array berlebih", async () => {
    const base = {
      companyId: main.companyId,
      userId: main.userId,
      warehouseId: main.warehouseId,
      date: todayISO(),
      lines: [{ productId: main.productId, qty: 1 }],
      payments: [
        { methodId: main.cashMethodId, amount: 10000, tendered: 10000 },
        { methodId: main.cashMethodId, amount: 5000, tendered: 5000 },
      ],
      idempotencyKey: crypto.randomUUID(),
    };
    await expect(withCompany(main.companyId, (tx) => createSale(tx, base))).rejects.toMatchObject({
      code: "VALIDATION",
    });
    await expect(
      withCompany(main.companyId, (tx) =>
        createSale(tx, {
          ...base,
          payments: Array.from({ length: 11 }, () => ({
            methodId: main.cashMethodId,
            amount: 1000,
            tendered: 1000,
          })),
        }),
      ),
    ).rejects.toMatchObject({ code: "VALIDATION" });
  });
});

describe("POS-05 kelompok harga", () => {
  it("menolak kelompok grosir untuk walk-in tanpa izin diskon", async () => {
    await expect(
      withCompanyReadOnly(main.companyId, (tx) =>
        quoteCart(tx, {
          companyId: main.companyId,
          warehouseId: main.warehouseId,
          groupId: main.groupId,
          lines: [{ productId: main.productId, qty: 1 }],
          canDiscount: false,
        }),
      ),
    ).rejects.toMatchObject({ code: "VALIDATION" });

    const quote = await withCompanyReadOnly(main.companyId, (tx) =>
      quoteCart(tx, {
        companyId: main.companyId,
        warehouseId: main.warehouseId,
        groupId: main.groupId,
        lines: [{ productId: main.productId, qty: 1 }],
        canDiscount: true,
      }),
    );
    expect(quote.groupPriceOverride).toMatchObject({ groupId: main.groupId, customerId: null });
  });

  it("mengizinkan kelompok pelanggan tanpa izin dan mengaudit override walk-in", async () => {
    const [customer] = await withCompany(main.companyId, (tx) =>
      tx
        .update(customers)
        .set({ groupId: main.groupId })
        .where(eq(customers.id, main.customerId))
        .returning(),
    );
    expect(customer.groupId).toBe(main.groupId);
    const quote = await withCompanyReadOnly(main.companyId, (tx) =>
      quoteCart(tx, {
        companyId: main.companyId,
        warehouseId: main.warehouseId,
        customerId: main.customerId,
        groupId: main.groupId,
        lines: [{ productId: main.productId, qty: 1 }],
        canDiscount: false,
      }),
    );
    expect(quote.groupPriceOverride).toBeNull();

    const sale = await withCompany(main.companyId, (tx) =>
      createSale(tx, {
        companyId: main.companyId,
        userId: main.userId,
        warehouseId: main.warehouseId,
        groupId: main.groupId,
        date: todayISO(),
        lines: [{ productId: main.productId, qty: 1 }],
        payments: [{ methodId: main.cashMethodId, amount: 9000, tendered: 9000 }],
        canDiscount: true,
        idempotencyKey: crypto.randomUUID(),
      }),
    );
    const audits = await withCompanyReadOnly(main.companyId, (tx) =>
      tx
        .select({ action: auditLog.action })
        .from(auditLog)
        .where(and(eq(auditLog.entityType, "sale"), eq(auditLog.entityId, sale.id))),
    );
    expect(audits.map((row) => row.action)).toContain("pos.group_price.override");
  });
});

describe("POS-06 promo", () => {
  it("menghitung promo server tanpa meminta izin diskon manual", async () => {
    const [promo] = await withCompanyReadOnly(main.companyId, (tx) =>
      tx.select().from(posPromotions).where(eq(posPromotions.id, main.promotionId)),
    );
    const version = `${promo.type}|${promo.value}|${promo.minSubtotal}|`;
    const quote = await withCompanyReadOnly(main.companyId, (tx) =>
      quoteCart(tx, {
        companyId: main.companyId,
        warehouseId: main.warehouseId,
        lines: [
          {
            productId: main.productId,
            qty: 1,
            promotionId: main.promotionId,
            promotionVersion: version,
          },
        ],
        canDiscount: false,
      }),
    );
    expect(quote.manualDiscountOverride).toBeNull();
    expect(quote.lines[0]).toMatchObject({
      promotionId: main.promotionId,
      promotionDiscountAmount: 2000,
    });
    expect(quote.total).toBe(8000);
  });

  it("menolak promo yang berubah versi atau sudah nonaktif", async () => {
    await expect(
      withCompanyReadOnly(main.companyId, (tx) =>
        quoteCart(tx, {
          companyId: main.companyId,
          warehouseId: main.warehouseId,
          lines: [
            { productId: main.productId, qty: 1, promotionId: main.promotionId, promotionVersion: "stale" },
          ],
        }),
      ),
    ).rejects.toMatchObject({ code: "VALIDATION" });

    await withCompany(main.companyId, (tx) =>
      tx.update(posPromotions).set({ active: false }).where(eq(posPromotions.id, main.promotionId)),
    );
    await expect(
      withCompanyReadOnly(main.companyId, (tx) =>
        quoteCart(tx, {
          companyId: main.companyId,
          warehouseId: main.warehouseId,
          lines: [{ productId: main.productId, qty: 1, promotionId: main.promotionId }],
        }),
      ),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    await withCompany(main.companyId, (tx) =>
      tx.update(posPromotions).set({ active: true }).where(eq(posPromotions.id, main.promotionId)),
    );
  });

  it("menyimpan redemption promo pada audit penjualan", async () => {
    const sale = await withCompany(main.companyId, (tx) =>
      createSale(tx, {
        companyId: main.companyId,
        userId: main.userId,
        warehouseId: main.warehouseId,
        date: todayISO(),
        lines: [{ productId: main.productId, qty: 1, promotionId: main.promotionId }],
        payments: [{ methodId: main.cashMethodId, amount: 8000, tendered: 8000 }],
        canDiscount: false,
        idempotencyKey: crypto.randomUUID(),
      }),
    );
    expect(sale.total).toBe(8000);
    const audits = await withCompanyReadOnly(main.companyId, (tx) =>
      tx
        .select({ action: auditLog.action, after: auditLog.after })
        .from(auditLog)
        .where(and(eq(auditLog.entityType, "sale"), eq(auditLog.entityId, sale.id))),
    );
    const redemption = audits.find((row) => row.action === "pos.promotion.redeem");
    expect(redemption).toBeDefined();
    expect(redemption?.after).toMatchObject({
      promotions: [expect.objectContaining({ promotionId: main.promotionId, discountAmount: 2000 })],
    });
    const lines = await withCompanyReadOnly(main.companyId, (tx) =>
      tx.select().from(saleLines).where(eq(saleLines.saleId, sale.id)),
    );
    expect(d(lines[0].discountAmount).toNumber()).toBe(2000);
  });
});

describe("POS-08 penyelesaian offline", () => {
  async function insertReview(f: Fixture, payload: OfflineSalePayload) {
    const [row] = await withCompany(f.companyId, (tx) =>
      tx
        .insert(outbox)
        .values({
          companyId: f.companyId,
          eventType: "pos_offline_sale",
          payload: {
            clientKey: payload.clientKey,
            status: "failed",
            kind: "price",
            date: payload.date,
            warehouseId: payload.warehouseId,
            lineCount: payload.lines.length,
            totalPayments: payload.payments.reduce((sum, payment) => sum + payment.amount, 0),
            expectedTotal: payload.expectedTotal,
            origin: { cashierId: f.userId, sessionId: f.sessionId, deviceId: "test" },
            queuedAt: payload.queuedAt,
            sale: payload,
          },
        })
        .returning({ id: outbox.id }),
    );
    return row.id;
  }

  const payloadBase = (f: Fixture, overrides: Partial<OfflineSalePayload> = {}): OfflineSalePayload => ({
    clientKey: crypto.randomUUID(),
    warehouseId: f.warehouseId,
    cashierId: f.userId,
    originSessionId: f.sessionId,
    date: todayISO(),
    expectedTotal: 10000,
    lines: [{ productId: f.productId, qty: 1, unitPrice: 10000 }],
    payments: [{ methodId: f.cashMethodId, amount: 10000, tendered: 10000 }],
    queuedAt: new Date().toISOString(),
    ...overrides,
  });

  it("menolak settle tanpa snapshot harga lengkap", async () => {
    const payload = payloadBase(main, {
      lines: [{ productId: main.productId, qty: 1 }],
    });
    const outboxId = await insertReview(main, payload);
    await expect(
      withCompany(main.companyId, (tx) =>
        postOfflineReviewItem(tx, {
          companyId: main.companyId,
          actorId: main.userId,
          outboxId,
          mode: "settle",
          originEntitlements: { [main.userId]: { canSell: true, canDiscount: true } },
        }),
      ),
    ).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("selalu membandingkan total settle dengan total struk", async () => {
    const payload = payloadBase(main, { expectedTotal: 9999 });
    const outboxId = await insertReview(main, payload);
    await expect(
      withCompany(main.companyId, (tx) =>
        postOfflineReviewItem(tx, {
          companyId: main.companyId,
          actorId: main.userId,
          outboxId,
          mode: "settle",
          originEntitlements: { [main.userId]: { canSell: true, canDiscount: true } },
        }),
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });
});
