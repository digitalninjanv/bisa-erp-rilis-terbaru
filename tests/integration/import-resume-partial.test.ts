import { afterAll, describe, expect, it, vi } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { withCompany, withCompanyReadOnly } from "@/db/tenant";
import { importJobs, importRows } from "@/db/schema";
import { cancelImportAction, resumeImportAction } from "@/server/actions/import/rows";

// IMP-04: impor parsial harus dapat dilanjutkan dan dihentikan tanpa
// dead-end; baris yang sudah imported tetap tersimpan sebagai jejak.
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/session", () => {
  const mod = {
    requirePermission: async () => ({
      company: { id: "01900000-0000-7000-8000-000000000001" },
      user: { id: "01900000-0000-7000-8000-000000000010" },
    }),
    requireAuth: async () => ({
      company: { id: "01900000-0000-7000-8000-000000000001" },
      user: { id: "01900000-0000-7000-8000-000000000010" },
    }),
  };
  return { ...mod, requirePermissionInModule: mod.requirePermission };
});

const ORG_ID = "01900000-0000-7000-8000-000000000001";
const USER_ID = "01900000-0000-7000-8000-000000000010";
const mapping = { sku: "SKU", name: "Nama", stock: "Stok" };
let jobId = "";

async function createPartialJob() {
  return withCompany(ORG_ID, async (tx) => {
    const [job] = await tx
      .insert(importJobs)
      .values({
        companyId: ORG_ID,
        entity: "products",
        fileName: `parsial-${crypto.randomUUID().slice(0, 8)}.csv`,
        status: "preview",
        totalRows: 3,
        mapping,
        createdBy: USER_ID,
      })
      .returning({ id: importJobs.id });
    await tx.insert(importRows).values([
      {
        companyId: ORG_ID,
        jobId: job.id,
        rowNumber: 1,
        status: "imported",
        data: { SKU: "IMP-PARSIAL-1", Nama: "Sudah masuk", Stok: "5" },
      },
      {
        companyId: ORG_ID,
        jobId: job.id,
        rowNumber: 2,
        status: "pending",
        data: { SKU: "IMP-PARSIAL-2", Nama: "Belum masuk", Stok: "3" },
      },
      {
        companyId: ORG_ID,
        jobId: job.id,
        rowNumber: 3,
        status: "error",
        error: "Nama kosong",
        data: { SKU: "IMP-PARSIAL-3", Nama: "", Stok: "1" },
      },
    ]);
    return job.id;
  });
}

afterAll(async () => {
  if (!jobId) return;
  await withCompany(ORG_ID, async (tx) => {
    await tx.delete(importRows).where(eq(importRows.jobId, jobId));
    await tx.delete(importJobs).where(eq(importJobs.id, jobId));
  });
});

describe("IMP-04 impor parsial dapat dilanjutkan/dihentikan", () => {
  it("resume mengembalikan metadata + progres; cancel tanpa konfirmasi ditolak; cancel parsial menyisakan baris imported", async () => {
    jobId = await createPartialJob();

    const resumed = await resumeImportAction(jobId);
    expect(resumed.ok).toBe(true);
    if (!resumed.ok) return;
    expect(resumed.data.progress).toEqual({ pending: 1, imported: 1, skipped: 0, failed: 1 });
    expect(resumed.data.totalRows).toBe(3);
    expect(resumed.data.headers).toEqual(expect.arrayContaining(["SKU", "Nama", "Stok"]));

    const rejected = await cancelImportAction(jobId);
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) {
      expect(rejected.code).toBe("CONFLICT");
      expect(rejected.message).toMatch(/parsial/i);
    }

    const cancelled = await cancelImportAction(jobId, { allowPartial: true });
    expect(cancelled.ok).toBe(true);
    if (!cancelled.ok) return;
    expect(cancelled.data.retainedImportedRows).toBe(1);
    expect(cancelled.data.cancelledRows).toBe(1);

    const state = await withCompanyReadOnly(ORG_ID, async (tx) => {
      const [job] = await tx.select().from(importJobs).where(eq(importJobs.id, jobId));
      const rows = await tx
        .select({ rowNumber: importRows.rowNumber, status: importRows.status })
        .from(importRows)
        .where(and(eq(importRows.companyId, ORG_ID), inArray(importRows.jobId, [jobId])));
      return { job, rows };
    });
    expect(state.job.status).toBe("cancelled");
    expect(state.rows.find((row) => row.rowNumber === 1)?.status).toBe("imported");
    expect(state.rows.find((row) => row.rowNumber === 2)?.status).toBe("cancelled");
    expect(state.rows.find((row) => row.rowNumber === 3)?.status).toBe("error");
  });
});
