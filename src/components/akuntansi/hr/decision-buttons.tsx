"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/blocks/confirm-dialog";
import { useActionRunner } from "@/components/use-action-runner";
import type { ActionResult } from "@/lib/errors";

/**
 * Shared approve/reject buttons with optional note confirmation dialog for HR requests.
 */
export function DecisionButtons({
  id,
  subject,
  noun,
  onDecide,
}: {
  id: string;
  subject: string;
  noun: string;
  onDecide: (input: { id: string; approve: boolean; note?: string }) => Promise<ActionResult<unknown>>;
}) {
  const router = useRouter();
  const { busy, run } = useActionRunner();
  const [decision, setDecision] = useState<"approve" | "reject" | null>(null);

  async function decide(approve: boolean, note: string) {
    const data = await run(onDecide({ id, approve, note: note || undefined }));
    setDecision(null);
    if (data === null) return;
    toast.success(approve ? `${subject} disahkan.` : `${subject} ditolak.`);
    router.refresh();
  }

  return (
    <span className="flex gap-1.5">
      <button
        type="button"
        onClick={() => setDecision("approve")}
        disabled={busy}
        className="h-8 rounded border border-border px-1.5 text-[11px] transition-colors hover:bg-tone-green-soft disabled:opacity-50"
      >
        Sahkan
      </button>
      <button
        type="button"
        onClick={() => setDecision("reject")}
        disabled={busy}
        className="h-8 rounded border border-border px-1.5 text-[11px] transition-colors hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
      >
        Tolak
      </button>
      <ConfirmDialog
        open={decision !== null}
        title={decision === "approve" ? `Sahkan ${noun}?` : `Tolak ${noun}?`}
        confirmLabel={decision === "approve" ? "Sahkan" : "Tolak"}
        danger={decision === "reject"}
        busy={busy}
        reason={{
          label: decision === "approve" ? "Catatan persetujuan (opsional)" : "Alasan penolakan (opsional)",
          minLength: 0,
        }}
        onConfirm={(note) => void decide(decision === "approve", note)}
        onCancel={() => setDecision(null)}
      />
    </span>
  );
}
