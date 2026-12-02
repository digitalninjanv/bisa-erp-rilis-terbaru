"use client";

import { useEffect, type ComponentProps, type CSSProperties, type RefObject } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { PaymentPanel } from "@/components/pos/payment-panel";

type PaymentPanelProps = ComponentProps<typeof PaymentPanel>;

/**
 * Panel pembayaran fokus: baru muncul setelah kasir menekan Bayar.
 * Dialog di-portal ke body, jadi token warna POS dikirim eksplisit
 * (pos-terminal-surface + themeStyle) agar tidak kehilangan palet.
 */
export function PaymentDialog({
  open,
  onOpenChange,
  onClose,
  themeStyle,
  tenderedInputId = "pos-tendered-input",
  finalFocus,
  ...panelProps
}: Omit<
  PaymentPanelProps,
  "embedded" | "onClose" | "themeStyle" | "tenderedInputId"
> & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onClose: () => void;
  themeStyle?: CSSProperties;
  tenderedInputId?: string;
  finalFocus?: RefObject<HTMLElement | null>;
}) {
  const { setHoldOpen, ...panel } = panelProps;
  const cashActive = panel.single?.type === "cash";

  useEffect(() => {
    if (!open) return;
    const frame = window.requestAnimationFrame(() => {
      const input = document.getElementById(tenderedInputId) as HTMLInputElement | null;
      input?.focus();
      input?.select();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, tenderedInputId, panel.singleMethod]);

  function handleDialogKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key === "F4") {
      const input = document.getElementById(tenderedInputId) as HTMLInputElement | null;
      if (input) {
        event.preventDefault();
        input.focus();
        input.select();
      }
      return;
    }
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "F9" || (event.key === "Enter" && cashActive)) {
      const target = event.target as HTMLElement | null;
      if (event.key === "Enter" && (target?.tagName === "BUTTON" || target?.tagName === "A")) return;
      if (panel.payDisabled) return;
      event.preventDefault();
      void panel.checkout();
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="pos-terminal-surface max-h-[92dvh] max-w-[calc(100%-2rem)] gap-0 overflow-y-auto bg-[var(--pos-panel)] p-0 sm:max-w-md"
        style={themeStyle}
        showCloseButton={false}
        onKeyDown={handleDialogKeyDown}
        finalFocus={finalFocus}
      >
        <DialogTitle className="sr-only">Pembayaran</DialogTitle>
        <PaymentPanel
          {...panel}
          embedded
          onClose={onClose}
          themeStyle={themeStyle}
          tenderedInputId={tenderedInputId}
          setHoldOpen={(value) => {
            onClose();
            setHoldOpen(value);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
