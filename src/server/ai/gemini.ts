import { GoogleGenAI, type ContentListUnion } from "@google/genai";
import { z } from "zod";
import { AppError } from "@/lib/errors";

export type GeminiExtractionCallResult<T> = {
  data: T;
  modelUsed: string;
  promptTokens: number | null;
  outputTokens: number | null;
  latencyMs: number;
};

const GEMINI_TIMEOUT_MS = 35_000;
const GEMINI_TEST_TIMEOUT_MS = 12_000;

/** Matikan thinking bawaan pada varian Gemini 2.5 Flash agar latensi & token OCR lebih hemat. */
export function thinkingConfigForModel(model: string): { thinkingBudget: number } | undefined {
  return model.trim().startsWith("gemini-2.5-flash") ? { thinkingBudget: 0 } : undefined;
}

/** Terjemahkan error GoogleGenAI / jaringan menjadi AppError yang informatif bagi pengguna. */
export function mapGeminiErrorToAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  const status = typeof (err as { status?: unknown })?.status === "number"
    ? (err as { status: number }).status
    : null;
  const msg = err instanceof Error ? err.message : String(err);

  if (status === 401 || status === 403 || /API[_\s-]?KEY[_\s-]?INVALID|PERMISSION_DENIED/i.test(msg)) {
    return new AppError("VALIDATION", "API Key Gemini tidak valid atau tidak memiliki izin.");
  }
  if (status === 404 || /not found|is not found for API version/i.test(msg)) {
    return new AppError("VALIDATION", "Model Gemini tidak ditemukan. Periksa ID model yang dipilih.");
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|quota|rate[\s-]?limit/i.test(msg)) {
    return new AppError(
      "VALIDATION",
      "Kuota / Rate Limit Gemini API tercapai (429). Tunggu sebentar atau isi Model Cadangan.",
    );
  }
  if (status === 400 || /INVALID_ARGUMENT/i.test(msg)) {
    return new AppError("VALIDATION", "Permintaan ditolak Gemini API (400). Periksa API Key, model, atau file.");
  }
  return new AppError(
    "INTERNAL",
    "Gagal terhubung ke Gemini API dari server. Periksa koneksi internet server atau coba lagi.",
  );
}

/** Hanya alihkan ke fallbackModel untuk gangguan transien/kuota/ketersediaan model. */
export function shouldFallbackGeminiError(err: unknown): boolean {
  if (err instanceof AppError && err.code === "VALIDATION") {
    return false;
  }
  const status = typeof (err as { status?: unknown })?.status === "number"
    ? (err as { status: number }).status
    : null;
  if (status === 400 || status === 401 || status === 403) {
    return false;
  }
  const msg = err instanceof Error ? err.message : "";
  if (/API[_\s-]?KEY[_\s-]?INVALID|PERMISSION_DENIED/i.test(msg)) {
    return false;
  }
  return true;
}

async function runSingleStructuredCall<T>(params: {
  apiKey: string;
  model: string;
  contents: ContentListUnion;
  systemInstruction?: string;
  temperature: number;
  timeoutMs?: number;
  schema: z.ZodType<T>;
  validationErrorMessage: string;
}): Promise<GeminiExtractionCallResult<T>> {
  const startedAt = Date.now();
  const ai = new GoogleGenAI({ apiKey: params.apiKey });
  const responseJsonSchema = z.toJSONSchema(params.schema);
  const controller = new AbortController();
  const timeoutMs = params.timeoutMs ?? GEMINI_TIMEOUT_MS;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response;
  try {
    response = await ai.models.generateContent({
      model: params.model,
      contents: params.contents,
      config: {
        ...(params.systemInstruction ? { systemInstruction: params.systemInstruction } : {}),
        responseMimeType: "application/json",
        responseJsonSchema,
        temperature: params.temperature,
        thinkingConfig: thinkingConfigForModel(params.model),
        abortSignal: controller.signal,
      },
    });
  } catch (err) {
    if (controller.signal.aborted) {
      throw new AppError("INTERNAL", "Layanan AI melebihi batas waktu. Coba lagi sebentar.");
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }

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
    throw new AppError("VALIDATION", params.validationErrorMessage);
  }

  return {
    data: parsed.data,
    modelUsed: params.model,
    promptTokens: response.usageMetadata?.promptTokenCount ?? null,
    outputTokens: response.usageMetadata?.candidatesTokenCount ?? null,
    latencyMs: Date.now() - startedAt,
  };
}

async function runWithFallback<T>(
  model: string,
  fallbackModel: string | null | undefined,
  execute: (targetModel: string) => Promise<GeminiExtractionCallResult<T>>,
): Promise<GeminiExtractionCallResult<T>> {
  try {
    return await execute(model);
  } catch (err) {
    if (fallbackModel && fallbackModel !== model && shouldFallbackGeminiError(err)) {
      try {
        return await execute(fallbackModel);
      } catch (fallbackErr) {
        throw mapGeminiErrorToAppError(fallbackErr);
      }
    }
    throw mapGeminiErrorToAppError(err);
  }
}

export async function generateStructuredExtraction<T>(params: {
  apiKey: string;
  model: string;
  fallbackModel?: string | null;
  systemInstruction?: string;
  prompt: string;
  base64Data: string;
  mimeType: string;
  schema: z.ZodType<T>;
}): Promise<GeminiExtractionCallResult<T>> {
  return runWithFallback(params.model, params.fallbackModel, (targetModel) =>
    runSingleStructuredCall({
      apiKey: params.apiKey,
      model: targetModel,
      systemInstruction: params.systemInstruction,
      contents: [
        {
          inlineData: {
            data: params.base64Data,
            mimeType: params.mimeType,
          },
        },
        params.prompt,
      ],
      temperature: 0.1,
      schema: params.schema,
      validationErrorMessage:
        "Hasil ekstraksi AI belum sesuai format dokumen. Coba foto ulang yang lebih jelas.",
    }),
  );
}

export async function generateStructuredText<T>(params: {
  apiKey: string;
  model: string;
  fallbackModel?: string | null;
  systemInstruction?: string;
  prompt: string;
  temperature?: number;
  schema: z.ZodType<T>;
}): Promise<GeminiExtractionCallResult<T>> {
  return runWithFallback(params.model, params.fallbackModel, (targetModel) =>
    runSingleStructuredCall({
      apiKey: params.apiKey,
      model: targetModel,
      systemInstruction: params.systemInstruction,
      contents: params.prompt,
      temperature: params.temperature ?? 0.2,
      schema: params.schema,
      validationErrorMessage: "Format ringkasan AI tidak valid.",
    }),
  );
}

export async function testGeminiConnection(params: {
  apiKey: string;
  model: string;
}): Promise<{ ok: true; model: string; latencyMs: number }> {
  const startedAt = Date.now();
  const ai = new GoogleGenAI({ apiKey: params.apiKey });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GEMINI_TEST_TIMEOUT_MS);
  try {
    const response = await ai.models.generateContent({
      model: params.model,
      contents: 'Balas dengan satu kata JSON: {"status":"ok"}',
      config: {
        responseMimeType: "application/json",
        temperature: 0,
        thinkingConfig: thinkingConfigForModel(params.model),
        abortSignal: controller.signal,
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
  } catch (err) {
    if (controller.signal.aborted) {
      throw new AppError("INTERNAL", "Tes koneksi Gemini melebihi batas waktu.");
    }
    throw mapGeminiErrorToAppError(err);
  } finally {
    clearTimeout(timer);
  }
}
