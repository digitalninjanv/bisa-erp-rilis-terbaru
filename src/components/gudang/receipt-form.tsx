"use client";

import { useEffect, useRef, useState } from "react";
import { newUuid } from "@/lib/uuid";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus, X } from "lucide-react";
import { toast } from "sonner";
import { ReceiptAiScanButton } from "@/components/gudang/receipt-ai-apply";
import { receiveStockAction } from "@/server/actions/inventory/penerimaan";
import { listOpenPurchaseOrdersAction } from "@/server/actions/purchasing";
import {
  LineEditor,
  docLineBaseQty,
  docLineReceiptNet,
  type DocLine,
} from "@/components/gudang/line-editor";
import { d, formatIDR, formatQty } from "@/lib/money";
import { findPurchaseOrderPriceVariances } from "@/lib/purchase-order-price-variance";
import { fieldClass } from "@/components/blocks/field-classes";
import { Field } from "@/components/blocks/field";
import { ErrorSummary, type FormErrorItem } from "@/components/blocks/error-summary";
import { PartyCombobox } from "@/components/blocks/party-combobox";
import { UnsavedChangesGuard } from "@/components/blocks/use-unsaved-changes-guard";
import { DocumentForm, DocumentFormAdvanced } from "@/components/blocks/document-form";
import { ConfirmDialog } from "@/components/blocks/confirm-dialog";
import {
  SOURCE_OPTIONS,
  linesFromOrder,
  ReceiptAdvancedFields,
  ReceiptFormActions,
  ReceiptInvoiceReferenceField,
  ReceiptPrerequisites,
  ReceiptSummaryPanel,
  type OpenPurchaseOrder,
  type SourceChoice,
} from "@/components/gudang/receipt-form-parts";
import { DateField } from "@/components/date-field";
import { ReceiptConfirmations } from "@/components/gudang/receipt-confirmations";
import { useActionRunner } from "@/components/use-action-runner";
import {
  buildReceiptActionPayload,
  buildReceiptConfirmationDifferences,
  isReceiptDraftDirty,
  validateReceiptBasics,
} from "@/components/gudang/receipt-form-validation";
import { useReceiptFormChoices } from "@/components/gudang/receipt-form-choices";
import { NativeSelect } from "@/components/ui/native-select";

