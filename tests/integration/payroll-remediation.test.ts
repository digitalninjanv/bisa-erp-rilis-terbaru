import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { adminDb, adminSql } from "@/db/admin";
import {
  account,
  accountMappings,
  accounts,
  companySettings,
  employees,
  journalEntries,
  leaveTypes,
  member,
  organization,
  payrollItemLines,
  payrollItems,
  payrollRuns,
  payrollStatutorySettings,
  user,
} from "@/db/schema";
import { withCompany, withCompanyReadOnly } from "@/db/tenant";
import { terminateEmployeeAction } from "@/server/actions/hr/karyawan";
import { runPayrollAction as runMonthlyPayroll } from "@/server/actions/hr/payroll";
import { submitLeaveRequestAction, decideLeaveRequestAction } from "@/server/actions/hr/cuti-lembur";
import { createEmployeeAdvance, getOpenAdvanceTotal } from "@/server/employee-advances";
import { payPayrollRun } from "@/server/hr/payroll-runs";
import { revokeEmployeeUserAccess } from "@/server/member-permissions";
import { getPayrollStatutoryPreflight, seedPayrollIndonesiaDefaults } from "@/server/payroll-indonesia";
import { ensureDefaultLeaveTypes, setHrParameter } from "@/server/hr";
import { ensureFiscalPeriods } from "@/server/accounting";
import { d } from "@/lib/money";
import { countWorkdays, periodRange } from "@/lib/hr";
import { wipeCompanyFixture } from "../helpers/wipe-company";

/**
 * Remediasi audit 2026-11-30 — PAY-02, PAY-03, PAY-05, PAY-06,
 * PAY-07, PAY-08, PAY-09 pada jalur aksi/domain sesungguhnya:
 * - usulan kasbon dibatasi gaji bersih setelah PPh/BPJS;
 * - cuti tidak berbayar mengurangi dasar PPh/BPJS;
 * - final pay setelah run reguler dibayar menjadi pelengkap;
 * - komponen terminasi manual wajib ditegaskan;
 * - gaji karyawan baru diprorata berdasarkan joinedAt;
 * - preflight batas JP 2026 memperingatkan tanpa mengarang angka;
 * - pencabutan akses memakai relasi employees.userId.
 */

vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/session", () => {
  const ctx = async () => ({
    company: { id: "01900000-0000-7000-8000-00000000fa01" },
    user: { id: "01900000-0000-7000-8000-00000000fa10" },
    role: "owner",
    permissions: [
      "payroll.view",
      "payroll.salary",
      "payroll.manage",
      "users.manage",
    ],
  });
  return { requirePermission: ctx, requirePermissionInModule: ctx, requireAuth: ctx };
});

const ORG = "01900000-0000-7000-8000-00000000fa01";
const OWNER = "01900000-0000-7000-8000-00000000fa10";
const PERIOD = "2026-11";

const F = {
  cash: "",
  bank: "",
  advanceEmployee: "",
  newJoiner: "",
  leaveEmployee: "",
  leaveType: "",
};

function expectMoney(actual: unknown, expected: number) {
  expect(d(actual as string).toFixed(2)).toBe(d(expected).toFixed(2));
}

async function wipeFixture() {
  await wipeCompanyFixture(adminSql, ORG, [OWNER]);
  await adminSql`delete from "user" where id <> ${OWNER} and email like ${"%@payroll-remediation.id"}`;
}

