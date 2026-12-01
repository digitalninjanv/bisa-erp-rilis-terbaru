// FIX-ARS Tahap 4: bagian dari pemecahan src/server/inventory.ts mengikuti jahitan
// domain yang sudah ada di dalamnya. Perilaku tidak berubah;
// jalur impor publik tetap lewat src/server/inventory.ts.

import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { Tx } from "@/db";
import {
  opnameCountSessions,
  products,
  stockDocumentLines,
  stockDocuments,
  units,
  type OpnameCountSnapshotRow,
} from "@/db/schema";
import { AppError } from "@/lib/errors";
import { d, toDb } from "@/lib/money";
import {
  sumCountComponents,
  toBaseQty,
  type CountBreakdownComponent,
} from "@/lib/packaging";
import { resolveLinePackagings } from "@/server/catalog";
import {
  assertPeriodOpen,
  getAccountMap,
  postJournal,
} from "@/server/accounting";
import { writeAudit } from "@/server/audit";
import { nextDocumentNumber } from "@/server/sequences";
import { claimIdempotencyKey } from "@/server/idempotency";
import { getCompanySettingsRow } from "@/server/settings";
import {
  applyDocumentMovement,
  assertWarehouseOwned,
  lockStockQtyBatch,
  recomputeCostFromLedger,
} from "./movements";
import { autoCompleteOpnameTaskForPosting } from "./opname-tasks";
import { checkOpnameSnapshotDrift, listOpnameCountMovements } from "./opname-count";

type CreateOpnameLine = {
  productId: string;
  countedQty: string | number;
  /**
   * Hitungan campuran (Satuan Kemasan S3): komponen hitung per
   * bentuk — kemasan produk ini dan/atau satuan dasarnya
   * (`packagingId` null = pcs lepas). Bila terisi, total hitung
   * baris adalah Σ komponen × faktor cuplikannya (dihitung di
   * sini, otoritatif) dan `countedQty` klien hanya penyeimbang.
   * Rincian komponen disimpan di baris dokumen & muatan audit.
   */
  countComponents?: { packagingId?: string | null; qty: string | number }[];
  /** Batch 1 Gudang (F-03): alasan selisih baris (wajib di UI). */
  reason?: string;
};

/**
 * Muat sesi hitung yang masih terbuka dan pastikan ia milik perusahaan
 * serta gudang dokumen. Baris sesi dikunci agar satu sesi tidak dipakai
 * dua dokumen paralel.
 */
async function loadOpenOpnameSession(
  tx: Tx,
  input: { companyId: string; sessionId: string; warehouseId: string },
) {
  const [session] = await tx
    .select()
    .from(opnameCountSessions)
    .where(
      and(
        eq(opnameCountSessions.companyId, input.companyId),
        eq(opnameCountSessions.id, input.sessionId),
      ),
    )
    .limit(1)
    .for("update");
  if (!session) {
    throw new AppError("NOT_FOUND", "Sesi hitung opname tidak ditemukan di perusahaan ini.");
  }
  if (session.status !== "open") {
    throw new AppError(
      "INVALID_STATE",
      `Sesi hitung opname sudah ${session.status === "used" ? "dipakai dokumen lain" : "tidak aktif"} — mulai hitung baru untuk menghitung ulang.`,
    );
  }
  if (session.warehouseId !== input.warehouseId) {
    throw new AppError(
      "VALIDATION",
      "Sesi hitung opname milik gudang lain. Mulai hitung baru untuk gudang ini.",
    );
  }
  return session;
}

async function markOpnameSessionUsed(
  tx: Tx,
  input: { companyId: string; sessionId: string; documentId: string },
) {
  await tx
    .update(opnameCountSessions)
    .set({ status: "used", documentId: input.documentId, completedAt: new Date() })
    .where(
      and(
        eq(opnameCountSessions.companyId, input.companyId),
        eq(opnameCountSessions.id, input.sessionId),
      ),
    );
}

