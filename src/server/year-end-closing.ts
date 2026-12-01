import { and, asc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import type { Tx } from "@/db";
import { accounts, fiscalPeriods, journalEntries, journalLines } from "@/db/schema";
import { AppError } from "@/lib/errors";
import { d, type Decimal } from "@/lib/money";
import { getAccountMap, postJournal, reverseJournalEntry, signedBalance } from "@/server/accounting";
import { writeAudit } from "@/server/audit";

/**
 * FIX-P1 Tahap 5 (AK5-04 + AK1-05): tutup buku tahunan.
 *
 * Sebelumnya tidak ada jurnal penutup sama sekali — akuntan menyusunnya
 * manual dari nol. Domain ini menyediakan alurnya:
 *
 * - `previewYearEndClosing` — angka tahun berjalan (pendapatan, beban,
 *   laba bersih) + akun per baris yang akan ditutup, tanpa menulis apa pun.
 * - `postYearEndClosing` — SATU jurnal penutup bertanggal 31 Des tahun
 *   itu (sourceType `year_end_closing`): setiap akun pendapatan/HPP/beban
 *   dinolkan, selisihnya (laba/rugi bersih) pindah ke akun laba ditahan
 *   yang dipilih (bawaan: pemetaan `retained_earnings`, fallback
 *   `equity` untuk perusahaan lama). Idempoten per tahun —
 *   tahun yang sudah ditutup (dan belum dibalik) ditolak CONFLICT.
 * - Jurnal penutup adalah jurnal biasa: membatalkannya memakai
 *   mekanisme reversal standar (`reverseJournalEntry`); sesudah dibalik,
 *   tahun dapat ditutup ulang (kunci idempotensi membedakan percobaan).
 * - `lockYearPeriods` — aksi TERPISAH dan eksplisit: mengunci ke-12
 *   periode tahun itu. Tidak pernah berjalan otomatis dari penutupan.
 */

export const YEAR_END_CLOSING_SOURCE = "year_end_closing";

type ClosingAccountBalance = {
  accountId: string;
  code: string;
  name: string;
  type: string;
  /** Saldo bertanda menurut saldo normal tipe akun (Decimal). */
  signed: Decimal;
};

async function pnlBalances(
  tx: Tx,
  companyId: string,
  year: number,
): Promise<ClosingAccountBalance[]> {
  const rows = await tx
    .select({
      accountId: accounts.id,
      code: accounts.code,
      name: accounts.name,
      type: accounts.type,
      debit: sql<string>`coalesce(sum(${journalLines.debit}), 0)`,
      credit: sql<string>`coalesce(sum(${journalLines.credit}), 0)`,
    })
    .from(accounts)
    .innerJoin(journalLines, eq(journalLines.accountId, accounts.id))
    .innerJoin(
      journalEntries,
      and(eq(journalLines.entryId, journalEntries.id), eq(journalEntries.status, "posted")),
    )
    .where(
      and(
        eq(accounts.companyId, companyId),
        inArray(accounts.type, ["revenue", "cogs", "expense"]),
        gte(journalEntries.date, `${year}-01-01`),
        lte(journalEntries.date, `${year}-12-31`),
      ),
    )
    .groupBy(accounts.id, accounts.code, accounts.name, accounts.type)
    .orderBy(asc(accounts.code));

  return rows.map((row) => ({
    accountId: row.accountId,
    code: row.code,
    name: row.name,
    type: row.type,
    signed: signedBalance(row.type, d(row.debit), d(row.credit)),
  }));
}

/** Jurnal penutup tahun itu yang masih berlaku (posted & belum dibalik). */
async function findActiveClosing(
  tx: Tx,
  companyId: string,
  year: number,
): Promise<{ id: string; number: string } | null> {
  const closings = await tx
    .select({ id: journalEntries.id, number: journalEntries.number })
    .from(journalEntries)
    .where(
      and(
        eq(journalEntries.companyId, companyId),
        eq(journalEntries.sourceType, YEAR_END_CLOSING_SOURCE),
        eq(journalEntries.date, `${year}-12-31`),
        eq(journalEntries.status, "posted"),
      ),
    );
  for (const closing of closings) {
    const [reversal] = await tx
      .select({ id: journalEntries.id })
      .from(journalEntries)
      .where(
        and(eq(journalEntries.companyId, companyId), eq(journalEntries.reversalOfId, closing.id)),
      )
      .limit(1);
    if (!reversal) return closing;
  }
  return null;
}

async function countClosings(tx: Tx, companyId: string, year: number): Promise<number> {
  const rows = await tx
    .select({ id: journalEntries.id })
    .from(journalEntries)
    .where(
      and(
        eq(journalEntries.companyId, companyId),
        eq(journalEntries.sourceType, YEAR_END_CLOSING_SOURCE),
        eq(journalEntries.date, `${year}-12-31`),
      ),
    );
  return rows.length;
}

/**
 * ACC-08: akun tujuan laba ditahan. Perusahaan baru memakai pemetaan
 * `retained_earnings` (templat: 300002 Laba Ditahan). Perusahaan lama
 * yang belum memiliki kunci itu tetap aman: fallback berurutan ke
 * akun 300002 yang sah, pemetaan `equity`, lalu akun ekuitas postable
 * pertama. Hanya akun ekuitas aktif + postable yang dipakai.
 */
async function resolveRetainedEarningsAccountId(
  tx: Tx,
  companyId: string,
): Promise<string | null> {
  const valid = async (accountId: string | undefined): Promise<string | null> => {
    if (!accountId) return null;
    const [row] = await tx
      .select({ id: accounts.id })
      .from(accounts)
      .where(
        and(
          eq(accounts.companyId, companyId),
          eq(accounts.id, accountId),
          eq(accounts.type, "equity"),
          eq(accounts.isPostable, true),
          eq(accounts.isActive, true),
        ),
      )
      .limit(1);
    return row?.id ?? null;
  };

  const map = await getAccountMap(tx, companyId);
  const mappedRetained = await valid(map.retained_earnings);
  if (mappedRetained) return mappedRetained;

  const [byCode] = await tx
    .select({ id: accounts.id })
    .from(accounts)
    .where(
      and(
        eq(accounts.companyId, companyId),
        eq(accounts.code, "300002"),
        eq(accounts.type, "equity"),
        eq(accounts.isPostable, true),
        eq(accounts.isActive, true),
      ),
    )
    .limit(1);
  if (byCode) return byCode.id;

  const mappedEquity = await valid(map.equity);
  if (mappedEquity) return mappedEquity;

  const [first] = await tx
    .select({ id: accounts.id })
    .from(accounts)
    .where(
      and(
        eq(accounts.companyId, companyId),
        eq(accounts.type, "equity"),
        eq(accounts.isPostable, true),
        eq(accounts.isActive, true),
      ),
    )
    .orderBy(asc(accounts.code))
    .limit(1);
  return first?.id ?? null;
}

export async function previewYearEndClosing(tx: Tx, companyId: string, year: number) {
  const balances = await pnlBalances(tx, companyId, year);
  const revenue = balances.filter((row) => row.type === "revenue");
  const expense = balances.filter((row) => row.type === "cogs" || row.type === "expense");
  const totalRevenue = revenue.reduce((acc, row) => acc.plus(row.signed), d(0));
  const totalExpense = expense.reduce((acc, row) => acc.plus(row.signed), d(0));
  const netProfit = totalRevenue.minus(totalExpense);
  const [activeClosing, mappedRetained] = await Promise.all([
    findActiveClosing(tx, companyId, year),
    resolveRetainedEarningsAccountId(tx, companyId),
  ]);
  return {
    year,
    totalRevenue: totalRevenue.toNumber(),
    totalExpense: totalExpense.toNumber(),
    netProfit: netProfit.toNumber(),
    retainedEarningsAccountId: mappedRetained,
    alreadyClosed: Boolean(activeClosing),
    closingJournal: activeClosing,
    accounts: balances
      .filter((row) => !row.signed.isZero())
      .map((row) => ({
        accountId: row.accountId,
        code: row.code,
        name: row.name,
        type: row.type,
        balance: row.signed.toNumber(),
      })),
  };
}

export async function postYearEndClosing(
  tx: Tx,
  input: {
    companyId: string;
    year: number;
    retainedEarningsAccountId: string;
    createdBy?: string | null;
  },
): Promise<{ id: string; number: string }> {
  const year = input.year;
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    throw new AppError("VALIDATION", `Tahun buku ${year} tidak valid.`);
  }

  const active = await findActiveClosing(tx, input.companyId, year);
  if (active) {
    throw new AppError(
      "CONFLICT",
      `Buku tahun ${year} sudah ditutup oleh jurnal ${active.number}. Balik jurnal penutup itu terlebih dahulu bila tahun ini memang harus ditutup ulang.`,
    );
  }

  const [retained] = await tx
    .select({
      id: accounts.id,
      code: accounts.code,
      name: accounts.name,
      type: accounts.type,
      isPostable: accounts.isPostable,
      isActive: accounts.isActive,
    })
    .from(accounts)
    .where(and(eq(accounts.companyId, input.companyId), eq(accounts.id, input.retainedEarningsAccountId)))
    .limit(1);
  if (!retained) {
    throw new AppError("VALIDATION", "Akun laba ditahan tidak ditemukan untuk perusahaan ini.");
  }
  if (retained.type !== "equity") {
    throw new AppError(
      "VALIDATION",
      `Akun ${retained.code} (${retained.name}) bukan akun ekuitas — laba bersih hanya boleh dipindahkan ke akun ekuitas (laba ditahan).`,
    );
  }
  if (!retained.isPostable || !retained.isActive) {
    throw new AppError(
      "VALIDATION",
      `Akun ${retained.code} (${retained.name}) tidak dapat dipakai: akun harus aktif dan dapat diposting.`,
    );
  }

  // WF-002: Tutup buku tahunan mensyaratkan tidak ada periode bulanan yang masih open
  const openPeriods = await tx
    .select({ month: fiscalPeriods.month })
    .from(fiscalPeriods)
    .where(
      and(
        eq(fiscalPeriods.companyId, input.companyId),
        eq(fiscalPeriods.year, year),
        eq(fiscalPeriods.status, "open"),
      ),
    );
  if (openPeriods.length > 0) {
    const months = openPeriods.map((p) => p.month).join(", ");
    throw new AppError(
      "CONFLICT",
      `Tutup buku tahun ${year} tidak dapat diposting karena masih ada periode bulanan yang berstatus open (Bulan: ${months}). Tutup atau kunci seluruh periode tersebut terlebih dahulu.`,
    );
  }

  const balances = (await pnlBalances(tx, input.companyId, year)).filter((row) => !row.signed.isZero());
  if (balances.length === 0) {
    throw new AppError(
      "VALIDATION",
      `Tidak ada saldo pendapatan atau beban pada tahun ${year} — tidak ada yang perlu ditutup.`,
    );
  }

  const totalRevenue = balances
    .filter((row) => row.type === "revenue")
    .reduce((acc, row) => acc.plus(row.signed), d(0));
  const totalExpense = balances
    .filter((row) => row.type !== "revenue")
    .reduce((acc, row) => acc.plus(row.signed), d(0));
  const netProfit = totalRevenue.minus(totalExpense);

  const lines = balances.map((row) => {
    // Akun pendapatan bersaldo kredit (signed > 0) didebit agar nol;
    // akun beban/HPP bersaldo debit (signed > 0) dikredit agar nol.
    // Saldo menyimpang (signed < 0) ditutup dari sisi sebaliknya.
    const amount = row.signed.abs();
    const debitSide = row.type === "revenue" ? row.signed.gte(0) : row.signed.lt(0);
    return {
      accountId: row.accountId,
      debit: debitSide ? amount : undefined,
      credit: debitSide ? undefined : amount,
      description: `Penutup ${row.code} ${row.name} tahun ${year}`,
    };
  });
  if (!netProfit.isZero()) {
    lines.push({
      accountId: retained.id,
      debit: netProfit.lt(0) ? netProfit.abs() : undefined,
      credit: netProfit.gt(0) ? netProfit : undefined,
      description: netProfit.gt(0)
        ? `Laba bersih tahun ${year} dipindahkan ke laba ditahan`
        : `Rugi bersih tahun ${year} dipindahkan ke laba ditahan`,
    });
  }

  const attempt = await countClosings(tx, input.companyId, year);
  const entry = await postJournal(tx, {
    companyId: input.companyId,
    date: `${year}-12-31`,
    description: `Tutup buku tahun ${year} — pendapatan dan beban dipindahkan ke laba ditahan`,
    sourceType: YEAR_END_CLOSING_SOURCE,
    createdBy: input.createdBy ?? null,
    idempotencyKey: `year-end-closing:${year}:${attempt}`,
    lines,
  });

  await writeAudit(tx, {
    companyId: input.companyId,
    userId: input.createdBy ?? null,
    action: "period.year_end_closing",
    entityType: "journal_entry",
    entityId: entry.id,
    after: {
      year,
      journalNumber: entry.number,
      totalRevenue: totalRevenue.toFixed(4),
      totalExpense: totalExpense.toFixed(4),
      netProfit: netProfit.toFixed(4),
      retainedEarningsAccountId: retained.id,
    },
  });

  return entry;
}

