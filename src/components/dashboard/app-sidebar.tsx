"use client";

import { useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useHydrated } from "@/hooks/use-hydrated";
import { CalendarDays, Shield, X } from "lucide-react";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import { DASHBOARD_NAV } from "@/components/dashboard/nav";
import { useClient, withClientId } from "@/components/dashboard/client-context";
import { useInitialAppName } from "@/components/dashboard/branding-context";
import { apiGet } from "@/lib/api/client";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar";
import { cn } from "@/lib/utils";

function nextRunLabel(timezone: string, hour = 6, minute = 0) {
  const now = new Date();
  const today = formatInTimeZone(now, timezone, "yyyy-MM-dd");
  const padded = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00`;
  let scheduled = fromZonedTime(`${today}T${padded}`, timezone);
  if (scheduled.getTime() <= now.getTime()) {
    const tomorrow = formatInTimeZone(new Date(now.getTime() + 36 * 60 * 60 * 1000), timezone, "yyyy-MM-dd");
    scheduled = fromZonedTime(`${tomorrow}T${padded}`, timezone);
  }
  return {
    day: formatInTimeZone(scheduled, timezone, "EEE, d MMM yyyy"),
    time: `${formatInTimeZone(scheduled, timezone, "hh:mm a")} (${timezone})`,
  };
}

export function AppSidebar() {
  const pathname = usePathname();
  const { isMobile, setOpenMobile } = useSidebar();
  const { clientId, clients } = useClient();
  const activeClient = clients.find((client) => client._id === clientId);
  const approvals = useQuery({
    queryKey: ["approvals-count", clientId],
    enabled: Boolean(clientId),
    queryFn: () => apiGet<{ total: number }>(withClientId("/api/content?status=pending_approval&limit=1", clientId)),
  });
  const pending = approvals.data?.total ?? 0;
  const branding = useQuery({
    queryKey: ["settings"],
    queryFn: () => apiGet<{ settings: { appName?: string; logoConfigured?: boolean; logoUpdatedAt?: string | null } }>("/api/settings"),
  });
  const initialAppName = useInitialAppName();
  const hydrated = useHydrated();
  const appName = hydrated ? branding.data?.settings.appName?.trim() || initialAppName : initialAppName;
  const nameParts = appName.split(/\s+/);
  const brandTitle = nameParts[0] || appName;
  const brandSubtitle = nameParts.slice(1).join(" ");
  const logoSrc = branding.data?.settings.logoConfigured
    ? `/api/settings/logo?v=${encodeURIComponent(String(branding.data.settings.logoUpdatedAt ?? ""))}`
    : "";
  const nextRun =
    hydrated && activeClient
      ? nextRunLabel(activeClient.timezone, activeClient.generationHour ?? 6, activeClient.generationMinute ?? 0)
      : null;

  useEffect(() => {
    if (isMobile) setOpenMobile(false);
  }, [pathname, isMobile, setOpenMobile]);

  return (
    <Sidebar collapsible="icon" variant="sidebar" className="print:hidden">
      <SidebarHeader className="gap-0 border-b border-[#edf1f6] px-3 py-0 dark:border-sidebar-border">
        <div className="flex h-16 items-center gap-1">
          <SidebarMenu className="min-w-0 flex-1">
            <SidebarMenuItem>
              <SidebarMenuButton
                asChild
                size="lg"
                tooltip={appName}
                className="h-12 gap-3 px-1 hover:bg-transparent active:bg-transparent data-active:bg-transparent"
              >
                <Link href="/dashboard" aria-label={appName}>
                  <div className="flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[#10284a] text-white">
                    {logoSrc ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={logoSrc} alt="" className="size-9 object-cover" />
                    ) : (
                      <Shield className="size-4" />
                    )}
                  </div>
                  <div className="grid min-w-0 flex-1 text-left leading-none group-data-[collapsible=icon]:hidden">
                    <span className="truncate text-[15px] font-semibold tracking-tight text-[#10284a] dark:text-white">
                      {brandTitle}
                    </span>
                    {brandSubtitle ? (
                      <span className="mt-1 truncate text-[11px] font-medium text-slate-500">{brandSubtitle}</span>
                    ) : null}
                  </div>
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
          {isMobile ? (
            <button
              type="button"
              className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-[#f4f7fb] hover:text-[#10284a]"
              aria-label="Close sidebar"
              onClick={() => setOpenMobile(false)}
            >
              <X className="size-4" />
            </button>
          ) : null}
        </div>
      </SidebarHeader>
      <SidebarContent className="gap-1 px-3 py-4">
        {DASHBOARD_NAV.map((group, index) => (
          <SidebarGroup key={group.label ?? `main-${index}`} className="px-0 py-1">
            {group.label ? (
              <SidebarGroupLabel className="mb-1.5 h-6 px-2 text-[10px] font-semibold tracking-[0.16em] text-slate-400 uppercase group-data-[collapsible=icon]:hidden">
                {group.label}
              </SidebarGroupLabel>
            ) : (
              <SidebarGroupLabel className="mb-1.5 h-6 px-2 text-[10px] font-semibold tracking-[0.16em] text-slate-400 uppercase group-data-[collapsible=icon]:hidden">
                Menu
              </SidebarGroupLabel>
            )}
            <SidebarGroupContent>
              <SidebarMenu className="gap-1">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = item.href === "/dashboard" ? pathname === item.href : pathname.startsWith(item.href);
                  const showBadge = item.badgeKey === "approvals" && pending > 0;
                  return (
                    <SidebarMenuItem key={item.href}>
                      <SidebarMenuButton
                        asChild
                        isActive={active}
                        tooltip={item.label}
                        className={cn(
                          "h-10 rounded-xl px-2 text-[13px] font-medium transition-colors [&_svg]:size-4",
                          showBadge && "pr-8",
                          active
                            ? "bg-[#10284a] text-white hover:bg-[#10284a] hover:text-white data-active:bg-[#10284a] data-active:text-white [&_svg]:text-white"
                            : "text-slate-600 hover:bg-[#f4f7fb] hover:text-[#10284a]",
                        )}
                      >
                        <Link
                          href={item.href}
                          aria-current={active ? "page" : undefined}
                          onClick={() => {
                            if (isMobile) setOpenMobile(false);
                          }}
                        >
                          <span
                            className={cn(
                              "flex size-7 shrink-0 items-center justify-center rounded-lg",
                              active ? "bg-white/15 text-white" : "bg-[#f4f7fb] text-slate-500",
                            )}
                          >
                            <Icon />
                          </span>
                          <span className={cn("group-data-[collapsible=icon]:hidden", active && "text-white")}>{item.label}</span>
                        </Link>
                      </SidebarMenuButton>
                      {showBadge ? (
                        <SidebarMenuBadge className="top-2.5 right-2 h-4 min-w-4 rounded-full bg-[#1d4ed8] px-1 text-[10px] font-semibold text-white peer-data-active/menu-button:bg-white peer-data-active/menu-button:text-[#10284a]">
                          {pending}
                        </SidebarMenuBadge>
                      ) : null}
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>
      <SidebarFooter className="border-t border-[#edf1f6] px-3 py-3 group-data-[collapsible=icon]:hidden dark:border-sidebar-border">
        {nextRun ? (
          <div className="rounded-xl border border-[#e4ebf3] bg-[#f8fafc] p-3 dark:border-sidebar-border dark:bg-sidebar-accent">
            <div className="flex items-start gap-2.5">
              <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-white text-[#1d4ed8] ring-1 ring-[#e4ebf3] dark:bg-background">
                <CalendarDays className="size-3.5" />
              </div>
              <div className="min-w-0">
                <div className="text-[10px] font-semibold tracking-[0.14em] text-[#1d4ed8] uppercase">Next run</div>
                <div className="mt-0.5 truncate text-[13px] font-semibold text-[#10284a] dark:text-white">{nextRun.day}</div>
                <div className="truncate text-[11px] text-slate-500">{nextRun.time}</div>
              </div>
            </div>
          </div>
        ) : !hydrated ? (
          <div className="h-[68px]" aria-hidden />
        ) : null}
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
