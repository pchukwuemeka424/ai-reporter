import { z } from "zod";
import { withRequest } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { COST_AGENTS } from "@/lib/llm/budget-config";
import { getCostOverview, saveCostSettings } from "@/services/costs/budget.service";
import { saveAutomationSettings } from "@/services/automation/control";
import { writeAuditLog } from "@/services/audit/audit.service";

const amount = z.number().finite().min(0).max(1_000_000);
const agentKeys = COST_AGENTS.map((agent) => agent.key) as [string, ...string[]];

const schema = z
  .object({
    dailyLimitUsd: amount.nullable(),
    monthlyLimitUsd: amount.nullable(),
    agentLimits: z.partialRecord(
      z.enum(agentKeys),
      z.object({ limitUsd: amount, period: z.enum(["daily", "monthly"]) }).strict(),
    ),
    modelPrices: z
      .array(
        z
          .object({
            model: z.string().trim().min(1).max(160),
            inputPerMillion: z.number().finite().min(0).max(100_000),
            outputPerMillion: z.number().finite().min(0).max(100_000),
          })
          .strict(),
      )
      .max(100),
    automationLimitUsd: z.number().finite().min(0).max(1000).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    value.modelPrices.forEach((price, index) => {
      const key = price.model.toLowerCase();
      if (seen.has(key)) {
        ctx.addIssue({ code: "custom", path: ["modelPrices", index, "model"], message: "Each model can have only one price" });
      }
      seen.add(key);
    });
  });

export async function GET(request: Request) {
  return withRequest(request, async () => jsonOk(await getCostOverview()), { limit: 120 });
}

export async function PUT(request: Request) {
  return withRequest(
    request,
    async () => {
      const { automationLimitUsd, agentLimits, ...rest } = schema.parse(await request.json());
      await saveCostSettings({
        ...rest,
        agentLimits: Object.fromEntries(
          Object.entries(agentLimits).filter((entry): entry is [string, NonNullable<(typeof entry)[1]>] => Boolean(entry[1])),
        ),
      });
      if (automationLimitUsd !== undefined) {
        await saveAutomationSettings({ dailyBudgetUsd: automationLimitUsd });
      }
      await writeAuditLog({
        actorType: "user",
        action: "costs.update",
        resourceType: "cost_controls",
        details: {
          dailyLimitUsd: rest.dailyLimitUsd,
          monthlyLimitUsd: rest.monthlyLimitUsd,
          agentLimits,
          modelPrices: rest.modelPrices,
          ...(automationLimitUsd !== undefined ? { automationLimitUsd } : {}),
        },
      });
      return jsonOk(await getCostOverview());
    },
    { mutate: true },
  );
}
