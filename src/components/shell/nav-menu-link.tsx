"use client";

import Link from "next/link";
import { SidebarMenuBadge, sidebarMenuButtonVariants } from "@/components/ui/sidebar";
import type { NavItem } from "@/lib/modules";
import { cn } from "@/lib/utils";

export type NavBadge = { count: number; tone?: "amber" | "red" };
export type NavBadges = Record<string, NavBadge>;

export function NavMenuLink({
  item,
  active,
  badge,
  variant = "default",
  onNavigate,
  className,
}: {
  item: NavItem;
  active: boolean;
  badge?: NavBadge;
  variant?: "default" | "flyout" | "mobile";
  onNavigate?: () => void;
  className?: string;
}) {
  const Icon = item.icon;
  const iconTone =
    variant === "flyout"
      ? active
        ? "text-primary"
        : "text-muted-foreground group-hover:text-foreground"
      : active
        ? "text-shell-active-foreground"
        : "text-shell-muted group-hover:text-shell-hover-foreground";

  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={cn(sidebarMenuButtonVariants({ variant, active }), className)}
    >
      <Icon className={cn("size-4 shrink-0", iconTone)} />
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
      {badge && badge.count > 0 ? (
        <SidebarMenuBadge count={badge.count} tone={badge.tone} />
      ) : null}
    </Link>
  );
}
