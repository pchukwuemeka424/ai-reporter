"use client";

import { FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiGet, apiSend } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardTitle } from "@/components/ui/card";

export default function SettingsPage() {
  const query = useQuery({
    queryKey: ["settings"],
    queryFn: () =>
      apiGet<{
        settings: {
          timezone: string;
          dailyHour: number;
          qualityMinimumScore: number;
          llm?: { writingModel?: string; researchModel?: string };
          credentials?: { openrouterConfigured?: boolean; telegramConfigured?: boolean };
        };
        pillars: Array<{ key: string; name: string; enabled: boolean }>;
      }>("/api/settings"),
  });

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await apiSend("/api/settings", "PATCH", {
      timezone: String(form.get("timezone")),
      dailyHour: Number(form.get("dailyHour")),
      qualityMinimumScore: Number(form.get("qualityMinimumScore")),
      llm: {
        researchModel: String(form.get("researchModel")),
        writingModel: String(form.get("writingModel")),
      },
      secrets: {
        openrouterApiKey: String(form.get("openrouterApiKey") || ""),
      },
    });
    await query.refetch();
  }

  const settings = query.data?.settings;

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Settings</h1>
      <Card>
        <CardTitle>Editorial and model configuration</CardTitle>
        <form className="mt-4 grid gap-3 md:grid-cols-2" onSubmit={onSubmit}>
          <Input name="timezone" defaultValue={settings?.timezone ?? "Europe/London"} />
          <Input name="dailyHour" type="number" defaultValue={settings?.dailyHour ?? 6} />
          <Input name="qualityMinimumScore" type="number" defaultValue={settings?.qualityMinimumScore ?? 80} />
          <Input name="researchModel" defaultValue={settings?.llm?.researchModel ?? ""} placeholder="Research model" />
          <Input name="writingModel" defaultValue={settings?.llm?.writingModel ?? ""} placeholder="Writing model" />
          <Input name="openrouterApiKey" type="password" placeholder="OpenRouter API key" />
          <Button type="submit">Save settings</Button>
        </form>
        <p className="mt-3 text-sm text-[#5b6b7c]">
          OpenRouter configured: {settings?.credentials?.openrouterConfigured ? "yes" : "no"} · Telegram configured:{" "}
          {settings?.credentials?.telegramConfigured ? "yes" : "no"}
        </p>
      </Card>
      <Card>
        <CardTitle>Content pillars</CardTitle>
        <ul className="mt-3 space-y-2 text-sm">
          {(query.data?.pillars ?? []).map((pillar) => (
            <li key={pillar.key}>
              {pillar.name} — {pillar.enabled ? "enabled" : "disabled"}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
