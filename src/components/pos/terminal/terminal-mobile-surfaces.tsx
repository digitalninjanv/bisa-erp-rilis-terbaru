"use client";

import type { ComponentProps } from "react";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { CartPanel } from "@/components/pos/cart-panel";
import { MobilePayBar } from "@/components/pos/terminal/mobile-pay-bar";
import { PosCheckoutWorkspace } from "@/components/pos/terminal/pos-checkout-workspace";
import type { CartItem } from "@/components/pos/terminal-types";
import type { CSSProperties } from "react";

/**
 * Permukaan mobile terminal: sheet keranjang + bar bayar tetap. Dipisah
 * dari pos-terminal.tsx agar orkestrasi terminal tetap di bawah ratchet
 * 800 baris dan kontrak mobile hanya hidup di satu tempat.
 */
export function TerminalMobileSurfaces({
  mobileCartOpen,
  onMobileCartOpenChange,
  onCloseCart,
  submitting,
  paymentOpen,
  cartProps,
  openPayment,
  onHold,
  openDisabled,
  openLabel,
  sessionOpen,
  cart,
  total,
  lastItemName,
  themeStyle,
}: {
  mobileCartOpen: boolean;
  onMobileCartOpenChange: (open: boolean) => void;
  onCloseCart: () => void;
  submitting: boolean;
  paymentOpen: boolean;
  cartProps: ComponentProps<typeof CartPanel>;
  openPayment: () => void;
  onHold: () => void;
  openDisabled: boolean;
  openLabel: string;
  sessionOpen: boolean;
  cart: CartItem[];
  total: number;
  lastItemName: string | null;
  themeStyle: CSSProperties;
}) {
  return (
    <>
      <Sheet open={mobileCartOpen} onOpenChange={onMobileCartOpenChange}>
        <SheetContent
          side="bottom"
          overlayClassName="z-[70]"
          showCloseButton={false}
          style={{
            height: "92dvh",
            width: "100%",
            ...themeStyle,
          } as CSSProperties}
          aria-label="Keranjang dan pembayaran"
          className="pos-terminal-surface z-[71] w-full gap-3 overflow-x-hidden overflow-y-auto rounded-t-2xl bg-[var(--pos-canvas)] px-3 pb-0 pt-0 sm:mx-auto sm:max-w-[560px] lg:hidden"
        >
          <div inert={submitting}>
            <PosCheckoutWorkspace
              cartProps={cartProps}
              onOpenPayment={openPayment}
              onHold={onHold}
              openDisabled={openDisabled}
              openLabel={openLabel}
              sessionOpen={sessionOpen}
              mobile
              onClose={onCloseCart}
            />
          </div>
          <span className="sr-only" role="status">
            {submitting ? "Menyimpan transaksi…" : ""}
          </span>
        </SheetContent>
      </Sheet>

      <span className="sr-only" role="status">
        {submitting && !mobileCartOpen ? "Menyimpan transaksi…" : ""}
      </span>
      <div inert={submitting || paymentOpen} className="contents">
        <MobilePayBar
          cart={cart}
          total={total}
          openDisabled={openDisabled}
          openLabel={openLabel}
          sessionOpen={sessionOpen}
          onOpenPayment={openPayment}
          onHold={onHold}
          onOpenCart={() => onMobileCartOpenChange(true)}
          lastItemName={lastItemName}
        />
      </div>
    </>
  );
}
