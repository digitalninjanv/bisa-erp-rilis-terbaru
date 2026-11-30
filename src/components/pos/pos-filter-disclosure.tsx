"use client";

import { useState, type ReactNode } from "react";
import { SlidersHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Filter task surface POS: di ponsel filter dilipat agar daftar
 * transaksi muncul di atas fold; di desktop kontrol tetap terbuka.
 * Satu salinan input — tidak ada form ganda yang mengirim parameter
 * dua kali.
 */
export function PosFilterDisclosure({
  children,
  active = false,
  label = "Filter & tanggal",
}: {
  children: ReactNode;
  active?: boolean;
  label?: string;
}) {
  // Filter yang aktif (mis. hasil back/daftar bertaut) langsung terbuka.
  // Pemanggil memberi `key` dari nilai filter agar perubahan filter
  // menginisialisasi ulang state ini tanpa setState di dalam effect.
  const [open, setOpen] = useState(active);
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="flex min-h-11 w-full items-center justify-between gap-2 rounded-md border border-border bg-card px-3 text-[12px] font-medium lg:hidden"
      >
        <span className="inline-flex items-center gap-2">
          <SlidersHorizontal className="size-3.5" aria-hidden="true" />
          {label}
        </span>
        <span className={cn("text-[11px]", active ? "text-primary" : "text-muted-foreground")}>
          {active ? "Aktif" : open ? "Tutup" : "Buka"}
        </span>
      </button>
      <div className={cn("mt-2 lg:mt-0 lg:block", open ? "block" : "hidden")}>
        {children}
      </div>
    </div>
  );
}
