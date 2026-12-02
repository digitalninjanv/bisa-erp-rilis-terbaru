"use client";

import { useState } from "react";
import { Sparkles } from "lucide-react";
import { toast } from "sonner";
import { AiIntakeDialog } from "@/components/ai/ai-intake-dialog";

export function OpnameAiScanButton({
  onApplyCounts,
}: {
  onApplyCounts: (counts: { productId: string; qty: number }[]) => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-[11px] font-medium hover:bg-muted"
      >
        <Sparkles className="size-3.5 text-primary" /> Scan Lembar Hitung (AI)
      </button>
      <AiIntakeDialog
        open={open}
        onOpenChange={setOpen}
        docType="gudang_opname"
        onApplyResult={(res) => {
          if (res.docType !== "gudang_opname") return;
          const counts = res.result.matchedLines
            .filter((l) => l.matchedProduct !== null)
            .map((l) => ({
              productId: l.matchedProduct!.id,
              qty: l.physicalQty,
            }));
          if (counts.length === 0) {
            toast.error("Tidak ada barang pada lembar hitung yang cocok dengan katalog.");
            return false;
          }
          onApplyCounts(counts);
          toast.success(`${counts.length} hasil hitung fisik diterapkan dari AI.`);
        }}
      />
    </>
  );
}
