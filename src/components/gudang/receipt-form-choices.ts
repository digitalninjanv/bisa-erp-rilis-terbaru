"use client";

import {
  rememberedChoiceKey,
  useRememberedChoice,
} from "@/components/blocks/use-remembered-choice";

/**
 * Pilihan terakhir form penerimaan (gudang tujuan & akun pembayaran).
 * Dipisah dari `receipt-form.tsx` agar berkas form tetap di bawah
 * plafon ukuran; perilaku persis sama dengan memanggil hook langsung.
 */
export function useReceiptFormChoices(input: {
  preferenceScope?: string;
  warehouseIds: readonly string[];
  defaultWarehouseId?: string;
  paymentAccountIds: readonly string[];
}) {
  const [warehouseId, setWarehouseId] = useRememberedChoice({
    storageKey: rememberedChoiceKey(input.preferenceScope, "receipt.warehouse"),
    validIds: input.warehouseIds,
    fallback: input.defaultWarehouseId || input.warehouseIds[0] || "",
  });
  const [paymentAccountId, setPaymentAccountId] = useRememberedChoice({
    storageKey: rememberedChoiceKey(input.preferenceScope, "receipt.payment-account"),
    validIds: input.paymentAccountIds,
    fallback: input.paymentAccountIds[0] ?? "",
  });
  return { warehouseId, setWarehouseId, paymentAccountId, setPaymentAccountId };
}
