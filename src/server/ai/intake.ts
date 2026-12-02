import type { Tx } from "@/db";
import { aiDocumentJobs } from "@/db/schema";
import type { AiDocType } from "@/lib/ai-config";
import { AppError } from "@/lib/errors";
import { writeAudit } from "@/server/audit";
import { ATTACHMENT_MAX_BYTES, ATTACHMENT_MIME_TYPES } from "@/server/attachments";
import { countAiJobsToday, resolveAiRuntimeConfig } from "./config";
import { generateStructuredExtraction } from "./gemini";
import {
  matchAkuntansiExpenseEntities,
  matchAkuntansiJournalEntities,
  matchGudangCatalogEntities,
  matchGudangOpnameEntities,
  matchGudangReceiptEntities,
  type AkuntansiExpenseMatchedResult,
  type AkuntansiJournalMatchedResult,
  type GudangCatalogMatchedResult,
  type GudangOpnameMatchedResult,
  type GudangReceiptMatchedResult,
} from "./match";
import {
  verifyAkuntansiBank,
  verifyAkuntansiExpenseMath,
  verifyAkuntansiJournalMath,
  verifyGudangCatalog,
  verifyGudangOpname,
  verifyGudangReceiptMath,
  verifyHrEmployeeId,
} from "./normalize";
import {
  AkuntansiBankExtractionSchema,
  AkuntansiExpenseExtractionSchema,
  AkuntansiJournalExtractionSchema,
  GudangCatalogExtractionSchema,
  GudangOpnameExtractionSchema,
  GudangReceiptExtractionSchema,
  HrEmployeeIdExtractionSchema,
  type AkuntansiBankExtraction,
  type HrEmployeeIdExtraction,
} from "./schemas";

const OCR_SYSTEM_INSTRUCTION = `Anda adalah asisten OCR & pembukuan ritel/minimarket Indonesia.
Aturan wajib:
- Kembalikan hanya JSON valid sesuai skema.
- Angka rupiah/kuantitas murni sebagai number tanpa simbol "Rp" atau pemisah ribuan.
- Tanggal selalu dalam format YYYY-MM-DD jika terbaca.
- Jangan pernah mengarang angka atau teks yang buram/tidak terbaca (isi null jika ragu).`;

const PROMPTS: Record<AiDocType, string> = {
  gudang_receipt: `Ekstrak seluruh informasi dari foto/PDF faktur, nota pembelian, atau surat jalan pemasok ini sesuai skema.`,
  gudang_catalog: `Ekstrak daftar produk dan harga dari foto brosur, daftar harga supplier, atau PDF katalog ini (sertakan SKU/barcode jika tercetak, nama produk lengkap, kategori, dan satuan pcs/dus/pak).`,
  gudang_opname: `Ekstrak daftar barang dan jumlah hitungan fisik (physicalQty) dari foto lembar hitung stok opname ini.`,
  akuntansi_expense: `Ekstrak informasi dari foto/PDF struk belanja, kuitansi, atau nota beban operasional ini (suggestedCategory paling sesuai dan ringkasan description).`,
  akuntansi_bank: `Ekstrak seluruh baris transaksi mutasi rekening koran (PDF/screenshot m-banking/rekening bank): tanggal, keterangan, referensi jika ada, debit (uang keluar), credit (uang masuk), serta saldo akhir jika tercetak.`,
  akuntansi_journal: `Ekstrak bukti transaksi non-stok (kuitansi/invoice/memo) menjadi usulan draf baris jurnal Debit & Kredit yang seimbang (total debit = total kredit) dengan accountHint nama akun dalam bahasa Indonesia.`,
  hr_claim: `Ekstrak struk klaim reimbursement karyawan (bensin, parkir, perlengkapan, konsumsi dinas): tanggal, total, vendor, kategori beban, dan keterangan.`,
  hr_employee_id: `Ekstrak data identitas dari foto KTP/kartu identitas karyawan ini: fullName, nik (16 digit jika terbaca), address, dan birthDate.`,
};

export type AiIntakeResponse =
  | { jobId: string; docType: "gudang_receipt"; modelUsed: string; warnings: string[]; result: GudangReceiptMatchedResult }
  | { jobId: string; docType: "gudang_catalog"; modelUsed: string; warnings: string[]; result: GudangCatalogMatchedResult }
  | { jobId: string; docType: "gudang_opname"; modelUsed: string; warnings: string[]; result: GudangOpnameMatchedResult }
  | { jobId: string; docType: "akuntansi_expense"; modelUsed: string; warnings: string[]; result: AkuntansiExpenseMatchedResult }
  | { jobId: string; docType: "akuntansi_bank"; modelUsed: string; warnings: string[]; result: { extracted: AkuntansiBankExtraction; csvText: string } }
  | { jobId: string; docType: "akuntansi_journal"; modelUsed: string; warnings: string[]; result: AkuntansiJournalMatchedResult }
  | { jobId: string; docType: "hr_claim"; modelUsed: string; warnings: string[]; result: AkuntansiExpenseMatchedResult }
  | { jobId: string; docType: "hr_employee_id"; modelUsed: string; warnings: string[]; result: { extracted: HrEmployeeIdExtraction } };

