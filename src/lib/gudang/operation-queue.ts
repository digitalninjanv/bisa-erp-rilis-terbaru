import { formatNumber } from "@/lib/money";

/** Jenis kartu Mode Operasi. `low_stock`, `expiry`, dan `approval`
 *  adalah kartu agregat lintas dokumen — bukan dokumen tunggal. */
export type OperationQueueCardKind =
  | "purchase_order"
  | "transfer"
  | "opname_task"
  | "low_stock"
  | "expiry"
  | "approval";

export type OperationQueueCard = {
  kind: OperationQueueCardKind;
  id: string;
  /** Nomor dokumen persis seperti tercetak ("" untuk tugas opname dan
   *  kartu agregat — tidak dibuka lewat pindaian). */
  number: string;
  title: string;
  detail: string;
  href: string;
  productIds: string[];
  /** Tugas opname milik pengguna yang sedang masuk. */
  mine: boolean;
  dueDate: string | null;
};

export type OperationQueue = {
  myTasks: OperationQueueCard[];
  queue: OperationQueueCard[];
};

export type OperationAggregateCounts = {
  /** Produk aktif dengan total on-hand ≤ stok minimum. */
  lowStock: number;
  /** Batch ber-qty dengan tanggal kedaluwarsa ≤ hari ini + jendela. */
  expiringBatches: number;
  /** Bagian dari `expiringBatches` yang sudah lewat tanggal. */
  expiredBatches: number;
  pendingAdjustments: number;
  pendingOpnames: number;
  submittedPurchaseRequests: number;
};

/**
 * Kartu agregat hanya lahir dari angka > 0 — antrean tidak boleh
 * menampilkan kartu nol (pola yang sama dengan WorkQueue beranda).
 * Semua tautan menuju halaman yang sudah menjadi sumber angka itu.
 */
export function buildOperationAggregateCards(
  counts: OperationAggregateCounts,
): OperationQueueCard[] {
  const cards: OperationQueueCard[] = [];

  if (counts.lowStock > 0) {
    cards.push({
      kind: "low_stock",
      id: "aggregate:low-stock",
      number: "",
      title: "Stok menipis",
      detail: `${formatNumber(counts.lowStock)} produk aktif di bawah stok minimum`,
      href: "/app/gudang/produk?lowStock=1",
      productIds: [],
      mine: false,
      dueDate: null,
    });
  }

  if (counts.expiringBatches > 0) {
    const nearExpiry = Math.max(0, counts.expiringBatches - counts.expiredBatches);
    const detail =
      counts.expiredBatches > 0
        ? `${formatNumber(counts.expiredBatches)} batch sudah kedaluwarsa${
            nearExpiry > 0 ? ` · ${formatNumber(nearExpiry)} mendekati` : ""
          }`
        : `${formatNumber(counts.expiringBatches)} batch mendekati kedaluwarsa`;
    cards.push({
      kind: "expiry",
      id: "aggregate:expiry",
      number: "",
      title: "Kedaluwarsa & mendekati",
      detail,
      href: "/app/gudang#kedaluwarsa",
      productIds: [],
      mine: false,
      dueDate: null,
    });
  }

  const approvalTotal =
    counts.pendingAdjustments +
    counts.pendingOpnames +
    counts.submittedPurchaseRequests;
  if (approvalTotal > 0) {
    const parts: string[] = [];
    if (counts.pendingAdjustments > 0) {
      parts.push(`${formatNumber(counts.pendingAdjustments)} penyesuaian`);
    }
    if (counts.pendingOpnames > 0) {
      parts.push(`${formatNumber(counts.pendingOpnames)} opname`);
    }
    if (counts.submittedPurchaseRequests > 0) {
      parts.push(`${formatNumber(counts.submittedPurchaseRequests)} permintaan pembelian`);
    }
    cards.push({
      kind: "approval",
      id: "aggregate:approval",
      number: "",
      title: "Persetujuan tertunda",
      detail: `${parts.join(" · ")} menunggu tindakan`,
      href: "/app/gudang/persetujuan",
      productIds: [],
      mine: false,
      dueDate: null,
    });
  }

  return cards;
}
