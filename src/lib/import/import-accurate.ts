/**
 * Kompatibilitas impor dengan bentuk ekspor Accurate Online/Desktop.
 *
 * Dua hal yang tidak bisa diselesaikan lewat pemetaan kolom biasa:
 * 1. Multi-satuan Accurate diekspor sebagai kolom terpisah
 *    (`Satuan #2..#5`, `Rasio Satuan #2..#5`, `Def. Hrg. Jual Satuan
 *    #2..#5`), sedangkan ERP menyimpan kemasan sebagai daftar
 *    `PackagingInput` per produk.
 * 2. Atribut produk Accurate memakai istilah sendiri
 *    (`Jenis Barang`, `Non Aktif`, `Menggunakan No. Seri`,
 *    `Pakai tanggal kadaluarsa`) dan ekspor ERP memakai
 *    (`Lacak Persediaan`, `Status`, `Lacak Batch`).
 *
 * Modul ini murni (tanpa database) dan menjadi satu-satunya tempat
 * penerjemahan bentuk Accurate, sehingga parser produk tidak perlu
 * menebak-nebak header.
 */

import type { PackagingInput } from "@/lib/packaging";
import { validatePackagingInput } from "@/lib/packaging";
import { normalizeHeader, parseNumber, type ImportField } from "./import-cells";

type Row = Record<string, unknown>;

export type ProductAttributes = {
  trackStock: boolean;
  isActive: boolean;
  trackSerial: boolean;
  trackBatch: boolean;
};

/** Kolom master yang boleh diwarisi ke baris stok lanjutan SKU sama. */
const MASTER_MERGE_FIELDS = [
  "name",
  "barcode",
  "category",
  "unit",
  "supplier",
  "costPrice",
  "salePrice",
  "minStock",
  "notes",
  "itemType",
  "activeStatus",
  "serialTracked",
  "batchTracked",
  "packagingIsi",
  "packagingBuyPrices",
  "packagingSalePrices",
  "packagingBarcodes",
  "packagingStatuses",
  "packagingDefaults",
  "packagingNames",
] as const;

/**
 * Accurate menulis barang yang sama beberapa kali (per gudang/biaya).
 * Baris lanjutan boleh hanya berisi kolom stok — kolom master diwarisi
 * dari baris pertama SKU itu. Kolom stok/gudang/tanggal TIDAK pernah
 * diwarisi karena justru itu yang berbeda per baris.
 */
export function mergeAccurateStockRows<T extends { data: unknown }>(
  rows: readonly T[],
  mapping: Partial<Record<string, string>>,
): T[] {
  const skuColumn = mapping.sku;
  if (!skuColumn) return [...rows];
  const cell = (data: Record<string, unknown>, field: string): unknown => {
    const column = mapping[field];
    return column ? data[column] : undefined;
  };
  const filled = (value: unknown): boolean =>
    value !== null && value !== undefined && String(value).trim() !== "";

  const anchors = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    const source = (row.data ?? {}) as Record<string, unknown>;
    const sku = String(cell(source, "sku") ?? "").trim().toLowerCase();
    if (!sku || anchors.has(sku)) continue;
    if (filled(cell(source, "name"))) anchors.set(sku, source);
  }
  if (anchors.size === 0) return [...rows];

  return rows.map((row) => {
    const source = (row.data ?? {}) as Record<string, unknown>;
    const sku = String(cell(source, "sku") ?? "").trim().toLowerCase();
    const anchor = sku ? anchors.get(sku) : undefined;
    if (!anchor || anchor === source) return row;
    // Hanya baris saldo awal yang boleh mewarisi master. Baris duplikat
    // biasa (mis. SKU sama tanpa kolom stok) tetap harus dinilai apa
    // adanya agar filter "barcode kosong"/duplikat tidak berubah.
    const hasOpeningCell = ["stock", "openingWarehouse", "openingUnit", "openingCost", "openingDate"].some(
      (field) => mapping[field] && filled(cell(source, field)),
    );
    if (!hasOpeningCell) return row;
    let changed = false;
    const data = { ...source };
    for (const field of MASTER_MERGE_FIELDS) {
      const column = mapping[field];
      if (!column) continue;
      if (!filled(data[column]) && filled(anchor[column])) {
        data[column] = anchor[column];
        changed = true;
      }
    }
    return changed ? { ...row, data } : row;
  });
}

