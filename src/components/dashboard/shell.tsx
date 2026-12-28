"use client";

import type { CSSProperties } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useHydrated } from "@/hooks/use-hydrated";
import { Bell, CalendarDays } from "lucide-react";
import { format } from "date-fns";
import { AppSidebar } from "@/components/dashboard/app-sidebar";
import { SearchDialog } from "@/components/dashboard/search-dialog";
import { ThemeSwitcher } from "@/components/dashboard/theme-switcher";
import { AutomationToggle, LiveStatus } from "@/components/dashboard/live-controls";
import { useClient, withClientId } from "@/components/dashboard/client-context";
import { apiGet } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";

export function DashboardShell({ children }: { children: React.ReactNode }) {
  const { clientId } = useClient();
  const approvals = useQuery({
    queryKey: ["approvals-count", clientId],
    enabled: Boolean(clientId),
    queryFn: () => apiGet<{ total: number }>(withClientId("/api/content?status=pending_approval&limit=1", clientId)),
  });
  const pending = approvals.data?.total ?? 0;
  const hydrated = useHydrated();
  const todayLabel = hydrated ? format(new Date(), "EEE, d MMM yyyy") : "";

  return (
    <SidebarProvider
      style={
        {
          "--sidebar-width": "17rem",
          "--sidebar-width-icon": "3.25rem",
        } as CSSProperties
      }
    >
      <AppSidebar />
      <SidebarInset className="min-w-0 overflow-x-clip bg-[#f4f7fb] print:m-0 dark:bg-background">
        <header className="flex h-16 shrink-0 items-center gap-3 border-b border-[#e8eef5] bg-white/90 px-4 print:hidden backdrop-blur-sm lg:px-6 dark:border-sidebar-border dark:bg-background/90">
          <SidebarTrigger className="-ml-1 text-slate-500 hover:bg-[#f4f7fb] hover:text-[#10284a]" />
          <div className="flex min-w-0 flex-1 items-center">
            <SearchDialog />
          </div>
          <div className="flex items-center gap-2 sm:gap-3">
            <LiveStatus />
            <AutomationToggle />
            <div className="hidden items-center gap-2 rounded-full border border-[#e4ebf3] bg-white px-3 py-2 text-sm text-slate-600 shadow-xs md:flex dark:bg-card">
              <CalendarDays className="size-4 text-[#1d4ed8]" />
              <span>{todayLabel || "\u00a0"}</span>
            </div>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" className="relative rounded-full bg-white shadow-xs dark:bg-card" aria-label="Notifications">
                  <Bell className="size-4" />
                  {pending > 0 ? (
                    <span className="absolute -top-0.5 -right-0.5 flex size-4 items-center justify-center rounded-full bg-red-500 text-[10px] font-semibold text-white">
                      {pending > 9 ? "9+" : pending}
                    </span>
                  ) : null}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                <DropdownMenuLabel>Notifications</DropdownMenuLabel>
                <DropdownMenuSeparator />
                {pending > 0 ? (
                  <DropdownMenuItem asChild>
                    <Link href="/dashboard/approvals">{pending} draft{pending === 1 ? "" : "s"} waiting for review</Link>
                  </DropdownMenuItem>
                ) : (
                  <div className="px-2 py-3 text-sm text-muted-foreground">No drafts waiting for review.</div>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            <ThemeSwitcher />
          </div>
        </header>
        <div className="@container/main min-h-0 min-w-0 flex-1 overflow-x-hidden px-4 pb-6 lg:px-6">{children}</div>
      </SidebarInset>
    </SidebarProvider>
  );
}
