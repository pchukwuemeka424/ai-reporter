import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { ResearchSource } from "@/models/ResearchSource";
import { ResearchSourceRegistry } from "@/models/ResearchSourceRegistry";
import { SystemSettings } from "@/models/SystemSettings";
import { Topic } from "@/models/Topic";
import { decryptSecret } from "@/lib/security/encryption";
import { generateDraftForTopic } from "@/services/content/content.service";
import { ensureDefaults, settingsPatchSchema, updateSettings } from "@/services/settings/settings.service";
import { startTestDatabase, stopTestDatabase } from "../helpers/database";
import { createTestClient } from "../helpers/client";
import { installFakeLlm, removeFakeLlm } from "../helpers/fake-llm";

beforeAll(startTestDatabase);
afterAll(stopTestDatabase);
afterEach(removeFakeLlm);

function source(name: string) {
  return ResearchSource.create({
    url: `https://example.org/${name}`,
    canonicalUrl: `https://example.org/${name}`,
    publisher: "Example",
    title: name,
    retrievedAt: new Date(),
    publishedAt: new Date(),
    extractedContent: `Body of ${name}. `.repeat(20),
    contentHash: name,
    verificationStatus: "unverified",
    reliability: "official",
  });
}

describe("citations", () => {
  it("cites only the sources of the post's own topic", async () => {
    const client = await createTestClient("Acme");
    const own = await source("own-story");
    await source("other-story");
    const topic = await Topic.create({
      clientId: client._id,
      title: "Own story",
      slug: "own-story",
      description: "Own story",
      pillarKey: "business-ai-risk",
      sourceIds: [own._id],
    });

    const prompts = installFakeLlm({ sources: ["S1"] });
    const { draft } = await generateDraftForTopic(String(client._id), String(topic._id), "0123456789abcdef01234567");

    const urls = draft.sourceReferences.map((item: { url: string }) => item.url).sort();
    expect(urls).toEqual([own.url]);
    expect(draft.status).toBe("pending_approval");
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
    expect(settingsPatchSchema.safeParse({ mail: { smtpPort: 0 } }).success).toBe(false);
    expect(settingsPatchSchema.safeParse({ mail: { approvalCopyEmail: "not-an-email" } }).success).toBe(false);
    expect(settingsPatchSchema.safeParse({ llm: { defaultProvider: "unknown" } }).success).toBe(false);
  });

  it("saves provider choice, CheapInference keys, and Telegram IDs without exposing secrets", async () => {
    await updateSettings({
      llm: {
        defaultProvider: "cheapinference",
        customName: "Local gateway",
        customBaseUrl: "https://llm.example.com/v1",
        writingModel: "gpt-4o-mini",
      },
      telegramAuthorizedUserIds: "111, 222",
      secrets: { cheapinferenceApiKey: "ci-secret", customApiKey: "custom-secret", openaiApiKey: "oa-secret" },
    });
    const blank = await updateSettings({
      secrets: { cheapinferenceApiKey: "", customApiKey: "" },
    });
    const saved = await SystemSettings.findOne({ key: "default" }).lean();
    expect(saved.llm?.defaultProvider).toBe("cheapinference");
    expect(saved.llm?.customBaseUrl).toBe("https://llm.example.com/v1");
    expect(saved.telegramAuthorizedUserIds).toEqual(["111", "222"]);
    expect(decryptSecret(saved.encryptedSecrets.cheapinferenceApiKey)).toBe("ci-secret");
    expect(decryptSecret(saved.encryptedSecrets.customApiKey)).toBe("custom-secret");
    expect(blank.credentials.cheapinferenceConfigured).toBe(true);
    expect(blank.credentials.customConfigured).toBe(true);
    expect(JSON.stringify(blank)).not.toContain("ci-secret");
    expect(JSON.stringify(blank)).not.toContain("custom-secret");
    expect(JSON.stringify(blank)).not.toContain("oa-secret");
    expect(blank.credentials.cheapinferenceMasked).toBeTruthy();
  });

  it("saves branding and mail without exposing secrets or logo bytes", async () => {
    await updateSettings({
      appName: "Northwind Desk",
      mail: {
        provider: "resend",
        fromEmail: "desk@example.com",
        fromName: "Northwind",
        smtpHost: "smtp.example.com",
        smtpPort: 587,
        smtpSecure: false,
        smtpUsername: "desk",
        emailApprovedCopy: true,
        approvalCopyEmail: "approvals@example.com",
      },
      secrets: { smtpPassword: "smtp-secret", resendApiKey: "re_secret" },
    });
    const blank = await updateSettings({
      mail: { fromName: "Northwind Desk" },
      secrets: { smtpPassword: "", resendApiKey: "" },
    });
    const saved = await SystemSettings.findOne({ key: "default" }).lean();
    expect(saved.appName).toBe("Northwind Desk");
    expect(saved.mail).toMatchObject({
      provider: "resend",
      fromEmail: "desk@example.com",
      fromName: "Northwind Desk",
      approvalCopyEmail: "approvals@example.com",
      emailApprovedCopy: true,
    });
    expect(decryptSecret(saved.encryptedSecrets.smtpPassword)).toBe("smtp-secret");
    expect(decryptSecret(saved.encryptedSecrets.resendApiKey)).toBe("re_secret");
    expect(blank.appName).toBe("Northwind Desk");
    expect(blank.logoConfigured).toBe(false);
    expect(blank.credentials.smtpConfigured).toBe(true);
    expect(blank.credentials.resendConfigured).toBe(true);
    expect(JSON.stringify(blank)).not.toContain("smtp-secret");
    expect(JSON.stringify(blank)).not.toContain("re_secret");
    expect(JSON.stringify(blank)).not.toContain("encryptedSecrets");
    expect(blank).not.toHaveProperty("logo");
  });

  it("repairs saved feeds without switching a disabled one back on", async () => {
    await ResearchSourceRegistry.create({
      key: "ico-news", name: "ICO", publisher: "ICO", type: "rss",
      url: "https://old.example/feed", reliability: "official", enabled: true,
    });
    await ResearchSourceRegistry.updateOne({ key: "enisa-rss" }, { $set: { enabled: false } });
    await ResearchSourceRegistry.updateOne(
      { key: "ncsc-rss" },
      { $set: { url: "https://old.example/ncsc", enabled: false } },
    );
    await ensureDefaults();
    const byKey = Object.fromEntries((await ResearchSourceRegistry.find().lean()).map((item) => [item.key, item]));
    expect(byKey["ico-news"].enabled).toBe(false);
    expect(byKey["ncsc-rss"].enabled).toBe(false);
    expect(byKey["ncsc-rss"].url).toContain("ncsc.gov.uk");
  });
});
