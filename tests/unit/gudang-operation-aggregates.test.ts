import { describe, expect, it } from "vitest";
import {
  buildOperationAggregateCards,
  type OperationAggregateCounts,
} from "@/lib/gudang/operation-queue";

const ZERO: OperationAggregateCounts = {
  lowStock: 0,
  expiringBatches: 0,
  expiredBatches: 0,
  pendingAdjustments: 0,
  pendingOpnames: 0,
  submittedPurchaseRequests: 0,
};

describe("kartu agregat Mode Operasi", () => {
  it("tidak merender kartu saat semua hitungan nol", () => {
    expect(buildOperationAggregateCards(ZERO)).toEqual([]);
  });

  it("stok menipis menaut ke daftar produk berfilter", () => {
    const cards = buildOperationAggregateCards({ ...ZERO, lowStock: 2 });
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({
      kind: "low_stock",
      href: "/app/gudang/produk?lowStock=1",
      mine: false,
      number: "",
    });
    expect(cards[0].detail).toContain("2 produk");
  });

  it("batch kedaluwarsa memisahkan yang sudah lewat dari yang mendekati", () => {
    const cards = buildOperationAggregateCards({
      ...ZERO,
      expiringBatches: 5,
      expiredBatches: 2,
    });
    expect(cards).toHaveLength(1);
    expect(cards[0].kind).toBe("expiry");
    expect(cards[0].href).toBe("/app/gudang#kedaluwarsa");
    expect(cards[0].detail).toContain("2 batch sudah kedaluwarsa");
    expect(cards[0].detail).toContain("3 mendekati");
  });

  it("kedaluwarsa tanpa batch yang lewat tetap tampil sebagai mendekati", () => {
    const cards = buildOperationAggregateCards({
      ...ZERO,
      expiringBatches: 4,
      expiredBatches: 0,
    });
    expect(cards[0].detail).toContain("4 batch mendekati");
  });

  it("persetujuan menggabungkan penyesuaian, opname, dan PR submitted", () => {
    const cards = buildOperationAggregateCards({
      ...ZERO,
      pendingAdjustments: 2,
      pendingOpnames: 1,
      submittedPurchaseRequests: 3,
    });
    expect(cards).toHaveLength(1);
    expect(cards[0].kind).toBe("approval");
    expect(cards[0].href).toBe("/app/gudang/persetujuan");
    expect(cards[0].detail).toContain("2 penyesuaian");
    expect(cards[0].detail).toContain("1 opname");
    expect(cards[0].detail).toContain("3 permintaan pembelian");
  });

  it("hanya kelompok berisi data yang menjadi kartu", () => {
    const cards = buildOperationAggregateCards({
      ...ZERO,
      lowStock: 1,
      submittedPurchaseRequests: 1,
    });
    expect(cards.map((card) => card.kind)).toEqual(["low_stock", "approval"]);
  });
});
