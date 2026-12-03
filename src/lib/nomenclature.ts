/**
 * Sumber tunggal (Single Source of Truth) untuk kata baku, aturan penulisan,
 * kamus status dokumen, satuan default, dan rumus perhitungan bisnis lintas
 * modul (POS, Gudang, Akuntansi, HR/Payroll, Analisa).
 *
 * Setiap modul UI, laporan, maupun validasi wajib mengacu pada konstanta dan
 * helper di berkas ini agar tidak terjadi duplikasi istilah maupun perbedaan
 * rumus antar layar.
 */

import { d } from "@/lib/money";

/* ------------------------------------------------------------------ */
/* 1. Aturan Satuan (Unit of Measure)                                 */
/* ------------------------------------------------------------------ */

export const DEFAULT_UNIT_CODE = "PCS" as const;

export function normalizeUnitCode(code: string | null | undefined): string {
  const cleaned = code?.trim();
  return cleaned ? cleaned.toUpperCase() : DEFAULT_UNIT_CODE;
}

/* ------------------------------------------------------------------ */
/* 2. Kamus Istilah Baku (Canonical Business Glossary)                */
/* ------------------------------------------------------------------ */

export const CANONICAL_TERMS = {
  // Penjualan & Laba
  grossSales: "Penjualan kotor",
  netSalesExclTax: "Penjualan bersih (eks. PPN)",
  grossProfitExclTax: "Laba kotor (eks. PPN)",
  salesDiscount: "Diskon penjualan",

  // Harga Pokok & Stok
  avgUnitCost: "Harga pokok rata-rata (AVCO)",
  qtyOnHand: "Stok fisik",
  qtyAvailable: "Stok tersedia",

  // HR & Payroll
  fixedAndLeaveDeductions: "Potongan tetap & cuti",
  allPayrollDeductions: "Total seluruh potongan",
  grossPay: "Gaji kotor",
  netPay: "Gaji bersih",
} as const;

/* ------------------------------------------------------------------ */
/* 3. Kamus Status Dokumen Baku                                       */
/* ------------------------------------------------------------------ */

export const DOCUMENT_STATUS_LABELS = {
  // Siklus persetujuan & draf
  draft: "Draf",
  submitted: "Diajukan",
  pending: "Menunggu",
  approved: "Disahkan",
  rejected: "Ditolak",

  // Siklus posting & selesai
  posted: "Diposting",
  completed: "Selesai",
  received: "Diterima",
  settled: "Lunas",
  paid: "Dibayar",
  done: "Selesai",

  // Siklus parsial & proses berjalan
  partial: "Sebagian",
  partially_resolved: "Selesai sebagian",
  resolved: "Selesai",
  held: "Ditahan",
  in_transit: "Dalam pengiriman",
  returned: "Diretur",

  // Status aktif / sesi / periode
  open: "Terbuka",
  closed: "Ditutup",
  locked: "Dikunci",
  active: "Aktif",
  inactive: "Nonaktif",
  revoked: "Dicabut",

  // Pembatalan
  void: "Dibatalkan",
  cancelled: "Dibatalkan",
  abandoned: "Dibatalkan",
} as const satisfies Record<string, string>;

export type CanonicalDocumentStatus = keyof typeof DOCUMENT_STATUS_LABELS;

export function formatDocumentStatusLabel(status: string): string {
  return (DOCUMENT_STATUS_LABELS as Record<string, string>)[status] ?? status;
}

/* ------------------------------------------------------------------ */
/* 4. Daftar Akun COA Template yang Dianggap Duplikat / Non-Baku      */
/* ------------------------------------------------------------------ */

/**
 * Kode akun template warisan yang terduplikasi oleh akun ber-mappingKey
 * resmi (mis. 400004 duplikat 440101 "Diskon Penjualan" yang memegang
 * key "sales_discount"). Disembunyikan dari pemilih UI baru kecuali sudah
 * terlanjur dipilih pada entitas yang sedang disunting.
 */
export const DEPRECATED_DUPLICATE_ACCOUNT_CODES = new Set<string>([
  "400004", // Duplikat 440101 (sales_discount)
  "720004", // Duplikat 720101 (Laba/Rugi Terealisasi)
  "720005", // Duplikat 720201 (Laba/Rugi Belum Terealisasi)
]);

/* ------------------------------------------------------------------ */
/* 5. Aturan Rumus Bisnis Tunggal                                     */
/* ------------------------------------------------------------------ */

/**
 * Menghitung penjualan bersih (eksklusif pajak) dan laba kotor secara
 * seragam di seluruh laporan (Ringkasan, Kategori, Produk Terlaris, Analisa).
 */
export function computeExclTaxRevenueAndProfit(input: {
  grossInclTax: string | number;
  taxAmount: string | number;
  costTotal: string | number;
}): { netRevenueExclTax: number; grossProfit: number } {
  const netRevenueExclTax = d(input.grossInclTax).minus(d(input.taxAmount));
  const grossProfit = netRevenueExclTax.minus(d(input.costTotal));
  return {
    netRevenueExclTax: netRevenueExclTax.toNumber(),
    grossProfit: grossProfit.toNumber(),
  };
}

/**
 * Total seluruh potongan pada satu run payroll (= Gaji Kotor - Gaji Bersih),
 * mencakup potongan tetap, cuti tidak berbayar, PPh 21, BPJS pekerja,
 * cicilan kasbon, dan cicilan pinjaman.
 */
export function computeTotalPayrollDeductions(input: {
  totalGross: string | number;
  totalNet: string | number;
}): number {
  return d(input.totalGross).minus(d(input.totalNet)).toNumber();
}
