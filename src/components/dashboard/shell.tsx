"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut } from "next-auth/react";
import {
  Activity,
  BookOpen,
  CalendarDays,
  ChartColumn,
  ClipboardList,
  FileText,
  LayoutDashboard,
  Search,
  Settings,
  Shield,
  Users,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { setSelectedClientId, useClient } from "@/components/dashboard/client-context";

const NAV = [
  { href: "/dashboard", label: "Overview", icon: LayoutDashboard },
  { href: "/dashboard/studio", label: "Content Studio", icon: FileText },
  { href: "/dashboard/research", label: "Research Intelligence", icon: Search },
  { href: "/dashboard/calendar", label: "Editorial Calendar", icon: CalendarDays },
  { href: "/dashboard/agents", label: "Agent Monitor", icon: Activity },
  { href: "/dashboard/knowledge", label: "Knowledge Base", icon: BookOpen },
  { href: "/dashboard/analytics", label: "Analytics", icon: ChartColumn },
  { href: "/dashboard/reports", label: "Reports", icon: ClipboardList },
  { href: "/dashboard/clients", label: "Clients", icon: Users },
  { href: "/dashboard/settings", label: "Settings", icon: Settings },
];

export function DashboardShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { clientId, clients } = useClient();

  return (
    <div className="flex min-h-screen bg-[#f6f7f9] text-[#0f2744]">
      <aside className="hidden h-screen w-64 shrink-0 border-r border-[#d9e0e8] bg-white md:sticky md:top-0 md:flex md:flex-col print:hidden">
        <div className="flex items-center gap-2 border-b border-[#d9e0e8] px-5 py-5">
          <Shield className="h-5 w-5" />
          <div>
            <div className="text-sm font-semibold">CyberShield</div>
            <div className="text-xs text-[#5b6b7c]">Intelligence</div>
          </div>
        </div>
        <div className="border-b border-[#d9e0e8] px-3 py-3">
          <label className="block text-xs text-[#5b6b7c]">
            Client
            <select
              className="mt-1 w-full rounded-md border border-[#d9e0e8] px-2 py-2 text-sm"
              value={clientId}
              onChange={(event) => setSelectedClientId(event.target.value)}
            >
              {clients.map((client) => (
                <option key={client._id} value={client._id}>
                  {client.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <nav className="flex-1 space-y-1 p-3">
          {NAV.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "flex items-center gap-2 rounded-md px-3 py-2 text-sm",
                  active ? "bg-[#0f2744] text-white" : "text-[#1c3d66] hover:bg-[#eef2f6]",
                )}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </Link>
            );
          })}
        </nav>
        <button
          className="m-3 rounded-md border border-[#d9e0e8] px-3 py-2 text-left text-sm"
          onClick={() => signOut({ callbackUrl: "/login" })}
        >
          Sign out
        </button>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="border-b border-[#d9e0e8] bg-white px-4 py-4 md:px-8 print:hidden">
          <div className="flex items-center justify-between gap-3">
            <div className="text-sm text-[#5b6b7c]">Human-controlled editorial operations</div>
            <select
              className="rounded-md border border-[#d9e0e8] px-2 py-1 text-sm md:hidden"
              value={clientId}
              onChange={(event) => setSelectedClientId(event.target.value)}
            >
              {clients.map((client) => (
                <option key={client._id} value={client._id}>
                  {client.name}
                </option>
              ))}
            </select>
          </div>
          <div className="mt-2 flex gap-2 overflow-x-auto md:hidden">
            {NAV.map((item) => (
              <Link key={item.href} href={item.href} className="whitespace-nowrap rounded border px-2 py-1 text-xs">
                {item.label}
              </Link>
            ))}
          </div>
        </header>
        <main className="flex-1 px-4 py-6 md:px-8">{children}</main>
      </div>
    </div>
  );
}
