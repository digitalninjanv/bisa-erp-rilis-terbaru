/**
 * SEC-01: audit ekspor data.
 *
 * Ekspor produk/jurnal/laporan/aging/stok adalah pembacaan massal yang
 * dapat memindahkan data keluar aplikasi. Sebelumnya hanya ekspor payroll
 * yang meninggalkan jejak. Helper ini menulis satu event audit ringkas
 * (dataset, format, filter yang aman) sebelum stream dimulai; isi berkas
 * tidak pernah dicatat.
 */
import type { Tx } from "@/db";
import { withCompany } from "@/db/tenant";
import { writeAudit } from "@/server/audit";

const SAFE_QUERY_KEYS = new Set([
  "format",
  "q",
  "from",
  "to",
  "type",
  "kind",
  "warehouse",
  "account",
  "category",
  "lowStock",
  "active",
  "hasStock",
  "rincian",
  "status",
  "bulan",
  "tahun",
]);

export async function auditDataExport(
  input: {
    companyId: string;
    userId: string;
    dataset: string;
    request?: Request;
  },
  /** Opsional untuk test/transaksi pemanggil; route memakai transaksi sendiri. */
  existingTx?: Tx,
): Promise<void> {
  const filters: Record<string, string> = {};
  if (input.request) {
    const url = new URL(input.request.url);
    for (const [key, value] of url.searchParams) {
      if (SAFE_QUERY_KEYS.has(key)) filters[key] = value.slice(0, 160);
    }
  }
  const write = async (tx: Tx) => {
    await writeAudit(tx, {
      companyId: input.companyId,
      userId: input.userId,
      action: "export.download",
      entityType: "export",
      entityId: input.dataset,
      after: {
        dataset: input.dataset,
        format: filters.format === "xlsx" ? "xlsx" : "csv",
        filters,
      },
    });
  };
  if (existingTx) return write(existingTx);
  await withCompany(input.companyId, write);
}
