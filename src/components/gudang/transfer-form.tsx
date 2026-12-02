"use client";

import { useState } from "react";
import { newUuid } from "@/lib/uuid";
import { useRouter } from "next/navigation";
import { ArrowRightLeft } from "lucide-react";
import { toast } from "sonner";
import { createTransferAction } from "@/server/actions/inventory/transfer";
import { LineEditor, type DocLine } from "@/components/gudang/line-editor";
import { DateField } from "@/components/date-field";
import { fieldClass } from "@/components/blocks/field-classes";
import { Field } from "@/components/blocks/field";
import { ErrorSummary, type FormErrorItem } from "@/components/blocks/error-summary";
import { UnsavedChangesGuard } from "@/components/blocks/use-unsaved-changes-guard";
import { NativeSelect } from "@/components/ui/native-select";

export function TransferForm({
  warehouses,
  defaultWarehouseId,
  today,
}: {
  warehouses: { id: string; name: string }[];
  defaultWarehouseId?: string;
  today: string;
}) {
  const router = useRouter();
  const initialFrom = defaultWarehouseId || warehouses[0]?.id || "";
  const [fromWarehouseId, setFrom] = useState(initialFrom);
  const [toWarehouseId, setTo] = useState(
    () => warehouses.find((w) => w.id !== initialFrom)?.id ?? initialFrom,
  );
  const [date, setDate] = useState(today);
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<DocLine[]>([]);
  const [busy, setBusy] = useState(false);
  const [formErrors, setFormErrors] = useState<FormErrorItem[]>([]);
  const [draftResetKey, setDraftResetKey] = useState(0);
  // GDG3-06: kunci idempotensi per pembukaan form (lihat receipt-form).
  const [idempotencyKey, setIdempotencyKey] = useState(() => newUuid());

  // UX-02: seluruh field transfer (gudang asal/tujuan, tanggal, baris, catatan).
  const draftValues = { fromWarehouseId, toWarehouseId, date, notes, lines };

  async function submit() {
    const errs: FormErrorItem[] = [];
    if (fromWarehouseId === toWarehouseId) {
      errs.push({ field: "transfer-from", message: "Gudang asal dan tujuan harus berbeda." });
    }
    if (lines.length === 0) {
      errs.push({ field: "transfer-lines", message: "Tambahkan minimal satu produk." });
    }
    setFormErrors(errs);
    if (errs.length > 0) {
      toast.error(errs[0].message);
      return;
    }
    setBusy(true);
    const result = await createTransferAction({
      fromWarehouseId,
      toWarehouseId,
      idempotencyKey,
      date,
      notes: notes || undefined,
      lines: lines.map((line) => ({
        productId: line.productId,
        qty: line.qty,
        // Satuan Kemasan S3: satuan baris terpilih (kosong = dasar).
        packagingId: line.packagingId || null,
      })),
    });
    setBusy(false);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    toast.success("Transfer stok tersimpan.");
    setFormErrors([]);
    setIdempotencyKey(newUuid());
    setLines([]);
    setNotes("");
    setDraftResetKey((value) => value + 1);
    router.refresh();
  }

  return (
    <div className="rounded-lg border border-border bg-card">
      <UnsavedChangesGuard values={draftValues} resetKey={draftResetKey} />
      <div className="border-b border-border px-4 py-3">
        <h2 className="text-[13px] font-semibold">Transfer antar gudang</h2>
        <p className="mt-0.5 text-[11px] text-muted-foreground">Stok keluar dari gudang asal dan masuk ke tujuan dalam satu transaksi.</p>
      </div>
      <div className="space-y-3 p-4">
        {formErrors.length > 0 ? <ErrorSummary errors={formErrors} /> : null}
        <div className="grid gap-2 sm:grid-cols-3">
          <Field label="Dari gudang" required>
            <NativeSelect id="transfer-from" value={fromWarehouseId} onChange={(event) => setFrom(event.target.value)} className={fieldClass}>
              {warehouses.map((row) => (
                <option key={row.id} value={row.id}>{row.name}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Ke gudang" required>
            <NativeSelect id="transfer-to" value={toWarehouseId} onChange={(event) => setTo(event.target.value)} className={fieldClass}>
              {warehouses.map((row) => (
                <option key={row.id} value={row.id}>{row.name}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Tanggal" required>
            {/* A-25 U3: DateField bersama (dd/mm/yyyy selalu, POLA-03). */}
            <DateField value={date} onChange={setDate} aria-label="Tanggal transfer" />
          </Field>
        </div>

        <div id="transfer-lines" tabIndex={-1} className="outline-none">
          <LineEditor lines={lines} onChange={setLines} mode="transfer" warehouseId={fromWarehouseId} />
        </div>

        <div className="flex flex-wrap items-end justify-between gap-2">
          <Field label="Catatan" className="min-w-[220px] flex-1">
            <input value={notes} onChange={(event) => setNotes(event.target.value)} className={fieldClass} />
          </Field>
          <button
            type="button"
            onClick={submit}
            disabled={busy}
            className="inline-flex h-11 items-center gap-1.5 rounded-md bg-primary px-4 text-[12px] font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50 lg:h-9"
          >
            <ArrowRightLeft className="size-3.5" /> {busy ? "Menyimpan…" : "Transfer stok"}
          </button>
        </div>
      </div>
    </div>
  );
}