async function bootstrapFixture() {
  await wipeFixture();
  await adminDb.insert(user).values({
    id: OWNER,
    name: "Pemilik Remediasi Payroll",
    email: "owner@payroll-remediation.id",
    emailVerified: true,
    role: "owner",
  });
  await adminDb.insert(account).values({
    id: crypto.randomUUID(),
    accountId: OWNER,
    providerId: "credential",
    userId: OWNER,
  });
  await adminDb.insert(organization).values({
    id: ORG,
    name: "Payroll Remediation",
    slug: "payroll-remediation",
    createdAt: new Date(),
  });
  await adminDb.insert(member).values({
    id: crypto.randomUUID(),
    organizationId: ORG,
    userId: OWNER,
    role: "owner",
    createdAt: new Date(),
  });
  await adminDb.insert(companySettings).values({
    companyId: ORG,
    legalName: "Payroll Remediation",
    roundingMode: "none",
    taxRate: "0",
    allowNegativeStock: false,
  });
  const rows = await adminDb
    .insert(accounts)
    .values([
      { companyId: ORG, code: "1000", name: "Kas", type: "asset", normalBalance: "debit", cashBankKind: "cash" },
      { companyId: ORG, code: "1100", name: "Bank", type: "asset", normalBalance: "debit", cashBankKind: "bank" },
      { companyId: ORG, code: "1220", name: "Piutang Karyawan", type: "asset", normalBalance: "debit" },
      { companyId: ORG, code: "2100", name: "Utang Gaji", type: "liability", normalBalance: "credit" },
      { companyId: ORG, code: "2190", name: "Utang Potongan Gaji", type: "liability", normalBalance: "credit" },
      { companyId: ORG, code: "6000", name: "Beban Gaji", type: "expense", normalBalance: "debit" },
    ])
    .returning();
  const byCode = Object.fromEntries(rows.map((row) => [row.code, row.id]));
  F.cash = byCode["1000"];
  F.bank = byCode["1100"];
  await adminDb.insert(accountMappings).values([
    { companyId: ORG, key: "cash", accountId: byCode["1000"] },
    { companyId: ORG, key: "bank", accountId: byCode["1100"] },
    { companyId: ORG, key: "employee_receivable", accountId: byCode["1220"] },
    { companyId: ORG, key: "salary_payable", accountId: byCode["2100"] },
    { companyId: ORG, key: "salary_deductions_payable", accountId: byCode["2190"] },
    { companyId: ORG, key: "salary_expense", accountId: byCode["6000"] },
  ]);

  await withCompany(ORG, async (tx) => {
    await seedPayrollIndonesiaDefaults(tx, ORG);
    await tx
      .update(payrollStatutorySettings)
      .set({ isEnabled: true })
      .where(eq(payrollStatutorySettings.companyId, ORG));
    await ensureFiscalPeriods(tx, ORG, 2026);
    await ensureDefaultLeaveTypes(tx, ORG);
    await tx.insert(employees).values([
      {
        companyId: ORG,
        code: "PAY-ADV",
        name: "Ayu Kasbon",
        baseSalary: "6000000",
        allowances: "0",
        deductions: "0",
        joinedAt: "2026-01-01",
        ptkpStatus: "TK/0",
        npwp: "09.123.456.7-890.201",
        isActive: true,
      },
      {
        companyId: ORG,
        code: "PAY-NEW",
        name: "Nanda Baru",
        baseSalary: "4400000",
        allowances: "0",
        deductions: "0",
        joinedAt: "2026-11-16",
        ptkpStatus: "TK/0",
        npwp: "09.123.456.7-890.202",
        isActive: true,
      },
      {
        companyId: ORG,
        code: "PAY-LEAVE",
        name: "Lestari Cuti",
        baseSalary: "6000000",
        allowances: "0",
        deductions: "0",
        joinedAt: "2026-01-01",
        ptkpStatus: "TK/0",
        npwp: "09.123.456.7-890.203",
        isActive: true,
      },
    ]);
    await tx
      .update(employees)
      .set({ isActive: true })
      .where(eq(employees.companyId, ORG));
  });

  const people = await adminDb.select().from(employees).where(eq(employees.companyId, ORG));
  F.advanceEmployee = people.find((row) => row.code === "PAY-ADV")!.id;
  F.newJoiner = people.find((row) => row.code === "PAY-NEW")!.id;
  F.leaveEmployee = people.find((row) => row.code === "PAY-LEAVE")!.id;
  const types = await adminDb.select().from(leaveTypes).where(eq(leaveTypes.companyId, ORG));
  F.leaveType = types.find((row) => row.code === "izin")!.id;
}

async function employeeItem(runId: string, employeeId: string) {
  const [item] = await withCompanyReadOnly(ORG, (tx) =>
    tx
      .select()
      .from(payrollItems)
      .where(
        and(
          eq(payrollItems.companyId, ORG),
          eq(payrollItems.runId, runId),
          eq(payrollItems.employeeId, employeeId),
        ),
      )
      .limit(1),
  );
  return item;
}

