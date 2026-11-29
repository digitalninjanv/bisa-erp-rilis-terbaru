import Link from "next/link";
import { and, eq, sql } from "drizzle-orm";
import { withCompanyReadOnly } from "@/db/tenant";
import { products } from "@/db/schema";
import { listBatches } from "@/server/batches";
import {
  getSettings,
  listDocumentHistory,
  listPackagingsForProducts,
  listWarehouses,
  pickDefaultWarehouseId,
} from "@/server/catalog";
import { requirePermissionPage } from "@/lib/session";
import { parsePageParam } from "@/lib/pagination";
import { can } from "@/lib/permissions";
import { canSeeInventoryCost } from "@/lib/inventory-cost";
import { resolveAdjustmentReasons } from "@/lib/adjustment-reasons";
import { parseAdjustmentPrefill } from "@/lib/gudang/adjustment-prefill";
import { formatIDR } from "@/lib/money";
import { formatDate, todayISO } from "@/lib/format";
import { PageHeader } from "@/components/blocks/page-header";
import { DataList, DataListToolbar } from "@/components/blocks/data-list";
import { EmptyState } from "@/components/blocks/empty-state";
import { Pagination } from "@/components/blocks/pagination";
import { StatusBadge } from "@/components/blocks/status-badge";
import { GateNotice, viewModeText } from "@/components/blocks/gate-notice";
import { AdjustmentForm, type AdjustmentInitial } from "@/components/gudang/adjustment-form";
import { StockDocumentRowActions } from "@/components/gudang/void-buttons";
import { FilterChips } from "@/components/blocks/search-form";
import {
  AdjustmentApproveButton,
  AdjustmentCancelButton,
  AdjustmentRejectButton,
} from "@/components/gudang/approval-buttons";

export const metadata = { title: "Penyesuaian stok" };
export const dynamic = "force-dynamic";

const PAGE_SIZE = 40;
// GD-P2-2: documents now store their original type, so the adjustment
// family must be listed explicitly or damaged / expired / lost / quarantine
// documents would vanish from this history (their labels below already know
// these types).
const ADJUSTMENT_TYPES = [
  "adjustment",
  "purchase_return",
  "damaged",
  "expired",
  "lost",
  "quarantine",
];

/** Next mengirim string[] untuk query key berulang; ambil nilai pertama
 *  agar URL ?product=a&product=b tidak membuat halaman 500. */
