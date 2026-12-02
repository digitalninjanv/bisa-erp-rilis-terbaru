"use client";

import { useCallback, useState, useSyncExternalStore } from "react";
import { Check, LayoutGrid, Maximize2, Minimize2, Palette, RotateCcw, SlidersHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  POS_ACTION_THEMES,
  POS_DISPLAY_DEFAULTS,
  POS_SURFACE_PRESETS,
  contrastRatio,
  posDisplayStyle,
  resolvePosActionTheme,
  resolvePosSurfaceTokens,
  type PosActionTheme,
  type PosCardShape,
  type PosColumns,
  type PosDensity,
  type PosDisplayPrefs,
  type PosFontScale,
  type PosSurfacePreset,
  type PosView,
} from "./pos-display-theme";

export * from "./pos-display-theme";

export const POS_CART_WIDTHS = [360, 396, 440, 480] as const;

// FIX-POS Tahap 4 (POS2-04): tangga kolom mengikuti lebar STRIP
// produk pada tata letak dua panel (terminal dua panel mulai lg):
// strip lg ≈330–470px menampung 3 kolom, xl ≈580px 4 kolom, dan
// preferensi 5–6 kolom baru masuk akal pada strip 2xl yang lebar.
export const POS_COLUMN_CLASS: Record<PosColumns, string> = {
  auto: "grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5",
  "4": "grid-cols-2 sm:grid-cols-3 xl:grid-cols-4",
  "5": "grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5",
  "6": "grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-6",
};

/**
 * Kolom katalog mengikuti LEBAR AREA KATALOG, bukan lebar viewport.
 * Dua panel membuat viewport 1366px hanya menyisakan ±530px untuk
 * katalog; breakpoint viewport lama memaksa 4 kolom 122px di sana.
 * Ambang di bawah menjaga kartu minimal ±170px pada layar kasir umum.
 */
export function posAutoColumnCount(width: number): 2 | 3 | 4 | 5 | 6 {
  if (width < 520) return 2;
  if (width < 760) return 3;
  if (width < 1000) return 4;
  if (width < 1280) return 5;
  return 6;
}

export const POS_AUTO_COLUMN_CLASS: Record<2 | 3 | 4 | 5 | 6, string> = {
  2: "grid-cols-2",
  3: "grid-cols-3",
  4: "grid-cols-4",
  5: "grid-cols-5",
  6: "grid-cols-6",
};

const STORAGE_KEY = "bisa.pos.display";

function readPrefs(): PosDisplayPrefs {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return POS_DISPLAY_DEFAULTS;
    const parsed = JSON.parse(raw) as Partial<PosDisplayPrefs>;
    return {
      density: parsed.density === "compact" ? "compact" : "comfortable",
      columns:
        parsed.columns === "4" || parsed.columns === "5" || parsed.columns === "6"
          ? parsed.columns
          : "auto",
      cartWidth: POS_CART_WIDTHS.includes(parsed.cartWidth as (typeof POS_CART_WIDTHS)[number])
        ? (parsed.cartWidth as number)
        : POS_DISPLAY_DEFAULTS.cartWidth,
      showStock: typeof parsed.showStock === "boolean" ? parsed.showStock : true,
      showSku: typeof parsed.showSku === "boolean" ? parsed.showSku : false,
      showPackaging: typeof parsed.showPackaging === "boolean" ? parsed.showPackaging : true,
      showPrice: typeof parsed.showPrice === "boolean" ? parsed.showPrice : true,
      view: parsed.view === "list" ? "list" : "grid",
      fontScale:
        parsed.fontScale === "large" || parsed.fontScale === "xl"
          ? parsed.fontScale
          : parsed.fontScale === "normal"
            ? parsed.fontScale
            : POS_DISPLAY_DEFAULTS.fontScale,
      cardShape: parsed.cardShape === "square" ? "square" : "rounded",
      cardTint: typeof parsed.cardTint === "boolean" ? parsed.cardTint : true,
      showCategory: typeof parsed.showCategory === "boolean" ? parsed.showCategory : false,
      autoFullscreen:
        typeof parsed.autoFullscreen === "boolean" ? parsed.autoFullscreen : false,
      actionTheme:
        parsed.actionTheme === "custom" || (parsed.actionTheme && parsed.actionTheme in POS_ACTION_THEMES)
          ? parsed.actionTheme
          : POS_DISPLAY_DEFAULTS.actionTheme,
      customColor:
        typeof parsed.customColor === "string" && /^#[0-9a-f]{6}$/i.test(parsed.customColor)
          ? parsed.customColor
          : POS_DISPLAY_DEFAULTS.customColor,
      surfacePreset:
        parsed.surfacePreset === "custom" ||
        (parsed.surfacePreset && parsed.surfacePreset in POS_SURFACE_PRESETS)
          ? parsed.surfacePreset
          : POS_DISPLAY_DEFAULTS.surfacePreset,
      customCanvasColor:
        typeof parsed.customCanvasColor === "string" &&
        /^#[0-9a-f]{6}$/i.test(parsed.customCanvasColor)
          ? parsed.customCanvasColor
          : POS_DISPLAY_DEFAULTS.customCanvasColor,
      customCardColor:
        typeof parsed.customCardColor === "string" &&
        /^#[0-9a-f]{6}$/i.test(parsed.customCardColor)
          ? parsed.customCardColor
          : null,
    };
  } catch {
    return POS_DISPLAY_DEFAULTS;
  }
}