async function employeeLines(runId: string, employeeId: string) {
  const rows = await withCompanyReadOnly(ORG, (tx) =>
    tx
      .select()
      .from(payrollItemLines)
      .where(
        and(
          eq(payrollItemLines.companyId, ORG),
          eq(payrollItemLines.runId, runId),
          eq(payrollItemLines.employeeId, employeeId),
        ),
      ),
  );
  return new Map(rows.map((row) => [row.code, row]));
}

describe("remediasi payroll PAY-02/03/05/06/07/08/09", () => {
  beforeAll(bootstrapFixture);
  afterAll(wipeFixture);

  it("PAY-06/PAY-03/PAY-07/PAY-02: run November memakai prorata karyawan baru, upah efektif cuti, peringatan JP, dan kasbon ter-clamp", async () => {
    // Cuti tidak berbayar 2 hari kerja (Senin–Selasa 9–10 Nov 2026).
    await withCompany(ORG, (tx) =>
      tx
        .update(payrollStatutorySettings)
        .set({ isEnabled: true })
        .where(eq(payrollStatutorySettings.companyId, ORG)),
    );
    const submitted = await submitLeaveRequestAction({
      employeeId: F.leaveEmployee,
      leaveTypeId: F.leaveType,
      startDate: "2026-11-09",
      endDate: "2026-11-10",
      reason: "Keperluan keluarga",
    });
    expect(submitted.ok, JSON.stringify(submitted)).toBe(true);
    if (!submitted.ok) throw new Error(submitted.message);
    const decided = await decideLeaveRequestAction({ id: submitted.data.id, approve: true });
    expect(decided.ok).toBe(true);

    // Saklar cuti tak berbayar → payroll.
    await withCompany(ORG, (tx) =>
      setHrParameter(tx, ORG, "unpaid_leave_payroll_enabled", "true", "2026-01-01"),
    );

    // Kasbon besar (full) yang melebihi gaji bersih.
    await withCompany(ORG, async (tx) => {
      await createEmployeeAdvance(tx, {
        companyId: ORG,
        userId: OWNER,
        employeeId: F.advanceEmployee,
        date: "2026-11-02",
        amount: "20000000",
        accountId: F.cash,
        planMode: "full",
      });
    });

    const result = await runMonthlyPayroll({ period: PERIOD });
    expect(result.ok, JSON.stringify(result)).toBe(true);
    if (!result.ok) throw new Error(result.message);

    // PAY-07: batas JP 2026 belum diverifikasi — di-flag, bukan dikarang.
    expect(
      result.data.warnings?.some((warning) => /Batas upah JP 2026/i.test(warning)),
    ).toBe(true);
    const preflight = await withCompanyReadOnly(ORG, (tx) =>
      getPayrollStatutoryPreflight(tx, ORG, PERIOD),
    );
    expect(preflight.issues.some((issue) => issue.code === "jp_wage_cap_stale")).toBe(true);

    // PAY-06: prorata hari kerja sejak joinedAt, bukan sebulan penuh.
    const range = periodRange(PERIOD);
    const totalWorkdays = countWorkdays(range.start, range.end, [1, 2, 3, 4, 5]);
    const workedDays = countWorkdays("2026-11-16", range.end, [1, 2, 3, 4, 5]);
    const newItem = await employeeItem(result.data.id, F.newJoiner);
    expectMoney(newItem.baseSalary, (4_400_000 * workedDays) / totalWorkdays);
    const newLines = await employeeLines(result.data.id, F.newJoiner);
    expect(newLines.get("regular_prorata")?.basisSnapshot).toMatchObject({
      joinedAt: "2026-11-16",
      workedDays,
      totalWorkdays,
    });

    // PAY-03: dasar BPJS & bruto PPh memakai upah efektif setelah cuti.
    const leaveLines = await employeeLines(result.data.id, F.leaveEmployee);
    const unpaid = leaveLines.get("unpaid_leave");
    expect(unpaid).toBeDefined();
    const taxGross = leaveLines.get("tax_gross");
    expect(taxGross).toBeDefined();
    expect(taxGross!.basisSnapshot).toMatchObject({
      fullWage: "6000000.0000",
      unpaidLeave: "545455.0000",
      wage: "5454545.0000",
    });
    const bpjs = leaveLines.get("bpjs_kes_employee");
    expect(bpjs).toBeDefined();
    expectMoney(bpjs!.basisAmount, 5_454_545);
    expectMoney(bpjs!.amount, 54_545);

    // PAY-02: potongan kasbon = sisa gaji bersih setelah PPh/BPJS,
    // bukan 20 juta penuh; gaji bersih tidak negatif.
    const advItem = await employeeItem(result.data.id, F.advanceEmployee);
    const advLines = await employeeLines(result.data.id, F.advanceEmployee);
    const statutoryDeductions = [...advLines.values()]
      .filter((line) => line.category === "statutory_employee" || line.code === "pph21")
      .reduce((acc, line) => acc.plus(d(line.amount)), d(0));
    const netBeforeAdvance = d(advItem.baseSalary)
      .plus(d(advItem.allowances))
      .minus(d(advItem.deductions))
      .minus(statutoryDeductions);
    expectMoney(advItem.advanceDeduction, netBeforeAdvance.toNumber());
    expectMoney(advItem.net, 0);
    const remaining = await withCompany(ORG, (tx) =>
      getOpenAdvanceTotal(tx, ORG, F.advanceEmployee),
    );
    expectMoney(remaining.toNumber(), 20_000_000 - netBeforeAdvance.toNumber());
  });

  it("PAY-05/PAY-08: final pay setelah run reguler dibayar menjadi pelengkap dan wajib menegaskan komponen manual", async () => {
    const [run] = await withCompanyReadOnly(ORG, (tx) =>
      tx
        .select()
        .from(payrollRuns)
        .where(and(eq(payrollRuns.companyId, ORG), eq(payrollRuns.period, PERIOD)))
        .limit(1),
    );
    expect(run).toBeDefined();
    await withCompany(ORG, (tx) =>
      payPayrollRun(tx, {
        companyId: ORG,
        userId: OWNER,
        userRole: "owner",
        runId: run.id,
        accountId: F.cash,
        date: "2026-11-30",
      }),
    );

    // PAY-08: alasan PHK tidak boleh tampak lengkap tanpa penegasan.
    const missingAck = await terminateEmployeeAction({
      employeeId: F.leaveEmployee,
      terminationDate: "2026-11-30",
      terminationReason: "phk",
      // Penegasan pelengkap sudah diberikan; yang kurang adalah
      // penegasan komponen akhir manual (PAY-08).
      acknowledgePaidRegularRun: true,
    });
    expect(missingAck.ok).toBe(false);
    if (!missingAck.ok) expect(missingAck.message).toMatch(/pesangon|komponen akhir|manual/i);

    // PAY-05: run reguler sudah dibayar — harus ditegaskan sebagai pelengkap.
    const missingSupplementAck = await terminateEmployeeAction({
      employeeId: F.leaveEmployee,
      terminationDate: "2026-11-30",
      terminationReason: "phk",
      acknowledgeManualBenefits: true,
    });
    expect(missingSupplementAck.ok).toBe(false);
    if (!missingSupplementAck.ok) {
      expect(missingSupplementAck.message).toMatch(/pelengkap|dibayar penuh/i);
    }

    const result = await terminateEmployeeAction({
      employeeId: F.leaveEmployee,
      terminationDate: "2026-11-30",
      terminationReason: "phk",
      acknowledgeManualBenefits: true,
      acknowledgePaidRegularRun: true,
      manualBenefits: { severance: "3000000" },
    });
    expect(result.ok, JSON.stringify(result)).toBe(true);
    if (!result.ok) throw new Error(result.message);
    expect(result.data.supplementOnly).toBe(true);
    expectMoney(result.data.manualBenefitsTotal, 3_000_000);

    const finalLines = await employeeLines(result.data.runId, F.leaveEmployee);
    expect(finalLines.get("regular_run_supplement")).toBeDefined();
    const severance = finalLines.get("severance_pay");
    expect(severance).toBeDefined();
    expectMoney(severance!.amount, 3_000_000);
    expect(severance!.basisSnapshot).toMatchObject({ manual: true, taxTreatment: "manual" });

    const finalItem = await employeeItem(result.data.runId, F.leaveEmployee);
    // Gaji pokok TIDAK dibayar dua kali: run final murni pelengkap;
    // tunjangan item hanya memuat komponen manual.
    expectMoney(finalItem.baseSalary, 0);
    expectMoney(finalItem.allowances, 3_000_000);
    expectMoney(finalItem.deductions, 0);

    const [finalRun] = await withCompanyReadOnly(ORG, (tx) =>
      tx.select().from(payrollRuns).where(eq(payrollRuns.id, result.data.runId)).limit(1),
    );
    expect(finalRun.kind).toBe("final");
    const [journal] = await withCompanyReadOnly(ORG, (tx) =>
      tx
        .select({ id: journalEntries.id })
        .from(journalEntries)
        .where(
          and(
            eq(journalEntries.companyId, ORG),
            eq(journalEntries.sourceType, "payroll"),
            eq(journalEntries.sourceId, result.data.runId),
          ),
        )
        .limit(1),
    );
    expect(journal).toBeDefined();
  });

  it("PAY-05: final pay yang dibukukan Januari untuk berhenti Desember tetap memakai tahun pajak 2026 dan gaji bulan berhenti", async () => {
    const result = await terminateEmployeeAction({
      employeeId: F.newJoiner,
      terminationDate: "2026-12-31",
      terminationReason: "resign",
      period: "2027-01",
    });
    expect(result.ok, JSON.stringify(result)).toBe(true);
    if (!result.ok) throw new Error(result.message);
    expect(result.data.terminationYear).toBe(2026);
    expect(result.data.supplementOnly).toBe(false);

    const [run] = await withCompanyReadOnly(ORG, (tx) =>
      tx.select().from(payrollRuns).where(eq(payrollRuns.id, result.data.runId)).limit(1),
    );
    expect(run.period).toBe("2027-01");
    const item = await employeeItem(result.data.runId, F.newJoiner);
    // Prorata dihitung untuk Desember 2026 (bulan berhenti), bukan 0
    // hari karena run dibukukan Januari.
    expect(d(item.baseSalary).gt(0)).toBe(true);
    const lines = await employeeLines(result.data.runId, F.newJoiner);
    expect(lines.get("pph21")?.basisSnapshot).toMatchObject({ mode: "final_period" });
  });

  it("PAY-09: pencabutan akses memakai relasi userId, bukan nama yang sama", async () => {
    const linkedUser = crypto.randomUUID();
    const linkedMember = crypto.randomUUID();
    await adminDb.insert(user).values({
      id: linkedUser,
      name: "Nama Kembar",
      email: `kembar-${linkedUser}@payroll-remediation.id`,
      emailVerified: true,
      role: "user",
    });
    await adminDb.insert(member).values({
      id: linkedMember,
      organizationId: ORG,
      userId: linkedUser,
      role: "cashier",
      createdAt: new Date(),
    });
    const [linkedEmployee, twinEmployee] = await adminDb
      .insert(employees)
      .values([
        {
          companyId: ORG,
          code: "PAY-LINK",
          name: "Nama Kembar",
          baseSalary: "1000000",
          userId: linkedUser,
          isActive: false,
          employmentStatus: "terminated",
        },
        {
          companyId: ORG,
          code: "PAY-TWIN",
          name: "Nama Kembar",
          baseSalary: "1000000",
          isActive: true,
        },
      ])
      .returning({ id: employees.id });

    const unlinked = await withCompany(ORG, (tx) =>
      revokeEmployeeUserAccess(tx, ORG, twinEmployee.id),
    );
    expect(unlinked.revoked).toBe(false);
    expect(unlinked.reason).toBe("not_linked");

    const revoked = await withCompany(ORG, (tx) =>
      revokeEmployeeUserAccess(tx, ORG, linkedEmployee.id, OWNER),
    );
    expect(revoked.revoked).toBe(true);
    expect(revoked.userId).toBe(linkedUser);
    const remaining = await adminDb
      .select()
      .from(member)
      .where(and(eq(member.organizationId, ORG), eq(member.userId, linkedUser)));
    expect(remaining).toHaveLength(0);

    // Owner tidak pernah dicabut lewat jalur offboarding.
    await adminDb.update(employees).set({ userId: OWNER }).where(eq(employees.id, twinEmployee.id));
    const ownerAttempt = await withCompany(ORG, (tx) =>
      revokeEmployeeUserAccess(tx, ORG, twinEmployee.id, OWNER),
    );
    expect(ownerAttempt.revoked).toBe(false);
    expect(ownerAttempt.reason).toBe("owner_only");
  });
});
