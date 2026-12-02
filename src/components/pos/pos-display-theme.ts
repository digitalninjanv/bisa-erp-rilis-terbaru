import type { CSSProperties } from "react";

export type PosDensity = "comfortable" | "compact";
export type PosColumns = "auto" | "4" | "5" | "6";
export type PosView = "grid" | "list";
export type PosFontScale = "normal" | "large" | "xl";
export type PosFontFamily = "sans" | "humanist" | "mono" | "serif";
export type PosCardShape = "rounded" | "square";
export type PosActionTheme = "odoo" | "teal" | "accurate" | "graphite" | "custom";
export type PosSurfacePreset = "warm" | "clean" | "stone" | "dark" | "custom";

export const POS_FONT_FAMILIES: Record<
  PosFontFamily,
  { label: string; css: string }
> = {
  sans: {
    label: "Standar",
    css: "var(--font-geist-sans), ui-sans-serif, system-ui, sans-serif",
  },
  humanist: {
    label: "Tegas Ritel",
    css: '"Plus Jakarta Sans", "Inter", "Segoe UI", ui-sans-serif, system-ui, sans-serif',
  },
  mono: {
    label: "Struk / Mono",
    css: "var(--font-geist-mono), ui-monospace, SFMono-Regular, Menlo, monospace",
  },
  serif: {
    label: "Klasik",
    css: 'Georgia, Cambria, "Times New Roman", serif',
  },
};

export type PosThemeTokens = {
  label: string;
  primary: string;
  deep: string;
  soft: string;
  softText: string;
  foreground: string;
  mutedOnCommand?: string;
};

