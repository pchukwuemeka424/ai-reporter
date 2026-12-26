import { withAuth } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { getPublicSettings, settingsPatchSchema, updateSettings } from "@/services/settings/settings.service";
import { ContentPillar } from "@/models/ContentPillar";
import { connectDatabase } from "@/lib/database/connection";
import { requireAdmin } from "@/lib/auth/guards";

export async function GET(request: Request) {
  return withAuth(request, async () => {
    await connectDatabase();
    const [settings, pillars] = await Promise.all([getPublicSettings(), ContentPillar.find().lean()]);
    return jsonOk({ settings, pillars });
  });
}

export async function PATCH(request: Request) {
  return withAuth(
    request,
    async () => {
      await requireAdmin();
      return jsonOk(await updateSettings(settingsPatchSchema.parse(await request.json())));
    },
    { mutate: true },
  );
}
