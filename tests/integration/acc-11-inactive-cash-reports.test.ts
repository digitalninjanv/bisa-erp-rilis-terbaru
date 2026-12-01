import { describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { accounts } from "@/db/schema";
import {
  listCashBankAccounts,
  listCashBankReportAccounts,
  postJournal,
} from "@/server/accounting";
import {
  getAccountingSummary,
  getBalanceSheet,
  getCashFlow,
  getHomeSummary,
} from "@/server/reports";
import { todayISO } from "@/lib/format";
import { rollbackTransaction } from "../helpers/rollback-transaction";

/**
 * ACC-11 (audit 2026-11-30): akun kas/bank yang dinonaktifkan tidak
 * boleh hilang dari laporan kas. Neraca tetap memuat saldonya, jadi
 * arus kas, kartu Kas & Bank, dan dashboard harus memakai himpunan
 * akun laporan (termasuk nonaktif), sementara pemilih akun/posting
 * tetap hanya menawarkan akun aktif.
 */
const ORG_ID = "01900000-0000-7000-8000-000000000001";
const USER_ID = "01900000-0000-7000-8000-000000000010";
const suffix = crypto.randomUUID().replaceAll("-", "").slice(0, 6).toUpperCase();
const CODE = `1109${suffix}`;

function tomorrow(date: string): string {
  const next = new Date(`${date}T00:00:00.000Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

describe("ACC-11 — akun kas/bank nonaktif tetap ada di laporan", () => {
  it("menonaktifkan rekening tidak mengubah arus kas, ringkasan, dan dashboard", async () => {
    const result = await rollbackTransaction(ORG_ID, async (tx) => {
      const today = todayISO();
      const [equity] = await tx
        .select({ id: accounts.id })
        .from(accounts)
        .where(and(eq(accounts.companyId, ORG_ID), eq(accounts.code, "300001")))
        .limit(1);
      expect(equity).toBeDefined();

      const [bank] = await tx
        .insert(accounts)
        .values({
          companyId: ORG_ID,
          code: CODE,
          name: "Bank Lama ACC-11",
          type: "asset",
          normalBalance: "debit",
          section: "current_asset",
          cashBankKind: "bank",
          isPostable: true,
          isActive: true,
        })
        .returning({ id: accounts.id });

      // Rentang sesudah hari ini: saldo rekening masuk komponen opening.
      const range = { from: tomorrow(today), to: `${today.slice(0, 4)}-12-31` };
      const flowBefore = await getCashFlow(tx, ORG_ID, range);
      const summaryBefore = await getAccountingSummary(tx, ORG_ID, range);
      const homeBefore = await getHomeSummary(tx, ORG_ID, today);
      const sheetBefore = await getBalanceSheet(tx, ORG_ID, range.to);

      await postJournal(tx, {
        companyId: ORG_ID,
        date: today,
        description: "ACC-11 saldo rekening lama",
        sourceType: "manual",
        createdBy: USER_ID,
        lines: [
          { accountId: bank.id, debit: 123_456, description: "Kas masuk" },
          { accountId: equity!.id, credit: 123_456, description: "Lawan" },
        ],
      });

      const activeFlow = await getCashFlow(tx, ORG_ID, range);
      const activeSummary = await getAccountingSummary(tx, ORG_ID, range);
      const activeHome = await getHomeSummary(tx, ORG_ID, today);
      const activeSheet = await getBalanceSheet(tx, ORG_ID, range.to);

      const pickedActive = await listCashBankAccounts(tx, ORG_ID);
      expect(pickedActive.some((row) => row.id === bank.id)).toBe(true);

      await tx
        .update(accounts)
        .set({ isActive: false })
        .where(eq(accounts.id, bank.id));

      const inactiveFlow = await getCashFlow(tx, ORG_ID, range);
      const inactiveSummary = await getAccountingSummary(tx, ORG_ID, range);
      const inactiveHome = await getHomeSummary(tx, ORG_ID, today);
      const inactiveSheet = await getBalanceSheet(tx, ORG_ID, range.to);

      const pickedInactive = await listCashBankAccounts(tx, ORG_ID);
      const reportedInactive = await listCashBankReportAccounts(tx, ORG_ID);

      return {
        pickedInactive: pickedInactive.some((row) => row.id === bank.id),
        reportedInactive: reportedInactive.some((row) => row.id === bank.id),
        flowBefore,
        summaryBefore,
        homeBefore,
        sheetBefore,
        activeFlow,
        inactiveFlow,
        activeSummary,
        inactiveSummary,
        activeHome,
        inactiveHome,
        activeSheet,
        inactiveSheet,
      };
    });

    // Pemilih akun & posting tidak lagi menawarkan rekening nonaktif…
    expect(result.pickedInactive).toBe(false);
    // …tetapi himpunan laporan tetap memuatnya.
    expect(result.reportedInactive).toBe(true);

    // Jurnal ke rekening menambah kas sebesar 123.456…
    expect(result.activeFlow.opening - result.flowBefore.opening).toBe(123_456);
    expect(result.activeSummary.bank - result.summaryBefore.bank).toBe(123_456);
    expect(result.activeHome.cashBalance - result.homeBefore.cashBalance).toBe(123_456);
    expect(result.activeSheet.totalAssets - result.sheetBefore.totalAssets).toBe(123_456);

    // …dan menonaktifkan rekening TIDAK menghapusnya dari laporan.
    expect(result.inactiveFlow.opening).toBe(result.activeFlow.opening);
    expect(result.inactiveFlow.net).toBe(result.activeFlow.net);
    expect(result.inactiveFlow.closing).toBe(result.activeFlow.closing);

    // Kartu ringkasan akuntansi: kas + bank tetap sama.
    expect(result.inactiveSummary.cash).toBe(result.activeSummary.cash);
    expect(result.inactiveSummary.bank).toBe(result.activeSummary.bank);

    // Dashboard memakai definisi yang sama.
    expect(result.inactiveHome.cashBalance).toBe(result.activeHome.cashBalance);

    // Neraca memang tetap memuat saldo rekening itu.
    expect(result.inactiveSheet.totalAssets).toBe(result.activeSheet.totalAssets);
  });
});