export async function createOpname(
  tx: Tx,
  input: {
    companyId: string;
    userId: string;
    warehouseId: string;
    date: string;
    notes?: string;
    /** GDG3-06: kunci idempotensi dari klien (pola POS). */
    idempotencyKey?: string | null;
    /** Batch 1 Gudang (F-01): sesi snapshot hitung (opsional). */
    sessionId?: string | null;
    /**
     * Batch 1 Gudang (F-01): konfirmasi movement setelah hitung.
     * Array = ID movement yang benar-benar dilihat pengguna (dicek ulang
     * terhadap daftar saat posting). `true` dipertahankan untuk pemanggil
     * domain lama; action UI selalu mengirim array.
     */
    acknowledgeMovements?: boolean | string[];
    /** Action publik menuntut alasan untuk setiap baris selisih ≠ 0. */
    requireLineReasons?: boolean;
    lines: CreateOpnameLine[];
  },
) {
  if (input.lines.length === 0) throw new AppError("VALIDATION", "Tambahkan minimal satu barang.");

  // GDG3-06: replay idempotensi.
  const opnameIdemKey = input.idempotencyKey?.trim() || null;
  const findOpnameByKey = async () => {
    if (!opnameIdemKey) return undefined;
    const [row] = await tx
      .select()
      .from(stockDocuments)
      .where(
        and(
          eq(stockDocuments.companyId, input.companyId),
          eq(stockDocuments.idempotencyKey, opnameIdemKey),
          eq(stockDocuments.type, "opname"),
        ),
      )
      .limit(1);
    return row;
  };
  if (opnameIdemKey) {
    const existing = await findOpnameByKey();
    if (existing) {
      return { id: existing.id, number: existing.number, status: existing.status };
    }
    const claimed = await claimIdempotencyKey(tx, {
      companyId: input.companyId,
      key: opnameIdemKey,
      scope: "inventory.opname",
    });
    if (!claimed) {
      const winner = await findOpnameByKey();
      if (winner) return { id: winner.id, number: winner.number, status: winner.status };
      throw new AppError(
        "CONFLICT",
        "Opname dengan kunci yang sama sedang diproses. Coba lagi sebentar.",
      );
    }
  }

  // GDG3-07: gudang harus milik perusahaan ini.
  await assertWarehouseOwned(tx, input.companyId, input.warehouseId);
  // FIX-GDG Tahap 2 (GDG3-02): opname yang selisihnya neto-nol tidak
  // menjurnal, jadi kunci periode harus dinilai eksplisit dari tanggal
  // dokumennya — bukan diwarisi dari postJournal.
  await assertPeriodOpen(tx, input.companyId, input.date);
  // GD-P2-4: the same product twice in one count would apply the difference
  // twice against the same snapshot (the UI prevents it; the server must
  // too — same rule as createReceipt).
  const opnameProductIds = [...new Set(input.lines.map((l) => l.productId))];
  if (opnameProductIds.length !== input.lines.length) {
    throw new AppError("VALIDATION", "Produk yang sama muncul lebih dari sekali.");
  }

  // Batch 1 Gudang (F-01): session snapshot adalah cutoff lembut. Snapshot
  // dibaca SEBELUM dokumen dibuat; movement setelah sesi dimulai hanya
  // dilaporkan, tidak diblokir — penjualan/penerimaan tetap berjalan.
  const session = input.sessionId
    ? await loadOpenOpnameSession(tx, {
        companyId: input.companyId,
        sessionId: input.sessionId,
        warehouseId: input.warehouseId,
      })
    : null;
  const countMovements = session
    ? await listOpnameCountMovements(tx, {
        companyId: input.companyId,
        warehouseId: input.warehouseId,
        startedAt: session.startedAt,
        productIds: opnameProductIds,
      })
    : [];
  if (countMovements.length > 0) {
    const seen = Array.isArray(input.acknowledgeMovements)
      ? new Set(input.acknowledgeMovements)
      : null;
    const currentIds = new Set(countMovements.map((movement) => movement.id));
    const staleAcknowledgement =
      seen !== null &&
      (seen.size !== currentIds.size ||
        [...currentIds].some((id) => !seen.has(id)));
    if (seen === null ? input.acknowledgeMovements !== true : staleAcknowledgement) {
      throw new AppError(
        "CONFLICT",
        `Ada ${countMovements.length} pergerakan stok gudang untuk produk yang dihitung setelah hitung dimulai. ` +
          "Daftar movement berubah sejak pratinjau; tinjau ulang, lalu kirim konfirmasi untuk movement yang benar-benar dilihat.",
        { count: countMovements.length },
      );
    }
  }

  // Satu opname pending per gudang: dua dokumen pending dengan snapshot
  // berbeda tidak boleh diposting berurutan (delta tersimpan akan
  // diterapkan dua kali). Kunci advisory per perusahaan+gudang membuat
  // pemeriksaan ini atomik walau dua pengguna membuat opname bersamaan;
  // belum ada unique parsial karena data lama dapat berisi duplikat.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`${input.companyId}:${input.warehouseId}`}))`,
  );
  const [pendingOpname] = await tx
    .select({ number: stockDocuments.number })
    .from(stockDocuments)
    .where(
      and(
        eq(stockDocuments.companyId, input.companyId),
        eq(stockDocuments.type, "opname"),
        eq(stockDocuments.status, "pending"),
        eq(stockDocuments.warehouseId, input.warehouseId),
      ),
    )
    .limit(1);
  if (pendingOpname) {
    throw new AppError(
      "CONFLICT",
      `Opname ${pendingOpname.number} masih menunggu persetujuan di gudang ini. Selesaikan atau tolak dokumen itu sebelum membuat opname baru.`,
    );
  }

  const number = await nextDocumentNumber(tx, input.companyId, "OPNAME", input.date);
  const [doc] = await tx
    .insert(stockDocuments)
    .values({
      companyId: input.companyId,
      type: "opname",
      number,
      date: input.date,
      warehouseId: input.warehouseId,
      idempotencyKey: opnameIdemKey,
      // Transient di dalam transaksi: posting/pending diputuskan setelah
      // baris tersimpan; status "draft" tidak pernah terlihat pemanggil.
      status: "draft",
      notes: input.notes,
      reason: "Stok opname",
      createdBy: input.userId,
      countStartedAt: session?.startedAt ?? null,
      countExceptions:
        session && countMovements.length > 0
          ? countMovements.map((movement) => ({
              productId: movement.productId,
              productName: movement.productName,
              qty: movement.qty,
              type: movement.type,
              referenceNumber: movement.referenceNumber,
              date: movement.date,
            }))
          : null,
    })
    .returning({ id: stockDocuments.id, number: stockDocuments.number });

  // GD-P2-4: lock every counted product's stock row BEFORE reading the
  // system quantity, so a sale or receipt landing mid-count cannot make the
  // posted result differ from the physical count. Batched in lockStockQtyBatch
  // to execute in O(1) batched queries across sorted product IDs.
  const lockedStock = await lockStockQtyBatch(
    tx,
    input.companyId,
    input.warehouseId,
    opnameProductIds,
  );
  // S3: selesaikan kemasan komponen hitungan campuran lebih dulu —
  // satu gerbang validasi untuk semua baris (kemasan harus milik
  // produk barisnya & aktif; pola resolveLinePackagings S2). Nama
  // produk untuk pesan dimuat sekali di sini.
  const opnameNameRows = await tx
    .select({ id: products.id, name: products.name })
    .from(products)
    .where(and(eq(products.companyId, input.companyId), inArray(products.id, opnameProductIds)));
  const opnameProductNames = new Map(opnameNameRows.map((row) => [row.id, row.name]));
  const flatComponents: { productId: string; packagingId: string | null }[] = [];
  const flatLineIndex: number[] = [];
  input.lines.forEach((line, lineIndex) => {
    for (const component of line.countComponents ?? []) {
      flatComponents.push({ productId: line.productId, packagingId: component.packagingId ?? null });
      flatLineIndex.push(lineIndex);
    }
  });
  const resolvedComponents = await resolveLinePackagings(
    tx,
    input.companyId,
    flatComponents,
    (productId) => opnameProductNames.get(productId) ?? "Produk",
  );
  const resolvedByLine = new Map<number, typeof resolvedComponents>();
  resolvedComponents.forEach((snap, flatIndex) => {
    const lineIndex = flatLineIndex[flatIndex];
    const list = resolvedByLine.get(lineIndex) ?? [];
    list.push(snap);
    resolvedByLine.set(lineIndex, list);
  });

  let totalValue = d(0);
  // S3: lembar hitung lengkap untuk muatan audit — baris dokumen hanya
  // lahir untuk selisih ≠ 0 (perilaku lama), jadi tanpa ini hitungan
  // yang COCOK persis tidak meninggalkan jejak komponennya.
  const countWorksheet: {
    productId: string;
    countedQty: string;
    systemQty: string;
    systemSource: "snapshot" | "current";
    reason: string | null;
    components: CountBreakdownComponent[] | null;
  }[] = [];

  const opnameProducts = await tx
    .select({
      id: products.id,
      name: products.name,
      sku: products.sku,
      costPrice: products.costPrice,
      unitName: units.name,
    })
    .from(products)
    .leftJoin(units, eq(products.unitId, units.id))
    .where(and(eq(products.companyId, input.companyId), inArray(products.id, opnameProductIds)));

  const productById = new Map(opnameProducts.map((product) => [product.id, product]));
  for (const [lineIndex, line] of input.lines.entries()) {
    const product = productById.get(line.productId);
    if (!product) throw new AppError("VALIDATION", "Produk tidak ditemukan.");

    // Delta dihitung terhadap stok terkini yang SUDAH dikunci, bukan
    // snapshot awal sesi. Sesi hanya menjadi cutoff/exception report:
    // hitungan fisik dilakukan setelah hitung dimulai, jadi memakai
    // snapshot akan mengurangi movement yang sudah tercermin di angka
    // fisik (mis. stok 10 → jual 2 → hitung 8 → delta snapshot −2,
    // stok jadi 6). Dengan stok terkini, delta = 8 − 8 = 0.
    const systemQty = lockedStock.get(line.productId) ?? d(0);
    const systemSource: "snapshot" | "current" = "current";
    const lineReason = line.reason?.trim() || "Stok opname";

    // S3: hitungan campuran — total baris adalah Σ komponen × faktor
    // cuplikannya, dihitung di sini (otoritatif); komponen yang sama
    // dua kali dalam satu baris ditolak agar rincian tetap tegas.
    const components = line.countComponents ?? [];
    let breakdown: CountBreakdownComponent[] | null = null;
    let counted: ReturnType<typeof d>;
    if (components.length > 0) {
      const seenComponents = new Set<string>();
      const snaps = resolvedByLine.get(lineIndex) ?? [];
      breakdown = components.map((component, componentIndex) => {
        const key = component.packagingId ?? "__base__";
        if (seenComponents.has(key)) {
          throw new AppError(
            "VALIDATION",
            `Komponen hitungan ${product.name} memakai bentuk yang sama lebih dari sekali — gabungkan jumlahnya.`,
          );
        }
        seenComponents.add(key);
        const componentQty = d(component.qty);
        if (!componentQty.isFinite() || componentQty.lt(0)) {
          throw new AppError(
            "VALIDATION",
            `Komponen hitungan ${product.name} tidak boleh negatif.`,
          );
        }
        const snap = snaps[componentIndex];
        return {
          packagingId: component.packagingId ?? null,
          packagingName: snap.packaging?.name ?? product.unitName ?? "satuan dasar",
          isiSnapshot: snap.isiSnapshot,
          qtyInput: toDb(componentQty),
          baseQty: toBaseQty(component.qty, snap.isiSnapshot),
        };
      });
      counted = d(sumCountComponents(breakdown));
    } else {
      counted = d(line.countedQty);
    }
    // FIX-GDG Tahap 2 (GDG1-08): hasil hitung fisik tidak mungkin
    // negatif — hitungan negatif akan memalsukan delta sebesar dua
    // kali stok sistem. Nol adalah hitungan yang sah (stok habis).
    if (!counted.isFinite() || counted.lt(0)) {
      throw new AppError(
        "VALIDATION",
        `Hasil hitung ${product.name} tidak boleh negatif.`,
      );
    }
    countWorksheet.push({
      productId: line.productId,
      countedQty: toDb(counted),
      systemQty: toDb(systemQty),
      systemSource,
      reason: line.reason?.trim() || null,
      components: breakdown,
    });
    const delta = counted.minus(systemQty);
    if (delta.eq(0)) continue;
    if (input.requireLineReasons && !line.reason?.trim()) {
      throw new AppError(
        "VALIDATION",
        `Alasan selisih untuk ${product.name} wajib diisi (minimal 3 karakter).`,
      );
    }
    const value = delta.mul(d(product.costPrice));
    totalValue = totalValue.plus(value.abs());

    await tx.insert(stockDocumentLines).values({
      companyId: input.companyId,
      documentId: doc.id,
      productId: line.productId,
      productName: product.name,
      productSku: product.sku,
      qty: toDb(delta),
      // S3: untuk opname qtyInput adalah HASIL HITUNG fisik satuan
      // dasar (qty di atas tetap selisihnya); rincian campuran di
      // countBreakdown. packagingId null — hitungan bersifat gabungan.
      qtyInput: toDb(counted),
      isiSnapshot: "1",
      countBreakdown: breakdown,
      systemQty: toDb(systemQty),
      unitCost: product.costPrice,
      lineTotal: toDb(value.abs()),
      // Batch 1 Gudang (F-03): alasan per baris dari operator; fallback
      // "Stok opname" menjaga kompatibilitas pemanggil lama.
      reason: lineReason,
    });
  }

  // GD-P2-1: document total = absolute value of the counted differences.
  await tx
    .update(stockDocuments)
    .set({ total: toDb(totalValue), countSnapshot: countWorksheet })
    .where(and(eq(stockDocuments.companyId, input.companyId), eq(stockDocuments.id, doc.id)));

  const settings = await getCompanySettingsRow(tx, input.companyId);
  const threshold =
    settings?.opnameApprovalThreshold != null ? d(settings.opnameApprovalThreshold) : null;
  const requiresApproval = threshold !== null && totalValue.gt(threshold);

  if (requiresApproval) {
    await tx
      .update(stockDocuments)
      .set({ status: "pending" })
      .where(and(eq(stockDocuments.companyId, input.companyId), eq(stockDocuments.id, doc.id)));
    if (session) {
      await markOpnameSessionUsed(tx, {
        companyId: input.companyId,
        sessionId: session.id,
        documentId: doc.id,
      });
    }
    await writeAudit(tx, {
      companyId: input.companyId,
      userId: input.userId,
      action: "inventory.opname.request",
      entityType: "stock_document",
      entityId: doc.id,
      after: {
        number: doc.number,
        value: toDb(totalValue),
        status: "pending",
        countSessionId: session?.id ?? null,
        countStartedAt: session?.startedAt ?? null,
        countExceptions: countMovements.length > 0 ? countMovements.length : 0,
        counts: countWorksheet,
      },
    });
    return { id: doc.id, number: doc.number, status: "pending" as const };
  }

  await postOpname(tx, {
    companyId: input.companyId,
    userId: input.userId,
    documentId: doc.id,
  });
  if (session) {
    await markOpnameSessionUsed(tx, {
      companyId: input.companyId,
      sessionId: session.id,
      documentId: doc.id,
    });
  }

  await writeAudit(tx, {
    companyId: input.companyId,
    userId: input.userId,
    action: "inventory.opname",
    entityType: "stock_document",
    entityId: doc.id,
    // S3: counts = lembar hitung lengkap (termasuk baris cocok yang
    // tidak melahirkan baris dokumen) — jejak audit komponen hitungan
    // campuran untuk SEMUA baris, bukan hanya yang berselisih.
    after: {
      number: doc.number,
      counts: countWorksheet,
      countSessionId: session?.id ?? null,
      countStartedAt: session?.startedAt ?? null,
      countExceptions: countMovements.length > 0 ? countMovements : undefined,
    },
  });
  return { id: doc.id, number: doc.number, status: "posted" as const };
}

