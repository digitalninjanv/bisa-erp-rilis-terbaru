import { describe, expect, it } from "vitest";
import {
  isAccurateStockContinuation,
  mapProductRow,
  mergeAccurateStockRows,
  resolveAccurateOpeningStock,
  suggestMapping,
} from "@/lib/import-parse";

const HEADERS = [
  "Kode Barang",
  "Nama Barang",
  "Kategori Barang",
  "Satuan",
  "Harga Beli",
  "Def. Hrg. Jual Satuan #1",
  "Gudang Saldo Awal",
  "Kuantitas Saldo Awal",
  "Satuan Saldo Awal",
  "Nilai Satuan",
  "Per Tanggal",
  "Jenis Barang",
];
const mapping = suggestMapping(HEADERS);

describe("impor stok Accurate — pemetaan kolom", () => {
  it("memetakan kolom saldo awal per gudang secara spesifik", () => {
    const mapping = suggestMapping(HEADERS);
    expect(mapping).toMatchObject({
      sku: "Kode Barang",
      name: "Nama Barang",
      unit: "Satuan",
      costPrice: "Harga Beli",
      salePrice: "Def. Hrg. Jual Satuan #1",
      openingWarehouse: "Gudang Saldo Awal",
      stock: "Kuantitas Saldo Awal",
      openingUnit: "Satuan Saldo Awal",
      openingCost: "Nilai Satuan",
      openingDate: "Per Tanggal",
    });
  });

  it("membaca qty, gudang, satuan, biaya, dan tanggal saldo awal", () => {
    const mapping = suggestMapping(HEADERS);
    const result = mapProductRow(
      {
        "Kode Barang": "ACC-STK-1",
        "Nama Barang": "Produk Accurate",
        Satuan: "PCS",
        "Harga Beli": "1900",
        "Def. Hrg. Jual Satuan #1": "2500",
        "Gudang Saldo Awal": "Gudang Utama",
        "Kuantitas Saldo Awal": "10",
        "Satuan Saldo Awal": "Renceng",
        "Nilai Satuan": "19000",
        "Per Tanggal": "30/10/2026",
        "Jenis Barang": "INV",
      },
      mapping,
      "FALLBACK",
    );
    expect(result.value).toMatchObject({
      stock: 10,
      stockProvided: true,
      openingWarehouse: "Gudang Utama",
      openingUnit: "Renceng",
      openingCost: 19000,
      openingDate: "2026-10-30",
    });
  });
  it("mengenali kode Jenis Barang NON/SVC sebagai non-persediaan", () => {
    const base = {
      "Kode Barang": "ACC-SVC-1",
      "Nama Barang": "Jasa Uji",
      Satuan: "PCS",
      "Harga Beli": "0",
      "Def. Hrg. Jual Satuan #1": "1000",
    };
    for (const code of ["NON", "SVC"]) {
      const result = mapProductRow({ ...base, "Jenis Barang": code }, mapping, "F-SVC");
      expect(result.value?.trackStock, code).toBe(false);
    }
    const inventory = mapProductRow({ ...base, "Jenis Barang": "INV" }, mapping, "F-INV");
    expect(inventory.value?.trackStock).toBe(true);
    for (const code of ["PDC", "PJC", "GRP"]) {
      const result = mapProductRow({ ...base, "Jenis Barang": code }, mapping, `F-${code}`);
      expect(result.error, code).toContain("belum didukung");
    }
  });

  it("menolak tanggal saldo awal yang tidak nyata", () => {
    const row = mapProductRow(
      {
        "Kode Barang": "ACC-DATE-1",
        "Nama Barang": "Produk Tanggal",
        Satuan: "PCS",
        "Harga Beli": "1000",
        "Def. Hrg. Jual Satuan #1": "2000",
        "Gudang Saldo Awal": "Gudang Utama",
        "Kuantitas Saldo Awal": "1",
        "Nilai Satuan": "1000",
        "Per Tanggal": "31/02/2026",
      },
      mapping,
      "F-DATE",
    );
    expect(row.error).toContain("Tanggal saldo awal");
  });
});

