import type { Tx } from "@/db";
import { aiDocumentJobs } from "@/db/schema";
import { AppError } from "@/lib/errors";
import { writeAudit } from "@/server/audit";
import { countAiJobsToday, resolveAiRuntimeConfig } from "./config";
import { generateStructuredText } from "./gemini";
import { AnalisaSummaryOutputSchema, type AnalisaSummaryOutput } from "./schemas";

export type AnalisaAssistResult = {
  jobId: string;
  modelUsed: string;
  summary: AnalisaSummaryOutput;
};

export async function runAnalisaAiSummaryWithDb(
  runDb: <R>(fn: (tx: Tx) => Promise<R>) => Promise<R>,
  input: {
    companyId: string;
    userId: string;
    question?: string;
    loadMetricsSnapshot: (tx: Tx) => Promise<Record<string, unknown>>;
  },
): Promise<AnalisaAssistResult> {
  const { config, metricsSnapshot } = await runDb(async (tx) => {
    const cfg = await resolveAiRuntimeConfig(tx, input.companyId);
    if (!cfg.enabled) {
      throw new AppError("VALIDATION", "Fitur AI & OCR belum diaktifkan. Aktifkan di Pengaturan → AI & OCR.");
    }
    if (!cfg.features.analisa_summary) {
      throw new AppError("VALIDATION", "Fitur Ringkasan Bisnis AI sedang dinonaktifkan di Pengaturan.");
    }
    if (!cfg.apiKey) {
      throw new AppError("VALIDATION", "API Key Gemini belum diisi di Pengaturan → AI & OCR.");
    }
    const usedToday = await countAiJobsToday(tx, input.companyId);
    if (usedToday >= cfg.dailyLimit) {
      throw new AppError("VALIDATION", `Batas pemakaian AI harian (${cfg.dailyLimit}/hari) telah tercapai.`);
    }
    const snapshot = await input.loadMetricsSnapshot(tx);
    return { config: cfg, metricsSnapshot: snapshot };
  });

  const payloadJson = JSON.stringify(metricsSnapshot);
  const ext = await generateStructuredText({
    apiKey: config.apiKey!,
    model: config.model,
    fallbackModel: config.fallbackModel,
    systemInstruction:
      "Anda adalah konsultan bisnis ritel/minimarket Indonesia yang praktis dan ramah. Berikan saran konkret dalam bahasa Indonesia sederhana sesuai skema JSON.",
    prompt: `${input.question ? `Pertanyaan khusus pemilik: "${input.question}"` : "Buat ringkasan eksekutif kondisi toko."}\n\nData metrik (JSON):\n${payloadJson}`,
    temperature: 0.2,
    schema: AnalisaSummaryOutputSchema,
  });

  const jobId = await runDb(async (tx) => {
    const [job] = await tx
      .insert(aiDocumentJobs)
      .values({
        companyId: input.companyId,
        userId: input.userId,
        module: "analisa",
        docType: "analisa_summary",
        fileName: "analisa-bisnis-snapshot",
        mimeType: "application/json",
        sizeBytes: Buffer.byteLength(payloadJson),
        modelUsed: ext.modelUsed,
        status: "applied",
        promptTokens: ext.promptTokens,
        outputTokens: ext.outputTokens,
        latencyMs: ext.latencyMs,
        warnings: [],
      })
      .returning({ id: aiDocumentJobs.id });

    await writeAudit(tx, {
      companyId: input.companyId,
      userId: input.userId,
      action: "ai.analisa.summary",
      entityType: "ai_document_job",
      entityId: job.id,
      after: { modelUsed: ext.modelUsed, latencyMs: ext.latencyMs },
    });

    return job.id;
  });

  return {
    jobId,
    modelUsed: ext.modelUsed,
    summary: ext.data,
  };
}

export async function runAnalisaAiSummary(
  tx: Tx,
  input: {
    companyId: string;
    userId: string;
    question?: string;
    metricsSnapshot: Record<string, unknown>;
  },
): Promise<AnalisaAssistResult> {
  return runAnalisaAiSummaryWithDb((fn) => fn(tx), {
    companyId: input.companyId,
    userId: input.userId,
    question: input.question,
    loadMetricsSnapshot: async () => input.metricsSnapshot,
  });
}
