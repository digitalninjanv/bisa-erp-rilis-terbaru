import { z } from "zod";

export const GudangReceiptLineExtractionSchema = z.object({
  lineNumber: z.number().int().min(1).optional(),
  rawName: z.string().min(1),
  skuOrBarcode: z.string().nullable().optional(),
  qty: z.number().nonnegative(),
  unit: z.string().nullable().optional(),
  unitPrice: z.number().nonnegative(),
  discountAmount: z.number().nonnegative().nullable().optional(),
  lineTotal: z.number().nonnegative().nullable().optional(),
});

export const GudangReceiptExtractionSchema = z.object({
  supplierName: z.string().nullable().optional(),
  supplierTaxId: z.string().nullable().optional(),
  invoiceNumber: z.string().nullable().optional(),
  documentDate: z.string().nullable().optional(),
  dueDate: z.string().nullable().optional(),
  subtotal: z.number().nonnegative().nullable().optional(),
  discountTotal: z.number().nonnegative().nullable().optional(),
  taxAmount: z.number().nonnegative().nullable().optional(),
  taxPercent: z.number().min(0).max(100).nullable().optional(),
  grandTotal: z.number().nonnegative().nullable().optional(),
  notes: z.string().nullable().optional(),
  confidence: z.number().min(0).max(1).optional().default(0.8),
  lines: z.array(GudangReceiptLineExtractionSchema).min(1),
});

export type GudangReceiptExtraction = z.infer<typeof GudangReceiptExtractionSchema>;

export const GudangCatalogItemSchema = z.object({
  sku: z.string().nullable().optional(),
  barcode: z.string().nullable().optional(),
  name: z.string().min(1),
  categoryName: z.string().nullable().optional(),
  unitName: z.string().nullable().optional(),
  costPrice: z.number().nonnegative().nullable().optional(),
  salePrice: z.number().nonnegative().nullable().optional(),
});

export const GudangCatalogExtractionSchema = z.object({
  supplierName: z.string().nullable().optional(),
  confidence: z.number().min(0).max(1).optional().default(0.8),
  items: z.array(GudangCatalogItemSchema).min(1),
});

export type GudangCatalogExtraction = z.infer<typeof GudangCatalogExtractionSchema>;

export const GudangOpnameLineSchema = z.object({
  rawName: z.string().min(1),
  skuOrBarcode: z.string().nullable().optional(),
  physicalQty: z.number().nonnegative(),
});

export const GudangOpnameExtractionSchema = z.object({
  countDate: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
  confidence: z.number().min(0).max(1).optional().default(0.8),
  lines: z.array(GudangOpnameLineSchema).min(1),
});

export type GudangOpnameExtraction = z.infer<typeof GudangOpnameExtractionSchema>;

export const AkuntansiExpenseExtractionSchema = z.object({
  vendorName: z.string().nullable().optional(),
  documentDate: z.string().nullable().optional(),
  referenceNumber: z.string().nullable().optional(),
  description: z.string().min(1),
  suggestedCategory: z
    .enum([
      "listrik",
      "air",
      "internet_telepon",
      "plastik_kemasan",
      "bbm_transport",
      "atk_perlengkapan",
      "kebersihan",
      "perawatan_perbaikan",
      "sewa",
      "lainnya",
    ])
    .optional()
    .default("lainnya"),
  subtotal: z.number().nonnegative().nullable().optional(),
  taxAmount: z.number().nonnegative().nullable().optional(),
  grandTotal: z.number().nonnegative(),
  paymentMethodHint: z
    .enum(["cash", "transfer", "qris", "credit", "unknown"])
    .optional()
    .default("unknown"),
  confidence: z.number().min(0).max(1).optional().default(0.8),
});

export type AkuntansiExpenseExtraction = z.infer<typeof AkuntansiExpenseExtractionSchema>;

export const AkuntansiBankLineSchema = z.object({
  date: z.string().min(1),
  description: z.string().min(1),
  reference: z.string().nullable().optional(),
  debit: z.number().nonnegative().default(0),
  credit: z.number().nonnegative().default(0),
  balance: z.number().nullable().optional(),
});

export const AkuntansiBankExtractionSchema = z.object({
  bankName: z.string().nullable().optional(),
  endingDate: z.string().nullable().optional(),
  endingBalance: z.number().nullable().optional(),
  confidence: z.number().min(0).max(1).optional().default(0.8),
  lines: z.array(AkuntansiBankLineSchema).min(1),
});

export type AkuntansiBankExtraction = z.infer<typeof AkuntansiBankExtractionSchema>;

export const AkuntansiJournalLineSchema = z.object({
  accountHint: z.string().min(1),
  description: z.string().nullable().optional(),
  debit: z.number().nonnegative().default(0),
  credit: z.number().nonnegative().default(0),
});

export const AkuntansiJournalExtractionSchema = z.object({
  documentDate: z.string().nullable().optional(),
  referenceNumber: z.string().nullable().optional(),
  description: z.string().min(1),
  confidence: z.number().min(0).max(1).optional().default(0.8),
  lines: z.array(AkuntansiJournalLineSchema).min(2),
});

export type AkuntansiJournalExtraction = z.infer<typeof AkuntansiJournalExtractionSchema>;

export const HrEmployeeIdExtractionSchema = z.object({
  fullName: z.string().min(1),
  nik: z.string().nullable().optional(),
  address: z.string().nullable().optional(),
  birthDate: z.string().nullable().optional(),
  confidence: z.number().min(0).max(1).optional().default(0.8),
});

export type HrEmployeeIdExtraction = z.infer<typeof HrEmployeeIdExtractionSchema>;

export const AnalisaSummaryOutputSchema = z.object({
  headline: z.string().min(1),
  highlights: z.array(z.string().min(1)).min(1).max(6),
  actionItems: z.array(z.string().min(1)).min(1).max(6),
  riskAlerts: z.array(z.string().min(1)).max(5),
});

export type AnalisaSummaryOutput = z.infer<typeof AnalisaSummaryOutputSchema>;
