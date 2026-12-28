import { withRequest } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { discoverTelegramUsers } from "@/lib/telegram/discover";
import { connectDatabase } from "@/lib/database/connection";
import { z } from "zod";

const bodySchema = z.object({
  token: z.string().optional(),
});

export async function POST(request: Request) {
  return withRequest(
    request,
    async () => {
      await connectDatabase();
      const body = bodySchema.parse(await request.json().catch(() => ({})));
      return jsonOk(await discoverTelegramUsers(body.token));
    },
    { mutate: true, limit: 60 },
  );
}
