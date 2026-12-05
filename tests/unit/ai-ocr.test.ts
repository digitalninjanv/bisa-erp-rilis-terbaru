import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ThinkingLevel } from "@google/genai";
import { AppError } from "@/lib/errors";
import { sanitizeAiFeatures } from "@/lib/ai-config";
import { settingsActiveHref } from "@/lib/settings-nav";
import { decryptApiKey, encryptApiKey, maskApiKey } from "@/server/ai/crypto";
import {
  mapGeminiErrorToAppError,
  sanitizeGeminiJsonSchema,
  shouldFallbackGeminiError,
  thinkingConfigForModel,
} from "@/server/ai/gemini";
import { GudangReceiptExtractionSchema } from "@/server/ai/schemas";
import {
  normalizeIsoDate,
  verifyAkuntansiBank,
  verifyAkuntansiExpenseMath,
  verifyAkuntansiJournalMath,
  verifyGudangCatalog,
  verifyGudangOpname,
  verifyGudangReceiptMath,
  verifyHrEmployeeId,
} from "@/server/ai/normalize";

describe("AI & OCR centralized helpers", () => {
  it("encrypts and decrypts Gemini API keys with AES-256-GCM", () => {
    process.env.BETTER_AUTH_SECRET = "test-secret-for-ai-key-encryption-12345";
    const plain = "AIzaSyDummyKeyForUnitTest987654321";
    const encrypted = encryptApiKey(plain);
    expect(encrypted.startsWith("v1:")).toBe(true);
    expect(encrypted).not.toContain(plain);
    expect(decryptApiKey(encrypted)).toBe(plain);
    expect(maskApiKey(plain.slice(-4))).toBe("AIza••••4321");
  });

  it("sanitizes AI feature toggles with safe defaults", () => {
    const sanitized = sanitizeAiFeatures({ gudang_receipt: false, akuntansi_bank: true });
    expect(sanitized.gudang_receipt).toBe(false);
    expect(sanitized.akuntansi_expense).toBe(true);
    expect(sanitized.akuntansi_bank).toBe(true);
    expect(sanitized.hr_claim).toBe(true);
    expect(sanitized.analisa_summary).toBe(true);
  });

  it("converts extracted bank statement lines into CSV and warns on bad dates", () => {
    const { csvText, warnings } = verifyAkuntansiBank({
      bankName: "BCA",
      endingDate: "01/12/2026",
      endingBalance: 5000000,
      confidence: 0.9,
      lines: [
        { date: "01/12/2026", description: "QRIS Settlement", debit: 0, credit: 250000, balance: 5000000 },
        { date: "01-12-2026", description: "Biaya Admin", debit: 6500, credit: 0, balance: 4993500 },
      ],
    });
    expect(warnings).toEqual([]);
    expect(csvText).toContain("2026-12-01,\"QRIS Settlement\",250000");
    expect(csvText).toContain("2026-12-01,\"Biaya Admin\",-6500");
  });

  it("flags unbalanced journal drafts and invalid KTP NIK length", () => {
    const journal = verifyAkuntansiJournalMath({
      documentDate: "01/12/2026",
      description: "Bayar sewa",
      confidence: 0.9,
      lines: [
        { accountHint: "Beban Sewa", debit: 1000000, credit: 0 },
        { accountHint: "Kas", debit: 0, credit: 900000 },
      ],
    });
    expect(journal.warnings[0]).toContain("belum seimbang");

    const ktp = verifyHrEmployeeId({
      fullName: "Budi Santoso",
      nik: "3201-1234-5678",
      birthDate: "15/08/1995",
      confidence: 0.9,
    });
    expect(ktp.normalized.nik).toBe("320112345678");
    expect(ktp.normalized.birthDate).toBe("1995-08-15");
    expect(ktp.warnings[0]).toContain("12 digit");

    const cat = verifyGudangCatalog({
      confidence: 0.9,
      items: [{ name: "  Teh Botol  ", costPrice: 3000 }],
    });
    expect(cat.normalized.items[0].name).toBe("Teh Botol");

    const opn = verifyGudangOpname({
      countDate: "01/12/2026",
      confidence: 0.9,
      lines: [{ rawName: "Gula 1kg", physicalQty: 12 }],
    });
    expect(opn.normalized.countDate).toBe("2026-12-01");
  });

  it("recognizes Pengaturan AI & OCR tab in settingsActiveHref", () => {
    expect(settingsActiveHref("/app/pengaturan", "ai")).toBe("/app/pengaturan?tab=ai");
  });

  it("normalizes Indonesian date formats to YYYY-MM-DD", () => {
    expect(normalizeIsoDate("2026-12-01")).toBe("2026-12-01");
    expect(normalizeIsoDate("01/12/2026")).toBe("2026-12-01");
    expect(normalizeIsoDate("5-3-26")).toBe("2026-03-05");
    expect(normalizeIsoDate("invalid-date")).toBeNull();
  });

  it("flags math discrepancies and low confidence in Gudang receipt extraction", () => {
    const { normalized, warnings } = verifyGudangReceiptMath({
      supplierName: "PT Sumber Makmur",
      invoiceNumber: "INV-001",
      documentDate: "01/12/2026",
      taxAmount: 0,
      grandTotal: 99000,
      confidence: 0.5,
      lines: [
        {
          rawName: "Indomie Goreng",
          qty: 2,
          unitPrice: 30000,
          discountAmount: 0,
          lineTotal: 60000,
        },
      ],
    });
    expect(normalized.documentDate).toBe("2026-12-01");
    expect(warnings.length).toBe(2);
    expect(warnings[0]).toContain("Grand total faktur");
    expect(warnings[1]).toContain("keyakinan OCR rendah");
  });

  it("flags math discrepancies in Akuntansi expense extraction", () => {
    const { normalized, warnings } = verifyAkuntansiExpenseMath({
      vendorName: "Toko Plastik Jaya",
      documentDate: "01-12-2026",
      description: "Beli plastik kresek",
      suggestedCategory: "plastik_kemasan",
      subtotal: 50000,
      taxAmount: 5500,
      grandTotal: 60000,
      paymentMethodHint: "cash",
      confidence: 0.9,
    });
    expect(normalized.documentDate).toBe("2026-12-01");
    expect(warnings.length).toBe(1);
    expect(warnings[0]).toContain("Total struk");
  });

  it("configures thinking depth cleanly across Gemini 2.5 and Gemini 3 models", () => {
    expect(thinkingConfigForModel("gemini-3.8-flash")).toEqual({
      thinkingLevel: ThinkingLevel.LOW,
    });
    expect(thinkingConfigForModel("gemini-3.5-flash-lite")).toEqual({
      thinkingLevel: ThinkingLevel.MINIMAL,
    });
    expect(thinkingConfigForModel("gemini-3.6-flash")).toEqual({
      thinkingLevel: ThinkingLevel.MINIMAL,
    });
    expect(thinkingConfigForModel("gemini-3.1-pro-preview")).toEqual({
      thinkingLevel: ThinkingLevel.LOW,
    });
    expect(thinkingConfigForModel("gemini-2.5-flash")).toEqual({ thinkingBudget: 0 });
    expect(thinkingConfigForModel("gemini-2.5-flash-lite")).toEqual({ thinkingBudget: 0 });
    expect(thinkingConfigForModel("gemini-2.5-pro")).toBeUndefined();
  });

  it("sanitizes Zod v4 JSON Schema for Gemini responseJsonSchema", () => {
    const raw = z.toJSONSchema(GudangReceiptExtractionSchema, { unrepresentable: "any" });
    const clean = sanitizeGeminiJsonSchema(raw) as Record<string, unknown>;
    expect(clean.$schema).toBeUndefined();
    const props = clean.properties as Record<string, Record<string, unknown>>;
    expect(props.supplierName).toEqual({
      anyOf: [{ type: "string" }, { type: "null" }],
    });
    expect(props.confidence.default).toBeUndefined();
  });

  it("rejects impossible calendar dates and pivots 2-digit birth years properly", () => {
    expect(normalizeIsoDate("31/02/2026")).toBeNull();
    expect(normalizeIsoDate("2026-99-99")).toBeNull();
    expect(normalizeIsoDate("01/12/202")).toBeNull();
    expect(normalizeIsoDate("15/08/95")).toBe("1995-08-15");
  });

  it("only falls back on transient/upstream Gemini errors, not validation or auth", () => {
    expect(shouldFallbackGeminiError(new AppError("VALIDATION", "bad schema"))).toBe(false);
    expect(shouldFallbackGeminiError({ status: 401, message: "API_KEY_INVALID" })).toBe(false);
    expect(shouldFallbackGeminiError({ status: 403, message: "PERMISSION_DENIED" })).toBe(false);
    expect(shouldFallbackGeminiError({ status: 429, message: "Too Many Requests" })).toBe(true);
    expect(shouldFallbackGeminiError({ status: 503, message: "Unavailable" })).toBe(true);
    expect(shouldFallbackGeminiError(new Error("fetch failed"))).toBe(true);
  });

  it("maps Gemini API errors to actionable Indonesian AppError messages", () => {
    expect(mapGeminiErrorToAppError({ status: 401, message: "API_KEY_INVALID" }).message).toContain(
      "API Key Gemini tidak valid",
    );
    expect(mapGeminiErrorToAppError({ status: 429, message: "RESOURCE_EXHAUSTED" }).message).toContain(
      "Rate Limit",
    );
    expect(mapGeminiErrorToAppError({ status: 404, message: "not found" }).message).toContain(
      "Model Gemini tidak ditemukan",
    );
  });
});
