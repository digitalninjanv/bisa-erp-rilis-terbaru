"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/blocks/confirm-dialog";
import { RowMenu } from "@/components/blocks/row-menu";
import type { ActionResult } from "@/lib/errors";

/**
 * Shared void/cancel button (or row menu) with reason confirmation dialog.
 */
export function VoidActionButton({
  id,
  number,
  disabled,
  asMenu = false,
  noun,
  blockedReason,
  successMessage,
  onVoid,
}: {
  id: string;
  number: string;
  disabled?: boolean;
  asMenu?: boolean;
  noun: string;
  blockedReason: string;
  successMessage: string;
  onVoid: (input: { id: string; reason: string }) => Promise<ActionResult<unknown>>;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  async function remove(reason: string) {
    setBusy(true);
    const result = await onVoid({ id, reason });
    setBusy(false);
    setOpen(false);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    toast.success(successMessage);
    router.refresh();
  }

  return (
    <>
      {asMenu ? (
        <RowMenu
          label={`Aksi untuk ${noun} ${number}`}
          items={[
            {
              key: "void",
              label: `Batalkan ${noun}`,
              danger: true,
              disabled: busy || disabled,
              note: disabled ? blockedReason : undefined,
            },
          ]}
          onAction={(key) => {
            if (key === "void") setOpen(true);
          }}
        />
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          disabled={busy || disabled}
          title={disabled ? `${noun[0].toUpperCase()}${noun.slice(1)} yang ${blockedReason.toLowerCase()}` : undefined}
          className="inline-flex h-8 items-center rounded border border-border px-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:opacity-40"
        >
          {busy ? "…" : "Batalkan"}
        </button>
      )}
      <ConfirmDialog
        open={open}
        title={`Batalkan ${noun} ${number}?`}
        description="Jurnal pembalik akan dibuat. Dokumen tetap tersimpan berstatus Dibatalkan."
        confirmLabel={`Batalkan ${noun}`}
        danger
        busy={busy}
        reason={{ label: "Alasan pembatalan", initialValue: "Salah input", minLength: 3 }}
        onConfirm={(reason) => void remove(reason)}
        onCancel={() => setOpen(false)}
      />
    </>
  );
}
