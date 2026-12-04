"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Pembungkus field formulir terpusat yang kompatibel dengan
 * `@tanstack/react-form` (`field.state.meta.errors`) maupun state manual.
 * Menegakkan tipografi 12px sentence-case (anti-AI-slop 10px uppercase)
 * dan tampilan error inline yang seragam di semua modul.
 */
export function ErpFieldWrapper({
  label,
  required,
  hint,
  errors,
  className,
  children,
}: {
  label: string;
  required?: boolean;
  hint?: ReactNode;
  errors?: readonly unknown[];
  className?: string;
  children?: ReactNode;
}) {
  const firstError = errors?.find((e) => e !== undefined && e !== null);
  const errorText =
    typeof firstError === "string"
      ? firstError
      : firstError && typeof firstError === "object" && "message" in firstError
        ? String((firstError as { message: unknown }).message)
        : firstError
          ? String(firstError)
          : null;

  return (
    <div className={cn("space-y-1.5", className)}>
      <label className="block text-xs font-medium text-foreground/85">
        {label}
        {required ? <span className="ml-0.5 text-destructive">*</span> : null}
      </label>
      {children}
      {errorText ? (
        <p className="text-xs font-medium text-destructive" role="alert">
          {errorText}
        </p>
      ) : hint ? (
        <p className="text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}

/**
 * Helper navigasi keyboard ala Accurate Online / kasir desktop:
 * tekan Enter di input teks/angka/select untuk lompat ke field berikutnya
 * di dalam form yang sama tanpa men-submit prematur.
 */
export function focusNextFormField(event: React.KeyboardEvent<HTMLElement>) {
  if (event.key !== "Enter" || event.shiftKey || event.ctrlKey || event.metaKey) return;
  const target = event.target as HTMLElement;
  if (target.tagName === "TEXTAREA" || target.tagName === "BUTTON") return;
  const scope = target.closest("form") ?? event.currentTarget;
  if (!scope) return;

  const focusables = Array.from(
    scope.querySelectorAll<HTMLElement>(
      'input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled])',
    ),
  );
  const idx = focusables.indexOf(target);
  if (idx >= 0 && idx + 1 < focusables.length) {
    event.preventDefault();
    focusables[idx + 1].focus();
  }
}
