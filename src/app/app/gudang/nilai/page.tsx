import Link from "next/link";
import { Boxes, Download } from "lucide-react";
import { withCompanyReadOnly } from "@/db/tenant";
import { listPackagingsForProducts, listWarehouses } from "@/server/catalog";
import { getInventoryValuation } from "@/server/reports";
import { packagingBreakdownLabel } from "@/lib/packaging";
import { LIST_PAGE_SIZE } from "@/lib/pagination";
import { can } from "@/lib/permissions";
import { requirePermissionPage } from "@/lib/session";
import { d, formatIDR, formatNumber, formatQty } from "@/lib/money";
import { PageHeader } from "@/components/blocks/page-header";
import { SummaryStrip } from "@/components/blocks/summary-strip";
import { Pagination } from "@/components/blocks/pagination";
import { DataList, DataListToolbar, dataListFilterClass } from "@/components/blocks/data-list";
import { TableScroll } from "@/components/blocks/table-scroll";
import { EmptyState } from "@/components/blocks/empty-state";
import { NativeSelect } from "@/components/ui/native-select";

export const metadata = { title: "Nilai persediaan" };
export const dynamic = "force-dynamic";

export default async function InventoryValuePage({
  searchParams,
}: {
  searchParams: Promise<{ warehouse?: string; page?: string; q?: string; rincian?: string }>;
}) {
  const params = await searchParams;
  const ctx = await requirePermissionPage("inventory.view");
  // AUD-013: HPP, nilai persediaan (kolom & kartu total), dan nilai per
  // baris adalah data biaya level-field `inventory.cost` — pola yang
  // sama dengan halaman daftar/detail produk. Tanpa izin itu halaman
  // tetap berguna (stok & potensi jual), biaya tidak dirender.
  const canSeeCost = can(ctx, "inventory.cost");
  // S6: rincian "Dus + Pcs" adalah OPSI tampil (display-only) — angka
  // stok selalu satuan dasar; saklar hanya menghidupkan/mematikan
  // label pecahan kemasan di kolom Stok dan di ekspor CSV. Bawaan
  // NYALA (perilaku S3 yang sudah terverifikasi); `rincian=0`
  // mematikannya untuk tampilan ringkas.
  const showBreakdown = params.rincian !== "0";

  const data = await withCompanyReadOnly(ctx.company.id, async (tx) => {
    const warehouses = await listWarehouses(tx, ctx.company.id);
    const valuation = await getInventoryValuation(tx, ctx.company.id, params.warehouse, {
      page: Number(params.page ?? 1),
      // G3 (TBL-01): ukuran halaman baku repo (sebelumnya 50).
      pageSize: LIST_PAGE_SIZE,
      // Pencarian server-side atas SELURUH katalog, bukan hanya halaman tampil.
      q: params.q,
      // KPI only needs the count; don't materialize every low-stock product.
      skipLowStockRows: true,
    });
    // S3: kemasan aktif per produk halaman ini — label pecahan
    // "≈ X Dus Y Pcs" di kolom Stok (display-only, angka dasar utuh).
    const packagings = await listPackagingsForProducts(
      tx,
      ctx.company.id,
      valuation.items.map((row) => row.productId),
    );
    return { warehouses, valuation, packagings };
  });

  // Pencarian & paginasi keduanya server-side: total, KPI, dan halaman
  // berasal dari himpunan tersaring yang sama.
  const visibleItems = data.valuation.items;

  return (
    <div>
      <PageHeader
        eyebrow="Gudang"
        title="Nilai persediaan"
        description="Nilai stok berdasarkan harga pokok rata-rata, lengkap dengan potensi penjualan dan barang menipis."
        actions={
          <>
            <Link
              href={{
                pathname: "/app/gudang/nilai",
                query: {
                  ...(params.warehouse ? { warehouse: params.warehouse } : {}),
                  rincian: showBreakdown ? "0" : "1",
                },
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-[12px] font-medium hover:bg-muted"
            >
              Rincian Dus + Pcs: {showBreakdown ? "Nyala" : "Mati"}
            </Link>
            <Link
              href={`/api/export/inventory?${new URLSearchParams({
                ...(params.warehouse ? { warehouse: params.warehouse } : {}),
                ...(params.q ? { q: params.q } : {}),
                ...(showBreakdown ? { rincian: "1" } : {}),
                format: "xlsx",
              }).toString()}`}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-[12px] font-medium hover:bg-muted"
            >
              <Download className="size-3.5" /> Unduh Excel
            </Link>
          </>
        }
      />

      {/* A-25 U3: daftar nilai memakai DataList bersama — ringkasan
          valuasi (agregat SQL atas seluruh set tersaring gudang,
          bukan angka halaman) mengisi slot KPI; chip pill gudang
          diganti select di DataListToolbar, pola yang sama dengan
          halaman Produk (GDG-05 / POLA-06). */}
      <DataList density="compact"
        kpis={
          <SummaryStrip
            items={[
              ...(canSeeCost
                ? [{ label: "Valuasi stok", value: formatIDR(data.valuation.totalValue), hint: "Qty × HPP rata-rata" }]
                : []),
              { label: "Potensi jual", value: formatIDR(data.valuation.totalPotential), hint: "Pada harga jual" },
              { label: "Total unit", value: formatQty(data.valuation.totalQty), hint: `${formatNumber(data.valuation.total)} SKU` },
              {
                label: "Stok menipis",
                value: formatNumber(data.valuation.lowStockCount),
                hint: "Di bawah minimum",
                tone: data.valuation.lowStockCount ? ("red" as const) : ("green" as const),
              },
            ]}
          />
        }
        toolbar={
          /* A-22 K1 (UX-01): warehouse TIDAK diteruskan sebagai
             hidden — ia sudah menjadi <NativeSelect> anak di bawah. */
          <DataListToolbar
            action="/app/gudang/nilai"
            q={params.q}
            placeholder="Cari nama produk, SKU, atau kategori…"
            resetHref={params.q || params.warehouse ? "/app/gudang/nilai" : undefined}
          >
            <NativeSelect
              name="warehouse"
              defaultValue={params.warehouse ?? ""}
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
        isEmpty={visibleItems.length === 0}
        empty={
          <EmptyState
            title="Produk tidak ditemukan"
            description="Ubah kata kunci pencarian atau pilihan gudang."
            icon={<Boxes className="size-5" />}
          />
        }
        pagination={
          <Pagination
            page={data.valuation.page}
            pageSize={data.valuation.pageSize}
            total={data.valuation.total}
            basePath="/app/gudang/nilai"
            params={{ warehouse: params.warehouse, q: params.q }}
          />
        }
      >
        <div className="divide-y divide-border/70 lg:hidden">
          {visibleItems.map((row) => (
            <div key={row.productId} className="space-y-1.5 p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <Link href={`/app/gudang/produk/${row.productId}`} className="block truncate text-[13px] font-semibold hover:underline">
                    {row.name}
                  </Link>
                  <p className="num text-[11px] text-muted-foreground">{row.sku} · {row.category}</p>
                </div>
                <span className={`num shrink-0 text-[13px] font-semibold ${d(row.qty).lte(row.minStock) ? "text-destructive" : ""}`}>
                  {formatQty(row.qty)} {row.unit}
                </span>
              </div>
              <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                {canSeeCost ? <span className="num">Nilai {formatIDR(row.value)}</span> : null}
                <span className="num">Potensi {formatIDR(row.potential)}</span>
              </div>
            </div>
          ))}
        </div>
        <TableScroll label="Tabel nilai persediaan" className="hidden lg:block">
          <table className="data-table">
            <thead>
              <tr>
                <th>Produk</th>
                <th>Kategori</th>
                <th>Satuan</th>
                <th className="text-right">Stok</th>
                {canSeeCost ? <th className="text-right">HPP</th> : null}
                {canSeeCost ? <th className="text-right">Nilai</th> : null}
                <th className="text-right">Potensi</th>
              </tr>
            </thead>
            <tbody>
              {visibleItems.map((row) => (
                <tr key={row.productId}>
                  <td>
                    <Link href={`/app/gudang/produk/${row.productId}`} className="text-[12px] font-medium hover:underline">
                      {row.name}
                    </Link>
                    <p className="num text-xs text-muted-foreground">{row.sku}</p>
                  </td>
                  <td className="text-[11px]">{row.category}</td>
                  <td className="text-[11px]">{row.unit}</td>
                  <td className={`num text-right ${d(row.qty).lte(row.minStock) ? "text-destructive" : ""}`}>
                    {formatQty(row.qty)}
                    {showBreakdown
                      ? (() => {
                          const label = packagingBreakdownLabel(
                            row.qty,
                            (data.packagings.get(row.productId) ?? []).filter((pack) => pack.isActive),
                            row.unit ?? "Pcs",
                          );
                          return label ? (
                            <span className="block text-xs font-normal text-muted-foreground">{label}</span>
                          ) : null;
                        })()
                      : null}
                  </td>
                  {canSeeCost ? <td className="num text-right text-[11px]">{formatIDR(row.cost)}</td> : null}
                  {canSeeCost ? <td className="num text-right font-medium">{formatIDR(row.value)}</td> : null}
                  <td className="num text-right text-[11px] text-muted-foreground">{formatIDR(row.potential)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      </DataList>
    </div>
  );
}
