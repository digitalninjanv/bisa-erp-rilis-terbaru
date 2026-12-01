import { withApiError } from "@/lib/api-error";
import { withCompanyReadOnly } from "@/db/tenant";
import { listReceiptExportPage, type ReceiptExportCursor } from "@/server/reports";
import { RECEIPT_SOURCE_LABELS } from "@/server/inventory";
import { can } from "@/lib/permissions";
import { requirePermissionInModule } from "@/lib/session";
import { todayISO, validISODateParam } from "@/lib/format";
import { csvPageStreamResponse, moneyCsv } from "@/lib/csv";
import { statusLabel } from "@/components/blocks/status-badge";

import { auditDataExport } from "@/server/audit-export";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function GETHandler(request: Request) {
  const ctx = await requirePermissionInModule("inventory.view", "gudang");
  await auditDataExport({ companyId: ctx.company.id, userId: ctx.user.id, dataset: "export.receipts", request });
  const includeCost = can(ctx, "inventory.cost");
  const url = new URL(request.url);
  const input = {
    companyId: ctx.company.id,
    q: url.searchParams.get("q") ?? undefined,
    from: validISODateParam(url.searchParams.get("from")),
    to: validISODateParam(url.searchParams.get("to")),
    supplierId: url.searchParams.get("supplier") ?? undefined,
    warehouseId: url.searchParams.get("warehouse") ?? undefined,
    status: url.searchParams.get("status") ?? undefined,
    source: url.searchParams.get("source") ?? undefined,
    returnStatus: url.searchParams.get("returnStatus") ?? undefined,
  };
  const headers = [
    "Tanggal",
    "Nomor",
    "No. faktur",
    "Pemasok",
    "Gudang",
    "Sumber",
    "Status",
    "Status bayar",
    ...(includeCost ? ["Total", "Dibayar"] : []),
  ];

  return csvPageStreamResponse<ReceiptExportCursor>(
    `penerimaan-${todayISO()}.csv`,
    {
      headers,
      loadPage: (cursor) =>
        withCompanyReadOnly(ctx.company.id, async (tx) => {
          const page = await listReceiptExportPage(tx, input, cursor, 500);
          return {
            rows: page.rows.map((row) => [
              row.date,
              row.number,
              row.supplierInvoiceNumber ?? "",
              row.supplierName ?? "",
              row.warehouseName ?? "",
              RECEIPT_SOURCE_LABELS[row.source as keyof typeof RECEIPT_SOURCE_LABELS] ??
                row.source,
              statusLabel(row.status),
              statusLabel(row.paymentStatus),
              ...(includeCost
                ? [moneyCsv(row.total), moneyCsv(row.paidAmount)]
                : []),
            ]),
            nextCursor: page.nextCursor,
          };
        }),
    },
  );
}

export const GET = withApiError(GETHandler);
