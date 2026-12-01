/**
 * GUD-23: penerapan stok impor per baris produk.
 *
 * Mode "add" mempertahankan perilaku lama (qty impor = delta), sedangkan
 * mode "set" menjadikan on-hand sama dengan qty impor — re-import berkas
 * yang berubah tidak lagi menggandakan stok. Pembacaan on-hand memakai
 * kunci produk→on-hand yang sama dengan penulis stok lain.
 */
import { and, eq } from "drizzle-orm";
import type { Tx } from "@/db";
import { products } from "@/db/schema";
import { applyStockMovement, lockStockQty, recomputeCostFromLedger } from "@/server/inventory";
import { AppError } from "@/lib/errors";
import { d, type Decimal } from "@/lib/money";
import type { MappedProduct } from "@/lib/import-parse";

/**
 * IMP-01/IMP-02: pesan penolakan per baris SEBELUM produk ditulis.
 * `existing` membawa flag TERSIMPAN (bukan flag file) untuk produk lama;
 * produk baru memakai flag baris karena flag itulah yang akan disimpan.
 * Mengembalikan null bila baris boleh melanjutkan penerapan stok.
 */
export async function importStockRowError(
  tx: Tx,
  input: {
    companyId: string;
    warehouseId: string;
    existing?: { id: string; trackStock: boolean; trackBatch: boolean; trackSerial: boolean } | null;
    value: MappedProduct;
    importStock: boolean;
    mode: "add" | "set";
    /** Biaya per satuan dasar hasil konversi baris Accurate. */
    unitCost?: number;
    /** Konfirmasi eksplisit untuk saldo non-nol dengan biaya 0. */
    allowZeroCost?: boolean;
  },
): Promise<string | null> {
  if (!input.importStock) return null;
  if (input.mode === "set" && !input.value.stockProvided) {
    return (
      `Mode setel stok memerlukan kolom Stok yang terisi untuk ${input.value.sku}; ` +
      "sel kosong tidak boleh diartikan sebagai nol. Lengkapi kolom Stok atau gunakan mode tambah."
    );
  }
  const stockRequested =
    input.mode === "set" ? input.value.stockProvided : input.value.stock > 0;
  if (!stockRequested) return null;
  const tracking = input.existing ?? {
    trackStock: input.value.trackStock,
    trackBatch: input.value.trackBatch,
    trackSerial: input.value.trackSerial,
  };
  let changesStock = input.value.stock > 0;
  let increasesStock = input.value.stock > 0;
  if (input.mode === "set") {
    // Setel ke qty yang sama bukan delta — jangan tolak no-op.
    const current = input.existing
      ? await lockStockQty(tx, input.companyId, input.warehouseId, input.existing.id)
      : d(0);
    changesStock = !d(input.value.stock).eq(current);
    // Penurunan mode setel memakai biaya buku, bukan biaya file;
    // guard biaya 0 hanya relevan untuk penambahan.
    increasesStock = d(input.value.stock).gt(current);
  }
  if (changesStock && !tracking.trackStock) {
    return "Produk non-persediaan/jasa tidak boleh menerima stok awal — kosongkan Qty atau ubah Jenis Barang menjadi INV.";
  }
  if (changesStock && tracking.trackSerial) {
    return "Produk bernomor seri tidak dapat menerima perubahan stok lewat impor ini — impor stoknya lewat Penerimaan dengan daftar nomor seri.";
  }
  if (changesStock && tracking.trackBatch) {
    return "Produk ber-batch tidak dapat menerima perubahan stok lewat impor ini — impor stoknya lewat Penerimaan dengan batch/kedaluwarsa.";
  }
  const unitCost =
    input.unitCost ?? input.value.openingCost ?? input.value.costPrice;
  if (increasesStock && unitCost === 0 && !input.allowZeroCost) {
    return `Nilai satuan saldo awal untuk ${input.value.sku} masih 0. Isi Nilai Satuan/Harga Beli, atau centang "Izinkan biaya 0" bila stok memang gratis.`;
  }
  return null;
}

