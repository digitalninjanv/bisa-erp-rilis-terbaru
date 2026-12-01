// A-26 Q8: fase-fase commit impor produk — dipecah dari
// commitImportBatchAction (517 baris) per tahap bernama: kunci &
// validasi job → commit entitas master (non-produk) → muat baris
// pending → siapkan batch (petakan + muat master terkait) → proses
// baris produk → jurnal stok awal → finalisasi job. Bukan berkas
// "use server" (pola shared.ts); aksi di commit.ts tinggal
// orkestrasi. Perilaku, urutan langkah, & pesan identik dengan
// badan aksi asal sebelum tahap ini.

import { and, asc, count, eq, inArray, sql } from "drizzle-orm";
import type { Tx } from "@/db";
import { importJobs, importRows } from "@/db/schema";
import { writeAudit } from "@/server/audit";
import { duplicateImportMessage, findAppliedImportDuplicate } from "@/server/import-files";
import {
  assertMasterEntity,
  commitMasterBatch,
  commitOpeningBalancesImport,
  commitOpeningStockImport,
} from "@/server/import-masters";
import { AppError } from "@/lib/errors";
import type { Decimal } from "@/lib/money";
import { defaultWarehouse } from "./shared";

export type { CommitData, CommitResult, JobRow } from "./types";
import type { CommitData, CommitResult, JobRow } from "./types";

type ImportRowRow = typeof importRows.$inferSelect;

/**
 * Fase validasi: kunci baris job selama commit. Dua commit bersamaan
 * atas job yang sama (dua tab, retry paralel wizard) dulu sama-sama
 * membaca baris "pending" yang sama: stok awal diterapkan dua kali
 * sementara jurnalnya terdedupe oleh kunci idempotensinya — GL dan
 * subledger pecah diam-diam. Dengan kunci ini commit kedua menunggu,
 * lalu membaca status baris yang sudah final (GDG3-16). Termasuk
 * penjaga duplikat berkas identik (GDG3-15).
 */
export async function lockImportJob(tx: Tx, companyId: string, jobId: string): Promise<JobRow> {
  const [job] = await tx
    .select()
    .from(importJobs)
    .where(and(eq(importJobs.companyId, companyId), eq(importJobs.id, jobId)))
    .limit(1)
    .for("update");
  if (!job) throw new AppError("NOT_FOUND", "Job impor tidak ditemukan.");
  if (job.status === "completed") throw new AppError("INVALID_STATE", "Job impor sudah selesai.");
  if (job.status === "cancelled") throw new AppError("INVALID_STATE", "Job impor sudah dibatalkan.");
  if (job.fileHash) {
    const duplicate = await findAppliedImportDuplicate(tx, {
      companyId,
      fileHash: job.fileHash,
      excludeJobId: job.id,
    });
    if (duplicate) throw new AppError("CONFLICT", duplicateImportMessage(duplicate));
  }
  return job;
}

/**
 * Fase commit entitas master: job non-"products" di-commit per batch
 * oleh domain import-masters. Mengembalikan hasil commit, atau null
 * bila job adalah impor produk (jalur utama di commit.ts).
 */
export async function commitMasterEntity(
  tx: Tx,
  input: { companyId: string; userId: string; job: JobRow; data: CommitData },
): Promise<CommitResult | null> {
  const { job, data } = input;
  if (job.entity === "products") return null;
  // T4-5a: master di-commit per batch seperti produk; stok awal
  // satu dokumen penerimaan per job (lihat import-masters).
  const entity = assertMasterEntity(job.entity);
  const masterMapping = Object.fromEntries(
    Object.entries(data.mapping).filter(([, value]) => Boolean(value)),
  ) as Partial<Record<string, string>>;
  if (entity === "opening_stock") {
    const warehouseId = data.warehouseId ?? (await defaultWarehouse(tx, input.companyId));
    return commitOpeningStockImport(tx, {
      companyId: input.companyId,
      userId: input.userId,
      job,
      mapping: masterMapping,
      warehouseId,
      date: data.date,
      allowZeroCost: data.allowZeroCost,
      selectedRows: data.selectedRows,
    });
  }
  if (entity === "opening_payables" || entity === "opening_receivables") {
    // T4-5b: saldo awal — satu dokumen + satu jurnal per baris.
    return commitOpeningBalancesImport(tx, {
      companyId: input.companyId,
      userId: input.userId,
      job,
      mapping: masterMapping,
      limit: data.limit,
      selectedRows: data.selectedRows,
    });
  }
  return commitMasterBatch(tx, {
    companyId: input.companyId,
    userId: input.userId,
    job,
    mapping: masterMapping,
    limit: data.limit,
    selectedRows: data.selectedRows,
  });
}

