import { withApiError } from "@/lib/api-error";
import { withCompanyReadOnly } from "@/db/tenant";
import { listJournalEntries } from "@/server/reports";
import { requirePermissionInModule } from "@/lib/session";
import { AppError } from "@/lib/errors";
import { journalSourceLabel, monthStartISO, todayISO } from "@/lib/format";
import { csvResponse, moneyCsv, toCsv } from "@/lib/csv";
import { xlsxResponse } from "@/lib/xlsx";

import { auditDataExport } from "@/server/audit-export";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STATUS_LABELS: Record<string, string> = {
  posted: "Terposting",
  void: "Dibatalkan",
  draft: "Draf",
};

const PAGE_SIZE = 100;
const MAX_PAGES = 100; // plafon ekspor 10.000 jurnal per unduhan

/**
 * FIX-P1 Tahap 5 (AK5-02a): ekspor CSV daftar jurnal mengikuti filter
 * aktif di halaman Jurnal (rentang, pencarian, sumber, akun, status) —
 * sebelumnya CSV hanya ada per satu jurnal di halaman detail.
 */
async function GETHandler(request: Request) {
  const ctx = await requirePermissionInModule("accounting.view", "akuntansi");
  await auditDataExport({ companyId: ctx.company.id, userId: ctx.user.id, dataset: "export.journals", request });
  const url = new URL(request.url);
  const from = url.searchParams.get("from") || monthStartISO();
  const to = url.searchParams.get("to") || todayISO();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
    throw new AppError("VALIDATION", "Format tanggal ekspor harus YYYY-MM-DD.");
  }
  const q = url.searchParams.get("q") || undefined;
  const sourceType = url.searchParams.get("source") || undefined;
  const accountId = url.searchParams.get("account") || undefined;
  const status = url.searchParams.get("status") || undefined;
  const createdBy = url.searchParams.get("user") || undefined;
  const format = url.searchParams.get("format") === "xlsx" ? "xlsx" : "csv";

  let totalRows = 0;
  const rows = await withCompanyReadOnly(ctx.company.id, async (tx) => {
    const all: Awaited<ReturnType<typeof listJournalEntries>>["rows"] = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const result = await listJournalEntries(tx, {
        companyId: ctx.company.id,
        from,
        to,
        q,
        sourceType,
        accountId,
        status,
        createdBy,
        page,
        pageSize: PAGE_SIZE,
      });
      totalRows = result.total;
      all.push(...result.rows);
      if (all.length >= result.total || result.rows.length === 0) break;
    }
    return all;
  });
  if (totalRows > rows.length) {
    throw new AppError(
      "VALIDATION",
      `Ekspor jurnal melebihi batas ${MAX_PAGES * PAGE_SIZE} baris (${totalRows} baris). Persempit rentang tanggal atau filter, lalu unduh bertahap.`,
    );
  }

  const headers = ["Nomor", "Tanggal", "Keterangan", "Sumber", "Status", "Nilai"];
  const cells = rows.map((row) => [
    row.number,
    String(row.date),
    row.description,
    journalSourceLabel(row.sourceType),
    STATUS_LABELS[row.status] ?? row.status,
    Number(row.amount),
  ]);
  const filename = `jurnal-${from}-${to}`;
  if (format === "xlsx") {
    return xlsxResponse(`${filename}.xlsx`, [
      { name: "Jurnal", headers, rows: cells, widths: [18, 12, 44, 20, 14, 16] },
    ]);
  }
  return csvResponse(
    `${filename}.csv`,
    toCsv(headers, rows.map((row) => [
      row.number,
      String(row.date),
      row.description,
      journalSourceLabel(row.sourceType),
      STATUS_LABELS[row.status] ?? row.status,
      moneyCsv(row.amount),
    ])),
  );
}

export const GET = withApiError(GETHandler);