function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function AdjustmentsPage({
  searchParams,
}: {
  searchParams: Promise<{
    page?: string | string[];
    q?: string | string[];
    status?: string | string[];
    product?: string | string[];
    warehouse?: string | string[];
    qty?: string | string[];
    reason?: string | string[];
    batch?: string | string[];
    type?: string | string[];
  }>;
}) {
  const params = await searchParams;
  const pageParam = firstParam(params.page);
  const qParam = firstParam(params.q);
  const statusParam = firstParam(params.status);
  const cleanQuery = new URLSearchParams();
  if (pageParam && pageParam !== "1") cleanQuery.set("page", pageParam);
  if (qParam) cleanQuery.set("q", qParam);
  if (statusParam) cleanQuery.set("status", statusParam);
  const successHref = cleanQuery.size
    ? `/app/gudang/penyesuaian?${cleanQuery.toString()}`
    : "/app/gudang/penyesuaian";
  const ctx = await requirePermissionPage("inventory.view");
  const canSeeCost = canSeeInventoryCost(ctx);
  // Aksi kedaluwarsa: hanya parameter yang lolos validasi bentuk yang
  // diteruskan; kepemilikan produk/gudang diperiksa di dalam transaksi.
  const prefillQuery = parseAdjustmentPrefill({
    product: firstParam(params.product),
    warehouse: firstParam(params.warehouse),
    qty: firstParam(params.qty),
    reason: firstParam(params.reason),
    batch: firstParam(params.batch),
    type: firstParam(params.type),
  });

  const data = await withCompanyReadOnly(ctx.company.id, async (tx) => {
    const [warehouseRows, settings, history] = await Promise.all([
      listWarehouses(tx, ctx.company.id),
      getSettings(tx, ctx.company.id),
      listDocumentHistory(tx, {
        companyId: ctx.company.id,
        types: ADJUSTMENT_TYPES,
        page: parsePageParam(pageParam),
        pageSize: PAGE_SIZE,
        q: qParam,
        status: statusParam,
      }),
    ]);
    const defaultWarehouseId = pickDefaultWarehouseId(
      warehouseRows,
      settings?.defaultWarehouseId,
    );

    let initial: AdjustmentInitial | null = null;
    if (prefillQuery) {
      const [product] = await tx
        .select({
          id: products.id,
          name: products.name,
          sku: products.sku,
          trackBatch: products.trackBatch,
          // Data level-field inventory.cost tidak pernah meninggalkan
          // server bagi pemakai tanpa izin lihat harga pokok.
          costPrice: canSeeCost ? products.costPrice : sql<string | null>`null`,
        })
        .from(products)
        .where(
          and(
            eq(products.companyId, ctx.company.id),
            eq(products.id, prefillQuery.productId),
            eq(products.isActive, true),
          ),
        )
        .limit(1);
      if (product) {
        const warehouseId =
          prefillQuery.warehouseId &&
          warehouseRows.some((row) => row.id === prefillQuery.warehouseId)
            ? prefillQuery.warehouseId
            : undefined;
        const packagingRows =
          (await listPackagingsForProducts(tx, ctx.company.id, [product.id])).get(
            product.id,
          ) ?? [];
        // Batch dari tautan expiry harus benar-benar ada di gudang itu;
        // tanpa baris batch yang cocok, jangan mengklaim batch di catatan.
        const batch =
          warehouseId && prefillQuery.batchNumber
            ? (
                await listBatches(tx, ctx.company.id, product.id, warehouseId)
              ).find(
                (row) =>
                  row.batchNumber === prefillQuery.batchNumber &&
                  Number(row.qty) > 0,
              )
            : undefined;
        initial = {
          productId: product.id,
          ...(warehouseId ? { warehouseId } : {}),
          ...(prefillQuery.qty ? { qty: prefillQuery.qty } : {}),
          ...(prefillQuery.reason ? { reason: prefillQuery.reason } : {}),
          ...(batch && prefillQuery.batchNumber
            ? { batchId: batch.id, batchNumber: prefillQuery.batchNumber }
            : {}),
          type: prefillQuery.type,
          product: {
            name: product.name,
            sku: product.sku,
            unitCost: product.costPrice,
            trackBatch: product.trackBatch,
            packagings: packagingRows
              .filter((row) => row.isActive)
              .map((row) => ({
                id: row.id,
                name: row.name,
                isi: row.isi,
                buyPrice: canSeeCost ? row.buyPrice : null,
                salePrice: row.salePrice,
                barcode: row.barcode,
                isDefaultPurchase: row.isDefaultPurchase,
                isDefaultSale: row.isDefaultSale,
              })),
          },
        };
      }
    }

    return {
      warehouseRows,
      docs: history.rows,
      history,
      defaultWarehouseId,
      approvalThreshold: settings?.adjustmentApprovalThreshold ?? null,
      adjustmentReasons: resolveAdjustmentReasons(settings?.adjustmentReasons),
      initial,
    };
  });

  return (
    <div>
      <PageHeader
        eyebrow="Gudang"
        title="Penyesuaian & barang keluar"
        description="Catat barang rusak, kedaluwarsa, hilang, dan karantina dengan alasan serta dokumen. Retur ke pemasok dicatat dari menu Retur Pembelian."
      />

      {/* FIX-GDG Tahap 3 (GDG3-10): perusahaan warisan yang ambangnya
          masih kosong tidak diubah diam-diam oleh migrasi — peringatan
          ini adalah pengingat sadarnya sampai pemilik mengisi ambang
          (atau membiarkannya nonaktif dengan mengetahui risikonya). */}
      {data.approvalThreshold === null && can(ctx, "inventory.manage") ? (
        <div className="mt-3 rounded-md border border-tone-amber/40 bg-tone-amber-soft px-3 py-2 text-[11px] leading-5 text-tone-amber">
          <span className="font-semibold">Persetujuan penyesuaian stok NONAKTIF.</span>{" "}
          Perusahaan ini belum memiliki ambang persetujuan, sehingga penyesuaian stok bernilai
          berapa pun — termasuk penghapusan barang rusak/hilang — langsung terposting oleh
          pembuatnya tanpa pemeriksaan pengguna kedua. Perusahaan baru otomatis berambang
          Rp1.000.000; perusahaan lama tidak diubah tanpa keputusan pemilik.{" "}
          {can(ctx, "settings.manage") ? (
            <Link href="/app/pengaturan" className="font-medium underline">
              Atur ambang persetujuan di Pengaturan
            </Link>
          ) : (
            "Minta pemilik/admin mengaktifkan ambang persetujuan di Pengaturan."
          )}
        </div>
      ) : null}

      {can(ctx, "inventory.manage") && data.warehouseRows.length > 0 ? (
        <AdjustmentForm
          key={
            data.initial
              ? `${data.initial.productId}:${data.initial.warehouseId ?? ""}:${data.initial.qty ?? ""}:${data.initial.type}:${data.initial.reason ?? ""}:${data.initial.batchNumber ?? ""}`
              : "new"
          }
          warehouses={data.warehouseRows}
          defaultWarehouseId={data.defaultWarehouseId}
          today={todayISO()}
          approvalThreshold={data.approvalThreshold}
          reasons={data.adjustmentReasons}
          initial={data.initial ?? undefined}
          successHref={successHref}
        />
      ) : can(ctx, "inventory.manage") ? (
        <GateNotice>
          {can(ctx, "settings.manage")
            ? "Tambahkan gudang terlebih dahulu di menu Pengaturan."
            : "Belum ada gudang terdaftar. Gudang diatur oleh pemilik/admin di menu Pengaturan."}
        </GateNotice>
      ) : (
        <GateNotice>{viewModeText("penyesuaian stok")}</GateNotice>
      )}

      {/* A-25 U3: riwayat penyesuaian memakai DataList bersama — bar
          pencarian terpisah di atas kartu dan kepala kartu "Riwayat
          penyesuaian" digabung ke DataListToolbar di dalam bingkai.
          GDG-07: teks keadaan kosong dibetulkan — sebelumnya salah
          menyebut "retur pembelian" (sisa salin-tempel). Tombol aksi
          baris (batalkan/setujui/tolak) tetap komponen bersama
          void-buttons/approval-buttons apa adanya. Bentuk pengambilan
          data tidak berubah (ARS1-01). */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <FilterChips
          options={[
            { label: "Semua", value: "" },
            { label: "Menunggu persetujuan", value: "pending" },
            { label: "Terposting", value: "posted" },
            { label: "Ditolak", value: "rejected" },
            { label: "Dibatalkan", value: "void" },
          ]}
          value={statusParam ?? ""}
          basePath="/app/gudang/penyesuaian"
          param="status"
          q={qParam}
        />
        {statusParam === "pending" ? (
          <p className="text-[11px] text-muted-foreground">
            Menunggu pemeriksa kedua — setujui atau tolak dari kolom aksi.
          </p>
        ) : null}
      </div>
      <div className="mt-3">
        <DataList
          toolbar={
            <DataListToolbar
              action="/app/gudang/penyesuaian"
              q={qParam}
              placeholder="Cari nomor dokumen atau catatan…"
              resetHref={
                qParam || statusParam ? "/app/gudang/penyesuaian" : undefined
              }
            />
          }
          isEmpty={data.docs.length === 0}
          empty={
            <EmptyState
              title="Belum ada penyesuaian"
              description="Dokumen penyesuaian stok — barang rusak, kedaluwarsa, hilang, dan karantina — akan tampil di sini."
            />
          }
          pagination={
            <Pagination
              page={data.history.page}
              pageSize={data.history.pageSize}
              total={data.history.total}
              basePath="/app/gudang/penyesuaian"
              params={{ q: qParam, status: statusParam }}
            />
          }
        >
          {/* A-24 T3 (SIS-08): mode kartu di bawah lg, pola A-22. */}
          <div className="hidden overflow-x-auto lg:block">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Nomor</th>
                  <th>Tanggal</th>
                  <th>Jenis</th>
                  <th>Gudang</th>
                  <th>Alasan</th>
                  <th className="text-right">Item</th>
                  {canSeeCost ? <th className="text-right">Nilai</th> : null}
                  <th>Status</th>
                  <th className="text-right">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {data.docs.map((row) => (
                  <tr key={row.id}>
                    <td className="num font-medium">
                      <Link href={`/app/gudang/dokumen/${row.id}`} className="text-primary hover:underline">
                        {row.number}
                      </Link>
                    </td>
                    <td className="num text-[12px] text-muted-foreground">{formatDate(row.date)}</td>
                    <td className="text-[12px]">{typeLabel(row.type)}</td>
                    <td className="text-[11px]">{row.warehouseName ?? "—"}</td>
                    <td className="max-w-[260px] truncate text-[12px] text-muted-foreground">
                      {row.reason}
                      {row.supplierName ? ` · ${row.supplierName}` : ""}
                      {row.refundMethod ? ` · ${refundLabel(row.refundMethod)}` : ""}
                      {row.status === "rejected" && row.rejectionReason
                        ? ` · Ditolak: ${row.rejectionReason}`
                        : ""}
                    </td>
                    <td className="num text-right text-[11px]">{Number(row.itemCount)}</td>
                    {canSeeCost ? <td className="num text-right font-medium">{formatIDR(row.total)}</td> : null}
                    <td>
                      {row.status === "void" ? (
                        <StatusBadge status="void" label="Dibatalkan" />
                      ) : (
                        <StatusBadge status={row.status} />
                      )}
                    </td>
                    <td>
                      {row.status === "posted" && can(ctx, "inventory.manage") ? (
                        <StockDocumentRowActions id={row.id} number={row.number} />
                      ) : row.status === "pending" && can(ctx, "inventory.manage") ? (
                        row.createdBy === ctx.user.id ? (
                          <AdjustmentCancelButton id={row.id} number={row.number} />
                        ) : (
                          <div className="flex gap-1">
                            <AdjustmentApproveButton id={row.id} number={row.number} />
                            <AdjustmentRejectButton id={row.id} number={row.number} />
                          </div>
                        )
                      ) : (
                        <span className="text-[11px] text-muted-foreground">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="divide-y divide-border/70 lg:hidden">
            {data.docs.map((row) => (
              <div key={row.id} className="px-4 py-3">
                <div className="flex items-baseline justify-between gap-2">
                  <Link href={`/app/gudang/dokumen/${row.id}`} className="num text-[12px] font-medium text-primary hover:underline">
                    {row.number}
                  </Link>
                  {canSeeCost ? <span className="num text-[12px] font-semibold">{formatIDR(row.total)}</span> : null}
                </div>
                <p className="mt-0.5 text-[12px]">
                  {typeLabel(row.type)}
                  <span className="text-muted-foreground"> · {row.warehouseName ?? "—"}</span>
                </p>
                <p className="num mt-0.5 text-[11px] text-muted-foreground">
                  {formatDate(row.date)} · {Number(row.itemCount)} item
                </p>
                {row.reason ? (
                  <p className="mt-0.5 line-clamp-2 text-[11px] leading-4 text-muted-foreground">
                    {row.reason}
                    {row.supplierName ? ` · ${row.supplierName}` : ""}
                  </p>
                ) : null}
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  {row.status === "void" ? (
                    <StatusBadge status="void" label="Dibatalkan" />
                  ) : (
                    <StatusBadge status={row.status} />
                  )}
                  <span className="ml-auto">
                    {row.status === "posted" && can(ctx, "inventory.manage") ? (
                      <StockDocumentRowActions id={row.id} number={row.number} />
                    ) : row.status === "pending" && can(ctx, "inventory.manage") ? (
                      row.createdBy === ctx.user.id ? (
                        <AdjustmentCancelButton id={row.id} number={row.number} />
                      ) : (
                        <span className="flex gap-1">
                          <AdjustmentApproveButton id={row.id} number={row.number} />
                          <AdjustmentRejectButton id={row.id} number={row.number} />
                        </span>
                      )
                    ) : null}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </DataList>
      </div>
    </div>
  );
}

function typeLabel(type: string) {
  return (
    {
      adjustment: "Penyesuaian",
      purchase_return: "Retur pembelian",
      damaged: "Barang rusak",
      expired: "Kedaluwarsa",
      lost: "Hilang",
      quarantine: "Karantina",
    }[type] ?? type
  );
}

function refundLabel(value: string) {
  return (
    {
      cash: "Tunai",
      credit_note: "Nota kredit",
      replacement: "Penggantian",
      deduction: "Potong utang",
    }[value] ?? value
  );
}
