"use client";

import { useSyncExternalStore } from "react";

const STORAGE_KEY = "bisa_sidebar_collapsed_groups";
const EMPTY_GROUPS: string[] = [];
const listeners = new Set<() => void>();
const DEFAULT_COLLAPSED_GROUPS = new Set(["Laporan & Audit", "Pengaturan & Lanjutan"]);

let cachedRaw: string | null | undefined;
let cachedParsed: string[] = EMPTY_GROUPS;

function parseGroups(raw: string | null): string[] {
  if (!raw) return EMPTY_GROUPS;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === "string")
      : EMPTY_GROUPS;
  } catch {
    return EMPTY_GROUPS;
  }
}

function getSnapshot(): string[] {
  if (typeof window === "undefined") return EMPTY_GROUPS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw !== cachedRaw) {
      cachedRaw = raw;
      cachedParsed = parseGroups(raw);
    }
    return cachedParsed;
  } catch {
    return EMPTY_GROUPS;
  }
}

function getServerSnapshot(): string[] {
  return EMPTY_GROUPS;
}

function subscribe(onStoreChange: () => void): () => void {
  listeners.add(onStoreChange);
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) onStoreChange();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(onStoreChange);
    window.removeEventListener("storage", onStorage);
  };
}

/**
 * Shared expansion state for grouped sidebar/mobile navigation.
 * Groups default to expanded so users see the full module map without
 * extra clicks, while collapsed group preferences persist across routes.
 */
export function useSidebarGroupExpansion(activeGroupKey: string | null) {
  const storedIds = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const isGroupExpanded = (id: string) => {
    if (id === activeGroupKey) return true;
    if (DEFAULT_COLLAPSED_GROUPS.has(id)) {
      return storedIds.includes(`+${id}`);
    }
    return !storedIds.includes(id);
  };

  const toggleGroup = (id: string) => {
    if (id === activeGroupKey) return;
    const current = getSnapshot();
    const token = DEFAULT_COLLAPSED_GROUPS.has(id) ? `+${id}` : id;
    const next = current.includes(token)
      ? current.filter((entry) => entry !== token)
      : [...current, token];
    const raw = JSON.stringify(next);
    cachedRaw = raw;
    cachedParsed = next;
    try {
      window.localStorage.setItem(STORAGE_KEY, raw);
    } catch {
      // Ignore storage quota / privacy mode errors.
    }
    listeners.forEach((listener) => listener());
  };

  return { isGroupExpanded, toggleGroup };
}
