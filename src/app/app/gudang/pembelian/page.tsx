import Link from "next/link";
import { Download } from "lucide-react";
import { withCompanyReadOnly } from "@/db/tenant";
import {
  listPurchaseOrderHistory,
  listSuppliers,
} from "@/server/catalog";
import { PURCHASE_ORDER_STATUS_LABELS } from "@/server/purchasing";
import { requirePermissionPage } from "@/lib/session";
import { parsePageParam } from "@/lib/pagination";
import { can } from "@/lib/permissions";
import { canSeeInventoryCost } from "@/lib/inventory-cost";
import { formatIDR, formatQty } from "@/lib/money";
import { formatDate, todayISO } from "@/lib/format";
import { PageHeader } from "@/components/blocks/page-header";
import { DataList, DataListToolbar, dataListFilterClass } from "@/components/blocks/data-list";
import { StatusBadge } from "@/components/blocks/status-badge";
import { FilteredEmptyState } from "@/components/blocks/empty-state";
import { Pagination } from "@/components/blocks/pagination";
import { GateNotice, viewModeText } from "@/components/blocks/gate-notice";
import { TableScroll } from "@/components/blocks/table-scroll";
import { PurchaseOrderForm } from "@/components/gudang/purchase-order-form";
import { PartyCombobox } from "@/components/blocks/party-combobox";
import { DateRangeField } from "@/components/date-field";
import { NativeSelect } from "@/components/ui/native-select";

export const metadata = { title: "Pesanan pembelian" };
export const dynamic = "force-dynamic";

const PAGE_SIZE = 40;

function validDateParam(value?: string) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
    ? value
    : undefined;
}

