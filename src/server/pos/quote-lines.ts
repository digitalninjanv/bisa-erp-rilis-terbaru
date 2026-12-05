// POS-05/POS-06 (audit 2026-11-30): penetapan harga baris dipisah dari
// quote.ts agar ratchet ukuran berkas (≤800 baris) tetap terjaga.
// Perilaku sama dengan badan yang sebelumnya hidup di quote.ts.

import { AppError } from "@/lib/errors";
import { toBaseQty } from "@/lib/packaging";
import { computeGroupUnitPrice, isCostMarkupRule } from "@/lib/pricing/group-price";
import {
  D,
  d,
  lineDiscount,
  lineTax,
  roundTo,
  toDb,
  type Decimal,
  type DiscountType,
} from "@/lib/money";
import { normalizeSerialNumbers } from "@/server/serials";
import type {
  LoadedPromotion,
  LoadedQuoteContext,
  QuoteContext,
  QuoteLine,
  QuoteResult,
  ResolvedQuotePackaging,
} from "./quote-types";

export function priceQuoteLines(
  ctx: QuoteContext,
  loaded: LoadedQuoteContext,
  packagings: (ResolvedQuotePackaging | null)[],
) {
  const { productMap, priceRules, promotionMap, stock, taxRate } = loaded;
  const group = loaded.group;
  const settings = loaded.settings;
  const lines: QuoteLine[] = [];
  const promotionMinimums = new Map<string, LoadedPromotion>();
  let subtotal = d(0);
  let discountTotal = d(0);
  let taxTotal = d(0);
  // POS-DISC-01: manual discounts are judged per line against the line
  // gross (qty × normal price). Group price rules are NOT manual
  // discounts and never count toward the threshold.
  const discountThreshold = d(settings.posDiscountThresholdPercent);
  let maxManualPercent = d(0);
  // POS1-10: persen terhadap bruto harga normal — kini hanya
  // informasi tambahan audit, bukan basis penilaian ambang.
  let maxGrossPercent = d(0);
  const overThresholdLines: string[] = [];

  for (let lineIndex = 0; lineIndex < ctx.lines.length; lineIndex++) {
    const line = ctx.lines[lineIndex];
    const product = productMap.get(line.productId);
    if (!product) throw new AppError("VALIDATION", "Produk tidak ditemukan atau sudah dihapus.");
    if (!product.isActive && !ctx.allowInactiveProducts) {
      throw new AppError("VALIDATION", `${product.name} sedang tidak aktif.`);
    }
    // S4: qty baris adalah qty INPUT (dalam kemasan terpilih, atau
    // satuan dasar); seluruh aritmetika di bawah berjalan pada qty
    // SATUAN DASAR hasil konversi tunggal di titik ini.
    const pack = packagings[lineIndex];
    const qtyInput = d(line.qty);
    if (qtyInput.lte(0)) throw new AppError("VALIDATION", `Jumlah ${product.name} harus lebih dari nol.`);
    if (qtyInput.decimalPlaces() > 3) throw new AppError("VALIDATION", "Jumlah maksimal 3 desimal.");
    const qty = pack ? d(toBaseQty(toDb(qtyInput), pack.isi)) : qtyInput;

    // SIM-2 S7B-2 Batch 5: produk serial wajib memilih seri per unit.
    const serialNumbersForLine = product.trackSerial
      ? normalizeSerialNumbers(line.serialNumbers ?? [])
      : [];
    if (product.trackSerial) {
      if (!qty.isInteger() || serialNumbersForLine.length !== qty.toNumber()) {
        throw new AppError(
          "VALIDATION",
          `Pilih nomor seri untuk setiap unit ${product.name} (dibutuhkan ${qty.toString()} nomor seri).`,
        );
      }
      if (new Set(serialNumbersForLine).size !== serialNumbersForLine.length) {
        throw new AppError("VALIDATION", `Nomor seri ${product.name} dipilih lebih dari sekali.`);
      }
    }

    // FIX-POS Tahap 2 (POS3-04): pada mode harga beku, snapshot baris
    // adalah harga normalnya — transaksi masa lalu dibukukan pada
    // harga saat ia terjadi, bukan harga master hari ini.
    // S4: snapshot baris berkemasan adalah harga PER KEMASAN yang
    // dibebankan di struk offline; harga normal per satuan dasarnya
    // adalah snapshot itu dibagi faktor cuplikan baris.
    let normalUnitPrice = d(product.salePrice);
    let grossOverride: Decimal | null = null;
    if (ctx.frozenPrices) {
      if (line.unitPrice == null) {
        throw new AppError(
          "VALIDATION",
          `Snapshot harga ${product.name} tidak lengkap; penyelesaian pada harga struk offline tidak dapat dilakukan untuk item ini.`,
        );
      }
      if (pack) {
        grossOverride = qtyInput.mul(d(line.unitPrice));
        normalUnitPrice = grossOverride.div(qty);
      } else {
        normalUnitPrice = d(line.unitPrice);
      }
    } else if (pack) {
      // S4: harga jual kemasan INDEPENDEN dari master — hitung bruto langsung
      // dari qtyInput × harga kemasan agar pembagian isi non-bulat (mis. /6, /12)
      // tidak memicu selisih 0.0002 akibat pembulatan unit 4 desimal.
      if (pack.salePrice != null) {
        grossOverride = qtyInput.mul(d(pack.salePrice));
        normalUnitPrice = grossOverride.div(qty);
      } else {
        normalUnitPrice = d(product.salePrice);
      }
    }
    const gross = grossOverride ?? qty.mul(normalUnitPrice);

    let effectiveUnitPrice = normalUnitPrice;
    let effectiveGross = gross;
    let groupUnitPrice = normalUnitPrice;
    let appliedType: DiscountType | null = null;
    let appliedValue = d(0);

    // S4: aturan harga kelompok adalah harga PER SATUAN DASAR per
    // produk — baris berkemasan tidak tunduk padanya karena harga
    // kemasan memang berdiri sendiri (itulah makna harga kemasan
    // independen di master). Diskon manual kasir tetap berlaku.
    if (group && !ctx.frozenPrices && !pack) {
      const rule = priceRules.get(product.id);
      if (rule && d(rule.value).gte(0)) {
        groupUnitPrice = computeGroupUnitPrice({
          ruleType: rule.type,
          ruleValue: rule.value,
          salePrice: normalUnitPrice,
          costPrice: product.costPrice,
          roundingStep: group.roundingStep,
          roundingDirection: group.roundingDirection,
        });
        if (isCostMarkupRule(rule.type) && groupUnitPrice.gt(normalUnitPrice)) {
          effectiveUnitPrice = groupUnitPrice;
          effectiveGross = qty.mul(effectiveUnitPrice);
        }
        appliedType = rule.type === "percent" || rule.type === "cost_markup_percent" ? "percent" : "nominal";
        appliedValue = d(rule.value);
      }
    }

    const groupDiscount = effectiveUnitPrice.minus(groupUnitPrice).mul(qty);

    // POS-06: promo divalidasi & dihitung server. Diskon promo bukan
    // diskon manual: ia tidak masuk ambang `pos.discount` dan tidak
    // boleh dicampur dengan diskon manual pada baris yang sama.
    let promotion: LoadedPromotion | null = null;
    let promotionDiscount = d(0);
    if (line.promotionId) {
      if (line.discountType && d(line.discountValue).gt(0)) {
        throw new AppError(
          "VALIDATION",
          `Baris ${product.name} memuat promo dan diskon manual sekaligus — pilih salah satu.`,
        );
      }
      promotion = promotionMap.get(line.promotionId) ?? null;
      if (!promotion) {
        throw new AppError(
          "VALIDATION",
          "Promo yang dipilih tidak ditemukan. Muat ulang daftar promo lalu coba lagi.",
          { kind: "price_conflict" },
        );
      }
      if (!promotion.active) {
        throw new AppError("VALIDATION", `Promo "${promotion.name}" sudah tidak aktif.`, {
          kind: "price_conflict",
        });
      }
      if (line.promotionVersion && line.promotionVersion !== promotion.version) {
        throw new AppError(
          "VALIDATION",
          `Promo "${promotion.name}" sudah berubah sejak dimuat. Muat ulang daftar promo sebelum melanjutkan.`,
          { kind: "price_conflict" },
        );
      }
      if (promotion.productId && promotion.productId !== product.id) {
        throw new AppError("VALIDATION", `Promo "${promotion.name}" bukan untuk produk ${product.name}.`);
      }
      if (d(promotion.value).lte(0)) {
        throw new AppError("VALIDATION", `Promo "${promotion.name}" tidak memiliki nilai diskon.`);
      }
      promotionDiscount = lineDiscount({
        qty,
        unitPrice: groupUnitPrice,
        type: promotion.type,
        // Nominal promo adalah potongan PER UNIT, sama dengan terminal.
        value:
          promotion.type === "nominal"
            ? D.min(d(promotion.value), groupUnitPrice)
            : promotion.value,
      });
      promotionMinimums.set(promotion.id, promotion);
      appliedType = promotion.type;
      appliedValue = d(promotion.value);
    }

    let manualDiscount = d(0);
    if (line.discountType && d(line.discountValue).gt(0)) {
      manualDiscount = lineDiscount({
        qty,
        unitPrice: groupUnitPrice,
        type: line.discountType,
        value: line.discountValue,
      });
      appliedType = line.discountType;
      appliedValue = d(line.discountValue);
    }

    if (manualDiscount.gt(0)) {
      // POS1-10 (mencabut basis T3R-6): persen yang dinilai terhadap
      // ambang adalah persen terhadap HARGA TRANSAKSI AKTUAL sebelum
      // diskon manual — qty × harga kelompok. T3R-6 menilai terhadap
      // bruto harga normal, yang terbukti membalik semantik penjaga:
      // pada produk berharga normal Rp100.000 yang harga kelompoknya
      // Rp500, diskon manual 100% (meng-nol-kan sisa yang harus dibayar
      // pelanggan) ternilai hanya 0,5% dan lolos tanpa izin maupun
      // audit. Yang dijaga adalah tindakan manual kasir atas harga
      // yang benar-benar berlaku, bukan proporsinya terhadap harga
      // normal yang sudah didiskon kelompok. Tanpa kelompok, harga
      // kelompok = harga normal sehingga penilaian tidak berubah.
      // Persen terhadap bruto tetap dihitung sebagai informasi
      // tambahan untuk audit override.
      const transactionGross = qty.mul(groupUnitPrice);
      const percent = transactionGross.gt(0) ? manualDiscount.div(transactionGross).mul(100) : d(100);
      const grossPercent = gross.gt(0) ? manualDiscount.div(gross).mul(100) : d(0);
      if (percent.gt(maxManualPercent)) maxManualPercent = percent;
      if (grossPercent.gt(maxGrossPercent)) maxGrossPercent = grossPercent;
      if (percent.gt(discountThreshold)) overThresholdLines.push(product.name);
    }

    const discount = D.min(
      D.max(groupDiscount.plus(manualDiscount).plus(promotionDiscount), 0),
      effectiveGross,
    );
    const net = effectiveGross.minus(discount);
    const lineTaxRate = product.isTaxExempt ? d(0) : taxRate;
    const tax = lineTax({ net, rate: lineTaxRate, inclusive: true });

    subtotal = subtotal.plus(effectiveGross);
    discountTotal = discountTotal.plus(discount);
    taxTotal = taxTotal.plus(tax);

    lines.push({
      productId: product.id,
      sku: product.sku,
      name: product.name,
      packagingId: pack?.id ?? null,
      packagingName: pack?.name ?? null,
      qtyInput: qtyInput.toNumber(),
      // Kanonis tanpa ekor desimal DB ("40.0000" → "40") — nilai yang
      // sama, bentuk yang stabil untuk klien & cuplikan muatan.
      isiSnapshot: pack ? d(pack.isi).toString() : "1",
      qty: qty.toNumber(),
      unitPrice: effectiveUnitPrice.toNumber(),
      groupUnitPrice: groupUnitPrice.toNumber(),
      gross: effectiveGross.toNumber(),
      discountType: appliedType,
      discountValue: appliedValue.toNumber(),
      discountAmount: discount.toNumber(),
      groupDiscountAmount: groupDiscount.toNumber(),
      manualDiscountAmount: manualDiscount.toNumber(),
      promotionId: promotion?.id ?? null,
      promotionName: promotion?.name ?? null,
      promotionVersion: promotion?.version ?? null,
      promotionDiscountAmount: promotionDiscount.toNumber(),
      taxRate: lineTaxRate.toNumber(),
      taxAmount: tax.toNumber(),
      lineTotal: net.toNumber(),
      unitCost: d(product.costPrice).toNumber(),
      stock: product.trackStock ? (stock.get(product.id) ?? 0) : Number.MAX_SAFE_INTEGER,
      trackStock: product.trackStock,
      trackBatch: product.trackBatch,
      trackSerial: product.trackSerial,
      serialNumbers: serialNumbersForLine,
    });
  }

  // POS-06: minimum subtotal promo dinilai dari bruto SEBELUM diskon
  // (sama dengan katalog promo terminal). Pelanggaran menggagalkan
  // kuotasi — promo tidak diposting dengan syarat yang tidak terpenuhi.
  for (const promotion of promotionMinimums.values()) {
    if (subtotal.lt(d(promotion.minSubtotal))) {
      throw new AppError(
        "VALIDATION",
        `Promo "${promotion.name}" memerlukan belanja minimal ${d(promotion.minSubtotal).toFixed(0)}; subtotal saat ini ${subtotal.toFixed(0)}.`,
      );
    }
  }

  // POS-DISC-01 (D-10): a manual discount above the company threshold is
  // a supervisor-level act — it requires the `pos.discount` permission.
  const manualDiscountOverride =
    overThresholdLines.length > 0
      ? {
          maxPercent: maxManualPercent.toNumber(),
          thresholdPercent: discountThreshold.toNumber(),
          lines: overThresholdLines,
          maxGrossPercent: maxGrossPercent.toNumber(),
        }
      : null;
  if (manualDiscountOverride && !ctx.canDiscount) {
    throw new AppError(
      "VALIDATION",
      `Diskon manual efektif ${maxManualPercent.toDecimalPlaces(2).toString()}% pada ${overThresholdLines[0]} melebihi ambang ${discountThreshold.toDecimalPlaces(2).toString()}%. Diskon di atas ambang memerlukan persetujuan supervisor/manajer (izin Diskon manual POS).`,
    );
  }
  return { lines, subtotal, discountTotal, taxTotal, manualDiscountOverride };
}

export type PriceQuoteLinesResult = ReturnType<typeof priceQuoteLines>;

// Menjaga tipe hasil tetap tersedia bagi pemanggil tanpa mengekspor
// detail internal loaded context.
export type PriceQuoteLine = QuoteLine;
export type PriceQuoteResult = QuoteResult;
