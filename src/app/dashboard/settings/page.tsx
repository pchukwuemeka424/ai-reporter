"use client";

import { FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiGet, apiSend } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardTitle } from "@/components/ui/card";
import { ErrorNote, LoadingNote, SuccessNote, useAction } from "@/components/ui/feedback";

export default function SettingsPage() {
  const query = useQuery({
    queryKey: ["settings"],
    queryFn: () =>
      apiGet<{
        settings: {
          maxRevisionAttempts?: number;
          publishingPaused?: boolean;
          llm?: { writingModel?: string; researchModel?: string };
          credentials?: { openrouterConfigured?: boolean; telegramConfigured?: boolean };
        };
        pillars: Array<{ key: string; name: string; enabled: boolean }>;
      }>("/api/settings"),
  });

  const action = useAction();

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void action.run("save", async () => {
      await apiSend("/api/settings", "PATCH", {
        maxRevisionAttempts: Number(form.get("maxRevisionAttempts")),
        publishingPaused: form.get("publishingPaused") === "on",
        llm: {
          researchModel: String(form.get("researchModel")),
          writingModel: String(form.get("writingModel")),
        },
        secrets: {
          openrouterApiKey: String(form.get("openrouterApiKey") || ""),
        },
      });
      await query.refetch();
      return "Settings saved.";
    });
  }

  const settings = query.data?.settings;

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Settings</h1>
      <ErrorNote error={query.error ?? action.error} />
      <SuccessNote message={action.message} />
      {query.isPending ? <LoadingNote /> : null}
      {settings ? (
        <Card>
          <CardTitle>Agency models and keys</CardTitle>
          <form className="mt-4 grid gap-3 md:grid-cols-2" onSubmit={onSubmit}>
            <Input
              name="maxRevisionAttempts"
              type="number"
              defaultValue={settings.maxRevisionAttempts ?? 3}
              placeholder="Revision attempts"
            />
            <Input name="researchModel" defaultValue={settings.llm?.researchModel ?? ""} placeholder="Research model" />
            <Input name="writingModel" defaultValue={settings.llm?.writingModel ?? ""} placeholder="Writing model" />
            <label className="flex items-center gap-2 text-sm md:col-span-2">
              <input type="checkbox" name="publishingPaused" defaultChecked={Boolean(settings.publishingPaused)} />
              Pause all automatic publishing
            </label>
            <Input
              name="openrouterApiKey"
              type="password"
              placeholder="OpenRouter API key (leave blank to keep the saved one)"
            />
            <Button type="submit">Save settings</Button>
          </form>
          <p className="mt-3 text-sm text-[#5b6b7c]">
            OpenRouter configured: {settings.credentials?.openrouterConfigured ? "yes" : "no"} · Telegram configured:{" "}
            {settings.credentials?.telegramConfigured ? "yes" : "no"}
          </p>
        </Card>
      ) : null}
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
