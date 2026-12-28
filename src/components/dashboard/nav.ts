import {
  Activity,
  BookOpen,
  CalendarDays,
  ChartColumn,
  ClipboardCheck,
  ClipboardList,
  FileText,
  Gauge,
  Layers3,
  LayoutDashboard,
  Plug,
  ScrollText,
  Search,
  Settings,
  Users,
  Wallet,
  Workflow,
  type LucideIcon,
} from "lucide-react";

export interface DashboardNavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  badgeKey?: "approvals";
}

export interface DashboardNavGroup {
  label?: string;
  items: DashboardNavItem[];
}

export const DASHBOARD_NAV: DashboardNavGroup[] = [
  {
    items: [
      { href: "/dashboard", label: "Overview", icon: LayoutDashboard },
      { href: "/dashboard/studio", label: "Content Studio", icon: FileText },
      { href: "/dashboard/scores", label: "Post Scores", icon: Gauge },
      { href: "/dashboard/calendar", label: "Editorial Calendar", icon: CalendarDays },
      { href: "/dashboard/research", label: "Desk Evidence", icon: Search },
      { href: "/dashboard/knowledge", label: "Knowledge Base", icon: BookOpen },
      { href: "/dashboard/live", label: "Live Agents", icon: Workflow },
      { href: "/dashboard/agents", label: "Agent Monitor", icon: Activity },
      { href: "/dashboard/costs", label: "Cost Limits", icon: Wallet },
    ],
  },
  {
    label: "Content",
    items: [
      { href: "/dashboard/pillars", label: "Topics & Pillars", icon: Layers3 },
      { href: "/dashboard/approvals", label: "Approvals", icon: ClipboardCheck, badgeKey: "approvals" },
      { href: "/dashboard/analytics", label: "Analytics", icon: ChartColumn },
      { href: "/dashboard/reports", label: "Reports", icon: ClipboardList },
    ],
  },
  {
    label: "System",
    items: [
      { href: "/dashboard/settings", label: "Settings", icon: Settings },
      { href: "/dashboard/integrations", label: "Integrations", icon: Plug },
      { href: "/dashboard/team", label: "Team & Access", icon: Users },
      { href: "/dashboard/audit", label: "Audit Logs", icon: ScrollText },
    ],
  },
];

export const DASHBOARD_NAV_ITEMS = DASHBOARD_NAV.flatMap((group) => group.items);
