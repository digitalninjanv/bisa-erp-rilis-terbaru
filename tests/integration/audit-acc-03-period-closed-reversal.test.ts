import { describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { accounts, expenses, fiscalPeriods, journalEntries } from "@/db/schema";
import { ensureFiscalPeriods } from "@/server/accounting";
import { createExpense, voidExpense } from "@/server/expenses";
import { todayISO } from "@/lib/format";
import { makeRollbackTransaction } from "../helpers/rollback-transaction";

// ACC-03 (audit 2026-11-30): fallback reversal periode tertutup tidak
// pernah berhasil karena postJournal mengklaim idempotency key sebelum
// assertPeriodOpen. Void dokumen di periode tertutup harus tetap
// menghasilkan jurnal pembalik bertanggal hari ini.
const ORG_ID = "01900000-0000-7000-8000-000000000001";
const USER_ID = "01900000-0000-7000-8000-000000000010";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const rollbackTransaction = makeRollbackTransaction(ORG_ID);

async function accountByCode(tx: Tx, code: string) {
  const [row] = await tx
    .select({ id: accounts.id })
    .from(accounts)
    .where(and(eq(accounts.companyId, ORG_ID), eq(accounts.code, code)))
    .limit(1);
  if (!row) throw new Error(`Akun ${code} tidak ada di fixture`);
  return row;
}

describe("ACC-03 — void dokumen di periode tertutup", () => {
  it("membalik jurnal di tanggal hari ini dan dokumen menjadi void", async () => {
    await rollbackTransaction(async (tx) => {
      const today = todayISO();
      const [year, month] = today.split("-").map(Number);
      // Tahun lampau yang barisnya dibuat khusus di transaksi ini —
      // tidak bergantung pada status periode perusahaan demo.
      const originalYear = year - 2;
      const originalMonth = 6;
      const originalDate = `${originalYear}-06-15`;

      const cash = await accountByCode(tx, "110107");
      const expenseAccount = await accountByCode(tx, "720002");

      await ensureFiscalPeriods(tx, ORG_ID, originalYear);
      await ensureFiscalPeriods(tx, ORG_ID, year);
      await tx
        .update(fiscalPeriods)
        .set({ status: "open" })
        .where(
          and(
            eq(fiscalPeriods.companyId, ORG_ID),
            eq(fiscalPeriods.year, originalYear),
            eq(fiscalPeriods.month, originalMonth),
          ),
        );

      const expense = await createExpense(tx, {
        companyId: ORG_ID,
        userId: USER_ID,
        date: originalDate,
        expenseAccountId: expenseAccount.id,
        paymentAccountId: cash.id,
        amount: "12345",
        description: "Beban uji periode tertutup",
      });

      // Tutup periode asal SESUDAH beban terposting; periode hari ini
      // dipastikan terbuka agar fallback punya tempat mendarat.
      await tx
        .update(fiscalPeriods)
        .set({ status: "closed" })
        .where(
          and(
            eq(fiscalPeriods.companyId, ORG_ID),
            eq(fiscalPeriods.year, originalYear),
            eq(fiscalPeriods.month, originalMonth),
          ),
        );
      await tx
        .update(fiscalPeriods)
        .set({ status: "open" })
        .where(
          and(
            eq(fiscalPeriods.companyId, ORG_ID),
            eq(fiscalPeriods.year, year),
            eq(fiscalPeriods.month, month),
          ),
        );

      await voidExpense(tx, {
        companyId: ORG_ID,
        userId: USER_ID,
        expenseId: expense.id,
        reason: "Salah input uji periode tertutup",
      });

      const [voided] = await tx
        .select({ status: expenses.status })
        .from(expenses)
        .where(eq(expenses.id, expense.id));
      expect(voided.status).toBe("void");

      const [originalJournal] = await tx
        .select({ id: journalEntries.id, number: journalEntries.number })
        .from(journalEntries)
        .where(
          and(
            eq(journalEntries.companyId, ORG_ID),
            eq(journalEntries.sourceType, "expense"),
            eq(journalEntries.sourceId, expense.id),
          ),
        );
      expect(originalJournal).toBeDefined();

      const [reversal] = await tx
        .select({
          date: journalEntries.date,
          sourceType: journalEntries.sourceType,
          description: journalEntries.description,
        })
        .from(journalEntries)
        .where(
          and(
            eq(journalEntries.companyId, ORG_ID),
            eq(journalEntries.reversalOfId, originalJournal.id),
            eq(journalEntries.status, "posted"),
          ),
        );
      expect(reversal).toBeDefined();
      expect(String(reversal.date).slice(0, 10)).toBe(today);
      expect(reversal.sourceType).toBe("expense_reversal");
      expect(reversal.description).toContain("periode asal tertutup");
    });
  });
});
