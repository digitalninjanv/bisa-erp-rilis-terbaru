"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  Loader2,
  Sparkles,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import type { AiDocType } from "@/lib/ai-config";
import type { AiIntakeResponse } from "@/server/ai/intake";
import type {
  AkuntansiExpenseMatchedResult,
  GudangReceiptMatchedResult,
} from "@/server/ai/match";
import { AiIntakePreview } from "./ai-intake-preview";

const DOC_TYPE_TITLES: Record<AiDocType, string> = {
  gudang_receipt: "Scan Faktur / Surat Jalan Pemasok (AI)",
  gudang_catalog: "Scan Daftar Harga / Katalog Supplier (AI)",
  gudang_opname: "Scan Lembar Hitung Stok Opname (AI)",
  akuntansi_expense: "Scan Struk / Nota Beban Operasional (AI)",
  akuntansi_bank: "Scan Mutasi Rekening Koran PDF / Foto (AI)",
  akuntansi_journal: "Scan Bukti ke Draf Jurnal Manual (AI)",
  hr_claim: "Scan Struk Klaim Reimbursement (AI)",
  hr_employee_id: "Scan KTP / Biodata Karyawan (AI)",
};

export function AiIntakeDialog({
  open,
  onOpenChange,
  docType,
  onApplyResult,
  onApplyGudangReceipt,
  onApplyAkuntansiExpense,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  docType: AiDocType;
  onApplyResult?: (response: AiIntakeResponse) => void;
  onApplyGudangReceipt?: (result: GudangReceiptMatchedResult) => void;
  onApplyAkuntansiExpense?: (result: AkuntansiExpenseMatchedResult) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [scanning, setScanning] = useState(false);
  const [response, setResponse] = useState<AiIntakeResponse | null>(null);

  const previewUrl = useMemo(() => {
    if (!file || file.type === "application/pdf") return null;
    return URL.createObjectURL(file);
  }, [file]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  function resetState() {
    setFile(null);
    setResponse(null);
    setScanning(false);
  }

  async function handleScan() {
    if (!file) {
      toast.error("Pilih foto atau PDF dokumen terlebih dahulu.");
      return;
    }
    setScanning(true);
    setResponse(null);
    try {
      const formData = new FormData();
      formData.append("docType", docType);
      formData.append("file", file);

      const res = await fetch(`/api/ai/intake?docType=${encodeURIComponent(docType)}`, {
        method: "POST",
        body: formData,
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        toast.error(json?.message || "Gagal memproses dokumen dengan AI.");
        return;
      }
      setResponse(json.data as AiIntakeResponse);
      toast.success("Dokumen berhasil diekstrak. Periksa hasil sebelum diterapkan.");
    } catch {
      toast.error("Terjadi gangguan jaringan saat menghubungi layanan AI.");
    } finally {
      setScanning(false);
    }
  }

  function handleApply() {
    if (!response) return;
    if (onApplyResult) {
      onApplyResult(response);
    } else if (response.docType === "gudang_receipt" && onApplyGudangReceipt) {
      onApplyGudangReceipt(response.result);
    } else if (
      (response.docType === "akuntansi_expense" || response.docType === "hr_claim") &&
      onApplyAkuntansiExpense
    ) {
      onApplyAkuntansiExpense(response.result);
    }
    onOpenChange(false);
    resetState();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) resetState();
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-4xl" showCloseButton>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-primary" />
            <span>{DOC_TYPE_TITLES[docType]}</span>
          </DialogTitle>
          <DialogDescription>
            Unggah foto atau PDF dokumen (maks 5 MB). Hasil ekstraksi AI hanya mengisi draf formulir untuk Anda periksa terlebih dahulu.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-3 rounded-lg border border-border bg-muted/20 p-3">
            <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-md border border-dashed border-border bg-background p-4 text-center transition-colors hover:bg-muted/40">
              <Upload className="h-5 w-5 text-muted-foreground" />
              <div className="text-[12px] font-medium">
                {file ? file.name : "Pilih foto dokumen atau PDF"}
              </div>
              <div className="text-[11px] text-muted-foreground">
                PNG, JPEG, WebP, atau PDF • Maksimal 5 MB
              </div>
              <input
                type="file"
                className="hidden"
                accept="image/png,image/jpeg,image/webp,application/pdf"
                onChange={(e) => {
                  const picked = e.target.files?.[0] ?? null;
                  setFile(picked);
                  setResponse(null);
                }}
              />
            </label>

            {previewUrl ? (
              <div className="max-h-72 overflow-auto rounded-md border border-border bg-background p-1">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={previewUrl}
                  alt="Pratinjau dokumen"
                  className="mx-auto max-h-68 w-auto object-contain"
                />
              </div>
            ) : file?.type === "application/pdf" ? (
              <div className="flex items-center gap-2 rounded-md border border-border bg-background p-3 text-[12px]">
                <FileText className="h-5 w-5 text-primary" />
                <div className="min-w-0 flex-1 truncate">
                  {file.name} ({Math.round(file.size / 1024)} KB)
                </div>
              </div>
            ) : null}

            <Button type="button" className="w-full" onClick={handleScan} disabled={!file || scanning}>
              {scanning ? (
                <>
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                  Membaca dokumen dengan Gemini...
                </>
              ) : (
                <>
                  <Sparkles className="mr-1.5 h-4 w-4" />
                  Ekstrak Data dengan AI
                </>
              )}
            </Button>
          </div>

          <div className="flex flex-col justify-between space-y-3 rounded-lg border border-border bg-card p-3">
            {!response ? (
              <div className="flex flex-1 items-center justify-center py-12 text-center text-[12px] text-muted-foreground">
                Pilih dokumen dan klik &ldquo;Ekstrak Data dengan AI&rdquo; untuk melihat hasil pembacaan di sini.
              </div>
            ) : (
              <div className="max-h-96 space-y-3 overflow-y-auto pr-1">
                <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                  <span className="inline-flex items-center gap-1 font-medium text-tone-green">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Ekstraksi selesai
                  </span>
                  <span>Model: {response.modelUsed}</span>
                </div>

                {response.warnings.length > 0 ? (
                  <div className="space-y-1 rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 text-[11px] text-amber-800 dark:text-amber-200">
                    <div className="flex items-center gap-1.5 font-semibold">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      <span>Perlu Diperiksa ({response.warnings.length})</span>
                    </div>
                    <ul className="list-disc space-y-0.5 pl-4">
                      {response.warnings.map((w, i) => (
                        <li key={i}>{w}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                <AiIntakePreview response={response} />
              </div>
            )}

            <div className="flex justify-end gap-2 border-t border-border pt-2">
              <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
                Batal
              </Button>
              <Button type="button" size="sm" disabled={!response} onClick={handleApply}>
                Terapkan ke Formulir
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
