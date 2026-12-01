import type { PickedPackaging } from "@/components/gudang/product-picker";
import Link from "next/link";
import { DateField } from "@/components/date-field";
import { PercentInput } from "@/components/percent-input";
import { ReceiptAdvanceField } from "@/components/gudang/receipt-advance-field";
import { Field } from "@/components/blocks/field";
import { labelClass, fieldClass } from "@/components/blocks/field-classes";
import { formatIDR, formatQty, d } from "@/lib/money";

export type OpenPurchaseOrder = {
  id: string;
  number: string;
  date: string;
  status: string;
  lines: {
    productId: string;
    productName: string;
    sku: string;
    trackBatch: boolean;
    trackSerial: boolean;
    qty: string;
    receivedQty: string;
    remainingQty: string;
    unitCost: string;
    // S2: cuplikan kemasan baris PO + opsi kemasan produk.
    packagingId: string | null;
    packagingName: string | null;
    qtyInput: string;
    isiSnapshot: string;
    packagings: PickedPackaging[];
    remainingInputQty: string | null;
    packagingUnitCost: string | null;
  }[];
};

// The six choices the user sees. "Pembelian tunai" is one receipt source
// (purchase) plus a payment account; the other five map 1:1 to D-5 sources.
export type SourceChoice =
  | "purchase_credit"
  | "purchase_cash"
  | "opening"
  | "bonus"
  | "customer_return"
  | "other";

export const SOURCE_OPTIONS: { value: SourceChoice; label: string; hint: string }[] = [
  {
    value: "purchase_credit",
    label: "Pembelian kredit",
    hint: "Stok bertambah dan menjadi utang pemasok. Tagihan dibayar kemudian dari menu Utang.",
  },
  {
    value: "purchase_cash",
    label: "Pembelian tunai",
    hint: "Stok bertambah dan langsung dibayar dari akun Kas/Bank pilihan — tidak menimbulkan utang.",
  },
  {
    value: "opening",
    label: "Stok awal",
    hint: "Persediaan awal perusahaan; lawan akunnya adalah Modal. Pemasok tidak diperlukan.",
  },
  {
    value: "bonus",
    label: "Bonus / titipan barang",
    hint: "Barang gratis atau titipan masuk (konsinyasi) dari pemasok tanpa utang pembelian; dicatat di pendapatan lain-lain (atau penjualan bila belum dipetakan).",
  },
  {
    value: "customer_return",
    label: "Retur pelanggan",
    hint: "Barang yang dikembalikan pelanggan masuk lagi ke stok; lawan akunnya adalah Retur penjualan.",
  },
  {
    value: "other",
    label: "Lainnya",
    hint: "Penerimaan di luar kategori di atas; lawan akunnya adalah Modal dan alasan wajib ditulis di catatan.",
  },
];

export function StatRow({
  label,
  value,
  valueClass = "font-medium",
}: { label: string; value: React.ReactNode; valueClass?: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={valueClass}>{value}</dd>
    </div>
  );
}

export function linesFromOrder(order: OpenPurchaseOrder) {
  return order.lines.map((line) => ({
    productId: line.productId,
    name: line.productName,
    sku: line.sku,
    qty: (line.packagingId && line.remainingInputQty
      ? line.remainingInputQty
      : line.remainingQty
    ).toString(),
    unitCost: (line.packagingId && line.packagingUnitCost
      ? line.packagingUnitCost
      : line.unitCost
    ).toString(),
    trackBatch: line.trackBatch,
    batchNumber: "",
    expiryDate: "",
    trackSerial: line.trackSerial,
    serialNumbersText: "",
    packagings: line.packagings,
    packagingId: line.packagingId ?? "",
    baseUnitCost: line.unitCost.toString(),
  }));
}

