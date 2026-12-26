"use client";

import { FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardTitle } from "@/components/ui/card";

const PILLARS = [
  ["ai-everyday-security", "AI and Everyday Security"],
  ["data-loss-prevention", "Data Loss Prevention"],
  ["uncensored-ai-llm-security", "Uncensored AI and LLM Security"],
  ["deepfakes-child-protection", "Deepfakes and Child Protection"],
  ["cybersecurity-vulnerabilities", "Cybersecurity Vulnerabilities"],
  ["ai-agent-security", "AI Agent Security"],
];

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export interface ClientFormValues {
  name?: string;
  timezone?: string;
  brandVoice?: string;
  audience?: string;
  bannedPhrases?: string[];
  callToAction?: string;
  pillarKeys?: string[];
  platforms?: string[];
  postingSlots?: Array<{ platform?: string; weekday: number; time: string }>;
  approvers?: string[];
  active?: boolean;
  generationHour?: number;
  generationMinute?: number;
  dailyTopicCount?: number;
  topicRepeatDays?: number;
  regionalRelevance?: string;
  technicalDepth?: string;
  postLength?: string;
  hashtags?: string[];
  qualityMinimumScore?: number;
  publishingPaused?: boolean;
  monthlyFee?: number | null;
}

export function readClientForm(form: FormData): ClientFormValues {
  const slots = String(form.get("postingSlots") || "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [day, time, platform] = line.split(/\s+/);
      return {
        weekday: WEEKDAYS.findIndex((name) => name.toLowerCase() === day.toLowerCase()),
        time,
        ...(platform === "facebook" || platform === "linkedin" ? { platform } : {}),
      };
    })
    .filter((slot) => slot.weekday >= 0 && slot.time);
  const fee = String(form.get("monthlyFee") || "").trim();
  return {
    name: String(form.get("name") || ""),
    timezone: String(form.get("timezone") || "Europe/London"),
    brandVoice: String(form.get("brandVoice") || ""),
    audience: String(form.get("audience") || ""),
    bannedPhrases: String(form.get("bannedPhrases") || "")
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean),
    callToAction: String(form.get("callToAction") || ""),
    pillarKeys: form.getAll("pillarKeys").map(String),
    platforms: form.getAll("platforms").map(String),
    postingSlots: slots,
    approvers: String(form.get("approvers") || "")
      .split(/[,\s]+/)
      .map((item) => item.trim())
      .filter(Boolean),
    active: form.get("active") === "on",
    generationHour: Number(form.get("generationHour") || 6),
    generationMinute: Number(form.get("generationMinute") || 0),
    dailyTopicCount: Number(form.get("dailyTopicCount") || 1),
    topicRepeatDays: Number(form.get("topicRepeatDays") || 90),
    regionalRelevance: String(form.get("regionalRelevance") || "global"),
    technicalDepth: String(form.get("technicalDepth") || "accessible"),
    postLength: String(form.get("postLength") || "medium"),
    hashtags: String(form.get("hashtags") || "")
      .split(/[,\s]+/)
      .filter(Boolean),
    qualityMinimumScore: Number(form.get("qualityMinimumScore") || 80),
    publishingPaused: form.get("publishingPaused") === "on",
    monthlyFee: fee ? Number(fee) : null,
  };
}

