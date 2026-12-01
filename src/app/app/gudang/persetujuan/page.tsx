import { withCompanyReadOnly } from "@/db/tenant";
import { requirePermissionPage } from "@/lib/session";
import { can } from "@/lib/permissions";
import { formatIDR } from "@/lib/money";
import { formatDate } from "@/lib/format";
import { PageHeader } from "@/components/blocks/page-header";
import {
  ApprovalInbox,
  APPROVAL_KIND_LABELS,
  type ApprovalItem,
} from "@/components/blocks/approval-inbox";
import { EmptyState } from "@/components/blocks/empty-state";
import { listWarehouseApprovalInbox } from "@/server/inventory";

export const metadata = { title: "Persetujuan gudang" };
export const dynamic = "force-dynamic";

function ageLabel(days: number): string {
  if (days === 0) return "hari ini";
  if (days === 1) return "kemarin";
  return `${days} hari lalu`;
}

/**
 * Batch 1 Gudang (F-38): satu kotak masuk untuk penyesuaian stok
 * pending, opname pending, dan Purchase Request submitted. Halaman ini
 * hanya MEMBACA antrean; keputusan dijalankan aksi domain yang sudah
 * ada lewat ApprovalInbox (termasuk maker ≠ checker).
 */
export default async function WarehouseApprovalPage() {
  const ctx = await requirePermissionPage("inventory.manage");
  const manageable = can(ctx, "inventory.manage");

  const queue = await withCompanyReadOnly(ctx.company.id, (tx) =>
    listWarehouseApprovalInbox(tx, ctx.company.id),
  );

  const items: ApprovalItem[] = queue.map((row) => ({
    id: row.id,
    kind: row.kind,
    requester: row.requesterName ?? "—",
    summary: `${row.number} · ${formatDate(row.date)} · ${
      row.scopeName ?? "Tanpa gudang/departemen"
    } · ${APPROVAL_KIND_LABELS[row.kind]}${
      row.exceptionCount > 0
        ? ` · ${row.exceptionCount} movement selama hitung`
        : ""
    }`,
    amount: formatIDR(row.amount),
    ageLabel: ageLabel(row.ageDays),
    href:
      row.kind === "purchase_request"
        ? `/app/gudang/purchase-request/${row.id}`
        : row.kind === "purchase_order"
          ? `/app/gudang/pembelian/${row.id}`
          : `/app/gudang/dokumen/${row.id}`,
  }));

  return (
    <div>
      <PageHeader
        eyebrow="Gudang"
        title="Persetujuan gudang"
        description="Penyesuaian stok, opname, permintaan pembelian, dan pesanan pembelian di atas ambang yang menunggu keputusan. Pembuat dokumen tidak dapat menyetujui dokumennya sendiri."
      />

      {manageable ? (
        <ApprovalInbox
          items={items}
          title="Menunggu keputusan gudang"
          emptyTitle="Tidak ada persetujuan gudang"
          emptyDescription="Dokumen penyesuaian, opname, permintaan pembelian, atau PO di atas ambang yang menunggu keputusan akan tampil di sini."
        />
      ) : (
        <section className="overflow-hidden rounded-lg border border-border bg-card">
          <div className="p-3">
            <EmptyState
              size="compact"
              title="Izin kelola gudang diperlukan"
              description="Peran Anda dapat melihat modul gudang, tetapi keputusan persetujuan memerlukan izin mengelola gudang."
            />
          </div>
        </section>
      )}
    </div>
  );
}