const listeners = new Set<() => void>();
let cached: PosDisplayPrefs | null = null;
let storageListening = false;

function handleStorageEvent(event: StorageEvent) {
  if (event.key !== STORAGE_KEY && event.key !== null) return;
  cached = null;
  for (const listener of listeners) listener();
}

function getSnapshot(): PosDisplayPrefs {
  if (typeof window === "undefined") return POS_DISPLAY_DEFAULTS;
  if (!cached) cached = readPrefs();
  return cached;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!storageListening && typeof window !== "undefined") {
    window.addEventListener("storage", handleStorageEvent);
    storageListening = true;
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && storageListening && typeof window !== "undefined") {
      window.removeEventListener("storage", handleStorageEvent);
      storageListening = false;
    }
  };
}

function writePrefs(next: PosDisplayPrefs) {
  cached = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // localStorage can be unavailable (private mode); keep the in-memory prefs.
  }
  for (const listener of listeners) listener();
}

const noopSubscribe = () => () => {};

export function useHydrated() {
  return useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  );
}

export function usePosDisplayPrefs() {
  const prefs = useSyncExternalStore(subscribe, getSnapshot, () => POS_DISPLAY_DEFAULTS);

  const update = useCallback((patch: Partial<PosDisplayPrefs>) => {
    writePrefs({ ...getSnapshot(), ...patch });
  }, []);

  const reset = useCallback(() => writePrefs(POS_DISPLAY_DEFAULTS), []);

  return { prefs, update, reset };
}

const QUICK_FULL_THEMES: {
  id: string;
  label: string;
  subtitle: string;
  actionTheme: Exclude<PosActionTheme, "custom">;
  surfacePreset: Exclude<PosSurfacePreset, "custom">;
}[] = [
  { id: "retail-warm", label: "Retail Hijau", subtitle: "Hangat & tegas", actionTheme: "accurate", surfacePreset: "warm" },
  { id: "modern-clean", label: "Teal Bersih", subtitle: "Terang modern", actionTheme: "teal", surfacePreset: "clean" },
  { id: "blue-clean", label: "Biru Kasir", subtitle: "Kontras tinggi", actionTheme: "graphite", surfacePreset: "clean" },
  { id: "night-shift", label: "Mode Malam", subtitle: "Nyaman redup", actionTheme: "teal", surfacePreset: "dark" },
];

