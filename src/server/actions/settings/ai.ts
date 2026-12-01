"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { withCompany, withCompanyReadOnly } from "@/db/tenant";
import { parseInput } from "@/lib/action-validation";
import { DEFAULT_AI_FEATURES } from "@/lib/ai-config";
import { AppError, guard } from "@/lib/errors";
import { requirePermission } from "@/lib/session";
import { resolveAiRuntimeConfig, saveAiSettings } from "@/server/ai/config";
import { testGeminiConnection } from "@/server/ai/gemini";

const featuresSchema = z.object({
  gudang_receipt: z.boolean(),
  gudang_catalog: z.boolean(),
  gudang_opname: z.boolean(),
  akuntansi_expense: z.boolean(),
  akuntansi_bank: z.boolean(),
  akuntansi_journal: z.boolean(),
  hr_claim: z.boolean(),
  hr_employee_id: z.boolean(),
  analisa_summary: z.boolean(),
});

const saveAiSettingsSchema = z.object({
  enabled: z.boolean(),
  apiKey: z.string().max(300).optional().nullable(),
  clearApiKey: z.boolean().optional().default(false),
  model: z.string().trim().min(1, "Model Gemini wajib dipilih atau diisi.").max(100),
  fallbackModel: z.string().trim().max(100).optional().nullable(),
  dailyLimit: z.number().int().min(1).max(10000),
  features: featuresSchema.default(DEFAULT_AI_FEATURES),
});

export async function saveAiSettingsAction(input: z.input<typeof saveAiSettingsSchema>) {
  return guard(async () => {
    const ctx = await requirePermission("settings.manage");
    const data = parseInput(saveAiSettingsSchema, input);
    const updated = await withCompany(ctx.company.id, (tx) =>
      saveAiSettings(tx, {
        companyId: ctx.company.id,
        userId: ctx.user.id,
        enabled: data.enabled,
        apiKey: data.apiKey,
        clearApiKey: data.clearApiKey,
        model: data.model,
        fallbackModel: data.fallbackModel,
        dailyLimit: data.dailyLimit,
        features: data.features,
      }),
    );
    revalidatePath("/app/pengaturan");
    return updated;
  });
}

const testAiSchema = z.object({
  apiKey: z.string().max(300).optional().nullable(),
  model: z.string().trim().min(1).max(100),
});

export async function testAiConnectionAction(input: z.input<typeof testAiSchema>) {
  return guard(async () => {
    const ctx = await requirePermission("settings.manage");
    const data = parseInput(testAiSchema, input);

    let effectiveKey = data.apiKey?.trim() || null;
    if (!effectiveKey) {
      const runtime = await withCompanyReadOnly(ctx.company.id, (tx) =>
        resolveAiRuntimeConfig(tx, ctx.company.id),
      );
      effectiveKey = runtime.apiKey;
    }

    if (!effectiveKey) {
      throw new AppError(
        "VALIDATION",
        "Masukkan API Key Gemini terlebih dahulu sebelum menguji koneksi.",
      );
    }

    return testGeminiConnection({
      apiKey: effectiveKey,
      model: data.model,
    });
  });
}
