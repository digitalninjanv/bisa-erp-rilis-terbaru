"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ColumnDef } from "@tanstack/react-table";
import { PackageCheck } from "lucide-react";
import { toast } from "sonner";
import { createOrdersFromRecommendationsAction } from "@/server/actions/purchasing";
import { formatIDR, formatQty } from "@/lib/money";
import { Button } from "@/components/ui/button";
import { DataTableColumnHeader, ErpDataTable } from "@/components/blocks/data-table";
import { EmptyState } from "@/components/blocks/empty-state";

export type RecommendationRow = {
  productId: string;
  sku: string;
  name: string;
  totalStock: string;
  onOrderQty: string;
  minStock: string;
  suggestedQty: string;
  suggestedPackaging: string | null;
  costPrice: string | null;
  supplierId: string | null;
  supplierName: string | null;
};

type CreatedOrder = { id: string; number: string; supplierName: string | null };
type SkippedRow = { productId: string; sku: string; name: string };

export function PurchaseRecommendations({
  rows,
  canSeeCost,
}: {
  rows: RecommendationRow[];
  canSeeCost: boolean;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(rows.filter((row) => row.supplierId).map((row) => row.productId)),
  );
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<CreatedOrder[] | null>(null);
  const [skipped, setSkipped] = useState<SkippedRow[]>([]);
  const [noLongerLow, setNoLongerLow] = useState<SkippedRow[]>([]);

  function toggle(productId: string, checked: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(productId);
      else next.delete(productId);
      return next;
    });
  }

  function toggleAll(checked: boolean) {
    setSelected(checked ? new Set(rows.map((row) => row.productId)) : new Set());
  }

  async function createOrders() {
    if (selected.size === 0) {
      toast.error("Pilih minimal satu produk.");
      return;
    }
    setBusy(true);
    const result = await createOrdersFromRecommendationsAction({
      productIds: [...selected],
    });
    setBusy(false);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    setCreated(result.data.orders);
    setSkipped(result.data.skipped);
    setNoLongerLow(result.data.noLongerLow);
    if (result.data.orders.length > 0) {
      toast.success(`${result.data.orders.length} PO draft dibuat dari rekomendasi.`);
    }
    if (result.data.skipped.length > 0) {
      toast.warning(
        `${result.data.skipped.length} produk belum memiliki pemasok utama sehingga belum dibuatkan PO.`,
      );
    }
    if (result.data.noLongerLow.length > 0) {
      toast.info(
        `${result.data.noLongerLow.length} produk tidak lagi menipis sehingga tidak dibuatkan PO.`,
      );
    }
    router.refresh();
  }

  const columns = useMemo<ColumnDef<RecommendationRow>[]>(() => {
    const base: ColumnDef<RecommendationRow>[] = [
      {
        id: "select",
        enableSorting: false,
        enableHiding: false,
        size: 36,
        header: () => (
          <input
            type="checkbox"
            aria-label="Pilih semua"
            checked={rows.length > 0 && selected.size === rows.length}
            onChange={(event) => toggleAll(event.target.checked)}
          />
        ),
        cell: ({ row }) => (
          <input
            type="checkbox"
            aria-label={`Pilih ${row.original.name}`}
            checked={selected.has(row.original.productId)}
            onChange={(event) => toggle(row.original.productId, event.target.checked)}
          />
        ),
      },
      {
        accessorKey: "name",
        header: ({ column }) => <DataTableColumnHeader column={column} title="Produk" />,
        cell: ({ row }) => (
          <div>
            <p className="font-medium">{row.original.name}</p>
            <p className="num text-xs text-muted-foreground">{row.original.sku}</p>
          </div>
        ),
      },
      {
        accessorKey: "totalStock",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title="Stok total" className="w-full justify-end" />
        ),
        cell: ({ row }) => <div className="num text-right">{formatQty(row.original.totalStock)}</div>,
      },
      {
        accessorKey: "onOrderQty",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title="Dalam PO" className="w-full justify-end" />
        ),
        cell: ({ row }) => (
          <div className="num text-right text-muted-foreground">
            {Number(row.original.onOrderQty) > 0 ? formatQty(row.original.onOrderQty) : "—"}
          </div>
        ),
      },
      {
        accessorKey: "minStock",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title="Stok minimum" className="w-full justify-end" />
        ),
        cell: ({ row }) => <div className="num text-right text-muted-foreground">{formatQty(row.original.minStock)}</div>,
      },
      {
        accessorKey: "suggestedQty",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title="Saran pesan" className="w-full justify-end" />
        ),
        cell: ({ row }) => (
          <div className="num text-right font-medium">
            {formatQty(row.original.suggestedQty)}
            {row.original.suggestedPackaging ? (
              <span className="block text-xs font-normal text-muted-foreground">
                {row.original.suggestedPackaging}
              </span>
            ) : null}
          </div>
        ),
      },
    ];

    if (canSeeCost) {
      base.push({
        accessorKey: "costPrice",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title="Harga pokok" className="w-full justify-end" />
        ),
        cell: ({ row }) => (
          <div className="num text-right text-muted-foreground">
            {row.original.costPrice === null ? "—" : formatIDR(row.original.costPrice)}
          </div>
        ),
      });
    }

    base.push({
      accessorKey: "supplierName",
      header: ({ column }) => <DataTableColumnHeader column={column} title="Pemasok utama" />,
      cell: ({ row }) =>
        row.original.supplierName ?? (
          <span className="text-destructive">Belum ada — tetapkan di data produk</span>
        ),
    });

    return base;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, selected, canSeeCost]);

  if (rows.length === 0) {
    return (
      <EmptyState
        size="compact"
        title="Tidak ada produk yang menipis saat ini"
        description="Semua stok berada di atas stok minimumnya. Rekomendasi pembelian akan muncul di sini begitu ada produk yang mencapai atau turun di bawah stok minimumnya."
        icon={<PackageCheck className="size-4" />}
      />
    );
  }

  return (
    <div className="space-y-3">
      <ErpDataTable
        data={rows}
        columns={columns}
        searchPlaceholder="Cari produk atau pemasok…"
        ariaLabel="Rekomendasi pembelian"
        paginate
        pageSize={40}
        columnLabels={{
          name: "Produk",
          totalStock: "Stok total",
          onOrderQty: "Dalam PO",
          minStock: "Stok minimum",
          suggestedQty: "Saran pesan",
          costPrice: "Harga pokok",
          supplierName: "Pemasok utama",
        }}
        toolbarActions={
          <Button
            type="button"
            size="sm"
            onClick={createOrders}
            disabled={busy || selected.size === 0}
          >
            {busy ? "Membuat PO…" : `Buat PO dari rekomendasi (${selected.size})`}
          </Button>
        }
        mobileCard={(row) => (
          <div className="space-y-1.5 p-3 text-[13px]">
            <div className="flex items-start justify-between gap-2">
              <label className="flex items-center gap-2 font-medium">
                <input
                  type="checkbox"
                  checked={selected.has(row.productId)}
                  onChange={(e) => toggle(row.productId, e.target.checked)}
                />
                <span>{row.name}</span>
              </label>
              <span className="num font-semibold">Pesan {formatQty(row.suggestedQty)}</span>
            </div>
            <div className="flex justify-between text-xs text-muted-foreground">
              <span className="num">SKU: {row.sku}</span>
              <span>Stok: {formatQty(row.totalStock)} / Min: {formatQty(row.minStock)}</span>
            </div>
          </div>
        )}
      />

      <p className="text-xs text-muted-foreground">
        Saran pesan mengisi stok sampai <strong>2× stok minimum</strong> (target = 2 × minimum − (stok saat ini + sisa PO terbuka)). PO dibuat sebagai <strong>draft</strong>, satu PO per pemasok utama.
      </p>

      {created !== null ? (
        <div className="rounded-lg border border-border bg-card px-4 py-3">
          <h3 className="text-xs font-semibold">Hasil pembuatan PO</h3>
          {created.length > 0 ? (
            <ul className="mt-2 space-y-1 text-xs">
              {created.map((order) => (
                <li key={order.id}>
                  <Link href={`/app/gudang/pembelian/${order.id}`} className="num font-medium text-primary hover:underline">
                    {order.number}
                  </Link>{" "}
                  — draft untuk {order.supplierName ?? "pemasok"}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-xs text-muted-foreground">Tidak ada PO yang dibuat dari pilihan ini.</p>
          )}
          {skipped.length > 0 ? (
            <div className="mt-3">
              <p className="text-xs font-medium">Belum dibuatkan PO — belum ada pemasok utama:</p>
              <ul className="mt-1 list-disc pl-5 text-xs text-muted-foreground">
                {skipped.map((row) => (
                  <li key={row.productId}>
                    {row.name} <span className="num">({row.sku})</span> — tetapkan pemasok utama di data produk, lalu buat PO secara manual.
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {noLongerLow.length > 0 ? (
            <div className="mt-3">
              <p className="text-xs font-medium">Tidak dibuatkan PO — stok sudah pulih:</p>
              <ul className="mt-1 list-disc pl-5 text-xs text-muted-foreground">
                {noLongerLow.map((row) => (
                  <li key={row.productId}>
                    {row.name} <span className="num">({row.sku})</span> — stok produk ini sudah di atas stok minimum saat PO dibuat.
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
