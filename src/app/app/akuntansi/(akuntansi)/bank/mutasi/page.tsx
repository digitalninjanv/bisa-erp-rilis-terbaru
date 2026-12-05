import Link from "next/link";
import { ArrowLeft, ArrowRightLeft, Landmark } from "lucide-react";
import { withCompanyReadOnly } from "@/db/tenant";
import { listCashBankMutations } from "@/server/bank-history";
import { listCashBankReportAccounts } from "@/server/accounting";
import { listJournalSourceTypes } from "@/server/reports";
import { requirePermissionPage } from "@/lib/session";
import { LIST_PAGE_SIZE } from "@/lib/pagination";
import { d, formatIDR } from "@/lib/money";
import {
  formatDate,
  JOURNAL_SOURCE_LABELS,
  journalSourceLabel,
  monthStartISO,
  todayISO,
} from "@/lib/format";
import { PageHeader } from "@/components/blocks/page-header";
import { SummaryStrip } from "@/components/blocks/summary-strip";
import {
  DataList,
  DataListToolbar,
  dataListFilterClass,
  dataListFilterWideClass,
} from "@/components/blocks/data-list";
import { FilteredEmptyState } from "@/components/blocks/empty-state";
import { Pagination } from "@/components/blocks/pagination";
import { DateRangeField } from "@/components/date-field";
import { NativeSelect } from "@/components/ui/native-select";

export const metadata = { title: "Riwayat kas & bank" };
export const dynamic = "force-dynamic";

