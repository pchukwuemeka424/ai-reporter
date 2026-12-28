import { z } from "zod";
import { withRequest } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { LLM_PROVIDERS } from "@/lib/llm/types";
import { newsletterModelOptions } from "@/services/automation/newsletter.service";

export async function GET(request: Request) {
  return withRequest(request, async () => {
    const provider = z.enum(LLM_PROVIDERS).parse(new URL(request.url).searchParams.get("provider"));
    return jsonOk(await newsletterModelOptions(provider));
  });
}