export async function reverseYearEndClosing(
  tx: Tx,
  input: {
    companyId: string;
    year: number;
    userId?: string | null;
    reason?: string | null;
    /** Peran aktor — ACC-05: reversal tahun terkunci wajib owner. */
    actorRole?: string | null;
  },
): Promise<{ original: { id: string; number: string }; reversal: { id: string; number: string } }> {
  // ACC-05: jurnal penutup boleh masuk periode closed/locked
  // (allowClosingEntry), sehingga reversal-nya adalah satu-satunya jalur
  // yang bisa mengubah buku tahun yang sudah dikunci. Tahun dengan
  // periode terkunci hanya boleh dibalik oleh owner dengan alasan
  // tertulis — izin accounting.manage saja tidak cukup.
  const periodRows = await tx
    .select({ status: fiscalPeriods.status })
    .from(fiscalPeriods)
    .where(and(eq(fiscalPeriods.companyId, input.companyId), eq(fiscalPeriods.year, input.year)))
    .for("update");
  const yearLocked = periodRows.some((row) => row.status === "locked");
  if (yearLocked) {
    if (input.actorRole !== "owner") {
      throw new AppError(
        "FORBIDDEN",
        `Tahun ${input.year} sudah dikunci. Pembalikan tutup buku tahun terkunci hanya dapat dilakukan oleh pemilik (owner); buka kunci periode terlebih dahulu bila koreksi ini bukan keputusan pemilik.`,
      );
    }
    if (!input.reason || input.reason.trim().length < 3) {
      throw new AppError(
        "VALIDATION",
        "Alasan pembalikan tutup buku tahun terkunci wajib diisi (minimal 3 karakter) agar jejak audit menjelaskan koreksinya.",
      );
    }
  }

  const active = await findActiveClosing(tx, input.companyId, input.year);
  if (!active) {
    throw new AppError("NOT_FOUND", `Tidak ada penutupan buku aktif untuk tahun ${input.year}.`);
  }
  const reversed = await reverseJournalEntry(tx, {
    companyId: input.companyId,
    entryId: active.id,
    date: `${input.year}-12-31`,
    description: `Pembatalan tutup buku tahun ${input.year}${input.reason ? ` — ${input.reason}` : ""}`,
    createdBy: input.userId ?? null,
  });
  await writeAudit(tx, {
    companyId: input.companyId,
    userId: input.userId ?? null,
    action: "period.year_end_closing_reverse",
    entityType: "journal_entry",
    entityId: active.id,
    after: {
      year: input.year,
      originalJournalId: active.id,
      originalJournalNumber: active.number,
      reversalJournalId: reversed.reversal.id,
      reversalJournalNumber: reversed.reversal.number,
      reason: input.reason ?? null,
    },
  });
  return reversed;
}