export default async function BankHistoryPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string;
    from?: string;
    to?: string;
    account?: string;
    source?: string;
    direction?: string;
    page?: string;
  }>;
}) {
  const params = await searchParams;
  const ctx = await requirePermissionPage("accounting.view");
  const from = params.from || monthStartISO();
  const to = params.to || todayISO();
  const direction =
    params.direction === "in" || params.direction === "out" ? params.direction : undefined;

  const data = await withCompanyReadOnly(ctx.company.id, async (tx) => {
    const [mutations, accounts, sourceTypes] = await Promise.all([
      listCashBankMutations(tx, {
        companyId: ctx.company.id,
        accountId: params.account,
        sourceType: params.source,
        direction,
        from,
        to,
        q: params.q,
        page: Number(params.page ?? 1),
        pageSize: LIST_PAGE_SIZE,
      }),
      listCashBankReportAccounts(tx, ctx.company.id),
      listJournalSourceTypes(tx, ctx.company.id),
    ]);
    return { ...mutations, accounts, sourceTypes };
  });

  const sourceOptions = [...new Set([...Object.keys(JOURNAL_SOURCE_LABELS), ...data.sourceTypes])]
    .map((value) => ({ value, label: journalSourceLabel(value) }))
    .sort((a, b) => a.label.localeCompare(b.label, "id"));

  const hasFilters = Boolean(
    params.q ||
      params.account ||
      params.source ||
      direction ||
      params.from ||
      params.to,
  );

  return (
    <div>
      <PageHeader
        eyebrow="Akuntansi · Kas & bank"
        title="Riwayat kas & bank"
        description="Mutasi masuk dan keluar pada seluruh rekening kas, bank, dan kliring dari jurnal terposting."
        actions={
          <>
            <Link
              href="/app/akuntansi/bank"
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-[12px] font-medium transition-colors hover:bg-muted"
            >
              <ArrowLeft className="size-3.5" /> Kas & bank
            </Link>
            <Link
              href="/app/akuntansi/bank/transfer"
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-[12px] font-medium transition-colors hover:bg-muted"
            >
              <ArrowRightLeft className="size-3.5" /> Riwayat transfer
            </Link>
          </>
        }
      />

      <DataList
        density="compact"
        kpis={
          <SummaryStrip
            items={[
              {
                label: "Mutasi",
                value: String(data.total),
                hint: "Baris terposting",
              },
              {
                label: "Kas masuk",
                value: formatIDR(data.summary.totalIn),
                tone: "green",
                hint: "Debit kas/bank",
              },
              {
                label: "Kas keluar",
                value: formatIDR(data.summary.totalOut),
                tone: "red",
                hint: "Kredit kas/bank",
              },
              {
                label: "Arus bersih",
                value: formatIDR(data.summary.netChange),
                tone: data.summary.netChange >= 0 ? "green" : "red",
                hint: "Masuk - keluar",
              },
            ]}
          />
        }
        toolbar={
          <DataListToolbar
            action="/app/akuntansi/bank/mutasi"
            q={params.q}
            placeholder="Cari nomor jurnal, rekening, atau keterangan…"
            resetHref={
              params.q || params.account || params.source || direction
                ? "/app/akuntansi/bank/mutasi"
                : undefined
            }
          >
            <DateRangeField
              from={{ name: "from", defaultValue: from }}
              to={{ name: "to", defaultValue: to }}
            />
            <NativeSelect
              name="account"
              defaultValue={params.account ?? ""}
              className={dataListFilterWideClass}
              aria-label="Rekening"
            >
              <option value="">Semua rekening</option>
              {data.accounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.code} · {account.name}
                </option>
              ))}
            </NativeSelect>
            <NativeSelect
              name="direction"
              defaultValue={direction ?? ""}
              className={dataListFilterClass}
              aria-label="Arah mutasi"
            >
              <option value="">Semua arah</option>
              <option value="in">Masuk (Debit)</option>
              <option value="out">Keluar (Kredit)</option>
            </NativeSelect>
            <NativeSelect
              name="source"
              defaultValue={params.source ?? ""}
              className={dataListFilterClass}
              aria-label="Sumber"
            >
              <option value="">Semua sumber</option>
              {sourceOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </NativeSelect>
          </DataListToolbar>
        }
        isEmpty={data.rows.length === 0}
        empty={
          <FilteredEmptyState
            hasFilters={hasFilters}
            resetHref="/app/akuntansi/bank/mutasi"
            emptyTitle="Belum ada mutasi kas atau bank"
            emptyDescription="Mutasi akan muncul otomatis setiap kali penjualan POS, pelunasan, beban, atau transfer bank terposting."
            icon={<Landmark className="size-5" />}
          />
        }
        pagination={
          <Pagination
            page={data.page}
            pageSize={data.pageSize}
            total={data.total}
            basePath="/app/akuntansi/bank/mutasi"
            params={{
              q: params.q,
              from,
              to,
              account: params.account,
              source: params.source,
              direction,
            }}
          />
        }
      >
        <ul className="divide-y divide-border/70">
          {data.rows.map((row) => {
            const debit = d(row.debit).toNumber();
            const credit = d(row.credit).toNumber();
            return (
              <li
                key={row.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 hover:bg-muted/30"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2 text-[12px]">
                    <span className="num text-muted-foreground">{formatDate(row.date)}</span>
                    <Link
                      href={`/app/akuntansi/jurnal/${row.entryId}`}
                      className="num font-medium text-primary hover:underline"
                    >
                      {row.entryNumber}
                    </Link>
                    <span className="font-medium">{row.accountName}</span>
                    <span className="num text-[11px] text-muted-foreground">
                      {row.accountCode}
                    </span>
                    <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                      {journalSourceLabel(row.sourceType)}
                    </span>
                  </div>
                  <p className="truncate text-[11px] text-muted-foreground">
                    {row.lineDescription || row.description || "—"}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-4 text-[12px]">
                  {debit > 0 ? (
                    <span className="num font-semibold text-emerald-700 dark:text-emerald-400">
                      +{formatIDR(debit)}
                    </span>
                  ) : null}
                  {credit > 0 ? (
                    <span className="num font-semibold text-rose-700 dark:text-rose-400">
                      -{formatIDR(credit)}
                    </span>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      </DataList>
    </div>
  );
}