async function recordAiJob(
  tx: Tx,
  params: {
    companyId: string;
    userId: string;
    module: string;
    docType: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    modelUsed: string;
    promptTokens: number | null;
    outputTokens: number | null;
    latencyMs: number;
    warnings: string[];
  },
): Promise<string> {
  const [job] = await tx
    .insert(aiDocumentJobs)
    .values({
      companyId: params.companyId,
      userId: params.userId,
      module: params.module,
      docType: params.docType,
      fileName: params.fileName.slice(0, 160),
      mimeType: params.mimeType,
      sizeBytes: params.sizeBytes,
      modelUsed: params.modelUsed,
      status: "needs_review",
      promptTokens: params.promptTokens,
      outputTokens: params.outputTokens,
      latencyMs: params.latencyMs,
      warnings: params.warnings,
    })
    .returning({ id: aiDocumentJobs.id });

  await writeAudit(tx, {
    companyId: params.companyId,
    userId: params.userId,
    action: "ai.intake.extract",
    entityType: "ai_document_job",
    entityId: job.id,
    after: {
      docType: params.docType,
      modelUsed: params.modelUsed,
      latencyMs: params.latencyMs,
      warningCount: params.warnings.length,
    },
  });

  return job.id;
}

export type AiIntakeInput = {
  companyId: string;
  userId: string;
  docType: AiDocType;
  fileName: string;
  mimeType: string;
  buffer: Buffer;
};

/**
 * Jalankan OCR dalam 2 transaksi DB singkat (pra-validasi & pasca-matching)
 * sehingga koneksi PostgreSQL tidak ditahan selama panggilan HTTP ke Gemini.
 */