/**
 * Terapkan dokumen opname tersimpan: gerakan stok dari SNAPSHOT baris
 * (bukan hitung ulang stok saat ini) lalu jurnal selisih neto. Dipakai
 * jalur posting langsung dan persetujuan checker — logika gerakan/jurnal
 * hidup tepat sekali.
 */
export async function postOpname(
  tx: Tx,
  input: { companyId: string; userId: string; documentId: string },
) {
  const [doc] = await tx
    .select()
    .from(stockDocuments)
    .where(
      and(eq(stockDocuments.companyId, input.companyId), eq(stockDocuments.id, input.documentId)),
    )
    .limit(1)
    .for("update");
  if (!doc) throw new AppError("NOT_FOUND", "Dokumen opname tidak ditemukan.");
  if (doc.status === "posted") {
    throw new AppError("CONFLICT", `Dokumen ${doc.number} sudah pernah diposting.`);
  }
  if (doc.status !== "draft" && doc.status !== "pending") {
    throw new AppError(
      "INVALID_STATE",
      `Dokumen ${doc.number} berstatus ${doc.status} tidak dapat diposting.`,
    );
  }
  if (!doc.warehouseId) {
    throw new AppError("INVALID_STATE", `Dokumen ${doc.number} tidak memiliki gudang.`);
  }
  await assertPeriodOpen(tx, input.companyId, doc.date);

  const lines = await tx
    .select()
    .from(stockDocumentLines)
    .where(
      and(
        eq(stockDocumentLines.companyId, input.companyId),
        eq(stockDocumentLines.documentId, doc.id),
      ),
    )
    .orderBy(asc(stockDocumentLines.id));

  let netValue = d(0);
  const opnameProductIds = new Set<string>();
  for (const line of lines) {
    const delta = d(line.qty);
    netValue = netValue.plus(delta.mul(d(line.unitCost)));
    opnameProductIds.add(line.productId);
    // G8/D-7: opname differences follow the shared batch rules — shortfalls
    // leave FEFO, surpluses land in the batch-null remainder. Delta berasal
    // dari baris tersimpan (snapshot hitung), jadi movement setelah hitung
    // tidak pernah dihitung ulang dari stok saat ini.
    await applyDocumentMovement(tx, {
      companyId: input.companyId,
      userId: input.userId,
      warehouseId: doc.warehouseId,
      productId: line.productId,
      delta,
      unitCost: line.unitCost,
      movementType: "opname",
      referenceType: "opname",
      referenceId: doc.id,
      referenceNumber: doc.number,
      reason: line.reason ?? doc.reason ?? "Stok opname",
      date: doc.date,
    });
  }

  // INV-02: movement opname tidak ikut blend inkremental AVCO. Setelah
  // selisih diterapkan, hitung ulang biaya rata-rata dari ledger agar
  // products.costPrice (dan laporan nilai persediaan) tidak tertinggal
  // dari nilai GL — terutama saat AVCO berubah antara hitung dan
  // persetujuan dokumen pending.
  for (const productId of opnameProductIds) {
    await recomputeCostFromLedger(tx, input.companyId, productId);
  }

  if (!netValue.eq(0)) {
    const map = await getAccountMap(tx, input.companyId);
    const abs = netValue.abs();
    await postJournal(tx, {
      companyId: input.companyId,
      date: doc.date,
      description: `Stok opname ${doc.number}`,
      sourceType: "opname",
      sourceId: doc.id,
      createdBy: input.userId,
      lines: netValue.gt(0)
        ? [
            { accountId: map.inventory, debit: abs, description: "Selisih lebih persediaan" },
            { accountId: map.inventory_shrink, credit: abs, description: "Koreksi stok opname" },
          ]
        : [
            { accountId: map.inventory_shrink, debit: abs, description: "Selisih kurang persediaan" },
            { accountId: map.inventory, credit: abs, description: "Koreksi stok opname" },
          ],
    });
  }

  await tx
    .update(stockDocuments)
    .set({ status: "posted", postedAt: new Date() })
    .where(and(eq(stockDocuments.companyId, input.companyId), eq(stockDocuments.id, doc.id)));

  // A-24 T3 (pola G3): tugas opname terbuka milik penghitung untuk gudang
  // ini selesai otomatis & tertaut ke dokumen ini, termasuk saat posting
  // terjadi lewat persetujuan checker.
  await autoCompleteOpnameTaskForPosting(tx, {
    companyId: input.companyId,
    userId: doc.createdBy ?? input.userId,
    warehouseId: doc.warehouseId,
    documentId: doc.id,
  });
  return { id: doc.id, number: doc.number };
}

