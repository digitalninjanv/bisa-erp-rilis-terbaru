"use server";

// A-26 Q8b: pecahan actions/settings.ts per topik (pola Q4) — alasan penyesuaian stok dan siklus opname.
// Perilaku & nama aksi identik; pemanggil berpindah mekanis ke berkas ini.

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { withCompany } from "@/db/tenant";
import { categories, companySettings, warehouses } from "@/db/schema";
import { writeAudit } from "@/server/audit";
import { requirePermission } from "@/lib/session";
import { AppError, guard } from "@/lib/errors";
import { parseInput } from "@/lib/action-validation";
import { sanitizeAdjustmentReasons } from "@/lib/adjustment-reasons";
import { sanitizeOpnameCycleConfig, type OpnameCycleConfig } from "@/lib/opname-cycle";
import { d, toDb } from "@/lib/money";
import { getCompanySettingsRow } from "@/server/settings";

const adjustmentReasonsSchema = z.object({
  reasons: z.unknown(),
});

/**
 * A-24 T3 (pola G4): daftar alasan penyesuaian stok per perusahaan.
 * Sanitasi lib memiliki aturan bentuknya (label bersih, tanpa
 * duplikat, ≤30); daftar yang tidak menyisakan satu pun label sah
 * ditolak — mengosongkan daftar berarti kembali ke bawaan, dan itu
 * dilakukan dengan menyimpan daftar bawaan secara eksplisit dari
 * editor, bukan dengan daftar kosong.
 */
export async function saveAdjustmentReasonsAction(
  input: z.input<typeof adjustmentReasonsSchema>,
) {
  return guard(async () => {
    const ctx = await requirePermission("settings.manage");
    const data = parseInput(adjustmentReasonsSchema, input);
    const stored = sanitizeAdjustmentReasons(data.reasons);
    if (!stored) {
      throw new AppError(
        "VALIDATION",
        "Daftar alasan penyesuaian harus berisi minimal satu label yang sah.",
      );
    }
    await withCompany(ctx.company.id, async (tx) => {
      await tx
        .update(companySettings)
        .set({ adjustmentReasons: stored, updatedAt: new Date() })
        .where(eq(companySettings.companyId, ctx.company.id));
      await writeAudit(tx, {
        companyId: ctx.company.id,
        userId: ctx.user.id,
        action: "settings.adjustment_reasons.update",
        entityType: "company_settings",
        entityId: ctx.company.id,
        after: { adjustmentReasons: stored },
      });
    });
    revalidatePath("/app/pengaturan");
    revalidatePath("/app/gudang/penyesuaian");
    return { ok: true };
  });
}


const opnameCycleSchema = z.object({
  config: z.unknown(),
});

/**
 * A-24 T3 (pola G3): frekuensi hitung opname per gudang/kategori
 * untuk pengingat jatuh tempo. Sanitasi lib membuang nilai tidak
 * sah; kunci yang menunjuk gudang/kategori perusahaan lain dibuang
 * di sini. Konfigurasi kosong disimpan sebagai null (pengingat mati).
 */
export async function saveOpnameCycleAction(input: z.input<typeof opnameCycleSchema>) {
  return guard(async () => {
    const ctx = await requirePermission("settings.manage");
    const data = parseInput(opnameCycleSchema, input);
    const sanitized = sanitizeOpnameCycleConfig(data.config);
    const stored = await withCompany(ctx.company.id, async (tx) => {
      const [warehouseRows, categoryRows] = await Promise.all([
        tx.select({ id: warehouses.id }).from(warehouses).where(eq(warehouses.companyId, ctx.company.id)),
        tx.select({ id: categories.id }).from(categories).where(eq(categories.companyId, ctx.company.id)),
      ]);
      const warehouseIds = new Set(warehouseRows.map((row) => row.id));
      const categoryIds = new Set(categoryRows.map((row) => row.id));
      const filtered: OpnameCycleConfig = {
        warehouseDays: Object.fromEntries(
          Object.entries(sanitized.warehouseDays).filter(([id]) => warehouseIds.has(id)),
        ),
        categoryDays: Object.fromEntries(
          Object.entries(sanitized.categoryDays).filter(([id]) => categoryIds.has(id)),
        ),
      };
      const value: OpnameCycleConfig | null =
        Object.keys(filtered.warehouseDays).length + Object.keys(filtered.categoryDays).length > 0
          ? filtered
          : null;
      await tx
        .update(companySettings)
        .set({ opnameCycle: value, updatedAt: new Date() })
        .where(eq(companySettings.companyId, ctx.company.id));
      await writeAudit(tx, {
        companyId: ctx.company.id,
        userId: ctx.user.id,
        action: "settings.opname_cycle.update",
        entityType: "company_settings",
        entityId: ctx.company.id,
        after: { opnameCycle: value },
      });
      return value;
    });
    revalidatePath("/app/pengaturan");
    revalidatePath("/app/gudang");
    return { ok: true, config: stored };
  });
}

