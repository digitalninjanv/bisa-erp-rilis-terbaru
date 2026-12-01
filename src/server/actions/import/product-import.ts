// Fase batch impor produk: persiapan master per batch + penerapan
// baris (termasuk format Accurate multi-gudang). Dipisah dari
// commit-phases.ts agar berkas orkestrasi tetap di bawah plafon ukuran;
// perilaku tidak berubah.

import { and, asc, count, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import type { Tx } from "@/db";
import { categories, importRows, products, stockMovements, suppliers, units, warehouses } from "@/db/schema";
import { AppError } from "@/lib/errors";
import type { PackagingInput, PackagingSnapshot } from "@/lib/packaging";
import { d, toDb, type Decimal } from "@/lib/money";
import { todayISO } from "@/lib/format";
import {
  importFallbackSku,
  isAccurateStockContinuation,
  mapProductRow,
  mergeAccurateStockRows,
  normalizeHeader,
  resolveAccurateOpeningStock,
  type ImportField,
} from "@/lib/import-parse";
import {
  findUsedPackagingIds,
  listPackagingsForProducts,
  listProductPackagings,
  syncProductPackagings,
} from "@/server/catalog";
import { loadRequiredCustomFields, requiredCustomFieldsNote } from "@/server/import-masters";
import { applyImportedStock, importStockRowError } from "./apply-imported-stock";
import { prepareImportPackagings } from "./commit-packaging";
import { resolveCategoryId, resolveSupplierId, resolveUnitId, setRowResult } from "./product-helpers";
import type { CommitData, JobRow } from "./types";

type ImportRowRow = typeof importRows.$inferSelect;

type ExistingProductRow = {
  id: string;
  sku: string;
  barcode: string | null;
  attributes: unknown;
  trackStock: boolean;
  trackBatch: boolean;
  trackSerial: boolean;
};

export type ProductBatch = {
  mappedRows: { row: ImportRowRow; mapped: ReturnType<typeof mapProductRow> }[];
  categoryMap: Map<string, string>;
  unitMap: Map<string, string>;
  supplierMap: Map<string, string>;
  skuMap: Map<string, ExistingProductRow>;
  barcodeMap: Map<string, ExistingProductRow>;
  /** Nama gudang (header dinormalisasi) → id; untuk Gudang Saldo Awal. */
  warehouseIdByName: Map<string, string>;
  existingAttributesById: Map<string, unknown>;
  requiredProductDefs: Awaited<ReturnType<typeof loadRequiredCustomFields>>;
  productRequiredNote: string | null;
  nextSupplierSeq: number;
  // S6: kemasan tersimpan produk-produk lama di batch ini + id kemasan
  // yang sudah terpakai transaksi — bahan pra-cek sinkronisasi kemasan
  // impor (nama adalah identitas kemasan di jalur impor).
  packagingsByProductId: Map<string, PackagingSnapshot[]>;
  usedPackagingIds: Set<string>;
};

/**
 * Fase persiapan batch: petakan semua baris lebih dulu — hasilnya
 * menentukan master data apa saja yang benar-benar perlu dimuat
 * (GD-P3-8). Commit tidak lagi memindai seluruh tabel produk/
 * kategori/satuan/pemasok perusahaan pada setiap batch — hanya baris
 * yang SKU, barcode, atau namanya muncul di batch ini.
 */
export async function prepareProductBatch(
  tx: Tx,
  input: {
    companyId: string;
    rows: ImportRowRow[];
    mapping: Partial<Record<ImportField, string>>;
  },
): Promise<ProductBatch> {
  const { companyId } = input;
  // Baris stok lanjutan bisa jatuh ke batch berikutnya tanpa kolom
  // master. Sebelum mapping, isi nama/barcode yang kosong dari produk
  // yang sudah dibuat job ini (SKU sama), agar mapProductRow tidak
  // menolak "Nama barang kosong" hanya karena batch boundary.
  const skuColumn = input.mapping.sku;
  const rawSkus = [
    ...new Set(
      input.rows
        .map((row) =>
          String(
            (row.data as Record<string, unknown> | null)?.[skuColumn ?? ""] ?? "",
          )
            .trim()
            .toLowerCase(),
        )
        .filter(Boolean),
    ),
  ];
  const nameRows = rawSkus.length
    ? await tx
        .select({
          sku: products.sku,
          name: products.name,
          barcode: products.barcode,
          unitCode: units.code,
        })
        .from(products)
        .leftJoin(units, eq(products.unitId, units.id))
        .where(
          and(
            eq(products.companyId, companyId),
            inArray(sql`lower(${products.sku})`, rawSkus),
          ),
        )
    : [];
  const nameBySku = new Map(nameRows.map((row) => [row.sku.toLowerCase(), row]));

  // Baris master yang sudah diimpor job ini — sumber warisan untuk baris
  // lanjutan yang terbelah batch. Harga diwarisi dari DATA BARIS, bukan
  // products.costPrice (yang sudah menjadi AVCO global).
  const jobId = input.rows[0]?.jobId;
  const priorRows =
    rawSkus.length && jobId && skuColumn
      ? await tx
          .select({ rowNumber: importRows.rowNumber, data: importRows.data })
          .from(importRows)
          .where(
            and(
              eq(importRows.companyId, companyId),
              eq(importRows.jobId, jobId),
              eq(importRows.status, "imported"),
              inArray(sql`lower(${importRows.data}->>${skuColumn})`, rawSkus),
            ),
          )
          .orderBy(asc(importRows.rowNumber))
      : [];
  const priorBySku = new Map<string, { rowNumber: number; data: Record<string, unknown> }>();
  for (const prior of priorRows) {
    const source = (prior.data ?? {}) as Record<string, unknown>;
    const sku = String(source[skuColumn!] ?? "").trim().toLowerCase();
    if (sku && !priorBySku.has(sku)) priorBySku.set(sku, { rowNumber: prior.rowNumber, data: source });
  }

  const rowsWithInheritedMaster = input.rows.map((row) => {
    let data = { ...((row.data ?? {}) as Record<string, unknown>) };
    const sku = skuColumn ? String(data[skuColumn] ?? "").trim().toLowerCase() : "";
    const found = sku ? nameBySku.get(sku) : undefined;
    const prior = sku ? priorBySku.get(sku) : undefined;
    const continuation = prior && prior.rowNumber < row.rowNumber;
    if (continuation) {
      // Warisi seluruh kolom master (termasuk Harga Beli/Nilai Satuan)
      // dari baris master job ini. mergeAccurateStockRows hanya menyalin
      // kolom master, bukan kolom stok/gudang/tanggal.
      data = mergeAccurateStockRows(
        [{ data: prior.data }, { data }],
        input.mapping,
      )[1].data as Record<string, unknown>;
    }
    const unitColumn = input.mapping.unit;
    if (unitColumn && !String(data[unitColumn] ?? "").trim() && found?.unitCode) {
      data[unitColumn] = found.unitCode;
    }
    return { ...row, data };
  });
  const mergedRows = mergeAccurateStockRows(rowsWithInheritedMaster, input.mapping);
  const mappedRows = mergedRows.map((row) => ({
    row,
    mapped: mapProductRow(
      (row.data ?? {}) as Record<string, unknown>,
      input.mapping,
      importFallbackSku(row.rowNumber),
    ),
  }));
  const batchValues = mappedRows.flatMap(({ mapped }) => (mapped.value ? [mapped.value] : []));
  const skuKeys = [...new Set(batchValues.map((value) => value.sku.toLowerCase()))];
  const barcodeKeys = [...new Set(batchValues.flatMap((value) => (value.barcode ? [value.barcode] : [])))];
  const categoryKeys = [
    ...new Set(batchValues.flatMap((value) => (value.category ? [value.category.toLowerCase()] : []))),
  ];
  const unitKeys = [
    ...new Set(
      batchValues.flatMap((value) => (value.unit ? [value.unit.toUpperCase().slice(0, 20).toLowerCase()] : [])),
    ),
  ];
  const supplierKeys = [
    ...new Set(batchValues.flatMap((value) => (value.supplier ? [value.supplier.toLowerCase()] : []))),
  ];

  const [categoryRows, unitRows, supplierRows, existingProducts, supplierCountRows, warehouseRows] = await Promise.all([
    categoryKeys.length
      ? tx
          .select({ id: categories.id, name: categories.name })
          .from(categories)
          .where(and(eq(categories.companyId, companyId), inArray(sql`lower(${categories.name})`, categoryKeys)))
      : [],
    unitKeys.length
      ? tx
          .select({ id: units.id, code: units.code })
          .from(units)
          .where(and(eq(units.companyId, companyId), inArray(sql`lower(${units.code})`, unitKeys)))
      : [],
    supplierKeys.length
      ? tx
          .select({ id: suppliers.id, name: suppliers.name })
          .from(suppliers)
          .where(
            and(eq(suppliers.companyId, companyId), inArray(sql`lower(${suppliers.name})`, supplierKeys)),
          )
      : [],
    skuKeys.length || barcodeKeys.length
      ? tx
          .select({
            id: products.id,
            sku: products.sku,
            barcode: products.barcode,
            attributes: products.attributes,
            // IMP-01: guard stok impor wajib membaca flag TERSIMPAN
            // produk lama, bukan flag dari file yang bisa saja tidak
            // memetakan kolom batch/serial sama sekali.
            trackStock: products.trackStock,
            trackBatch: products.trackBatch,
            trackSerial: products.trackSerial,
          })
          .from(products)
          .where(
            and(
              eq(products.companyId, companyId),
              or(
                skuKeys.length ? inArray(sql`lower(${products.sku})`, skuKeys) : sql`false`,
                barcodeKeys.length ? inArray(products.barcode, barcodeKeys) : sql`false`,
              ),
            ),
          )
      : [],
    // Kode pemasok baru diteruskan dari jumlah pemasok perusahaan
    // (satu query hitung) — bukan dari ukuran peta master yang kini
    // terfilter per batch, agar tidak bertabrakan dengan kode lama.
    tx.select({ value: count() }).from(suppliers).where(eq(suppliers.companyId, companyId)),
    tx
      .select({ id: warehouses.id, name: warehouses.name, code: warehouses.code })
      .from(warehouses)
      .where(eq(warehouses.companyId, companyId)),
  ]);

  // T5R-3: kolom kustom wajib produk — produk baru selalu berangkat
  // tanpa nilai kustom; produk yang diperbarui hanya dicatat bila
  // nilai tersimpannya memang masih kosong untuk kolom wajib itu.
  const requiredProductDefs = await loadRequiredCustomFields(tx, companyId, "product");

  // S6: kemasan tersimpan milik produk lama di batch ini (untuk
  // pencocokan nama → id dan pra-cek rencana sinkronisasi kemasan).
  const packagingsByProductId = await listPackagingsForProducts(
    tx,
    companyId,
    existingProducts.map((row) => row.id),
  );
  const usedPackagingIds = await findUsedPackagingIds(
    tx,
    companyId,
    [...packagingsByProductId.values()].flatMap((list) => list.map((pack) => pack.id)),
  );

  return {
    mappedRows,
    categoryMap: new Map(categoryRows.map((r) => [r.name.toLowerCase(), r.id])),
    unitMap: new Map(unitRows.map((r) => [r.code.toLowerCase(), r.id])),
    supplierMap: new Map(supplierRows.map((r) => [r.name.toLowerCase(), r.id])),
    skuMap: new Map(existingProducts.map((r) => [r.sku.toLowerCase(), r])),
    barcodeMap: new Map(existingProducts.filter((r) => r.barcode).map((r) => [r.barcode!, r])),
    warehouseIdByName: new Map(
      warehouseRows.reduce((map, row) => {
        // Nama DAN kode gudang dicocokkan; benturan antar-gudang
        // ditandai sentinel "" agar resolve melaporkan ambigu, bukan
        // menebak salah satu.
        for (const value of [row.name, row.code]) {
          const key = normalizeHeader(value);
          if (!key) continue;
          map.set(key, map.has(key) ? "" : row.id);
        }
        return map;
      }, new Map<string, string>()),
    ),
    existingAttributesById: new Map(existingProducts.map((row) => [row.id, row.attributes])),
    requiredProductDefs,
    productRequiredNote:
      requiredProductDefs.length > 0
        ? requiredCustomFieldsNote(requiredProductDefs.map((field) => field.label))
        : null,
    nextSupplierSeq: (supplierCountRows[0]?.value ?? 0) + 1,
    packagingsByProductId,
    usedPackagingIds,
  };
}

/**
 * Fase proses baris produk: per baris — validasi hasil peta, duplikat
 * SKU dalam berkas, resolusi master (kategori/satuan/pemasok dibuat
 * bila belum ada), konflik barcode, lalu perbarui produk lama atau
 * sisipkan produk baru (masing-masing + stok awalnya bila aktif).
 */
export async function processProductBatch(
  tx: Tx,
  input: {
    companyId: string;
    userId: string;
    job: JobRow;
    data: CommitData;
    warehouseId: string;
    batch: ProductBatch;
  },
): Promise<{ imported: number; skipped: number; failed: number; stockValue: Decimal; stockQty: Decimal; stockByDate: Map<string, Decimal> }> {
  const { companyId, data, batch } = input;
  const seenSku = new Set<string>();
  const skippedSku = new Set<string>();
  const targetBySku = new Map<string, ExistingProductRow>(batch.skuMap);
  const createdInThisJob = new Set<string>();
  let imported = 0;
  let skipped = 0;
  let failed = 0;
  let stockValue = d(0);
  let stockQty = d(0);
  const stockByDate = new Map<string, Decimal>();

  // Produk yang dibuat job ini di batch sebelumnya. Baris stok lanjutan
  // untuk produk itu tetap boleh menambah stok walau `updateExisting`
  // dimatikan — produknya milik job ini, bukan katalog lama.
  const priorCreatedRows = await tx
    .select({ entityId: importRows.entityId })
    .from(importRows)
    .where(
      and(
        eq(importRows.companyId, companyId),
        eq(importRows.jobId, data.jobId),
        eq(importRows.status, "imported"),
        isNotNull(importRows.entityId),
      ),
    );
  const priorCreated = new Set(
    priorCreatedRows.flatMap((row) => (row.entityId ? [row.entityId] : [])),
  );

  // Mode setel hanya masuk akal satu baris per SKU/gudang. File
  // Accurate multi-gudang memakai baris berulang; tolak lebih awal agar
  // tidak ada baris pertama yang sudah mengubah stok sebelum error.
  if (data.stockMode === "set") {
    const stockRowsBySku = new Map<string, number>();
    for (const { mapped } of batch.mappedRows) {
      if (!mapped.value || !isAccurateStockContinuation(mapped.value)) continue;
      const key = mapped.value.sku.toLowerCase();
      stockRowsBySku.set(key, (stockRowsBySku.get(key) ?? 0) + 1);
    }
    const duplicate = [...stockRowsBySku.entries()].find(([, count]) => count > 1);
    if (duplicate) {
      throw new AppError(
        "VALIDATION",
        `Mode setel stok tidak mendukung beberapa baris saldo awal untuk SKU ${duplicate[0]} (format Accurate multi-gudang). Gunakan mode tambah, atau impor per gudang secara terpisah.`,
      );
    }
  }

  for (const { row, mapped } of batch.mappedRows) {
    if (!mapped.value) {
      failed += 1;
      await setRowResult(tx, row.id, { status: "error", error: mapped.error ?? "Baris tidak valid" });
      continue;
    }
    const value = mapped.value;
    const key = value.sku.toLowerCase();
    const existing = batch.skuMap.get(key);
    const fromThisJob = existing ? priorCreated.has(existing.id) : false;

    if (seenSku.has(key) || fromThisJob) {
      // Accurate multi-gudang: SKU sama pada baris berikutnya adalah
      // TAMBAHAN STOK untuk gudang/baris itu, bukan duplikat master.
      if (!data.importStock) {
        failed += 1;
        await setRowResult(tx, row.id, {
          status: "error",
          error: `SKU ${value.sku} muncul berulang tetapi impor stok dimatikan. Aktifkan "Impor stok awal" atau hapus baris duplikat.`,
        });
        continue;
      }
      if (!isAccurateStockContinuation(value)) {
        failed += 1;
        await setRowResult(tx, row.id, {
          status: "error",
          error: `SKU ${value.sku} duplikat di file. Baris berulang hanya sah untuk saldo awal per gudang dengan kolom Gudang Saldo Awal + Kuantitas Saldo Awal.`,
        });
        continue;
      }
      if (skippedSku.has(key)) {
        skipped += 1;
        await setRowResult(tx, row.id, { status: "skipped", error: "SKU sudah ada", entityId: targetBySku.get(key)?.id });
        continue;
      }
      const target = targetBySku.get(key);
      if (!target) {
        failed += 1;
        await setRowResult(tx, row.id, {
          status: "error",
          error: `Baris stok ${value.sku} tidak menemukan baris master produknya di file/job ini.`,
        });
        continue;
      }
      if (!data.updateExisting && !fromThisJob && !createdInThisJob.has(target.id)) {
        skipped += 1;
        await setRowResult(tx, row.id, { status: "skipped", error: "SKU sudah ada", entityId: target.id });
        continue;
      }
      const opening = resolveAccurateOpeningStock({
        value,
        existingPackagings: batch.packagingsByProductId.get(target.id) ?? [],
        warehouseIdByName: batch.warehouseIdByName,
        fallbackWarehouseId: input.warehouseId,
        fallbackDate: data.date,
        allowZeroCost: data.allowZeroCost,
      });
      if ("error" in opening) {
        failed += 1;
        await setRowResult(tx, row.id, { status: "error", error: opening.error });
        continue;
      }
      const continuationValue = { ...value, stock: opening.qty };
      const stockError = await importStockRowError(tx, {
        companyId,
        warehouseId: opening.warehouseId,
        existing: target,
        value: continuationValue,
        importStock: true,
        mode: "add",
        unitCost: opening.unitCost,
        allowZeroCost: data.allowZeroCost,
      });
      if (stockError) {
        failed += 1;
        await setRowResult(tx, row.id, { status: "error", error: stockError });
        continue;
      }
      const added = await applyImportedStock(tx, {
        companyId,
        userId: input.userId,
        jobId: data.jobId,
        fileName: input.job.fileName,
        warehouseId: opening.warehouseId,
        productId: target.id,
        value: continuationValue,
        mode: "add",
        date: opening.date ?? data.date,
        unitCost: opening.unitCost,
        allowZeroCost: data.allowZeroCost,
      });
      if (added) {
        stockValue = stockValue.plus(added.value);
        stockQty = stockQty.plus(added.qty);
        const journalDate = opening.date ?? data.date ?? todayISO();
        stockByDate.set(journalDate, (stockByDate.get(journalDate) ?? d(0)).plus(added.value));
      }
      imported += 1;
      await setRowResult(tx, row.id, {
        status: "imported",
        error: `Stok tambahan ${value.sku} diproses.`,
        entityId: target.id,
      });
      continue;
    }
    seenSku.add(key);

    const categoryId = value.category ? await resolveCategoryId(tx, companyId, batch, value.category) : null;
    const unitId = value.unit ? await resolveUnitId(tx, companyId, batch, value.unit) : null;
    const supplierId = value.supplier ? await resolveSupplierId(tx, companyId, batch, value.supplier) : null;

    const barcodeConflict = value.barcode ? batch.barcodeMap.get(value.barcode) : undefined;
    if (barcodeConflict && barcodeConflict.sku.toLowerCase() !== key) {
      failed += 1;
      await setRowResult(tx, row.id, {
        status: "error",
        error: `Barcode dipakai produk ${barcodeConflict.sku}`,
      });
      continue;
    }

    if (existing && !data.updateExisting && !fromThisJob) {
      skipped += 1;
      skippedSku.add(key);
      await setRowResult(tx, row.id, { status: "skipped", error: "SKU sudah ada", entityId: existing.id });
      continue;
    }

    // Stok baris ini: gudang, satuan, biaya, dan tanggal dapat berasal
    // dari kolom Accurate (Gudang/Nilai/Satuan Saldo Awal, Per Tanggal).
    const wantsStock =
      data.importStock && (data.stockMode === "set" || value.stock > 0);
    let stockForRow = value;
    let stockWarehouseId = input.warehouseId;
    let stockDate = data.date;
    let stockUnitCost: number | undefined;
    if (wantsStock) {
      const opening = resolveAccurateOpeningStock({
        value,
        existingPackagings: existing
          ? (batch.packagingsByProductId.get(existing.id) ?? [])
          : [],
        warehouseIdByName: batch.warehouseIdByName,
        fallbackWarehouseId: input.warehouseId,
        fallbackDate: data.date,
        allowZeroCost: data.allowZeroCost,
      });
      if ("error" in opening) {
        failed += 1;
        await setRowResult(tx, row.id, { status: "error", error: opening.error });
        continue;
      }
      stockForRow = { ...value, stock: opening.qty };
      stockWarehouseId = opening.warehouseId;
      stockDate = opening.date ?? data.date;
      stockUnitCost = opening.unitCost;
    }

    // IMP-01/IMP-02: guard stok per baris sebelum produk ditulis —
    // sel Stok kosong pada mode set, produk non-persediaan, dan delta
    // untuk produk batch/serial (flag TERSIMPAN, bukan flag file).
    const stockError = await importStockRowError(tx, {
      companyId,
      warehouseId: stockWarehouseId,
      existing: existing ?? null,
      value: stockForRow,
      importStock: data.importStock,
      mode: data.stockMode ?? "add",
      unitCost: stockUnitCost,
      allowZeroCost: data.allowZeroCost,
    });
    if (stockError) {
      failed += 1;
      await setRowResult(tx, row.id, { status: "error", error: stockError });
      continue;
    }

    // S6: baris yang membawa kemasan — pra-cek dulu (gagal = baris
    // gagal, produk tidak ditulis sama sekali). Baris yang dilewati
    // (SKU sudah ada tanpa opsi perbarui) tidak sampai ke sini:
    // kemasannya memang tidak diterapkan, sama seperti field lain.
    let packagingSubmitted: PackagingInput[] | null = null;
    if (value.packagings.length > 0) {
      try {
        packagingSubmitted = await prepareImportPackagings(tx, {
          companyId,
          value,
          existingId: existing?.id ?? null,
          current: existing ? (batch.packagingsByProductId.get(existing.id) ?? []) : [],
          usedIds: batch.usedPackagingIds,
        });
      } catch (error) {
        if (error instanceof AppError) {
          failed += 1;
          await setRowResult(tx, row.id, { status: "error", error: error.message });
          continue;
        }
        throw error;
      }
    }

    if (existing) {
      // MD-010: Jangan menimpa field lama dengan null/nol jika kolom tidak dipetakan dalam file impor
      const updateFields: Record<string, unknown> = {
        name: value.name,
        updatedAt: new Date(),
      };
      if (data.mapping.barcode && value.barcode) updateFields.barcode = value.barcode;
      if (data.mapping.category && categoryId) updateFields.categoryId = categoryId;
      if (data.mapping.unit && unitId) updateFields.unitId = unitId;
      if (data.mapping.supplier && supplierId) updateFields.supplierId = supplierId;
      // IMP-03: sel kosong BUKAN perintah menimpa. Harga/status/catatan
      // hanya ditulis bila selnya benar-benar terisi (presence flag),
      // sehingga re-import berkas parsial tidak mengosongkan nilai lama.
      if (data.mapping.costPrice && value.costPriceProvided) {
        await tx.select({ id: products.id }).from(products)
          .where(and(eq(products.companyId, companyId), eq(products.id, existing.id))).for("update");
        const [movement] = await tx.select({ id: stockMovements.id }).from(stockMovements)
          .where(and(eq(stockMovements.companyId, companyId), eq(stockMovements.productId, existing.id))).limit(1);
        if (!movement) updateFields.costPrice = toDb(value.costPrice);
      }
      if (data.mapping.salePrice && value.salePriceProvided) updateFields.salePrice = toDb(value.salePrice);
      if (data.mapping.minStock && value.minStockProvided) updateFields.minStock = toDb(value.minStock);
      if (data.mapping.notes && value.notesProvided) updateFields.notes = value.notes;
      if (data.mapping.activeStatus && value.isActiveProvided) updateFields.isActive = value.isActive;

      await tx
        .update(products)
        .set(updateFields)
        .where(and(eq(products.companyId, companyId), eq(products.id, existing.id)));
      if (packagingSubmitted) {
        // Gerbang izin harga formulir tidak berlaku di sini: commit
        // impor sendiri adalah penulisan master berizin (aksi commit
        // digerbang izin impor), dan pra-cek di atas sudah menegakkan
        // semua penjaga domain lainnya.
        await syncProductPackagings(tx, companyId, existing.id, packagingSubmitted, {
          priceGateSatisfied: true,
        });
        batch.packagingsByProductId.set(
          existing.id,
          await listProductPackagings(tx, companyId, existing.id),
        );
      }
      // GD-P1-6: produk yang diperbarui juga menerima stok awalnya bila
      // opsi impor stok aktif — persis seperti cabang insert di bawah.
      // Tanpa ini wizard menjanjikan stok awal yang tidak pernah masuk.
      // Pengulangan aman: baris impor hanya diproses saat berstatus
      // "pending" (setelah ini menjadi "imported"), dan jurnal saldo
      // awal batch di bawah memakai kunci idempotensi per batch, jadi
      // menjalankan ulang impor yang sama tidak menggandakan stok.
      if (wantsStock) {
        const added = await applyImportedStock(tx, {
          companyId,
          userId: input.userId,
          jobId: data.jobId,
          fileName: input.job.fileName,
          warehouseId: stockWarehouseId,
          productId: existing.id,
          value: stockForRow,
          mode: data.stockMode,
          date: stockDate,
          unitCost: stockUnitCost,
          allowZeroCost: data.allowZeroCost,
        });
        if (added) {
          stockValue = stockValue.plus(added.value);
          stockQty = stockQty.plus(added.qty);
          const journalDate = stockDate ?? data.date ?? todayISO();
          stockByDate.set(journalDate, (stockByDate.get(journalDate) ?? d(0)).plus(added.value));
        }
      }
      imported += 1;
      // T5R-3: pembaruan tidak menyentuh nilai kustom produk; bila
      // ada kolom wajib yang nilai tersimpannya masih kosong,
      // catatan kolom wajib ikut pada pesan hasil baris ini.
      const storedAttributes = batch.existingAttributesById.get(existing.id);
      const missingRequired = batch.requiredProductDefs.filter((field) => {
        const fieldValue =
          storedAttributes && typeof storedAttributes === "object"
            ? (storedAttributes as Record<string, unknown>)[field.key]
            : undefined;
        return fieldValue === undefined || fieldValue === null || fieldValue === "";
      });
      await setRowResult(tx, row.id, {
        status: "imported",
        error:
          missingRequired.length > 0
            ? `Diperbarui. ${requiredCustomFieldsNote(missingRequired.map((field) => field.label))}`
            : "Diperbarui",
        entityId: existing.id,
      });
      continue;
    }

    const [created] = await tx
      .insert(products)
      .values({
        companyId,
        sku: value.sku,
        barcode: value.barcode,
        name: value.name,
        categoryId,
        unitId,
        supplierId,
        costPrice: toDb(value.costPrice),
        salePrice: toDb(value.salePrice),
        minStock: toDb(value.minStock),
        trackStock: value.trackStock,
        trackBatch: value.trackBatch,
        trackSerial: value.trackSerial,
        isActive: value.isActive,
        notes: value.notes,
      })
      .returning({ id: products.id });

    const createdRow: ExistingProductRow = {
      id: created.id,
      sku: value.sku,
      barcode: value.barcode,
      attributes: null,
      trackStock: value.trackStock,
      trackBatch: value.trackBatch,
      trackSerial: value.trackSerial,
    };
    batch.skuMap.set(key, createdRow);
    targetBySku.set(key, createdRow);
    createdInThisJob.add(created.id);
    if (value.barcode) {
      batch.barcodeMap.set(value.barcode, createdRow);
    }
    if (packagingSubmitted) {
      await syncProductPackagings(tx, companyId, created.id, packagingSubmitted, {
        priceGateSatisfied: true,
      });
      batch.packagingsByProductId.set(
        created.id,
        await listProductPackagings(tx, companyId, created.id),
      );
    }

    if (wantsStock) {
      const added = await applyImportedStock(tx, {
        companyId,
        userId: input.userId,
        jobId: data.jobId,
        fileName: input.job.fileName,
        warehouseId: stockWarehouseId,
        productId: created.id,
        value: stockForRow,
        mode: data.stockMode,
        date: stockDate,
        unitCost: stockUnitCost,
        allowZeroCost: data.allowZeroCost,
      });
      if (added) {
        stockValue = stockValue.plus(added.value);
        stockQty = stockQty.plus(added.qty);
        const journalDate = stockDate ?? data.date ?? todayISO();
        stockByDate.set(journalDate, (stockByDate.get(journalDate) ?? d(0)).plus(added.value));
      }
    }

    imported += 1;
    await setRowResult(tx, row.id, {
      status: "imported",
      error: batch.productRequiredNote,
      entityId: created.id,
    });
  }

  return { imported, skipped, failed, stockValue, stockQty, stockByDate };
}

/** Fase finalisasi: hitung sisa pending, perbarui ringkasan job, audit bila tuntas. */
