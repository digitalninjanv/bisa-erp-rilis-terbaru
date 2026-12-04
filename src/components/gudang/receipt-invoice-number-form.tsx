"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { recordReceiptInvoiceNumberAction } from "@/server/actions/inventory/penerimaan";
import { DateField } from "@/components/date-field";
import { ErpFieldWrapper } from "@/components/blocks/form/erp-form";
import { fieldClass } from "@/components/blocks/field-classes";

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
    <section className="mb-3 rounded-lg border border-border bg-card p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[13px] font-semibold">Data faktur &amp; jatuh tempo</h2>
        {savedValue.startsWith("FAKTUR-MENYUSUL-") ? (
          <span className="rounded-md bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-400">
            Menunggu nomor faktur resmi
          </span>
        ) : null}
      </div>
      <form onSubmit={submit} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <ErpFieldWrapper label="No. faktur pemasok" required>
            <input
              value={value}
              onChange={(event) => setValue(event.target.value)}
              maxLength={80}
              autoComplete="off"
              placeholder="Masukkan nomor faktur"
              className={fieldClass}
            />
          </ErpFieldWrapper>

          <ErpFieldWrapper label="Tanggal faktur">
            <DateField
              value={invoiceDate}
              onChange={(val) => {
                setInvoiceDate(val);
                // T2: bila tempo belum diubah operator, kosongkan agar server
                // menghitung ulang dari tanggal faktur + termin pemasok.
                if (dueDate === savedDueDate) setDueDate("");
              }}
              aria-label="Tanggal faktur pemasok"
              className={fieldClass}
            />
          </ErpFieldWrapper>

          <ErpFieldWrapper
            label="Jatuh tempo"
            hint="Kosongkan untuk hitung otomatis dari tanggal faktur + termin."
          >
            <DateField
              value={dueDate}
              onChange={setDueDate}
              aria-label="Jatuh tempo faktur"
              className={fieldClass}
            />
          </ErpFieldWrapper>

          <ErpFieldWrapper label="No. faktur pajak">
            <input
              value={taxInvoiceNumber}
              onChange={(event) => setTaxInvoiceNumber(event.target.value)}
              maxLength={80}
              autoComplete="off"
              placeholder="NSFP / e-Faktur"
              className={fieldClass}
            />
          </ErpFieldWrapper>

          <ErpFieldWrapper label="Tanggal faktur pajak">
            <DateField
              value={taxInvoiceDate}
              onChange={setTaxInvoiceDate}
              aria-label="Tanggal faktur pajak"
              className={fieldClass}
            />
          </ErpFieldWrapper>

          <ErpFieldWrapper label="Masa pajak">
            <input
              value={taxPeriod}
              onChange={(event) => setTaxPeriod(event.target.value)}
              maxLength={7}
              autoComplete="off"
              placeholder="YYYY-MM"
              className={fieldClass}
            />
          </ErpFieldWrapper>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3">
          <p className="text-[11px] leading-4 text-muted-foreground">
            Pencatatan nomor tidak mengubah stok, nilai pembelian, pajak, atau jurnal yang sudah diposting.
          </p>
          <button
            type="submit"
            disabled={busy || !value.trim() || !dirty}
            className="inline-flex h-9 shrink-0 items-center rounded-md bg-primary px-3.5 text-[12px] font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? "Menyimpan…" : savedValue ? "Perbarui data faktur" : "Catat data faktur"}
          </button>
        </div>
      </form>
    </section>
  );
}
