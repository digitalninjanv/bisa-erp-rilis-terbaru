"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Search, Users } from "lucide-react";
import { d, formatIDR } from "@/lib/money";
import { computeTotalPayrollDeductions } from "@/lib/nomenclature";
import { formatMonth } from "@/lib/format";
import { DataList } from "@/components/blocks/data-list";
import { EmptyState } from "@/components/blocks/empty-state";
import { StatusBadge } from "@/components/blocks/status-badge";
import { TableScroll } from "@/components/blocks/table-scroll";
import { HrTabBar } from "@/components/akuntansi/hr/hr-tabs";
import {
  DeleteEmployeeButton,
  EmployeeForm,
  PayrollVoidButton,
  SyncUsersModal,
  type Employee,
  type EmployeeOrgOptions,
  type LinkableUser,
  type AdvanceProposalRow,
} from "@/components/akuntansi/payroll-panel";
import { PayrollWizard, type PayrollProcessedRun } from "@/components/akuntansi/payroll-wizard";

export type PayrollWorkspaceRun = {
  id: string;
  number: string;
  period: string;
  kind: string;
  status: string;
  totalGross: string;
  totalDeductions: string;
  totalNet: string;
  totalPph21: string;
  totalStatutoryEmployee: string;
  totalAdvanceDeductions: string;
  totalLoanDeductions: string;
};

type TabId = "staff" | "run" | "history";

