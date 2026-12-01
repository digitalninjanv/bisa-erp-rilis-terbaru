import Link from "next/link";
import { HandCoins, Users } from "lucide-react";
import { withCompanyReadOnly } from "@/db/tenant";
import { requirePermissionPage } from "@/lib/session";
import { can } from "@/lib/permissions";
import { d, formatIDR } from "@/lib/money";
import { formatMonth, todayISO } from "@/lib/format";
import { PageHeader } from "@/components/blocks/page-header";
import { SummaryStrip } from "@/components/blocks/summary-strip";
import { StatusBadge } from "@/components/blocks/status-badge";
import { EmptyState } from "@/components/blocks/empty-state";
import { DataList } from "@/components/blocks/data-list";
import { TableScroll } from "@/components/blocks/table-scroll";
import { getPayrollPageData, listCompanyUserOptions } from "@/server/hr";
import { getPayrollStatutoryPreflight } from "@/server/payroll-indonesia";
import { EmployeeForm, PayrollVoidButton } from "@/components/akuntansi/payroll-panel";
import { PayrollWizard } from "@/components/akuntansi/payroll-wizard";

export const metadata = { title: "Payroll" };
export const dynamic = "force-dynamic";

/**
 * Satu halaman sederhana untuk direktori karyawan, komponen gaji,
 * pemrosesan payroll bulanan, dan riwayat run.
 */
