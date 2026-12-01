import { d, formatQty, type Decimal } from "@/lib/money";
import { docLineBaseQty, type DocLine } from "@/components/gudang/line-editor";
import type { OpenPurchaseOrder } from "@/components/gudang/receipt-form-parts";
import type { FormErrorItem } from "@/components/blocks/error-summary";

/**
 * UX-02: deteksi kotor memakai SELURUH field draf, bukan hanya
 * baris/catatan — supplier, tanggal faktur, PPN, dan tautan PO ikut.
 */
export function isReceiptDraftDirty(input: {
  lines: DocLine[];
  notes: string;
  supplierId: string;
  supplierInvoiceNumber: string;
  supplierInvoiceDate: string;
  supplierTaxInvoiceNumber: string;
  supplierTaxInvoiceDate: string;
  taxPeriod: string;
  dueDate: string;
  purchaseOrderId: string;
  advanceApplied: string;
  updateCatalogSalePrices: boolean;
}): boolean {
  return (
    input.lines.length > 0 ||
    input.notes.trim() !== "" ||
    input.supplierId !== "" ||
    input.supplierInvoiceNumber.trim() !== "" ||
    input.supplierInvoiceDate !== "" ||
    input.supplierTaxInvoiceNumber.trim() !== "" ||
    input.supplierTaxInvoiceDate !== "" ||
    input.taxPeriod !== "" ||
    input.dueDate !== "" ||
    input.purchaseOrderId !== "" ||
    input.advanceApplied !== "0" ||
    input.updateCatalogSalePrices
  );
}

/**
 * UX-08 (audit 2026-11-30): validasi penerimaan mengumpulkan SEMUA
 * kesalahan sekaligus untuk ErrorSummary, bukan toast satu per satu.
 */
export function validateReceiptBasics({
  warehouseId,
  isPurchase,
  isCashPurchase,
  supplierCount,
  supplierId,
  paymentAccountCount,
  paymentAccountId,
  sourceChoice,
  notes,
  lines,
  pickedOrder,
  receivedQtyByProduct,
}: {
  warehouseId: string;
  isPurchase: boolean;
  isCashPurchase: boolean;
  supplierCount: number;
  supplierId: string;
  paymentAccountCount: number;
  paymentAccountId: string;
  sourceChoice: string;
  notes: string;
  lines: DocLine[];
  pickedOrder: OpenPurchaseOrder | null;
  receivedQtyByProduct: Map<string, ReturnType<typeof d>>;
}): FormErrorItem[] {
  const errs: FormErrorItem[] = [];
  if (!warehouseId) {
    errs.push({ field: "receipt-warehouse", message: "Pilih gudang tujuan." });
  }
  if (isPurchase && supplierCount === 0) {
    errs.push({
      field: "receipt-supplier",
      message: "Belum ada pemasok aktif. Tambahkan pemasok atau pilih sumber penerimaan non-pembelian.",
    });
  }
  if (isPurchase && !supplierId) {
    errs.push({ field: "receipt-supplier", message: "Pilih pemasok untuk penerimaan pembelian." });
  }
  if (isCashPurchase && paymentAccountCount === 0) {
    errs.push({
      field: "receipt-payment-account",
      message: "Belum ada akun Kas/Bank. Atur akun pembayaran di Pengaturan.",
    });
  }
  if (isCashPurchase && !paymentAccountId) {
    errs.push({
      field: "receipt-payment-account",
      message: "Pilih akun Kas/Bank untuk pembelian tunai.",
    });
  }
  if (sourceChoice === "other" && notes.trim().length === 0) {
    errs.push({ field: "receipt-notes", message: "Alasan wajib ditulis di catatan untuk sumber Lainnya." });
  }
  if (lines.length === 0) {
    errs.push({ field: "receipt-lines", message: "Tambahkan minimal satu produk." });
  }
  if (pickedOrder) {
    const allowedProducts = new Set(pickedOrder.lines.map((line) => line.productId));
    const outsideOrder = lines.find((line) => !allowedProducts.has(line.productId));
    if (outsideOrder) {
      errs.push({
        field: "receipt-lines",
        message: `${outsideOrder.name} tidak tercantum pada PO ${pickedOrder.number}. Hapus baris atau lepaskan tautan PO.`,
      });
    }
    const overReceived = pickedOrder.lines.find((line) =>
      (receivedQtyByProduct.get(line.productId) ?? d(0)).gt(d(line.remainingQty)),
    );
    if (overReceived) {
      errs.push({
        field: "receipt-lines",
        message: `Jumlah ${overReceived.productName} melebihi sisa PO (${formatQty(overReceived.remainingQty)}). Kurangi qty sebelum posting.`,
      });
    }
  }
  const missingBatch = lines.find((line) => line.trackBatch && !line.batchNumber?.trim());
  if (missingBatch) {
    errs.push({
      field: "receipt-lines",
      message: `Nomor batch wajib diisi untuk ${missingBatch.name} karena produk ini dilacak per batch.`,
    });
  }
  const parseSerials = (text?: string) =>
    (text ?? "")
      .split(/[\n,]/)
      .map((value) => value.trim())
      .filter(Boolean);
  const badSerial = lines.find(
    (line) =>
      line.trackSerial &&
      parseSerials(line.serialNumbersText).length !== docLineBaseQty(line).toNumber(),
  );
  if (badSerial) {
    errs.push({
      field: "receipt-lines",
      message: `Jumlah nomor seri untuk ${badSerial.name} harus persis qty satuan dasar (${formatQty(docLineBaseQty(badSerial))}).`,
    });
  }
  return errs;
}

