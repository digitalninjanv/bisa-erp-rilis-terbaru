// FIX-ARS Tahap 4: bagian dari pemecahan src/server/pos.ts mengikuti jahitan
// domain yang sudah ada di dalamnya. Perilaku tidak berubah;
// jalur impor publik tetap lewat src/server/pos.ts.

import { and, eq, inArray } from "drizzle-orm";
import type { Tx } from "@/db";
import {
  customerGroups,
  customerGroupPrices,
  customers,
  posPromotions,
  productPackagings,
  products,
  warehouses,
} from "@/db/schema";
import { AppError } from "@/lib/errors";
import { resolveLinePackagings } from "@/server/catalog";
import { cashRoundingForMode, d, roundTo, roundTotal, type RoundDirection, type RoundingMode } from "@/lib/money";
import { getBatchAvailability } from "@/server/batches";
import { getStock } from "@/server/inventory";
import { getConsumableReservation, getReservedQuantities } from "@/server/reservations";
import { todayISO } from "@/lib/format";

import { getCompanySettingsRow } from "@/server/settings";
import { promotionVersionOf } from "@/lib/pos/promotions";
import { priceQuoteLines } from "./quote-lines";
import type {
  LoadedPromotion,
  LoadedQuoteContext,
  QuoteContext,
  QuoteProductRow,
  QuoteResult,
  ResolvedQuotePackaging,
} from "./quote-types";
export type {
  CartLineInput,
  QuoteLine,
  QuoteLinePublic,
  QuoteResult,
  QuoteResultPublic,
} from "./quote-types";



export async function quoteCart(tx: Tx, ctx: QuoteContext): Promise<QuoteResult> {
  if (ctx.lines.length === 0) throw new AppError("VALIDATION", "Keranjang masih kosong.");
  if (ctx.lines.length > 200) throw new AppError("VALIDATION", "Maksimal 200 baris per transaksi.");

  // T3R-1: baris produk duplikat ditolak di domain. Terminal memang
  // menggabungkan baris, tetapi server action dapat dipanggil langsung —
  // dan duplikat mengakali dua penjaga per baris: ambang diskon manual
  // POS-DISC-01 (dua baris 9,5% lolos satu-satu, gabungannya 19%) serta
  // cek stok per baris di createSale. Satu produk = satu baris.
  // S4: kunci keunikan kini (produk, kemasan) — menjual 1 Dus + 3 Pcs
  // produk yang sama adalah DUA baris sah (bentuk masukan berbeda),
  // sedangkan produk yang sama dalam kemasan yang sama tetap ditolak.
  const seenLineKeys = new Set<string>();
  for (const line of ctx.lines) {
    const key = `${line.productId}|${line.packagingId ?? ""}`;
    if (seenLineKeys.has(key)) {
      throw new AppError(
        "VALIDATION",
        "Produk yang sama muncul lebih dari sekali — gabungkan jumlahnya dalam satu baris.",
      );
    }
    seenLineKeys.add(key);
  }

  const loaded = await loadQuoteContext(tx, ctx);
  const { settings, group } = loaded;

  const packagings = await resolveQuotePackagings(tx, ctx, loaded.productMap);

  const { lines, subtotal, discountTotal, taxTotal, manualDiscountOverride } =
    priceQuoteLines(ctx, loaded, packagings);

  const groupCashRounding =
    group && group.roundCashTotal && group.roundingStep > 0
      ? { step: group.roundingStep, direction: group.roundingDirection }
      : null;
  // SET-RND-01 (D-10): bila tidak ada aturan pembulatan total dari
  // kelompok, pembulatan perusahaan (companySettings.roundingMode)
  // menjadi bawaan — sebelumnya pengaturan ini tidak pernah diterapkan.
  const companyMode = settings.roundingMode as RoundingMode;
  const cashRounding = groupCashRounding ?? cashRoundingForMode(companyMode);
  const preRounding = subtotal.minus(discountTotal);
  const roundedRaw = groupCashRounding
    ? roundTo(preRounding, groupCashRounding.step, groupCashRounding.direction)
    : roundTotal(preRounding, companyMode).rounded;
  // Jangan pernah membulatkan penjualan positif menjadi nol: pembulatan
  // kas terdekat 500 pada harga 222 akan membuat barang gratis. Bila
  // hasil bulat <= 0, pertahankan nilai sebelum pembulatan.
  const rounded = preRounding.gt(0) && roundedRaw.lte(0) ? preRounding : roundedRaw;
  const adjustment = rounded.minus(preRounding);

  return {
    lines,
    subtotal: subtotal.toNumber(),
    discountTotal: discountTotal.toNumber(),
    taxTotal: taxTotal.toNumber(),
    netSales: subtotal.minus(discountTotal).minus(taxTotal).toNumber(),
    roundingAdjustment: adjustment.toNumber(),
    total: rounded.toNumber(),
    roundingMode: groupCashRounding
      ? `${groupCashRounding.direction}_${groupCashRounding.step}`
      : companyMode,
    cashRounding,
    discountAccountId: group?.discountAccountId ?? null,
    customerGroupName: group?.name,
    customerGroupId: group?.id,
    manualDiscountOverride,
    groupPriceOverride: loaded.groupPriceOverride,
  };
}

