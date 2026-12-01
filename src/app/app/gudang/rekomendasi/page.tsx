import { withCompanyReadOnly } from "@/db/tenant";
import { listPurchaseRecommendations } from "@/server/purchasing";
import { requirePermissionPage } from "@/lib/session";
import { can } from "@/lib/permissions";
import { PageHeader } from "@/components/blocks/page-header";
import { PurchaseRecommendations } from "@/components/gudang/purchase-recommendations";

export const metadata = { title: "Rekomendasi pembelian" };
export const dynamic = "force-dynamic";

export default async function PurchaseRecommendationsPage() {
  const ctx = await requirePermissionPage("inventory.view");
  const canSeeCost = can(ctx, "inventory.cost");

  const rows = await withCompanyReadOnly(ctx.company.id, (tx) =>
    listPurchaseRecommendations(tx, ctx.company.id, { includeCost: canSeeCost }),
  );

  return (
    <div>
      <PageHeader
        eyebrow="Gudang"
        title="Rekomendasi pembelian"
        description="Produk aktif pelacak stok yang total stoknya (semua gudang) sudah mencapai atau di bawah stok minimum. Centang produk lalu buat PO draft — satu PO per pemasok utama."
      />
      <PurchaseRecommendations rows={rows} canSeeCost={canSeeCost} />
    </div>
  );
}
