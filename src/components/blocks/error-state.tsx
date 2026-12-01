"use client";

import Link from "next/link";
import { ArrowLeft, RotateCcw, ShieldAlert } from "lucide-react";

/**
 * UX-16 (audit 2026-11-30): bingkai halaman error bersama untuk batas
 * route Next. "Coba lagi" memanggil `reset` dari error boundary —
 * bukan tautan dekoratif — dan "Kembali" membawa pengguna ke halaman
 * aman modul. Dipakai `src/app/app/error.tsx` serta error.tsx segmen
 * POS/Gudang/Akuntansi agar bahasa dan aksi konsisten.
 */
export function ErrorState({
  error,
  reset,
  backHref = "/app",
  backLabel = "Kembali",
  title,
  description,
}: {
  error: Error & { digest?: string };
  reset?: () => void;
  backHref?: string;
  backLabel?: string;
  title?: string;
  description?: string;
}) {
  const denied = error.message.includes("Tidak punya akses");
  return (
    <div className="grid min-h-[60vh] place-items-center px-4">
      <div className="w-full max-w-md rounded-xl border border-border bg-card p-6 text-center">
        <span className="mx-auto grid size-11 place-items-center rounded-full bg-[#fbe9e7] text-[#a3362a]">
          <ShieldAlert className="size-5" />
        </span>
        <h1 className="mt-3 text-[16px] font-semibold">
          {title ?? (denied ? "Akses ditolak" : "Terjadi kesalahan")}
        </h1>
        <p className="mt-1 text-[12px] leading-5 text-muted-foreground">
          {description ??
            (denied
              ? error.message
              : "Halaman gagal dimuat. Coba lagi atau hubungi admin jika masalah berlanjut.")}
        </p>
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          {reset ? (
            <button
              type="button"
              onClick={() => reset()}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-[12px] font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <RotateCcw className="size-3.5" /> Coba lagi
            </button>
          ) : null}
          <Link
            href={backHref}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-[12px] font-medium transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ArrowLeft className="size-3.5" /> {backLabel}
          </Link>
        </div>
      </div>
    </div>
  );
}
