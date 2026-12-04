import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

function SidebarAside({
  collapsed = false,
  rail = false,
  className,
  ...props
}: React.ComponentProps<"aside"> & {
  collapsed?: boolean;
  rail?: boolean;
}) {
  return (
    <aside
      data-slot="sidebar"
      data-collapsed={collapsed || undefined}
      data-rail={rail || undefined}
      className={cn(
        "group/sidebar module-sidebar no-print sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground lg:flex",
        collapsed ? "w-16" : "w-[var(--shell-sidebar-width,232px)]",
        className,
      )}
      {...props}
    />
  );
}

function SidebarHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-header"
      className={cn("shrink-0", className)}
      {...props}
    />
  );
}

function SidebarContent({ className, ...props }: React.ComponentProps<"nav">) {
  return (
    <nav
      data-slot="sidebar-content"
      className={cn("flex-1", className)}
      {...props}
    />
  );
}

function SidebarFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-footer"
      className={cn("shrink-0 border-t border-sidebar-border", className)}
      {...props}
    />
  );
}

function SidebarGroup({ className, ...props }: React.ComponentProps<"section">) {
  return (
    <section
      data-slot="sidebar-group"
      className={cn("min-w-0", className)}
      {...props}
    />
  );
}

function SidebarGroupLabel({
  className,
  ...props
}: React.ComponentProps<"button">) {
  return (
    <button
      data-slot="sidebar-group-label"
      type="button"
      className={cn(
        "flex w-full items-center gap-1.5 rounded-md px-2.5 py-1 text-left text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring enabled:hover:text-shell-hover-foreground disabled:cursor-default",
        className,
      )}
      {...props}
    />
  );
}

const sidebarMenuButtonVariants = cva(
  "group flex items-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
  {
    variants: {
      variant: {
        default:
          "gap-2.5 px-2.5 py-[7px] text-[13px] text-shell-item hover:bg-shell-hover hover:text-shell-hover-foreground",
        collapsed:
          "relative size-10 shrink-0 justify-center rounded-lg text-shell-item hover:bg-shell-hover hover:text-shell-hover-foreground",
        flyout:
          "gap-2.5 px-2.5 py-2 text-[12px] text-foreground/80 hover:bg-muted hover:text-foreground",
        mobile:
          "min-h-11 gap-2.5 px-2.5 py-2 text-[13px] text-shell-item hover:bg-shell-hover hover:text-shell-hover-foreground",
        pos:
          "min-h-12 flex-col justify-center gap-1 rounded-lg px-1 text-[11px] font-semibold xl:min-h-11 xl:flex-row xl:justify-start xl:gap-3 xl:px-3 xl:text-[13px]",
      },
      active: {
        true: "",
        false: "",
      },
    },
    compoundVariants: [
      {
        variant: ["default", "mobile"],
        active: true,
        className:
          "bg-shell-active font-semibold text-shell-active-foreground shadow-[inset_3px_0_0_var(--shell-active-bar)]",
      },
      {
        variant: "collapsed",
        active: true,
        className:
          "bg-shell-active font-semibold text-shell-active-foreground ring-1 ring-shell-active-bar/25",
      },
      {
        variant: "flyout",
        active: true,
        className:
          "bg-primary-soft font-semibold text-primary shadow-[inset_3px_0_0_var(--primary)]",
      },
      {
        variant: "pos",
        active: true,
        className: "bg-white/12 text-[var(--pos-gold-soft)]",
      },
      {
        variant: "pos",
        active: false,
        className: "text-[var(--pos-command-muted)] hover:bg-white/8 hover:text-white",
      },
    ],
    defaultVariants: {
      variant: "default",
      active: false,
    },
  },
);

export type SidebarMenuButtonVariants = VariantProps<typeof sidebarMenuButtonVariants>;

function SidebarMenuBadge({
  count,
  tone = "red",
  placement = "inline",
  className,
}: {
  count: number;
  tone?: "amber" | "red";
  placement?: "inline" | "corner";
  className?: string;
}) {
  if (count <= 0) return null;
  const label = count > 99 ? "99+" : count;
  return (
    <span
      data-slot="sidebar-menu-badge"
      className={cn(
        "num shrink-0 rounded-full text-[11px] font-semibold",
        placement === "corner"
          ? "absolute right-1 top-1 px-1 leading-[16px] ring-2 ring-sidebar"
          : "ml-auto px-1.5 py-px leading-4",
        tone === "amber"
          ? "bg-tone-amber-soft text-tone-amber"
          : "bg-tone-red-soft text-tone-red",
        className,
      )}
    >
      {label}
    </span>
  );
}

export {
  SidebarAside,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenuBadge,
  sidebarMenuButtonVariants,
};
