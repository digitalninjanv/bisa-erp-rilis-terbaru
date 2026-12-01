// POS-07 (audit 2026-11-30): gerbang lokal sebelum transaksi masuk
// antrean offline. Dipisah dari pos-offline.ts agar ratchet ukuran
// berkas (≤800 baris) tetap terjaga.

import type { LocalQuoteCatalogEntry, QueuedSale } from "@/lib/pos-offline";

/**
 * POS-07 (audit 2026-11-30): gerbang SEBELUM penjualan masuk antrean
 * offline. Barang yang sudah keluar tidak boleh baru ditolak server saat
 * sinkron. Yang ditegakkan lokal:
 * - stok katalog dikurangi seluruh baris antrean yang belum tersinkron;
 * - diskon manual di atas ambang wajib izin `pos.discount` (promo tidak
 *   ikut dihitung — promo divalidasi server dari promoId/versi);
 * - kelompok harga tanpa pelanggan wajib izin `pos.discount`;
 * - penjualan utang TIDAK diantrekan offline (tidak ada plafon kredit
 *   lokal yang dapat dijamin; selesaikan saat tersambung).
 * Mengembalikan pesan penolakan, atau null bila lolos.
 */
export function offlineQueueBlocker(input: {
  cart: Array<{
    productId: string;
    qty: number;
    packagingId?: string | null;
    discountType?: "percent" | "nominal" | null;
    discountValue?: number;
  }>;
  catalog: Record<string, LocalQuoteCatalogEntry>;
  quote: {
    lines: Array<{
      productId: string;
      qty: number;
      groupUnitPrice: number;
      manualDiscountAmount: number;
    }>;
  } | null;
  queued: QueuedSale[];
  warehouseId: string;
  allowNegativeStock: boolean;
  debtActive: boolean;
  debtAmount: number;
  groupId: string | null;
  customerPresent: boolean;
  canDiscount: boolean;
  discountThresholdPercent: number;
}): string | null {
  if (input.debtActive && input.debtAmount > 0) {
    return "Penjualan utang tidak dapat diantrekan offline. Selesaikan saat koneksi tersedia agar limit kredit pelanggan diperiksa server.";
  }
  // Terminal tidak menyimpan kelompok pelanggan, jadi ikatan
  // pelanggan↔kelompok tidak dapat dibuktikan lokal. Antrean offline
  // hanya boleh memakai kelompok harga dengan izin `pos.discount`;
  // server tetap menulis audit override-nya.
  if (input.groupId && !input.canDiscount) {
    return "Kelompok harga memerlukan izin Diskon manual POS saat offline. Pilih harga normal atau selesaikan saat tersambung.";
  }
  if (!input.quote) {
    return "Total keranjang belum dapat dihitung, sehingga transaksi tidak aman diantrekan offline.";
  }
  if (!input.canDiscount) {
    const threshold = input.discountThresholdPercent;
    for (const line of input.quote.lines) {
      if (line.manualDiscountAmount <= 0) continue;
      const gross = line.qty * line.groupUnitPrice;
      const percent = gross > 0 ? (line.manualDiscountAmount / gross) * 100 : 100;
      if (percent > threshold) {
        return `Diskon manual ${percent.toFixed(2)}% melebihi ambang ${threshold}% dan memerlukan persetujuan supervisor. Transaksi tidak dapat diantrekan offline.`;
      }
    }
  }
  if (input.allowNegativeStock) return null;

  const baseQtyOf = (
    productId: string,
    qty: number,
    packagingId?: string | null,
  ): number | null => {
    if (!packagingId) return qty;
    const pack = input.catalog[productId]?.packagings?.find((row) => row.id === packagingId);
    if (!pack) return null;
    const isi = Number(pack.isi);
    return Number.isFinite(isi) && isi > 0 ? qty * isi : null;
  };

  const queuedByProduct = new Map<string, number>();
  for (const item of input.queued) {
    if (item.warehouseId !== input.warehouseId) continue;
    for (const line of item.lines) {
      const base = baseQtyOf(line.productId, line.qty, line.packagingId);
      if (base == null) continue;
      queuedByProduct.set(line.productId, (queuedByProduct.get(line.productId) ?? 0) + base);
    }
  }

  const needed = new Map<string, number>();
  for (const line of input.cart) {
    const base = baseQtyOf(line.productId, line.qty, line.packagingId);
    if (base == null) {
      return `Satuan kemasan produk di keranjang tidak dikenal katalog lokal. Transaksi tidak dapat diantrekan offline.`;
    }
    needed.set(line.productId, (needed.get(line.productId) ?? 0) + base);
  }
  for (const [productId, qty] of needed) {
    const product = input.catalog[productId];
    if (!product) {
      return "Stok produk tidak tersedia di katalog lokal. Transaksi tidak dapat diantrekan offline.";
    }
    if (!product.trackStock) continue;
    const available = product.stock - (queuedByProduct.get(productId) ?? 0);
    if (qty > available + 1e-9) {
      return `Stok ${product.name} tidak cukup untuk antrean offline: dibutuhkan ${qty}, tersedia ${Math.max(0, available)} (termasuk antrean yang belum tersinkron).`;
    }
  }
  return null;
}
