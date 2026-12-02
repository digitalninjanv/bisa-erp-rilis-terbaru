"use client";

import { useState } from "react";
import { Sparkles } from "lucide-react";
import { toast } from "sonner";
import { AiIntakeDialog } from "@/components/ai/ai-intake-dialog";
import type { DocLine } from "@/components/gudang/line-editor";
import type { GudangReceiptMatchedResult } from "@/server/ai/match";

export function buildReceiptLinesFromAi(result: GudangReceiptMatchedResult): {
  lines: DocLine[];
  skippedCount: number;
} {
  const lines: DocLine[] = result.matchedLines
    .filter((line) => line.matchedProduct !== null)
    .map((line) => ({
      productId: line.matchedProduct!.id,
      name: line.matchedProduct!.name,
      sku: line.matchedProduct!.sku,
      qty: String(line.qty),
      unitCost: String(line.unitPrice),
      discountType: line.discountAmount > 0 ? "nominal" : "percent",
      discountValue: line.discountAmount > 0 ? String(line.discountAmount) : "0",
    }));

  return {
    lines,
    skippedCount: result.matchedLines.length - lines.length,
  };
}

export type ReceiptAiSetters = {
  setSupplierId: (v: string) => void;
  setPurchaseOrderId: (v: string) => void;
  setSupplierInvoiceNumber: (v: string) => void;
  setSupplierInvoiceDate: (v: string) => void;
  setDate: (v: string) => void;
  setDueDate: (v: string) => void;
  setTaxPercent: (v: string) => void;
  setNotes: (v: string) => void;
  setLines: (v: DocLine[]) => void;
};

export function ReceiptAiScanButton({ setters }: { setters: ReceiptAiSetters }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-[11px] font-medium text-foreground transition-colors hover:bg-muted"
      >
        <Sparkles className="size-3.5 text-primary" />
        Scan Nota / Faktur (AI)
      </button>
      <AiIntakeDialog
        open={open}
        onOpenChange={setOpen}
        docType="gudang_receipt"
        onApplyGudangReceipt={(result) => {
          const { lines, skippedCount } = buildReceiptLinesFromAi(result);
          if (result.matchedSupplier) {
            setters.setSupplierId(result.matchedSupplier.id);
            setters.setPurchaseOrderId("");
          }
          if (result.extracted.invoiceNumber) setters.setSupplierInvoiceNumber(result.extracted.invoiceNumber);
          if (result.extracted.documentDate) {
            setters.setSupplierInvoiceDate(result.extracted.documentDate);
            setters.setDate(result.extracted.documentDate);
          }
          if (result.extracted.dueDate) setters.setDueDate(result.extracted.dueDate);
          if (result.extracted.taxPercent != null) {
            setters.setTaxPercent(String(result.extracted.taxPercent));
          } else if (result.extracted.taxAmount === 0) {
            setters.setTaxPercent("0");
          }
          if (result.extracted.notes) setters.setNotes(result.extracted.notes);
          if (lines.length > 0) setters.setLines(lines);
          if (skippedCount > 0) {
            toast.info(
              `${lines.length} baris diterapkan. ${skippedCount} baris belum cocok dengan katalog — silakan tambah manual.`,
            );
          } else {
            toast.success(`Draf penerimaan diisi dari AI (${lines.length} baris).`);
          }
        }}
      />
    </>
  );
}
