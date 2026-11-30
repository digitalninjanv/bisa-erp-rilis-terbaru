"use client";

import { useEffect, useRef } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { Method, PaymentEntry } from "@/components/pos/terminal-types";

type NonCashConfirmation = { methodId: string; total: number } | null;

/**
 * Draft pembayaran per tab: mode, metode, nominal, dan konfirmasi
 * non-tunai tetap hidup saat kasir membuka sesi/retur/riwayat. Keranjang
 * sudah dipersistenkan terpisah; hook ini menutup bagian yang dulu hilang.
 * Nilai dibersihkan saat keranjang kosong dan oleh logout.
 */
export function usePosPaymentDraft(input: {
  companyId: string;
  userId: string;
  methods: Method[];
  cartCount: number;
  mode: "single" | "mixed";
  setMode: Dispatch<SetStateAction<"single" | "mixed">>;
  singleMethod: string;
  setSingleMethod: Dispatch<SetStateAction<string>>;
  entries: Record<string, PaymentEntry>;
  setEntries: Dispatch<SetStateAction<Record<string, PaymentEntry>>>;
  nonCashConfirmedFor: NonCashConfirmation;
  setNonCashConfirmedFor: Dispatch<SetStateAction<NonCashConfirmation>>;
}) {
  const key = `bisa.pos.payment.${input.companyId}.${input.userId}`;
  const loaded = useRef(false);

  useEffect(() => {
    if (loaded.current) return;
    loaded.current = true;
    try {
      const raw = window.sessionStorage.getItem(key);
      if (!raw) return;
      const draft = JSON.parse(raw) as {
        mode?: "single" | "mixed";
        singleMethod?: string;
        entries?: Record<string, PaymentEntry>;
        nonCashConfirmedFor?: NonCashConfirmation;
      };
      if (draft.mode === "single" || draft.mode === "mixed") input.setMode(draft.mode);
      if (
        draft.singleMethod &&
        input.methods.some((method) => method.id === draft.singleMethod)
      ) {
        input.setSingleMethod(draft.singleMethod);
      }
      if (draft.entries && typeof draft.entries === "object") {
        input.setEntries(draft.entries);
      }
      if (draft.nonCashConfirmedFor) {
        input.setNonCashConfirmedFor(draft.nonCashConfirmedFor);
      }
    } catch {
      // sessionStorage tidak tersedia atau draft rusak — mulai bersih.
    }
    // Hanya sekali saat mount; perubahan state berikutnya disimpan efek kedua.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!loaded.current) return;
    try {
      if (input.cartCount === 0) {
        window.sessionStorage.removeItem(key);
        return;
      }
      window.sessionStorage.setItem(
        key,
        JSON.stringify({
          mode: input.mode,
          singleMethod: input.singleMethod,
          entries: input.entries,
          nonCashConfirmedFor: input.nonCashConfirmedFor,
        }),
      );
    } catch {
      // Mode privat/kuota penuh: jangan ganggu alur kasir.
    }
  }, [
    input.cartCount,
    input.mode,
    input.singleMethod,
    input.entries,
    input.nonCashConfirmedFor,
    key,
  ]);
}