/** Baris lanjutan stok Accurate: SKU sama + qty saldo awal + gudang. */
export function isAccurateStockContinuation(value: {
  stockProvided: boolean;
  openingWarehouse: string | null;
}): boolean {
  return value.stockProvided && Boolean(value.openingWarehouse?.trim());
}

export type OpeningStockResolution =
  | { qty: number; unitCost: number; warehouseId: string; date: string | null }
  | { error: string };

/**
 * Terjemahkan baris saldo awal Accurate ke satuan dasar:
 * - `Kuantitas Saldo Awal` dihitung dalam `Satuan Saldo Awal`;
 * - `Nilai Satuan` adalah biaya per satuan itu;
 * - bila satuannya kemasan, qty × rasio dan biaya ÷ rasio.
 */
export function resolveAccurateOpeningStock(input: {
  value: {
    sku: string;
    stock: number;
    unit: string | null;
    openingUnit: string | null;
    openingCost: number | null;
    openingWarehouse: string | null;
    openingDate: string | null;
    costPrice: number;
    packagings: readonly PackagingInput[];
  };
  existingPackagings?: readonly PackagingInput[];
  warehouseIdByName: ReadonlyMap<string, string>;
  fallbackWarehouseId: string;
  fallbackDate?: string;
  /** Bila true, Nilai Satuan 0 eksplisit dipakai (stok gratis). */
  allowZeroCost?: boolean;
}): OpeningStockResolution {
  const { value } = input;
  const warehouseName = value.openingWarehouse?.trim() ?? "";
  let warehouseId = input.fallbackWarehouseId;
  if (warehouseName) {
    const found = input.warehouseIdByName.get(normalizeHeader(warehouseName));
    if (found === "") {
      return {
        error: `Gudang saldo awal "${warehouseName}" untuk ${value.sku} ambigu: ada lebih dari satu gudang dengan nama/kode itu. Gunakan nama yang unik atau kode gudang.`,
      };
    }
    if (!found) {
      return {
        error: `Gudang saldo awal "${warehouseName}" untuk ${value.sku} tidak ditemukan. Tambahkan gudang itu lebih dulu atau perbaiki nama di file.`,
      };
    }
    warehouseId = found;
  }
  if (!warehouseId) return { error: `Gudang tujuan untuk ${value.sku} belum dipilih.` };

  const openingUnit = value.openingUnit?.trim() ?? "";
  const baseUnit = value.unit?.trim() ?? "";
  let ratio = 1;
  if (openingUnit && normalizeHeader(openingUnit) !== normalizeHeader(baseUnit)) {
    const packagings = [...value.packagings, ...(input.existingPackagings ?? [])];
    const pack = packagings.find(
      (row) => normalizeHeader(row.name) === normalizeHeader(openingUnit),
    );
    if (!pack) {
      return {
        error: `Satuan saldo awal "${openingUnit}" untuk ${value.sku} tidak dikenal. Gunakan satuan dasar atau salah satu Satuan #2..#5 beserta rasionya.`,
      };
    }
    const isi = Number(pack.isi);
    if (!Number.isFinite(isi) || isi <= 0) {
      return {
        error: `Rasio kemasan "${openingUnit}" untuk ${value.sku} tidak valid.`,
      };
    }
    ratio = isi;
  }

  const qty = Number((value.stock * ratio).toFixed(4));
  // Accurate mengekspor sel kosong sebagai 0.000000. Bila Nilai Satuan
  // 0 tetapi Harga Beli > 0 dan pengguna belum mengonfirmasi biaya 0,
  // pakai Harga Beli; 0 eksplisit hanya berlaku dengan allowZeroCost.
  const openingCost =
    value.openingCost === 0 && value.costPrice > 0 && !input.allowZeroCost
      ? value.costPrice
      : value.openingCost;
  const unitCost = Number(
    (
      openingCost !== null
        ? openingCost / ratio
        : value.costPrice
    ).toFixed(4),
  );
  return {
    qty,
    unitCost,
    warehouseId,
    date: value.openingDate ?? input.fallbackDate ?? null,
  };
}

