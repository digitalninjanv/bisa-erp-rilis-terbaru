// Batch 1 Gudang (F-38): agregasi inbox persetujuan gudang.
// Hanya MEMBACA antrean dari domain yang sudah ada; keputusan tetap
// dijalankan aksi/domain masing-masing (tidak ada logika duplikat).

import { and, desc, eq, inArray } from "drizzle-orm";
import type { Tx } from "@/db";
import {
  departments,
  employees,
  purchaseRequests,
  stockDocuments,
  user,
  warehouses,
} from "@/db/schema";

export type WarehouseApprovalKind = "stock_adjustment" | "opname" | "purchase_request";

export type WarehouseApprovalItem = {
  id: string;
  kind: WarehouseApprovalKind;
  /** Jenis dokumen asli (adjustment/damaged/… atau opname). */
  documentType: string;
  number: string;
  date: string;
  /** Gudang untuk dokumen stok; departemen untuk PR. */
  scopeName: string | null;
  amount: string;
  requesterName: string | null;
  ageDays: number;
  createdAt: Date;
  /** Jumlah movement yang terjadi selama hitung (opname). */
  exceptionCount: number;
};

const ADJUSTMENT_TYPES = [
  "adjustment",
  "damaged",
  "expired",
  "lost",
  "quarantine",
  "purchase_return",
];

function ageInDays(createdAt: Date): number {
  return Math.max(0, Math.floor((Date.now() - createdAt.getTime()) / 86_400_000));
}

/**
 * Satu antrean untuk tiga jenis persetujuan gudang:
 * - penyesuaian stok pending (maker-checker D-17),
 * - opname pending (Batch 1 F-02),
 * - Purchase Request submitted (maker-checker PR).
 */
export async function listWarehouseApprovalInbox(
  tx: Tx,
  companyId: string,
): Promise<WarehouseApprovalItem[]> {
  const [stockRows, requestRows] = await Promise.all([
    tx
      .select({
        id: stockDocuments.id,
        type: stockDocuments.type,
        number: stockDocuments.number,
        date: stockDocuments.date,
        total: stockDocuments.total,
        countExceptions: stockDocuments.countExceptions,
        createdAt: stockDocuments.createdAt,
        warehouseName: warehouses.name,
        requesterName: user.name,
      })
      .from(stockDocuments)
      .leftJoin(warehouses, eq(stockDocuments.warehouseId, warehouses.id))
      .leftJoin(user, eq(stockDocuments.createdBy, user.id))
      .where(
        and(
          eq(stockDocuments.companyId, companyId),
          eq(stockDocuments.status, "pending"),
          inArray(stockDocuments.type, [...ADJUSTMENT_TYPES, "opname"]),
        ),
      )
      .orderBy(desc(stockDocuments.createdAt)),
    tx
      .select({
        id: purchaseRequests.id,
        number: purchaseRequests.number,
        date: purchaseRequests.date,
        total: purchaseRequests.totalEstimate,
        createdAt: purchaseRequests.createdAt,
        departmentName: departments.name,
        employeeName: employees.name,
        creatorName: user.name,
      })
      .from(purchaseRequests)
      .leftJoin(departments, eq(purchaseRequests.departmentId, departments.id))
      .leftJoin(employees, eq(purchaseRequests.requesterEmployeeId, employees.id))
      .leftJoin(user, eq(purchaseRequests.createdBy, user.id))
      .where(
        and(
          eq(purchaseRequests.companyId, companyId),
          eq(purchaseRequests.status, "submitted"),
        ),
      )
      .orderBy(desc(purchaseRequests.createdAt)),
  ]);

  const items: WarehouseApprovalItem[] = [
    ...stockRows.map((row) => ({
      id: row.id,
      kind: row.type === "opname" ? ("opname" as const) : ("stock_adjustment" as const),
      documentType: row.type,
      number: row.number,
      date: row.date,
      scopeName: row.warehouseName,
      amount: row.total,
      requesterName: row.requesterName,
      ageDays: ageInDays(row.createdAt),
      createdAt: row.createdAt,
      exceptionCount: row.countExceptions?.length ?? 0,
    })),
    ...requestRows.map((row) => ({
      id: row.id,
      kind: "purchase_request" as const,
      documentType: "purchase_request",
      number: row.number,
      date: row.date,
      scopeName: row.departmentName,
      amount: row.total,
      requesterName: row.creatorName ?? row.employeeName,
      ageDays: ageInDays(row.createdAt),
      createdAt: row.createdAt,
      exceptionCount: 0,
    })),
  ];

  return items.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}
