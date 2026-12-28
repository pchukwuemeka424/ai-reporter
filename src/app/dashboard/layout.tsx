import { DashboardShell } from "@/components/dashboard/shell";
import { LiveProvider } from "@/components/dashboard/live-context";
import { BrandingProvider } from "@/components/dashboard/branding-context";
import { ClientProvider } from "@/components/dashboard/client-context";
import { getAppName } from "@/services/settings/settings.service";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const appName = await getAppName();
  return (
    <ClientProvider>
    <BrandingProvider appName={appName}>
      <LiveProvider>
        <DashboardShell>{children}</DashboardShell>
      </LiveProvider>
      </BrandingProvider>
    </ClientProvider>
  );
}
