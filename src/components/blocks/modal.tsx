/**
 * A-26 Q7 (P-10/D-12): rumah bersama chrome modal form (backdrop
 * `fixed inset-0 z-[80]`, panel max-w-xl, footer Batal/Simpan).
 * Implementasi dipindah apa adanya dari
 * `pengaturan/forms/shared.tsx` — berkas itu kini me-re-export dari
 * sini agar pemanggil Pengaturan tidak berubah; duplikat lokal di
 * `gudang/partner-forms.tsx` dihapus dan memakai komponen ini.
 *
 * G1 (FRM-01): perilaku tutup diseragamkan dengan ConfirmDialog —
 * tombol Escape dan klik pada latar menutup dialog (keduanya
 * dinonaktifkan selama `busy`), agar tidak ada lagi perbedaan
 * perilaku tutup antar-form yang dulu hidup di overlay racikan.
 * Lapisan resmi: Modal z-[80]; ConfirmDialog z-[90] selalu di atasnya
 * karena dialog konfirmasi bisa dibuka dari dalam modal.
 *
 * UX-15 (2026-11-30): Modal TIDAK lagi memfokuskan input pertama secara
 * default. Fokus awal jatuh ke panel dialog (tabIndex -1) agar pembaca
 * layar mengumumkan konteks, sementara formulir biasa tidak mencuri
 * fokus ke kolom pertama. Hanya permukaan pindai yang boleh meminta
 * fokus langsung ke kontrol pertama lewat `autoFocusFirst`.
 */
"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** Kontrol yang layak menerima fokus awal pada form pindai. */
export const MODAL_AUTO_FOCUS_SELECTOR =
  'input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Keputusan fokus awal Modal, dipisah agar dapat diuji tanpa DOM:
 * modal biasa (false) tidak pernah memilih input pertama; form pindai
 * (true) memilih kontrol pertama di dalam panel.
 */
export function initialModalFocusTarget(
  panel: Pick<HTMLElement, "querySelectorAll">,
  autoFocusFirst: boolean,
): HTMLElement | null {
  if (!autoFocusFirst) return null;
  return panel.querySelectorAll<HTMLElement>(MODAL_AUTO_FOCUS_SELECTOR)[0] ?? null;
}

export function Modal({
  title,
  children,
  onClose,
  onSubmit,
  busy,
  wide,
  submitLabel = "Simpan",
  busyLabel = "Menyimpan…",
  submitDisabled = false,
  footer,
  autoFocusFirst = false,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  /** Wajib kecuali `footer` kustom diberikan. */
  onSubmit?: () => void;
  busy: boolean;
  /** UX-15: opt-in KHUSUS form pindai — fokuskan kontrol pertama saat
      terbuka. Default false: fokus awal ke panel dialog, bukan input. */
  autoFocusFirst?: boolean;
  /** Panel lebar (mis. editor peran berdampingan): max-w-2xl. */
  wide?: boolean;
  /** Label tombol utama bila aksinya bukan menyimpan biasa
      (mis. "Posting kasbon", "Buat pembalik") — G1/FRM-01. */
  submitLabel?: string;
  busyLabel?: string;
  /** Nonaktifkan tombol utama di luar keadaan busy (mis. menunggu
      pratinjau dihitung) — G1/FRM-01. */
  submitDisabled?: boolean;
  /** Baris aksi kustom menggantikan footer Batal/Simpan bawaan —
      hanya untuk alur bertahap yang memang tidak berbentuk
      Batal/Simpan (mis. wizard pratinjau→terapkan ubah massal).
      Chrome dialog (latar, Escape, panel) tetap Modal bersama. */
  footer?: ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const previouslyFocusedElementRef = useRef<HTMLElement | null>(null);

  // UX-15: modal biasa memfokuskan panel (bukan input pertama); hanya
  // form pindai yang memakai autoFocusFirst. Fokus sebelumnya dipulihkan
  // saat modal ditutup (UI-001).
  useEffect(() => {
    previouslyFocusedElementRef.current = document.activeElement as HTMLElement | null;

    const timer = window.setTimeout(() => {
      const panel = panelRef.current;
      if (!panel) return;
      const target = initialModalFocusTarget(panel, autoFocusFirst);
      (target ?? panel).focus();
    }, 40);

    return () => {
      window.clearTimeout(timer);
      if (previouslyFocusedElementRef.current && typeof previouslyFocusedElementRef.current.focus === "function") {
        previouslyFocusedElementRef.current.focus();
      }
    };
  }, [autoFocusFirst]);

  // Keyboard navigation & Focus trap (UI-001, UI-006)
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape" && !busy) {
        onClose();
        return;
      }

      if (event.key === "Tab" && panelRef.current) {
        const focusables = Array.from(
          panelRef.current.querySelectorAll<HTMLElement>(
            'input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'
          )
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;
        const panel = panelRef.current;

        if (event.shiftKey) {
          if (active === first || active === panel || !panel.contains(active)) {
            event.preventDefault();
            last.focus();
          }
        } else {
          if (active === last || active === panel || !panel.contains(active)) {
            event.preventDefault();
            first.focus();
          }
        }
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const dialog = (
    <div
      className="fixed inset-0 z-[80] flex items-start justify-center overflow-y-auto bg-black/40 p-4 py-10 text-left"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className={`w-full ${wide ? "max-w-2xl" : "max-w-xl"} rounded-xl border border-border bg-card shadow-xl outline-none`}
      >
        <div className="border-b border-border px-5 py-3">
          <h2 className="text-[14px] font-semibold">{title}</h2>
        </div>
        <div className="p-5">{children}</div>
        {footer ?? (
          <div className="flex justify-end gap-2 border-t border-border px-5 py-3">
            <button type="button" onClick={onClose} className="h-11 rounded-md border border-border px-4 text-[13px] hover:bg-muted lg:h-9 lg:text-[12px]">Batal</button>
            <button type="button" onClick={onSubmit} disabled={busy || submitDisabled} className="h-11 rounded-md bg-primary px-4 text-[13px] font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50 lg:h-9 lg:text-[12px]">
              {busy ? busyLabel : submitLabel}
            </button>
          </div>
        )}
      </div>
    </div>
  );

  if (typeof document === "undefined") return dialog;
  return createPortal(dialog, document.body);
}
