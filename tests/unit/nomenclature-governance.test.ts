import { describe, expect, it } from "vitest";
import { CHART_TEMPLATE } from "@/lib/akuntansi/chart-template";
import {
  CANONICAL_TERMS,
  DEFAULT_UNIT_CODE,
  DEPRECATED_DUPLICATE_ACCOUNT_CODES,
  DOCUMENT_STATUS_LABELS,
  computeExclTaxRevenueAndProfit,
  computeTotalPayrollDeductions,
  formatDocumentStatusLabel,
  normalizeUnitCode,
} from "@/lib/nomenclature";

describe("nomenclature governance (kata baku & aturan terpusat)", () => {
  it("normalizes unit codes consistently to uppercase with PCS default", () => {
    expect(DEFAULT_UNIT_CODE).toBe("PCS");
    expect(normalizeUnitCode(null)).toBe("PCS");
    expect(normalizeUnitCode("")).toBe("PCS");
    expect(normalizeUnitCode("  pcs ")).toBe("PCS");
    expect(normalizeUnitCode("dus")).toBe("DUS");
  });

  it("440101 uses clean canonical name 'Diskon Penjualan' and duplicate legacy codes are registered", () => {
    const salesDiscount = CHART_TEMPLATE.find((row) => row.code === "440101");
    expect(salesDiscount?.name).toBe("Diskon Penjualan");
    expect(salesDiscount?.mappingKey).toBe("sales_discount");
    expect(DEPRECATED_DUPLICATE_ACCOUNT_CODES.has("400004")).toBe(true);
    expect(DEPRECATED_DUPLICATE_ACCOUNT_CODES.has("440101")).toBe(false);
  });

  it("provides centralized Indonesian status labels and canonical terms", () => {
    expect(formatDocumentStatusLabel("posted")).toBe("Diposting");
    expect(formatDocumentStatusLabel("void")).toBe("Dibatalkan");
    expect(formatDocumentStatusLabel("completed")).toBe("Selesai");
    expect(DOCUMENT_STATUS_LABELS.approved).toBe("Disahkan");
    expect(CANONICAL_TERMS.fixedAndLeaveDeductions).toBe("Potongan tetap & cuti");
    expect(CANONICAL_TERMS.allPayrollDeductions).toBe("Total seluruh potongan");
  });

  it("computes excl-tax revenue, gross profit, and total payroll deductions uniformly", () => {
    const res = computeExclTaxRevenueAndProfit({
      grossInclTax: "111000",
      taxAmount: "11000",
      costTotal: "70000",
    });
    expect(res.netRevenueExclTax).toBe(100000);
    expect(res.grossProfit).toBe(30000);

    expect(
      computeTotalPayrollDeductions({
        totalGross: "5000000",
        totalNet: "4350000",
      }),
    ).toBe(650000);
  });
});
