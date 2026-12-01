import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { AppError } from "@/lib/errors";

export type GeminiExtractionCallResult<T> = {
  data: T;
  modelUsed: string;
  promptTokens: number | null;
  outputTokens: number | null;
  latencyMs: number;
};

async function runSingleGeminiExtraction<T>(params: {
  apiKey: string;
  model: string;
  prompt: string;
  base64Data: string;
  mimeType: string;
  schema: z.ZodType<T>;
}): Promise<GeminiExtractionCallResult<T>> {
  const startedAt = Date.now();
  const ai = new GoogleGenAI({ apiKey: params.apiKey });
  const responseJsonSchema = z.toJSONSchema(params.schema);

  const response = await ai.models.generateContent({
    model: params.model,
    contents: [
      {
        inlineData: {
          data: params.base64Data,
          mimeType: params.mimeType,
        },
      },
      params.prompt,
    ],
    config: {
      responseMimeType: "application/json",
      responseJsonSchema,
      temperature: 0.1,
    },
  });

  const rawText = response.text;
  if (!rawText) {
    throw new AppError("INTERNAL", "Gemini tidak mengembalikan hasil ekstraksi.");
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    throw new AppError("INTERNAL", "Respon JSON dari Gemini tidak valid.");
  }

  const parsed = params.schema.safeParse(parsedJson);
  if (!parsed.success) {
    throw new AppError(
      "VALIDATION",
      "Hasil ekstraksi AI belum sesuai format dokumen. Coba foto ulang yang lebih jelas.",
    );
  }

  return {
    data: parsed.data,
    modelUsed: params.model,
    promptTokens: response.usageMetadata?.promptTokenCount ?? null,
    outputTokens: response.usageMetadata?.candidatesTokenCount ?? null,
    latencyMs: Date.now() - startedAt,
  };
}

export async function generateStructuredExtraction<T>(params: {
  apiKey: string;
  model: string;
  fallbackModel?: string | null;
  prompt: string;
  base64Data: string;
  mimeType: string;
  schema: z.ZodType<T>;
}): Promise<GeminiExtractionCallResult<T>> {
  try {
    return await runSingleGeminiExtraction(params);
  } catch (err) {
    if (params.fallbackModel && params.fallbackModel !== params.model) {
      return runSingleGeminiExtraction({
        ...params,
        model: params.fallbackModel,
      });
    }
    throw err;
  }
}

export async function testGeminiConnection(params: {
  apiKey: string;
  model: string;
}): Promise<{ ok: true; model: string; latencyMs: number }> {
  const startedAt = Date.now();
  const ai = new GoogleGenAI({ apiKey: params.apiKey });
  const response = await ai.models.generateContent({
    model: params.model,
    contents: 'Balas dengan satu kata JSON: {"status":"ok"}',
    config: {
      responseMimeType: "application/json",
      temperature: 0,
    },
  });
  if (!response.text) {
    throw new AppError("INTERNAL", "Model tidak merespons.");
  }
  return {
    ok: true,
    model: params.model,
    latencyMs: Date.now() - startedAt,
  };
}
