import { Client } from "@/models/Client";

export function createTestClient(name: string, overrides: Record<string, unknown> = {}) {
  return Client.create({
    name,
    slug: `${name.toLowerCase().replace(/\W+/g, "-")}-${crypto.randomUUID().slice(0, 6)}`,
    platforms: ["facebook", "linkedin"],
    ...overrides,
  });
}
