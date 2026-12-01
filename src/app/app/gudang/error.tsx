"use client";

import { ErrorState } from "@/components/blocks/error-state";

export default function GudangError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <ErrorState
      error={error}
      reset={reset}
      backHref="/app/gudang"
      backLabel="Kembali ke gudang"
    />
  );
}
