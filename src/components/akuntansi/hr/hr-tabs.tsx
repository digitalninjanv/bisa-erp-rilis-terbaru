"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export type HrNavTab = {
  href: string;
  label: string;
  badge?: number;
};

/**
 * Navigasi sub-halaman HR (menggunakan <nav> + <Link>, bukan ARIA tabs,
 * sesuai panduan aksesibilitas untuk perpindahan rute).
 */
export function HrSubNav({
  label,
  items,
}: {
  label: string;
  items: HrNavTab[];
}) {
  const pathname = usePathname();

  return (
    <nav
      aria-label={label}
      className="mt-4 flex flex-nowrap gap-1 overflow-x-auto border-b border-border pb-px"
    >
      {items.map((item) => {
        const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`relative inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2 text-[12px] font-medium transition-colors ${
              active
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground"
            }`}
          >
            <span>{item.label}</span>
            {typeof item.badge === "number" && item.badge > 0 ? (
              <span className="num rounded-full bg-amber-500/15 px-1.5 py-0.5 text-xs font-semibold text-amber-700 dark:text-amber-300">
                {item.badge}
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}

export type HrTabOption<T extends string> = {
  id: T;
  label: string;
  badge?: number | string;
};

/**
 * Tab in-page (WAI-ARIA tablist) untuk memecah halaman HR yang panjang
 * menjadi tampilan fokus per tugas tanpa kehilangan konteks.
 */
export function HrTabBar<T extends string>({
  label,
  tabs,
  active,
  onChange,
}: {
  label: string;
  tabs: Array<HrTabOption<T>>;
  active: T;
  onChange: (id: T) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className="flex flex-nowrap gap-1 overflow-x-auto border-b border-border pb-px"
    >
      {tabs.map((tab) => {
        const selected = tab.id === active;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={`hr-tab-${tab.id}`}
            aria-selected={selected}
            onClick={() => onChange(tab.id)}
            className={`relative inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-3.5 py-2 text-[12px] font-medium transition-colors ${
              selected
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground"
            }`}
          >
            <span>{tab.label}</span>
            {tab.badge !== undefined && tab.badge !== 0 ? (
              <span className="num rounded-full bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground">
                {tab.badge}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