export function ReceiptCollapsedBar({ onOpen }: { onOpen: () => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-4 py-2.5">
      <p className="min-w-0 text-[11px] text-muted-foreground">
        Catat barang masuk; stok dan jurnal dibuat saat diposting.
      </p>
      <button
        type="button"
        onClick={onOpen}
        className="inline-flex h-11 items-center gap-1.5 rounded-md bg-primary px-3 text-[12px] font-medium text-primary-foreground hover:bg-primary/90 lg:h-9"
      >
        Penerimaan baru
      </button>
    </div>
  );
}

export function ReceiptInvoiceReferenceField({
  value,
  onChange,
  onUseFollowUp,
}: {
  value: string;
  onChange: (val: string) => void;
  onUseFollowUp: () => void;
}) {
  return (
    <Field
      label="No. surat jalan / faktur"
      required
      hint="Jika faktur resmi belum datang, klik 'Faktur menyusul'."
    >
      <div className="flex gap-1.5">
        <input
          id="receipt-invoice-number"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className={fieldClass}
          placeholder="SJ / INV pemasok"
        />
        <button
          type="button"
          onClick={onUseFollowUp}
          className="h-9 shrink-0 rounded-md border border-border bg-card px-2.5 text-[11px] font-medium hover:bg-muted"
        >
          Faktur menyusul
        </button>
      </div>
    </Field>
  );
}

