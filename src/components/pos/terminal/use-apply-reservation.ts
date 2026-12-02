"use client";

import { useCallback, type Dispatch, type SetStateAction } from "react";
import { toast } from "sonner";
import { searchProductsAction } from "@/server/actions/pos";
import type { CartItem, ProductOption, TerminalReservation } from "@/components/pos/terminal-types";

/** Menautkan reservasi stok aktif ke transaksi terminal dan memasukkan produknya ke keranjang. */
export function useApplyReservation(params: {
  cache: Record<string, ProductOption>;
  selectedWarehouse: string;
  setReservationId: Dispatch<SetStateAction<string | null>>;
  setCart: Dispatch<SetStateAction<CartItem[]>>;
  addProduct: (product: ProductOption, packagingId?: string | null) => void;
}) {
  const { cache, selectedWarehouse, setReservationId, setCart, addProduct } = params;

  return useCallback(
    async (reservation: TerminalReservation) => {
      setReservationId(reservation.id);
      let product = cache[reservation.productId];
      if (!product) {
        const result = await searchProductsAction(reservation.productSku, selectedWarehouse, 0);
        if (result.ok) {
          const found = result.data.find((row) => row.id === reservation.productId);
          if (found) {
            product = {
              id: found.id,
              name: found.name,
              sku: found.sku,
              barcode: found.barcode,
              salePrice: found.salePrice,
              stock: Number((found as { stock?: string }).stock ?? 0),
              trackStock: (found as { trackStock?: boolean }).trackStock ?? true,
              trackSerial: found.trackSerial,
              packagings: found.packagings,
              unitCode: (found as { unitCode?: string | null }).unitCode ?? "PCS",
            };
          }
        }
      }
      if (!product) {
        toast.error("Produk reservasi tidak ditemukan di katalog gudang ini — tautan reservasi tetap dicatat.");
        return;
      }
      addProduct(product);
      const targetQty = Number(reservation.qty);
      if (Number.isFinite(targetQty) && targetQty > 0) {
        setCart((current) =>
          current.map((line) =>
            line.productId === reservation.productId && !line.packagingId
              ? { ...line, qty: targetQty }
              : line,
          ),
        );
      }
      toast.success(`Reservasi ${reservation.number} ditautkan — stok tereservasi dipakai untuk penjualan ini.`);
    },
    [addProduct, cache, selectedWarehouse, setCart, setReservationId],
  );
}