export function PayrollWorkspace({
  staff,
  runs,
  advanceProposals,
  orgOptions,
  userOptions,
  canManageUsers,
  manageable,
  canSeeSalary,
  defaultPeriod,
  preflightWarnings,
}: {
  staff: Employee[];
  runs: PayrollWorkspaceRun[];
  advanceProposals: AdvanceProposalRow[];
  orgOptions?: EmployeeOrgOptions;
  userOptions: LinkableUser[];
  canManageUsers: boolean;
  manageable: boolean;
  canSeeSalary: boolean;
  defaultPeriod: string;
  preflightWarnings: string[];
}) {
  const [tab, setTab] = useState<TabId>("staff");
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"active" | "all" | "inactive">("active");

  const filteredStaff = useMemo(() => {
    const q = query.trim().toLowerCase();
    return staff.filter((row) => {
      if (statusFilter === "active" && !row.isActive) return false;
      if (statusFilter === "inactive" && row.isActive) return false;
      if (!q) return true;
      return (
        row.name.toLowerCase().includes(q) ||
        row.code.toLowerCase().includes(q) ||
        (row.position ?? "").toLowerCase().includes(q)
      );
    });
  }, [staff, query, statusFilter]);

  const linkedUserByUserId = useMemo(() => {
    const map: Record<string, { employeeId: string; employeeName: string }> = {};
    for (const row of staff) {
      if (row.userId) {
        map[row.userId] = { employeeId: row.id, employeeName: row.name };
      }
    }
    return map;
  }, [staff]);

  const userById = useMemo(
    () => new Map(userOptions.map((u) => [u.id, u])),
    [userOptions],
  );

  const unlinkedUsers = useMemo(
    () => userOptions.filter((u) => !linkedUserByUserId[u.id]),
    [userOptions, linkedUserByUserId],
  );

  const processedRuns: PayrollProcessedRun[] = useMemo(
    () =>
      runs
        .filter((run) => run.kind === "regular" && run.status !== "void")
        .map((run) => ({ id: run.id, number: run.number, period: run.period })),
    [runs],
  );

  const tabs = [
    { id: "staff" as const, label: "Daftar karyawan", badge: staff.length },
    ...(manageable ? [{ id: "run" as const, label: "Proses gaji" }] : []),
    { id: "history" as const, label: "Riwayat gaji", badge: runs.length },
  ];

  return (
    <div className="mt-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <HrTabBar
          label="Navigasi karyawan dan gaji"
          tabs={tabs}
          active={tab}
          onChange={setTab}
        />
        {manageable && tab === "staff" ? (
          <button
            type="button"
            onClick={() => setTab("run")}
            className="inline-flex h-8 items-center rounded-md bg-primary px-3 text-[12px] font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Proses gaji bulan ini →
          </button>
        ) : null}
      </div>

      {tab === "staff" ? (
        <div role="tabpanel" aria-labelledby="hr-tab-staff" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Cari nama, kode, atau jabatan…"
                aria-label="Cari karyawan"
                className="h-9 w-full rounded-md border border-border bg-background pl-8 pr-3 text-[12px] outline-none focus:border-primary"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {canManageUsers && manageable && unlinkedUsers.length > 0 ? (
                <SyncUsersModal unlinkedUsers={unlinkedUsers} nextCodeStart={staff.length + 1} />
              ) : null}
              <div className="inline-flex rounded-md border border-border bg-card p-0.5 text-[11px]">
                {(
                  [
                    ["active", "Aktif"],
                    ["all", "Semua"],
                    ["inactive", "Nonaktif"],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setStatusFilter(value)}
                    className={`rounded px-2.5 py-1 font-medium transition-colors ${
                      statusFilter === value
                        ? "bg-muted text-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <DataList
            density="compact"
            isEmpty={filteredStaff.length === 0}
            empty={
              <EmptyState
                title={staff.length === 0 ? "Belum ada karyawan" : "Karyawan tidak ditemukan"}
                description={
                  staff.length === 0
                    ? manageable
                      ? "Klik tombol \"Karyawan baru\" di kanan atas untuk menambahkan data pertama."
                      : "Daftar karyawan akan tampil di sini."
                    : "Coba ubah kata kunci pencarian atau filter status."
                }
                icon={<Users className="size-5" />}
              />
            }
          >
            <div className="divide-y divide-border/70 lg:hidden">
              {filteredStaff.map((row) => {
                const net = canSeeSalary
                  ? d(row.baseSalary).plus(d(row.allowances)).minus(d(row.deductions))
                  : null;
                const linkedAccount = row.userId ? userById.get(row.userId) : undefined;
                return (
                  <div key={row.id} className="flex items-start justify-between gap-3 p-4">
                    <div className="min-w-0 space-y-1">
                      <Link
                        href={`/app/akuntansi/karyawan/${row.id}`}
                        className="block truncate text-[13px] font-semibold hover:underline"
                      >
                        {row.name}
                      </Link>
                      <p className="num text-[11px] text-muted-foreground">
                        {row.code} · {row.position ?? "—"}
                      </p>
                      {linkedAccount ? (
                        <p className="truncate text-[11px] text-primary">
                          Akun: {linkedAccount.email} ({linkedAccount.role})
                        </p>
                      ) : null}
                      {net ? (
                        <p className="num text-[11px] text-muted-foreground">
                          Gaji bersih {formatIDR(net)}
                        </p>
                      ) : null}
                      <StatusBadge status={row.isActive ? "active" : "inactive"} />
                    </div>
                    {manageable ? (
                      <div className="flex shrink-0 items-center gap-1">
                        <EmployeeForm
                          employee={row}
                          orgOptions={orgOptions}
                          userOptions={userOptions}
                          canManageUsers={canManageUsers}
                          linkedUserByUserId={linkedUserByUserId}
                        />
                        <DeleteEmployeeButton id={row.id} name={row.name} />
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
            <TableScroll label="Tabel daftar karyawan" className="hidden lg:block">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Karyawan</th>
                    <th>Jabatan</th>
                    {canSeeSalary ? (
                      <>
                        <th className="text-right">Gaji pokok</th>
                        <th className="text-right">Tunjangan</th>
                        <th className="text-right">Potongan</th>
                        <th className="text-right">Perkiraan bersih</th>
                      </>
                    ) : null}
                    <th>Status</th>
                    {manageable ? <th className="text-right">Aksi</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {filteredStaff.map((row) => {
                    const net = canSeeSalary
                      ? d(row.baseSalary).plus(d(row.allowances)).minus(d(row.deductions))
                      : null;
                    const linkedAccount = row.userId ? userById.get(row.userId) : undefined;
                    return (
                      <tr key={row.id}>
                        <td>
                          <Link
                            href={`/app/akuntansi/karyawan/${row.id}`}
                            className="text-[12px] font-medium transition-colors hover:underline"
                          >
                            {row.name}
                          </Link>
                          <span className="num ml-1.5 text-[11px] text-muted-foreground">
                            {row.code}
                          </span>
                          {linkedAccount ? (
                            <span className="block text-[11px] text-primary">
                              {linkedAccount.email} · {linkedAccount.role}
                            </span>
                          ) : null}
                        </td>
                        <td className="text-[11px] text-muted-foreground">{row.position ?? "—"}</td>
                        {canSeeSalary && net ? (
                          <>
                            <td className="num text-right text-[11px]">
                              {formatIDR(row.baseSalary)}
                            </td>
                            <td className="num text-right text-[11px]">
                              {formatIDR(row.allowances)}
                            </td>
                            <td className="num text-right text-[11px]">
                              {formatIDR(row.deductions)}
                            </td>
                            <td className="num text-right text-[12px] font-medium">
                              {formatIDR(net)}
                            </td>
                          </>
                        ) : null}
                        <td>
                          <StatusBadge status={row.isActive ? "active" : "inactive"} />
                        </td>
                        {manageable ? (
                          <td className="text-right">
                            <div className="inline-flex items-center justify-end gap-1">
                              <EmployeeForm
                                employee={row}
                                orgOptions={orgOptions}
                                userOptions={userOptions}
                                canManageUsers={canManageUsers}
                                linkedUserByUserId={linkedUserByUserId}
                              />
                              <DeleteEmployeeButton id={row.id} name={row.name} />
                            </div>
                          </td>
                        ) : null}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableScroll>
          </DataList>
        </div>
      ) : null}

      {tab === "run" && manageable ? (
        <div role="tabpanel" aria-labelledby="hr-tab-run" className="space-y-3">
          {preflightWarnings.length > 0 ? (
            <div className="rounded-lg border border-amber-300/60 bg-amber-50 px-4 py-3 text-[12px] dark:bg-amber-950/30">
              <p className="font-semibold">Hal yang perlu diperhatikan sebelum proses gaji</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground">
                {preflightWarnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            </div>
          ) : null}
          <PayrollWizard
            defaultPeriod={defaultPeriod}
            processedRuns={processedRuns}
            advanceProposals={advanceProposals}
            staff={staff.map((row) => ({
              id: row.id,
              code: row.code,
              name: row.name,
              position: row.position,
              baseSalary: row.baseSalary,
              allowances: row.allowances,
              deductions: row.deductions,
              isActive: row.isActive,
            }))}
          />
        </div>
      ) : null}

      {tab === "history" ? (
        <div role="tabpanel" aria-labelledby="hr-tab-history">
          <DataList
            density="compact"
            isEmpty={runs.length === 0}
            empty={
              <EmptyState
                size="compact"
                title="Belum ada gaji yang diproses"
                description={
                  manageable
                    ? "Buka tab \"Proses gaji\" untuk menjalankan penggajian pertama."
                    : "Riwayat gaji yang diproses akan tampil di sini."
                }
              />
            }
          >
            <div className="divide-y divide-border/70 lg:hidden">
              {runs.map((run) => (
                <div key={run.id} className="space-y-1.5 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <Link
                        href={`/app/akuntansi/payroll/${run.id}`}
                        className="num text-[13px] font-semibold text-primary hover:underline"
                      >
                        {run.number}
                      </Link>
                      <p className="text-[11px] text-muted-foreground">
                        {formatMonth(run.period)}
                        {run.kind === "final" ? " · gaji akhir" : ""}
                      </p>
                    </div>
                    <StatusBadge
                      status={run.status}
                      label={
                        run.status === "paid"
                          ? "Sudah dibayar"
                          : run.status === "void"
                            ? "Dibatalkan"
                            : "Belum dibayar"
                      }
                    />
                  </div>
                  {canSeeSalary ? (
                    <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                      <span className="num">Kotor {formatIDR(run.totalGross)}</span>
                      <span className="num font-semibold text-foreground">
                        Bersih {formatIDR(run.totalNet)}
                      </span>
                    </div>
                  ) : null}
                  {manageable && run.status === "posted" ? (
                    <div className="flex justify-end">
                      <PayrollVoidButton asMenu id={run.id} number={run.number} />
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
            <TableScroll label="Tabel riwayat gaji" className="hidden lg:block">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Periode</th>
                    <th>Nomor</th>
                    {canSeeSalary ? (
                      <>
                        <th className="text-right">Gaji kotor</th>
                        <th className="text-right">Total potongan</th>
                        <th className="text-right">Gaji bersih</th>
                      </>
                    ) : null}
                    <th>Status</th>
                    {manageable ? <th className="text-right">Aksi</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {runs.map((run) => (
                    <tr key={run.id}>
                      <td className="text-[12px] font-medium">
                        {formatMonth(run.period)}
                        {run.kind === "final" ? (
                          <span className="ml-1.5 text-[11px] font-normal text-muted-foreground">
                            gaji akhir
                          </span>
                        ) : null}
                      </td>
                      <td className="num text-[11px]">
                        <Link
                          href={`/app/akuntansi/payroll/${run.id}`}
                          className="font-medium text-primary transition-colors hover:underline"
                        >
                          {run.number}
                        </Link>
                      </td>
                      {canSeeSalary ? (
                        <>
                          <td className="num text-right text-[12px]">
                            {formatIDR(run.totalGross)}
                          </td>
                          <td className="num text-right text-[12px]">
                            {formatIDR(computeTotalPayrollDeductions(run))}
                          </td>
                          <td className="num text-right text-[12px] font-semibold">
                            {formatIDR(run.totalNet)}
                          </td>
                        </>
                      ) : null}
                      <td>
                        <StatusBadge
                          status={run.status}
                          label={
                            run.status === "paid"
                              ? "Sudah dibayar"
                              : run.status === "void"
                                ? "Dibatalkan"
                                : "Belum dibayar"
                          }
                        />
                      </td>
                      {manageable ? (
                        <td className="text-right">
                          {run.status === "posted" ? (
                            <PayrollVoidButton asMenu id={run.id} number={run.number} />
                          ) : null}
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableScroll>
          </DataList>
        </div>
      ) : null}
    </div>
  );
}
