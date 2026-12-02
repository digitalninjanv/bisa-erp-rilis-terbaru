"use client";

import { useState, type ReactNode } from "react";
import {
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
  type VisibilityState,
} from "@tanstack/react-table";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { DataTable } from "./data-table";
import { DataTablePagination } from "./data-table-pagination";
import { DataTableToolbar } from "./data-table-toolbar";

export interface ErpDataTableProps<TData, TValue = unknown> {
  data: TData[];
  columns: ColumnDef<TData, TValue>[];
  searchPlaceholder?: string;
  columnLabels?: Record<string, string>;
  filters?: ReactNode;
  toolbarActions?: ReactNode;
  emptyState?: ReactNode;
  density?: "compact" | "normal" | "comfortable";
  paginate?: boolean;
  pageSize?: number;
  ariaLabel?: string;
  mobileCard?: (row: TData) => ReactNode;
}

/**
 * Wrapper TanStack Table terpusat bergaya ERP/Accurate:
 * pencarian global, sorting multi-kolom, visibilitas kolom, dan paginasi
 * bawaan dalam satu permukaan standar tanpa boilerplate berulang.
 */
export function ErpDataTable<TData, TValue = unknown>({
  data,
  columns,
  searchPlaceholder = "Cari data…",
  columnLabels,
  filters,
  toolbarActions,
  emptyState,
  density = "normal",
  paginate = false,
  pageSize = 25,
  ariaLabel = "Tabel data",
  mobileCard,
}: ErpDataTableProps<TData, TValue>) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const [globalFilter, setGlobalFilter] = useState("");
  const [columnVisibility, setColumnVisibility] = useState<VisibilityState>({});

  const table = useReactTable({
    data,
    columns,
    state: {
      sorting,
      globalFilter,
      columnVisibility,
    },
    initialState: paginate ? { pagination: { pageIndex: 0, pageSize } } : undefined,
    onSortingChange: setSorting,
    onGlobalFilterChange: setGlobalFilter,
    onColumnVisibilityChange: setColumnVisibility,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    ...(paginate ? { getPaginationRowModel: getPaginationRowModel() } : {}),
  });

  return (
    <div className="overflow-hidden rounded-lg border border-border bg-card">
      <DataTableToolbar
        table={table}
        columnLabels={columnLabels}
        filters={filters}
        search={
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={globalFilter}
              onChange={(e) => setGlobalFilter(e.target.value)}
              placeholder={searchPlaceholder}
              className="h-8 pl-8 text-[13px]"
              aria-label={searchPlaceholder}
            />
          </div>
        }
      >
        {toolbarActions}
      </DataTableToolbar>

      <DataTable
        table={table}
        density={density}
        emptyState={emptyState}
        ariaLabel={ariaLabel}
        mobileCard={mobileCard}
      />

      {paginate && table.getFilteredRowModel().rows.length > 0 ? (
        <div className="border-t border-border px-3 py-2">
          <DataTablePagination table={table} />
        </div>
      ) : null}
    </div>
  );
}
