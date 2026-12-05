// Tipe bersama quote POS. Berkas daun ini dipakai quote.ts (pemuat
// konteks) dan quote-lines.ts (penetapan harga) tanpa siklus impor.

import type { Decimal, DiscountType, RoundDirection } from "@/lib/money";

export type CartLineInput = {
  productId: string;
  qty: string | number;
  unitPrice?: string | number;
  discountType?: DiscountType | null;
  discountValue?: string | number;
  /**
   * POS-06 (audit 2026-11-30): promo dikirim sebagai identitas dokumen
   * promo + versi definisinya, BUKAN sebagai diskon manual baris. Server
   * memuat ulang aturan promo, memvalidasi versi, dan menghitung
   * diskonnya sendiri — klien tidak pernah menentukan nominal promo.
   */
  promotionId?: string | null;
  promotionVersion?: string | null;
  /** SIM-2 S7B-2 Batch 5: seri yang dipilih untuk produk track_serial (satu per unit). */
  serialNumbers?: string[];
  /**
   * Program Satuan Kemasan S4: baris berkemasan — `qty` adalah qty
   * INPUT dalam kemasan itu ("1" = 1 Dus) dan harga yang berlaku
   * adalah harga jual KEMASAN di master (independen, bukan isi ×
   * harga pcs); quote mengonversi sekali ke satuan dasar lewat
   * gerbang yang sama dengan pembelian (resolveLinePackagings +
   * toBaseQty/pricePerBaseUnit). Null/absen = baris satuan dasar.
   */
  packagingId?: string | null;
  /**
   * S4: faktor cuplikan baris — HANYA boleh diisi jalur server
   * tepercaya (prosesor sinkronisasi offline dari muatan tersimpan):
   * penjualan offline yang sudah terjadi secara fisik dikonversi
   * dengan faktor SAAT TRANSAKSI, bukan isi master saat sinkron.
   * Skema aksi klien tidak meneruskan kolom ini (doktrin yang sama
   * dengan frozenPrices di QuoteContext).
   */
  isiSnapshot?: string | number;
};

export type QuoteLine = {
  productId: string;
  sku: string;
  name: string;
  /**
   * S4: identitas kemasan baris (null = satuan dasar) beserta bentuk
   * masukannya. `qty` di bawah tetap SATUAN DASAR (hasil konversi
   * tunggal di sini); qtyInput/isiSnapshot adalah cuplikan yang
   * disimpan baris penjualan dan dicetak struk ("1 Dus").
   */
  packagingId: string | null;
  packagingName: string | null;
  qtyInput: number;
  isiSnapshot: string;
  qty: number;
  unitPrice: number;
  groupUnitPrice: number;
  gross: number;
  discountType: DiscountType | null;
  discountValue: number;
  discountAmount: number;
  groupDiscountAmount: number;
  manualDiscountAmount: number;
  /** POS-06: identitas & nilai promo yang dihitung server untuk baris ini. */
  promotionId: string | null;
  promotionName: string | null;
  promotionVersion: string | null;
  promotionDiscountAmount: number;
  taxRate: number;
  taxAmount: number;
  lineTotal: number;
  unitCost: number;
  stock: number;
  trackStock: boolean;
  trackBatch: boolean;
  trackSerial: boolean;
  serialNumbers: string[];
};

export type QuoteResult = {
  lines: QuoteLine[];
  subtotal: number;
  discountTotal: number;
  taxTotal: number;
  netSales: number;
  roundingAdjustment: number;
  total: number;
  roundingMode: string;
  cashRounding: { step: number; direction: RoundDirection } | null;
  discountAccountId?: string | null;
  customerGroupName?: string;
  customerGroupId?: string;
  // POS-DISC-01: set when the largest manual line discount exceeds the
  // company threshold — the quote already enforced the permission, and
  // createSale uses this to write the override audit row.
  manualDiscountOverride: {
    maxPercent: number;
    thresholdPercent: number;
    lines: string[];
    // POS1-10: persen efektif terhadap bruto harga normal, dicatat
    // sebagai informasi tambahan (basis penilaian ambang adalah
    // maxPercent terhadap harga kelompok).
    maxGrossPercent: number;
  } | null;
  /**
   * POS-05 (audit 2026-11-30): kelompok harga dipakai tanpa ikatan
   * pelanggan (atau berbeda dari kelompok pelanggan). Quote hanya lolos
   * bila aktor memegang `pos.discount`; createSale menulis audit override.
   */
  groupPriceOverride: {
    groupId: string;
    groupName: string;
    customerId: string | null;
    customerGroupId: string | null;
  } | null;
};

