import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { and, eq } from "drizzle-orm";
import { adminDb, adminSql } from "@/db/admin";
import {
  account,
  attendanceRecords,
  companySettings,
  employees,
  leaveTypes,
  member,
  organization,
  payrollItemLines,
  payrollRuns,
  payrollStatutorySettings,
  user,
} from "@/db/schema";
import { withCompany, withCompanyReadOnly } from "@/db/tenant";
import {
  previewPayrollAction,
  runPayrollAction,
  voidPayrollRunAction,
} from "@/server/actions/hr/payroll";
import { createEmployeeAdvance } from "@/server/employee-advances";
import { createEmployeeLoan } from "@/server/employee-loans";
import { ensureFiscalPeriods, seedChartOfAccounts } from "@/server/accounting";
import {
  decideLeaveRequestAction,
  submitLeaveRequestAction,
} from "@/server/actions/hr/cuti-lembur";
import { seedPayrollIndonesiaDefaults } from "@/server/payroll-indonesia";
import {
  EMPLOYEE_IDENTITY_LINE_CODE,
  ensureDefaultLeaveTypes,
  getPayrollRecap,
  getPayrollRunDetail,
  getPayrollSlipData,
  listRecentAttendance,
  setHrParameter,
  summarizePayrollRecap,
} from "@/server/hr";
import { GET as exportPayroll } from "@/app/api/export/payroll/route";
import PayrollSlipsPrintPage from "@/app/app/akuntansi/(hr)/payroll/[id]/cetak/page";
import PayrollDetailPage from "@/app/app/akuntansi/(hr)/payroll/[id]/page";
import {
  buildAttendanceDrafts,
  fillMissingAttendance,
} from "@/components/akuntansi/hr/attendance-drafts";
import { AttendanceBatchForm } from "@/components/akuntansi/hr/attendance";
import { d } from "@/lib/money";
import { wipeCompanyFixture } from "../helpers/wipe-company";

/**
 * Remediasi audit 2026-11-30 — HR-11..HR-15.
 *
 * - HR-11: slip/rekap memakai snapshot identitas & PTKP saat run.
 * - HR-12: rekap setoran lengkap (kasbon, pinjaman, bruto pajak) dan
 *   JKP dipisah dari beban kas; halaman & ekspor memakai angka sama.
 * - HR-13: pratinjau server menampilkan seluruh potongan dan angkanya
 *   identik dengan run yang diposting.
 * - HR-14: run void ditolak diekspor dan slipnya bertanda DIBATALKAN.
 * - HR-15: absensi >100 karyawan memuat semua record; cuti/alpa tidak
 *   tertimpa bulk-fill.
 */

const state = vi.hoisted(() => ({
  org: "01900000-0000-7000-8000-00000000a001",
  user: "01900000-0000-7000-8000-00000000a010",
}));

vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => undefined, push: () => undefined, replace: () => undefined }),
  usePathname: () => "/app/akuntansi/hr/absensi",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/session", () => {
  const ctx = async () => ({
    company: { id: state.org, name: "Audit HR", slug: "audit-hr" },
    user: { id: state.user, name: "Pemilik Audit HR", email: "owner@audit-hr.id" },
    role: "owner",
    permissions: ["payroll.view", "payroll.salary", "payroll.manage", "users.manage"],
    enabledModules: ["pos", "gudang", "akuntansi", "hr"],
  });
  return {
    requirePermission: ctx,
    requirePermissionInModule: ctx,
    requirePermissionPage: ctx,
    requireAuth: ctx,
  };
});

const ORG = state.org;
const OWNER = state.user;
const ATT_ORG = "01900000-0000-7000-8000-00000000a002";
const ATT_OWNER = "01900000-0000-7000-8000-00000000a012";
const PERIOD = "2026-11";
const F = {
  cash: "",
  advance: "",
  loan: "",
};

function expectMoney(actual: unknown, expected: unknown) {
  expect(d(actual as string).toFixed(2)).toBe(d(expected as string | number).toFixed(2));
}

