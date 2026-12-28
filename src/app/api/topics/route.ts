import { z } from "zod";
import { fromZonedTime } from "date-fns-tz";
import { withClient } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { UserError } from "@/lib/errors";
import { slugify } from "@/lib/utils";
import { ContentPillar } from "@/models/ContentPillar";
import { Topic } from "@/models/Topic";

export async function GET(request: Request) {
  return withClient(request, async (client) => {
    const url = new URL(request.url);
    const page = Number(url.searchParams.get("page") ?? 1);
    const limit = Math.min(Number(url.searchParams.get("limit") ?? 20), 100);
    const clientId = String(client._id);
    const [items, total] = await Promise.all([
      Topic.find({ clientId, status: { $ne: "suggested" } }).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      Topic.countDocuments({ clientId, status: { $ne: "suggested" } }),
    ]);
    return jsonOk({ items, total, page, limit });
  });
}

export async function POST(request: Request) {
  return withClient(
    request,
    async (client) => {
      const body = z
        .object({
          title: z.string().trim().min(4).max(160),
          description: z.string().trim().min(8).max(2000),
          pillarKey: z.string().trim().min(2),
          researchDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        })
        .parse(await request.json());
      const allowed = !client.pillarKeys?.length || client.pillarKeys.includes(body.pillarKey);
      const pillar = allowed ? await ContentPillar.findOne({ key: body.pillarKey, enabled: true }).lean() : null;
      if (!pillar) throw new UserError("Choose an enabled content pillar.");
      const timeZone = client.timezone || "Europe/London";
      const researchDate = body.researchDate
        ? fromZonedTime(`${body.researchDate}T09:00:00`, timeZone)
        : new Date();
      const topic = await Topic.create({
        clientId: client._id,
        title: body.title,
        slug: `${slugify(body.title) || "topic"}-${crypto.randomUUID().slice(0, 8)}`,
        description: body.description,
        pillarKey: body.pillarKey,
        kind: "evergreen",
        status: "selected",
        origin: "manual",
        originalityScore: 70,
        researchDate,
      });
      return jsonOk(topic, 201);
    },
    { mutate: true },
  );
}
