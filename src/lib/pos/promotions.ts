/** Engine promosi POS desktop — murni, tanpa React/Tauri/DB.
 *
 * Aturan diskon diwujudkan sebagai diskon BARIS sehingga server POS
 * tetap menghitung ulang (otoritatif) saat sinkronisasi. Promo tidak
 * pernah menimpa diskon manual kasir.
 */

export type PromotionRule = {
  id: string;
  name: string;
  type: "percent" | "nominal";
  value: number;
  minSubtotal: number;
  productId: string | null;
  /**
   * POS-06: versi definisi promo (turunan stabil dari aturannya).
   * Klien mengirim balik versi ini bersama promoId; server menolak
   * promo yang berubah sejak dimuat sehingga struk tidak pernah
   * dihitung dengan aturan lama yang sudah tidak berlaku.
   */
  version?: string;
};

export type PromotionLine = {
  productId: string;
  qty: number;
  unitPrice: number;
  discountType: "percent" | "nominal" | null;
  discountValue: number;
  /** Baris yang sudah membawa promo tidak ditawari promo kedua. */
  promotionId?: string | null;
};

/**
 * Versi stabil definisi promo. Nama sengaja tidak ikut: mengganti nama
 * tidak mengubah hak pelanggan, sedangkan tipe/nilai/minimum/produk iya.
 */
export function promotionVersionOf(rule: {
  type: string;
  value: string | number;
  minSubtotal: string | number;
  productId: string | null;
}): string {
  return [rule.type, String(rule.value), String(rule.minSubtotal), rule.productId ?? ""].join("|");
}

export function lineGross(line: PromotionLine): number {
  return line.qty * line.unitPrice;
}

export function eligiblePromotions(lines: PromotionLine[], rules: PromotionRule[]): PromotionRule[] {
  const subtotal = lines.reduce((sum, line) => sum + lineGross(line), 0);
  return rules.filter((rule) => {
    if (subtotal < rule.minSubtotal) return false;
    if (rule.productId && !lines.some((line) => line.productId === rule.productId)) return false;
    return lines.some((line) => promotionDiscountForLine(line, rule) !== null);
  });
}

/** Diskon baris yang dihasilkan promo, atau null bila tidak boleh diterapkan. */
export function promotionDiscountForLine(
  line: PromotionLine,
  rule: PromotionRule,
): { discountType: "percent" | "nominal"; discountValue: number } | null {
  if (line.discountType || line.promotionId) return null;
  if (rule.productId && rule.productId !== line.productId) return null;
  const gross = lineGross(line);
  if (gross <= 0 || rule.value <= 0) return null;
  if (rule.type === "percent") {
    const value = Math.min(100, rule.value);
    return value > 0 ? { discountType: "percent", discountValue: value } : null;
  }
  // Diskon nominal POS adalah potongan PER UNIT (lihat money.lineDiscount).
  return { discountType: "nominal", discountValue: Math.min(rule.value, line.unitPrice) };
}
