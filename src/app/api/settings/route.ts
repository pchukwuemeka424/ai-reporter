import { withRequest } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { ensureDefaults, getPublicSettings, settingsPatchSchema, updateSettings } from "@/services/settings/settings.service";
import { RETIRED_PILLAR_KEYS } from "@/config/defaults";
import { ContentPillar } from "@/models/ContentPillar";
import { connectDatabase } from "@/lib/database/connection";

export async function GET(request: Request) {
  return withRequest(request, async () => {
    await connectDatabase();
    await ensureDefaults();
    const [settings, pillars] = await Promise.all([
      getPublicSettings(),
      ContentPillar.find({ key: { $nin: RETIRED_PILLAR_KEYS } }).lean(),
    ]);
    return jsonOk({ settings, pillars });
  });
}

export async function PATCH(request: Request) {
  return withRequest(
    request,
    async () => jsonOk(await updateSettings(settingsPatchSchema.parse(await request.json()))),
    { mutate: true },
  );
}
