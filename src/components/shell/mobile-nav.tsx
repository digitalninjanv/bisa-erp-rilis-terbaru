"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeft, Check, ChevronDown, Menu } from "lucide-react";
import { MODULES, groupNavItems, navGroupId, resolveActiveNavItem, type ModuleKey, type NavItem } from "@/lib/modules";
import { NavMenuLink, type NavBadges } from "@/components/shell/nav-menu-link";
import { SidebarGroup, SidebarGroupLabel } from "@/components/ui/sidebar";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { useCurrentHash } from "@/components/shell/use-current-hash";
import { useSidebarGroupExpansion } from "@/components/shell/use-sidebar-groups";

export function MobileNav({
  moduleKey,
  permissions,
  items: itemsProp,
  title,
  badges,
  activeHref,
  allowedKeys = [],
  settingsMode = false,
}: {
  moduleKey?: ModuleKey;
  permissions?: string[];
  items?: NavItem[];
  title?: string;
  badges?: NavBadges;
  activeHref?: string | null;
  allowedKeys?: ModuleKey[];
  settingsMode?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [moduleListOpen, setModuleListOpen] = useState(false);
  const pathname = usePathname();
  const [hash, setHash] = useCurrentHash(pathname);
  const activeModule = moduleKey ? MODULES[moduleKey] : null;
  const source = itemsProp ?? activeModule?.nav ?? [];
  const items = permissions
    ? source.filter((item) => !item.permission || permissions.includes(item.permission))
    : source;
  const groups = groupNavItems(items);
  const activeItem = resolveActiveNavItem(items, pathname, hash, activeHref);
  const activeGroup = activeItem?.group ?? null;
  const activeGroupEntry = groups.find((entry) => entry.group === activeGroup);
  const activeGroupKey = activeGroupEntry ? navGroupId(activeGroupEntry) : null;
  const { isGroupExpanded, toggleGroup } = useSidebarGroupExpansion(activeGroupKey);

  const renderItem = (item: NavItem) => (
    <NavMenuLink
      key={item.href}
      item={item}
      active={item.href === activeItem?.href}
      badge={badges?.[item.href]}
      variant="mobile"
      onNavigate={() => {
        const hashPart = item.href.split("#")[1];
        setHash(hashPart ? `#${hashPart}` : "");
        setOpen(false);
      }}
    />
  );

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger
        render={
          <button
            type="button"
            className="no-print relative grid size-11 place-items-center rounded-md border border-border bg-card text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden"
            aria-label="Buka menu"
          />
        }
      >
        <Menu className="size-4" />
      </SheetTrigger>

      <SheetContent
        side="left"
        className="no-print w-[min(340px,88vw)] gap-0 bg-sidebar p-0 text-sidebar-foreground sm:max-w-[340px] lg:hidden"
      >
        <SheetHeader className="border-b border-shell-divider px-4 py-3">
          <SheetTitle className="flex items-center gap-2 text-sm font-semibold text-shell-title">
            <span className="grid size-7 place-items-center rounded bg-shell-logo text-sm font-bold text-shell-logo-foreground">
              b
            </span>
            <span>{title ?? activeModule?.name ?? "Navigasi"}</span>
          </SheetTitle>
        </SheetHeader>

        {allowedKeys.length ? (
          <div className="border-b border-shell-divider p-3">
            <button
              type="button"
              onClick={() => setModuleListOpen((value) => !value)}
              aria-expanded={moduleListOpen}
              className="flex min-h-11 w-full items-center gap-2 rounded-md border border-sidebar-border bg-shell-track/55 px-2.5 text-left transition-colors hover:bg-shell-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
            >
              {(() => {
                const Icon = activeModule?.icon ?? MODULES[allowedKeys[0]].icon;
                return <Icon className="size-4 shrink-0 text-primary" />;
              })()}
              <span className="min-w-0 flex-1 truncate text-xs font-medium">
                {settingsMode ? "Pengaturan" : activeModule?.name ?? "Pilih modul"}
              </span>
              <ChevronDown className={cn("size-4 transition-transform", moduleListOpen && "rotate-180")} />
            </button>
            {moduleListOpen ? (
              <nav aria-label="Pindah modul" className="mt-1 space-y-0.5">
                {allowedKeys.map((key) => {
                  const moduleConfig = MODULES[key];
                  const Icon = moduleConfig.icon;
                  const active = !settingsMode && key === moduleKey;
                  return (
                    <Link
                      key={key}
                      href={moduleConfig.href}
                      onClick={() => setOpen(false)}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "flex min-h-10 items-center gap-2 rounded-md px-2.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
                        active ? "bg-shell-active font-semibold text-shell-active-foreground" : "text-shell-item hover:bg-shell-hover",
                      )}
                    >
                      <Icon className="size-4" />
                      <span className="flex-1">{moduleConfig.name}</span>
                      {active ? <Check className="size-3.5" /> : null}
                    </Link>
                  );
                })}
              </nav>
            ) : null}
          </div>
        ) : null}

        <nav className="flex-1 space-y-3 overflow-y-auto p-2">
          {groups.map((entry, index) => {
            if (!entry.group) {
              return <div key={`grup-${index}`} className="space-y-0.5">{entry.items.map(renderItem)}</div>;
            }
            const groupId = navGroupId(entry);
            const expanded = isGroupExpanded(groupId);
            return (
              <SidebarGroup key={groupId}>
                <SidebarGroupLabel
                  disabled={groupId === activeGroupKey}
                  onClick={() => toggleGroup(groupId)}
                  aria-expanded={expanded}
                  className={cn("min-h-10 text-shell-muted enabled:hover:bg-shell-hover", index === 0 && "mt-1")}
                >
                  <span className="min-w-0 flex-1 truncate">{entry.group}</span>
                  <ChevronDown className={cn("size-3.5 shrink-0 transition-transform", !expanded && "-rotate-90")} />
                </SidebarGroupLabel>
                {expanded ? <div className="mt-0.5 space-y-0.5 pb-1">{entry.items.map(renderItem)}</div> : null}
              </SidebarGroup>
            );
          })}
        </nav>

        <Link
          href="/app"
          onClick={() => setOpen(false)}
          className="flex items-center gap-2 border-t border-shell-divider px-4 py-3 text-xs text-shell-footer transition-colors hover:bg-shell-hover hover:text-shell-hover-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
        >
          <ArrowLeft className="size-3.5" /> Kembali ke beranda
        </Link>
      </SheetContent>
    </Sheet>
  );
}
