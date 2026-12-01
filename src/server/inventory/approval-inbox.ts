// Batch 1 Gudang (F-38): agregasi inbox persetujuan gudang.
// Hanya MEMBACA antrean dari domain yang sudah ada; keputusan tetap
// dijalankan aksi/domain masing-masing (tidak ada logika duplikat).

import { and, desc, eq, inArray, isNull, gt } from "drizzle-orm";
import type { Tx } from "@/db";
import {
  departments,
  employees,
  purchaseOrders,
  purchaseRequests,
  stockDocuments,
  suppliers,
  user,
  warehouses,
} from "@/db/schema";
import { getCompanySettingsRow } from "@/server/settings";
import { d } from "@/lib/money";

export type WarehouseApprovalKind =
  | "stock_adjustment"
  | "opname"
  | "purchase_request"
  | "purchase_order";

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
  const settings = await getCompanySettingsRow(tx, companyId);
  const poThreshold =
    settings?.poApprovalThreshold != null ? d(settings.poApprovalThreshold) : null;
  const [stockRows, requestRows, orderRows] = await Promise.all([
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
    poThreshold === null
      ? Promise.resolve([])
      : tx
          .select({
            id: purchaseOrders.id,
            number: purchaseOrders.number,
            date: purchaseOrders.date,
            total: purchaseOrders.total,
            createdAt: purchaseOrders.createdAt,
            supplierName: suppliers.name,
            creatorName: user.name,
          })
          .from(purchaseOrders)
          .leftJoin(suppliers, eq(purchaseOrders.supplierId, suppliers.id))
          .leftJoin(user, eq(purchaseOrders.createdBy, user.id))
          .where(
            and(
              eq(purchaseOrders.companyId, companyId),
              eq(purchaseOrders.status, "draft"),
              isNull(purchaseOrders.approvedBy),
              gt(purchaseOrders.total, poThreshold.toFixed(4)),
            ),
          )
          .orderBy(desc(purchaseOrders.createdAt)),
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
    ...orderRows.map((row) => ({
      id: row.id,
      kind: "purchase_order" as const,
      documentType: "purchase_order",
      number: row.number,
      date: row.date,
      scopeName: row.supplierName,
      amount: row.total,
      requesterName: row.creatorName,
      ageDays: ageInDays(row.createdAt),
      createdAt: row.createdAt,
      exceptionCount: 0,
    })),
  ];

  return items.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}