async function wipeFixtures() {
  await wipeCompanyFixture(adminSql, ORG, [OWNER]);
  await wipeCompanyFixture(adminSql, ATT_ORG, [ATT_OWNER]);
}

async function seedOrg(orgId: string, slug: string, owner: string) {
  await adminDb.insert(user).values({
    id: owner,
    name: "Pemilik Audit HR",
    email: `owner-${slug}@payroll-hr-audit.id`,
    emailVerified: true,
    role: "owner",
  });
  await adminDb.insert(account).values({
    id: crypto.randomUUID(),
    accountId: owner,
    providerId: "credential",
    userId: owner,
  });
  await adminDb.insert(organization).values({
    id: orgId,
    name: `Audit HR ${slug}`,
    slug,
    createdAt: new Date(),
  });
  await adminDb.insert(member).values({
    id: crypto.randomUUID(),
    organizationId: orgId,
    userId: owner,
    role: "owner",
    createdAt: new Date(),
  });
  await adminDb.insert(companySettings).values({
    companyId: orgId,
    legalName: `Audit HR ${slug}`,
    roundingMode: "none",
    taxRate: "0",
    allowNegativeStock: false,
  });
}

async function bootstrapPayrollFixture() {
  await wipeFixtures();
  await seedOrg(ORG, "audit-hr-payroll", OWNER);
  const map = await withCompany(ORG, async (tx) => {
    const seeded = await seedChartOfAccounts(tx, ORG);
    await seedPayrollIndonesiaDefaults(tx, ORG);
    await tx
      .update(payrollStatutorySettings)
      .set({ isEnabled: true })
      .where(eq(payrollStatutorySettings.companyId, ORG));
    await ensureFiscalPeriods(tx, ORG, 2026);
    await tx.insert(employees).values([
      {
        companyId: ORG,
        code: "HR-A",
        name: "Ayu Snapshot",
        position: "Staf Lama",
        baseSalary: "10000000",
        allowances: "1000000",
        deductions: "250000",
        joinedAt: "2026-01-01",
        ptkpStatus: "TK/0",
        npwp: "09.123.456.7-890.201",
        isActive: true,
      },
      {
        companyId: ORG,
        code: "HR-B",
        name: "Budi Pinjaman",
        position: "Analis",
        baseSalary: "8000000",
        allowances: "0",
        deductions: "0",
        joinedAt: "2026-01-01",
        ptkpStatus: "K/1",
        npwp: "09.123.456.7-890.202",
        isActive: true,
      },
    ]);
    await ensureDefaultLeaveTypes(tx, ORG);
    await setHrParameter(tx, ORG, "unpaid_leave_payroll_enabled", "true", "2026-01-01");
    return seeded;
  });
  F.cash = map.cash;
  const people = await adminDb.select().from(employees).where(eq(employees.companyId, ORG));
  F.advance = people.find((row) => row.code === "HR-A")!.id;
  F.loan = people.find((row) => row.code === "HR-B")!.id;

  await withCompany(ORG, async (tx) => {
    await createEmployeeAdvance(tx, {
      companyId: ORG,
      userId: OWNER,
      employeeId: F.advance,
      date: "2026-11-02",
      amount: "3000000",
      accountId: F.cash,
      planMode: "fixed",
      planValue: "500000",
    });
    await createEmployeeLoan(tx, {
      companyId: ORG,
      userId: OWNER,
      employeeId: F.loan,
      date: "2026-11-02",
      amount: "6000000",
      accountId: F.cash,
      planMode: "fixed",
      planValue: "750000",
    });
  });

  // Satu hari cuti tidak berbayar (Senin, 9 Nov 2026) → potongan
  // bernama "Potongan cuti tidak berbayar" pada pratinjau.
  const leaveTypesForOrg = await adminDb
    .select()
    .from(leaveTypes)
    .where(eq(leaveTypes.companyId, ORG));
  const leaveType = leaveTypesForOrg.find((row) => row.code === "izin")!;
  const submitted = await submitLeaveRequestAction({
    employeeId: F.advance,
    leaveTypeId: leaveType.id,
    startDate: "2026-11-09",
    endDate: "2026-11-09",
    reason: "Keperluan keluarga",
  });
  expect(submitted.ok, JSON.stringify(submitted)).toBe(true);
  if (!submitted.ok) throw new Error(submitted.message);
  const decided = await decideLeaveRequestAction({ id: submitted.data.id, approve: true });
  expect(decided.ok, JSON.stringify(decided)).toBe(true);
}

