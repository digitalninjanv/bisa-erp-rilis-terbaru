"use client";

import type { ComponentProps, RefObject } from "react";
import Link from "next/link";
import {
  ArrowRight,
  ClipboardList,
  Eraser,
  Eye,
  EyeOff,
  FileSpreadsheet,
  ListPlus,
  Printer,
  Upload,
} from "lucide-react";
import type { OpnameCountRow, OpnameScope } from "@/lib/opname-count";
import { ProductPicker } from "@/components/gudang/product-picker";
import { OpnameCountTable } from "@/components/gudang/opname-count-table";

export type OpnameCountFilter = "all" | "uncounted" | "counted";

type PickedProduct = Parameters<ComponentProps<typeof ProductPicker>["onPick"]>[0];

/**
 * Batch 1 Gudang: badan langkah HITUNG opname (pindai/impor/tabel +
 * navigasi ke tinjau). Diekstrak dari opname-form agar berkas orkestrator
 * tetap di bawah plafon ratchet; perilaku & markup tidak berubah.
 */
export function OpnameCountWorkspace({
  warehouseId,
  rows,
  visibleRows,
  pagedRows,
  showSystem,
  onToggleSystem,
  loadingAll,
  onLoadAll,
  importing,
  fileInputRef,
  onImportCountSheet,
  countFilters,
  countFilter,
  onCountFilterChange,
  countedSoFar,
  progress,
  scope,
  onMarkUncountedZero,
  onChangeCounted,
  onChangeComponent,
  onClearComponents,
  onDelete,
  safeCountPage,
  countPageCount,
  countPageSize,
  onCountPageChange,
  onPick,
  refreshing,
  onReview,
  onClearDraft,
}: {
  warehouseId: string;
  rows: OpnameCountRow[];
  visibleRows: OpnameCountRow[];
  pagedRows: OpnameCountRow[];
  showSystem: boolean;
  onToggleSystem: () => void;
  loadingAll: boolean;
  onLoadAll: () => void;
  importing: boolean;
  fileInputRef: RefObject<HTMLInputElement | null>;
  onImportCountSheet: (file: File) => void | Promise<void>;
  countFilters: { key: OpnameCountFilter; label: string; count: number }[];
  countFilter: OpnameCountFilter;
  onCountFilterChange: (filter: OpnameCountFilter) => void;
  countedSoFar: number;
  progress: number;
  scope: OpnameScope;
  onMarkUncountedZero: () => void;
  onChangeCounted: (productId: string, value: string) => void;
  onChangeComponent: (productId: string, packagingId: string, value: string) => void;
  onClearComponents: (productId: string) => void;
  onDelete: (productId: string) => void;
  safeCountPage: number;
  countPageCount: number;
  countPageSize: number;
  onCountPageChange: (page: number) => void;
  onPick: (product: PickedProduct) => void | Promise<void>;
  refreshing: boolean;
  onReview: () => void;
  onClearDraft: () => void;
}) {
  return (
    <>
      <div className="border-t border-border bg-muted/20 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-[240px] flex-1">
            {/* A-28 UI-5 (UX-B05): kotak pindai autofocus seperti
                Mode Operasi & terminal POS — tugas opname
                digerakkan pindai, petugas tidak perlu klik dulu. */}
            <ProductPicker
              onPick={onPick}
              placeholder="Pindai / cari produk…"
              scanMode
              autoFocus
            />
          </div>
          <div className="grid w-full grid-cols-2 gap-1.5 sm:flex sm:w-auto">
            <button
              type="button"
              onClick={onLoadAll}
              disabled={loadingAll || !warehouseId}
              className="inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-border bg-card px-2 text-[10px] font-medium transition-colors hover:bg-muted disabled:opacity-50 sm:px-3 sm:text-[12px]"
            >
              <ListPlus className="size-3.5" />
              {loadingAll ? "Memuat…" : "Muat semua"}
            </button>
            <Link
              href={`/app/gudang/opname/lembar-hitung?warehouse=${warehouseId}`}
              className="inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-border bg-card px-2 text-[10px] font-medium transition-colors hover:bg-muted sm:px-3 sm:text-[12px]"
            >
              <Printer className="size-3.5" /> Lembar hitung
            </Link>
            <a
              href={`/api/export/opname-sheet?warehouse=${warehouseId}`}
              className="inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-border bg-card px-2 text-[10px] font-medium transition-colors hover:bg-muted sm:px-3 sm:text-[12px]"
            >
              <FileSpreadsheet className="size-3.5" /> Ekspor Excel
            </a>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={importing || !warehouseId}
              className="inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-border bg-card px-2 text-[10px] font-medium transition-colors hover:bg-muted disabled:opacity-50 sm:px-3 sm:text-[12px]"
            >
              <Upload className="size-3.5" /> {importing ? "Membaca…" : "Impor hasil"}
            </button>
            <button
              type="button"
              onClick={onToggleSystem}
              aria-pressed={showSystem}
              title={showSystem ? "Sembunyikan stok sistem" : "Tampilkan stok sistem"}
              className="inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-border bg-card px-2 text-[10px] font-medium transition-colors hover:bg-muted sm:px-3 sm:text-[12px]"
            >
              {showSystem ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
              Stok sistem
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void onImportCountSheet(file);
              }}
            />
          </div>
        </div>

        {rows.length > 0 ? (
          <div className="mt-2.5 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2">
              <div
                className="h-1.5 w-24 overflow-hidden rounded-full bg-border"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={rows.length}
                aria-valuenow={countedSoFar}
                aria-label="Progres hitung opname"
              >
                <div
                  className="h-full rounded-full bg-primary transition-[width]"
                  style={{ width: `${progress}%` }}
                />
              </div>
              <span className="num text-[11px] text-muted-foreground">
                {countedSoFar}/{rows.length} dihitung
              </span>
            </div>
            <div className="flex flex-wrap gap-1">
              {countFilters.map((filter) => (
                <button
                  key={filter.key}
                  type="button"
                  onClick={() => onCountFilterChange(filter.key)}
                  aria-pressed={countFilter === filter.key}
                  className={
                    countFilter === filter.key
                      ? "inline-flex h-7 items-center gap-1 rounded-full bg-foreground px-2.5 text-[11px] font-medium text-background"
                      : "inline-flex h-7 items-center gap-1 rounded-full border border-border bg-card px-2.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  }
                >
                  {filter.label}
                  <span className="num opacity-70">{filter.count}</span>
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {scope === "full" && rows.length > countedSoFar ? (
          <div className="mt-2 flex items-center gap-2 text-[11px] text-muted-foreground">
            <span>{rows.length - countedSoFar} baris belum dihitung.</span>
            <button
              type="button"
              onClick={onMarkUncountedZero}
              className="font-medium text-primary hover:underline"
            >
              Tandai 0
            </button>
          </div>
        ) : null}
      </div>

      <div className="p-4">
        {rows.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border px-4 py-10 text-center">
            <ClipboardList className="mx-auto size-6 text-muted-foreground/60" />
            <p className="mt-2 text-[12px] font-medium">Belum ada produk di lembar hitung</p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              Pindai atau cari produk di atas, atau muat semua produk gudang ini.
            </p>
          </div>
        ) : visibleRows.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border px-4 py-10 text-center">
            <p className="text-[12px] text-muted-foreground">
              Tidak ada produk pada filter ini.{" "}
              <button
                type="button"
                onClick={() => onCountFilterChange("all")}
                className="font-medium text-primary hover:underline"
              >
                Tampilkan semua
              </button>
            </p>
          </div>
        ) : (
          <>
            <OpnameCountTable
              rows={pagedRows}
              showSystem={showSystem}
              onChangeCounted={onChangeCounted}
              onChangeComponent={onChangeComponent}
              onClearComponents={onClearComponents}
              onDelete={onDelete}
            />
            {visibleRows.length > countPageSize ? (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                <p className="num text-[11px] text-muted-foreground">
                  Menampilkan {(safeCountPage - 1) * countPageSize + 1}–
                  {Math.min(safeCountPage * countPageSize, visibleRows.length)} dari{" "}
                  {visibleRows.length} produk
                </p>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onCountPageChange(Math.max(1, safeCountPage - 1))}
                    disabled={safeCountPage <= 1}
                    className="h-8 rounded-md border border-border bg-card px-2.5 text-[11px] font-medium transition-colors hover:bg-muted disabled:opacity-40"
                  >
                    Sebelumnya
                  </button>
                  <span className="num text-[11px] text-muted-foreground">
                    {safeCountPage}/{countPageCount}
                  </span>
                  <button
                    type="button"
                    onClick={() => onCountPageChange(Math.min(countPageCount, safeCountPage + 1))}
                    disabled={safeCountPage >= countPageCount}
                    className="h-8 rounded-md border border-border bg-card px-2.5 text-[11px] font-medium transition-colors hover:bg-muted disabled:opacity-40"
                  >
                    Berikutnya
                  </button>
                </div>
              </div>
            ) : null}
          </>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3">
        <div>
          {rows.length > 0 ? (
            <button
              type="button"
              onClick={onClearDraft}
              className="inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
            >
              <Eraser className="size-3.5" /> Hapus draf
            </button>
          ) : null}
        </div>
        <button
          type="button"
          onClick={onReview}
          disabled={refreshing || rows.length === 0}
          className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-4 text-[12px] font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
        >
          {refreshing ? "Mengambil stok sistem…" : "Tinjau selisih"}
          <ArrowRight className="size-3.5" />
        </button>
      </div>
    </>
  );
}