export async function runAiDocumentIntakeWithDb(
  runDb: <R>(fn: (tx: Tx) => Promise<R>) => Promise<R>,
  input: AiIntakeInput,
): Promise<AiIntakeResponse> {
  if (!(ATTACHMENT_MIME_TYPES as readonly string[]).includes(input.mimeType)) {
    throw new AppError("VALIDATION", "Format file harus PNG, JPEG, WebP, atau PDF.");
  }
  if (input.buffer.length === 0 || input.buffer.length > ATTACHMENT_MAX_BYTES) {
    throw new AppError("VALIDATION", "Ukuran file harus antara 1 byte sampai 5 MB.");
  }

  const config = await runDb(async (tx) => {
    const cfg = await resolveAiRuntimeConfig(tx, input.companyId);
    if (!cfg.enabled) {
      throw new AppError("VALIDATION", "Fitur AI & OCR belum diaktifkan. Aktifkan di Pengaturan → AI & OCR.");
    }
    if (!cfg.features[input.docType]) {
      throw new AppError("VALIDATION", "Fitur scan AI untuk jenis dokumen ini sedang dinonaktifkan di Pengaturan.");
    }
    if (!cfg.apiKey) {
      throw new AppError("VALIDATION", "API Key Gemini belum diisi di Pengaturan → AI & OCR.");
    }
    const usedToday = await countAiJobsToday(tx, input.companyId);
    if (usedToday >= cfg.dailyLimit) {
      throw new AppError("VALIDATION", `Batas pemakaian AI harian (${cfg.dailyLimit} scan/hari) telah tercapai.`);
    }
    return cfg;
  });

  const base64Data = input.buffer.toString("base64");
  const moduleName = input.docType.startsWith("gudang_")
    ? "gudang"
    : input.docType.startsWith("hr_")
      ? "hr"
      : "akuntansi";

  const baseCall = {
    apiKey: config.apiKey!,
    model: config.model,
    fallbackModel: config.fallbackModel,
    systemInstruction: OCR_SYSTEM_INSTRUCTION,
    prompt: PROMPTS[input.docType],
    base64Data,
    mimeType: input.mimeType,
  };

  const logJob = (
    tx: Tx,
    modelUsed: string,
    promptTokens: number | null,
    outputTokens: number | null,
    latencyMs: number,
    warnings: string[],
  ) =>
    recordAiJob(tx, {
      companyId: input.companyId,
      userId: input.userId,
      module: moduleName,
      docType: input.docType,
      fileName: input.fileName,
      mimeType: input.mimeType,
      sizeBytes: input.buffer.length,
      modelUsed,
      promptTokens,
      outputTokens,
      latencyMs,
      warnings,
    });

  if (input.docType === "gudang_receipt") {
    const ext = await generateStructuredExtraction({ ...baseCall, schema: GudangReceiptExtractionSchema });
    const { normalized, warnings } = verifyGudangReceiptMath(ext.data);
    return runDb(async (tx) => {
      const matched = await matchGudangReceiptEntities(tx, input.companyId, normalized);
      const allWarnings = matched.duplicateWarning ? [matched.duplicateWarning, ...warnings] : warnings;
      const jobId = await logJob(tx, ext.modelUsed, ext.promptTokens, ext.outputTokens, ext.latencyMs, allWarnings);
      return { jobId, docType: "gudang_receipt", modelUsed: ext.modelUsed, warnings: allWarnings, result: matched };
    });
  }

  if (input.docType === "gudang_catalog") {
    const ext = await generateStructuredExtraction({ ...baseCall, schema: GudangCatalogExtractionSchema });
    const { normalized, warnings } = verifyGudangCatalog(ext.data);
    return runDb(async (tx) => {
      const matched = await matchGudangCatalogEntities(tx, input.companyId, normalized);
      const jobId = await logJob(tx, ext.modelUsed, ext.promptTokens, ext.outputTokens, ext.latencyMs, warnings);
      return { jobId, docType: "gudang_catalog", modelUsed: ext.modelUsed, warnings, result: matched };
    });
  }

  if (input.docType === "gudang_opname") {
    const ext = await generateStructuredExtraction({ ...baseCall, schema: GudangOpnameExtractionSchema });
    const { normalized, warnings } = verifyGudangOpname(ext.data);
    return runDb(async (tx) => {
      const matched = await matchGudangOpnameEntities(tx, input.companyId, normalized);
      const jobId = await logJob(tx, ext.modelUsed, ext.promptTokens, ext.outputTokens, ext.latencyMs, warnings);
      return { jobId, docType: "gudang_opname", modelUsed: ext.modelUsed, warnings, result: matched };
    });
  }

  if (input.docType === "akuntansi_bank") {
    const ext = await generateStructuredExtraction({ ...baseCall, schema: AkuntansiBankExtractionSchema });
    const { normalized, warnings, csvText } = verifyAkuntansiBank(ext.data);
    return runDb(async (tx) => {
      const jobId = await logJob(tx, ext.modelUsed, ext.promptTokens, ext.outputTokens, ext.latencyMs, warnings);
      return { jobId, docType: "akuntansi_bank", modelUsed: ext.modelUsed, warnings, result: { extracted: normalized, csvText } };
    });
  }

  if (input.docType === "akuntansi_journal") {
    const ext = await generateStructuredExtraction({ ...baseCall, schema: AkuntansiJournalExtractionSchema });
    const { normalized, warnings } = verifyAkuntansiJournalMath(ext.data);
    return runDb(async (tx) => {
      const matched = await matchAkuntansiJournalEntities(tx, input.companyId, normalized);
      const jobId = await logJob(tx, ext.modelUsed, ext.promptTokens, ext.outputTokens, ext.latencyMs, warnings);
      return { jobId, docType: "akuntansi_journal", modelUsed: ext.modelUsed, warnings, result: matched };
    });
  }

  if (input.docType === "hr_employee_id") {
    const ext = await generateStructuredExtraction({ ...baseCall, schema: HrEmployeeIdExtractionSchema });
    const { normalized, warnings } = verifyHrEmployeeId(ext.data);
    return runDb(async (tx) => {
      const jobId = await logJob(tx, ext.modelUsed, ext.promptTokens, ext.outputTokens, ext.latencyMs, warnings);
      return { jobId, docType: "hr_employee_id", modelUsed: ext.modelUsed, warnings, result: { extracted: normalized } };
    });
  }

  // akuntansi_expense & hr_claim share expense extraction + COA matching
  const expenseDocType: "akuntansi_expense" | "hr_claim" =
    input.docType === "hr_claim" ? "hr_claim" : "akuntansi_expense";
  const ext = await generateStructuredExtraction({ ...baseCall, schema: AkuntansiExpenseExtractionSchema });
  const { normalized, warnings } = verifyAkuntansiExpenseMath(ext.data);
  return runDb(async (tx) => {
    const matched = await matchAkuntansiExpenseEntities(tx, input.companyId, normalized);
    const jobId = await logJob(tx, ext.modelUsed, ext.promptTokens, ext.outputTokens, ext.latencyMs, warnings);
    return {
      jobId,
      docType: expenseDocType,
      modelUsed: ext.modelUsed,
      warnings,
      result: matched,
    };
  });
}

export async function runAiDocumentIntake(tx: Tx, input: AiIntakeInput): Promise<AiIntakeResponse> {
  return runAiDocumentIntakeWithDb((fn) => fn(tx), input);
}
