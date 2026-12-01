import type { OfflineSalePayload } from "@/lib/pos-offline";
import { paymentRequestFingerprint } from "@/server/idempotency";

/** Match a web checkout whose response was lost before the sale entered the offline queue. */
export function matchesWebCheckoutFingerprint(
  companyId: string,
  userId: string,
  item: OfflineSalePayload,
  fingerprint: string | null | undefined,
): boolean {
  if (!fingerprint) return false;
  const lineVariants = item.lines.map(({ productId, qty, packagingId, discountType, discountValue, promotionId, promotionVersion, serialNumbers }) => {
    const base = {
      productId, qty: String(qty), packagingId: packagingId ?? null,
      discountType: discountType ?? null, discountValue: discountValue ?? 0,
      serialNumbers,
    };
    // Terminal web baru selalu mengirim kunci promo (null bila tidak
    // dipakai); payload/checkout lama tidak mengenal kunci itu. Kedua
    // bentuk harus diakui sebagai checkout yang sama.
    return [
      base,
      { ...base, promotionId: promotionId ?? null, promotionVersion: promotionVersion ?? null },
    ];
  });
  for (const variantIndex of [0, 1]) {
    const lines = lineVariants.map((variants) => variants[variantIndex]);
    for (const canDiscount of [false, true]) {
      if (fingerprint === paymentRequestFingerprint({
        companyId,
        userId,
        warehouseId: item.warehouseId,
        customerId: item.customerId ?? undefined,
        dueDate: item.dueDate ?? undefined,
        groupId: item.groupId ?? null,
        reservationId: item.reservationId ?? null,
        heldSaleId: item.heldSaleId ?? null,
        idempotencyKey: item.clientKey,
        canDiscount,
        lines,
        payments: item.payments,
      })) return true;
    }
  }
  return false;
}

export function offlineSaleRequestFingerprint(item: OfflineSalePayload): string {
  return paymentRequestFingerprint({
    channel: "offline",
    warehouseId: item.warehouseId,
    heldSaleId: item.heldSaleId ?? null,
    groupId: item.groupId ?? null,
    customerId: item.customerId ?? null,
    dueDate: item.dueDate ?? null,
    date: item.date,
    lines: item.lines,
    payments: item.payments,
    cashierId: item.cashierId ?? null,
    originSessionId: item.originSessionId ?? null,
    deviceId: item.deviceId ?? null,
    expectedTotal: item.expectedTotal ?? null,
  });
}