async function loadPendingOpnameForDecision(
  tx: Tx,
  companyId: string,
  documentId: string,
) {
  const [doc] = await tx
    .select()
    .from(stockDocuments)
    .where(and(eq(stockDocuments.companyId, companyId), eq(stockDocuments.id, documentId)))
    .limit(1)
    .for("update");
  if (!doc) throw new AppError("NOT_FOUND", "Dokumen opname tidak ditemukan.");
  if (doc.type !== "opname") {
    throw new AppError("INVALID_STATE", `Dokumen ${doc.number} bukan dokumen opname.`);
  }
  if (doc.status !== "pending") {
    throw new AppError(
      "INVALID_STATE",
      `Dokumen ${doc.number} tidak sedang menunggu persetujuan (status saat ini: ${doc.status}).`,
    );
  }
  return doc;
}

/**
 * Batch 1 Gudang (F-02): setujui opname pending. Pembuat tidak boleh
 * menyetujui sendiri (maker-checker). Gerakan & jurnal memakai baris
 * tersimpan — nilai yang dilihat checker — dan bukan hitung ulang stok.
 */
export async function approveOpname(
  tx: Tx,
  input: {
    companyId: string;
    userId: string;
    userRole?: string | null;
    documentId: string;
    reconcileDrift?: boolean;
  },
) {
  const doc = await loadPendingOpnameForDecision(tx, input.companyId, input.documentId);
  const canSelfApprove = input.userRole === "owner" || input.userRole === "admin";
  if (doc.createdBy === input.userId && !canSelfApprove) {
    throw new AppError(
      "FORBIDDEN",
      "Pembuat dokumen tidak dapat menyetujui opname-nya sendiri. Minta pengguna lain yang memiliki izin mengelola gudang untuk memeriksa dan menyetujuinya.",
    );
  }
  await assertPeriodOpen(tx, input.companyId, doc.date);

  // GUD-02: delta opname dibekukan saat dokumen dibuat. Sebelum checker
  // memposting, pastikan stok belum bergerak — termasuk produk yang saat
  // hitung selisihnya nol dan karena itu tidak punya baris dokumen.
  // Pada minimarket yang tetap melayani kasir selama review opname,
  // `reconcileDrift: true` mengizinkan delta selisih tetap diterapkan di atas
  // stok terkini tanpa menghapus transaksi POS yang masuk setelah hitung.
  const driftedCount = doc.warehouseId
    ? await checkOpnameSnapshotDrift(tx, {
        companyId: input.companyId,
        documentId: doc.id,
        documentNumber: doc.number,
        warehouseId: doc.warehouseId,
        countSnapshot: doc.countSnapshot,
        reconcileDrift: input.reconcileDrift,
      })
    : 0;
  await postOpname(tx, {
    companyId: input.companyId,
    userId: input.userId,
    documentId: doc.id,
  });
  await tx
    .update(stockDocuments)
    .set({ approvedBy: input.userId, approvedAt: new Date() })
    .where(and(eq(stockDocuments.companyId, input.companyId), eq(stockDocuments.id, doc.id)));
  await writeAudit(tx, {
    companyId: input.companyId,
    userId: input.userId,
    action: "inventory.opname.approve",
    entityType: "stock_document",
    entityId: doc.id,
    after: {
      number: doc.number,
      value: doc.total,
      ...(driftedCount > 0 ? { reconciledAfterDrift: true, driftedCount } : {}),
    },
  });
  return { id: doc.id, number: doc.number, status: "posted" as const };
}