/**
 * FIX-ARS Tahap 4: fase dari quoteCart — badan dipindah apa adanya;
 * pemuatan konteks — pengaturan, gudang, kelompok harga & aturan
 * harganya, produk, stok tersedia (batch segar, dikurangi reservasi,
 * ditambah kembali reservasi yang dipenuhi), tarif pajak efektif.
 */


async function loadQuoteContext(tx: Tx, ctx: QuoteContext): Promise<LoadedQuoteContext> {
  const settings = await getCompanySettingsRow(tx, ctx.companyId);

  if (!settings) throw new AppError("VALIDATION", "Pengaturan perusahaan belum dibuat.");

  // POS-REF-01: the warehouse comes from the client, so the domain must
  // prove it belongs to this company and is still active — otherwise a
  // crafted request could move stock under a foreign warehouse id.
  const [warehouse] = await tx
    .select({ id: warehouses.id, name: warehouses.name, isActive: warehouses.isActive })
    .from(warehouses)
    .where(and(eq(warehouses.companyId, ctx.companyId), eq(warehouses.id, ctx.warehouseId)))
    .limit(1);
  if (!warehouse) throw new AppError("NOT_FOUND", "Gudang tidak ditemukan di perusahaan ini.");
  if (!warehouse.isActive) {
    throw new AppError("VALIDATION", `Gudang ${warehouse.name} sudah nonaktif.`);
  }

  let group: {
    id: string;
    name: string;
    roundingStep: number;
    roundingDirection: RoundDirection;
    roundCashTotal: boolean;
    discountAccountId: string | null;
  } | null = null;
  let groupPriceOverride: QuoteResult["groupPriceOverride"] = null;
  if (ctx.groupId) {
    // POS-05: kelompok harga adalah hak pelanggan, bukan pilihan bebas
    // kasir. Walk-in (tanpa pelanggan) atau pelanggan dengan kelompok
    // lain hanya boleh memakai kelompok ini lewat izin `pos.discount` —
    // dan override-nya diaudit oleh createSale.
    let customerGroupId: string | null = null;
    if (ctx.customerId) {
      const [customer] = await tx
        .select({ groupId: customers.groupId, name: customers.name })
        .from(customers)
        .where(and(eq(customers.companyId, ctx.companyId), eq(customers.id, ctx.customerId)))
        .limit(1);
      if (!customer) throw new AppError("VALIDATION", "Pelanggan tidak ditemukan di perusahaan ini.");
      customerGroupId = customer.groupId;
    }
    if (customerGroupId !== ctx.groupId && !ctx.canDiscount) {
      throw new AppError(
        "VALIDATION",
        "Kelompok harga hanya boleh dipakai sesuai kelompok pelanggan. Memilih kelompok lain memerlukan izin Diskon manual POS (pos.discount).",
      );
    }
    if (customerGroupId !== ctx.groupId) {
      groupPriceOverride = {
        groupId: ctx.groupId,
        groupName: "",
        customerId: ctx.customerId ?? null,
        customerGroupId,
      };
    }
    const [row] = await tx
      .select({
        id: customerGroups.id,
        name: customerGroups.name,
        roundingStep: customerGroups.roundingStep,
        roundingDirection: customerGroups.roundingDirection,
        roundCashTotal: customerGroups.roundCashTotal,
        discountAccountId: customerGroups.discountAccountId,
      })
      .from(customerGroups)
      .where(
        and(
          eq(customerGroups.companyId, ctx.companyId),
          eq(customerGroups.id, ctx.groupId),
          eq(customerGroups.isActive, true),
        ),
      )
      .limit(1);
    if (!row) throw new AppError("VALIDATION", "Kelompok harga tidak ditemukan atau nonaktif.");
    group = {
      id: row.id,
      name: row.name,
      roundingStep: row.roundingStep,
      roundingDirection: row.roundingDirection as RoundDirection,
      roundCashTotal: row.roundCashTotal,
      discountAccountId: row.discountAccountId,
    };
    if (groupPriceOverride) groupPriceOverride.groupName = row.name;
  }

  const ids = [...new Set(ctx.lines.map((line) => line.productId))];

  const priceRules = new Map<string, { type: import("@/lib/pricing/group-price").ActiveGroupPriceRuleType; value: string }>();
  if (group) {
    const rows = await tx
      .select({
        productId: customerGroupPrices.productId,
        ruleType: customerGroupPrices.ruleType,
        value: customerGroupPrices.value,
      })
      .from(customerGroupPrices)
      .where(
        and(
          eq(customerGroupPrices.companyId, ctx.companyId),
          eq(customerGroupPrices.groupId, group.id),
          inArray(customerGroupPrices.productId, ids),
        ),
      );
    for (const row of rows) {
      priceRules.set(row.productId, {
        type: row.ruleType as import("@/lib/pricing/group-price").ActiveGroupPriceRuleType,
        value: row.value,
      });
    }
  }
  // POS-06: promo selalu dinilai dari baris master, bukan dari angka
  // diskon kiriman klien. Versi definisi ikut dimuat untuk menolak
  // terminal yang masih memegang aturan promo lama.
  const promotionIds = [
    ...new Set(ctx.lines.map((line) => line.promotionId).filter((id): id is string => Boolean(id))),
  ];
  const promotionMap = new Map<string, LoadedPromotion>();
  if (promotionIds.length > 0) {
    const rows = await tx
      .select({
        id: posPromotions.id,
        name: posPromotions.name,
        type: posPromotions.type,
        value: posPromotions.value,
        minSubtotal: posPromotions.minSubtotal,
        productId: posPromotions.productId,
        active: posPromotions.active,
      })
      .from(posPromotions)
      .where(
        and(
          eq(posPromotions.companyId, ctx.companyId),
          inArray(posPromotions.id, promotionIds),
        ),
      );
    for (const row of rows) {
      promotionMap.set(row.id, {
        id: row.id,
        name: row.name,
        type: row.type === "nominal" ? "nominal" : "percent",
        value: row.value,
        minSubtotal: row.minSubtotal,
        productId: row.productId,
        active: row.active,
        version: promotionVersionOf(row),
      });
    }
  }

  const productQuery = tx
    .select({
      id: products.id,
      sku: products.sku,
      name: products.name,
      salePrice: products.salePrice,
      costPrice: products.costPrice,
      isActive: products.isActive,
      trackStock: products.trackStock,
      trackBatch: products.trackBatch,
      trackSerial: products.trackSerial,
      isTaxExempt: products.isTaxExempt,
    })
    .from(products)
    .where(and(eq(products.companyId, ctx.companyId), inArray(products.id, ids))).orderBy(products.id);
  const productRows = await (ctx.lockCosts ? productQuery.for("update") : productQuery);

  const productMap = new Map(productRows.map((row) => [row.id, row]));
  const stock = await getStock(tx, ctx.companyId, ctx.warehouseId, ids);
  // G8/D-7: for batch-tracked products the sellable quantity is the fresh
  // (unexpired) batch total, not raw on-hand — expired stock is physically
  // present but must never be quoted as available.
  const availability = await getBatchAvailability(tx, {
    companyId: ctx.companyId,
    warehouseId: ctx.warehouseId,
    productIds: ids,
    asOfDate: ctx.asOfDate ?? todayISO(),
  });
  for (const [productId, avail] of availability) {
    stock.set(productId, avail.fresh.toNumber());
  }
  // SIM-2 S7B-2 Batch 4: reservasi aktif mengurangi stok TERSEDIA pada
  // quote & checkout (keduanya lewat sini) tanpa mengubah ledger.
  // GDG1-09: kecualikan reservasi yang sedang diklaim keranjang ini langsung di SQL.
  const reservedQuantities = await getReservedQuantities(
    tx,
    ctx.companyId,
    ctx.warehouseId,
    ids,
    new Date(),
    { excludeReservationId: ctx.reservationId ?? null },
  );
  for (const [productId, qty] of reservedQuantities) {
    if (qty.gt(0)) {
      stock.set(productId, Math.max(0, (stock.get(productId) ?? 0) - qty.toNumber()));
    }
  }
  if (ctx.reservationId) {
    const reservation = await getConsumableReservation(tx, {
      companyId: ctx.companyId,
      reservationId: ctx.reservationId,
      warehouseId: ctx.warehouseId,
    });
    if (!ids.includes(reservation.productId)) {
      throw new AppError(
        "VALIDATION",
        "Produk pada reservasi yang dirujuk tidak ada di keranjang ini.",
      );
    }
  }
  // SIM-2 S2 (audit PPN): saklar PPN per perusahaan. Tarif tetap
  // tersimpan di pengaturan; selama saklar mati, tarif diperlakukan 0
  // di seluruh perhitungan POS (quote = checkout, keduanya lewat sini).
  // A-26 Q1b (D-04): aturan yang sama dengan definisi kanonis
  // effectiveTaxRate (server/expenses.ts), SENGAJA diterapkan di sini
  // pada snapshot pengaturan yang sudah dimuat loadQuoteContext —
  // bukan memanggil helpernya — karena (1) helper itu membaca ulang
  // baris pengaturan yang sama di dalam transaksi ini, dan (2) mesin
  // quote bekerja Decimal ujung-ke-ujung sedangkan helper
  // mengembalikan string. Quote & checkout menilai dari SATU snapshot
  // pengaturan yang sama; turunan tarifnya menempel pada snapshot itu.
  const taxRate = settings.taxEnabled ? d(settings.taxRate) : d(0);
  return {
    settings,
    group,
    groupPriceOverride,
    priceRules,
    promotionMap,
    productMap,
    stock,
    taxRate,
  };
}

