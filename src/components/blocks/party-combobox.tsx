"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronsUpDown, X } from "lucide-react";
import Link from "next/link";
import { cn } from "@/lib/utils";

type PartySearchInput = {
  kind: "supplier" | "customer";
  q?: string;
  id?: string;
};
type PartySearchResult = { ok: boolean; data?: unknown; message?: string };

// Aksi server dimuat malas agar rantai sesi/db tidak ikut masuk ke
// render statis (pola yang sama dengan mock aksi di test UI). Pencarian
// tetap berjalan lewat server action saat pengguna mengetik.
let partySearchModule: Promise<typeof import("@/server/actions/master-data")> | null = null;

async function searchParties(input: PartySearchInput): Promise<PartySearchResult> {
  partySearchModule ??= import("@/server/actions/master-data");
  const mod = await partySearchModule;
  return mod.searchPartiesAction(input) as Promise<PartySearchResult>;
}

export type PartyOption = { id: string; code?: string | null; name: string };

/**
 * UX-01/UX-06 (audit 2026-11-30): combobox pihak dengan pencarian
 * server-side (debounce 200 ms, maksimal 20 hasil). Dipakai form
 * jurnal, penerimaan, PO, dan filter daftar — master pemasok/pelanggan
 * tidak lagi dikirim utuh ke browser.
 *
 * Semantik mengikuti pola `AccountCombobox`: role combobox,
 * aria-expanded/controls/activedescendant, listbox + option, dan
 * status hasil lewat aria-live.
 */
