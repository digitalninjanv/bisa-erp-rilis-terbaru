"use client";

import { ErrorState } from "@/components/blocks/error-state";

export default function AkuntansiError({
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
      backHref="/app/akuntansi"
      backLabel="Kembali ke akuntansi"
    />
  );
}