const ACTION_SWATCHES = ["#047857", "#0f766e", "#2563eb", "#4f46e5", "#b45309", "#be123c"] as const;
const CANVAS_SWATCHES = ["#e7ddcc", "#f1f5f9", "#e7e5e4", "#ecfdf5", "#eff6ff", "#0f172a"] as const;
const CARD_SWATCHES = ["#fffdf8", "#ffffff", "#f8fafc", "#fefce8", "#f0fdf4", "#1e293b"] as const;

export function PosDisplayControls({
  prefs,
  onChange,
  onReset,
  fullscreen,
  onToggleFullscreen,
}: {
  prefs: PosDisplayPrefs;
  onChange: (patch: Partial<PosDisplayPrefs>) => void;
  onReset: () => void;
  fullscreen: boolean;
  onToggleFullscreen: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"theme" | "layout">("theme");

  const activeAction = resolvePosActionTheme(prefs);
  const activeSurface = resolvePosSurfaceTokens(prefs) as Record<string, string>;
  const activeCanvasHex = activeSurface["--pos-canvas"] ?? "#e7ddcc";
  const activeCardHex = activeSurface["--pos-panel"] ?? "#fffdf8";
  const activeInkHex = activeSurface["--pos-ink"] ?? "#1c1917";
  const cardContrast = contrastRatio(activeInkHex, activeCardHex);

  return (
    <div className="flex items-center gap-1.5">
      <button
        type="button"
        onClick={onToggleFullscreen}
        title={fullscreen ? "Keluar layar penuh (Esc)" : "Layar penuh"}
        aria-label={fullscreen ? "Keluar layar penuh" : "Layar penuh"}
        aria-pressed={fullscreen}
        className={cn(
          "hidden h-11 items-center gap-1.5 rounded-md border px-2.5 text-[12px] font-medium transition-colors lg:flex",
          fullscreen
            ? "border-primary bg-primary/5 text-foreground"
            : "border-[var(--pos-border-strong)] bg-background text-[var(--pos-ink)] hover:bg-muted",
        )}
      >
        {fullscreen ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
        <span className="hidden sm:inline">{fullscreen ? "Keluar" : "Layar penuh"}</span>
      </button>

      <Sheet open={open} onOpenChange={setOpen}>
        <button
          type="button"
          onClick={() => setOpen(true)}
          title="Atur tampilan POS"
          aria-label="Atur tampilan POS"
          aria-expanded={open}
          aria-haspopup="dialog"
          className={cn(
            "flex h-11 min-w-11 items-center justify-center gap-2 rounded-md border border-[var(--pos-border-strong)] bg-background px-3 text-[13px] font-semibold text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:justify-start",
            open && "bg-muted",
          )}
        >
          <SlidersHorizontal className="size-4" />
          <span className="hidden sm:inline">Tampilan</span>
        </button>

        <SheetContent
          side="right"
          overlayClassName="z-[74]"
          aria-label="Pengaturan tampilan POS"
          className="z-[75] flex w-full flex-col gap-0 p-0 sm:w-[440px] sm:max-w-[440px]"
        >
          <SheetHeader className="shrink-0 border-b border-border px-5 pb-3.5 pt-4 pr-14">
            <SheetTitle className="text-base font-bold">Tampilan &amp; Tema Kasir</SheetTitle>
            <SheetDescription className="text-xs">
              Ubah warna, kontras, dan tata letak kasir dengan pratinjau langsung.
            </SheetDescription>
            <div
              role="tablist"
              aria-label="Kategori pengaturan tampilan"
              className="mt-3 grid grid-cols-2 gap-1 rounded-lg bg-muted p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={tab === "theme"}
                onClick={() => setTab("theme")}
                className={cn(
                  "flex min-h-9 items-center justify-center gap-1.5 rounded-md text-xs font-semibold transition-all",
                  tab === "theme"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Palette className="size-3.5" aria-hidden="true" />
                Tema &amp; Warna
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "layout"}
                onClick={() => setTab("layout")}
                className={cn(
                  "flex min-h-9 items-center justify-center gap-1.5 rounded-md text-xs font-semibold transition-all",
                  tab === "layout"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <LayoutGrid className="size-3.5" aria-hidden="true" />
                Tata Letak
              </button>
            </div>
          </SheetHeader>

          <div className="min-h-0 flex-1 overflow-y-auto p-5">
            {tab === "theme" ? (
              <div className="space-y-5">
                {/* Pratinjau mini langsung dengan variabel tema aktif */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-foreground">Pratinjau langsung</span>
                    <span className="inline-flex items-center gap-1 rounded-full bg-tone-green-soft px-2 py-0.5 text-[11px] font-semibold text-tone-green">
                      <Check className="size-3" aria-hidden="true" />
                      Kontras {cardContrast}:1 · {cardContrast >= 7 ? "AAA" : cardContrast >= 4.5 ? "AA" : "Cek"}
                    </span>
                  </div>
                  <div
                    style={posDisplayStyle(prefs)}
                    className="overflow-hidden rounded-xl border border-border shadow-xs"
                  >
                    <div className="flex items-center justify-between bg-[var(--pos-command)] px-3 py-2 text-[var(--pos-command-fg)]">
                      <span className="text-xs font-bold">Kasir · Produk</span>
                      <span className="rounded-full bg-white/15 px-2 py-0.5 text-[11px] font-medium">
                        Sesi terbuka
                      </span>
                    </div>
                    <div className="grid grid-cols-[1.2fr_0.9fr] gap-2 bg-[var(--pos-canvas)] p-2.5">
                      <div className="rounded-lg border border-[var(--pos-border-strong)] bg-[var(--pos-panel)] p-2.5 shadow-xs">
                        <p className="truncate text-xs font-semibold text-[var(--pos-ink)]">Kopi Susu Gula Aren</p>
                        <p className="mt-0.5 text-[11px] text-[var(--pos-muted)]">Minuman · Stok 24</p>
                        <p className="num mt-1.5 text-sm font-extrabold text-[var(--pos-action-text)]">
                          Rp 18.000
                        </p>
                      </div>
                      <div className="flex flex-col justify-between rounded-lg border border-[var(--pos-border-strong)] bg-[var(--pos-panel)] p-2">
                        <div className="flex items-center justify-between text-[11px] text-[var(--pos-muted)]">
                          <span>1 item</span>
                          <span className="num font-bold text-[var(--pos-ink)]">Rp 18.000</span>
                        </div>
                        <div className="mt-2 flex h-8 items-center justify-center rounded-md bg-[var(--pos-action)] text-xs font-bold text-[var(--pos-action-fg)]">
                          Bayar
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                <section className="space-y-2.5" aria-labelledby="pos-quick-themes">
                  <h3 id="pos-quick-themes" className="text-xs font-semibold text-foreground">
                    Tema siap pakai
                  </h3>
                  <div className="grid grid-cols-2 gap-2">
                    {QUICK_FULL_THEMES.map((item) => {
                      const active =
                        prefs.actionTheme === item.actionTheme &&
                        prefs.surfacePreset === item.surfacePreset &&
                        !prefs.customCardColor;
                      const themeColor = POS_ACTION_THEMES[item.actionTheme].primary;
                      const surfaceColor = POS_SURFACE_PRESETS[item.surfacePreset].canvas;
                      const cardColor = POS_SURFACE_PRESETS[item.surfacePreset].card;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() =>
                            onChange({
                              actionTheme: item.actionTheme,
                              customColor: themeColor,
                              surfacePreset: item.surfacePreset,
                              customCanvasColor: surfaceColor,
                              customCardColor: null,
                            })
                          }
                          aria-pressed={active}
                          className={cn(
                            "flex items-center gap-2.5 rounded-xl border p-2.5 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                            active
                              ? "border-primary bg-primary/5 ring-1 ring-primary/30"
                              : "border-border bg-card hover:bg-muted/50",
                          )}
                        >
                          <span
                            aria-hidden="true"
                            className="relative grid size-8 shrink-0 place-items-center rounded-lg border border-black/15 shadow-2xs"
                            style={{ backgroundColor: surfaceColor }}
                          >
                            <span
                              className="size-4 rounded-md border border-black/10"
                              style={{ backgroundColor: cardColor }}
                            />
                            <span
                              className="absolute -bottom-1 -right-1 size-3.5 rounded-full border-2 border-white shadow-2xs"
                              style={{ backgroundColor: themeColor }}
                            />
                          </span>
                          <span className="min-w-0">
                            <span className="block truncate text-xs font-semibold text-foreground">
                              {item.label}
                            </span>
                            <span className="block truncate text-[11px] text-muted-foreground">
                              {item.subtitle}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section className="space-y-3" aria-labelledby="pos-custom-tokens">
                  <h3 id="pos-custom-tokens" className="text-xs font-semibold text-foreground">
                    Kustomisasi warna
                  </h3>
                  <ColorTokenEditor
                    id="pos-color-action"
                    label="Warna utama & header"
                    description="Tombol Bayar, sidebar kasir, dan header keranjang"
                    value={prefs.actionTheme === "custom" ? prefs.customColor : activeAction.primary}
                    swatches={ACTION_SWATCHES}
                    onChange={(hex) => onChange({ actionTheme: "custom", customColor: hex })}
                  />
                  <ColorTokenEditor
                    id="pos-color-canvas"
                    label="Warna latar kanvas"
                    description="Latar belakang area kerja terminal POS"
                    value={activeCanvasHex}
                    swatches={CANVAS_SWATCHES}
                    onChange={(hex) => onChange({ surfacePreset: "custom", customCanvasColor: hex })}
                  />
                  <ColorTokenEditor
                    id="pos-color-card"
                    label="Warna kartu / tabel produk"
                    description="Kotak produk, daftar harga, dan panel keranjang"
                    value={activeCardHex}
                    swatches={CARD_SWATCHES}
                    onReset={prefs.customCardColor ? () => onChange({ customCardColor: null }) : undefined}
                    onChange={(hex) => onChange({ customCardColor: hex })}
                  />
                </section>
              </div>
            ) : (
              <div className="space-y-6">
                <section className="space-y-2.5" aria-labelledby="pos-display-presets">
                  <h3 id="pos-display-presets" className="text-sm font-semibold">Preset kasir</h3>
                  <div className="grid grid-cols-3 gap-2">
                    <Preset
                      label="Seimbang"
                      description="Katalog umum"
                      active={prefs.view === "grid" && prefs.fontScale === "large" && prefs.density === "comfortable"}
                      onClick={() => onChange({ view: "grid", density: "comfortable", columns: "auto", fontScale: "large" })}
                    />
                    <Preset
                      label="Sentuh besar"
                      description="Jarak jauh"
                      active={prefs.view === "grid" && prefs.fontScale === "xl" && prefs.columns === "4"}
                      onClick={() => onChange({ view: "grid", density: "comfortable", columns: "4", fontScale: "xl" })}
                    />
                    <Preset
                      label="Daftar"
                      description="Nama panjang"
                      active={prefs.view === "list"}
                      onClick={() => onChange({ view: "list", density: "comfortable", fontScale: "large" })}
                    />
                  </div>
                </section>

                <section className="space-y-4" aria-labelledby="pos-display-catalog">
                  <h3 id="pos-display-catalog" className="text-sm font-semibold">Katalog produk</h3>
                  <Field label="Susunan">
                    <Segment active={prefs.view === "grid"} onClick={() => onChange({ view: "grid" })}>Kotak</Segment>
                    <Segment active={prefs.view === "list"} onClick={() => onChange({ view: "list" })}>Daftar</Segment>
                  </Field>
                  <Field label="Jumlah kolom">
                    {(["auto", "4", "5", "6"] as const).map((value) => (
                      <Segment key={value} active={prefs.columns === value} onClick={() => onChange({ columns: value })}>
                        {value === "auto" ? "Otomatis" : value}
                      </Segment>
                    ))}
                  </Field>
                  <Field label="Kerapatan kartu">
                    <Segment active={prefs.density === "comfortable"} onClick={() => onChange({ density: "comfortable" })}>Nyaman</Segment>
                    <Segment active={prefs.density === "compact"} onClick={() => onChange({ density: "compact" })}>Padat</Segment>
                  </Field>
                  <Field label="Ukuran teks">
                    {(["normal", "large", "xl"] as const).map((value) => (
                      <Segment key={value} active={prefs.fontScale === value} onClick={() => onChange({ fontScale: value })}>
                        {value === "normal" ? "Standar" : value === "large" ? "Besar" : "Sangat besar"}
                      </Segment>
                    ))}
                  </Field>
                </section>

                <section className="space-y-3" aria-labelledby="pos-display-cards">
                  <h3 id="pos-display-cards" className="text-sm font-semibold">Informasi kartu</h3>
                  <Field label="Bentuk kartu">
                    <Segment active={prefs.cardShape === "rounded"} onClick={() => onChange({ cardShape: "rounded" })}>Sudut lembut</Segment>
                    <Segment active={prefs.cardShape === "square"} onClick={() => onChange({ cardShape: "square" })}>Kotak</Segment>
                  </Field>
                  <Toggle label="Harga jual" checked={prefs.showPrice} onChange={(showPrice) => onChange({ showPrice })} />
                  <Toggle label="Informasi stok" checked={prefs.showStock} onChange={(showStock) => onChange({ showStock })} />
                  <Toggle label="SKU produk" checked={prefs.showSku} onChange={(showSku) => onChange({ showSku })} />
                  <Toggle label="Pilihan kemasan (tampilan daftar)" checked={prefs.showPackaging} onChange={(showPackaging) => onChange({ showPackaging })} />
                  <Toggle label="Nama kategori" checked={prefs.showCategory} onChange={(showCategory) => onChange({ showCategory })} />
                  <Toggle label="Warna kategori pada kartu" checked={prefs.cardTint} onChange={(cardTint) => onChange({ cardTint })} />
                </section>

                <section className="space-y-3" aria-labelledby="pos-display-terminal">
                  <h3 id="pos-display-terminal" className="text-sm font-semibold">Layar terminal</h3>
                  <Field label="Lebar keranjang (desktop)">
                    {POS_CART_WIDTHS.map((width) => (
                      <Segment key={width} active={prefs.cartWidth === width} onClick={() => onChange({ cartWidth: width })}>
                        {width === 360 ? "S" : width === 396 ? "M" : width === 440 ? "L" : "XL"}
                      </Segment>
                    ))}
                  </Field>
                  <Toggle label="Masuk layar penuh otomatis" checked={prefs.autoFullscreen} onChange={(autoFullscreen) => onChange({ autoFullscreen })} />
                </section>
              </div>
            )}
          </div>

          <div className="shrink-0 border-t border-border bg-muted/30 px-5 py-3">
            <button
              type="button"
              onClick={onReset}
              className="flex min-h-10 w-full items-center justify-center gap-2 rounded-lg border border-border bg-background px-3 text-xs font-semibold text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <RotateCcw className="size-3.5" aria-hidden="true" /> Kembalikan ke bawaan
            </button>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}

function ColorTokenEditor({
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

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <span className="block text-xs font-semibold text-foreground">
        {label}
      </span>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

function Segment({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "min-h-11 min-w-12 rounded-md border px-3 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        active
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

function Preset({
  label,
  description,
  active,
  onClick,
}: {
  label: string;
  description: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "flex min-h-[72px] flex-col items-start justify-center rounded-md border px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        active ? "border-primary bg-primary/5 text-foreground" : "border-border bg-background hover:bg-muted",
      )}
    >
      <span className="text-[13px] font-semibold">{label}</span>
      <span className="text-xs leading-4 text-muted-foreground">{description}</span>
    </button>
  );
}

function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center justify-between gap-4 rounded-md border border-border px-3 py-2 text-sm transition-colors hover:bg-muted/60">
      <span className="text-foreground">{label}</span>
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="size-5 shrink-0 accent-primary"
      />
    </label>
  );
}