export function buildReceiptActionPayload(input: {
  warehouseId: string;
  idempotencyKey: string;
  isPurchase: boolean;
  isCashPurchase: boolean;
  sourceChoice: "purchase_credit" | "purchase_cash" | "opening" | "bonus" | "customer_return" | "other";
  supplierRelevant: boolean;
  supplierId: string;
  purchaseOrderId: string;
  priceVarianceReason?: string;
  paymentAccountId: string;
  supplierInvoiceNumber: string;
  supplierInvoiceDate: string;
  supplierTaxInvoiceNumber: string;
  supplierTaxInvoiceDate: string;
  taxPeriod: string;
  dueDate: string;
  taxPercent: string;
  taxInputMapped: boolean;
  advanceApplied: string;
  canPrice: boolean;
  updateCatalogSalePrices: boolean;
  date: string;
  notes: string;
  lines: DocLine[];
}) {
  const parseSerials = (text?: string) =>
    (text ?? "")
      .split(/[\n,]/)
      .map((value) => value.trim())
      .filter(Boolean);
  return {
    warehouseId: input.warehouseId,
    idempotencyKey: input.idempotencyKey,
    source:
      input.isPurchase ||
      input.sourceChoice === "purchase_credit" ||
      input.sourceChoice === "purchase_cash"
        ? ("purchase" as const)
        : input.sourceChoice,
    supplierId: input.supplierRelevant && input.supplierId ? input.supplierId : undefined,
    purchaseOrderId: input.isPurchase && input.purchaseOrderId ? input.purchaseOrderId : undefined,
    priceVarianceReason: input.priceVarianceReason || undefined,
    paymentAccountId: input.isCashPurchase ? input.paymentAccountId : undefined,
    supplierInvoiceNumber:
      input.isPurchase && input.supplierInvoiceNumber.trim()
        ? input.supplierInvoiceNumber.trim()
        : undefined,
    supplierInvoiceDate:
      input.isPurchase && input.supplierInvoiceDate ? input.supplierInvoiceDate : undefined,
    supplierTaxInvoiceNumber:
      input.isPurchase && input.supplierTaxInvoiceNumber.trim()
        ? input.supplierTaxInvoiceNumber.trim()
        : undefined,
    supplierTaxInvoiceDate:
      input.isPurchase && input.supplierTaxInvoiceDate ? input.supplierTaxInvoiceDate : undefined,
    taxPeriod: input.isPurchase && input.taxPeriod.trim() ? input.taxPeriod.trim() : undefined,
    dueDate: input.isPurchase && input.dueDate ? input.dueDate : undefined,
    taxPercent:
      input.isPurchase && input.taxInputMapped
        ? input.taxPercent.trim() === ""
          ? "0"
          : input.taxPercent
        : undefined,
    advanceAmount:
      input.isPurchase && d(input.advanceApplied).gt(0) ? input.advanceApplied : undefined,
    updateCatalogSalePrices:
      input.isPurchase && input.canPrice ? input.updateCatalogSalePrices : false,
    date: input.date,
    notes: input.notes || undefined,
    lines: input.lines.map((line) => ({
      productId: line.productId,
      qty: line.qty,
      unitCost: line.unitCost,
      discountType:
        input.isPurchase && line.discountValue
          ? ((line.discountType ?? "percent") as "percent" | "nominal")
          : undefined,
      discountValue: input.isPurchase && line.discountValue ? line.discountValue : undefined,
      salePrice:
        input.isPurchase && input.canPrice && line.salePrice ? line.salePrice : undefined,
      packagingId: line.packagingId || undefined,
      batchNumber: line.trackBatch ? line.batchNumber?.trim() || undefined : undefined,
      expiryDate: line.trackBatch && line.expiryDate ? line.expiryDate : undefined,
      serialNumbers: line.trackSerial ? parseSerials(line.serialNumbersText) : undefined,
    })),
  };
}

/** Ringkasan diminta/diterima untuk dialog konfirmasi selisih PO. */
export function buildReceiptConfirmationDifferences(
  rows: ReadonlyArray<{ name: string; expected: Decimal; confirmed: Decimal }>,
) {
  return rows.map((row) => {
    const difference = row.confirmed.minus(row.expected);
    return {
      name: row.name,
      requested: formatQty(row.expected),
      received: formatQty(row.confirmed),
      status: difference.eq(0)
        ? "pas"
        : difference.lt(0)
          ? `kurang ${formatQty(difference.negated())}`
          : row.expected.eq(0)
            ? "baris di luar PO"
            : `lebih ${formatQty(difference)}`,
    };
  });
}
