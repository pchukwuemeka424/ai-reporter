import { Client } from "@/models/Client";

export function createTestClient(name: string, overrides: Record<string, unknown> = {}) {
  return Client.create({
    name,
    slug: `${name.toLowerCase().replace(/\W+/g, "-")}-${crypto.randomUUID().slice(0, 6)}`,
    platforms: ["facebook", "linkedin"],
    ...overrides,
  });
}

let fixtureDay = 0;
/** A different calendar date for each fixture post, since a date holds one post. */
export function nextFixtureDate(): string {
  fixtureDay += 1;
  return new Date(Date.UTC(2027, 0, 1 + fixtureDay)).toISOString().slice(0, 10);
}
