"use server";

// A-26 Q8b: pecahan actions/settings.ts per topik (pola Q4) — kelompok pelanggan dan aturan harga per kelompok produk.
// Perilaku & nama aksi identik; pemanggil berpindah mekanis ke berkas ini.

import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { withCompany } from "@/db/tenant";
import { accounts, customerGroupPrices, customerGroups, customers, products } from "@/db/schema";
import { writeAudit } from "@/server/audit";
import { requirePermission } from "@/lib/session";
import { AppError, guard } from "@/lib/errors";
import { parseInput } from "@/lib/action-validation";
import { toDb } from "@/lib/money";

const groupSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().min(1).max(80),
  roundingStep: z.number().int().min(0).max(100_000),
  roundingDirection: z.enum(["down", "up", "nearest"]),
  roundCashTotal: z.boolean(),
  discountAccountId: z.string().uuid().nullish(),
  isActive: z.boolean().optional(),
});

export async function saveCustomerGroupAction(input: z.input<typeof groupSchema>) {
  return guard(async () => {
    const ctx = await requirePermission("settings.manage");
    const data = parseInput(groupSchema, input);
    const result = await withCompany(ctx.company.id, async (tx) => {
      if (data.discountAccountId) {
        const [account] = await tx
          .select({ id: accounts.id })
          .from(accounts)
          .where(and(eq(accounts.companyId, ctx.company.id), eq(accounts.id, data.discountAccountId)))
          .limit(1);
        if (!account) throw new AppError("NOT_FOUND", "Akun diskon tidak ditemukan.");
      }
      const values = {
        name: data.name,
        roundingStep: data.roundingStep,
        roundingDirection: data.roundingDirection,
        roundCashTotal: data.roundCashTotal,
        discountAccountId: data.discountAccountId ?? null,
        isActive: data.isActive ?? true,
        updatedAt: new Date(),
      };
      if (data.id) {
        const [existing] = await tx
          .select()
          .from(customerGroups)
          .where(and(eq(customerGroups.companyId, ctx.company.id), eq(customerGroups.id, data.id)))
          .limit(1);
        if (!existing) throw new AppError("NOT_FOUND", "Kelompok tidak ditemukan.");

        // MD-020: Jangan mengaktifkan kembali kelompok non-aktif jika isActive tidak dikirim
        const updateValues = {
          name: data.name,
          roundingStep: data.roundingStep,
          roundingDirection: data.roundingDirection,
          roundCashTotal: data.roundCashTotal,
          discountAccountId: data.discountAccountId !== undefined ? (data.discountAccountId ?? null) : existing.discountAccountId,
          isActive: data.isActive !== undefined ? data.isActive : existing.isActive,
          updatedAt: new Date(),
        };

        const [row] = await tx
          .update(customerGroups)
          .set(updateValues)
          .where(and(eq(customerGroups.companyId, ctx.company.id), eq(customerGroups.id, data.id)))
          .returning({ id: customerGroups.id });

        // MD-018: Audit perubahan kelompok harga
        await writeAudit(tx, {
          companyId: ctx.company.id,
          userId: ctx.user.id,
          action: "customer_group.update",
          entityType: "customer_group",
          entityId: data.id,
          before: { name: existing.name, isActive: existing.isActive },
          after: { name: updateValues.name, isActive: updateValues.isActive },
        });

        return row;
      }
      const [row] = await tx
        .insert(customerGroups)
        .values({ companyId: ctx.company.id, ...values })
        .returning({ id: customerGroups.id });

      // MD-018: Audit pembuatan kelompok harga
      await writeAudit(tx, {
        companyId: ctx.company.id,
        userId: ctx.user.id,
        action: "customer_group.create",
        entityType: "customer_group",
        entityId: row.id,
        after: { name: values.name },
      });

      return row;
    });
    revalidatePath("/app/pengaturan");
    revalidatePath("/app/pos");
    return result;
  });
}

export async function deleteCustomerGroupAction(id: string) {
  return guard(async () => {
    const ctx = await requirePermission("settings.manage");
    const groupId = parseInput(z.string().uuid(), id);
    await withCompany(ctx.company.id, async (tx) => {
      await tx
        .update(customers)
        .set({ groupId: null })
        .where(and(eq(customers.companyId, ctx.company.id), eq(customers.groupId, groupId)));
      const [row] = await tx
        .delete(customerGroups)
        .where(and(eq(customerGroups.companyId, ctx.company.id), eq(customerGroups.id, groupId)))
        .returning({ id: customerGroups.id });
      if (!row) throw new AppError("NOT_FOUND", "Kelompok tidak ditemukan.");
      await writeAudit(tx, {
        companyId: ctx.company.id,
        userId: ctx.user.id,
        action: "customer_group.delete",
        entityType: "customer_group",
        entityId: groupId,
        before: { id: groupId },
      });
    });
    revalidatePath("/app/pengaturan");
    revalidatePath("/app/pos");
    return { id: groupId };
  });
}