async function bootstrapAttendanceFixture() {
  await seedOrg(ATT_ORG, "audit-hr-attendance", ATT_OWNER);
  const rows = Array.from({ length: 105 }, (_, index) => {
    const number = String(index + 1).padStart(3, "0");
    const leave = index === 103;
    const absent = index === 104;
    return {
      companyId: ATT_ORG,
      code: `ATT-${number}`,
      name: leave ? "ZZZ Cuti" : absent ? "ZZZ Alpa" : `Karyawan ${number}`,
      baseSalary: "1000000",
      isActive: true,
    };
  });
  const inserted = await adminDb
    .insert(employees)
    .values(rows)
    .returning({ id: employees.id, code: employees.code });
  const date = "2026-11-10";
  await adminDb.insert(attendanceRecords).values(
    inserted.map((row) => ({
      companyId: ATT_ORG,
      employeeId: row.id,
      date,
      status: row.code === "ATT-104" ? "leave" : row.code === "ATT-105" ? "absent" : "present",
      source: "manual",
    })),
  );
}

async function runPayroll() {
  const result = await runPayrollAction({ period: PERIOD });
  expect(result.ok, JSON.stringify(result)).toBe(true);
  if (!result.ok) throw new Error(result.message);
  return result.data;
}

async function getRun() {
  const [run] = await withCompanyReadOnly(ORG, (tx) =>
    tx
      .select()
      .from(payrollRuns)
      .where(and(eq(payrollRuns.companyId, ORG), eq(payrollRuns.period, PERIOD)))
      .limit(1),
  );
  return run;
}