/**
 * Batch 1 Gudang (F-02): tolak opname pending dengan alasan wajib.
 * Tidak ada movement dan tidak ada jurnal; dokumen tetap tersimpan
 * sebagai jejak keputusan.
 */
export async function rejectOpname(
  tx: Tx,
  input: { companyId: string; userId: string; documentId: string; reason: string },
) {
  if (!input.reason.trim()) throw new AppError("VALIDATION", "Alasan penolakan wajib diisi.");
  const doc = await loadPendingOpnameForDecision(tx, input.companyId, input.documentId);
  // Pembuat boleh menarik/membatalkan dokumennya sendiri lewat reject:
  // tidak ada movement/jurnal, jadi tidak melanggar maker-checker dan
  // mencegah deadlock di perusahaan satu pengguna.
  await tx
    .update(stockDocuments)
    .set({
      status: "rejected",
      rejectionReason: input.reason.trim(),
      approvedBy: input.userId,
      approvedAt: new Date(),
    })
    .where(and(eq(stockDocuments.companyId, input.companyId), eq(stockDocuments.id, doc.id)));
  await writeAudit(tx, {
    companyId: input.companyId,
    userId: input.userId,
    action: "inventory.opname.reject",
    entityType: "stock_document",
    entityId: doc.id,
    after: { number: doc.number, reason: input.reason.trim() },
  });
  return { id: doc.id, number: doc.number, status: "rejected" as const };
}