const opnameApprovalThresholdSchema = z.object({
  threshold: z
    .union([z.string(), z.number()])
    .nullable()
    .optional()
    .refine(
      (value) => {
        if (value === undefined || value === null || value === "") return true;
        try {
          const amount = d(value);
          return amount.isFinite() && amount.gte(0);
        } catch {
          return false;
        }
      },
      { message: "Ambang persetujuan opname harus berupa nominal 0 atau lebih." },
    ),
});

/**
 * Batch 1 Gudang (F-02): ambang nilai opname yang wajib disetujui
 * pengguna lain. Kosong = approval mati; angka = opname dengan total
 * selisih absolut MELEBIHI angka itu disimpan pending.
 */
const poApprovalThresholdSchema = z.object({
  threshold: z
    .union([z.string(), z.number()])
    .nullable()
    .optional()
    .refine(
      (value) => {
        if (value === undefined || value === null || value === "") return true;
        try {
          const amount = d(value);
          return amount.isFinite() && amount.gte(0);
        } catch {
          return false;
        }
      },
      { message: "Ambang persetujuan PO harus berupa nominal 0 atau lebih." },
    ),
});

/**
 * GUD-04: ambang nilai PO yang wajib disetujui pengguna lain sebelum
 * dikirim. Kosong = approval mati; angka = PO di atas angka itu
 * menunggu persetujuan. Bawaan kosong agar alur lama tidak terkunci.
 */
export async function savePoApprovalThresholdAction(
  input: z.input<typeof poApprovalThresholdSchema>,
) {
  return guard(async () => {
    const ctx = await requirePermission("settings.manage");
    const data = parseInput(poApprovalThresholdSchema, input);
    const value =
      data.threshold === undefined || data.threshold === null || data.threshold === ""
        ? null
        : toDb(data.threshold);
    await withCompany(ctx.company.id, async (tx) => {
      const settings = await getCompanySettingsRow(tx, ctx.company.id);
      if (!settings) {
        throw new AppError("NOT_FOUND", "Pengaturan perusahaan belum dibuat.");
      }
      await tx
        .update(companySettings)
        .set({ poApprovalThreshold: value, updatedAt: new Date() })
        .where(eq(companySettings.companyId, ctx.company.id));
      await writeAudit(tx, {
        companyId: ctx.company.id,
        userId: ctx.user.id,
        action: "settings.po_approval_threshold.update",
        entityType: "company_settings",
        entityId: ctx.company.id,
        after: { poApprovalThreshold: value },
      });
    });
    revalidatePath("/app/pengaturan");
    revalidatePath("/app/gudang/pembelian");
    revalidatePath("/app/gudang/persetujuan");
    return { ok: true, threshold: value };
  });
}

export async function saveOpnameApprovalThresholdAction(
  input: z.input<typeof opnameApprovalThresholdSchema>,
) {
  return guard(async () => {
    const ctx = await requirePermission("settings.manage");
    const data = parseInput(opnameApprovalThresholdSchema, input);
    const value =
      data.threshold === undefined || data.threshold === null || data.threshold === ""
        ? null
        : toDb(data.threshold);
    await withCompany(ctx.company.id, async (tx) => {
      const settings = await getCompanySettingsRow(tx, ctx.company.id);
      if (!settings) {
        throw new AppError("NOT_FOUND", "Pengaturan perusahaan belum dibuat.");
      }
      await tx
        .update(companySettings)
        .set({ opnameApprovalThreshold: value, updatedAt: new Date() })
        .where(eq(companySettings.companyId, ctx.company.id));
      await writeAudit(tx, {
        companyId: ctx.company.id,
        userId: ctx.user.id,
        action: "settings.opname_approval_threshold.update",
        entityType: "company_settings",
        entityId: ctx.company.id,
        after: { opnameApprovalThreshold: value },
      });
    });
    revalidatePath("/app/pengaturan");
    revalidatePath("/app/gudang/opname");
    revalidatePath("/app/gudang/persetujuan");
    return { ok: true, threshold: value };
  });
}