function headerLookup(row: Row): Map<string, string> {
  const map = new Map<string, string>();
  for (const key of Object.keys(row)) {
    const normalized = normalizeHeader(key);
    if (!map.has(normalized)) map.set(normalized, key);
  }
  return map;
}

function lookupCell(row: Row, lookup: Map<string, string>, header: string): unknown {
  const key = lookup.get(normalizeHeader(header));
  return key ? row[key] : undefined;
}

function textCell(value: unknown): string {
  return value === null || value === undefined ? "" : String(value).trim();
}

function priceCell(
  raw: unknown,
  label: string,
  packagingName: string,
): { value: string | null } | { error: string } {
  const text = textCell(raw);
  if (!text) return { value: null };
  const parsed = parseNumber(text);
  if (parsed === null || !Number.isFinite(parsed) || parsed < 0) {
    return {
      error: `${label} kemasan "${packagingName}" tidak terbaca atau negatif: "${text.slice(0, 40)}"`,
    };
  }
  return { value: String(parsed) };
}

/**
 * Membaca kolom multi-satuan ekspor Accurate menjadi kemasan ERP.
 * `Rasio Satuan #n` adalah isi satuan ke-n terhadap satuan dasar
 * (mis. 1 Renceng = 10 Pcs), sama dengan makna `PackagingInput.isi`.
 * `Satuan Beli` menandai kemasan bawaan pembelian bila namanya cocok.
 * Barcode per kemasan tidak diekspor Accurate, jadi null.
 */
export function parseAccuratePackagings(row: Row): { value: PackagingInput[] } | { error: string } {
  if (Object.keys(row).length === 0) return { value: [] };
  const lookup = headerLookup(row);
  const entries: PackagingInput[] = [];

  for (const level of [2, 3, 4, 5] as const) {
    const unit = textCell(lookupCell(row, lookup, `Satuan #${level}`));
    if (!unit) continue;
    const ratioRaw = lookupCell(row, lookup, `Rasio Satuan #${level}`);
    const ratio = parseNumber(ratioRaw);
    if (ratio === null || !Number.isInteger(ratio) || ratio < 2) {
      return {
        error: `Rasio Satuan #${level} untuk "${unit}" tidak valid: "${textCell(ratioRaw).slice(0, 40)}" — harus bilangan bulat ≥ 2`,
      };
    }
    const sale = priceCell(
      lookupCell(row, lookup, `Def. Hrg. Jual Satuan #${level}`),
      "Harga jual",
      unit,
    );
    if ("error" in sale) return { error: sale.error };
    const buy = priceCell(
      lookupCell(row, lookup, `Def. Hrg. Beli Satuan #${level}`),
      "Harga beli",
      unit,
    );
    if ("error" in buy) return { error: buy.error };

    entries.push({
      name: unit,
      isi: String(ratio),
      buyPrice: buy.value,
      salePrice: sale.value,
      barcode: null,
      isDefaultPurchase: false,
      isDefaultSale: false,
      isActive: true,
    });
  }

  if (entries.length === 0) return { value: [] };

  const buyUnit = textCell(lookupCell(row, lookup, "Satuan Beli"));
  if (buyUnit) {
    const match = entries.find((entry) => entry.name.toLowerCase() === buyUnit.toLowerCase());
    if (match) match.isDefaultPurchase = true;
  }

  for (const entry of entries) {
    const issues = validatePackagingInput(entry);
    if (issues.length > 0) return { error: issues.join(" ") };
  }
  return { value: entries };
}

