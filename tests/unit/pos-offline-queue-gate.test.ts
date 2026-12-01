import { describe, expect, it } from "vitest";
import { offlineQueueBlocker } from "@/lib/pos/offline-gate";
import type { LocalQuoteCatalogEntry, QueuedSale } from "@/lib/pos/pos-offline";

const catalog: Record<string, LocalQuoteCatalogEntry> = {
  "prod-a": {
    name: "Kopi",
    sku: "KOPI",
    salePrice: 10000,
    stock: 5,
    trackStock: true,
    trackSerial: false,
  },
  "prod-b": {
    name: "Jasa",
    sku: "JASA",
    salePrice: 20000,
    stock: 0,
    trackStock: false,
    trackSerial: false,
  },
};

const baseQuote = {
  lines: [
    { productId: "prod-a", qty: 2, groupUnitPrice: 10000, manualDiscountAmount: 0 },
  ],
};

const queued = (overrides: Partial<QueuedSale> = {}): QueuedSale => ({
  clientKey: "queued-1",
  warehouseId: "wh-1",
  date: "2026-11-30",
  lines: [{ productId: "prod-a", qty: 1 }],
  payments: [{ methodId: "m-1", amount: 10000, tendered: 10000 }],
  queuedAt: "2026-11-30T10:00:00.000Z",
  ...overrides,
});

function gate(overrides: Partial<Parameters<typeof offlineQueueBlocker>[0]> = {}) {
  return offlineQueueBlocker({
    cart: [{ productId: "prod-a", qty: 2 }],
    catalog,
    quote: baseQuote,
    queued: [],
    warehouseId: "wh-1",
    allowNegativeStock: false,
    debtActive: false,
    debtAmount: 0,
    groupId: null,
    customerPresent: false,
    canDiscount: false,
    discountThresholdPercent: 10,
    ...overrides,
  });
}

describe("POS-07 gerbang antrean offline", () => {
  it("menolak penjualan utang sebelum masuk antrean", () => {
    expect(gate({ debtActive: true, debtAmount: 5000 })).toMatch(/utang tidak dapat diantrekan/i);
  });

  it("menolak stok yang kurang setelah mengurangi antrean yang belum tersinkron", () => {
    expect(gate({ cart: [{ productId: "prod-a", qty: 5 }], queued: [queued()] })).toMatch(
      /Stok Kopi tidak cukup/i,
    );
    expect(
      gate({ cart: [{ productId: "prod-a", qty: 4 }], queued: [queued()] }),
    ).toBeNull();
  });

  it("mengabaikan stok produk jasa", () => {
    expect(gate({ cart: [{ productId: "prod-b", qty: 99 }] })).toBeNull();
  });

  it("menolak diskon manual di atas ambang tanpa izin pos.discount", () => {
    expect(
      gate({
        quote: {
          lines: [
            { productId: "prod-a", qty: 2, groupUnitPrice: 10000, manualDiscountAmount: 5000 },
          ],
        },
      }),
    ).toMatch(/melebihi ambang 10%/i);
    expect(
      gate({
        canDiscount: true,
        quote: {
          lines: [
            { productId: "prod-a", qty: 2, groupUnitPrice: 10000, manualDiscountAmount: 5000 },
          ],
        },
      }),
    ).toBeNull();
  });

  it("menolak kelompok harga offline tanpa izin diskon", () => {
    expect(gate({ groupId: "group-1" })).toMatch(/Kelompok harga memerlukan izin/i);
    expect(gate({ groupId: "group-1", customerPresent: true })).toMatch(
      /Kelompok harga memerlukan izin/i,
    );
    expect(gate({ groupId: "group-1", canDiscount: true })).toBeNull();
  });

  it("menolak bila total belum tersedia", () => {
    expect(gate({ quote: null })).toMatch(/Total keranjang belum dapat dihitung/i);
  });
});
