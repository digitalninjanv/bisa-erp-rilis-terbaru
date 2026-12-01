import { withApiError } from "@/lib/api-error";
import { withCompanyReadOnly } from "@/db/tenant";
import {
  listPurchaseOrderExportPage,
  type PurchaseOrderExportCursor,
} from "@/server/reports";
import { PURCHASE_ORDER_STATUS_LABELS } from "@/server/purchasing";
import { can } from "@/lib/permissions";
import { requirePermissionInModule } from "@/lib/session";
import { todayISO, validISODateParam } from "@/lib/format";
import { csvPageStreamResponse, moneyCsv } from "@/lib/csv";
import { d } from "@/lib/money";

import { auditDataExport } from "@/server/audit-export";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function GETHandler(request: Request) {
  const ctx = await requirePermissionInModule("inventory.view", "gudang");
  await auditDataExport({ companyId: ctx.company.id, userId: ctx.user.id, dataset: "export.purchase-orders", request });
  const includeCost = can(ctx, "inventory.cost");
  const url = new URL(request.url);
  const status = url.searchParams.get("status") ?? undefined;
  const input = {
    companyId: ctx.company.id,
    q: url.searchParams.get("q") ?? undefined,
    status:
      status && Object.hasOwn(PURCHASE_ORDER_STATUS_LABELS, status) ? status : undefined,
    // Halaman memakai `supplierId`; ekspor menerima keduanya.
    supplierId:
      url.searchParams.get("supplier") ?? url.searchParams.get("supplierId") ?? undefined,
    from: validISODateParam(url.searchParams.get("from")),
    to: validISODateParam(url.searchParams.get("to")),
  };
  const headers = [
    "Tanggal",
    "Nomor",
    "Pemasok",
    "Status",
    "Perkiraan tiba",
    "Qty dipesan",
    "Qty diterima",
    ...(includeCost ? ["Total"] : []),
  ];

  return csvPageStreamResponse<PurchaseOrderExportCursor>(
    `pesanan-pembelian-${todayISO()}.csv`,
    {
      headers,
      loadPage: (cursor) =>
        withCompanyReadOnly(ctx.company.id, async (tx) => {
          const page = await listPurchaseOrderExportPage(tx, input, cursor, 500);
          return {
            rows: page.rows.map((row) => [
              row.date,
              row.number,
              row.supplierName ?? "",
              PURCHASE_ORDER_STATUS_LABELS[row.status] ?? row.status,
              row.expectedDate ?? "",
              d(row.orderedQty).toString(),
              d(row.receivedQty).toString(),
              ...(includeCost ? [moneyCsv(row.total)] : []),
            ]),
            nextCursor: page.nextCursor,
          };
        }),
    },
  );
}

export const GET = withApiError(GETHandler);
