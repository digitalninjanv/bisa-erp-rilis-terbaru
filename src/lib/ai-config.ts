export const AI_DOC_TYPES = [
  "gudang_receipt",
  "gudang_catalog",
  "gudang_opname",
  "akuntansi_expense",
  "akuntansi_bank",
  "akuntansi_journal",
  "hr_claim",
  "hr_employee_id",
] as const;

export type AiDocType = (typeof AI_DOC_TYPES)[number];

export type AiFeatureKey =
  | "gudang_receipt"
  | "gudang_catalog"
  | "gudang_opname"
  | "akuntansi_expense"
  | "akuntansi_bank"
  | "akuntansi_journal"
  | "hr_claim"
  | "hr_employee_id"
  | "analisa_summary";

export type AiFeatureToggles = Record<AiFeatureKey, boolean>;

export const DEFAULT_AI_FEATURES: AiFeatureToggles = {
  gudang_receipt: true,
  gudang_catalog: true,
  gudang_opname: true,
  akuntansi_expense: true,
  akuntansi_bank: true,
  akuntansi_journal: true,
  hr_claim: true,
  hr_employee_id: true,
  analisa_summary: true,
};

export const AI_FEATURE_META: {
  key: AiFeatureKey;
  module: "Gudang" | "Akuntansi" | "HR" | "Analisa";
  label: string;
  description: string;
  ready: boolean;
}[] = [
  {
    key: "gudang_receipt",
    module: "Gudang",
    label: "Scan Faktur / Surat Jalan Pemasok",
    description: "Ekstrak nota/PDF pemasok langsung ke draf Penerimaan Barang.",
    ready: true,
  },
  {
    key: "gudang_catalog",
    module: "Gudang",
    label: "Scan Daftar Harga / Katalog Pemasok",
    description: "Ekstrak foto/PDF daftar harga produk langsung ke wizard Impor Data.",
    ready: true,
  },
  {
    key: "gudang_opname",
    module: "Gudang",
    label: "Scan Lembar Hitung Stok Opname",
    description: "Ekstrak hasil hitung fisik dari kertas opname ke sesi hitung opname.",
    ready: true,
  },
  {
    key: "akuntansi_expense",
    module: "Akuntansi",
    label: "Scan Struk / Nota Beban Operasional",
    description: "Ekstrak struk belanja operasional & sarankan akun beban ke Catat Transaksi.",
    ready: true,
  },
  {
    key: "akuntansi_bank",
    module: "Akuntansi",
    label: "Ekstraksi Mutasi Rekening Koran (PDF/Foto)",
    description: "Konversi PDF/foto mutasi rekening ke format impor Rekonsiliasi Bank.",
    ready: true,
  },
  {
    key: "akuntansi_journal",
    module: "Akuntansi",
    label: "Scan Bukti ke Draf Jurnal Manual",
    description: "Ekstrak bukti/kuitansi non-stok menjadi draf baris Debit/Kredit seimbang.",
    ready: true,
  },
  {
    key: "hr_claim",
    module: "HR",
    label: "Scan Struk Klaim Reimbursement",
    description: "Isi otomatis tanggal, nominal, keterangan, dan akun beban di Klaim HR.",
    ready: true,
  },
  {
    key: "hr_employee_id",
    module: "HR",
    label: "Scan KTP / Biodata Karyawan Baru",
    description: "Ekstrak nama & NIK dari foto KTP untuk mempercepat onboarding karyawan.",
    ready: true,
  },
  {
    key: "analisa_summary",
    module: "Analisa",
    label: "Ringkasan Eksekutif & Tanya Bisnis (AI)",
    description: "Buat ringkasan tindakan praktis dari metrik Analisa Bisnis & tanya jawab aman.",
    ready: true,
  },
];

export const GEMINI_MODEL_PRESETS = [
  {
    id: "gemini-3.5-flash-lite",
    label: "Gemini 3.5 Flash-Lite (Direkomendasikan — cepat, stabil & hemat kuota)",
  },
  {
    id: "gemini-3.6-flash",
    label: "Gemini 3.6 Flash (Stabil untuk dokumen tabel & mutasi bank)",
  },
  {
    id: "gemini-3.8-flash",
    label: "Gemini 3.8 Flash (Akurasi tinggi untuk faktur/KTP; thinking level LOW)",
  },
  {
    id: "gemini-2.5-flash-lite",
    label: "Gemini 2.5 Flash-Lite (Legacy cepat & hemat)",
  },
] as const;

export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
export const DEFAULT_AI_DAILY_LIMIT = 100;

export type AiSettingsPublic = {
  enabled: boolean;
  hasApiKey: boolean;
  maskedApiKey: string | null;
  hasEnvFallbackKey: boolean;
  model: string;
  fallbackModel: string | null;
  dailyLimit: number;
  usedToday: number;
  features: AiFeatureToggles;
};

export function sanitizeAiFeatures(raw: unknown): AiFeatureToggles {
  const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    gudang_receipt: typeof input.gudang_receipt === "boolean" ? input.gudang_receipt : DEFAULT_AI_FEATURES.gudang_receipt,
    gudang_catalog: typeof input.gudang_catalog === "boolean" ? input.gudang_catalog : DEFAULT_AI_FEATURES.gudang_catalog,
    gudang_opname: typeof input.gudang_opname === "boolean" ? input.gudang_opname : DEFAULT_AI_FEATURES.gudang_opname,
    akuntansi_expense: typeof input.akuntansi_expense === "boolean" ? input.akuntansi_expense : DEFAULT_AI_FEATURES.akuntansi_expense,
    akuntansi_bank: typeof input.akuntansi_bank === "boolean" ? input.akuntansi_bank : DEFAULT_AI_FEATURES.akuntansi_bank,
    akuntansi_journal: typeof input.akuntansi_journal === "boolean" ? input.akuntansi_journal : DEFAULT_AI_FEATURES.akuntansi_journal,
    hr_claim: typeof input.hr_claim === "boolean" ? input.hr_claim : DEFAULT_AI_FEATURES.hr_claim,
    hr_employee_id: typeof input.hr_employee_id === "boolean" ? input.hr_employee_id : DEFAULT_AI_FEATURES.hr_employee_id,
    analisa_summary: typeof input.analisa_summary === "boolean" ? input.analisa_summary : DEFAULT_AI_FEATURES.analisa_summary,
  };
}