function parseYesNo(
  raw: unknown,
  label: string,
): { value: boolean } | { error: string } {
  const text = normalizeHeader(textCell(raw));
  if (!text) return { value: false };
  if (["ya", "yes", "true", "1", "y", "aktif", "active"].includes(text)) return { value: true };
  if (["tidak", "no", "false", "0", "n", "nonaktif", "non aktif", "inactive"].includes(text)) {
    return { value: false };
  }
  return { error: `${label} tidak dikenal: "${textCell(raw).slice(0, 40)}" (pakai Ya/Tidak)` };
}

function parseTrackStock(raw: unknown): { value: boolean } | { error: string } {
  const text = normalizeHeader(textCell(raw));
  if (!text) return { value: true };
  if (["inv", "inventory", "persediaan", "dagang", "barang dagang", "ya", "yes", "true", "1"].includes(text)) {
    return { value: true };
  }
  if (
    [
      "non",
      "non persediaan",
      "non inventory",
      "noninv",
      "svc",
      "service",
      "jasa",
      "tidak",
      "no",
      "false",
      "0",
    ].includes(text)
  ) {
    return { value: false };
  }
  if (
    [
      "grup",
      "grp",
      "group",
      "bundle",
      "paket",
      "var",
      "varian",
      "jbf",
      "formula",
      "pjc",
      "biaya proyek",
      "pdc",
      "biaya produksi",
    ].includes(text)
  ) {
    return {
      error:
        "Jenis barang Grup/Varian/Formula/Biaya Proyek/Biaya Produksi belum didukung impor ini — impor komponennya sebagai produk biasa atau input manual.",
    };
  }
  return {
    error: `Jenis barang tidak dikenal: "${textCell(raw).slice(0, 40)}" (pakai INV/NON/SVC)`,
  };
}

/**
 * Menerjemahkan atribut produk dari header Accurate maupun ekspor ERP.
 * `activeStatus` sengaja sadar-header: kolom `Non Aktif` adalah flag
 * kebalikan (YA = nonaktif), sedangkan `Status` berisi Aktif/Nonaktif.
 */
export function parseProductAttributes(
  row: Row,
  mapping: Partial<Record<ImportField, string>>,
): { value: ProductAttributes } | { error: string } {
  const get = (field: ImportField): unknown => {
    const column = mapping[field];
    return column ? row[column] : undefined;
  };
  const column = (field: ImportField): string =>
    mapping[field] ? normalizeHeader(mapping[field] as string) : "";

  const trackStock = parseTrackStock(get("itemType"));
  if ("error" in trackStock) return { error: trackStock.error };

  let isActive = true;
  const activeRaw = get("activeStatus");
  if (textCell(activeRaw)) {
    const status = normalizeHeader(textCell(activeRaw));
    const parsed = ["aktif", "active", "ya", "yes", "true", "1", "y"].includes(status)
      ? true
      : ["nonaktif", "non aktif", "inactive", "tidak", "no", "false", "0", "n"].includes(status)
        ? false
        : null;
    if (parsed === null) {
      return {
        error: `Status aktif tidak dikenal: "${textCell(activeRaw).slice(0, 40)}" (pakai Aktif/Nonaktif atau Ya/Tidak)`,
      };
    }
    const header = column("activeStatus");
    isActive =
      header.includes("non aktif") || header.includes("nonaktif") || header.includes("inactive")
        ? !parsed
        : parsed;
  }

  const serial = parseYesNo(get("serialTracked"), "Lacak nomor seri");
  if ("error" in serial) return { error: serial.error };
  const batch = parseYesNo(get("batchTracked"), "Lacak batch/kedaluwarsa");
  if ("error" in batch) return { error: batch.error };

  return {
    value: {
      trackStock: trackStock.value,
      isActive,
      // Produk non-persediaan tidak mungkin punya seri/batch.
      trackSerial: trackStock.value ? serial.value : false,
      trackBatch: trackStock.value ? batch.value : false,
    },
  };
}