export async function applyImportedStock(
  tx: Tx,
  input: {
    companyId: string;
    userId: string;
    jobId: string;
    fileName: string;
    warehouseId: string;
    productId: string;
    value: MappedProduct;
    mode?: "add" | "set";
    date?: string;
    /** Biaya per satuan dasar hasil konversi baris Accurate. */
    unitCost?: number;
    /** Konfirmasi eksplisit untuk saldo non-nol dengan biaya 0. */
    allowZeroCost?: boolean;
  },
): Promise<{ value: Decimal; qty: Decimal } | null> {
  const target = d(input.value.stock);
  const mode = input.mode ?? "add";
  if (mode === "set" && !input.value.stockProvided) {
    throw new AppError(
      "VALIDATION",
      `Mode setel stok memerlukan kolom Stok yang terisi untuk ${input.value.sku}; ` +
        "sel kosong tidak boleh diartikan sebagai nol. Lengkapi kolom Stok atau gunakan mode tambah.",
    );
  }
  const current =
    mode === "set"
      ? await lockStockQty(tx, input.companyId, input.warehouseId, input.productId)
      : d(0);
  const delta = mode === "set" ? target.minus(current) : target;
  if (delta.eq(0)) return null;
  // IMP-01: guard domain — flag batch/seri/non-persediaan dibaca dari
  // produk TERSIMPAN, bukan dari flag file impor. Imported stock uses a
  // single movement, so it cannot maintain batch quantities or serial
  // identities; any nonzero delta must be rejected here even when a
  // caller bypasses the row-level guard.
  const [costRow] = await tx
    .select({
      costPrice: products.costPrice,
      name: products.name,
      trackStock: products.trackStock,
      trackBatch: products.trackBatch,
      trackSerial: products.trackSerial,
    })
    .from(products)
    .where(and(eq(products.companyId, input.companyId), eq(products.id, input.productId)))
    .limit(1)
    .for("update");
  if (!costRow) throw new AppError("NOT_FOUND", "Produk impor stok tidak ditemukan.");
  if (!costRow.trackStock) {
    throw new AppError(
      "VALIDATION",
      `${costRow.name} adalah produk non-persediaan/jasa dan tidak dapat menerima stok impor.`,
    );
  }
  if (costRow.trackBatch || costRow.trackSerial) {
    throw new AppError(
      "VALIDATION",
      `${costRow.name} ${costRow.trackSerial ? "bernomor seri" : "ber-batch"} — perubahan stok tidak dapat dilakukan lewat impor. ` +
        "Gunakan Penerimaan dengan daftar nomor seri/batch agar stok per seri/batch tetap utuh.",
    );
  }
  // Penurunan stok harus dinilai pada biaya buku yang sedang berlaku,
  // bukan harga di file impor. Memakai harga file dapat membuat nilai
  // ledger/AVCO negatif saat file memuat harga yang lebih tinggi.
  const fileCost = input.unitCost ?? input.value.openingCost ?? input.value.costPrice;
  if (delta.gt(0) && fileCost === 0 && !input.allowZeroCost) {
    throw new AppError(
      "VALIDATION",
      `Nilai satuan saldo awal untuk ${costRow.name} masih 0. Isi Nilai Satuan/Harga Beli, atau konfirmasi biaya 0.`,
    );
  }
  const movementCost = delta.lt(0)
    ? d(costRow.costPrice ?? fileCost)
    : d(fileCost);
  await applyStockMovement(tx, {
    companyId: input.companyId,
    warehouseId: input.warehouseId,
    productId: input.productId,
    delta,
    unitCost: movementCost,
    movementType: "opening",
    referenceType: "import",
    referenceId: input.jobId,
    referenceNumber: input.fileName,
    reason:
      mode === "set"
        ? "Setel saldo awal migrasi ke qty impor"
        : "Saldo awal migrasi",
    userId: input.userId,
    date: input.date,
  });
  await recomputeCostFromLedger(tx, input.companyId, input.productId);
  return { value: delta.mul(movementCost), qty: delta };
}
