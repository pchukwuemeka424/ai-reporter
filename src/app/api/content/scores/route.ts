import { after } from "next/server";
import { z } from "zod";
import { withClient } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { listPostScores, requestScoring, startRequestedScoring } from "@/services/content/scoring.service";

const listSchema = z.object({
  platform: z.enum(["all", "facebook", "linkedin"]).default("all"),
  filter: z.enum(["all", "passed", "needs_improvement", "unscored"]).default("all"),
  search: z.string().max(200).default(""),
  sort: z.enum(["newest", "oldest", "lowest", "highest"]).default("newest"),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export async function GET(request: Request) {
  return withClient(
    request,
    async (client) => {
      const params = listSchema.parse(Object.fromEntries(new URL(request.url).searchParams));
      return jsonOk(await listPostScores({ ...params, clientId: String(client._id) }));
    },
    { limit: 240 },
  );
}

const scoreSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("unscored") }),
  z.object({ mode: z.literal("all") }),
  z.object({ mode: z.literal("single"), draftId: z.string().min(1) }),
]);

export async function POST(request: Request) {
  return withClient(
    request,
    async (client) => {
      const body = scoreSchema.parse(await request.json());
      const clientId = String(client._id);
      const result = await requestScoring(clientId, body);
      if (result.queued > 0) {
        after(() => startRequestedScoring(clientId));
      }
      return jsonOk(result, 202);
    },
    { mutate: true },
  );
}
