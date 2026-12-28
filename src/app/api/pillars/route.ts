import { z } from "zod";
import { withRequest } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { connectDatabase } from "@/lib/database/connection";
import { UserError } from "@/lib/errors";
import { slugify } from "@/lib/utils";
import { Client } from "@/models/Client";
import { ContentPillar } from "@/models/ContentPillar";

const pillarBody = z.object({
  key: z.string().trim().min(2).max(80).optional(),
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().min(8).max(400),
  topics: z.array(z.string().trim().min(2).max(120)).max(40).default([]),
  enabled: z.boolean().default(true),
});

export async function GET(request: Request) {
  return withRequest(request, async () => {
    await connectDatabase();
    return jsonOk(await ContentPillar.find().lean());
  });
}

export async function POST(request: Request) {
  return withRequest(
    request,
    async () => {
      await connectDatabase();
      const body = pillarBody.parse(await request.json());
      const key = body.key ? slugify(body.key) : slugify(body.name);
      if (!key) throw new UserError("Give the pillar a usable name.");
      const existing = await ContentPillar.findOne({ key }).lean();
      if (existing && !body.key) throw new UserError("A pillar with that name already exists.");
      const pillar = await ContentPillar.findOneAndUpdate(
        { key },
        {
          $set: {
            name: body.name,
            description: body.description,
            topics: body.topics,
            enabled: body.enabled,
          },
          $setOnInsert: { key },
        },
        { upsert: true, new: true },
      );
      const clientId = new URL(request.url).searchParams.get("clientId");
      if (clientId) {
        await Client.updateOne(
          { _id: clientId, pillarKeys: { $exists: true, $ne: [] } },
          { $addToSet: { pillarKeys: key } },
        );
      }
      return jsonOk(pillar, existing ? 200 : 201);
    },
    { mutate: true },
  );
}

export async function PATCH(request: Request) {
  return withRequest(
    request,
    async () => {
      await connectDatabase();
      const body = z
        .object({
          key: z.string().trim().min(2),
          name: z.string().trim().min(2).max(80).optional(),
          description: z.string().trim().min(8).max(400).optional(),
          enabled: z.boolean().optional(),
        })
        .parse(await request.json());
      const update: Record<string, unknown> = {};
      if (body.name) update.name = body.name;
      if (body.description) update.description = body.description;
      if (typeof body.enabled === "boolean") update.enabled = body.enabled;
      if (!Object.keys(update).length) throw new UserError("Nothing to update.");
      const pillar = await ContentPillar.findOneAndUpdate({ key: body.key }, { $set: update }, { new: true }).lean();
      if (!pillar) throw new UserError("Pillar not found.", 404);
      return jsonOk(pillar);
    },
    { mutate: true },
  );
}
