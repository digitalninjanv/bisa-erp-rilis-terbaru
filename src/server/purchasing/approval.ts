/**
 * GUD-04: approval maker-checker pesanan pembelian.
 *
 * Ambang bersifat opsional (null = alur lama). Bila terisi, PO dengan
 * total MELEBIHI ambang wajib disetujui pengguna lain sebelum dikirim.
 * Berkas ini sengaja terpisah dari server/purchasing.ts agar ratchet
 * ukuran berkas tetap terjaga.
 */
import { and, eq } from "drizzle-orm";
import type { Tx } from "@/db";
import { purchaseOrders } from "@/db/schema";
import { AppError } from "@/lib/errors";
import { d } from "@/lib/money";
import { writeAudit } from "@/server/audit";
import { getCompanySettingsRow } from "@/server/settings";

type PurchaseOrderRow = typeof purchaseOrders.$inferSelect;

async function lockOrder(tx: Tx, companyId: string, orderId: string): Promise<PurchaseOrderRow> {
  const [order] = await tx
    .select()
    .from(purchaseOrders)
    .where(and(eq(purchaseOrders.companyId, companyId), eq(purchaseOrders.id, orderId)))
    .limit(1)
    .for("update");
  if (!order) throw new AppError("NOT_FOUND", "Pesanan pembelian tidak ditemukan.");
  return order;
}

export async function purchaseOrderApprovalThreshold(
  tx: Tx,
  companyId: string,
): Promise<ReturnType<typeof d> | null> {
  const settings = await getCompanySettingsRow(tx, companyId);
  return settings?.poApprovalThreshold != null ? d(settings.poApprovalThreshold) : null;
}

export function isPurchaseOrderApprovalRequired(
  total: string | number,
  threshold: ReturnType<typeof d> | null,
): boolean {
  return threshold !== null && d(total).gt(threshold);
}

export async function approvePurchaseOrder(
  tx: Tx,
  input: { companyId: string; userId: string; userRole?: string | null; orderId: string },
) {
  const order = await lockOrder(tx, input.companyId, input.orderId);
  if (order.status !== "draft") {
    throw new AppError(
      "INVALID_STATE",
      `Pesanan pembelian ${order.number} tidak berstatus draft dan tidak dapat disetujui.`,
    );
  }
  const threshold = await purchaseOrderApprovalThreshold(tx, input.companyId);
  if (!isPurchaseOrderApprovalRequired(order.total, threshold)) {
    throw new AppError(
      "VALIDATION",
      `Pesanan pembelian ${order.number} tidak melewati ambang approval, sehingga tidak memerlukan persetujuan.`,
    );
  }
  if (order.approvedBy) {
    throw new AppError("INVALID_STATE", `Pesanan pembelian ${order.number} sudah disetujui.`);
  }
  const canSelfApprove = input.userRole === "owner" || input.userRole === "admin";
  if (order.createdBy === input.userId && !canSelfApprove) {
    throw new AppError(
      "FORBIDDEN",
      "Pembuat pesanan pembelian tidak dapat menyetujui PO-nya sendiri. Minta pengguna lain dengan izin mengelola gudang untuk memeriksa dan menyetujuinya.",
    );
  }
  await tx
    .update(purchaseOrders)
    .set({ approvedBy: input.userId, approvedAt: new Date(), approvalNote: null })
    .where(and(eq(purchaseOrders.companyId, input.companyId), eq(purchaseOrders.id, order.id)));
  await writeAudit(tx, {
    companyId: input.companyId,
    userId: input.userId,
    action: "purchase_order.approve",
    entityType: "purchase_order",
    entityId: order.id,
    after: { number: order.number, total: order.total },
  });
  return { id: order.id, number: order.number };
}

export async function rejectPurchaseOrder(
  tx: Tx,
  input: { companyId: string; userId: string; orderId: string; reason: string },
) {
  const order = await lockOrder(tx, input.companyId, input.orderId);
  if (order.status !== "draft") {
    throw new AppError(
      "INVALID_STATE",
      `Pesanan pembelian ${order.number} tidak berstatus draft dan tidak dapat ditolak.`,
    );
  }
  const threshold = await purchaseOrderApprovalThreshold(tx, input.companyId);
  if (!isPurchaseOrderApprovalRequired(order.total, threshold)) {
    throw new AppError(
      "VALIDATION",
      `Pesanan pembelian ${order.number} tidak melewati ambang approval; gunakan Batalkan PO bila memang tidak dilanjutkan.`,
    );
  }
  if (order.createdBy === input.userId) {
    throw new AppError(
      "FORBIDDEN",
      "Pembuat pesanan pembelian tidak dapat menolak PO-nya sendiri melalui antrean approval. Gunakan Batalkan PO.",
    );
  }
  const reason = input.reason.trim();
  if (reason.length < 3) {
    throw new AppError("VALIDATION", "Alasan penolakan PO wajib diisi (minimal 3 karakter).");
  }
  await tx
    .update(purchaseOrders)
    .set({ status: "cancelled", approvalNote: reason })
    .where(and(eq(purchaseOrders.companyId, input.companyId), eq(purchaseOrders.id, order.id)));
  await writeAudit(tx, {
    companyId: input.companyId,
    userId: input.userId,
    action: "purchase_order.reject",
    entityType: "purchase_order",
    entityId: order.id,
    after: { number: order.number, reason },
  });
  return { id: order.id, number: order.number };
}
