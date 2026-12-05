import { and, desc, eq, gte, ilike, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import type { Tx } from "@/db";
import { accounts, journalEntries, journalLines } from "@/db/schema";
import { d } from "@/lib/money";
import {
  LIST_PAGE_SIZE,
  normalizePageParams,
  pageOffset,
  pageResult,
} from "@/lib/pagination";

export type CashBankMutationRow = {
  id: string;
  entryId: string;
  entryNumber: string;
  date: string;
  accountId: string;
  accountCode: string;
  accountName: string;
  cashBankKind: string | null;
  sourceType: string;
  description: string | null;
  lineDescription: string | null;
  debit: string;
  credit: string;
};

export async function listCashBankMutations(
  tx: Tx,
  input: {
    companyId: string;
    accountId?: string;
    sourceType?: string;
    direction?: "in" | "out";
    from?: string;
    to?: string;
    q?: string;
    page?: number;
    pageSize?: number;
  },
) {
  const { page, pageSize } = normalizePageParams(input, LIST_PAGE_SIZE);
  const q = input.q?.trim();

  const conditions = [
    eq(journalLines.companyId, input.companyId),
    eq(accounts.companyId, input.companyId),
    isNotNull(accounts.cashBankKind),
    eq(journalEntries.status, "posted"),
    isNull(journalEntries.reversalOfId),
  ];

  if (input.accountId) conditions.push(eq(journalLines.accountId, input.accountId));
  if (input.sourceType) conditions.push(eq(journalEntries.sourceType, input.sourceType));
  if (input.direction === "in") conditions.push(sql`${journalLines.debit} > 0`);
  if (input.direction === "out") conditions.push(sql`${journalLines.credit} > 0`);
  if (input.from) conditions.push(gte(journalEntries.date, input.from));
  if (input.to) conditions.push(lte(journalEntries.date, input.to));
  if (q) {
    conditions.push(
      or(
        ilike(journalEntries.number, `%${q}%`),
        ilike(journalEntries.description, `%${q}%`),
        ilike(journalLines.description, `%${q}%`),
        ilike(accounts.name, `%${q}%`),
      )!,
    );
  }

  const [agg] = await tx
    .select({
      count: sql<number>`count(*)::int`,
      totalIn: sql<string>`coalesce(sum(${journalLines.debit}), 0)`,
      totalOut: sql<string>`coalesce(sum(${journalLines.credit}), 0)`,
    })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalLines.entryId, journalEntries.id))
    .innerJoin(accounts, eq(journalLines.accountId, accounts.id))
    .where(and(...conditions));

  const rows = await tx
    .select({
      id: journalLines.id,
      entryId: journalEntries.id,
      entryNumber: journalEntries.number,
      date: journalEntries.date,
      accountId: accounts.id,
      accountCode: accounts.code,
      accountName: accounts.name,
      cashBankKind: accounts.cashBankKind,
      sourceType: journalEntries.sourceType,
      description: journalEntries.description,
      lineDescription: journalLines.description,
      debit: journalLines.debit,
      credit: journalLines.credit,
    })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalLines.entryId, journalEntries.id))
    .innerJoin(accounts, eq(journalLines.accountId, accounts.id))
    .where(and(...conditions))
    .orderBy(desc(journalEntries.date), desc(journalEntries.createdAt), desc(journalLines.id))
    .limit(pageSize)
    .offset(pageOffset(page, pageSize));

  const totalIn = d(agg?.totalIn).toNumber();
  const totalOut = d(agg?.totalOut).toNumber();

  return {
    ...pageResult<CashBankMutationRow>(rows, agg?.count ?? 0, page, pageSize),
    summary: {
      totalIn,
      totalOut,
      netChange: totalIn - totalOut,
    },
  };
}
