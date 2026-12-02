"use client";

import { useEffect, useMemo, useRef, useState } from "react";

const MAX_OCR_IMAGE_DIMENSION = 1800;
const MIN_COMPRESS_BYTES = 600 * 1024;
const CLIENT_SCAN_TIMEOUT_MS = 45_000;

/** Perkecil foto kamera besar sebelum diunggah agar OCR lebih cepat & hemat token. */
async function compressImageForOcr(file: File): Promise<File> {
  if (!file.type.startsWith("image/") || file.type === "image/gif") return file;
  try {
    const bitmap = await createImageBitmap(file);
    try {
      const { width, height } = bitmap;
      const longest = Math.max(width, height);
      if (longest <= MAX_OCR_IMAGE_DIMENSION && file.size <= MIN_COMPRESS_BYTES) {
        return file;
      }
      const scale = longest > MAX_OCR_IMAGE_DIMENSION ? MAX_OCR_IMAGE_DIMENSION / longest : 1;
      const targetW = Math.max(1, Math.round(width * scale));
      const targetH = Math.max(1, Math.round(height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext("2d");
      if (!ctx) return file;
      ctx.drawImage(bitmap, 0, 0, targetW, targetH);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", 0.85),
      );
      if (!blob || blob.size >= file.size) return file;
      const baseName = file.name.replace(/\.[^.]+$/, "") || "dokumen";
      return new File([blob], `${baseName}.jpg`, { type: "image/jpeg" });
    } finally {
      bitmap.close();
    }
  } catch {
    return file;
  }
}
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
  onApplyResult?: (response: AiIntakeResponse) => boolean | void;
  onApplyGudangReceipt?: (result: GudangReceiptMatchedResult) => void;
  onApplyAkuntansiExpense?: (result: AkuntansiExpenseMatchedResult) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [scanning, setScanning] = useState(false);
  const [response, setResponse] = useState<AiIntakeResponse | null>(null);
  const scanAbortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const previewUrl = useMemo(() => {
    if (!file || file.type === "application/pdf") return null;
    return URL.createObjectURL(file);
  }, [file]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  useEffect(() => {
    return () => {
      scanAbortRef.current?.abort("unmount");
    };
  }, []);

  function resetState() {
    scanAbortRef.current?.abort("reset");
    scanAbortRef.current = null;
    setFile(null);
    setResponse(null);
    setScanning(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function handleDialogOpenChange(next: boolean) {
    if (!next) resetState();
    onOpenChange(next);
  }

  async function handleScan() {
    if (!file) {
      toast.error("Pilih foto atau PDF dokumen terlebih dahulu.");
      return;
    }
    scanAbortRef.current?.abort("superseded");
    const controller = new AbortController();
    scanAbortRef.current = controller;
    const timer = setTimeout(() => controller.abort("timeout"), CLIENT_SCAN_TIMEOUT_MS);

    setScanning(true);
    setResponse(null);
    try {
      const uploadFile = await compressImageForOcr(file);
      if (controller.signal.aborted) return;

      const formData = new FormData();
      formData.append("docType", docType);
      formData.append("file", uploadFile);

      const res = await fetch(`/api/ai/intake?docType=${encodeURIComponent(docType)}`, {
        method: "POST",
        body: formData,
        signal: controller.signal,
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        toast.error(json?.error || json?.message || "Gagal memproses dokumen dengan AI.");
        return;
      }
      setResponse(json.data as AiIntakeResponse);
      toast.success("Dokumen berhasil diekstrak. Periksa hasil sebelum diterapkan.");
    } catch (err) {
      if (controller.signal.aborted) {
        if (controller.signal.reason === "timeout") {
          toast.error("Pemindaian AI melebihi batas waktu. Coba foto ulang yang lebih ringkas.");
        }
        return;
      }
      void err;
      toast.error("Terjadi gangguan jaringan saat menghubungi layanan AI.");
    } finally {
      clearTimeout(timer);
      if (scanAbortRef.current === controller) {
        scanAbortRef.current = null;
        setScanning(false);
      }
    }
  }

  function handleApply() {
    if (!response) return;
    let applied: boolean | void = true;
    if (onApplyResult) {
      applied = onApplyResult(response);
    } else if (response.docType === "gudang_receipt" && onApplyGudangReceipt) {
      onApplyGudangReceipt(response.result);
    } else if (
      (response.docType === "akuntansi_expense" || response.docType === "hr_claim") &&
      onApplyAkuntansiExpense
    ) {
      onApplyAkuntansiExpense(response.result);
    }
    if (applied === false) return;
    handleDialogOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={handleDialogOpenChange}>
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
              <div className="text-[13px] font-medium">
                {file ? file.name : "Pilih foto dokumen atau PDF"}
              </div>
              <div className="text-xs text-muted-foreground">
                PNG, JPEG, WebP, atau PDF • Maksimal 5 MB
              </div>
              <input
                ref={fileInputRef}
                type="file"
                className="hidden"
                disabled={scanning}
                accept="image/png,image/jpeg,image/webp,application/pdf"
                onChange={(e) => {
                  const picked = e.target.files?.[0] ?? null;
                  if (picked) {
                    const allowed = ["image/png", "image/jpeg", "image/webp", "application/pdf"];
                    if (!allowed.includes(picked.type)) {
                      toast.error("Format file harus PNG, JPEG, WebP, atau PDF.");
                      e.target.value = "";
                      return;
                    }
                    if (picked.size <= 0 || picked.size > 5 * 1024 * 1024) {
                      toast.error("Ukuran dokumen harus antara 1 byte sampai 5 MB.");
                      e.target.value = "";
                      return;
                    }
                  }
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
              <div className="flex flex-1 items-center justify-center py-12 text-center text-[13px] text-muted-foreground">
                Pilih dokumen dan klik &ldquo;Ekstrak Data dengan AI&rdquo; untuk melihat hasil pembacaan di sini.
              </div>
            ) : (
              <div className="max-h-96 space-y-3 overflow-y-auto pr-1">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1 font-medium text-tone-green">
                    <CheckCircle2 className="size-3.5" />
                    Ekstraksi selesai
                  </span>
                  <span>Model: {response.modelUsed}</span>
                </div>

                {response.warnings.length > 0 ? (
                  <div className="space-y-1 rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-800 dark:text-amber-200">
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
              <Button type="button" variant="outline" size="sm" onClick={() => handleDialogOpenChange(false)}>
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
