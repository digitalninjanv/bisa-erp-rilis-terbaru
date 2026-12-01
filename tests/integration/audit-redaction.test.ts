import { describe, expect, it } from "vitest";
import {
  REDACTED_AUDIT_VALUE,
  listCompanyAuditTrail,
  listEntityAuditTrail,
  writeAudit,
} from "@/server/audit";
import { can } from "@/lib/permissions";
import { rollbackTransaction } from "../helpers/rollback-transaction";

const ORG = "01900000-0000-7000-8000-000000000001";
const USER = "01900000-0000-7000-8000-000000000010";

/**
 * SEC-05: HPP (`costPrice`) dan angka gaji tidak boleh terbaca oleh
 * peran tanpa `inventory.cost` / `payroll.salary`, termasuk dari
 * snapshot audit lama. Redaksi dilakukan di server, bukan di UI.
 */
describe("redaksi audit trail (SEC-05)", () => {
  it("viewer memang tidak memegang izin biaya/gaji yang memicu redaksi", () => {
    expect(can("viewer", "inventory.cost")).toBe(false);
    expect(can("viewer", "payroll.salary")).toBe(false);
    expect(can("accountant", "inventory.cost")).toBe(true);
  });

  it("menyembunyikan costPrice untuk pembaca tanpa inventory.cost", async () => {
    await rollbackTransaction(ORG, async (tx) => {
      await writeAudit(tx, {
        companyId: ORG,
        userId: USER,
        action: "product.update",
        entityType: "product",
        entityId: "produk-redaksi-1",
        before: { costPrice: "10000", salePrice: "15000" },
        after: { costPrice: "12000", salePrice: "16000", name: "Produk Uji" },
      });

      const viewer = await listEntityAuditTrail(tx, ORG, "product", "produk-redaksi-1", {
        redact: { cost: true },
      });
      expect(viewer.rows).toHaveLength(1);
      expect(viewer.rows[0]?.before).toMatchObject({
        costPrice: REDACTED_AUDIT_VALUE,
        salePrice: "15000",
      });
      expect(viewer.rows[0]?.after).toMatchObject({
        costPrice: REDACTED_AUDIT_VALUE,
        salePrice: "16000",
        name: "Produk Uji",
      });

      const costHolder = await listEntityAuditTrail(tx, ORG, "product", "produk-redaksi-1");
      expect(costHolder.rows[0]?.before).toMatchObject({ costPrice: "10000" });
    });
  });

  it("menyembunyikan angka gaji di feed perusahaan tetapi tidak melemahkan field lain", async () => {
    await rollbackTransaction(ORG, async (tx) => {
      await writeAudit(tx, {
        companyId: ORG,
        userId: USER,
        action: "payroll.run",
        entityType: "payroll_run",
        entityId: "payroll-redaksi-1",
        after: {
          number: "PR-001",
          totalNet: "9000000",
          totalPph21: "500000",
          totalStatutoryEmployee: "250000",
        },
      });
      await writeAudit(tx, {
        companyId: ORG,
        userId: USER,
        action: "party_payment.create",
        entityType: "party_payment",
        entityId: "bayar-redaksi-1",
        after: { amount: "750000", method: "transfer" },
      });

      const feed = await listCompanyAuditTrail(tx, ORG, {
        from: "2020-01-01",
        to: "2030-12-31",
        redact: { salary: true },
      });
      const payroll = feed.rows.find((row) => row.entityType === "payroll_run");
      expect(payroll?.after).toMatchObject({
        number: "PR-001",
        totalNet: REDACTED_AUDIT_VALUE,
        totalPph21: REDACTED_AUDIT_VALUE,
        totalStatutoryEmployee: REDACTED_AUDIT_VALUE,
      });
      const payment = feed.rows.find((row) => row.entityType === "party_payment");
      expect(payment?.after).toMatchObject({ amount: "750000", method: "transfer" });
    });
  });

  it("pemegang payroll.salary tetap melihat angka gaji", async () => {
    await rollbackTransaction(ORG, async (tx) => {
      await writeAudit(tx, {
        companyId: ORG,
        userId: USER,
        action: "payroll.run",
        entityType: "payroll_run",
        entityId: "payroll-redaksi-2",
        after: { totalNet: "9000000" },
      });
      const feed = await listCompanyAuditTrail(tx, ORG, {
        from: "2020-01-01",
        to: "2030-12-31",
        redact: { salary: false },
      });
      const payroll = feed.rows.find((row) => row.entityId === "payroll-redaksi-2");
      expect(payroll?.after).toMatchObject({ totalNet: "9000000" });
    });
  });
});
