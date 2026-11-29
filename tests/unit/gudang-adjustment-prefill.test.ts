import { describe, expect, it } from "vitest";
import {
  matchAdjustmentReason,
  parseAdjustmentPrefill,
} from "@/lib/gudang/adjustment-prefill";

const PRODUCT = "01900000-0000-7000-8000-00000000d701";
const WAREHOUSE = "01900000-0000-7000-8000-00000000d702";

describe("prefill penyesuaian dari aksi kedaluwarsa", () => {
  it("meneruskan produk, gudang, qty, alasan, dan batch yang sah", () => {
    const parsed = parseAdjustmentPrefill({
      product: PRODUCT,
      warehouse: WAREHOUSE,
      qty: "5",
      reason: "Kedaluwarsa",
      batch: "B-2026-01",
      type: "expired",
    });
    expect(parsed).toEqual({
      productId: PRODUCT,
      warehouseId: WAREHOUSE,
      qty: "5",
      reason: "Kedaluwarsa",
      batchNumber: "B-2026-01",
      type: "expired",
    });
  });

  it("tanpa produk atau produk bukan UUID tidak mengisi formulir", () => {
    expect(parseAdjustmentPrefill({})).toBeNull();
    expect(parseAdjustmentPrefill({ product: "bukan-uuid", qty: "1" })).toBeNull();
  });

  it("menyimpulkan jenis kedaluwarsa dari alasan bila type tidak dikirim", () => {
    const parsed = parseAdjustmentPrefill({
      product: PRODUCT,
      reason: "Barang kedaluwarsa di rak",
      qty: "3",
    });
    expect(parsed?.type).toBe("expired");
  });

  it("jenis keluar memakai magnitudo positif, koreksi mempertahankan tanda", () => {
    expect(
      parseAdjustmentPrefill({ product: PRODUCT, type: "expired", qty: "-4" })?.qty,
    ).toBe("4");
    expect(
      parseAdjustmentPrefill({ product: PRODUCT, type: "adjustment", qty: "-4" })?.qty,
    ).toBe("-4");
  });

  it("qty nol/bukan angka dibuang dan gudang asing tidak diteruskan", () => {
    const parsed = parseAdjustmentPrefill({
      product: PRODUCT,
      warehouse: "bukan-uuid",
      qty: "0",
    });
    expect(parsed).toMatchObject({ productId: PRODUCT, type: "adjustment" });
    expect(parsed?.qty).toBeUndefined();
    expect(parsed?.warehouseId).toBeUndefined();
  });

  it("mencocokkan kategori alasan terkonfigurasi dan menyisakan rincian", () => {
    expect(matchAdjustmentReason(["Rusak", "Kedaluwarsa", "Lainnya"], "Kedaluwarsa")).toEqual({
      category: "Kedaluwarsa",
      detail: "",
    });
    expect(
      matchAdjustmentReason(["Rusak", "Kedaluwarsa"], "kedaluwarsa — batch B-9"),
    ).toEqual({ category: "Kedaluwarsa", detail: "batch B-9" });
    expect(matchAdjustmentReason(["Rusak"], "temuan bebas")).toEqual({
      category: null,
      detail: "temuan bebas",
    });
  });
});