export function PartyCombobox({
  kind,
  value,
  onChange,
  name,
  id,
  defaultLabel,
  placeholder,
  required,
  disabled,
  className,
  autoSubmit = false,
  createHref,
  "aria-label": ariaLabel,
}: {
  kind: "supplier" | "customer";
  value: string;
  onChange?: (id: string, party: PartyOption | null) => void;
  /** Bila diisi, nilai dikirim lewat hidden input untuk form GET. */
  name?: string;
  id?: string;
  /** Label awal saat halaman sudah tahu nama pihak terpilih. */
  defaultLabel?: string;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  className?: string;
  /** Kirim form GET terdekat sesudah pilihan berubah (filter daftar). */
  autoSubmit?: boolean;
  /** Tautan "Tambah baru" saat pencarian tidak menemukan pihak. */
  createHref?: string;
  "aria-label"?: string;
}) {
  const [selected, setSelected] = useState<PartyOption | null>(
    value && defaultLabel ? { id: value, name: defaultLabel } : null,
  );
  const [internalId, setInternalId] = useState(value);
  const effectiveValue = onChange ? value : internalId;
  const selectedOption = !effectiveValue
    ? null
    : selected?.id === effectiveValue
      ? selected
      : defaultLabel
        ? { id: effectiveValue, name: defaultLabel }
        : null;
  const [text, setText] = useState<string | null>(null);
  const [rows, setRows] = useState<PartyOption[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const seq = useRef(0);
  const listId = `parties-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const label = kind === "supplier" ? "pemasok" : "pelanggan";
  const selectedLabel = selectedOption
    ? `${selectedOption.code ? `${selectedOption.code} · ` : ""}${selectedOption.name}`
    : "";
  const display = text ?? selectedLabel;

  // Label pilihan tersimpan: ambil satu baris berdasarkan id, bukan
  // memuat seluruh master. Tidak ada setState sinkron di badan effect.
  useEffect(() => {
    if (!value || defaultLabel) return;
    if (selected?.id === value) return;
    let cancelled = false;
    void searchParties({ kind, id: value }).then((result) => {
      if (cancelled || !result.ok) return;
      const found = (result.data as PartyOption[])[0] ?? null;
      if (found) setSelected(found);
    });
    return () => {
      cancelled = true;
    };
    // `selected` sengaja tidak menjadi dependensi: label hanya diambil
    // ulang saat id dari pemanggil berubah.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, kind, defaultLabel]);

  useEffect(() => {
    if (!open) return;
    const current = ++seq.current;
    const term = (text ?? "").trim();
    const timer = window.setTimeout(() => {
      setLoading(true);
      void searchParties({ kind, q: term || undefined }).then((result) => {
        if (current !== seq.current) return;
        setLoading(false);
        setRows(result.ok ? (result.data as PartyOption[]) : []);
        setHighlight(0);
      });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [open, text, kind]);

  function submitFilter() {
    if (!autoSubmit) return;
    const form = inputRef.current?.closest("form");
    window.setTimeout(() => form?.requestSubmit(), 0);
  }

  function choose(party: PartyOption) {
    setSelected(party);
    setInternalId(party.id);
    setText(null);
    setOpen(false);
    onChange?.(party.id, party);
    inputRef.current?.blur();
    submitFilter();
  }

  function clear() {
    setSelected(null);
    setInternalId("");
    setText(null);
    setOpen(false);
    onChange?.("", null);
    submitFilter();
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      const delta = event.key === "ArrowDown" ? 1 : -1;
      setHighlight((current) =>
        rows.length === 0 ? 0 : (current + delta + rows.length) % rows.length,
      );
      return;
    }
    if (event.key === "Enter") {
      if (open && rows[highlight]) {
        event.preventDefault();
        choose(rows[highlight]);
      }
      return;
    }
    if (event.key === "Escape") {
      setOpen(false);
      setText(null);
      inputRef.current?.blur();
    }
  }

  return (
    <div className={cn("relative", className)}>
      {name ? <input type="hidden" name={name} value={effectiveValue} /> : null}
      <div className="relative">
        <input
          ref={inputRef}
          id={id}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-haspopup="listbox"
          aria-autocomplete="list"
          aria-activedescendant={
            open && rows[highlight] ? `${listId}-${rows[highlight].id}` : undefined
          }
          aria-label={ariaLabel ?? `Cari ${label}`}
          aria-required={required ? true : undefined}
          autoComplete="off"
          disabled={disabled}
          value={display}
          placeholder={placeholder ?? `Cari ${label}…`}
          onChange={(event) => {
            setText(event.target.value);
            setHighlight(0);
            setOpen(true);
          }}
          onFocus={() => {
            setText(selectedLabel);
            setOpen(true);
          }}
          onBlur={() => {
            setOpen(false);
            setText(null);
          }}
          onKeyDown={onKeyDown}
          className="h-11 w-full rounded-md border border-input bg-background px-2.5 pr-14 text-[12px] outline-none focus:border-ring focus:ring-2 focus:ring-ring/20 disabled:opacity-60 lg:h-9"
        />
        {effectiveValue ? (
          <button
            type="button"
            tabIndex={-1}
            aria-label={`Kosongkan pilihan ${label}`}
            onMouseDown={(event) => {
              event.preventDefault();
              clear();
            }}
            className="absolute right-7 top-1/2 grid size-6 -translate-y-1/2 place-items-center text-muted-foreground hover:text-foreground"
          >
            <X className="size-3.5" />
          </button>
        ) : null}
        <ChevronsUpDown className="pointer-events-none absolute right-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
      </div>
      <span className="sr-only" aria-live="polite">
        {!open
          ? ""
          : loading
            ? `Mencari ${label}…`
            : `${rows.length} ${label} ditemukan.`}
      </span>
      {open ? (
        <ul
          id={listId}
          role="listbox"
          aria-label={`Daftar ${label}`}
          className="absolute left-0 right-0 top-full z-30 mt-1 max-h-56 overflow-auto rounded-md border border-border bg-popover py-1 shadow-lg"
        >
          {loading ? (
            <li className="px-2.5 py-2 text-[12px] text-muted-foreground">Mencari…</li>
          ) : rows.length === 0 ? (
            <li className="px-2.5 py-2 text-[12px] text-muted-foreground">
              <span>Tidak ada {label} yang cocok.</span>
              {createHref ? (
                <Link
                  href={createHref}
                  className="mt-1 block font-medium text-primary hover:underline"
                >
                  Tambah {label} baru
                </Link>
              ) : null}
            </li>
          ) : (
            rows.map((party, index) => (
              <li
                key={party.id}
                id={`${listId}-${party.id}`}
                role="option"
                aria-selected={party.id === effectiveValue}
              >
                <button
                  type="button"
                  tabIndex={-1}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    choose(party);
                  }}
                  onMouseEnter={() => setHighlight(index)}
                  className={cn(
                    "flex w-full items-center gap-2 px-2.5 py-2 text-left text-[12px]",
                    index === highlight && "bg-muted",
                    party.id === effectiveValue && "font-medium",
                  )}
                >
                  <span className="num shrink-0 text-[11px] text-muted-foreground">
                    {party.code ?? "—"}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{party.name}</span>
                  {party.id === effectiveValue ? <Check className="size-3.5 shrink-0" /> : null}
                </button>
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  );
}
