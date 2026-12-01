import type { importJobs } from "@/db/schema";

/** Tipe bersama fase commit impor — dipisah agar product-import tidak
 * mengimpor balik commit-phases (siklus tipe). */
export type JobRow = typeof importJobs.$inferSelect;

export type CommitData = {
  jobId: string;
  mapping: Record<string, string | undefined>;
  limit: number;
  updateExisting: boolean;
  importStock: boolean;
  /** GUD-23: "add" menambah delta; "set" menyetel on-hand ke qty impor. */
  stockMode?: "add" | "set";
  warehouseId?: string;
  /** Tanggal cut-off untuk stok awal produk & impor stok awal. */
  date?: string;
  allowZeroCost?: boolean;
  selectedRows?: number[];
};

export type CommitResult = {
  processed: number;
  remaining: number;
  done: boolean;
  imported: number;
  skipped: number;
  failed: number;
  stockValue?: number;
};
