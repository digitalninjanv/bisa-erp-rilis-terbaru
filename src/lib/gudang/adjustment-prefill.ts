import { d } from "@/lib/money";

/**
 * Aksi kedaluwarsa → formulir penyesuaian terisi. Parameter URL adalah
 * masukan tak tepercaya: hanya produk/gudang ber-UUID yang diteruskan
 * (halaman tetap memvalidasi kepemilikan perusahaan sebelum memakai),
 * qty harus angka berhingga bukan nol, dan teks dibatasi panjangnya.
 */
export const ADJUSTMENT_PREFILL_TYPES = [
  "adjustment",
  "damaged",
  "expired",
  "lost",
  "quarantine",
] as const;

export type AdjustmentPrefillType = (typeof ADJUSTMENT_PREFILL_TYPES)[number];

export type AdjustmentPrefillQuery = {
  product?: string;
  warehouse?: string;
  qty?: string;
  reason?: string;
  batch?: string;
  type?: string;
};

export type AdjustmentPrefill = {
  productId: string;
  warehouseId?: string;
  qty?: string;
  reason?: string;
  batchNumber?: string;
  type: AdjustmentPrefillType;
};

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MAX_REASON_LENGTH = 300;
const MAX_BATCH_LENGTH = 80;

function cleanText(value: string | undefined, maxLength: number): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLength);
}

function isPrefillType(value: string | undefined): value is AdjustmentPrefillType {
  return (ADJUSTMENT_PREFILL_TYPES as readonly string[]).includes(value ?? "");
}

/**
 * Jenis dokumen disimpulkan dari alasan bila tautan hanya membawa
 * `reason` (mis. dari baris kedaluwarsa). Tanpa petunjuk, perilaku
 * bawaan formulir tetap "adjustment" (koreksi bertanda).
 */
function inferTypeFromReason(reason: string | undefined): AdjustmentPrefillType {
  const value = reason?.toLowerCase() ?? "";
  if (!value) return "adjustment";
  if (value.includes("kedaluwarsa") || value.includes("expired")) return "expired";
  if (value.includes("rusak") || value.includes("damaged") || value.includes("pecah")) {
    return "damaged";
  }
  if (value.includes("hilang") || value.includes("lost")) return "lost";
  if (value.includes("karantina") || value.includes("quarantine")) return "quarantine";
  return "adjustment";
}

export function parseAdjustmentPrefill(
  query: AdjustmentPrefillQuery,
): AdjustmentPrefill | null {
  const productId = query.product?.trim();
  if (!productId || !UUID_PATTERN.test(productId)) return null;

  const warehouseId = query.warehouse?.trim();
  const reason = cleanText(query.reason, MAX_REASON_LENGTH);
  const type = isPrefillType(query.type)
    ? query.type
    : inferTypeFromReason(reason);

  let qty: string | undefined;
  const rawQty = query.qty?.trim();
  if (rawQty) {
    try {
      const parsed = d(rawQty);
      if (parsed.isFinite() && !parsed.isZero()) {
        // Jenis keluar (rusak/kedaluwarsa/hilang/karantina) memakai
        // magnitudo positif; koreksi "adjustment" mempertahankan tanda.
        qty = (type === "adjustment" ? parsed : parsed.abs()).toString();
      }
    } catch {
      qty = undefined;
    }
  }

  return {
    productId,
    ...(warehouseId && UUID_PATTERN.test(warehouseId) ? { warehouseId } : {}),
    ...(qty ? { qty } : {}),
    ...(reason ? { reason } : {}),
    ...(cleanText(query.batch, MAX_BATCH_LENGTH)
      ? { batchNumber: cleanText(query.batch, MAX_BATCH_LENGTH) }
      : {}),
    type,
  };
}

/**
 * Pisahkan alasan hasil tautan menjadi kategori terkonfigurasi + rincian.
 * "Kedaluwarsa — batch B1" cocok ke kategori "Kedaluwarsa" dengan detail
 * "batch B1"; teks bebas yang tidak cocok tetap menjadi rincian supaya
 * tidak hilang.
 */
export function matchAdjustmentReason(
  reasons: readonly string[],
  raw: string | undefined,
): { category: string | null; detail: string } {
  const value = raw?.trim();
  if (!value) return { category: null, detail: "" };
  const [head, ...rest] = value.split(" — ");
  const category = reasons.find(
    (reason) => reason.trim().toLowerCase() === head.trim().toLowerCase(),
  );
  if (!category) return { category: null, detail: value };
  return { category, detail: rest.join(" — ").trim() };
}
