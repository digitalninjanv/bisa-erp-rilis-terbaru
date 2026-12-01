"use client";

import { ErrorState } from "@/components/blocks/error-state";

export default function PosError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <ErrorState error={error} reset={reset} backHref="/app/pos" backLabel="Kembali ke POS" />
  );
}
