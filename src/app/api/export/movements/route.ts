import { withApiError } from "@/lib/api-error";
import { withCompanyReadOnly } from "@/db/tenant";
import { listMovementExportPage, type MovementExportCursor } from "@/server/reports";
import { can } from "@/lib/permissions";
import { requirePermissionInModule } from "@/lib/session";
import { formatDateTime, stockMovementTypeLabel, todayISO, validISODateParam } from "@/lib/format";
import { csvPageStreamResponse, moneyCsv } from "@/lib/csv";
import { d } from "@/lib/money";

import { auditDataExport } from "@/server/audit-export";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function GETHandler(request: Request) {
  const ctx = await requirePermissionInModule("inventory.view", "gudang");
  await auditDataExport({ companyId: ctx.company.id, userId: ctx.user.id, dataset: "export.movements", request });
  // HPP adalah data biaya level-field `inventory.cost`.
  const includeCost = can(ctx, "inventory.cost");
  const url = new URL(request.url);
  const input = {
    companyId: ctx.company.id,
    warehouseId: url.searchParams.get("warehouse") ?? undefined,
    type: url.searchParams.get("type") ?? undefined,
    q: url.searchParams.get("q") ?? undefined,
    from: validISODateParam(url.searchParams.get("from")),
    to: validISODateParam(url.searchParams.get("to")),
  };
  const headers = [
    "Tanggal",
    "Waktu",
    "Produk",
    "SKU",
    "Gudang",
    "Jenis",
    "Qty",
    ...(includeCost ? ["HPP"] : []),
    "Referensi",
    "Alasan",
  ];

  return csvPageStreamResponse<MovementExportCursor>(`pergerakan-stok-${todayISO()}.csv`, {
    headers,
    loadPage: (cursor) =>
      withCompanyReadOnly(ctx.company.id, async (tx) => {
        const page = await listMovementExportPage(tx, input, cursor, 500);
        return {
          rows: page.rows.map((row) => [
            row.date,
            formatDateTime(row.createdAt),
            row.productName ?? "",
            row.sku ?? "",
            row.warehouseName ?? "",
            stockMovementTypeLabel(row.movementType),
            d(row.qty).toString(),
            ...(includeCost ? [moneyCsv(row.unitCost)] : []),
            row.referenceNumber ?? "",
            row.reason ?? "",
          ]),
          nextCursor: page.nextCursor,
        };
      }),
  });
}

export const GET = withApiError(GETHandler);
