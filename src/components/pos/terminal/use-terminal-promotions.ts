import { useCallback, useMemo } from "react";
import { toast } from "sonner";
import {
  eligiblePromotions,
  promotionDiscountForLine,
  type PromotionRule,
} from "@/lib/pos/promotions";
import {
  cartLineBaseQty,
  cartLineKey,
  type CartItem,
  type ProductOption,
} from "@/components/pos/terminal-types";
import type { QuoteResultPublic } from "@/server/pos";

type QuoteLineFn = (
  productId: string,
  packagingId?: string | null,
) => QuoteResultPublic["lines"][number] | null;

export function useTerminalPromotions(params: {
  promotions: PromotionRule[];
  cart: CartItem[];
  cache: Record<string, ProductOption>;
  quoteLine: QuoteLineFn;
  setLinePromotion: (key: string, promotion: PromotionRule | null) => void;
}) {
  const { promotions, cart, cache, quoteLine, setLinePromotion } = params;

  const availablePromotions = useMemo(() => {
    if (promotions.length === 0 || cart.length === 0) return [];
    const promotionLines = cart.map((line) => {
      const cached = cache[line.productId];
      const qLine = quoteLine(line.productId, line.packagingId);
      return {
        productId: line.productId,
        qty: cartLineBaseQty(line, cached),
        // POS-06: minimum promo dinilai dari harga normal (bruto),
        // sama dengan server — bukan harga kelompok yang sudah diskon.
        unitPrice: qLine ? qLine.unitPrice : Number(cached?.salePrice ?? 0),
        discountType: line.discountType ?? null,
        discountValue: line.discountValue ?? 0,
        promotionId: line.promotionId ?? null,
      };
    });
    return eligiblePromotions(promotionLines, promotions);
  }, [promotions, cart, cache, quoteLine]);

  const applyPromotion = useCallback(
    (promo: PromotionRule) => {
      let applied = 0;
      for (const item of cart) {
        const cached = cache[item.productId];
        const qLine = quoteLine(item.productId, item.packagingId);
        const disc = promotionDiscountForLine(
          {
            productId: item.productId,
            qty: cartLineBaseQty(item, cached),
            unitPrice: qLine ? qLine.unitPrice : Number(cached?.salePrice ?? 0),
            discountType: item.discountType ?? null,
            discountValue: item.discountValue ?? 0,
            promotionId: item.promotionId ?? null,
          },
          promo,
        );
        if (!disc) continue;
        // POS-06: promo dipasang sebagai promoId/versi — server yang
        // menghitung nominalnya, sehingga promo di atas ambang manual
        // tidak lagi salah dinilai sebagai diskon kasir.
        setLinePromotion(cartLineKey(item), promo);
        applied += 1;
      }
      if (applied > 0) {
        toast.success(`Promo "${promo.name}" diterapkan ke ${applied} baris.`);
      }
    },
    [cart, cache, quoteLine, setLinePromotion],
  );

  return { availablePromotions, applyPromotion };
}
