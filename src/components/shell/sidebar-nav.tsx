"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BookOpen,
  Boxes,
  ChevronDown,
  ClipboardCheck,
  Database,
  FileBarChart,
  ListTree,
  ShoppingCart,
  Wallet,
  X,
  type LucideIcon,
} from "lucide-react";
import { MODULES, groupNavItems, navGroupId, resolveActiveNavItem, type ModuleKey, type NavItem } from "@/lib/modules";
import { useSidebarCollapsed } from "@/components/shell/sidebar-frame";
import { NavMenuLink, type NavBadge, type NavBadges } from "@/components/shell/nav-menu-link";
import {
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenuBadge,
  sidebarMenuButtonVariants,
} from "@/components/ui/sidebar";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { useCurrentHash } from "@/components/shell/use-current-hash";
import { useSidebarGroupExpansion } from "@/components/shell/use-sidebar-groups";

export type { NavBadge, NavBadges };

type RailFlyout = { groupId: string; top: number };

const NAV_GROUP_ICONS: Record<string, LucideIcon> = {
  Pengadaan: ShoppingCart,
  Persediaan: Boxes,
  "Operasi Stok": ClipboardCheck,
  "Data Master": Database,
  "Keuangan harian": Wallet,
  Pembukuan: BookOpen,
  "Laporan & pengendalian": FileBarChart,
  "Bagan akun & pengaturan": ListTree,
};

function hashFromHref(href: string): string {
  const part = href.split("#")[1];
  return part ? `#${part}` : "";
}

/**
 * Nav sidebar bersama. Pemakaian modul (bawaan): `moduleKey` +
 * `permissions`. Pemakaian non-modul (cangkang Pengaturan): teruskan
 * `items` tersaring + `activeHref` eksplisit.
 */