const groupPriceSchema = z.object({
  groupId: z.string().uuid(),
  productId: z.string().uuid(),
  ruleType: z.enum(["normal", "percent", "fixed", "cost_markup_percent", "cost_markup_fixed"]),
  value: z.union([z.string(), z.number()]).optional(),
});

/** Set or clear the price rule for one product inside a group. */
export async function saveGroupProductPriceAction(input: z.input<typeof groupPriceSchema>) {
  return guard(async () => {
    const ctx = await requirePermission("settings.manage");
    const data = parseInput(groupPriceSchema, input);

    const result = await withCompany(ctx.company.id, async (tx) => {
      const [group] = await tx
        .select({ id: customerGroups.id })
        .from(customerGroups)
        .where(and(eq(customerGroups.companyId, ctx.company.id), eq(customerGroups.id, data.groupId)))
        .limit(1);
      if (!group) throw new AppError("NOT_FOUND", "Kelompok tidak ditemukan.");

      // Snapshot POS desktop memakai updatedAt kelompok sebagai penanda
      // delta bagi seluruh aturan harga di kelompok ini, termasuk saat
      // aturan produk dihapus atau dinormalkan.
      await tx
        .update(customerGroups)
        .set({ updatedAt: new Date() })
        .where(and(eq(customerGroups.companyId, ctx.company.id), eq(customerGroups.id, data.groupId)));

      const [product] = await tx
        .select({ id: products.id })
        .from(products)
        .where(and(eq(products.companyId, ctx.company.id), eq(products.id, data.productId)))
        .limit(1);
      if (!product) throw new AppError("NOT_FOUND", "Produk tidak ditemukan.");

      if (data.ruleType === "normal") {
        await tx
          .delete(customerGroupPrices)
          .where(
            and(
              eq(customerGroupPrices.companyId, ctx.company.id),
              eq(customerGroupPrices.groupId, data.groupId),
              eq(customerGroupPrices.productId, data.productId),
            ),
          );
        return { ruleType: "normal" as const };
      }

      const value = Number(data.value);
      if (!Number.isFinite(value) || value < 0) {
        throw new AppError("VALIDATION", "Nilai harga/diskon tidak boleh negatif.");
      }
      if (data.ruleType === "percent" && value > 100) {
        throw new AppError("VALIDATION", "Diskon persen maksimal 100%.");
      }

      await tx
        .insert(customerGroupPrices)
        .values({
          companyId: ctx.company.id,
          groupId: data.groupId,
          productId: data.productId,
          ruleType: data.ruleType,
          value: toDb(value),
        })
        .onConflictDoUpdate({
          target: [customerGroupPrices.companyId, customerGroupPrices.groupId, customerGroupPrices.productId],
          set: { ruleType: data.ruleType, value: toDb(value), updatedAt: new Date() },
        });

      await writeAudit(tx, {
        companyId: ctx.company.id,
        userId: ctx.user.id,
        action: "customer_group.price",
        entityType: "customer_group_price",
        entityId: data.productId,
        after: { groupId: data.groupId, productId: data.productId, ruleType: data.ruleType, value: toDb(value) },
      });
      return { ruleType: data.ruleType, value };
    });

    revalidatePath("/app/pengaturan");
    revalidatePath("/app/pos");
    return result;
  });
}


/** Remove every product rule for a group (keeps the group itself). */
export async function clearGroupProductPricesAction(groupId: string) {
  return guard(async () => {
    const ctx = await requirePermission("settings.manage");
    const id = parseInput(z.string().uuid(), groupId);
    await withCompany(ctx.company.id, async (tx) => {
      await tx
        .delete(customerGroupPrices)
        .where(
          and(
            eq(customerGroupPrices.companyId, ctx.company.id),
            eq(customerGroupPrices.groupId, id),
          ),
        );
      await tx
        .update(customerGroups)
        .set({ updatedAt: new Date() })
        .where(and(eq(customerGroups.companyId, ctx.company.id), eq(customerGroups.id, id)));
    });
    revalidatePath("/app/pengaturan");
    revalidatePath("/app/pos");
    return { id };
  });
}

const bulkGroupPriceSchema = z.object({
  groupId: z.string().uuid(),
  ruleType: z.enum(["normal", "percent", "fixed", "cost_markup_percent", "cost_markup_fixed"]),
  value: z.union([z.string(), z.number()]).optional(),
  targetMode: z.enum(["products", "categories"]),
  productIds: z.array(z.string().uuid()).optional(),
  categoryIds: z.array(z.string().uuid()).optional(),
});

