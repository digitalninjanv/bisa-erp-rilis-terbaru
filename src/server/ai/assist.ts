import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import type { Tx } from "@/db";
import { aiDocumentJobs } from "@/db/schema";
import { AppError } from "@/lib/errors";
import { writeAudit } from "@/server/audit";
import { countAiJobsToday, resolveAiRuntimeConfig } from "./config";
import { AnalisaSummaryOutputSchema, type AnalisaSummaryOutput } from "./schemas";

export type AnalisaAssistResult = {
  jobId: string;
  modelUsed: string;
  summary: AnalisaSummaryOutput;
};

export async function runAnalisaAiSummary(
  tx: Tx,
  input: {
    companyId: string;
    userId: string;
    question?: string;
    metricsSnapshot: Record<string, unknown>;
  },
): Promise<AnalisaAssistResult> {
  const config = await resolveAiRuntimeConfig(tx, input.companyId);
  if (!config.enabled) {
    throw new AppError("VALIDATION", "Fitur AI & OCR belum diaktifkan. Aktifkan di Pengaturan → AI & OCR.");
  }
  if (!config.features.analisa_summary) {
    throw new AppError("VALIDATION", "Fitur Ringkasan Bisnis AI sedang dinonaktifkan di Pengaturan.");
  }
  if (!config.apiKey) {
    throw new AppError("VALIDATION", "API Key Gemini belum diisi di Pengaturan → AI & OCR.");
  }

  const usedToday = await countAiJobsToday(tx, input.companyId);
  if (usedToday >= config.dailyLimit) {
    throw new AppError("VALIDATION", `Batas pemakaian AI harian (${config.dailyLimit}/hari) telah tercapai.`);
  }

  const startedAt = Date.now();
  const ai = new GoogleGenAI({ apiKey: config.apiKey });
  const prompt = `Anda adalah konsultan bisnis ritel/minimarket Indonesia yang praktis dan ramah.
Analisis ringkasan metrik bisnis toko berikut dan berikan saran yang langsung bisa dieksekusi pemilik minimarket dalam bahasa Indonesia yang sederhana.
${input.question ? `Pertanyaan khusus pemilik: "${input.question}"` : "Buat ringkasan eksekutif kondisi toko."}

Data metrik (JSON):
${JSON.stringify(input.metricsSnapshot)}`;

  const response = await ai.models.generateContent({
    model: config.model,
    contents: prompt,
    config: {
      responseMimeType: "application/json",
      responseJsonSchema: z.toJSONSchema(AnalisaSummaryOutputSchema),
      temperature: 0.2,
    },
  });

  if (!response.text) {
    throw new AppError("INTERNAL", "Gemini tidak mengembalikan ringkasan analisa.");
  }

  const parsed = AnalisaSummaryOutputSchema.safeParse(JSON.parse(response.text));
  if (!parsed.success) {
    throw new AppError("INTERNAL", "Format ringkasan AI tidak valid.");
  }

  const latencyMs = Date.now() - startedAt;
  const [job] = await tx
    .insert(aiDocumentJobs)
    .values({
      companyId: input.companyId,
      userId: input.userId,
      module: "analisa",
      docType: "analisa_summary",
      fileName: "analisa-bisnis-snapshot",
      mimeType: "application/json",
      sizeBytes: Buffer.byteLength(JSON.stringify(input.metricsSnapshot)),
      modelUsed: config.model,
      status: "applied",
      promptTokens: response.usageMetadata?.promptTokenCount ?? null,
      outputTokens: response.usageMetadata?.candidatesTokenCount ?? null,
      latencyMs,
      warnings: [],
    })
    .returning({ id: aiDocumentJobs.id });

  await writeAudit(tx, {
    companyId: input.companyId,
    userId: input.userId,
    action: "ai.analisa.summary",
    entityType: "ai_document_job",
    entityId: job.id,
    after: { modelUsed: config.model, latencyMs },
  });

  return {
    jobId: job.id,
    modelUsed: config.model,
    summary: parsed.data,
  };
}
