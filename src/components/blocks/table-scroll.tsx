import { cn } from "@/lib/utils";

/**
 * UX-03 (audit 2026-11-30): region gulir tabel yang dapat dijangkau
 * keyboard. Setiap tabel lebar harus dibungkus komponen ini agar
 * pengguna keyboard/switch dapat memfokuskan region dan menggulir
 * dengan ArrowLeft/ArrowRight (WCAG 2.1.1).
 *
 * Kontrak:
 * - `tabIndex=0` + `role="region"` + `aria-label` wajib;
 * - cincin fokus terlihat agar pengguna tahu region sedang aktif;
 * - scrollbar tipis tetap terlihat (kelas `data-table-scroll`).
 */
export function TableScroll({
  label,
  children,
  className,
  maxHeight,
}: {
  /** Nama region untuk pembaca layar, mis. "Tabel pesanan pembelian". */
  label: string;
  children: React.ReactNode;
  className?: string;
  maxHeight?: string | number;
}) {
  return (
    <div
      className={cn(
        "data-table-scroll relative w-full overflow-x-auto contain-paint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
        className,
      )}
      tabIndex={0}
      role="region"
      aria-label={label}
      style={maxHeight ? { maxHeight, overflowY: "auto" } : undefined}
    >
      {children}
    </div>
  );
}
