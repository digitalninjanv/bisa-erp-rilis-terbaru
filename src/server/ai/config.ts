import { and, count, eq, gte } from "drizzle-orm";
import type { Tx } from "@/db";
import { aiDocumentJobs, aiSettings } from "@/db/schema";
import {
  DEFAULT_AI_DAILY_LIMIT,
  DEFAULT_AI_FEATURES,
  DEFAULT_GEMINI_MODEL,
  sanitizeAiFeatures,
  type AiFeatureToggles,
  type AiSettingsPublic,
} from "@/lib/ai-config";
import { AppError } from "@/lib/errors";
import { writeAudit } from "@/server/audit";
import { decryptApiKey, encryptApiKey, maskApiKey } from "./crypto";

export type AiRuntimeConfig = {
  enabled: boolean;
  apiKey: string | null;
  model: string;
  fallbackModel: string | null;
  dailyLimit: number;
  features: AiFeatureToggles;
};

function startOfUtcDay(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

export async function countAiJobsToday(tx: Tx, companyId: string): Promise<number> {
  const [row] = await tx
    .select({ total: count() })
    .from(aiDocumentJobs)
    .where(
      and(
        eq(aiDocumentJobs.companyId, companyId),
        gte(aiDocumentJobs.createdAt, startOfUtcDay()),
      ),
    );
  return Number(row?.total ?? 0);
}

export async function getAiSettingsPublic(
  tx: Tx,
  companyId: string,
): Promise<AiSettingsPublic> {
  const [row] = await tx
    .select()
    .from(aiSettings)
    .where(eq(aiSettings.companyId, companyId))
    .limit(1);

  const usedToday = await countAiJobsToday(tx, companyId);
  const hasEnvFallbackKey = Boolean(process.env.GEMINI_API_KEY?.trim());

  if (!row) {
    return {
      enabled: false,
      hasApiKey: false,
      maskedApiKey: null,
      hasEnvFallbackKey,
      model: DEFAULT_GEMINI_MODEL,
      fallbackModel: null,
      dailyLimit: DEFAULT_AI_DAILY_LIMIT,
      usedToday,
      features: { ...DEFAULT_AI_FEATURES },
    };
  }

  return {
    enabled: row.enabled,
    hasApiKey: Boolean(row.apiKeyEncrypted),
    maskedApiKey: maskApiKey(row.apiKeyLast4),
    hasEnvFallbackKey,
    model: row.model || DEFAULT_GEMINI_MODEL,
    fallbackModel: row.fallbackModel || null,
    dailyLimit: row.dailyLimit,
    usedToday,
    features: sanitizeAiFeatures(row.features),
  };
}

export async function resolveAiRuntimeConfig(
  tx: Tx,
  companyId: string,
): Promise<AiRuntimeConfig> {
  const [row] = await tx
    .select()
    .from(aiSettings)
    .where(eq(aiSettings.companyId, companyId))
    .limit(1);

  const envKey = process.env.GEMINI_API_KEY?.trim() || null;

  if (!row) {
    return {
      enabled: false,
      apiKey: envKey,
      model: DEFAULT_GEMINI_MODEL,
      fallbackModel: null,
      dailyLimit: DEFAULT_AI_DAILY_LIMIT,
      features: { ...DEFAULT_AI_FEATURES },
    };
  }

  let dbKey: string | null = null;
  if (row.apiKeyEncrypted) {
    try {
      dbKey = decryptApiKey(row.apiKeyEncrypted);
    } catch {
      throw new AppError(
        "VALIDATION",
        "API Key Gemini tersimpan tidak dapat didekripsi. Masukkan ulang API Key lalu simpan.",
      );
    }
  }
  return {
    enabled: row.enabled,
    apiKey: dbKey || envKey,
    model: row.model || DEFAULT_GEMINI_MODEL,
    fallbackModel: row.fallbackModel || null,
    dailyLimit: row.dailyLimit,
    features: sanitizeAiFeatures(row.features),
  };
}

export async function saveAiSettings(
  tx: Tx,
  input: {
    companyId: string;
    userId: string;
    enabled: boolean;
    apiKey?: string | null;
    clearApiKey?: boolean;
    model: string;
    fallbackModel?: string | null;
    dailyLimit: number;
    features: AiFeatureToggles;
  },
): Promise<AiSettingsPublic> {
  const model = input.model.trim();
  if (!model || model.length > 100) {
    throw new AppError("VALIDATION", "Nama model Gemini tidak valid.");
  }
  const fallbackModel = input.fallbackModel?.trim() || null;
  if (fallbackModel && fallbackModel.length > 100) {
    throw new AppError("VALIDATION", "Nama model cadangan tidak valid.");
  }
  if (!Number.isInteger(input.dailyLimit) || input.dailyLimit < 1 || input.dailyLimit > 10000) {
    throw new AppError("VALIDATION", "Batas scan harian harus antara 1 sampai 10.000.");
  }

  const [existing] = await tx
    .select()
    .from(aiSettings)
    .where(eq(aiSettings.companyId, input.companyId))
    .limit(1);

  let apiKeyEncrypted = existing?.apiKeyEncrypted ?? null;
  let apiKeyLast4 = existing?.apiKeyLast4 ?? null;

  if (input.clearApiKey) {
    apiKeyEncrypted = null;
    apiKeyLast4 = null;
  } else if (input.apiKey && input.apiKey.trim()) {
    const cleanKey = input.apiKey.trim();
    if (cleanKey.length < 20) {
      throw new AppError("VALIDATION", "Format API key Gemini terlalu pendek.");
    }
    apiKeyEncrypted = encryptApiKey(cleanKey);
    apiKeyLast4 = cleanKey.slice(-4);
  }

  const features = sanitizeAiFeatures(input.features);

  await tx
    .insert(aiSettings)
    .values({
      companyId: input.companyId,
      enabled: input.enabled,
      apiKeyEncrypted,
      apiKeyLast4,
      model,
      fallbackModel,
      dailyLimit: input.dailyLimit,
      features,
      updatedBy: input.userId,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: aiSettings.companyId,
      set: {
        enabled: input.enabled,
        apiKeyEncrypted,
        apiKeyLast4,
        model,
        fallbackModel,
        dailyLimit: input.dailyLimit,
        features,
        updatedBy: input.userId,
        updatedAt: new Date(),
      },
    });

  await writeAudit(tx, {
    companyId: input.companyId,
    userId: input.userId,
    action: "ai.settings.update",
    entityType: "ai_settings",
    entityId: input.companyId,
    after: {
      enabled: input.enabled,
      model,
      fallbackModel,
      dailyLimit: input.dailyLimit,
      hasApiKey: Boolean(apiKeyEncrypted),
      features,
    },
  });

  return getAiSettingsPublic(tx, input.companyId);
}
