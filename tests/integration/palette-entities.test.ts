import { describe, expect, it } from "vitest";
import { customers, suppliers } from "@/db/schema";
import { searchPaletteEntities } from "@/server/palette";
import { rollbackTransaction } from "../helpers/rollback-transaction";

const ORG_ID = "01900000-0000-7000-8000-000000000001";
const suffix = crypto.randomUUID().replaceAll("-", "").slice(0, 6).toUpperCase();
const NAME = `Palet Uji ${suffix}`;

describe("palet perintah — pencarian pihak", () => {
  it("menemukan pelanggan dan pemasok berdasarkan nama/kode/telepon", async () => {
    const result = await rollbackTransaction(ORG_ID, async (tx) => {
      await tx.insert(customers).values({
        companyId: ORG_ID,
        code: `PLT-C-${suffix}`,
        name: NAME,
        phone: "081200001111",
      });
      await tx.insert(suppliers).values({
        companyId: ORG_ID,
        code: `PLT-S-${suffix}`,
        name: NAME,
        phone: "081200002222",
      });
      return searchPaletteEntities(tx, ORG_ID, NAME, {
        products: false,
        sales: false,
        documents: false,
        customers: true,
        suppliers: true,
      });
    });

    expect(result.customers).toHaveLength(1);
    expect(result.suppliers).toHaveLength(1);
    expect(result.customers[0]).toMatchObject({
      label: NAME,
      href: expect.stringMatching(/^\/app\/gudang\/pelanggan\//),
    });
    expect(result.customers[0].sub).toContain("081200001111");
    expect(result.suppliers[0]).toMatchObject({
      label: NAME,
      href: expect.stringMatching(/^\/app\/gudang\/pemasok\//),
    });
    // Grup di luar cakupan tidak pernah dikueri.
    expect(result.products).toEqual([]);
    expect(result.sales).toEqual([]);
    expect(result.documents).toEqual([]);
  });

  it("cakupan mati tidak membocorkan pihak", async () => {
    const result = await rollbackTransaction(ORG_ID, (tx) =>
      searchPaletteEntities(tx, ORG_ID, "apa-saja", {
        products: false,
        sales: false,
        documents: false,
        customers: false,
        suppliers: false,
      }),
    );
    expect(result).toEqual({
      products: [],
      sales: [],
      documents: [],
      customers: [],
      suppliers: [],
    });
  });
});
