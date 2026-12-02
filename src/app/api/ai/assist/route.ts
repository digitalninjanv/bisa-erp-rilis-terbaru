import { NextRequest } from "next/server";
import { z } from "zod";
import { withCompany } from "@/db/tenant";
import { parseInput } from "@/lib/action-validation";
import { withApiError } from "@/lib/api-error";
import { addDaysISO } from "@/lib/due-date";
import { todayISO, validISODateParam } from "@/lib/format";
import { assertModuleEnabled } from "@/lib/modules";
import { assertCan } from "@/lib/permissions";
import { requireAuth } from "@/lib/session";
import { getBusinessAnalytics } from "@/server/analytics";
import { runAnalisaAiSummaryWithDb } from "@/server/ai/assist";

export const runtime = "nodejs";

const assistRequestSchema = z.object({
  from: z.string().optional(),
  to: z.string().optional(),
  question: z.string().trim().max(300).optional(),
});

async function POSTHandler(request: NextRequest) {
  const ctx = await requireAuth();
  assertCan(ctx, "analytics.view");
  assertModuleEnabled(ctx.enabledModules, "analisa");

  const body = await request.json().catch(() => ({}));
  const input = parseInput(assistRequestSchema, body);
  const today = todayISO();
  let from = validISODateParam(input.from) ?? addDaysISO(today, -29);
  let to = validISODateParam(input.to) ?? today;
  if (from > to) [from, to] = [to, from];

  const data = await runAnalisaAiSummaryWithDb(
    (fn) => withCompany(ctx.company.id, fn),
    {
      companyId: ctx.company.id,
      userId: ctx.user.id,
      question: input.question,
      loadMetricsSnapshot: async (tx) => {
        const analytics = await getBusinessAnalytics(tx, ctx.company.id, from, to);
        return {
          period: analytics.period,
          health: analytics.health,
          drivers: {
            abcCounts: analytics.drivers.abcCounts,
            topAbcFsn: analytics.drivers.abcFsn.slice(0, 10),
            cogs: analytics.drivers.cogs,
            grossProfit: analytics.drivers.grossProfit,
            inventoryValue: analytics.drivers.inventoryValue,
            inventoryTurnover: analytics.drivers.inventoryTurnover,
            gmroi: analytics.drivers.gmroi,
          },
          risk: analytics.risk,
        };
      },
    },
  );

  return Response.json(
    { ok: true, data },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export const POST = withApiError(POSTHandler);