/**
 * Terapkan aturan harga kelompok secara massal ke daftar produk terpilih
 * atau langsung ke seluruh produk aktif dalam kategori yang dipilih.
 */
export async function bulkApplyGroupPricesAction(input: z.input<typeof bulkGroupPriceSchema>) {
  return guard(async () => {
    const ctx = await requirePermission("settings.manage");
    const data = parseInput(bulkGroupPriceSchema, input);

    let numericValue = 0;
    if (data.ruleType !== "normal") {
      numericValue = Number(data.value);
      if (!Number.isFinite(numericValue) || numericValue < 0) {
        throw new AppError("VALIDATION", "Nilai harga/diskon tidak boleh negatif.");
      }
      if (data.ruleType === "percent" && numericValue > 100) {
        throw new AppError("VALIDATION", "Diskon persen maksimal 100%.");
      }
    }

    const result = await withCompany(ctx.company.id, async (tx) => {
      const [group] = await tx
        .select({ id: customerGroups.id })
        .from(customerGroups)
        .where(and(eq(customerGroups.companyId, ctx.company.id), eq(customerGroups.id, data.groupId)))
        .limit(1);
      if (!group) throw new AppError("NOT_FOUND", "Kelompok tidak ditemukan.");

      let targetProductIds: string[] = [];
      if (data.targetMode === "products") {
        const ids = [...new Set(data.productIds ?? [])];
        if (ids.length === 0) {
          throw new AppError("VALIDATION", "Pilih minimal satu produk terlebih dahulu.");
        }
        const matched = await tx
          .select({ id: products.id })
          .from(products)
          .where(and(eq(products.companyId, ctx.company.id), eq(products.isActive, true), inArray(products.id, ids)));
        targetProductIds = matched.map((row) => row.id);
      } else {
        const catIds = [...new Set(data.categoryIds ?? [])];
        if (catIds.length === 0) {
          throw new AppError("VALIDATION", "Pilih minimal satu kategori terlebih dahulu.");
        }
        const matched = await tx
          .select({ id: products.id })
          .from(products)
          .where(
            and(
              eq(products.companyId, ctx.company.id),
              eq(products.isActive, true),
              inArray(products.categoryId, catIds),
            ),
          );
        targetProductIds = matched.map((row) => row.id);
      }

      if (targetProductIds.length === 0) {
        throw new AppError("VALIDATION", "Tidak ada produk aktif pada pilihan tersebut.");
      }

      const CHUNK_SIZE = 500;
      const now = new Date();
      if (data.ruleType === "normal") {
        for (let i = 0; i < targetProductIds.length; i += CHUNK_SIZE) {
          const slice = targetProductIds.slice(i, i + CHUNK_SIZE);
          await tx
            .delete(customerGroupPrices)
            .where(
              and(
                eq(customerGroupPrices.companyId, ctx.company.id),
                eq(customerGroupPrices.groupId, data.groupId),
                inArray(customerGroupPrices.productId, slice),
              ),
            );
        }
      } else {
        const storedValue = toDb(numericValue);
        for (let i = 0; i < targetProductIds.length; i += CHUNK_SIZE) {
          const slice = targetProductIds.slice(i, i + CHUNK_SIZE);
          await tx
            .insert(customerGroupPrices)
            .values(
              slice.map((productId) => ({
                companyId: ctx.company.id,
                groupId: data.groupId,
                productId,
                ruleType: data.ruleType,
                value: storedValue,
              })),
            )
            .onConflictDoUpdate({
              target: [customerGroupPrices.companyId, customerGroupPrices.groupId, customerGroupPrices.productId],
              set: { ruleType: data.ruleType, value: storedValue, updatedAt: now },
            });
        }
      }

      await tx
        .update(customerGroups)
        .set({ updatedAt: now })
        .where(and(eq(customerGroups.companyId, ctx.company.id), eq(customerGroups.id, data.groupId)));

      await writeAudit(tx, {
        companyId: ctx.company.id,
        userId: ctx.user.id,
        action: "customer_group.bulk_price",
        entityType: "customer_group",
        entityId: data.groupId,
        after: {
          targetMode: data.targetMode,
          ruleType: data.ruleType,
          value: data.ruleType === "normal" ? "0" : toDb(numericValue),
          updatedCount: targetProductIds.length,
        },
      });

      return { updated: targetProductIds.length };
    });

    revalidatePath("/app/pengaturan");
    revalidatePath("/app/pos");
    return result;
  });
}
