import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { ResearchSource } from "@/models/ResearchSource";
import { ResearchSourceRegistry } from "@/models/ResearchSourceRegistry";
import { SystemSettings } from "@/models/SystemSettings";
import { Topic } from "@/models/Topic";
import { decryptSecret } from "@/lib/security/encryption";
import { generateDraftsForTopic } from "@/services/content/content.service";
import { ensureDefaults, settingsPatchSchema, updateSettings } from "@/services/settings/settings.service";
import { startTestDatabase, stopTestDatabase } from "../helpers/database";
import { createTestClient } from "../helpers/client";
import { installFakeLlm, removeFakeLlm } from "../helpers/fake-llm";

beforeAll(startTestDatabase);
afterAll(stopTestDatabase);
afterEach(removeFakeLlm);

function source(name: string, cveIds: string[] = []) {
  return ResearchSource.create({
    url: `https://example.org/${name}`,
    canonicalUrl: `https://example.org/${name}`,
    publisher: "Example",
    title: name,
    retrievedAt: new Date(),
    extractedContent: `Body of ${name}. `.repeat(20),
    contentHash: name,
    verificationStatus: "unverified",
    reliability: "official",
    cveIds,
  });
}

describe("citations", () => {
  it("cites only the sources of the post's own topic", async () => {
    const client = await createTestClient("Acme");
    const own = await source("own-story", ["CVE-2026-1111"]);
    const related = await source("same-cve", ["CVE-2026-1111"]);
    await source("other-story", ["CVE-2026-2222"]);
    const topic = await Topic.create({
      clientId: client._id,
      title: "Own story",
      slug: "own-story",
      description: "Own story",
      pillarKey: "cybersecurity-vulnerabilities",
      sourceIds: [own._id],
      cveIds: ["CVE-2026-1111"],
    });

    const prompts = installFakeLlm({ sources: ["S1", "S2"] });
    const { drafts } = await generateDraftsForTopic(String(client._id), String(topic._id), "0123456789abcdef01234567");

    for (const draft of drafts) {
      const urls = draft.sourceReferences.map((item: { url: string }) => item.url).sort();
      expect(urls).toEqual([own.url, related.url].sort());
      expect(draft.status).toBe("pending_approval");
    }
    expect(prompts.join("\n")).not.toContain("other-story");
  });
});

describe("settings", () => {
  it("keeps saved keys and models when a form sends blanks", async () => {
    await updateSettings({
      llm: { writingModel: "vendor/writer", factCheckingModel: "vendor/checker" },
      secrets: { openrouterApiKey: "secret-key", telegramBotToken: "bot-token" },
    });
    const result = await updateSettings({
      maxRevisionAttempts: 4,
      llm: { writingModel: "", researchModel: "vendor/research" },
      secrets: { openrouterApiKey: "" },
    });

    const saved = await SystemSettings.findOne({ key: "default" }).lean();
    expect(decryptSecret(saved.encryptedSecrets.openrouterApiKey)).toBe("secret-key");
    expect(decryptSecret(saved.encryptedSecrets.telegramBotToken)).toBe("bot-token");
    expect(saved.llm).toMatchObject({
      writingModel: "vendor/writer",
      factCheckingModel: "vendor/checker",
      researchModel: "vendor/research",
    });
    expect(JSON.stringify(result)).not.toContain(saved.encryptedSecrets.openrouterApiKey);
  });

  it("rejects unknown fields and bad values", () => {
    expect(settingsPatchSchema.safeParse({ encryptedSecrets: {} }).success).toBe(false);
    expect(settingsPatchSchema.safeParse({ maxRevisionAttempts: 99 }).success).toBe(false);
  });

  it("repairs saved feeds without switching a disabled one back on", async () => {
    await ResearchSourceRegistry.create({
      key: "enisa-rss", name: "ENISA", publisher: "ENISA", type: "rss",
      url: "https://old.example/feed", reliability: "official", enabled: true,
    });
    await ResearchSourceRegistry.updateOne(
      { key: "ncsc-rss" },
      { $set: { url: "https://old.example/ncsc", enabled: false } },
    );
    await ensureDefaults();
    const byKey = Object.fromEntries((await ResearchSourceRegistry.find().lean()).map((item) => [item.key, item]));
    expect(byKey["enisa-rss"].enabled).toBe(false);
    expect(byKey["ncsc-rss"].enabled).toBe(false);
    expect(byKey["ncsc-rss"].url).toContain("ncsc.gov.uk");
  });
});
