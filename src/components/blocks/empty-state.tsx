import Link from "next/link";
import { RotateCcw } from "lucide-react";
import { cn } from "@/lib/utils";

export function EmptyState({
  title,
  description,
  action,
  icon,
  className,
  size = "full",
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
  icon?: React.ReactNode;
  className?: string;
  /**
   * A-25 U2 — EmptyState v2 (ARAH-DESAIN-A25 §3.11, menutup
   * AUDIT-UI-A25 POLA-08): `full` adalah tampilan lama persis untuk
   * keadaan kosong satu halaman/daftar (pemanggil lama tidak
   * berubah). `compact` untuk panel, grafik, dan seksi di dalam
   * halaman berisi: bingkai dashed setinggi tetap ±120px, teks
   * 12px, tanpa ikon raksasa — kosong terbaca sebagai keadaan
   * normal, bukan kegagalan render.
   */
  size?: "full" | "compact";
}) {
  if (size === "compact") {
    return (
      <div
        className={cn(
          "flex min-h-[120px] flex-col items-center justify-center rounded-lg border border-dashed border-border px-4 py-4 text-center",
          className,
        )}
      >
        {icon ? <div className="mb-1.5 text-muted-foreground">{icon}</div> : null}
        <p className="text-[12px] font-medium text-muted-foreground">{title}</p>
        {description ? (
          <p className="mt-0.5 max-w-sm text-[12px] leading-5 text-muted-foreground">{description}</p>
        ) : null}
        {action ? <div className="mt-2.5">{action}</div> : null}
      </div>
    );
  }
  return (
    <div className={cn("flex flex-col items-center justify-center px-6 py-12 text-center", className)}>
      {icon ? (
        <div className="mb-3 grid size-10 place-items-center rounded-full bg-muted text-muted-foreground">
          {icon}
        </div>
      ) : null}
      <p className="text-[13px] font-medium">{title}</p>
      {description ? (
        <p className="mt-1 max-w-sm text-[12px] leading-5 text-muted-foreground">{description}</p>
      ) : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

/**
 * UX-18 (audit 2026-11-30): keadaan kosong daftar berfilter harus
 * membedakan "belum ada data" dari "tidak ada yang cocok". Saat filter
 * aktif, pesan menyebut filter dan menyediakan tombol "Atur ulang
 * filter"; saat tidak ada filter, pesan asli halaman dipertahankan.
 */
export function FilteredEmptyState({
  hasFilters,
  resetHref,
  resetLabel = "Atur ulang filter",
  emptyTitle,
  emptyDescription,
  emptyAction,
  filteredTitle = "Tidak ada hasil yang cocok",
  filteredDescription = "Tidak ada data yang cocok dengan kata kunci atau filter aktif. Atur ulang filter untuk melihat semua data.",
  icon,
  size = "full",
}: {
  hasFilters: boolean;
  resetHref: string;
  resetLabel?: string;
  emptyTitle: string;
  emptyDescription?: string;
  emptyAction?: React.ReactNode;
  filteredTitle?: string;
  filteredDescription?: string;
  icon?: React.ReactNode;
  size?: "full" | "compact";
}) {
  if (!hasFilters) {
    return (
      <EmptyState
        title={emptyTitle}
        description={emptyDescription}
        action={emptyAction}
        icon={icon}
        size={size}
      />
    );
  }
  return (
    <EmptyState
      title={filteredTitle}
      description={filteredDescription}
      icon={icon}
      size={size}
      action={
        <Link
          href={resetHref}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-[12px] font-medium transition-colors hover:bg-muted"
        >
          <RotateCcw className="size-3.5" /> {resetLabel}
        </Link>
      }
    />
  );
}

export function Money({
  value,
  className,
  symbol = true,
}: {
  value: string | number | null | undefined;
  className?: string;
  symbol?: boolean;
}) {
  const formatted = new Intl.NumberFormat("id-ID", {
    style: symbol ? "currency" : "decimal",
    currency: "IDR",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(Number(value ?? 0));
  return <span className={cn("num whitespace-nowrap", className)}>{formatted}</span>;
}
