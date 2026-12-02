import Link from "next/link";
import { HandCoins } from "lucide-react";
import { withCompanyReadOnly } from "@/db/tenant";
import { requirePermissionPage } from "@/lib/session";
import { can } from "@/lib/permissions";
import { d, formatIDR } from "@/lib/money";
import { formatMonth, todayISO } from "@/lib/format";
import { PageHeader } from "@/components/blocks/page-header";
import { SummaryStrip } from "@/components/blocks/summary-strip";
import { getPayrollPageData, listCompanyUserOptions } from "@/server/hr";
import { getPayrollStatutoryPreflight } from "@/server/payroll-indonesia";
import { EmployeeForm } from "@/components/akuntansi/payroll-panel";
import { PayrollWorkspace } from "@/components/akuntansi/payroll-workspace";

export const metadata = { title: "Karyawan & Gaji" };
export const dynamic = "force-dynamic";

/**
 * Halaman utama HR untuk mengelola daftar karyawan, memproses gaji bulanan,
 * dan memantau riwayat penggajian dalam tab yang terpisah rapi.
 */
export default async function PayrollPage() {
  const ctx = await requirePermissionPage("payroll.view");
  const manageable = can(ctx, "payroll.manage");
  const canSeeSalary = can(ctx, "payroll.salary") || manageable;

  const data = await withCompanyReadOnly(ctx.company.id, (tx) =>
    getPayrollPageData(tx, ctx.company.id),
  );
  const canManageUsers = can(ctx, "users.manage");
  const userOptions = canManageUsers
    ? await withCompanyReadOnly(ctx.company.id, (tx) =>
        listCompanyUserOptions(tx, ctx.company.id),
      )
    : [];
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
  const suggestedCode = `EMP-${String(data.staff.length + 1).padStart(3, "0")}`;
  const linkedUserByUserId = Object.fromEntries(
    data.staff
      .filter((row) => Boolean(row.userId))
      .map((row) => [row.userId as string, { employeeId: row.id, employeeName: row.name }]),
  );

  return (
    <div>
      <PageHeader
        eyebrow="HR"
        title="Karyawan & gaji"
        description="Kelola data karyawan, proses gaji bulanan, dan pantau riwayat pembayaran."
        actions={
          <div className="flex items-center gap-2">
            <Link
              href="/app/akuntansi/kasbon"
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-[12px] font-medium transition-colors hover:bg-muted"
            >
              <HandCoins className="size-3.5" /> Kasbon & klaim
            </Link>
            {manageable ? (
              <EmployeeForm
                orgOptions={data.orgOptions}
                userOptions={userOptions}
                canManageUsers={canManageUsers}
                suggestedCode={suggestedCode}
                linkedUserByUserId={linkedUserByUserId}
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
            label: "Total gaji kotor / bulan",
            value: canSeeSalary ? formatIDR(monthlyGross) : "Dirahasiakan",
            hint: canSeeSalary ? "Pokok + tunjangan tetap" : "Butuh izin lihat angka gaji",
          },
          {
            label: "Perkiraan gaji bersih / bulan",
            value: canSeeSalary ? formatIDR(monthlyNet) : "Dirahasiakan",
            hint: canSeeSalary ? "Setelah potongan tetap" : "Butuh izin lihat angka gaji",
          },
          {
            label: "Riwayat penggajian",
            value: data.runs.length,
            hint:
              data.runs.length > 0
                ? `Terakhir ${formatMonth(data.runs[0].period)}`
                : "Belum ada periode diproses",
          },
        ]}
      />

      <PayrollWorkspace
        defaultPeriod={todayISO().slice(0, 7)}
        manageable={manageable}
        canSeeSalary={canSeeSalary}
        canManageUsers={canManageUsers}
        userOptions={userOptions}
        orgOptions={data.orgOptions}
        preflightWarnings={preflightWarnings}
        advanceProposals={
          manageable
            ? data.advanceProposals.map((row) => ({
                employeeId: row.employeeId,
                employeeName: row.employeeName,
                openTotal: row.openTotal,
                proposed: row.proposed,
              }))
            : []
        }
        staff={data.staff.map((row) => ({
          id: row.id,
          code: row.code,
          name: row.name,
          position: row.position,
          baseSalary: canSeeSalary ? row.baseSalary : "0",
          allowances: canSeeSalary ? row.allowances : "0",
          deductions: canSeeSalary ? row.deductions : "0",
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
        }))}
        runs={data.runs.map((run) => ({
          id: run.id,
          number: run.number,
          period: run.period,
          kind: run.kind,
          status: run.status,
          totalGross: canSeeSalary ? run.totalGross : "0",
          totalDeductions: canSeeSalary ? run.totalDeductions : "0",
          totalNet: canSeeSalary ? run.totalNet : "0",
          totalPph21: canSeeSalary ? run.totalPph21 : "0",
          totalStatutoryEmployee: canSeeSalary ? run.totalStatutoryEmployee : "0",
          totalAdvanceDeductions: canSeeSalary ? run.totalAdvanceDeductions : "0",
          totalLoanDeductions: canSeeSalary ? run.totalLoanDeductions : "0",
        }))}
      />
    </div>
  );
}
