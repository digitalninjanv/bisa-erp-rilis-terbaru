import { withApiError } from "@/lib/api-error";
import { withCompanyReadOnly } from "@/db/tenant";
import { getStockIntegrity } from "@/server/reports";
import { requirePermissionInModule } from "@/lib/session";
import { todayISO } from "@/lib/format";
import { csvPageStreamResponse } from "@/lib/csv";
import { d } from "@/lib/money";

import { auditDataExport } from "@/server/audit-export";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const EXPORT_PAGE_SIZE = 200;

async function GETHandler(request: Request) {
  const ctx = await requirePermissionInModule("inventory.view", "gudang");
  await auditDataExport({ companyId: ctx.company.id, userId: ctx.user.id, dataset: "export.stock-integrity", request });
  const url = new URL(request.url);
  const input = {
    warehouseId: url.searchParams.get("warehouse") ?? undefined,
    q: url.searchParams.get("q") ?? undefined,
  };
  const headers = [
    "Produk",
    "SKU",
    "Gudang",
    "Stok on-hand",
    "Stok ledger",
    "Selisih",
    "Qty batch",
    "Selisih batch",
  ];

  return csvPageStreamResponse<number>(`diagnostik-stok-${todayISO()}.csv`, {
    headers,
    loadPage: (cursor) =>
      withCompanyReadOnly(ctx.company.id, async (tx) => {
        const page = cursor ?? 1;
        const result = await getStockIntegrity(tx, ctx.company.id, {
          ...input,
          page,
          pageSize: EXPORT_PAGE_SIZE,
        });
        const nextCursor =
          page * EXPORT_PAGE_SIZE < result.total ? page + 1 : null;
        return {
          rows: result.items.map((row) => [
            row.productName,
            row.sku,
            row.warehouseName ?? "",
            d(row.onHandQty).toString(),
            d(row.ledgerQty).toString(),
            d(row.qtyDifference).toString(),
            row.batchQty === null ? "" : d(row.batchQty).toString(),
            row.batchDifference === null ? "" : d(row.batchDifference).toString(),
          ]),
          nextCursor,
        };
      }),
  });
}

export const GET = withApiError(GETHandler);