export function ReceiptForm({
  warehouses,
  supplierCount,
  paymentAccounts,
  defaultWarehouseId,
  today,
  taxRate = "0",
  taxInputMapped = false,
  initialPurchaseOrder = null,
  canPrice = false,
  preferenceScope,
}: {
  warehouses: { id: string; name: string }[];
  /** Jumlah pemasok aktif — untuk gate prasyarat, bukan daftar master. */
  supplierCount: number;
  paymentAccounts: { id: string; code: string; name: string }[];
  defaultWarehouseId?: string;
  today: string;
  /** Tarif PPN efektif perusahaan (persen); "0"/absen bila PPN nonaktif. */
  taxRate?: string;
  /** Akun PPN Masukan sudah dipetakan di Pengaturan. */
  taxInputMapped?: boolean;
  /** FIX-GDG Tahap 4 (GDG2-15): PO yang ditautkan dari halaman detail
   *  PO ("Terima barang") — form terbuka dengan pemasok & PO terpilih
   *  dan baris terisi dari sisa PO begitu daftar PO terbuka termuat. */
  initialPurchaseOrder?: { id: string; supplierId: string } | null;
  /** Izin ubah harga jual master (inventory.price). */
  canPrice?: boolean;
  /** Kunci penyimpanan pilihan terakhir (mis. company:user). */
  preferenceScope?: string;
}) {
  const router = useRouter();
  // Halaman penerimaan langsung menampilkan formulir; tombol
  // "Penerimaan baru" hanya relevan setelah pengguna menutup form.
  const [open, setOpen] = useState(true);
  // GDG3-06: satu kunci idempotensi per pembukaan form — submit ulang
  // (klik ganda / retry jaringan) mengembalikan dokumen pertama.
  // Diperbarui sesudah submit berhasil agar dokumen berikutnya baru.
  const [idempotencyKey, setIdempotencyKey] = useState(() => newUuid());
  const [sourceChoice, setSourceChoice] = useState<SourceChoice>("purchase_credit");
  const { warehouseId, setWarehouseId, paymentAccountId, setPaymentAccountId } =
    useReceiptFormChoices({
      preferenceScope,
      warehouseIds: warehouses.map((warehouse) => warehouse.id),
      defaultWarehouseId,
      paymentAccountIds: paymentAccounts.map((account) => account.id),
    });
  const [supplierId, setSupplierId] = useState(initialPurchaseOrder?.supplierId ?? "");
  // PPN dalam persen (0 = non-PPN). Harga baris diperlakukan DPP;
  // nominal PPN dihitung otomatis dan ditambahkan ke total.
  const [taxPercent, setTaxPercent] = useState(() =>
    d(taxRate || "0").gt(0) ? String(d(taxRate || "0").toNumber()) : "0",
  );
  const [supplierInvoiceNumber, setSupplierInvoiceNumber] = useState("");
  const [supplierInvoiceDate, setSupplierInvoiceDate] = useState("");
  const [supplierTaxInvoiceNumber, setSupplierTaxInvoiceNumber] = useState("");
  const [supplierTaxInvoiceDate, setSupplierTaxInvoiceDate] = useState("");
  const [taxPeriod, setTaxPeriod] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [date, setDate] = useState(today);
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<DocLine[]>([]);
  const { busy, run } = useActionRunner();
  const [formErrors, setFormErrors] = useState<FormErrorItem[]>([]);
  const [draftResetKey, setDraftResetKey] = useState(0);
  // G7/D-6: optional link to an open PO of the selected supplier. The
  // fetched list is tagged with its supplier so a stale list is never
  // offered after the supplier changes; changing supplier/source resets
  // the link in the change handlers below.
  const [purchaseOrderId, setPurchaseOrderId] = useState(initialPurchaseOrder?.id ?? "");
  const [pendingOrderId, setPendingOrderId] = useState<string | null>(null);
  const [openOrders, setOpenOrders] = useState<{ supplierId: string; orders: OpenPurchaseOrder[] }>({
    supplierId: "",
    orders: [],
  });
  // Nilai uang muka yang dipakai; field-nya mengurus saldo pemasok.
  const [advanceApplied, setAdvanceApplied] = useState("0");
  const [advanceResetKey, setAdvanceResetKey] = useState(0);
  const [hasAdvanceAvailable, setHasAdvanceAvailable] = useState(false);
  const [updateCatalogSalePrices, setUpdateCatalogSalePrices] = useState(false);

  // UX-02: baseline SELURUH field draf, bukan hanya baris/catatan.
  const draftValues = {
    sourceChoice,
    warehouseId,
    supplierId,
    paymentAccountId,
    taxPercent,
    supplierInvoiceNumber,
    supplierInvoiceDate,
    supplierTaxInvoiceNumber,
    supplierTaxInvoiceDate,
    taxPeriod,
    dueDate,
    date,
    notes,
    lines,
    purchaseOrderId,
    advanceApplied,
    updateCatalogSalePrices,
  };

  const isPurchase = sourceChoice === "purchase_credit" || sourceChoice === "purchase_cash";
  const isCashPurchase = sourceChoice === "purchase_cash";
  // UX-10: prasyarat dinilai SEBELUM pengguna mengisi baris.
  const missingSupplier = isPurchase && supplierCount === 0;
  const missingPaymentAccount = isCashPurchase && paymentAccounts.length === 0;
  const prerequisiteMissing = missingSupplier || missingPaymentAccount;
  // GUD-06: hanya pembelian dan bonus barang yang boleh membawa pemasok.
  // Stok awal/retur pelanggan/lainnya tidak boleh menjadi provenance retur.
  const supplierRelevant = isPurchase || sourceChoice === "bonus";
  const activeHint = SOURCE_OPTIONS.find((option) => option.value === sourceChoice)?.hint;
  const activeSourceLabel = SOURCE_OPTIONS.find((option) => option.value === sourceChoice)?.label;
  const visibleOpenOrders = openOrders.supplierId === supplierId ? openOrders.orders : [];
  // A-24 T3 (pola G2): panduan diminta · terkonfirmasi · selisih saat
  // penerimaan tertaut PO — sisa PO adalah "diminta"-nya.
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const isDirty = isReceiptDraftDirty(draftValues);
  function handleCancel() {
    if (isDirty) {
      setCancelConfirmOpen(true);
    } else {
      setOpen(false);
    }
  }
  const pickedOrder = visibleOpenOrders.find((order) => order.id === purchaseOrderId) ?? null;
  const expectedByProduct: Record<string, string> | undefined = pickedOrder
    ? Object.fromEntries(pickedOrder.lines.map((line) => [line.productId, line.remainingQty]))
    : undefined;
  const receivedQtyByProduct = new Map<string, ReturnType<typeof d>>();
  for (const line of lines) {
    receivedQtyByProduct.set(
      line.productId,
      (receivedQtyByProduct.get(line.productId) ?? d(0)).plus(docLineBaseQty(line)),
    );
  }
  const receiptDiffs = pickedOrder
    ? pickedOrder.lines
        .map((orderLine) => ({
          name: orderLine.productName,
          expected: d(orderLine.remainingQty),
          confirmed: receivedQtyByProduct.get(orderLine.productId) ?? d(0),
        }))
        .filter((row) => !row.confirmed.eq(row.expected))
    : [];
  const receiptPriceDiffs = pickedOrder
    ? findPurchaseOrderPriceVariances(
        pickedOrder.lines.map((line) => ({
          productId: line.productId,
          productName: line.productName,
          unitCost: line.unitCost,
        })),
        lines.map((line) => {
          const qty = docLineBaseQty(line);
          const net = docLineReceiptNet(line);
          return {
            productId: line.productId,
            name: line.name,
            qty: qty.toString(),
            stockUnitCost: qty.gt(0) ? net.div(qty).toString() : "0",
          };
        }),
      )
    : [];
  const confirmationDifferences = buildReceiptConfirmationDifferences(receiptDiffs);

  useEffect(() => {
    if (!isPurchase || !supplierId) return;
    let cancelled = false;
    listOpenPurchaseOrdersAction({ supplierId }).then((result) => {
      if (cancelled) return;
      const orders = result.ok ? (result.data as OpenPurchaseOrder[]) : [];
      setOpenOrders({ supplierId, orders });
      // GDG2-15: PO dari tautan "Terima barang" di detail PO diisi
      // otomatis SEKALI di sini (konteks async sesudah daftar terbuka
      // termuat — jalur data yang sama dengan memilih PO manual).
      if (initialPurchaseOrder && !autoPickedOrder.current) {
        const order = orders.find((row) => row.id === initialPurchaseOrder.id);
        if (order) {
          autoPickedOrder.current = true;
          setLines(linesFromOrder(order));
          toast.info(
            `Baris diisi dari sisa ${order.number}. Sesuaikan qty bila pengiriman sebagian.`,
          );
        }
      }
    });
    return () => {
      cancelled = true;
    };
    // initialPurchaseOrder & linesFromOrder stabil untuk masa hidup
    // form (prop tautan awal + fungsi murni).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supplierId, isPurchase]);

  function applyPurchaseOrder(orderId: string) {
    setPurchaseOrderId(orderId);
    const order = visibleOpenOrders.find((row) => row.id === orderId);
    if (!order) return;
    setLines(linesFromOrder(order));
    setPendingOrderId(null);
    toast.info(`Baris diisi dari sisa ${order.number}. Sesuaikan qty bila pengiriman sebagian.`);
  }

  function pickPurchaseOrder(orderId: string) {
    if (!orderId) {
      setPurchaseOrderId("");
      return;
    }
    if (lines.length > 0 && orderId !== purchaseOrderId) {
      setPendingOrderId(orderId);
      return;
    }
    applyPurchaseOrder(orderId);
  }

  // GDG2-15: penanda pengisian otomatis PO tautan awal (di effect
  // pemuat daftar PO terbuka di atas) — hanya sekali seumur form.
  const autoPickedOrder = useRef(false);

  function validateBasics() {
    const errs = validateReceiptBasics({
      warehouseId,
      isPurchase,
      isCashPurchase,
      supplierCount,
      supplierId,
      paymentAccountCount: paymentAccounts.length,
      paymentAccountId,
      sourceChoice,
      notes,
      lines,
      pickedOrder,
      receivedQtyByProduct,
    });
    setFormErrors(errs);
    if (errs.length > 0) {
      toast.error(errs[0].message);
      return false;
    }
    return true;
  }

  /**
   * Perbedaan jumlah atau harga terhadap PO harus dilihat sebelum posting.
   */
  function submit() {
    if (!validateBasics()) return;
    if (pickedOrder && (receiptDiffs.length > 0 || receiptPriceDiffs.length > 0)) {
      setConfirmOpen(true);
      return;
    }
    void doSubmit();
  }

  async function doSubmit(priceVarianceReason?: string) {
    const result = await run(
      receiveStockAction(
        buildReceiptActionPayload({
          warehouseId,
          idempotencyKey,
          isPurchase,
          isCashPurchase,
          sourceChoice,
          supplierRelevant,
          supplierId,
          purchaseOrderId,
          priceVarianceReason,
          paymentAccountId,
          supplierInvoiceNumber,
          supplierInvoiceDate,
          supplierTaxInvoiceNumber,
          supplierTaxInvoiceDate,
          taxPeriod,
          dueDate,
          taxPercent,
          taxInputMapped,
          advanceApplied,
          canPrice,
          updateCatalogSalePrices,
          date,
          notes,
          lines,
        }),
      ),
    );
    if (result === null) return;
    toast.success("Penerimaan barang tersimpan dan stok diperbarui.");
    setFormErrors([]);
    setIdempotencyKey(newUuid());
    setLines([]);
    setNotes("");
    setSupplierInvoiceNumber("");
    setSupplierInvoiceDate("");
    setSupplierTaxInvoiceNumber("");
    setSupplierTaxInvoiceDate("");
    setTaxPeriod("");
    setDueDate("");
    setPurchaseOrderId("");
    setTaxPercent(d(taxRate || "0").gt(0) ? String(d(taxRate || "0").toNumber()) : "0");
    setAdvanceApplied("0");
    setAdvanceResetKey((value) => value + 1);
    setDraftResetKey((value) => value + 1);
    router.refresh();
  }

  // A-25 U3: form penerimaan memakai DocumentForm bersama — kepala
  // inti (sumber, gudang, tanggal, pemasok, nomor faktur, PPN, dan
  // tautan PO) tetap dalam satu formulir; total hidup di rel ringkasan.
  // Kontrak e2e dijaga:
  // label "Sumber penerimaan", tombol "Posting penerimaan", dan teks
  // toast sukses tidak berubah.
  const total = lines.reduce((acc, line) => acc.plus(docLineReceiptNet(line)), d(0));
  const taxValue = d(taxPercent || "0").gt(0)
    ? total.mul(d(taxPercent || "0")).div(100).toDecimalPlaces(2)
    : d(0);
  const grandTotal = total.plus(taxValue);
  // Total qty ringkasan selalu SATUAN DASAR; total nilai memakai
  // qty × harga sebagaimana dimasukkan (jumlah faktur yang sama).
  const totalQty = lines.reduce((acc, line) => acc.plus(docLineBaseQty(line)), d(0));
  const warehouseName = warehouses.find((row) => row.id === warehouseId)?.name;
  const isTaxCustom =
    taxPercent !== (d(taxRate || "0").gt(0) ? String(d(taxRate || "0").toNumber()) : "0");
  const activeAdvancedCount =
    (supplierInvoiceDate ? 1 : 0) +
    (dueDate ? 1 : 0) +
    (d(advanceApplied).gt(0) ? 1 : 0) +
    (updateCatalogSalePrices ? 1 : 0) +
    (isTaxCustom ? 1 : 0);

  return (
    <div>
      <UnsavedChangesGuard values={draftValues} enabled={open} resetKey={draftResetKey} />
      {/* A-28 UI-5 (UX-A02): pita formulir tidak lagi menggandakan
          judul halaman — pola SectionTitle bare A-25 (POLA-02): yang
          tersisa hanya baris aksinya (tombol buka/tutup form, kontrak
          e2e "Penerimaan baru"). Penjelasan sumber penerimaan hidup
          di deskripsi PageHeader halaman. */}
      {open ? null : (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-4 py-2.5">
          <p className="min-w-0 text-[11px] text-muted-foreground">
            Catat barang masuk; stok dan jurnal dibuat saat diposting.
          </p>
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="inline-flex h-11 items-center gap-1.5 rounded-md bg-primary px-3 text-[12px] font-medium text-primary-foreground hover:bg-primary/90 lg:h-9"
          >
            <Plus className="size-3.5" /> Penerimaan baru
          </button>
        </div>
      )}

      {open ? (
        <>
          <DocumentForm
            className="mt-3"
            header={
              <div>
                <div className="flex items-start justify-between gap-2 border-b border-border px-4 py-2.5">
                  <div className="min-w-0">
                    <p className="text-[12px] font-semibold">Penerimaan baru</p>
                    <p className="text-[11px] text-muted-foreground">
                      Lengkapi dokumen, lalu posting untuk menambah stok dan jurnal.
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <ReceiptAiScanButton
                      setters={{
                        setSupplierId, setPurchaseOrderId, setSupplierInvoiceNumber,
                        setSupplierInvoiceDate, setDate, setDueDate, setTaxPercent, setNotes, setLines,
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => setOpen(false)}
                      aria-label="Tutup formulir"
                      className="grid size-11 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground lg:size-9"
                    >
                      <X className="size-4" />
                    </button>
                  </div>
                </div>
                <div className="space-y-3 p-4">
                {prerequisiteMissing ? (
                  <ReceiptPrerequisites
                    missingSupplier={missingSupplier}
                    missingPaymentAccount={missingPaymentAccount}
                  />
                ) : null}
                {formErrors.length > 0 ? <ErrorSummary errors={formErrors} /> : null}
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    1 · Dokumen &amp; tujuan
                  </p>
                  <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
                    Tentukan jenis penerimaan, gudang yang menerima, dan tanggal dokumen.
                  </p>
                </div>
                <div className="grid gap-2 sm:grid-cols-3">
                  <Field label="Sumber penerimaan" required>
                    <NativeSelect
                      id="receipt-source"
                      value={sourceChoice}
                      onChange={(event) => {
                        const next = event.target.value as SourceChoice;
                        const nextIsPurchase =
                          next === "purchase_credit" || next === "purchase_cash";
                        setSourceChoice(next);
                        setPurchaseOrderId("");
                        setAdvanceApplied("0");
                        // Sumber non-pembelian/non-bonus tidak boleh membawa
                        // pemasok default atau metadata faktur lama.
                        if (!nextIsPurchase && next !== "bonus") {
                          setSupplierId("");
                          setSupplierInvoiceNumber("");
                          setSupplierInvoiceDate("");
                          setSupplierTaxInvoiceNumber("");
                          setSupplierTaxInvoiceDate("");
                          setTaxPeriod("");
                          setDueDate("");
                        }
                        // Diskon hanya berlaku untuk pembelian; jangan
                        // biarkan nilai tersembunyi ikut terhitung saat
                        // sumber berganti ke stok awal/bonus/retur.
                        if (!nextIsPurchase) {
                          setLines((current) =>
                            current.map((line) =>
                              line.discountValue
                                ? { ...line, discountValue: "" }
                                : line,
                            ),
                          );
                        }
                      }}
                      className={fieldClass}
                    >
                      <optgroup label="Pembelian">
                        {SOURCE_OPTIONS.filter((option) => option.value.startsWith("purchase")).map(
                          (option) => (
                            <option key={option.value} value={option.value}>{option.label}</option>
                          ),
                        )}
                      </optgroup>
                      <optgroup label="Penerimaan lain">
                        {SOURCE_OPTIONS.filter((option) => !option.value.startsWith("purchase")).map(
                          (option) => (
                            <option key={option.value} value={option.value}>{option.label}</option>
                          ),
                        )}
                      </optgroup>
                    </NativeSelect>
                  </Field>
                  <Field label="Gudang tujuan" required>
                    <NativeSelect id="receipt-warehouse" value={warehouseId} onChange={(event) => setWarehouseId(event.target.value)} className={fieldClass}>
                      {warehouses.map((row) => (
                        <option key={row.id} value={row.id}>{row.name}</option>
                      ))}
                    </NativeSelect>
                  </Field>
                  <Field label="Tanggal" required>
                    <DateField value={date} onChange={setDate} className={fieldClass} aria-label="Tanggal penerimaan" />
                  </Field>
                </div>

                {activeHint ? (
                  <p className="text-[11px] leading-4 text-muted-foreground">{activeHint}</p>
                ) : null}
                {isPurchase ? (
                  <p className="text-[11px] leading-4 text-muted-foreground">
                    Retur barang ke pemasok?{" "}
                    <Link
                      href="/app/gudang/retur-pembelian"
                      className="font-medium text-primary hover:underline"
                    >
                      Buat retur pembelian
                    </Link>
                  </p>
                ) : null}

                <div className="border-t border-border pt-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    2 · Pemasok &amp; referensi barang datang
                  </p>
                  <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
                    {isPurchase
                      ? isCashPurchase
                        ? "Pilih pemasok, nomor surat jalan/faktur, dan akun Kas/Bank untuk pembayaran tunai. Tautan PO opsional."
                        : "Pilih pemasok dan isi nomor surat jalan/faktur untuk barang datang langsung. Tautan PO hanya jika ada pesanan sebelumnya."
                      : "Pemasok opsional untuk penerimaan non-pembelian / titipan."}
                  </p>
                </div>

                <div className="grid gap-2 sm:grid-cols-2 md:grid-cols-3">
                  {supplierRelevant ? (
                    <Field
                      label={`Pemasok ${isPurchase ? "" : "(opsional)"}`.trim()}
                      required={isPurchase}
                      hint={
                        lines.length > 0
                          ? "Kosongkan baris untuk mengganti pemasok."
                          : undefined
                      }
                    >
                      <PartyCombobox
                        id="receipt-supplier"
                        kind="supplier"
                        value={supplierId}
                        onChange={(next) => {
                          setSupplierId(next);
                          setPurchaseOrderId("");
                          setAdvanceApplied("0");
                          setHasAdvanceAvailable(false);
                        }}
                        disabled={lines.length > 0 || missingSupplier}
                        placeholder="Cari nama atau kode pemasok…"
                        aria-label="Pemasok penerimaan"
                        createHref="/app/gudang/pemasok"
                      />
                    </Field>
                  ) : null}

                  {isPurchase ? (
                    <ReceiptInvoiceReferenceField
                      value={supplierInvoiceNumber}
                      onChange={setSupplierInvoiceNumber}
                      onUseFollowUp={() =>
                        setSupplierInvoiceNumber(
                          `FAKTUR-MENYUSUL-${date}-${newUuid().slice(0, 4).toUpperCase()}`,
                        )
                      }
                    />
                  ) : null}

                  {isPurchase ? (
                    <Field label="Pesanan pembelian (opsional)">
                      <NativeSelect
                        id="receipt-purchase-order"
                        value={purchaseOrderId}
                        onChange={(event) => pickPurchaseOrder(event.target.value)}
                        className={fieldClass}
                        aria-label="Tautkan pesanan pembelian"
                      >
                        <option value="">— Tanpa PO (barang datang langsung) —</option>
                        {visibleOpenOrders.map((order) => (
                          <option key={order.id} value={order.id}>
                            {order.number} · {order.lines.length} produk belum diterima penuh
                          </option>
                        ))}
                      </NativeSelect>
                    </Field>
                  ) : null}

                  {isCashPurchase ? (
                    <Field label="Dibayar dari akun" required hint={missingPaymentAccount ? "Belum ada akun Kas/Bank aktif." : undefined}>
                      <NativeSelect
                        id="receipt-payment-account"
                        value={paymentAccountId}
                        onChange={(event) => setPaymentAccountId(event.target.value)}
                        disabled={missingPaymentAccount}
                        className={fieldClass}
                      >
                        {paymentAccounts.map((row) => (
                          <option key={row.id} value={row.id}>{row.code} — {row.name}</option>
                        ))}
                      </NativeSelect>
                    </Field>
                  ) : null}
                </div>

                {isPurchase && visibleOpenOrders.length > 0 ? (
                  <p className="text-[11px] leading-4 text-muted-foreground">
                    {visibleOpenOrders.length} PO terbuka untuk pemasok ini. Baris terisi otomatis dari sisa PO dan qty melebihi sisa ditolak server.
                  </p>
                ) : null}

                {isPurchase ? (
                  <DocumentFormAdvanced
                    title={
                      <span className="flex items-center gap-2">
                        <span>Faktur pemasok &amp; opsi lanjutan</span>
                        {activeAdvancedCount > 0 ? (
                          <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-foreground">
                            {activeAdvancedCount} aktif
                          </span>
                        ) : null}
                        {hasAdvanceAvailable && d(advanceApplied).lte(0) ? (
                          <span className="rounded bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-400">
                            DP tersedia
                          </span>
                        ) : null}
                      </span>
                    }
                    className="mt-2 rounded-lg border border-border/70 bg-muted/20 p-3"
                  >
                    <ReceiptAdvancedFields
                      supplierInvoiceDate={supplierInvoiceDate}
                      setSupplierInvoiceDate={setSupplierInvoiceDate}
                      supplierTaxInvoiceNumber={supplierTaxInvoiceNumber}
                      setSupplierTaxInvoiceNumber={setSupplierTaxInvoiceNumber}
                      supplierTaxInvoiceDate={supplierTaxInvoiceDate}
                      setSupplierTaxInvoiceDate={setSupplierTaxInvoiceDate}
                      taxPeriod={taxPeriod}
                      setTaxPeriod={setTaxPeriod}
                      dueDate={dueDate}
                      setDueDate={setDueDate}
                      isCashPurchase={isCashPurchase}
                      taxPercent={taxPercent}
                      setTaxPercent={setTaxPercent}
                      taxInputMapped={Boolean(taxInputMapped)}
                      taxValue={taxValue}
                      canPrice={Boolean(canPrice)}
                      updateCatalogSalePrices={updateCatalogSalePrices}
                      setUpdateCatalogSalePrices={setUpdateCatalogSalePrices}
                      supplierId={supplierId}
                      sourceChoice={sourceChoice}
                      advanceResetKey={advanceResetKey}
                      isPurchase={isPurchase}
                      grandTotal={grandTotal.toString()}
                      setAdvanceApplied={setAdvanceApplied}
                      setHasAdvanceAvailable={setHasAdvanceAvailable}
                    />
                  </DocumentFormAdvanced>
                ) : null}
                </div>
              </div>
            }
            summary={
              <ReceiptSummaryPanel
                grandTotal={grandTotal.toString()}
                taxValue={taxValue.toString()}
                taxPercent={taxPercent}
                advanceApplied={advanceApplied}
                activeSourceLabel={activeSourceLabel}
                warehouseName={warehouseName}
                lineCount={lines.length}
                totalQty={formatQty(totalQty)}
                purchaseOrderNumber={pickedOrder?.number}
                quantityDiffCount={receiptDiffs.length}
                priceDiffCount={receiptPriceDiffs.length}
              />
            }
            guide={
              <ul className="list-disc space-y-0.5 pl-4">
                <li>Akun lawan mengikuti sumber: pembelian kredit menjadi utang pemasok, tunai dibayar dari Kas/Bank, stok awal dari Modal.</li>
                <li>Produk terlacak batch wajib nomor batch; produk berseri wajib nomor seri sejumlah qty.</li>
                <li>Penerimaan tertaut PO tidak boleh melebihi sisa pesanan — kelebihan ditolak server.</li>
                <li>Selisih jumlah diringkas; perubahan harga dari PO wajib diberi alasan sebelum posting.</li>
              </ul>
            }
            actions={
              <ReceiptFormActions
                grandTotal={grandTotal.toString()}
                lineCount={lines.length}
                busy={busy}
                disabled={prerequisiteMissing}
                onCancel={handleCancel}
                onSubmit={submit}
              />
            }
          >
            <div className="space-y-3 p-4">
              <div className="flex flex-wrap items-end justify-between gap-2">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    3 · Barang diterima
                  </p>
                  <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
                    Pindai atau cari produk, lalu sesuaikan qty, batch/seri, dan harga bila perlu.
                  </p>
                </div>
                <p className="num text-[11px] text-muted-foreground">
                  {lines.length} baris · {formatQty(totalQty)} qty
                </p>
              </div>
              <div id="receipt-lines" tabIndex={-1} className="outline-none">
                <LineEditor
                  lines={lines}
                  onChange={setLines}
                  mode="receipt"
                  warehouseId={warehouseId}
                  expectedByProduct={expectedByProduct}
                  allowSalePrice={isPurchase && canPrice}
                  showDiscount={isPurchase}
                />
              </div>

              <Field
                label={sourceChoice === "other" ? "Alasan (wajib)" : "Catatan"}
                required={sourceChoice === "other"}
              >
                <input
                  id="receipt-notes"
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  className={fieldClass}
                  placeholder={
                    sourceChoice === "other"
                      ? "Alasan penerimaan ini…"
                      : "Keterangan pengiriman, kondisi barang…"
                  }
                />
              </Field>
            </div>
          </DocumentForm>

          <ReceiptConfirmations
            confirmOpen={confirmOpen}
            cancelOpen={cancelConfirmOpen}
            busy={busy}
            orderNumber={pickedOrder?.number}
            differences={confirmationDifferences}
            priceDifferences={receiptPriceDiffs.map((row) => ({
              name: row.name,
              expectedUnitCost: formatIDR(row.expectedUnitCost),
              receivedUnitCost: formatIDR(row.receivedUnitCost),
              differenceUnitCost: formatIDR(row.differenceUnitCost),
              differenceAmount: formatIDR(row.differenceAmount),
            }))}
            onConfirmDifference={(reason) => {
              setConfirmOpen(false);
              void doSubmit(reason);
            }}
            onCancelDifference={() => setConfirmOpen(false)}
            onDiscard={() => {
              setCancelConfirmOpen(false);
              setFormErrors([]);
              setDraftResetKey((value) => value + 1);
              setOpen(false);
            }}
            onContinue={() => setCancelConfirmOpen(false)}
          />

          <ConfirmDialog
            open={Boolean(pendingOrderId)}
            title="Ganti baris dengan pesanan pembelian?"
            description="Baris yang sudah diisi akan diganti dengan sisa pesanan pembelian. Qty, harga, dan produk yang sudah diketik akan hilang."
            confirmLabel="Ganti baris"
            onConfirm={() => {
              if (pendingOrderId) applyPurchaseOrder(pendingOrderId);
            }}
            onCancel={() => setPendingOrderId(null)}
          />
        </>
      ) : null}
    </div>
  );
}
