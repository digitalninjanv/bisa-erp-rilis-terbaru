"use client";

import { ErrorState } from "@/components/blocks/error-state";

/**
 * UX-16 (audit 2026-11-30): halaman error segmen /app kini memakai
 * `reset` dari Next lewat tombol "Coba lagi", dengan "Kembali" sebagai
 * jalan aman ke beranda. Sebelumnya teks menyuruh mencoba lagi tanpa
 * tombol retry.
 */
export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <ErrorState error={error} reset={reset} backHref="/app" backLabel="Kembali" />;
}
