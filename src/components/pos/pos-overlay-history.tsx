"use client";

import { useEffect } from "react";

/**
 * Back native untuk overlay POS.
 *
 * Dialog/sheet Base UI tidak menambah history entry sendiri, jadi tombol
 * back perangkat akan meninggalkan halaman alih-alih menutup overlay.
 * Komponen ini memantau popup yang sedang terbuka, mendorong satu entry
 * history saat overlay pertama muncul, lalu menutup overlay teratas pada
 * popstate. Penutupan biasa (tombol X/Escape) membersihkan entry itu lagi.
 *
 * Selector memakai atribut render Base UI (`data-slot` + `data-open`) dan
 * sengaja tidak menyentuh popover/menu/select — hanya dialog & sheet.
 */
const OVERLAY_SELECTOR = [
  '[data-slot="dialog-content"][data-open]',
  '[data-slot="sheet-content"][data-open]',
].join(",");

type Entry = {
  el: Element;
  marker: string;
  path: string;
};

function marker(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `pos-overlay-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
}

function escapeOn(el: Element) {
  el.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Escape",
      code: "Escape",
      bubbles: true,
      cancelable: true,
    }),
  );
}

export function PosOverlayHistory() {
  useEffect(() => {
    const entries: Entry[] = [];
    // Overlay yang sudah ditutup oleh popstate tidak boleh langsung
    // didorong ulang oleh sync() selagi animasi keluarnya masih berjalan.
    const consumed = new WeakSet<Element>();
    let ignoreOwnPop = false;
    let ignoreTimer: number | undefined;
    // Klik tautan di dalam overlay berarti aplikasi sedang berpindah
    // halaman. Jangan tarik history mundur saat overlay ditutup, karena
    // history.back() bisa membatalkan navigasi yang baru saja dimulai.
    let navigating = false;
    let navigationTimer: number | undefined;

    function currentMarker(): string | null {
      const state = window.history.state as { __posOverlay?: unknown } | null;
      return typeof state?.__posOverlay === "string" ? state.__posOverlay : null;
    }

    function pushEntry(el: Element) {
      const previous = window.history.state;
      const value = marker();
      window.history.pushState(
        { ...(previous && typeof previous === "object" ? previous : {}), __posOverlay: value },
        "",
        window.location.href,
      );
      entries.push({ el, marker: value, path: window.location.pathname });
    }

    function removeEntry(entry: Entry) {
      const index = entries.indexOf(entry);
      if (index >= 0) entries.splice(index, 1);
      consumed.delete(entry.el);
      // Navigasi sungguhan sudah mengganti URL; entry overlay dibiarkan
      // sebagai jejak history, bukan ditarik mundur di tengah navigasi.
      if (navigating) return;
      if (window.location.pathname !== entry.path) return;
      if (currentMarker() !== entry.marker) return;
      ignoreOwnPop = true;
      window.clearTimeout(ignoreTimer);
      // Jaring pengaman bila history.back() tidak memicu popstate
      // (mis. entry sudah berada di dasar history).
      ignoreTimer = window.setTimeout(() => {
        ignoreOwnPop = false;
      }, 400);
      window.history.back();
    }

    function sync() {
      const open = new Set(document.querySelectorAll(OVERLAY_SELECTOR));
      for (const entry of [...entries]) {
        if (!open.has(entry.el) || !entry.el.isConnected) removeEntry(entry);
      }
      for (const el of open) {
        if (consumed.has(el)) continue;
        if (entries.some((entry) => entry.el === el)) continue;
        pushEntry(el);
      }
    }

    function onPopState() {
      if (ignoreOwnPop) {
        ignoreOwnPop = false;
        window.clearTimeout(ignoreTimer);
        return;
      }
      const top = entries[entries.length - 1];
      if (!top) return;
      entries.pop();
      consumed.add(top.el);
      escapeOn(top.el);
    }

    function onDocumentClick(event: MouseEvent) {
      // Modified click membuka tab baru; overlay tetap di halaman ini
      // dan entry history-nya harus tetap dibersihkan saat ditutup.
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
      const target = event.target as Element | null;
      const link = target?.closest?.("a[href]");
      if (!link) return;
      // Hanya tautan di dalam overlay yang sedang dilacak.
      if (!entries.some((entry) => entry.el.contains(link))) return;
      navigating = true;
      window.clearTimeout(navigationTimer);
      navigationTimer = window.setTimeout(() => {
        navigating = false;
      }, 1500);
    }

    const observer = new MutationObserver(() => {
      // Base UI memasang atribut open dan portal pada microtask yang
      // sama; tunggu satu putaran agar selector melihat keadaan final.
      queueMicrotask(sync);
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-open"],
    });

    window.addEventListener("popstate", onPopState);
    document.addEventListener("click", onDocumentClick, true);
    sync();

    return () => {
      observer.disconnect();
      window.removeEventListener("popstate", onPopState);
      document.removeEventListener("click", onDocumentClick, true);
      window.clearTimeout(ignoreTimer);
      window.clearTimeout(navigationTimer);
    };
  }, []);

  return null;
}
