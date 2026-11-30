import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Kontrak navigasi POS: setiap halaman di luar terminal memberi jalan
 * pulang yang eksplisit. Browser back tidak cukup untuk terminal kiosk,
 * fullscreen, atau pengguna yang mendarat dari bookmark.
 */
export function PosBackLink({
  href = "/app/pos",
  label = "Kembali ke kasir",
  className,
}: {
  href?: string;
  label?: string;
  className?: string;
}) {
  return (
    <Link
      href={href}
      className={cn(
        "no-print mb-3 inline-flex min-h-11 items-center gap-1.5 rounded-md px-2 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:min-h-8 lg:px-0",
        className,
      )}
    >
      <ArrowLeft className="size-3.5" aria-hidden="true" />
      {label}
    </Link>
  );
}