/** Fase staging: ambil baris "pending" berikutnya untuk batch ini. */
export async function loadPendingProductRows(
  tx: Tx,
  input: { companyId: string; jobId: string; limit: number; selectedRows?: number[] },
): Promise<ImportRowRow[]> {
  return tx
    .select()
    .from(importRows)
    .where(
      and(
        eq(importRows.companyId, input.companyId),
        eq(importRows.jobId, input.jobId),
        eq(importRows.status, "pending"),
        input.selectedRows?.length ? inArray(importRows.rowNumber, input.selectedRows) : sql`true`,
      ),
    )
    .orderBy(asc(importRows.rowNumber))
    .limit(input.limit);
}

async function countPendingRows(tx: Tx, companyId: string, jobId: string): Promise<number> {
  const [pending] = await tx
    .select({ value: count() })
    .from(importRows)
    .where(
      and(
        eq(importRows.companyId, companyId),
        eq(importRows.jobId, jobId),
        eq(importRows.status, "pending"),
      ),
    );
  return pending?.value ?? 0;
}

/**
 * Batch kosong: bila tidak ada lagi baris pending, job ditandai
 * selesai dan hasil akhir dikembalikan; bila masih ada (baris terpilih
 * sudah terproses), hasil "0 terproses" dikembalikan. Null bila bukan
 * kasus batch kosong.
 */
export async function finishIfBatchEmpty(
  tx: Tx,
  input: { companyId: string; job: JobRow; jobId: string },
): Promise<CommitResult> {
  const remaining = await countPendingRows(tx, input.companyId, input.jobId);
  if (remaining === 0) {
    await tx
      .update(importJobs)
      .set({
        status: "completed",
        summary: { ...(input.job.summary as object), finishedAt: new Date().toISOString() },
      })
      .where(and(eq(importJobs.companyId, input.companyId), eq(importJobs.id, input.jobId)));
  }
  return { processed: 0, remaining, done: remaining === 0, imported: 0, skipped: 0, failed: 0 };
}

export { prepareProductBatch, processProductBatch } from "./product-import";
export type { ProductBatch } from "./product-import";

export async function finalizeImportJob(
  tx: Tx,
  input: {
    companyId: string;
    userId: string;
    job: JobRow;
    jobId: string;
    processed: number;
    imported: number;
    skipped: number;
    failed: number;
    stockValue: Decimal;
    stockQty: Decimal;
  },
): Promise<CommitResult> {
  const { job } = input;
  const remaining = await countPendingRows(tx, input.companyId, input.jobId);
  const previous = (job.summary ?? {}) as Record<string, unknown>;
  await tx
    .update(importJobs)
    .set({
      successRows: job.successRows + input.imported,
      failedRows: job.failedRows + input.failed,
      status: remaining === 0 ? "completed" : "preview",
      summary: {
        ...previous,
        importedStockQty: Number(previous.importedStockQty ?? 0) + input.stockQty.toNumber(),
        importedStockValue: Number(previous.importedStockValue ?? 0) + input.stockValue.toNumber(),
        updatedAt: new Date().toISOString(),
      },
    })
    .where(and(eq(importJobs.companyId, input.companyId), eq(importJobs.id, input.jobId)));

  if (remaining === 0) {
    await writeAudit(tx, {
      companyId: input.companyId,
      userId: input.userId,
      action: "import.complete",
      entityType: "import_job",
      entityId: input.jobId,
      after: {
        fileName: job.fileName,
        imported: job.successRows + input.imported,
        failed: job.failedRows + input.failed,
      },
    });
  }

  return {
    processed: input.processed,
    remaining,
    done: remaining === 0,
    imported: input.imported,
    skipped: input.skipped,
    failed: input.failed,
    stockValue: input.stockValue.toNumber(),
  };
}
