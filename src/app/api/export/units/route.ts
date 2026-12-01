import { withApiError } from "@/lib/api-error";
import { withCompanyReadOnly } from "@/db/tenant";
import { listAllUnits } from "@/server/catalog";
import { requirePermissionInModule } from "@/lib/session";
import { todayISO } from "@/lib/format";
import { csvResponse, toCsv } from "@/lib/csv";
import { xlsxResponse } from "@/lib/xlsx";

import { auditDataExport } from "@/server/audit-export";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Ekspor satuan; kode tetap teks agar singkatan seperti "01" tidak hilang. */
async function GETHandler(request: Request) {
  const ctx = await requirePermissionInModule("inventory.view", "gudang");
  await auditDataExport({ companyId: ctx.company.id, userId: ctx.user.id, dataset: "export.units", request });
  const format = new URL(request.url).searchParams.get("format") === "xlsx" ? "xlsx" : "csv";
  const rows = await withCompanyReadOnly(ctx.company.id, (tx) =>
    listAllUnits(tx, ctx.company.id),
  );
  const headers = ["Kode Satuan", "Nama Satuan", "Status"];
  const cells = rows.map((row) => [row.code, row.name, row.isActive ? "Aktif" : "Nonaktif"]);
  const filename = `satuan-${todayISO()}`;
  if (format === "xlsx") {
    return xlsxResponse(`${filename}.xlsx`, [{ name: "Satuan", headers, rows: cells }]);
  }
  return csvResponse(`${filename}.csv`, toCsv(headers, cells));
}

export const GET = withApiError(GETHandler);
