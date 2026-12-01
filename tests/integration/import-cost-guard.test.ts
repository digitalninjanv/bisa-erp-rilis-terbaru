import { describe, expect, it } from "vitest";
import { products, warehouses } from "@/db/schema";
import { applyStockMovement } from "@/server/inventory";
import { importStockRowError } from "@/server/actions/import/apply-imported-stock";
import { mapProductRow, suggestMapping } from "@/lib/import-parse";
import { rollbackTransaction } from "../helpers/rollback-transaction";

const ORG_ID = "01900000-0000-7000-8000-000000000001";
const USER_ID = "01900000-0000-7000-8000-000000000010";

const HEADERS = ["Kode Barang", "Nama Barang", "Kuantitas Saldo Awal"];

describe("guard biaya impor stok", () => {
  it("mode setel penurunan tanpa kolom biaya memakai biaya buku, bukan error", async () => {
    const result = await rollbackTransaction(ORG_ID, async (tx) => {
      const suffix = crypto.randomUUID().slice(0, 8).toUpperCase();
      const [warehouse] = await tx
        .insert(warehouses)
        .values({ companyId: ORG_ID, code: `CG-${suffix}`, name: `Gudang Cost ${suffix}` })
        .returning({ id: warehouses.id });
      const [product] = await tx
        .insert(products)
        .values({
          companyId: ORG_ID,
          sku: `COST-${suffix}`,
          name: "Produk Biaya Buku",
          costPrice: "10000",
          salePrice: "12000",
          trackStock: true,
        })
        .returning({ id: products.id, trackStock: products.trackStock });
      await applyStockMovement(tx, {
        companyId: ORG_ID,
        warehouseId: warehouse.id,
        productId: product.id,
        delta: "10",
        unitCost: "10000",
        movementType: "opening",
        referenceType: "test",
        referenceId: product.id,
        userId: USER_ID,
      });
      const mapping = suggestMapping(HEADERS);
      const mapped = mapProductRow(
        { "Kode Barang": `COST-${suffix}`, "Nama Barang": "Produk Biaya Buku", "Kuantitas Saldo Awal": "5" },
        mapping,
        "F",
      ).value!;
      const error = await importStockRowError(tx, {
        companyId: ORG_ID,
        warehouseId: warehouse.id,
        existing: {
          id: product.id,
          trackStock: true,
          trackBatch: false,
          trackSerial: false,
        },
        value: mapped,
        importStock: true,
        mode: "set",
      });
      return error;
    });
    expect(result).toBeNull();
  });

  it("produk non-persediaan qty 0 mode setel bukan perubahan stok", async () => {
    const result = await rollbackTransaction(ORG_ID, async (tx) => {
      const suffix = crypto.randomUUID().slice(0, 8).toUpperCase();
      const [warehouse] = await tx
        .insert(warehouses)
        .values({ companyId: ORG_ID, code: `NG-${suffix}`, name: `Gudang Non ${suffix}` })
        .returning({ id: warehouses.id });
      const [product] = await tx
        .insert(products)
        .values({
          companyId: ORG_ID,
          sku: `NON-${suffix}`,
          name: "Jasa Uji",
          salePrice: "1000",
          trackStock: false,
        })
        .returning({ id: products.id });
      const mapping = suggestMapping(HEADERS);
      const mapped = mapProductRow(
        { "Kode Barang": `NON-${suffix}`, "Nama Barang": "Jasa Uji", "Kuantitas Saldo Awal": "0" },
        mapping,
        "F",
      ).value!;
      return importStockRowError(tx, {
        companyId: ORG_ID,
        warehouseId: warehouse.id,
        existing: {
          id: product.id,
          trackStock: false,
          trackBatch: false,
          trackSerial: false,
        },
        value: mapped,
        importStock: true,
        mode: "set",
      });
    });
    expect(result).toBeNull();
  });
});