export function ReceiptAdvancedFields({
  supplierInvoiceDate,
  setSupplierInvoiceDate,
  supplierTaxInvoiceNumber,
  setSupplierTaxInvoiceNumber,
  supplierTaxInvoiceDate,
  setSupplierTaxInvoiceDate,
  taxPeriod,
  setTaxPeriod,
  dueDate,
  setDueDate,
  isCashPurchase,
  taxPercent,
  setTaxPercent,
  taxInputMapped,
  taxValue,
  canPrice,
  updateCatalogSalePrices,
  setUpdateCatalogSalePrices,
  supplierId,
  sourceChoice,
  advanceResetKey,
  isPurchase,
  grandTotal,
  setAdvanceApplied,
  setHasAdvanceAvailable,
}: {
  supplierInvoiceDate: string;
  setSupplierInvoiceDate: (val: string) => void;
  supplierTaxInvoiceNumber: string;
  setSupplierTaxInvoiceNumber: (val: string) => void;
  supplierTaxInvoiceDate: string;
  setSupplierTaxInvoiceDate: (val: string) => void;
  taxPeriod: string;
  setTaxPeriod: (val: string) => void;
  dueDate: string;
  setDueDate: (val: string) => void;
  isCashPurchase: boolean;
  taxPercent: string;
  setTaxPercent: (val: string) => void;
  taxInputMapped: boolean;
  taxValue: ReturnType<typeof d>;
  canPrice: boolean;
  updateCatalogSalePrices: boolean;
  setUpdateCatalogSalePrices: (val: boolean) => void;
  supplierId: string;
  sourceChoice: SourceChoice;
  advanceResetKey: number;
  isPurchase: boolean;
  grandTotal: string;
  setAdvanceApplied: (val: string) => void;
  setHasAdvanceAvailable: (val: boolean) => void;
}) {
  return (
    <div className="space-y-3 pt-1">
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="space-y-1">
          <span className={labelClass}>Tanggal faktur pemasok</span>
          <DateField
            value={supplierInvoiceDate}
            onChange={setSupplierInvoiceDate}
            aria-label="Tanggal faktur pemasok"
          />
          <span className="block text-[11px] leading-4 text-muted-foreground">
            Tanggal yang tertera pada faktur fisik.
          </span>
        </label>
        {!isCashPurchase ? (
          <label className="space-y-1">
            <span className={labelClass}>Jatuh tempo (opsional)</span>
            <DateField
              value={dueDate}
              onChange={setDueDate}
              aria-label="Jatuh tempo faktur"
            />
            <span className="block text-[11px] leading-4 text-muted-foreground">
              Kosong = tanggal penerimaan + termin pemasok.
            </span>
          </label>
        ) : null}
      </div>

      {isPurchase ? (
        <div className="grid gap-2 sm:grid-cols-3">
          <label className="space-y-1">
            <span className={labelClass}>No. faktur pajak (opsional)</span>
            <input
              value={supplierTaxInvoiceNumber}
              onChange={(event) => setSupplierTaxInvoiceNumber(event.target.value)}
              className={fieldClass}
              placeholder="NSFP / referensi e-Faktur"
            />
            <span className="block text-[11px] leading-4 text-muted-foreground">
              Referensi faktur pajak masukan, bukan nomor invoice komersial.
            </span>
          </label>
          <label className="space-y-1">
            <span className={labelClass}>Tanggal faktur pajak</span>
            <DateField
              value={supplierTaxInvoiceDate}
              onChange={setSupplierTaxInvoiceDate}
              aria-label="Tanggal faktur pajak"
            />
          </label>
          <label className="space-y-1">
            <span className={labelClass}>Masa pajak</span>
            <input
              value={taxPeriod}
              onChange={(event) => setTaxPeriod(event.target.value)}
              className={fieldClass}
              placeholder="YYYY-MM"
              inputMode="numeric"
            />
          </label>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-4 pt-1">
        <label className="space-y-1">
          <span className={labelClass}>PPN (%)</span>
          <div className="max-w-36">
            <PercentInput
              value={taxPercent}
              onChange={setTaxPercent}
              disabled={!taxInputMapped}
              aria-label="PPN (%)"
            />
          </div>
          <span className="block text-[11px] text-muted-foreground">
            {!taxInputMapped
              ? "Akun PPN Masukan belum dipetakan"
              : d(taxPercent || "0").gt(0)
                ? `PPN ${taxPercent}% = ${formatIDR(taxValue)}`
                : "Isi 0 bila tanpa PPN"}
          </span>
        </label>

        {canPrice ? (
          <div className="flex items-center pt-2">
            <label className="inline-flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={updateCatalogSalePrices}
                onChange={(e) => setUpdateCatalogSalePrices(e.target.checked)}
                className="size-3.5 rounded border-input"
              />
              <span className="text-[11px] text-muted-foreground">
                Perbarui harga jual master produk
              </span>
            </label>
          </div>
        ) : null}
      </div>

      <ReceiptAdvanceField
        key={`${supplierId}:${sourceChoice}:${advanceResetKey}`}
        supplierId={supplierId}
        isPurchase={isPurchase}
        grandTotal={grandTotal}
        onAppliedChange={setAdvanceApplied}
        onAvailableChange={setHasAdvanceAvailable}
      />
    </div>
  );
}


/** UX-10: peringatan prasyarat tampil sebelum pengguna mengisi baris. */
export function ReceiptPrerequisites({
  missingSupplier,
  missingPaymentAccount,
}: {
  missingSupplier: boolean;
  missingPaymentAccount: boolean;
}) {
  if (!missingSupplier && !missingPaymentAccount) return null;
  return (
    <div className="rounded-md border border-tone-amber/40 bg-tone-amber-soft px-3 py-2 text-[11px] leading-5 text-tone-amber">
      {missingSupplier ? (
        <p>
          Belum ada pemasok aktif.{" "}
          <Link href="/app/gudang/pemasok" className="font-medium underline">
            Tambah pemasok
          </Link>{" "}
          atau pilih sumber penerimaan non-pembelian.
        </p>
      ) : null}
      {missingPaymentAccount ? (
        <p>
          Belum ada akun Kas/Bank.{" "}
          <Link href="/app/pengaturan?tab=akun" className="font-medium underline">
            Atur akun pembayaran
          </Link>
          .
        </p>
      ) : null}
    </div>
  );
}

export function ReceiptSummaryPanel({
  grandTotal,
  taxValue,
  taxPercent,
  advanceApplied,
  activeSourceLabel,
  warehouseName,
  lineCount,
  totalQty,
  purchaseOrderNumber,
  quantityDiffCount,
  priceDiffCount,
}: {
  grandTotal: string;
  taxValue: string;
  taxPercent: string;
  advanceApplied: string;
  activeSourceLabel: string | undefined;
  warehouseName: string | undefined;
  lineCount: number;
  totalQty: string;
  purchaseOrderNumber?: string;
  quantityDiffCount: number;
  priceDiffCount: number;
}) {
  return (
    <div className="rounded-lg border border-border bg-card px-4 py-3">
      <p className="text-[11px] font-semibold text-muted-foreground">Ringkasan penerimaan</p>
      <p className="num mt-1 text-[16px] font-semibold">{formatIDR(grandTotal)}</p>
      <dl className="mt-2 space-y-1 text-[11px]">
        {d(taxValue).gt(0) ? (
          <StatRow label={`PPN (${taxPercent}%)`} value={formatIDR(taxValue)} valueClass="num text-right font-medium" />
        ) : null}
        {d(advanceApplied).gt(0) ? (
          <>
            <StatRow label="Uang muka" value={formatIDR(advanceApplied)} valueClass="num text-right font-medium" />
            <StatRow label="Sisa tagihan" value={formatIDR(d(grandTotal).minus(d(advanceApplied)))} valueClass="num text-right font-medium" />
          </>
        ) : null}
        <StatRow label="Sumber" value={activeSourceLabel ?? "—"} valueClass="min-w-0 text-right font-medium" />
        <StatRow label="Gudang" value={warehouseName ?? "—"} valueClass="min-w-0 text-right font-medium" />
        <StatRow label="Baris produk" value={formatQty(lineCount)} valueClass="num font-medium" />
        <StatRow label="Total qty" value={totalQty} valueClass="num font-medium" />
        {purchaseOrderNumber ? <StatRow label="PO tertaut" value={purchaseOrderNumber} valueClass="num font-medium" /> : null}
        {purchaseOrderNumber ? (
          <StatRow
            label="Selisih jumlah vs PO"
            value={quantityDiffCount > 0 ? `${formatQty(quantityDiffCount)} baris berselisih` : "Pas"}
            valueClass={`font-medium ${quantityDiffCount > 0 ? "text-tone-amber" : "text-tone-green"}`}
          />
        ) : null}
        {purchaseOrderNumber ? (
          <StatRow
            label="Selisih harga vs PO"
            value={priceDiffCount > 0 ? `${formatQty(priceDiffCount)} produk` : "Pas"}
            valueClass={`font-medium ${priceDiffCount > 0 ? "text-tone-amber" : "text-tone-green"}`}
          />
        ) : null}
      </dl>
    </div>
  );
}

export function ReceiptFormActions({
  grandTotal,
  lineCount,
  busy,
  disabled,
  onCancel,
  onSubmit,
}: {
  grandTotal: string;
  lineCount: number;
  busy: boolean;
  disabled: boolean;
  onCancel: () => void;
  onSubmit: () => void;
}) {
  return (
    <div className="flex w-full flex-wrap items-center justify-between gap-2">
      <p className="text-[11px] text-muted-foreground">
        Total <span className="num font-semibold text-foreground">{formatIDR(grandTotal)}</span>
        <span className="ml-2">{lineCount} baris</span>
      </p>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex h-11 items-center rounded-md border border-border px-3 text-[12px] transition-colors hover:bg-muted lg:h-9"
        >
          Batal
        </button>
        <button
          type="button"
          onClick={onSubmit}
          disabled={busy || disabled}
          className="h-11 rounded-md bg-primary px-4 text-[12px] font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50 lg:h-9"
        >
          {busy ? "Menyimpan…" : "Posting penerimaan"}
        </button>
      </div>
    </div>
  );
}
