"use client";

import { useCallback, useSyncExternalStore } from "react";

/**
 * Pilihan terakhir per pengguna/perangkat untuk form harian.
 *
 * Kasir/operator biasanya memakai gudang, akun kas, atau rekening yang
 * sama sepanjang shift. Mengingat pilihan terakhir menghemat dua-tiga
 * pilihan di setiap dokumen tanpa mengubah default server: nilai yang
 * tersimpan hanya dipakai bila id-nya masih ada di daftar opsi (akun
 * nonaktif/terhapus otomatis jatuh ke default).
 *
 * Implementasi memakai `useSyncExternalStore` agar render server tetap
 * memakai default (tidak ada hydration mismatch); nilai tersimpan baru
 * diterapkan setelah hidrasi.
 */

const STORAGE_PREFIX = "bisa.choice.";
const CHANGE_EVENT = "bisa:remembered-choice";

type ChoiceStorage = Pick<Storage, "getItem" | "setItem">;

export function rememberedChoiceKey(scope: string | null | undefined, key: string): string {
  const prefix = scope ? `${scope}.` : "";
  return `${STORAGE_PREFIX}${prefix}${key}`;
}

export function readRememberedChoice(
  storageKey: string,
  validIds: readonly string[],
  storage: ChoiceStorage | null = typeof window === "undefined" ? null : window.localStorage,
): string | null {
  if (!storage) return null;
  try {
    const stored = storage.getItem(storageKey);
    if (!stored || !validIds.includes(stored)) return null;
    return stored;
  } catch {
    return null;
  }
}

export function writeRememberedChoice(
  storageKey: string,
  value: string,
  storage: ChoiceStorage | null = typeof window === "undefined" ? null : window.localStorage,
): void {
  if (!storage) return;
  try {
    storage.setItem(storageKey, value);
  } catch {
    // localStorage penuh/diblokir: pilihan tetap berlaku untuk render ini.
  }
}

export function useRememberedChoice(input: {
  storageKey: string;
  validIds: readonly string[];
  fallback: string;
}): readonly [string, (id: string) => void] {
  const { storageKey, validIds, fallback } = input;
  const subscribe = useCallback((onChange: () => void) => {
    const listener = () => onChange();
    window.addEventListener("storage", listener);
    window.addEventListener(CHANGE_EVENT, listener);
    return () => {
      window.removeEventListener("storage", listener);
      window.removeEventListener(CHANGE_EVENT, listener);
    };
  }, []);
  const getSnapshot = () => readRememberedChoice(storageKey, validIds) ?? fallback;
  const getServerSnapshot = () => fallback;
  const value = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const choose = useCallback(
    (id: string) => {
      writeRememberedChoice(storageKey, id);
      window.dispatchEvent(new Event(CHANGE_EVENT));
    },
    [storageKey],
  );
  return [value, choose] as const;
}
