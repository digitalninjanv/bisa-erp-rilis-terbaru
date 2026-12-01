"use client";

import { useState } from "react";
import { Sparkles } from "lucide-react";
import { toast } from "sonner";
import { AiIntakeDialog } from "@/components/ai/ai-intake-dialog";
import type { JournalLineDraft } from "@/lib/journal-form";

export function JournalAiScanButton({
  onApply,
}: {
  onApply: (data: {
    date?: string;
    description: string;
    lines: JournalLineDraft[];
  }) => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-[11px] font-medium hover:bg-muted"
      >
        <Sparkles className="size-3.5 text-primary" /> Scan Bukti Jurnal (AI)
      </button>
      <AiIntakeDialog
        open={open}
        onOpenChange={setOpen}
        docType="akuntansi_journal"
        onApplyResult={(res) => {
          if (res.docType !== "akuntansi_journal") return;
          const lines: JournalLineDraft[] = res.result.matchedLines.map((line) => ({
            accountId: line.matchedAccount?.id ?? "",
            debit: line.debit > 0 ? String(line.debit) : "",
            credit: line.credit > 0 ? String(line.credit) : "",
          }));
          onApply({
            date: res.result.extracted.documentDate ?? undefined,
            description: [
              res.result.extracted.description,
              res.result.extracted.referenceNumber,
            ]
              .filter(Boolean)
              .join(" — "),
            lines,
          });
          toast.success("Draf jurnal diisi dari AI. Periksa akun & keseimbangan sebelum simpan.");
        }}
      />
    </>
  );
}
