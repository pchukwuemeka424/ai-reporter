import { z } from "zod";
import { withAuth } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { connectDatabase } from "@/lib/database/connection";
import { ContentPillar } from "@/models/ContentPillar";
import { requireAdmin } from "@/lib/auth/guards";

export async function GET(request: Request) {
  return withAuth(request, async () => {
    await connectDatabase();
    return jsonOk(await ContentPillar.find().lean());
  });
}

export async function POST(request: Request) {
  return withAuth(
    request,
    async () => {
      await requireAdmin();
      await connectDatabase();
      const body = z
        .object({
          key: z.string(),
          name: z.string(),
          description: z.string(),
          topics: z.array(z.string()).default([]),
          enabled: z.boolean().default(true),
        })
        .parse(await request.json());
      const pillar = await ContentPillar.findOneAndUpdate({ key: body.key }, body, {
        upsert: true,
        new: true,
      });
      return jsonOk(pillar);
    },
    { mutate: true },
  );
}
