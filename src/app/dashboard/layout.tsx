import { DashboardShell } from "@/components/dashboard/shell";
import { ClientProvider } from "@/components/dashboard/client-context";

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <ClientProvider>
      <DashboardShell>{children}</DashboardShell>
    </ClientProvider>
  );
}