export function ClientForm({
  initial,
  pending,
  onSubmit,
}: {
  initial?: ClientFormValues;
  pending: boolean;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const slots = (initial?.postingSlots ?? [])
    .map((slot) => `${WEEKDAYS[slot.weekday]} ${slot.time}${slot.platform ? ` ${slot.platform}` : ""}`)
    .join("\n");
  return (
    <form className="space-y-4" onSubmit={onSubmit}>
      <Card>
        <CardTitle>Brand</CardTitle>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <Input name="name" required defaultValue={initial?.name ?? ""} placeholder="Client name" />
          <Input name="timezone" defaultValue={initial?.timezone ?? "Europe/London"} placeholder="Timezone" />
          <Input name="brandVoice" defaultValue={initial?.brandVoice ?? ""} placeholder="Brand voice" />
          <Input name="audience" defaultValue={initial?.audience ?? ""} placeholder="Audience" />
          <Input name="callToAction" defaultValue={initial?.callToAction ?? ""} placeholder="Call to action" />
          <Input name="regionalRelevance" defaultValue={initial?.regionalRelevance ?? "global"} placeholder="Regional relevance" />
          <textarea
            name="bannedPhrases"
            defaultValue={(initial?.bannedPhrases ?? []).join("\n")}
            placeholder="Banned phrases, one per line"
            className="min-h-24 rounded-md border border-[#d9e0e8] px-3 py-2 text-sm md:col-span-2"
          />
        </div>
      </Card>
      <Card>
        <CardTitle>Content</CardTitle>
        <div className="mt-3 grid gap-2 text-sm md:grid-cols-2">
          {PILLARS.map(([key, name]) => (
            <label key={key} className="flex items-center gap-2">
              <input
                type="checkbox"
                name="pillarKeys"
                value={key}
                defaultChecked={!initial?.pillarKeys?.length || initial.pillarKeys.includes(key)}
              />
              {name}
            </label>
          ))}
        </div>
        <div className="mt-3 flex gap-4 text-sm">
          {(["facebook", "linkedin"] as const).map((platform) => (
            <label key={platform} className="flex items-center gap-2">
              <input
                type="checkbox"
                name="platforms"
                value={platform}
                defaultChecked={!initial?.platforms || initial.platforms.includes(platform)}
              />
              {platform}
            </label>
          ))}
        </div>
        <div className="mt-3 grid gap-3 md:grid-cols-3">
          <select name="technicalDepth" defaultValue={initial?.technicalDepth ?? "accessible"} className="rounded-md border px-3 py-2 text-sm">
            <option value="accessible">Accessible</option>
            <option value="balanced">Balanced</option>
            <option value="technical">Technical</option>
          </select>
          <select name="postLength" defaultValue={initial?.postLength ?? "medium"} className="rounded-md border px-3 py-2 text-sm">
            <option value="short">Short</option>
            <option value="medium">Medium</option>
            <option value="long">Long</option>
          </select>
          <Input name="hashtags" defaultValue={(initial?.hashtags ?? []).join(" ")} placeholder="Hashtags" />
          <Input name="qualityMinimumScore" type="number" defaultValue={initial?.qualityMinimumScore ?? 80} />
          <Input name="dailyTopicCount" type="number" defaultValue={initial?.dailyTopicCount ?? 1} />
          <Input name="topicRepeatDays" type="number" defaultValue={initial?.topicRepeatDays ?? 90} />
        </div>
      </Card>
      <Card>
        <CardTitle>Schedule and approvals</CardTitle>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <Input name="generationHour" type="number" defaultValue={initial?.generationHour ?? 6} placeholder="Generation hour" />
          <Input name="generationMinute" type="number" defaultValue={initial?.generationMinute ?? 0} placeholder="Generation minute" />
          <Input name="approvers" defaultValue={(initial?.approvers ?? []).join(", ")} placeholder="Telegram approver IDs" />
          <Input name="monthlyFee" type="number" defaultValue={initial?.monthlyFee ?? ""} placeholder="Monthly fee (USD)" />
          <textarea
            name="postingSlots"
            defaultValue={slots}
            placeholder={"Posting slots, one per line\nTuesday 09:30 linkedin"}
            className="min-h-24 rounded-md border border-[#d9e0e8] px-3 py-2 text-sm md:col-span-2"
          />
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="active" defaultChecked={initial?.active !== false} /> Active
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="publishingPaused" defaultChecked={Boolean(initial?.publishingPaused)} /> Pause publishing
          </label>
        </div>
      </Card>
      <Button type="submit" disabled={pending}>
        {pending ? "Saving…" : "Save client"}
      </Button>
    </form>
  );
}
