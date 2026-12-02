"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";

/** Editor token warna (swatch cepat + pemilih warna + input hex) untuk kustomisasi tema POS. */
export function ColorTokenEditor({
  id,
  label,
  description,
  value,
  swatches,
  onChange,
  onReset,
}: {
  id: string;
  label: string;
  description: string;
  value: string;
  swatches: readonly string[];
  onChange: (hex: string) => void;
  onReset?: () => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const shownValue = draft ?? value.toUpperCase();

  function commitHex(raw: string) {
    const normalized = raw.trim().startsWith("#") ? raw.trim() : `#${raw.trim()}`;
    if (/^#[0-9a-f]{6}$/i.test(normalized)) {
      onChange(normalized.toLowerCase());
    }
  }

  return (
    <div className="rounded-xl border border-border bg-card p-3 shadow-2xs">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <label htmlFor={`${id}-hex`} className="block text-xs font-semibold text-foreground">
            {label}
          </label>
          <p className="text-[11px] text-muted-foreground">{description}</p>
        </div>
        {onReset ? (
          <button
            type="button"
            onClick={() => {
              setDraft(null);
              onReset();
            }}
            className="shrink-0 rounded px-2 py-0.5 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            Reset
          </button>
        ) : null}
      </div>

      <div className="mt-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5" role="group" aria-label={`Pilihan cepat ${label}`}>
          {swatches.map((swatch) => {
            const active = swatch.toLowerCase() === value.toLowerCase();
            return (
              <button
                key={swatch}
                type="button"
                onClick={() => {
                  setDraft(null);
                  onChange(swatch);
                }}
                aria-label={`Pilih warna ${swatch}`}
                aria-pressed={active}
                className={cn(
                  "size-6 rounded-full border border-black/15 transition-transform hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  active && "ring-2 ring-primary ring-offset-2 ring-offset-card",
                )}
                style={{ backgroundColor: swatch }}
              />
            );
          })}
        </div>

        <div className="flex items-center gap-1.5">
          <label
            className="relative grid size-8 shrink-0 cursor-pointer place-items-center overflow-hidden rounded-lg border border-black/15 shadow-2xs focus-within:ring-2 focus-within:ring-ring"
            style={{ backgroundColor: value }}
            title="Buka pemilih warna"
          >
            <input
              type="color"
              aria-label={`Pemilih warna ${label}`}
              value={value}
              onChange={(event) => {
                setDraft(null);
                onChange(event.target.value);
              }}
              className="absolute inset-0 size-full cursor-pointer opacity-0"
            />
          </label>
          <input
            id={`${id}-hex`}
            type="text"
            inputMode="text"
            maxLength={7}
            value={shownValue}
            onChange={(event) => {
              const next = event.target.value;
              setDraft(next);
              commitHex(next);
            }}
            onBlur={() => setDraft(null)}
            aria-label={`Kode hex ${label}`}
            className="num h-8 w-[84px] rounded-md border border-input bg-background px-2 font-mono text-xs uppercase text-foreground focus:border-ring focus:outline-none"
          />
        </div>
      </div>
    </div>
  );
}