function parseHexRgb(hex: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex(r: number, g: number, b: number): string {
  return (
    "#" +
    [r, g, b]
      .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0"))
      .join("")
  );
}

function mixRgb(rgb: [number, number, number], target: [number, number, number], ratio: number): string {
  return toHex(
    rgb[0] + (target[0] - rgb[0]) * ratio,
    rgb[1] + (target[1] - rgb[1]) * ratio,
    rgb[2] + (target[2] - rgb[2]) * ratio,
  );
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const lin = [r, g, b].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

export function contrastRatio(hexA: string, hexB: string): number {
  const a = parseHexRgb(hexA);
  const b = parseHexRgb(hexB);
  if (!a || !b) return 1;
  const lumA = relativeLuminance(a);
  const lumB = relativeLuminance(b);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return Math.floor(((lighter + 0.05) / (darker + 0.05)) * 10) / 10;
}

/** Turunkan palet kontras-aman (WCAG AA) dari warna kustom kasir. */
export function buildCustomPosTheme(hex: string): PosThemeTokens {
  const rgb = parseHexRgb(hex) ?? [4, 120, 87];
  const lum = relativeLuminance(rgb);
  // Pastikan teks putih pada --pos-action & --pos-command selalu kontras >= 4.5:1.
  const primary = lum > 0.17 ? mixRgb(rgb, [0, 0, 0], Math.min(0.55, (lum - 0.14) * 1.1)) : toHex(...rgb);
  const primaryRgb = parseHexRgb(primary) ?? rgb;
  const deep = mixRgb(primaryRgb, [0, 0, 0], 0.24);
  const soft = mixRgb(rgb, [255, 255, 255], 0.9);
  const softText = mixRgb(primaryRgb, [0, 0, 0], 0.3);
  const mutedOnCommand = mixRgb(primaryRgb, [255, 255, 255], 0.76);
  return {
    label: "Kustom",
    primary,
    deep,
    soft,
    softText,
    foreground: "#ffffff",
    mutedOnCommand,
  };
}

export const POS_SURFACE_PRESETS: Record<
  Exclude<PosSurfacePreset, "custom">,
  { label: string; canvas: string; tray: string; surfaceAlt: string; card: string }
> = {
  warm: { label: "Krem Hangat", canvas: "#e7ddcc", tray: "#dfd3bf", surfaceAlt: "#f4ecdd", card: "#fffdf8" },
  clean: { label: "Terang Bersih", canvas: "#f1f5f9", tray: "#e2e8f0", surfaceAlt: "#f8fafc", card: "#ffffff" },
  stone: { label: "Abu Netral", canvas: "#e7e5e4", tray: "#d6d3d1", surfaceAlt: "#f5f5f4", card: "#fafaf9" },
  dark: { label: "Gelap Kasir", canvas: "#0f172a", tray: "#1e293b", surfaceAlt: "#162033", card: "#1e293b" },
};

export function resolvePosSurfaceTokens(
  prefs: Pick<PosDisplayPrefs, "surfacePreset" | "customCanvasColor" | "customCardColor"> &
    Partial<Pick<PosDisplayPrefs, "customInkColor">>,
): CSSProperties {
  const preset =
    prefs.surfacePreset !== "custom"
      ? POS_SURFACE_PRESETS[prefs.surfacePreset] ?? POS_SURFACE_PRESETS.warm
      : null;

  const canvasHex = preset ? preset.canvas : prefs.customCanvasColor || "#e7ddcc";
  const canvasRgb = parseHexRgb(canvasHex) ?? [231, 221, 204];
  const canvasLum = relativeLuminance(canvasRgb);
  const darkCanvas = canvasLum < 0.25;

  const trayHex = preset
    ? preset.tray
    : darkCanvas
      ? mixRgb(canvasRgb, [255, 255, 255], 0.08)
      : mixRgb(canvasRgb, [0, 0, 0], 0.07);

  const surfaceAltHex = preset
    ? preset.surfaceAlt
    : darkCanvas
      ? mixRgb(canvasRgb, [255, 255, 255], 0.05)
      : mixRgb(canvasRgb, [255, 255, 255], 0.55);

  const cardHex =
    prefs.customCardColor && parseHexRgb(prefs.customCardColor)
      ? prefs.customCardColor
      : preset
        ? preset.card
        : darkCanvas
          ? mixRgb(canvasRgb, [255, 255, 255], 0.12)
          : "#fffdf8";

  const cardRgb = parseHexRgb(cardHex) ?? [255, 253, 248];
  const darkCard = relativeLuminance(cardRgb) < 0.28;

  const customInkRgb = prefs.customInkColor ? parseHexRgb(prefs.customInkColor) : null;
  const ink = customInkRgb ? toHex(...customInkRgb) : darkCard ? "#f8fafc" : "#1c1917";
  const muted = customInkRgb
    ? mixRgb(customInkRgb, cardRgb, 0.32)
    : darkCard
      ? "#cbd5e1"
      : "#4f4a42";
  const borderStrong = darkCard ? "#64748b" : "#6f6658";
  const borderSoft = darkCard ? "#334155" : "#d3c8b6";

  return {
    "--pos-canvas": toHex(...canvasRgb),
    "--pos-tray": trayHex,
    "--pos-surface-alt": surfaceAltHex,
    "--pos-panel": toHex(...cardRgb),
    "--pos-card-bg": toHex(...cardRgb),
    "--pos-ink": ink,
    "--pos-muted": muted,
    "--pos-border-strong": borderStrong,
    "--background": toHex(...cardRgb),
    "--foreground": ink,
    "--card": toHex(...cardRgb),
    "--card-foreground": ink,
    "--popover": toHex(...cardRgb),
    "--popover-foreground": ink,
    "--muted": darkCard ? "#1e293b" : "#ece4d7",
    "--muted-foreground": muted,
    "--border": borderSoft,
    "--input": borderStrong,
  } as CSSProperties;
}

export function posDisplayStyle(
  prefs: Pick<
    PosDisplayPrefs,
    "actionTheme" | "customColor" | "surfacePreset" | "customCanvasColor" | "customCardColor"
  > &
    Partial<
      Pick<
        PosDisplayPrefs,
        "customInkColor" | "customActionTextColor" | "customPriceColor" | "fontFamily"
      >
    >,
): CSSProperties {
  const font = POS_FONT_FAMILIES[prefs.fontFamily ?? "sans"] ?? POS_FONT_FAMILIES.sans;
  return {
    ...posActionStyle(resolvePosActionTheme(prefs), prefs),
    ...resolvePosSurfaceTokens(prefs),
    fontFamily: font.css,
  };
}

export function resolvePosActionTheme(prefs: Pick<PosDisplayPrefs, "actionTheme" | "customColor">): PosThemeTokens {
  if (prefs.actionTheme === "custom") {
    return buildCustomPosTheme(prefs.customColor ?? "#047857");
  }
  return POS_ACTION_THEMES[prefs.actionTheme] ?? POS_ACTION_THEMES.accurate;
}

export function posActionStyle(
  theme: PosThemeTokens,
  overrides?: Partial<Pick<PosDisplayPrefs, "customActionTextColor" | "customPriceColor">>,
): CSSProperties {
  const actionFg =
    overrides?.customActionTextColor && parseHexRgb(overrides.customActionTextColor)
      ? overrides.customActionTextColor
      : theme.foreground;
  const priceText =
    overrides?.customPriceColor && parseHexRgb(overrides.customPriceColor)
      ? overrides.customPriceColor
      : theme.softText;
  return {
    "--pos-action": theme.primary,
    "--pos-action-deep": theme.deep,
    "--pos-action-soft": theme.soft,
    "--pos-action-text": priceText,
    "--pos-action-fg": actionFg,
    "--pos-command": theme.deep,
    "--pos-command-fg": actionFg,
    "--pos-command-muted": theme.mutedOnCommand ?? "#d1fae5",
  } as CSSProperties;
}

export const POS_ACTION_THEMES: Record<
  Exclude<PosActionTheme, "custom">,
  PosThemeTokens
> = {
  accurate: { label: "Hijau Retail", primary: "#047857", deep: "#065f46", soft: "#ecfdf5", softText: "#065f46", foreground: "#ffffff", mutedOnCommand: "#c7e0d4" },
  teal: { label: "Teal Modern", primary: "#0f766e", deep: "#115e59", soft: "#f0fdfa", softText: "#115e59", foreground: "#ffffff", mutedOnCommand: "#ccfbf1" },
  graphite: { label: "Biru POS", primary: "#2563eb", deep: "#1d4ed8", soft: "#eff6ff", softText: "#1e40af", foreground: "#ffffff", mutedOnCommand: "#dbeafe" },
  odoo: { label: "Odoo Indigo", primary: "#4f46e5", deep: "#4338ca", soft: "#eef2ff", softText: "#3730a3", foreground: "#ffffff", mutedOnCommand: "#e0e7ff" },
};

export type PosDisplayPrefs = {
  density: PosDensity;
  columns: PosColumns;
  cartWidth: number;
  showStock: boolean;
  showSku: boolean;
  showPackaging: boolean;
  showPrice: boolean;
  view: PosView;
  fontScale: PosFontScale;
  fontFamily: PosFontFamily;
  cardShape: PosCardShape;
  cardTint: boolean;
  showCategory: boolean;
  autoFullscreen: boolean;
  actionTheme: PosActionTheme;
  customColor: string;
  surfacePreset: PosSurfacePreset;
  customCanvasColor: string;
  customCardColor: string | null;
  customInkColor: string | null;
  customActionTextColor: string | null;
  customPriceColor: string | null;
};

export const POS_DISPLAY_DEFAULTS: PosDisplayPrefs = {
  density: "comfortable",
  columns: "auto",
  cartWidth: 396,
  showStock: true,
  showSku: false,
  showPackaging: true,
  showPrice: true,
  view: "grid",
  fontScale: "large",
  fontFamily: "sans",
  cardShape: "rounded",
  cardTint: true,
  showCategory: false,
  autoFullscreen: false,
  actionTheme: "accurate",
  customColor: "#047857",
  surfacePreset: "warm",
  customCanvasColor: "#e7ddcc",
  customCardColor: null,
  customInkColor: null,
  customActionTextColor: null,
  customPriceColor: null,
};