// POS3-10: bentuk quote yang boleh menyeberang ke klien. unitCost
// bersifat internal domain (HPP, mutasi stok) dan hanya disertakan
// bila pemanggil memegang inventory.cost — lapisan aksi yang
// memutuskan; tipe ini membuat ketiadaannya jujur secara tipe, bukan
// sekadar tidak ditampilkan UI.
export type QuoteLinePublic = Omit<QuoteLine, "unitCost"> & { unitCost?: number };

export type QuoteResultPublic = Omit<QuoteResult, "lines"> & { lines: QuoteLinePublic[] };

export type QuoteContext = {
  companyId: string;
  warehouseId: string;
  customerId?: string | null;
  groupId?: string | null;
  lines: CartLineInput[];
  // Reference date for batch expiry (defaults to today); checkout passes
  // the sale date so quote and posting judge expiry identically.
  asOfDate?: string;
  // POS-DISC-01 (D-10): whether the actor holds the `pos.discount`
  // permission. The action layer resolves it from the session; direct
  // domain callers default to "not permitted".
  canDiscount?: boolean;
  /** Checkout locks the cost snapshot; read-only quotes never lock. */
  lockCosts?: boolean;
  // FIX-POS Tahap 2 (POS3-04): mode harga beku — harga satuan diambil
  // dari snapshot baris (line.unitPrice), BUKAN harga master, dan
  // aturan harga kelompok tidak diterapkan ulang di atasnya. HANYA
  // boleh diisi jalur penyelesaian offline di server dari muatan
  // tersimpan; aksi klien tidak pernah meneruskannya (harga dari
  // klien tetap diabaikan di semua jalur lain).
  frozenPrices?: boolean;
  // FIX-GDG Tahap 2 (GDG1-09): reservasi yang dipenuhi checkout ini —
  // stoknya tidak mengurangi ketersediaan untuk keranjang ini, dan
  // alokasinya dikonsumsi createSale sesudah penjualan terposting.
  reservationId?: string | null;
  /** Mengizinkan produk non-aktif untuk sinkronisasi transaksi offline historis (POS-008). */
  allowInactiveProducts?: boolean;
};

export type QuoteSettings = {
  taxRate: string;
  taxEnabled: boolean;
  allowNegativeStock: boolean;
  roundingMode: string;
  posDiscountThresholdPercent: string;
};

export type QuoteGroup = {
  id: string;
  name: string;
  roundingStep: number;
  roundingDirection: RoundDirection;
  roundCashTotal: boolean;
  discountAccountId: string | null;
};

export type QuoteProductRow = {
  id: string;
  sku: string;
  name: string;
  salePrice: string;
  costPrice: string;
  isActive: boolean;
  trackStock: boolean;
  trackBatch: boolean;
  trackSerial: boolean;
  isTaxExempt: boolean;
};

export type LoadedPromotion = {
  id: string;
  name: string;
  type: "percent" | "nominal";
  value: string;
  minSubtotal: string;
  productId: string | null;
  active: boolean;
  version: string;
};

export type LoadedQuoteContext = {
  settings: QuoteSettings;
  group: QuoteGroup | null;
  groupPriceOverride: QuoteResult["groupPriceOverride"];
  priceRules: Map<string, { type: import("@/lib/pricing/group-price").ActiveGroupPriceRuleType; value: string }>;
  promotionMap: Map<string, LoadedPromotion>;
  productMap: Map<string, QuoteProductRow>;
  stock: Map<string, number>;
  taxRate: Decimal;
};

/** Kemasan baris yang sudah diselesaikan untuk penetapan harga. */
export type ResolvedQuotePackaging = {
  id: string;
  name: string;
  /** Faktor konversi baris (isi per kemasan, ke satuan dasar). */
  isi: string;
  /** Harga jual per kemasan di master saat ini; null = belum diatur. */
  salePrice: string | null;
};
