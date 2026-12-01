"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ConfirmDialog } from "@/components/blocks/confirm-dialog";

/**
 * UX-02 (audit 2026-11-30): guard draf untuk form dokumen panjang.
 *
 * Sebelumnya hanya opname/jurnal/pengaturan yang memperingatkan saat
 * perubahan belum disimpan. Hook ini menyatukan perilakunya:
 * - `beforeunload` menahan refresh/tutup tab saat form kotor;
 * - `UnsavedChangesGuard` menahan klik tautan internal (sidebar/back)
 *   dan meminta konfirmasi lewat ConfirmDialog bersama — bukan dialog
 *   bawaan peramban yang tidak bertema dan tidak dapat diakses.
 * - baseline diambil dari SELURUH nilai field yang diberikan pemanggil,
 *   bukan hanya baris/catatan.
 *
 * Pemanggil menaikkan `resetKey` sesudah simpan/buang berhasil agar
 * baseline berpindah ke keadaan form yang baru tanpa race dengan
 * pembaruan state React.
 */
export function snapshotFormValues(values: unknown): string {
  return JSON.stringify(values ?? null);
}

export function isFormDirty(baseline: string | null, current: unknown): boolean {
  if (baseline === null) return false;
  return baseline !== snapshotFormValues(current);
}

const DEFAULT_MESSAGE =
  "Ada perubahan yang belum disimpan. Tinggalkan halaman dan buang isian?";

export function useUnsavedChangesGuard({
  values,
  enabled = true,
  resetKey = 0,
  onNavigationAttempt,
}: {
  /** Seluruh field formulir yang dianggap bagian draf. */
  values: unknown;
  /** Guard hanya aktif saat form terbuka/berisi. */
  enabled?: boolean;
  /** Naikkan sesudah simpan/buang agar baseline diperbarui. */
  resetKey?: number;
  message?: string;
  /** Dipanggil saat tautan internal diklik ketika draf kotor. */
  onNavigationAttempt?: (href: string) => void;
}) {
  const baselineRef = useRef<string | null>(null);
  const dirtyRef = useRef(false);
  const lastResetRef = useRef(resetKey);
  const wasEnabledRef = useRef(false);

  // Baseline baru diambil saat form pertama kali aktif atau saat
  // pemanggil menandai simpan/buang (resetKey berubah).
  useEffect(() => {
    if (!enabled) {
      wasEnabledRef.current = false;
      baselineRef.current = null;
      dirtyRef.current = false;
      return;
    }
    if (!wasEnabledRef.current || lastResetRef.current !== resetKey) {
      baselineRef.current = snapshotFormValues(values);
      wasEnabledRef.current = true;
      lastResetRef.current = resetKey;
      dirtyRef.current = false;
      return;
    }
    dirtyRef.current = isFormDirty(baselineRef.current, values);
  }, [enabled, resetKey, values]);

  useEffect(() => {
    if (!enabled) return;
    function onBeforeUnload(event: BeforeUnloadEvent) {
      if (!dirtyRef.current) return;
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [enabled]);

  useEffect(() => {
    const attempt = onNavigationAttempt;
    if (!enabled || !attempt) return;
    function onClick(event: MouseEvent) {
      if (!attempt || !dirtyRef.current) return;
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target;
      const anchor =
        target instanceof Element ? target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!anchor) return;
      if (anchor.target === "_blank" || anchor.hasAttribute("download")) return;
      const href = anchor.getAttribute("href");
      if (!href || href.startsWith("#") || href.startsWith("mailto:") || href.startsWith("tel:")) {
        return;
      }
      let sameOrigin = true;
      try {
        sameOrigin = new URL(href, window.location.href).origin === window.location.origin;
      } catch {
        sameOrigin = false;
      }
      if (!sameOrigin) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      attempt(href);
    }
    // Fase capture: hentikan navigasi Link Next sebelum router bekerja.
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [enabled, onNavigationAttempt]);

}

/**
 * Guard siap pakai: pasang di form dan berikan seluruh nilai field.
 * Menampilkan ConfirmDialog bersama saat pengguna mencoba meninggalkan
 * halaman dengan draf kotor.
 */
export function UnsavedChangesGuard({
  values,
  enabled = true,
  resetKey = 0,
  message = DEFAULT_MESSAGE,
}: {
  values: unknown;
  enabled?: boolean;
  resetKey?: number;
  message?: string;
}) {
  const router = useRouter();
  const [pendingHref, setPendingHref] = useState<string | null>(null);

  useUnsavedChangesGuard({
    values,
    enabled,
    resetKey,
    onNavigationAttempt: setPendingHref,
  });

  return (
    <ConfirmDialog
      open={pendingHref !== null}
      title="Tinggalkan halaman dengan draf belum disimpan?"
      description={message}
      confirmLabel="Tinggalkan & buang isian"
      cancelLabel="Tetap di sini"
      danger
      onConfirm={() => {
        const href = pendingHref;
        setPendingHref(null);
        if (href) router.push(href);
      }}
      onCancel={() => setPendingHref(null)}
    />
  );
}
