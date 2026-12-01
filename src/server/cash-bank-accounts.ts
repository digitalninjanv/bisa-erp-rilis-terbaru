/**
 * Himpunan akun kas/bank — SATU definisi untuk pemilih akun/posting
 * (`listCashBankAccounts`, `listCashBankIds`) dan laporan
 * (`listCashBankReportAccounts`). Dipisah dari `accounting.ts` agar
 * berkas orkestrasi jurnal tetap di bawah plafon ukuran; `accounting.ts`
 * me-re-export API lama sehingga pemanggil tidak berubah.
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import type { Tx } from "@/db";
import { accounts } from "@/db/schema";

/** Nilai kelas kas/bank yang sah (kolom accounts.cash_bank_kind). */
export const CASH_BANK_KINDS = ["cash", "bank", "clearing"] as const;
export type CashBankKind = (typeof CASH_BANK_KINDS)[number];

export type CashBankAccount = {
  id: string;
  code: string;
  name: string;
  type: string;
  cashBankKind: string;
};

/**
 * Semua akun kas/bank perusahaan yang dapat dipakai: berkelas
 * cash|bank|clearing, postable, dan aktif, terurut kode. Inilah
 * himpunan yang ditampilkan halaman Kas & bank, pemilih akun
 * pembayaran, dan daftar rekonsiliasi (F-01/F-03/F-04).
 */
export async function listCashBankAccounts(
  tx: Tx,
  companyId: string,
): Promise<CashBankAccount[]> {
  const rows = await tx
    .select({
      id: accounts.id,
      code: accounts.code,
      name: accounts.name,
      type: accounts.type,
      cashBankKind: accounts.cashBankKind,
    })
    .from(accounts)
    .where(
      and(
        eq(accounts.companyId, companyId),
        eq(accounts.isPostable, true),
        eq(accounts.isActive, true),
        inArray(accounts.cashBankKind, [...CASH_BANK_KINDS]),
      ),
    )
    .orderBy(asc(accounts.code));
  return rows.map((row) => ({ ...row, cashBankKind: row.cashBankKind ?? "" }));
}

/**
 * ACC-11: himpunan akun kas/bank untuk LAPORAN — termasuk akun yang
 * sudah dinonaktifkan. Menonaktifkan rekening tidak boleh menghapus
 * saldo/mutasi historisnya dari arus kas dan kartu ringkasan, karena
 * neraca tetap memuat akun itu; tanpa ini total kas laporan berbeda
 * dari neraca selamanya. Untuk pemilih akun/posting gunakan
 * `listCashBankAccounts` (hanya aktif).
 */
export async function listCashBankReportAccounts(
  tx: Tx,
  companyId: string,
): Promise<CashBankAccount[]> {
  const rows = await tx
    .select({
      id: accounts.id,
      code: accounts.code,
      name: accounts.name,
      type: accounts.type,
      cashBankKind: accounts.cashBankKind,
    })
    .from(accounts)
    .where(
      and(
        eq(accounts.companyId, companyId),
        eq(accounts.isPostable, true),
        inArray(accounts.cashBankKind, [...CASH_BANK_KINDS]),
      ),
    )
    .orderBy(asc(accounts.code));
  return rows.map((row) => ({ ...row, cashBankKind: row.cashBankKind ?? "" }));
}

/** Id himpunan kas/bank (definisi sama persis dengan listCashBankAccounts) untuk penyaring & validator keanggotaan. */
export async function listCashBankIds(tx: Tx, companyId: string): Promise<Set<string>> {
  const rows = await tx
    .select({ id: accounts.id })
    .from(accounts)
    .where(
      and(
        eq(accounts.companyId, companyId),
        eq(accounts.isPostable, true),
        eq(accounts.isActive, true),
        inArray(accounts.cashBankKind, [...CASH_BANK_KINDS]),
      ),
    );
  return new Set(rows.map((row) => row.id));
}
