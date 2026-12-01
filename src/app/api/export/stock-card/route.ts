import { withApiError } from "@/lib/api-error";
import { withCompanyReadOnly } from "@/db/tenant";
import {
  getProduct,
  listWarehouses,
  pickDefaultWarehouseId,
} from "@/server/catalog";
import { listStockCardExportPage, type StockCardExportCursor } from "@/server/reports";
import { can } from "@/lib/permissions";
import { requirePermissionInModule } from "@/lib/session";
import {
  formatDateTime,
  stockMovementTypeLabel,
  todayISO,
  validISODateParam,
} from "@/lib/format";
import { csvPageStreamResponse, moneyCsv } from "@/lib/csv";
import { d } from "@/lib/money";

import { auditDataExport } from "@/server/audit-export";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function GETHandler(request: Request) {
  const ctx = await requirePermissionInModule("inventory.view", "gudang");
  await auditDataExport({ companyId: ctx.company.id, userId: ctx.user.id, dataset: "export.stock-card", request });
  const includeCost = can(ctx, "inventory.cost");
  const url = new URL(request.url);
  const productId = url.searchParams.get("product") ?? "";
  if (!productId || !UUID_PATTERN.test(productId)) {
    return new Response("Parameter product wajib berupa ID produk yang valid.", {
      status: 400,
    });
  }

  const target = await withCompanyReadOnly(ctx.company.id, async (tx) => {
    const [product, warehouses] = await Promise.all([
      getProduct(tx, ctx.company.id, productId),
      listWarehouses(tx, ctx.company.id),
    ]);
    if (!product) return null;
    const requested = url.searchParams.get("warehouse") ?? undefined;
    const warehouseId =
      warehouses.find((row) => row.id === requested)?.id ??
      pickDefaultWarehouseId(warehouses, undefined);
    const warehouse = warehouses.find((row) => row.id === warehouseId);
    return warehouse ? { product, warehouse } : null;
  });
  if (!target) {
    return new Response("Produk atau gudang tidak ditemukan.", { status: 404 });
  }

  const input = {
    warehouseId: target.warehouse.id,
    from: validISODateParam(url.searchParams.get("from")),
    to: validISODateParam(url.searchParams.get("to")),
  };
  const headers = [
    "Tanggal",
    "Waktu",
    "Jenis",
    "Referensi",
    "Alasan",
    "Masuk",
    "Keluar",
    "Saldo",
    ...(includeCost ? ["HPP"] : []),
  ];
  const blank = "";
  let running = d(0);

  return csvPageStreamResponse<StockCardExportCursor>(
    `kartu-stok-${target.product.sku}-${target.warehouse.code}-${todayISO()}.csv`,
    {
      headers,
      loadPage: (cursor) =>
        withCompanyReadOnly(ctx.company.id, async (tx) => {
          const page = await listStockCardExportPage(
            tx,
            ctx.company.id,
            target.product.id,
            input,
            cursor,
            500,
          );
          const rows: string[][] = [];
          if (!cursor) {
            running = d(page.openingBalance ?? 0);
            rows.push([
              "Saldo awal",
              blank,
              blank,
              blank,
              blank,
              blank,
              blank,
              running.toString(),
              ...(includeCost ? [blank] : []),
            ]);
          }
          for (const row of page.rows) {
            running = running.plus(row.qty);
            rows.push([
              row.date,
              formatDateTime(row.createdAt),
              stockMovementTypeLabel(row.movementType),
              row.referenceNumber ?? "",
              row.reason ?? "",
              d(row.qty).gt(0) ? d(row.qty).toString() : blank,
              d(row.qty).lt(0) ? d(row.qty).abs().toString() : blank,
              running.toString(),
              ...(includeCost ? [moneyCsv(row.unitCost)] : []),
            ]);
          }
          return { rows, nextCursor: page.nextCursor };
        }),
    },
  );
}

export const GET = withApiError(GETHandler);
