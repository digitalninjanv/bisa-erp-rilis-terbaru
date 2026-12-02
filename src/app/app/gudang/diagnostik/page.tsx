import Link from "next/link";
import { Download, ShieldCheck } from "lucide-react";
import { withCompanyReadOnly } from "@/db/tenant";
import { listWarehouses } from "@/server/catalog";
import { getStockIntegrity } from "@/server/reports";
import { requirePermissionPage } from "@/lib/session";
import { LIST_PAGE_SIZE, parsePageParam } from "@/lib/pagination";
import { d, formatQty } from "@/lib/money";
import { PageHeader } from "@/components/blocks/page-header";
import { DataList, DataListToolbar, dataListFilterClass } from "@/components/blocks/data-list";
import { EmptyState } from "@/components/blocks/empty-state";
import { Pagination } from "@/components/blocks/pagination";
import { StatusBadge } from "@/components/blocks/status-badge";
import { NativeSelect } from "@/components/ui/native-select";

export const metadata = { title: "Diagnostik integritas stok" };
export const dynamic = "force-dynamic";

function differenceClass(value: string) {
  return d(value).isZero() ? "text-muted-foreground" : "text-destructive";
}

export default async function StockIntegrityPage({
  searchParams,
}: {
  searchParams: Promise<{ warehouse?: string; q?: string; page?: string }>;
}) {
  const params = await searchParams;
  const ctx = await requirePermissionPage("inventory.view");

  const data = await withCompanyReadOnly(ctx.company.id, async (tx) => {
    const warehouses = await listWarehouses(tx, ctx.company.id);
    // Hanya gudang milik perusahaan yang boleh menjadi filter.
    const warehouseId = warehouses.find((row) => row.id === params.warehouse)?.id;
    const integrity = await getStockIntegrity(tx, ctx.company.id, {
      warehouseId,
      q: params.q,
      page: parsePageParam(params.page),
      pageSize: LIST_PAGE_SIZE,
    });
    return { warehouses, warehouseId, integrity };
  });

  const exportQuery = new URLSearchParams();
  if (data.warehouseId) exportQuery.set("warehouse", data.warehouseId);
  if (params.q) exportQuery.set("q", params.q);
  const exportHref = `/api/export/stock-integrity${
    exportQuery.size > 0 ? `?${exportQuery.toString()}` : ""
  }`;

  return (
    <div>
      <PageHeader
        eyebrow="Gudang"
        title="Diagnostik integritas stok"
        description="Bandingkan cache stok on-hand dengan ledger mutasi dan jumlah batch. Hanya baris berselisih yang ditampilkan; halaman ini tidak memperbaiki data secara otomatis."
        actions={
          <Link
            href={exportHref}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-[12px] font-medium hover:bg-muted"
          >
            <Download className="size-3.5" /> Unduh CSV
          </Link>
        }
      />

      <DataList
        density="compact"
        toolbar={
          <DataListToolbar
            action="/app/gudang/diagnostik"
            q={params.q}
            placeholder="Cari produk, SKU, atau gudang…"
            resetHref={
              params.q || params.warehouse ? "/app/gudang/diagnostik" : undefined
            }
          >
            <NativeSelect
              name="warehouse"
              defaultValue={data.warehouseId ?? ""}
              className={dataListFilterClass}
              aria-label="Gudang"
            >
              <option value="">Semua gudang</option>
              {data.warehouses.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.name}
                </option>
              ))}
            </NativeSelect>
          </DataListToolbar>
        }
        isEmpty={data.integrity.items.length === 0}
        empty={
          <EmptyState
            title={params.q || data.warehouseId ? "Tidak ada selisih" : "Stok konsisten"}
            description={
              params.q || data.warehouseId
                ? "Tidak ada produk yang cocok dengan filter dan berselisih antara on-hand, ledger, dan batch."
                : "Σ stok on-hand sama dengan Σ ledger mutasi, dan Σ batch cocok untuk produk lacak batch."
            }
            icon={<ShieldCheck className="size-5" />}
          />
        }
        pagination={
          <Pagination
            page={data.integrity.page}
            pageSize={data.integrity.pageSize}
            total={data.integrity.total}
            basePath="/app/gudang/diagnostik"
            params={{ warehouse: data.warehouseId, q: params.q }}
          />
        }
      >
        <div
          className="hidden overflow-x-auto lg:block"
          tabIndex={0}
          role="region"
          aria-label="Tabel diagnostik integritas stok"
        >
          <table className="data-table">
            <thead>
              <tr>
                <th>Produk</th>
                <th>Gudang</th>
                <th className="text-right">On-hand</th>
                <th className="text-right">Ledger</th>
                <th className="text-right">Selisih</th>
                <th className="text-right">Qty batch</th>
                <th className="text-right">Selisih batch</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {data.integrity.items.map((row) => (
                <tr key={`${row.productId}:${row.warehouseId}`}>
                  <td>
                    <Link
                      href={`/app/gudang/produk/${row.productId}`}
                      className="text-[12px] font-medium hover:underline"
                    >
                      {row.productName}
                    </Link>
                    <p className="num text-xs text-muted-foreground">{row.sku}</p>
                  </td>
                  <td className="text-[11px]">{row.warehouseName ?? "—"}</td>
                  <td className="num text-right">{formatQty(row.onHandQty)}</td>
                  <td className="num text-right">{formatQty(row.ledgerQty)}</td>
                  <td className={`num text-right font-medium ${differenceClass(row.qtyDifference)}`}>
                    {d(row.qtyDifference).gt(0) ? "+" : ""}
                    {formatQty(row.qtyDifference)}
                  </td>
                  <td className="num text-right">
                    {row.batchQty === null ? "—" : formatQty(row.batchQty)}
                  </td>
                  <td
                    className={`num text-right ${
                      row.batchDifference === null
                        ? "text-muted-foreground"
                        : differenceClass(row.batchDifference)
                    }`}
                  >
                    {row.batchDifference === null
                      ? "—"
                      : `${d(row.batchDifference).gt(0) ? "+" : ""}${formatQty(row.batchDifference)}`}
                  </td>
                  <td>
                    <StatusBadge status="rejected" label="Selisih" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="divide-y divide-border/70 lg:hidden">
          {data.integrity.items.map((row) => (
            <div key={`${row.productId}:${row.warehouseId}`} className="space-y-1.5 p-3.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <Link
                    href={`/app/gudang/produk/${row.productId}`}
                    className="text-[12px] font-medium hover:underline"
                  >
                    {row.productName}
                  </Link>
                  <p className="num text-xs text-muted-foreground">
                    {row.sku} · {row.warehouseName ?? "—"}
                  </p>
                </div>
                <StatusBadge status="rejected" label="Selisih" />
              </div>
              <div className="grid grid-cols-3 gap-2 text-[11px]">
                <div>
                  <p className="text-muted-foreground">On-hand</p>
                  <p className="num font-medium">{formatQty(row.onHandQty)}</p>
                </div>
                <div>
                  <p className="text-muted-foreground">Ledger</p>
                  <p className="num font-medium">{formatQty(row.ledgerQty)}</p>
                </div>
                <div>
                  <p className="text-muted-foreground">Selisih</p>
                  <p className={`num font-medium ${differenceClass(row.qtyDifference)}`}>
                    {d(row.qtyDifference).gt(0) ? "+" : ""}
                    {formatQty(row.qtyDifference)}
                  </p>
                </div>
              </div>
              {row.batchQty !== null ? (
                <p className="num text-[11px] text-muted-foreground">
                  Batch {formatQty(row.batchQty)} · selisih batch{" "}
                  <span className={row.batchDifference ? differenceClass(row.batchDifference) : ""}>
                    {row.batchDifference === null
                      ? "—"
                      : `${d(row.batchDifference).gt(0) ? "+" : ""}${formatQty(row.batchDifference)}`}
                  </span>
                </p>
              ) : null}
            </div>
          ))}
        </div>
      </DataList>
    </div>
  );
}
