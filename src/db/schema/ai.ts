import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import {
  DEFAULT_AI_DAILY_LIMIT,
  DEFAULT_AI_FEATURES,
  DEFAULT_GEMINI_MODEL,
  type AiFeatureToggles,
} from "@/lib/ai-config";

export const aiSettings = pgTable("ai_settings", {
  companyId: text("company_id").primaryKey(),
  enabled: boolean("enabled").notNull().default(false),
  apiKeyEncrypted: text("api_key_encrypted"),
  apiKeyLast4: text("api_key_last4"),
  model: text("model").notNull().default(DEFAULT_GEMINI_MODEL),
  fallbackModel: text("fallback_model"),
  dailyLimit: integer("daily_limit").notNull().default(DEFAULT_AI_DAILY_LIMIT),
  features: jsonb("features").$type<AiFeatureToggles>().notNull().default(DEFAULT_AI_FEATURES),
  updatedBy: text("updated_by"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const aiDocumentJobs = pgTable(
  "ai_document_jobs",
  {
    id: uuid("id").primaryKey().default(sql`uuidv7()`),
    companyId: text("company_id").notNull(),
    userId: text("user_id").notNull(),
    module: text("module").notNull(),
    docType: text("doc_type").notNull(),
    fileName: text("file_name").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    modelUsed: text("model_used").notNull(),
    status: text("status").notNull().default("needs_review"),
    promptTokens: integer("prompt_tokens"),
    outputTokens: integer("output_tokens"),
    latencyMs: integer("latency_ms"),
    warnings: jsonb("warnings").$type<string[]>().notNull().default([]),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("ai_document_jobs_company_created_idx").on(t.companyId, t.createdAt)],
);