describe("impor stok Accurate — baris lanjutan", () => {

  const mapping = suggestMapping(HEADERS);
  const rows = [
    {
      rowNumber: 1,
      data: {
        "Kode Barang": "ACC-STK-2",
        "Nama Barang": "Produk Multi Gudang",
        Satuan: "PCS",
        "Harga Beli": "1000",
        "Def. Hrg. Jual Satuan #1": "2000",
        "Gudang Saldo Awal": "Gudang Utama",
        "Kuantitas Saldo Awal": "10",
        "Nilai Satuan": "1000",
        "Per Tanggal": "30/10/2026",
      },
    },
    {
      rowNumber: 2,
      data: {
        "Kode Barang": "ACC-STK-2",
        "Gudang Saldo Awal": "Gudang Besar",
        "Kuantitas Saldo Awal": "5",
        "Nilai Satuan": "1200",
        "Per Tanggal": "31/10/2026",
      },
    },
  ];

  it("mewarisi kolom master tanpa menimpa kolom stok baris lanjutan", () => {
    const merged = mergeAccurateStockRows(rows, mapping);
    expect(merged[1].data["Nama Barang"]).toBe("Produk Multi Gudang");
    expect(merged[1].data.Satuan).toBe("PCS");
    expect(merged[1].data["Kuantitas Saldo Awal"]).toBe("5");
    expect(merged[1].data["Gudang Saldo Awal"]).toBe("Gudang Besar");
    expect(merged[1].data["Nilai Satuan"]).toBe("1200");
  });

  it("mengenali baris lanjutan hanya bila qty dan gudang terisi", () => {
    const first = mapProductRow(rows[0].data, mapping, "F1").value!;
    const second = mapProductRow(
      mergeAccurateStockRows(rows, mapping)[1].data,
      mapping,
      "F2",
    ).value!;
    expect(isAccurateStockContinuation(first)).toBe(true);
    expect(isAccurateStockContinuation(second)).toBe(true);
    expect(
      isAccurateStockContinuation({ stockProvided: true, openingWarehouse: null }),
    ).toBe(false);
  });

  it("mengonversi qty/biaya mengikuti Satuan Saldo Awal", () => {
    const packagings = [
      {
        name: "Renceng",
        isi: "10",
        buyPrice: null,
        salePrice: "19000",
        barcode: null,
        isDefaultPurchase: false,
        isDefaultSale: false,
        isActive: true,
      },
    ];
    const resolved = resolveAccurateOpeningStock({
      value: {
        sku: "ACC-STK-3",
        stock: 2,
        unit: "PCS",
        openingUnit: "Renceng",
        openingCost: 19000,
        openingWarehouse: "Gudang Utama",
        openingDate: "2026-10-30",
        costPrice: 1900,
        packagings,
      },
      warehouseIdByName: new Map([["gudang utama", "wh-1"]]),
      fallbackWarehouseId: "wh-default",
    });
    expect(resolved).toEqual({
      qty: 20,
      unitCost: 1900,
      warehouseId: "wh-1",
      date: "2026-10-30",
    });
  });

  it("Nilai Satuan 0 memakai Harga Beli kecuali biaya 0 dikonfirmasi", () => {
    const base = {
      sku: "ACC-ZERO-COST",
      stock: 1,
      unit: "PCS",
      openingUnit: null,
      openingCost: 0,
      openingWarehouse: null,
      openingDate: null,
      costPrice: 1000,
      packagings: [],
    };
    const fallback = resolveAccurateOpeningStock({
      value: base,
      warehouseIdByName: new Map(),
      fallbackWarehouseId: "wh",
    });
    expect("unitCost" in fallback && fallback.unitCost).toBe(1000);
    const explicitZero = resolveAccurateOpeningStock({
      value: base,
      warehouseIdByName: new Map(),
      fallbackWarehouseId: "wh",
      allowZeroCost: true,
    });
    expect("unitCost" in explicitZero && explicitZero.unitCost).toBe(0);
  });

  it("menolak gudang/satuan saldo awal yang tidak dikenal", () => {
    const base = {
      sku: "ACC-STK-4",
      stock: 1,
      unit: "PCS",
      openingUnit: null,
      openingCost: 1000,
      openingWarehouse: "Gudang Hilang",
      openingDate: null,
      costPrice: 1000,
      packagings: [],
    };
    const missingWarehouse = resolveAccurateOpeningStock({
      value: base,
      warehouseIdByName: new Map(),
      fallbackWarehouseId: "wh-default",
    });
    expect("error" in missingWarehouse && missingWarehouse.error).toContain("tidak ditemukan");

    const missingUnit = resolveAccurateOpeningStock({
      value: { ...base, openingWarehouse: null, openingUnit: "Lusin" },
      warehouseIdByName: new Map(),
      fallbackWarehouseId: "wh-default",
    });
    expect("error" in missingUnit && missingUnit.error).toContain("tidak dikenal");
  });
});