/**
 * S4: resolusi kemasan baris-baris quote, sejajar urutan `ctx.lines`.
 * Dua jalur, mengikuti doktrin kepemilikan faktor:
 * - Baris TANPA `isiSnapshot` (terminal & aksi klien): gerbang
 *   bersama `resolveLinePackagings` — kemasan harus ada, milik produk
 *   baris itu, dan AKTIF; faktor & harga dari master saat ini.
 * - Baris DENGAN `isiSnapshot` (prosesor offline server): faktor dari
 *   CUPLIKAN muatan (transaksi fisik sudah terjadi; master yang
 *   berubah sesudahnya tidak menulis ulang konversinya). Baris master
 *   tetap dibaca untuk nama & harga jual berlaku kini (penilaian
 *   konflik harga POS3-04) — termasuk yang sudah nonaktif, karena
 *   penjualan asal terjadi saat ia masih aktif; baris master yang
 *   sudah tidak ada sama sekali menolak quote (item masuk
 *   peninjauan, bukan diposting dengan faktor karangan).
 */
async function resolveQuotePackagings(
  tx: Tx,
  ctx: QuoteContext,
  productMap: Map<string, QuoteProductRow>,
): Promise<(ResolvedQuotePackaging | null)[]> {
  const result: (ResolvedQuotePackaging | null)[] = ctx.lines.map(() => null);
  const productName = (productId: string) => productMap.get(productId)?.name ?? "produk";

  const onlineIndexes: number[] = [];
  const offlineIndexes: number[] = [];
  ctx.lines.forEach((line, index) => {
    if (!line.packagingId) return;
    if (line.isiSnapshot != null && line.isiSnapshot !== "") offlineIndexes.push(index);
    else onlineIndexes.push(index);
  });

  if (onlineIndexes.length > 0) {
    const resolved = await resolveLinePackagings(
      tx,
      ctx.companyId,
      onlineIndexes.map((index) => ctx.lines[index]),
      productName,
    );
    onlineIndexes.forEach((lineIndex, i) => {
      const snap = resolved[i];
      if (snap.packaging) {
        result[lineIndex] = {
          id: snap.packaging.id,
          name: snap.packaging.name,
          isi: snap.isiSnapshot,
          salePrice: snap.packaging.salePrice,
        };
      }
    });
  }

  if (offlineIndexes.length > 0) {
    const wantedIds = [
      ...new Set(offlineIndexes.map((index) => ctx.lines[index].packagingId as string)),
    ];
    const rows = await tx
      .select()
      .from(productPackagings)
      .where(
        and(eq(productPackagings.companyId, ctx.companyId), inArray(productPackagings.id, wantedIds)),
      );
    const byId = new Map(rows.map((row) => [row.id, row]));
    for (const index of offlineIndexes) {
      const line = ctx.lines[index];
      const row = byId.get(line.packagingId as string);
      if (!row) {
        throw new AppError(
          "VALIDATION",
          `Kemasan pada baris ${productName(line.productId)} tidak ditemukan lagi di master — item tidak dapat diposting otomatis.`,
        );
      }
      if (row.productId !== line.productId) {
        throw new AppError(
          "VALIDATION",
          `Kemasan "${row.name}" bukan kemasan produk ${productName(line.productId)}.`,
        );
      }
      if (!ctx.frozenPrices && !d(line.isiSnapshot).eq(d(row.isi))) {
        throw new AppError("VALIDATION", `Faktor kemasan ${row.name} berbeda dari master. Transaksi ditahan; supervisor harus memeriksa faktor dan struk asal sebelum penyelesaian.`);
      }
      result[index] = {
        id: row.id,
        name: row.name,
        isi: String(line.isiSnapshot),
        salePrice: row.salePrice,
      };
    }
  }

  return result;
}