/**
 * Mengunci ke-12 periode tahun fiskal sekaligus. Sengaja terpisah dari
 * penutupan buku: mengunci adalah keputusan audit, bukan efek samping.
 */
export async function lockYearPeriods(
  tx: Tx,
  input: { companyId: string; year: number; userId?: string | null },
): Promise<{ locked: number; total: number }> {
  const rows = await tx
    .select({ id: fiscalPeriods.id, status: fiscalPeriods.status })
    .from(fiscalPeriods)
    .where(and(eq(fiscalPeriods.companyId, input.companyId), eq(fiscalPeriods.year, input.year)))
    .for("update");
  if (rows.length === 0) {
    throw new AppError(
      "NOT_FOUND",
      `Periode tahun ${input.year} belum dibuat. Buat dulu dari halaman Periode sebelum mengunci.`,
    );
  }
  const open = rows.filter((row) => row.status !== "locked");
  if (open.length > 0) {
    await tx
      .update(fiscalPeriods)
      .set({ status: "locked", closedAt: new Date(), closedBy: input.userId ?? null })
      .where(
        and(
          eq(fiscalPeriods.companyId, input.companyId),
          eq(fiscalPeriods.year, input.year),
        ),
      );
  }
  await writeAudit(tx, {
    companyId: input.companyId,
    userId: input.userId ?? null,
    action: "period.lock_year",
    entityType: "fiscal_period",
    after: { year: input.year, locked: open.length, total: rows.length },
  });
  return { locked: open.length, total: rows.length };
}
