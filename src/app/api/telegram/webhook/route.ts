import { handleTelegramUpdate } from "@/lib/telegram/bot";
import { verifyWebhookSecret } from "@/lib/telegram/client";
import { jsonError, jsonOk } from "@/lib/api/http";

export async function POST(request: Request) {
  if (!verifyWebhookSecret(request.headers.get("x-telegram-bot-api-secret-token"))) {
    return jsonError("Invalid Telegram webhook secret", 401);
  }
  const update = await request.json();
  await handleTelegramUpdate(update);
  return jsonOk({ received: true });
}
