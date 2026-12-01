"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { recordReceiptInvoiceNumberAction } from "@/server/actions/inventory/penerimaan";
import { DateField } from "@/components/date-field";

export function ReceiptInvoiceNumberForm({
  receiptId,
  initialValue,
  initialInvoiceDate = null,
  initialTaxInvoiceNumber = null,
  initialTaxInvoiceDate = null,
  initialTaxPeriod = null,
  initialDueDate = null,
}: {
  receiptId: string;
  initialValue: string | null;
  initialInvoiceDate?: string | null;
  initialTaxInvoiceNumber?: string | null;
  initialTaxInvoiceDate?: string | null;
  initialTaxPeriod?: string | null;
  initialDueDate?: string | null;
}) {
  const router = useRouter();
  const [value, setValue] = useState(initialValue ?? "");
  const [savedValue, setSavedValue] = useState(initialValue ?? "");
  const [invoiceDate, setInvoiceDate] = useState(initialInvoiceDate ?? "");
  const [savedInvoiceDate, setSavedInvoiceDate] = useState(initialInvoiceDate ?? "");
  const [taxInvoiceNumber, setTaxInvoiceNumber] = useState(initialTaxInvoiceNumber ?? "");
  const [savedTaxInvoiceNumber, setSavedTaxInvoiceNumber] = useState(
    initialTaxInvoiceNumber ?? "",
  );
  const [taxInvoiceDate, setTaxInvoiceDate] = useState(initialTaxInvoiceDate ?? "");
  const [savedTaxInvoiceDate, setSavedTaxInvoiceDate] = useState(initialTaxInvoiceDate ?? "");
  const [taxPeriod, setTaxPeriod] = useState(initialTaxPeriod ?? "");
  const [savedTaxPeriod, setSavedTaxPeriod] = useState(initialTaxPeriod ?? "");
  const [dueDate, setDueDate] = useState(initialDueDate ?? "");
  const [savedDueDate, setSavedDueDate] = useState(initialDueDate ?? "");
  const [busy, setBusy] = useState(false);
  const dirty =
    value.trim() !== savedValue ||
    invoiceDate !== savedInvoiceDate ||
    taxInvoiceNumber.trim() !== savedTaxInvoiceNumber ||
    taxInvoiceDate !== savedTaxInvoiceDate ||
    taxPeriod.trim() !== savedTaxPeriod ||
    dueDate !== savedDueDate;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const supplierInvoiceNumber = value.trim();
    if (!supplierInvoiceNumber) {
      toast.error("Masukkan nomor faktur pemasok.");
      return;
    }
    setBusy(true);
    const result = await recordReceiptInvoiceNumberAction({
      receiptId,
      supplierInvoiceNumber,
      supplierInvoiceDate: invoiceDate || undefined,
      supplierTaxInvoiceNumber: taxInvoiceNumber.trim() || undefined,
      supplierTaxInvoiceDate: taxInvoiceDate || undefined,
      taxPeriod: taxPeriod.trim() || undefined,
      dueDate: dueDate || undefined,
    });
    setBusy(false);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    setValue(result.data.supplierInvoiceNumber);
    setSavedValue(result.data.supplierInvoiceNumber);
    setInvoiceDate(result.data.supplierInvoiceDate ?? "");
    setSavedInvoiceDate(result.data.supplierInvoiceDate ?? "");
    setTaxInvoiceNumber(result.data.supplierTaxInvoiceNumber ?? "");
    setSavedTaxInvoiceNumber(result.data.supplierTaxInvoiceNumber ?? "");
    setTaxInvoiceDate(result.data.supplierTaxInvoiceDate ?? "");
    setSavedTaxInvoiceDate(result.data.supplierTaxInvoiceDate ?? "");
    setTaxPeriod(result.data.taxPeriod ?? "");
    setSavedTaxPeriod(result.data.taxPeriod ?? "");
    setDueDate(result.data.dueDate ?? "");
    setSavedDueDate(result.data.dueDate ?? "");
    toast.success("Data faktur tersimpan.");
    router.refresh();
  }

  return (
    <section className="mb-3 rounded-lg border border-border bg-card px-4 py-3">
      <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
        <label className="min-w-52 flex-1 space-y-1">
          <span className="text-[11px] font-medium">No. faktur pemasok</span>
          <input
            value={value}
            onChange={(event) => setValue(event.target.value)}
            maxLength={80}
            autoComplete="off"
            placeholder="Masukkan nomor faktur"
            className="h-9 w-full rounded-md border border-input bg-background px-2 text-[12px]"
          />
        </label>
        <label className="space-y-1">
          <span className="text-[11px] font-medium">Tanggal faktur</span>
          <DateField
            value={invoiceDate}
            onChange={(value) => {
              setInvoiceDate(value);
              // T2: bila tempo belum diubah operator, kosongkan agar server
              // menghitung ulang dari tanggal faktur + termin pemasok.
              if (dueDate === savedDueDate) setDueDate("");
            }}
            aria-label="Tanggal faktur pemasok"
            className="h-9 w-40"
          />
        </label>
        <label className="space-y-1">
          <span className="text-[11px] font-medium">No. faktur pajak</span>
          <input
            value={taxInvoiceNumber}
            onChange={(event) => setTaxInvoiceNumber(event.target.value)}
            maxLength={80}
            autoComplete="off"
            placeholder="NSFP / e-Faktur"
            className="h-9 w-44 rounded-md border border-input bg-background px-2 text-[12px]"
          />
        </label>
        <label className="space-y-1">
          <span className="text-[11px] font-medium">Tanggal faktur pajak</span>
          <DateField value={taxInvoiceDate} onChange={setTaxInvoiceDate} aria-label="Tanggal faktur pajak" className="h-9 w-40" />
        </label>
        <label className="space-y-1">
          <span className="text-[11px] font-medium">Masa pajak</span>
          <input
            value={taxPeriod}
            onChange={(event) => setTaxPeriod(event.target.value)}
            maxLength={7}
            autoComplete="off"
            placeholder="YYYY-MM"
            className="h-9 w-28 rounded-md border border-input bg-background px-2 text-[12px]"
          />
        </label>
        <label className="space-y-1">
          <span className="text-[11px] font-medium">Jatuh tempo</span>
          <DateField value={dueDate} onChange={setDueDate} aria-label="Jatuh tempo faktur" className="h-9 w-40" />
          <span className="block text-[10px] leading-4 text-muted-foreground">
            Kosongkan untuk dihitung otomatis dari tanggal faktur + termin.
          </span>
        </label>
        <button
          type="submit"
          disabled={busy || !value.trim() || !dirty}
          className="h-9 rounded-md bg-primary px-3 text-[12px] font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? "Menyimpan…" : savedValue ? "Perbarui data faktur" : "Catat data faktur"}
        </button>
      </form>
      <p className="mt-1.5 text-[11px] leading-4 text-muted-foreground">
        Pencatatan nomor tidak mengubah stok, nilai pembelian, pajak, atau jurnal yang sudah diposting.
      </p>
    </section>
  );
}
