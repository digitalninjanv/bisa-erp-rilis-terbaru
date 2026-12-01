"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Trash2, Unlock } from "lucide-react";
import { toast } from "sonner";
import {
  deleteStatementImportAction,
  markStatementImportReconciledAction,
  reopenStatementImportAction,
} from "@/server/actions/bank-reconciliation";
import { ConfirmDialog } from "@/components/blocks/confirm-dialog";

export function ImportStatementActions({
  importId,
  fileName,
  reconciled,
  matchedCount,
  unmatchedCount,
  canReopen = false,
}: {
  importId: string;
  fileName: string;
  reconciled: boolean;
  matchedCount: number;
  unmatchedCount: number;
  /** ACC-06: tombol buka kunci hanya untuk owner; server tetap memeriksa. */
  canReopen?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<"complete" | "delete" | "reopen" | null>(null);

  async function complete() {
    setBusy(true);
    const result = await markStatementImportReconciledAction({ importId });
    setBusy(false);
    setConfirm(null);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    toast.success(`Rekonsiliasi ${fileName} ditandai selesai.`);
    router.refresh();
  }

  async function reopen(reason: string) {
    setBusy(true);
    const result = await reopenStatementImportAction({ importId, reason });
    setBusy(false);
    setConfirm(null);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    toast.success(`Kunci rekonsiliasi ${fileName} dibuka.`);
    router.refresh();
  }

  async function remove() {
    setBusy(true);
    const result = await deleteStatementImportAction({ importId });
    setBusy(false);
    setConfirm(null);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    toast.success(`Berkas impor ${fileName} dihapus.`);
    router.refresh();
  }

  const completeDisabled = busy || reconciled || unmatchedCount > 0;
  const deleteDisabled = busy || reconciled || matchedCount > 0;
  const completeTitle = reconciled
    ? "Sudah ditandai selesai"
    : unmatchedCount > 0
      ? `${unmatchedCount} baris belum tertaut — selesaikan dulu`
      : "Tandai rekonsiliasi berkas ini selesai";
  const deleteTitle = reconciled
    ? "Berkas yang sudah selesai tidak dapat dihapus"
    : matchedCount > 0
      ? `${matchedCount} baris masih tertaut — lepas tautan dulu`
      : "Hapus berkas impor ini";

  return (
    <>
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        <button
          type="button"
          onClick={() => setConfirm("complete")}
          disabled={completeDisabled}
          title={completeTitle}
          className="inline-flex h-8 items-center gap-1 rounded border border-border bg-card px-2 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
        >
          <CheckCircle2 className="size-3" /> Selesai
        </button>
        {reconciled && canReopen ? (
          <button
            type="button"
            onClick={() => setConfirm("reopen")}
            disabled={busy}
            title="Buka kunci rekonsiliasi (khusus owner)"
            className="inline-flex h-8 items-center gap-1 rounded border border-border bg-card px-2 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Unlock className="size-3" /> Buka kunci
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => setConfirm("delete")}
          disabled={deleteDisabled}
          title={deleteTitle}
          className="inline-flex h-8 items-center gap-1 rounded border border-border bg-card px-2 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Trash2 className="size-3" /> Hapus
        </button>
      </div>

      <ConfirmDialog
        open={confirm === "complete"}
        title={`Tandai rekonsiliasi ${fileName} selesai?`}
        description="Semua baris harus sudah tertaut dan saldo buku per tanggal cut-off harus sama dengan saldo akhir rekening koran (toleransi pembulatan 0,005). Setelah selesai, tautan dan jurnal terkunci; hanya owner yang dapat membuka kunci dengan alasan."
        confirmLabel="Tandai selesai"
        busy={busy}
        onConfirm={() => void complete()}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmDialog
        open={confirm === "delete"}
        title={`Hapus berkas impor ${fileName}?`}
        description="Seluruh baris mutasi dari berkas ini ikut dihapus. Tindakan ini tidak mengubah jurnal yang sudah ada."
        confirmLabel="Hapus berkas"
        danger
        busy={busy}
        onConfirm={() => void remove()}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmDialog
        open={confirm === "reopen"}
        title={`Buka kunci rekonsiliasi ${fileName}?`}
        description="Tautan dan jurnal dari berkas ini dapat diubah lagi setelah dikunci. Tindakan owner ini dicatat di audit log."
        confirmLabel="Buka kunci"
        busy={busy}
        reason={{
          label: "Alasan membuka kunci",
          placeholder: "Mis. koreksi tautan mutasi yang salah",
          minLength: 3,
        }}
        onConfirm={(reason) => void reopen(reason)}
        onCancel={() => setConfirm(null)}
      />
    </>
  );
}