export function SidebarNav({
  moduleKey,
  permissions,
  items: itemsProp,
  activeHref,
  badges,
  rail = false,
}: {
  moduleKey?: ModuleKey;
  permissions?: string[];
  items?: NavItem[];
  activeHref?: string | null;
  badges?: NavBadges;
  rail?: boolean;
}) {
  const pathname = usePathname();
  const [hash, setHash] = useCurrentHash(pathname);
  const collapsed = useSidebarCollapsed();
  const activeModule = moduleKey ? MODULES[moduleKey] : null;
  const source = itemsProp ?? activeModule?.nav ?? [];
  const items = permissions
    ? source.filter((item) => !item.permission || permissions.includes(item.permission))
    : source;
  const groups = groupNavItems(items);
  const grouped = groups.some((entry) => entry.group !== null);

  const activeItem = resolveActiveNavItem(items, pathname, hash, activeHref);
  const isItemActive = (item: NavItem) => item.href === activeItem?.href;
  const activeGroup = activeItem?.group ?? null;
  const activeGroupEntry = groups.find((entry) => entry.group === activeGroup);
  const activeGroupKey = activeGroupEntry ? navGroupId(activeGroupEntry) : null;
  const { isGroupExpanded, toggleGroup } = useSidebarGroupExpansion(activeGroupKey);

  const [flyout, setFlyout] = useState<RailFlyout | null>(null);
  const flyoutRef = useRef<HTMLDivElement>(null);
  const flyoutTriggerRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!flyout) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setFlyout(null);
        flyoutTriggerRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [flyout]);

  function openRailGroup(groupId: string, event: React.MouseEvent<HTMLButtonElement>) {
    flyoutTriggerRef.current = event.currentTarget;
    if (flyout?.groupId === groupId) {
      setFlyout(null);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const top = Math.max(8, Math.min(rect.top, window.innerHeight - 420));
    setFlyout({ groupId, top });
  }

  const renderItem = (item: NavItem) => {
    const Icon = item.icon;
    const active = isItemActive(item);
    const badge = badges?.[item.href];

    if (collapsed) {
      return (
        <Tooltip key={item.href}>
          <TooltipTrigger
            render={
              <Link
                href={item.href}
                onClick={() => setHash(hashFromHref(item.href))}
                aria-label={item.label}
                aria-current={active ? "page" : undefined}
                className={sidebarMenuButtonVariants({ variant: "collapsed", active })}
              />
            }
          >
            <Icon
              className={cn(
                "size-5 shrink-0",
                active ? "text-shell-active-foreground" : "text-shell-muted group-hover:text-shell-hover-foreground",
              )}
            />
            {badge && badge.count > 0 ? (
              <SidebarMenuBadge count={badge.count} tone={badge.tone} placement="corner" />
            ) : null}
          </TooltipTrigger>
          <TooltipContent side="right" sideOffset={8}>
            {item.label}
            {badge && badge.count > 0 ? (
              <span className="opacity-80">· {badge.count} menunggu</span>
            ) : null}
          </TooltipContent>
        </Tooltip>
      );
    }

    return (
      <NavMenuLink
        key={item.href}
        item={item}
        active={active}
        badge={badge}
        onNavigate={() => setHash(hashFromHref(item.href))}
      />
    );
  };

  const flyoutGroup = flyout
    ? groups.find((entry) => navGroupId(entry) === flyout.groupId)
    : undefined;

  const railBody = (
    <div className="flex flex-col items-center gap-1 px-2 py-2">
      {groups.map((entry) => {
        if (!entry.group) {
          return (
            <div key={`rail-${entry.items[0]?.href}`} className="flex w-full flex-col items-center gap-1">
              {entry.items.map(renderItem)}
            </div>
          );
        }
        const group = entry.group;
        const groupId = navGroupId(entry);
        const Icon = NAV_GROUP_ICONS[group] ?? entry.items[0]?.icon;
        if (!Icon) return null;
        const active = entry.items.some(isItemActive);
        const open = flyout?.groupId === groupId;
        const badgeTotal = entry.items.reduce(
          (acc, item) => acc + (badges?.[item.href]?.count ?? 0),
          0,
        );
        return (
          <Tooltip key={groupId}>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  onClick={(event) => openRailGroup(groupId, event)}
                  aria-label={group}
                  aria-expanded={open}
                  className={cn(
                    "relative grid size-10 shrink-0 place-items-center rounded-lg text-shell-muted transition-colors hover:bg-shell-hover hover:text-shell-hover-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
                    active &&
                      "bg-shell-active text-shell-active-foreground ring-1 ring-shell-active-bar/25",
                    open && "bg-shell-hover text-shell-hover-foreground",
                  )}
                />
              }
            >
              <Icon className="size-5" strokeWidth={1.7} />
              {badgeTotal > 0 ? (
                <span className="num absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-tone-red px-1 text-[11px] font-bold leading-4 text-white ring-2 ring-sidebar">
                  {badgeTotal > 9 ? "9+" : badgeTotal}
                </span>
              ) : null}
            </TooltipTrigger>
            <TooltipContent side="right" sideOffset={8}>
              {group}
            </TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  );

  const navBody = !grouped ? (
    <>
      {collapsed ? null : (
        <p className="px-2.5 pb-1 pt-2 text-xs font-semibold text-shell-muted">
          Menu
        </p>
      )}
      {items.map(renderItem)}
    </>
  ) : (
    <div className="space-y-4">
      {groups.map((entry, index) => {
        if (!entry.group) {
          return (
            <div key={`grup-${index}`} className="space-y-0.5">
              {entry.items.map(renderItem)}
            </div>
          );
        }
        const groupId = navGroupId(entry);
        const closed = !isGroupExpanded(groupId);
        const hasActive = entry.items.some(isItemActive);
        return (
          <SidebarGroup key={groupId}>
            <SidebarGroupLabel
              disabled={groupId === activeGroupKey}
              onClick={() => toggleGroup(groupId)}
              aria-expanded={!closed}
            >
              <span
                className={cn(
                  "flex-1 truncate",
                  hasActive ? "text-shell-active-foreground" : "text-shell-muted",
                )}
              >
                {entry.group}
              </span>
              {hasActive && closed ? (
                <span aria-hidden className="size-1.5 rounded-full bg-shell-active-bar" />
              ) : null}
              <ChevronDown
                className={cn(
                  "size-3.5 shrink-0 text-shell-muted transition-transform",
                  closed && "-rotate-90",
                )}
              />
            </SidebarGroupLabel>
            {closed ? null : (
              <div id={`${groupId}-links`} className="mt-1 space-y-0.5">
                {entry.items.map(renderItem)}
              </div>
            )}
          </SidebarGroup>
        );
      })}
    </div>
  );

  const showRail = collapsed && rail && grouped;

  return (
    <>
      <SidebarContent
        className={
          showRail
            ? "overflow-visible"
            : cn("overflow-y-auto px-2 py-2", !grouped && "space-y-0.5")
        }
      >
        {collapsed ? (
          <TooltipProvider delay={250}>
            {showRail ? railBody : navBody}
          </TooltipProvider>
        ) : (
          navBody
        )}
      </SidebarContent>

      {showRail && flyout && flyoutGroup && typeof document !== "undefined"
        ? createPortal(
            <>
              <button
                type="button"
                aria-label="Tutup menu"
                onClick={() => setFlyout(null)}
                style={{ left: 64 }}
                className="fixed inset-y-0 right-0 z-[65] cursor-default bg-transparent"
              />
              <div
                ref={flyoutRef}
                id={`rail-flyout-${flyout.groupId}`}
                aria-label={flyoutGroup.group ?? "Menu"}
                role="region"
                style={{ top: flyout.top, left: 72 }}
                className="fixed z-[70] max-h-[calc(100vh-16px)] w-[320px] overflow-y-auto rounded-lg border border-border bg-card p-1.5 shadow-[var(--shadow-pop)]"
              >
                <div className="mb-1 flex items-center gap-2 px-2 py-1.5">
                  <span className="grid size-7 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
                    {(() => {
                      const Icon = flyoutGroup.items[0]?.icon;
                      return Icon ? <Icon className="size-4" strokeWidth={1.7} /> : null;
                    })()}
                  </span>
                  <p className="flex-1 truncate text-[12px] font-semibold text-foreground">
                    {flyoutGroup.group}
                  </p>
                  <button
                    type="button"
                    onClick={() => setFlyout(null)}
                    aria-label="Tutup menu"
                    className="grid size-7 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <X className="size-4" />
                  </button>
                </div>
                <nav aria-label={flyoutGroup.group ?? "Menu"} className="space-y-0.5">
                  {flyoutGroup.items.map((item) => (
                    <NavMenuLink
                      key={item.href}
                      item={item}
                      active={isItemActive(item)}
                      badge={badges?.[item.href]}
                      variant="flyout"
                      onNavigate={() => {
                        setHash(hashFromHref(item.href));
                        setFlyout(null);
                      }}
                    />
                  ))}
                </nav>
              </div>
            </>,
            document.body,
          )
        : null}
    </>
  );
}