export default async function PayrollPage() {
  const ctx = await requirePermissionPage("payroll.view");
  const manageable = can(ctx, "payroll.manage");
  // A-28 Tahap 5 (H-HR-01): angka gaji level field — hanya tampil
  // bagi pemegang payroll.salary; pemegang payroll.manage tetap
  // melihat angka yang ia proses (permukaan operasionalnya).
  // Pemegang payroll.view saja melihat struktur (nama, jabatan,
  // status, periode) tanpa satu pun nominal gaji.
  const canSeeSalary = can(ctx, "payroll.salary") || manageable;

  const data = await withCompanyReadOnly(ctx.company.id, (tx) =>
    getPayrollPageData(tx, ctx.company.id),
  );
  // PAY-09: tautan akun login hanya ditampilkan kepada pemegang
  // users.manage — payroll.manage saja tidak boleh mengubah relasi akun.
  const canManageUsers = can(ctx, "users.manage");
  const userOptions = canManageUsers
    ? await withCompanyReadOnly(ctx.company.id, (tx) =>
        listCompanyUserOptions(tx, ctx.company.id),
      )
    : [];
  // PAY-07: preflight statutory periode berjalan (mis. batas upah JP
  // tahun berjalan belum diverifikasi). Peringatan tampil eksplisit;
  // tabel TER/Pasal 17 yang rusak akan memblokir proses di server.
  const preflight = await withCompanyReadOnly(ctx.company.id, (tx) =>
    getPayrollStatutoryPreflight(tx, ctx.company.id, todayISO().slice(0, 7)),
  );
  const preflightWarnings = preflight.issues.map((issue) => issue.message);

  const active = data.staff.filter((row) => row.isActive);
  const monthlyGross = active.reduce(
    (acc, row) => acc.plus(d(row.baseSalary)).plus(d(row.allowances)),
    d(0),
  );
  const monthlyNet = active.reduce(
    (acc, row) => acc.plus(d(row.baseSalary)).plus(d(row.allowances)).minus(d(row.deductions)),
    d(0),
  );

  return (
    <div>
      <PageHeader
        title="Karyawan"
        description="Data karyawan, gaji bulanan, dan riwayat pembayaran di satu tempat."
        actions={
          <div className="flex items-center gap-2">
            <Link
              href="/app/akuntansi/kasbon"
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-[12px] font-medium transition-colors hover:bg-muted"
            >
              <HandCoins className="size-3.5" /> Kasbon karyawan
            </Link>
            {manageable ? (
              <EmployeeForm
                orgOptions={data.orgOptions}
                userOptions={userOptions}
                canManageUsers={canManageUsers}
              />
            ) : null}
          </div>
        }
      />

      <SummaryStrip
        items={[
          {
            label: "Karyawan aktif",
            value: active.length,
            hint: `${data.staff.length} total karyawan`,
          },
          {
            label: "Gaji kotor / bulan",
            value: canSeeSalary ? formatIDR(monthlyGross) : "Dirahasiakan",
            hint: canSeeSalary ? "Pokok + tunjangan tetap" : "Butuh izin lihat angka gaji",
          },
          {
            label: "Perkiraan gaji / bulan",
            value: canSeeSalary ? formatIDR(monthlyNet) : "Dirahasiakan",
            hint: canSeeSalary ? "Setelah potongan tetap, sebelum cicilan kasbon" : "Butuh izin lihat angka gaji",
          },
          {
            label: "Payroll diproses",
            value: data.runs.length,
            hint:
              data.runs.length > 0
                ? `Terakhir ${formatMonth(data.runs[0].period)}`
                : "Belum ada periode diproses",
          },
        ]}
      />

      {preflightWarnings.length > 0 ? (
        <div className="mt-4 rounded-lg border border-amber-300/60 bg-amber-50 px-4 py-3 text-[12px] dark:bg-amber-950/30">
          <p className="font-semibold">Preflight konfigurasi payroll</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground">
            {preflightWarnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {manageable ? (
        <div className="mt-4 mb-4">
          <PayrollWizard
            defaultPeriod={todayISO().slice(0, 7)}
            processedRuns={data.runs
              .filter((run) => run.kind === "regular" && run.status !== "void")
              .map((run) => ({ id: run.id, number: run.number, period: run.period }))}
            advanceProposals={data.advanceProposals.map((row) => ({
              employeeId: row.employeeId,
              employeeName: row.employeeName,
              openTotal: row.openTotal,
              proposed: row.proposed,
            }))}
            staff={data.staff.map((row) => ({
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

      <h2 className="mb-2 mt-5 text-[13px] font-semibold">Daftar karyawan</h2>
      <DataList density="compact"
        isEmpty={data.staff.length === 0}
        empty={
          <EmptyState
            title="Belum ada karyawan"
            description={manageable ? "Tambahkan karyawan untuk memulai proses payroll." : "Peran Anda dapat melihat; karyawan dikelola oleh peran dengan izin mengelola payroll."}
            icon={<Users className="size-5" />}
          />
        }
      >
        <div className="divide-y divide-border/70 lg:hidden">
          {data.staff.map((row) => {
            const net = d(row.baseSalary).plus(d(row.allowances)).minus(d(row.deductions));
            return (
              <div key={row.id} className="flex items-start justify-between gap-3 p-4">
                <div className="min-w-0 space-y-1">
                  <Link href={`/app/akuntansi/karyawan/${row.id}`} className="block truncate text-[13px] font-semibold hover:underline">
                    {row.name}
                  </Link>
                  <p className="num text-[11px] text-muted-foreground">{row.code} · {row.position ?? "—"}</p>
                  {canSeeSalary ? <p className="num text-[11px] text-muted-foreground">Bersih {formatIDR(net)}</p> : null}
                  <StatusBadge status={row.isActive ? "active" : "inactive"} />
                </div>
                {manageable ? (
                  <EmployeeForm
                    employee={{
                      id: row.id,
                      code: row.code,
                      name: row.name,
                      position: row.position,
                      baseSalary: row.baseSalary,
                      allowances: row.allowances,
                      deductions: row.deductions,
                      joinedAt: row.joinedAt,
                      isActive: row.isActive,
                      nik: row.nik,
                      npwp: row.npwp,
                      ptkpStatus: row.ptkpStatus,
                      contractType: row.contractType,
                      jkkRiskClass: row.jkkRiskClass,
                      workRegionCode: row.workRegionCode,
                      departmentId: row.departmentId,
                      positionId: row.positionId,
                      managerEmployeeId: row.managerEmployeeId,
                      branchId: row.branchId,
                      contractStart: row.contractStart,
                      contractEnd: row.contractEnd,
                      statutoryEnrollments: data.enrollmentsByEmployee.get(row.id) ?? {},
                    }}
                    orgOptions={data.orgOptions}
                  />
                ) : null}
              </div>
            );
          })}
        </div>
        <TableScroll label="Tabel daftar karyawan payroll" className="hidden lg:block">
          <table className="data-table">
            <thead>
              <tr>
                <th>Karyawan</th>
                <th className="hidden md:table-cell">Jabatan</th>
                {canSeeSalary ? (
                  <>
                    <th className="hidden text-right lg:table-cell">Pokok</th>
                    <th className="hidden text-right xl:table-cell">Tunjangan</th>
                    <th className="hidden text-right lg:table-cell">Potongan</th>
                    <th className="hidden text-right md:table-cell">Bersih</th>
                  </>
                ) : null}
                <th className="hidden md:table-cell">Status</th>
                {manageable ? <th className="text-right">Aksi</th> : null}
              </tr>
            </thead>
            <tbody>
              {data.staff.map((row) => {
                const net = d(row.baseSalary).plus(d(row.allowances)).minus(d(row.deductions));
                return (
                  <tr key={row.id}>
                    <td>
                      <Link href={`/app/akuntansi/karyawan/${row.id}`} className="text-[12px] font-medium transition-colors hover:underline">
                        {row.name}
                      </Link>
                      <span className="num ml-1.5 text-[11px] text-muted-foreground">{row.code}</span>
                      <span
                        className={`ml-1.5 text-[11px] font-medium md:hidden ${
                          row.isActive ? "text-tone-green" : "text-muted-foreground"
                        }`}
                      >
                        {row.isActive ? "Aktif" : "Nonaktif"}
                      </span>
                      {canSeeSalary ? (
                        <span className="num block text-[11px] text-muted-foreground md:hidden">
                          Bersih {formatIDR(net)}
                        </span>
                      ) : null}
                    </td>
                    <td className="hidden text-[11px] text-muted-foreground md:table-cell">{row.position ?? "—"}</td>
                    {canSeeSalary ? (
                      <>
                        <td className="num hidden text-right text-[11px] lg:table-cell">{formatIDR(row.baseSalary)}</td>
                        <td className="num hidden text-right text-[11px] xl:table-cell">{formatIDR(row.allowances)}</td>
                        <td className="num hidden text-right text-[11px] lg:table-cell">{formatIDR(row.deductions)}</td>
                        <td className="num hidden text-right font-medium md:table-cell">{formatIDR(net)}</td>
                      </>
                    ) : null}
                    <td className="hidden md:table-cell">
                      <StatusBadge status={row.isActive ? "active" : "inactive"} />
                    </td>
                    {manageable ? (
                      <td className="text-right">
                        <EmployeeForm
                          employee={{
                            id: row.id,
                            code: row.code,
                            name: row.name,
                            position: row.position,
                            baseSalary: row.baseSalary,
                            allowances: row.allowances,
                            deductions: row.deductions,
                            joinedAt: row.joinedAt,
                            isActive: row.isActive,
                            nik: row.nik,
                            npwp: row.npwp,
                            ptkpStatus: row.ptkpStatus,
                            contractType: row.contractType,
                            jkkRiskClass: row.jkkRiskClass,
                            workRegionCode: row.workRegionCode,
                            departmentId: row.departmentId,
                            positionId: row.positionId,
                            managerEmployeeId: row.managerEmployeeId,
                            branchId: row.branchId,
                            contractStart: row.contractStart,
                            contractEnd: row.contractEnd,
                            userId: row.userId,
                            statutoryEnrollments: data.enrollmentsByEmployee.get(row.id) ?? {},
                          }}
                          orgOptions={data.orgOptions}
                          userOptions={userOptions}
                          canManageUsers={canManageUsers}
                        />
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableScroll>
      </DataList>

      <h2 className="mb-2 mt-5 text-[13px] font-semibold">Riwayat payroll</h2>
      <DataList density="compact"
        isEmpty={data.runs.length === 0}
        empty={
          <EmptyState
            size="compact"
            title="Belum ada payroll diproses"
            description={manageable ? "Jalankan payroll pertama lewat wizard di atas." : "Run payroll yang diproses akan tampil di sini."}
          />
        }
      >
        <div className="divide-y divide-border/70 lg:hidden">
          {data.runs.map((run) => (
            <div key={run.id} className="space-y-1.5 p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <Link href={`/app/akuntansi/payroll/${run.id}`} className="num text-[13px] font-semibold text-primary hover:underline">
                    {run.number}
                  </Link>
                  <p className="text-[11px] text-muted-foreground">
                    {formatMonth(run.period)}{run.kind === "final" ? " · pembayaran akhir" : ""}
                  </p>
                </div>
                <StatusBadge status={run.status} label={run.status === "paid" ? "Dibayar" : run.status === "void" ? "Dibatalkan" : undefined} />
              </div>
              {canSeeSalary ? (
                <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                  <span className="num">Bruto {formatIDR(run.totalGross)}</span>
                  <span className="num font-semibold text-foreground">Bersih {formatIDR(run.totalNet)}</span>
                </div>
              ) : null}
              {canSeeSalary ? (
                <p className="num text-[10px] text-muted-foreground">
                  Potongan tetap {formatIDR(run.totalDeductions)}
                  {Number(run.totalStatutoryEmployee) > 0
                    ? ` · BPJS ${formatIDR(run.totalStatutoryEmployee)}`
                    : ""}
                  {Number(run.totalPph21) !== 0 ? ` · PPh 21 ${formatIDR(run.totalPph21)}` : ""}
                  {Number(run.totalAdvanceDeductions) > 0
                    ? ` · Kasbon ${formatIDR(run.totalAdvanceDeductions)}`
                    : ""}
                  {Number(run.totalLoanDeductions) > 0
                    ? ` · Pinjaman ${formatIDR(run.totalLoanDeductions)}`
                    : ""}
                </p>
              ) : null}
              {manageable && run.status === "posted" ? (
                <div className="flex justify-end">
                  <PayrollVoidButton asMenu id={run.id} number={run.number} />
                </div>
              ) : null}
            </div>
          ))}
        </div>
        <TableScroll label="Tabel riwayat payroll" className="hidden lg:block">
          <table className="data-table">
            <thead>
              <tr>
                <th>Periode</th>
                <th>Nomor</th>
                {canSeeSalary ? (
                  <>
                    <th className="text-right">Bruto</th>
                    <th className="text-right">Potongan</th>
                    <th className="text-right">Bersih</th>
                  </>
                ) : null}
                <th>Status</th>
                {manageable ? <th className="text-right">Aksi</th> : null}
              </tr>
            </thead>
            <tbody>
              {data.runs.map((run) => (
                <tr key={run.id}>
                  {/* A-28 UI-4 (UX-C02): tautan detail menempel pada
                      NOMOR run seperti semua daftar dokumen lain —
                      periode kembali menjadi teks polos. */}
                  <td className="text-[12px] font-medium">
                    {formatMonth(run.period)}
                    {run.kind === "final" ? (
                      <span className="ml-1.5 text-[11px] font-normal text-muted-foreground">pembayaran akhir</span>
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
                      <td className="num text-right text-[12px]">{formatIDR(run.totalGross)}</td>
                      <td className="num text-right text-[12px]">
                        {formatIDR(run.totalDeductions)}
                        {Number(run.totalPph21) !== 0 ? (
                          <span className="block text-[11px] font-normal text-muted-foreground">PPh 21 {formatIDR(run.totalPph21)}</span>
                        ) : null}
                        {Number(run.totalStatutoryEmployee) > 0 ? (
                          <span className="block text-[11px] font-normal text-muted-foreground">BPJS pekerja {formatIDR(run.totalStatutoryEmployee)}</span>
                        ) : null}
                        {Number(run.totalAdvanceDeductions) > 0 ? (
                          <span className="block text-[11px] font-normal text-muted-foreground">Kasbon {formatIDR(run.totalAdvanceDeductions)}</span>
                        ) : null}
                        {Number(run.totalLoanDeductions) > 0 ? (
                          <span className="block text-[11px] font-normal text-muted-foreground">Pinjaman {formatIDR(run.totalLoanDeductions)}</span>
                        ) : null}
                      </td>
                      <td className="num text-right text-[12px] font-semibold">{formatIDR(run.totalNet)}</td>
                    </>
                  ) : null}
                  <td>
                    <StatusBadge
                      status={run.status}
                      label={run.status === "paid" ? "Dibayar" : run.status === "void" ? "Dibatalkan" : undefined}
                    />
                  </td>
                  {manageable ? (
                    <td className="text-right">
                      {run.status === "posted" ? <PayrollVoidButton asMenu id={run.id} number={run.number} /> : null}
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      </DataList>
    </div>
  );
}