export default async function PurchaseOrdersPage({
  searchParams,
}: {
  searchParams: Promise<{
    page?: string;
    q?: string;
    status?: string;
    supplierId?: string;
    from?: string;
    to?: string;
  }>;
}) {
  const params = await searchParams;
  const ctx = await requirePermissionPage("inventory.view");
  const canSeeCost = canSeeInventoryCost(ctx);

  const data = await withCompanyReadOnly(ctx.company.id, async (tx) => {
    const [supplierRows, history] = await Promise.all([
      listSuppliers(tx, ctx.company.id),
      listPurchaseOrderHistory(tx, {
        companyId: ctx.company.id,
        page: parsePageParam(params.page),
        pageSize: PAGE_SIZE,
        q: params.q,
        status: Object.hasOwn(PURCHASE_ORDER_STATUS_LABELS, params.status ?? "") ? params.status : undefined,
        supplierId: params.supplierId,
        from: validDateParam(params.from),
        to: validDateParam(params.to),
      }),
    ]);
    return { supplierRows, orders: history.rows, history };
  });

  const exportParams = new URLSearchParams();
  for (const [key, value] of Object.entries({
    q: params.q,
    status: Object.hasOwn(PURCHASE_ORDER_STATUS_LABELS, params.status ?? "")
      ? params.status
      : undefined,
    supplier: params.supplierId,
    from: validDateParam(params.from),
    to: validDateParam(params.to),
  })) {
    if (value) exportParams.set(key, value);
  }

  const hasFilters = Boolean(
    params.q || params.status || params.supplierId || params.from || params.to,
  );

  return (
    <div>
      <PageHeader
        eyebrow="Gudang"
        title="Pesanan pembelian (PO)"
        description="Pesan barang ke pemasok sebagai dokumen komitmen. Stok dan utang baru tercatat saat barang diterima terhadap PO dari halaman Penerimaan."
        actions={
          <Link
            href={`/api/export/purchase-orders${
              exportParams.size > 0 ? `?${exportParams.toString()}` : ""
            }`}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-[12px] font-medium hover:bg-muted"
          >
            <Download className="size-3.5" /> Unduh CSV
          </Link>
        }
      />

      {/* A-24 T1 (SIS-05): cabang prasyarat di sini sudah benar (hanya
          untuk pembuat); peran lihat-saja kini mendapat pemberitahuan
          mode-lihat, bukan kekosongan tanpa penjelasan. */}
      {can(ctx, "inventory.manage") && data.supplierRows.length > 0 ? (
        <PurchaseOrderForm supplierCount={data.supplierRows.length} today={todayISO()} />
      ) : can(ctx, "inventory.manage") ? (
        <GateNotice>Tambahkan pemasok terlebih dahulu di menu Pemasok.</GateNotice>
      ) : (
        <GateNotice>{viewModeText("pesanan pembelian")}</GateNotice>
      )}

      {/* Daftar PO memakai filter server-side agar status dan rentang tanggal
          tetap berlaku untuk seluruh hasil, bukan hanya halaman yang terbuka. */}
      <DataList
        className="mt-4"
        toolbar={
          <DataListToolbar
            action="/app/gudang/pembelian"
            q={params.q}
            placeholder="Cari nomor PO atau nama pemasok…"
            resetHref={params.q || params.status || params.supplierId || params.from || params.to ? "/app/gudang/pembelian" : undefined}
          >
            <NativeSelect name="status" defaultValue={params.status ?? ""} aria-label="Filter status PO" className={dataListFilterClass}>
              <option value="">Semua status</option>
              {Object.entries(PURCHASE_ORDER_STATUS_LABELS).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </NativeSelect>
            <PartyCombobox
              kind="supplier"
              name="supplierId"
              value={params.supplierId ?? ""}
              autoSubmit
              placeholder="Semua pemasok"
              aria-label="Filter pemasok"
              className="w-full sm:w-56"
            />
            <DateRangeField
              from={{ name: "from", defaultValue: validDateParam(params.from) }}
              to={{ name: "to", defaultValue: validDateParam(params.to) }}
            />
          </DataListToolbar>
        }
        isEmpty={data.orders.length === 0}
        empty={
          <FilteredEmptyState
            hasFilters={hasFilters}
            resetHref="/app/gudang/pembelian"
            emptyTitle="Belum ada pesanan pembelian"
            emptyDescription="PO yang dibuat akan tampil di sini beserta progres penerimaannya."
            filteredTitle="Tidak ada PO yang cocok"
            filteredDescription="Tidak ada pesanan pembelian untuk kata kunci atau filter ini. Atur ulang filter untuk melihat semua PO."
          />
        }
        pagination={
          <Pagination
            page={data.history.page}
            pageSize={data.history.pageSize}
            total={data.history.total}
            basePath="/app/gudang/pembelian"
            params={{
              q: params.q,
              status: params.status,
              supplierId: params.supplierId,
              from: validDateParam(params.from),
              to: validDateParam(params.to),
            }}
          />
        }
      >
        <div className="divide-y divide-border/70 lg:hidden">
          {data.orders.map((row) => {
            const ordered = Number(row.orderedQty);
            const received = Number(row.receivedQty);
            const progress = ordered > 0 ? Math.min(100, Math.round((received / ordered) * 100)) : 0;
            return (
              <div key={row.id} className="space-y-2 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <Link href={`/app/gudang/pembelian/${row.id}`} className="num text-[13px] font-semibold text-primary hover:underline">
                      {row.number}
                    </Link>
                    <p className="truncate text-[12px] text-muted-foreground">{row.supplierName ?? "—"}</p>
                  </div>
                  <StatusBadge status={row.status} label={PURCHASE_ORDER_STATUS_LABELS[row.status] ?? row.status} />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                  <span className="num">{formatDate(row.date)}</span>
                  <span className="num">
                    {formatQty(row.receivedQty)} / {formatQty(row.orderedQty)} diterima
                  </span>
                  {canSeeCost ? <span className="num font-semibold text-foreground">{formatIDR(row.total)}</span> : null}
                </div>
                <div className="flex items-center gap-2">
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                    <div className="h-full rounded-full bg-primary" style={{ width: `${progress}%` }} />
                  </div>
                  <span className="num text-[11px] text-muted-foreground">{progress}%</span>
                </div>
              </div>
            );
          })}
        </div>
        <TableScroll label="Tabel pesanan pembelian" className="hidden lg:block">
          <table className="data-table">
            <thead>
              <tr>
                <th>Nomor</th>
                <th>Tanggal</th>
                <th>Pemasok</th>
                <th className="text-right">Jumlah dipesan</th>
                <th className="text-right">Jumlah diterima</th>
                <th>Progres</th>
                {canSeeCost ? <th className="text-right">Nilai</th> : null}
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {data.orders.map((row) => {
                const ordered = Number(row.orderedQty);
                const received = Number(row.receivedQty);
                const progress = ordered > 0 ? Math.min(100, Math.round((received / ordered) * 100)) : 0;
                return (
                  <tr key={row.id}>
                    <td className="num font-medium">
                      <Link href={`/app/gudang/pembelian/${row.id}`} className="text-primary hover:underline">
                        {row.number}
                      </Link>
                    </td>
                    <td className="num text-[12px] text-muted-foreground">
                      {formatDate(row.date)}
                      {row.expectedDate ? (
                        <span className="block text-xs">perkiraan tiba {formatDate(row.expectedDate)}</span>
                      ) : null}
                    </td>
                    <td className="text-[12px]">{row.supplierName ?? "—"}</td>
                    <td className="num text-right">{formatQty(row.orderedQty)}</td>
                    <td className="num text-right">{formatQty(row.receivedQty)}</td>
                    <td className="min-w-[110px]">
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                        <div className="h-full rounded-full bg-primary" style={{ width: `${progress}%` }} />
                      </div>
                      <span className="num text-xs text-muted-foreground">{progress}%</span>
                    </td>
                    {canSeeCost ? <td className="num text-right font-medium">{formatIDR(row.total)}</td> : null}
                    <td>
                      <StatusBadge
                        status={row.status}
                        label={PURCHASE_ORDER_STATUS_LABELS[row.status] ?? row.status}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableScroll>
      </DataList>
    </div>
  );
}