describe("remediasi HR-11..HR-15", () => {
  beforeAll(async () => {
    await bootstrapPayrollFixture();
    await bootstrapAttendanceFixture();
  });
  afterAll(wipeFixtures);

  it("HR-13: pratinjau server menampilkan BPJS, PPh, kasbon, pinjaman, potongan lain dan cocok dengan run", async () => {
    const preview = await previewPayrollAction({ period: PERIOD });
    expect(preview.ok, JSON.stringify(preview)).toBe(true);
    if (!preview.ok) throw new Error(preview.message);

    expect(preview.data.items).toHaveLength(2);
    const ayu = preview.data.items.find((row) => row.employeeCode === "HR-A")!;
    const budi = preview.data.items.find((row) => row.employeeCode === "HR-B")!;

    expect(ayu.statutoryEmployee.map((line) => line.code)).toContain("bpjs_kes_employee");
    expect(d(ayu.pph21).gt(0)).toBe(true);
    expectMoney(ayu.advanceDeduction, 500_000);
    expectMoney(ayu.regularDeductions, 250_000);
    expect(ayu.namedDeductions.map((line) => line.code)).toContain("unpaid_leave");
    expect(d(ayu.namedDeductions.reduce((acc, line) => acc.plus(d(line.amount)), d(0))).gt(0)).toBe(true);
    expectMoney(budi.loanDeduction, 750_000);
    expect(d(ayu.taxGross).gt(0)).toBe(true);
    for (const row of preview.data.items) {
      // Bruto − seluruh potongan = bersih.
      expectMoney(d(row.gross).minus(row.totalDeductions), row.net);
      expectMoney(
        row.totalDeductions,
        d(row.regularDeductions)
          .plus(row.statutoryEmployee.reduce((acc, line) => acc.plus(d(line.amount)), d(0)))
          .plus(row.pph21)
          .plus(row.namedDeductions.reduce((acc, line) => acc.plus(d(line.amount)), d(0)))
          .plus(row.advanceDeduction)
          .plus(row.loanDeduction),
      );
    }
    expectMoney(
      preview.data.totalDeductions,
      d(preview.data.totalGross).minus(preview.data.totalNet),
    );

    const run = await runPayroll();
    const stored = await getRun();
    expect(stored).toBeDefined();
    expectMoney(stored.totalGross, preview.data.totalGross);
    expectMoney(stored.totalNet, preview.data.totalNet);
    expectMoney(stored.totalPph21, preview.data.totalPph21);
    expectMoney(stored.totalStatutoryEmployee, preview.data.totalStatutoryEmployee);
    expectMoney(stored.totalAdvanceDeductions, preview.data.totalAdvanceDeductions);
    expectMoney(stored.totalLoanDeductions, preview.data.totalLoanDeductions);
    expectMoney(
      stored.totalDeductions,
      preview.data.items.reduce(
        (acc, row) =>
          acc
            .plus(row.regularDeductions)
            .plus(row.namedDeductions.reduce((named, line) => named.plus(d(line.amount)), d(0))),
        d(0),
      ),
    );
    expect(run.employees).toBe(2);
  });

  it("HR-11: slip, rekap, dan detail memakai snapshot identitas/PTKP run", async () => {
    const run = await getRun();
    const beforeSlip = await withCompanyReadOnly(ORG, (tx) =>
      getPayrollSlipData(tx, ORG, run.id),
    );
    const beforeRecap = await withCompanyReadOnly(ORG, (tx) => getPayrollRecap(tx, ORG, run.id));
    const ayuSlip = beforeSlip!.items.find((row) => row.employeeCode === "HR-A")!;
    const ayuRecap = beforeRecap.find((row) => row.employeeCode === "HR-A")!;
    expect(ayuSlip.position).toBe("Staf Lama");
    expect(ayuSlip.ptkpStatus).toBe("TK/0");
    expect(ayuRecap.employeeName).toBe("Ayu Snapshot");
    expect(ayuRecap.ptkpStatus).toBe("TK/0");

    const identityLine = await withCompanyReadOnly(ORG, (tx) =>
      tx
        .select()
        .from(payrollItemLines)
        .where(
          and(
            eq(payrollItemLines.companyId, ORG),
            eq(payrollItemLines.runId, run.id),
            eq(payrollItemLines.code, EMPLOYEE_IDENTITY_LINE_CODE),
          ),
        ),
    );
    expect(identityLine.length).toBeGreaterThanOrEqual(2);
    expect(identityLine.find((line) => line.basisSnapshot?.code === "HR-A")?.basisSnapshot).toMatchObject({
      name: "Ayu Snapshot",
      position: "Staf Lama",
      ptkpStatus: "TK/0",
    });

    // Data induk berubah setelah run: slip/rekap lama TIDAK boleh ikut berubah.
    await adminDb
      .update(employees)
      .set({ name: "Ayu Sudah Diubah", position: "Direktur Baru", ptkpStatus: "K/3" })
      .where(eq(employees.id, F.advance));

    const afterSlip = await withCompanyReadOnly(ORG, (tx) =>
      getPayrollSlipData(tx, ORG, run.id),
    );
    const afterRecap = await withCompanyReadOnly(ORG, (tx) => getPayrollRecap(tx, ORG, run.id));
    const afterDetail = await withCompanyReadOnly(ORG, (tx) =>
      getPayrollRunDetail(tx, ORG, run.id),
    );
    const changedSlip = afterSlip!.items.find((row) => row.employeeId === F.advance)!;
    const changedRecap = afterRecap.find((row) => row.employeeId === F.advance)!;
    const changedDetail = afterDetail!.items.find((row) => row.employeeId === F.advance)!;
    expect(changedSlip.employeeName).toBe("Ayu Snapshot");
    expect(changedSlip.position).toBe("Staf Lama");
    expect(changedSlip.ptkpStatus).toBe("TK/0");
    expect(changedRecap.employeeName).toBe("Ayu Snapshot");
    expect(changedRecap.position).toBe("Staf Lama");
    expect(changedRecap.ptkpStatus).toBe("TK/0");
    expect(changedRecap.pph21).toBe(ayuRecap.pph21);
    expect(changedSlip.net).toBe(ayuSlip.net);
    expect(changedDetail.employeeName).toBe("Ayu Snapshot");
  });

  it("HR-12: rekap setoran lengkap, JKP terpisah, dan angka = komponen run", async () => {
    const run = await getRun();
    const rows = await withCompanyReadOnly(ORG, (tx) => getPayrollRecap(tx, ORG, run.id));
    const totals = summarizePayrollRecap(rows);
    expectMoney(totals.gross, run.totalGross);
    expectMoney(totals.statutoryEmployee, run.totalStatutoryEmployee);
    expectMoney(totals.employerCost, run.totalEmployerContributions);
    expectMoney(totals.pph21, run.totalPph21);
    expectMoney(totals.advanceDeduction, run.totalAdvanceDeductions);
    expectMoney(totals.loanDeduction, run.totalLoanDeductions);
    expectMoney(totals.net, run.totalNet);
    expect(d(totals.jkpEmployer).gt(0)).toBe(true);
    expectMoney(
      totals.employerCost,
      d(totals.statutoryEmployerReported).minus(totals.jkpEmployer),
    );
    expectMoney(
      d(totals.gross)
        .minus(totals.regularDeductions)
        .minus(totals.statutoryEmployee)
        .minus(totals.pph21)
        .minus(totals.advanceDeduction)
        .minus(totals.loanDeduction),
      totals.net,
    );
    expect(d(totals.taxGross).gt(0)).toBe(true);
    expect(rows.every((row) => row.itemId.length > 0)).toBe(true);
    expect(rows.some((row) => row.loanDeduction !== "0.0000")).toBe(true);

    // Ekspor memakai pembaca & kolom yang sama: pinjaman, bruto pajak,
    // JKP terpisah, dan total setoran hanya beban kas + PPh.
    const response = await exportPayroll(
      new NextRequest(`http://localhost/api/export/payroll?runId=${run.id}`),
    );
    expect(response.status).toBe(200);
    const body = (await response.text()).replace(/^\uFEFF/, "");
    const lines = body.split("\r\n");
    const header = lines[0].split(",");
    for (const label of [
      "Jabatan",
      "Penghasilan bruto pajak",
      "Pinjaman karyawan",
      "Iuran JKP (bukan beban kas)",
      "Total iuran perusahaan (beban kas)",
      "Total setoran (iuran pekerja + perusahaan beban kas + PPh 21)",
    ]) {
      expect(header).toContain(label);
    }
    const column = (label: string) => header.indexOf(label);
    const dataRows = lines.slice(1).filter(Boolean).map((line) => line.split(","));
    expect(dataRows).toHaveLength(2);
    for (const row of dataRows) {
      const deposit =
        d(row[column("Total iuran pekerja")])
          .plus(row[column("Total iuran perusahaan (beban kas)")])
          .plus(row[column("PPh 21")]);
      expectMoney(row[column("Total setoran (iuran pekerja + perusahaan beban kas + PPh 21)")], deposit);
      expectMoney(
        row[column("Total iuran perusahaan (dilaporkan)")],
        d(row[column("Total iuran perusahaan (beban kas)")]).plus(row[column("Iuran JKP (bukan beban kas)")]),
      );
    }
    expect(d(totals.taxGross).gt(0)).toBe(true);

    // Halaman rekap (detail run) memakai ringkasan yang sama dengan ekspor.
    const html = renderToStaticMarkup(
      await PayrollDetailPage({ params: Promise.resolve({ id: run.id }) }),
    );
    expect(html).toContain("Cicilan pinjaman");
    expect(html).toContain("Iuran JKP (bukan beban kas)");
    expect(html).toContain("Total setoran PPh/BPJS");
    expect(html).toContain("Pinjaman");
  });

  it("HR-14: run void ditolak diekspor dan slip dicetak dengan tanda DIBATALKAN", async () => {
    const run = await getRun();
    const voided = await voidPayrollRunAction({ id: run.id, reason: "Koreksi periode audit" });
    expect(voided.ok, JSON.stringify(voided)).toBe(true);

    const response = await exportPayroll(
      new NextRequest(`http://localhost/api/export/payroll?runId=${run.id}`),
    );
    expect(response.status).toBe(409);
    expect(await response.text()).toContain("DIBATALKAN");

    const page = await PayrollSlipsPrintPage({
      params: Promise.resolve({ id: run.id }),
      searchParams: Promise.resolve({}),
    });
    const html = renderToStaticMarkup(page);
    expect(html).toContain("DIBATALKAN");
    // Watermark tidak menghapus snapshot: nama lama tetap tercetak.
    expect(html).toContain("Ayu Snapshot");
  });

  it("HR-15: absensi 101+ karyawan memuat semua record dan leave/alpa tidak tertimpa", async () => {
    const date = "2026-11-10";
    const staff = await adminDb
      .select({ id: employees.id, code: employees.code, name: employees.name })
      .from(employees)
      .where(eq(employees.companyId, ATT_ORG));
    const records = await withCompanyReadOnly(ATT_ORG, (tx) =>
      listRecentAttendance(tx, ATT_ORG, { start: date, end: date }),
    );
    expect(staff).toHaveLength(105);
    // Batas 100 lama membuang record ke-101..105 (termasuk cuti/alpa).
    expect(records).toHaveLength(105);
    const leaveRecord = records.find((row) => row.employeeName === "ZZZ Cuti")!;
    const absentRecord = records.find((row) => row.employeeName === "ZZZ Alpa")!;
    expect(leaveRecord.status).toBe("leave");
    expect(absentRecord.status).toBe("absent");

    const drafts = buildAttendanceDrafts(
      staff,
      records.map((row) => ({
        ...row,
        status: row.status as "present" | "permit" | "sick" | "leave" | "absent",
      })),
    );
    expect(drafts[leaveRecord.employeeId].status).toBe("leave");
    expect(drafts[absentRecord.employeeId].status).toBe("absent");
    const filled = fillMissingAttendance(drafts);
    expect(filled[leaveRecord.employeeId].status).toBe("leave");
    expect(filled[absentRecord.employeeId].status).toBe("absent");
    expect(Object.values(filled).filter((row) => row.status === "present")).toHaveLength(103);

    // Simulasi penyimpanan seluruh roster: cuti & alpa tetap utuh.
    await adminDb.transaction(async (tx) => {
      for (const employee of staff) {
        await tx
          .update(attendanceRecords)
          .set({ status: filled[employee.id].status })
          .where(
            and(
              eq(attendanceRecords.companyId, ATT_ORG),
              eq(attendanceRecords.employeeId, employee.id),
              eq(attendanceRecords.date, date),
            ),
          );
      }
    });
    const saved = await withCompanyReadOnly(ATT_ORG, (tx) =>
      listRecentAttendance(tx, ATT_ORG, { start: date, end: date }),
    );
    expect(saved.find((row) => row.employeeId === leaveRecord.employeeId)?.status).toBe("leave");
    expect(saved.find((row) => row.employeeId === absentRecord.employeeId)?.status).toBe("absent");
  });

  it("HR-15: bulk-fill dinonaktifkan saat record tanggal belum lengkap", () => {
    const html = renderToStaticMarkup(
      createElement(AttendanceBatchForm, {
        date: "2026-11-10",
        employees: [{ id: F.advance, code: "HR-A", name: "Ayu Snapshot" }],
        records: [],
        recordsComplete: false,
      }),
    );
    expect(html).toContain("Rekap tanggal ini belum lengkap");
    expect(html).toContain("disabled");
  });
});
