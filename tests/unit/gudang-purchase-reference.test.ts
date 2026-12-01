import { describe, expect, it } from "vitest";
import {
  normalizedSupplierReference,
  requiresSupplierReference,
} from "@/lib/gudang/stock";

// T1: penerimaan pembelian (termasuk barang datang tanpa PO) wajib
// membawa nomor referensi pemasok. Sumber bukan pembelian — termasuk
// titipan/bonus — tidak diwajibkan.
describe("requiresSupplierReference", () => {
  it("pembelian kredit dan tunai wajib referensi, juga bila sumber diabaikan", () => {
    expect(requiresSupplierReference("purchase")).toBe(true);
    expect(requiresSupplierReference(undefined)).toBe(true);
    expect(requiresSupplierReference(null)).toBe(true);
  });

  it.each(["bonus", "opening", "customer_return", "other"])(
    "sumber %s tidak diwajibkan (titipan tetap bisa dicatat)",
    (source) => {
      expect(requiresSupplierReference(source)).toBe(false);
    },
  );
});

describe("normalizedSupplierReference", () => {
  it("memangkas spasi", () => {
    expect(normalizedSupplierReference("  SJ-123  ")).toBe("SJ-123");
  });

  it("null/kosong menjadi string kosong", () => {
    expect(normalizedSupplierReference(null)).toBe("");
    expect(normalizedSupplierReference(undefined)).toBe("");
    expect(normalizedSupplierReference("   ")).toBe("");
  });
});
