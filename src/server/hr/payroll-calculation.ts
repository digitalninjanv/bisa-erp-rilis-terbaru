/**
 * Inti perhitungan run payroll reguler.
 *
 * Fungsi ini dipakai DUA jalur yang harus menghasilkan angka identik:
 * - `runPayrollAction` yang memposting run, dan
 * - pratinjau server (`previewPayrollRun`) yang ditampilkan wizard.
 *
 * Tidak ada penulisan payroll di sini; seluruh efek samping (insert
 * run/item/line, jurnal, konsumsi draf) tetap di pemanggil. Dengan satu
 * sumber hitung, layar pratinjau tidak pernah menyimpang dari run.
 */
import { and, eq, isNull, lte, ne, or } from "drizzle-orm";
import type { Tx } from "@/db";
import { employees } from "@/db/schema";
import { AppError } from "@/lib/errors";
import { d, Decimal, toDb } from "@/lib/money";
import { periodEndDate } from "@/lib/format";
import { periodRange } from "@/lib/hr";
import { computeJoinProrata } from "@/lib/payroll/hr";
import {
  getOpenAdvanceTotal,
  proposeAdvanceDeductions,
} from "@/server/employee-advances";
import { proposeLoanDeductions } from "@/server/employee-loans";
import {
  computeEmployeeStatutory,
  evaluatePayrollStatutoryPreflight,
  getEmployeeEnrollments,
  getYearToDateFigures,
  loadStatutoryConfig,
  type EmployeeStatutoryResult,
  type StatutoryLineDraft,
} from "@/server/payroll-indonesia";
import { computeApprovedOvertimePay } from "./overtime";
import { peekComponentDrafts } from "./drafts";
import {
  getApprovedUnpaidLeaveDays,
  getEmployeeWorkDays,
} from "./leave";
import { minimumWageViolationFor } from "./minimum-wage";
import {
  getHrParameters,
  hrParamBool,
  hrParamNumber,
} from "./parameters";
import { loadHrPayrollConfig } from "./shared";

type EmployeeRow = typeof employees.$inferSelect;

export interface PayrollDraftItem {
  employee: EmployeeRow;
  /** Upah pokok yang benar-benar dibayar periode ini (setelah prorata). */
  baseSalary: Decimal;
  /** Tunjangan tetap setelah prorata, TANPA pendapatan HR bernama. */
  fixedAllowances: Decimal;
  /** Snapshot tunjangan item: tunjangan tetap + lembur/THR. */
  allowances: Decimal;
  regularDeductions: Decimal;
  unpaidLeave: Decimal;
  /** Potongan tetap + cuti tidak berbayar (bukan statutory/kasbon/pinjaman). */
  deductions: Decimal;
  advanceDeduction: Decimal;
  loanDeduction: Decimal;
  statutory: EmployeeStatutoryResult | null;
  extraLines: StatutoryLineDraft[];
  thrDraftIds: string[];
  net: Decimal;
}

export interface PayrollDraft {
  period: string;
  periodStart: string;
  periodEnd: string;
  runDate: string;
  isFinalPeriod: boolean;
  statutoryEnabled: boolean;
  items: PayrollDraftItem[];
  totalGross: Decimal;
  totalDeductions: Decimal;
  totalUnpaidLeave: Decimal;
  totalAdvanceDeductions: Decimal;
  totalLoanDeductions: Decimal;
  totalPph21: Decimal;
  totalStatutoryEmployee: Decimal;
  totalEmployerContributions: Decimal;
  totalNet: Decimal;
  minWageViolations: string[];
  warnings: string[];
  thrDrafts: Map<string, { amount: Decimal; draftIds: string[] }>;
}

/**
 * Menghitung seluruh baris payroll reguler untuk satu periode.
 * `advanceOverrides` adalah potongan kasbon manual dari formulir;
 * karyawan yang tidak disebut memakai usulan rencananya.
 */
export async function computePayrollDraft(
  tx: Tx,
  input: {
    companyId: string;
    period: string;
    finalPeriod?: boolean;
    advanceOverrides?: Map<string, Decimal>;
  },
): Promise<PayrollDraft> {
  const { companyId, period } = input;
  const periodEnd = periodEndDate(period);
  const staff = await tx
    .select()
    .from(employees)
    .where(
      and(
        eq(employees.companyId, companyId),
        eq(employees.isActive, true),
        ne(employees.employmentStatus, "terminated"),
        or(isNull(employees.joinedAt), lte(employees.joinedAt, periodEnd)),
      ),
    );
  if (staff.length === 0) throw new AppError("VALIDATION", "Belum ada karyawan aktif.");

  const periodYear = Number(period.slice(0, 4));
  const isFinalPeriod = input.finalPeriod === true || period.slice(5, 7) === "12";
  const { start: periodStart } = periodRange(period);
  const statutoryConfig = await loadStatutoryConfig(tx, companyId, `${period}-01`);
  const statutoryWarnings = statutoryConfig
    ? evaluatePayrollStatutoryPreflight(statutoryConfig, period)
    : [];
  const enrollmentsByEmployee = statutoryConfig
    ? await getEmployeeEnrollments(
        tx,
        companyId,
        staff.map((person) => person.id),
      )
    : new Map<string, Partial<Record<string, boolean>>>();
  const minWageViolations: string[] = [];

  // Saklar HR dinilai per AKHIR periode (saklar operasional yang
  // dinyalakan di tengah bulan berlaku untuk run bulan itu); aturan
  // bertarif (statutory & lembur) tetap per awal periode.
  const hrParams = await getHrParameters(tx, companyId, periodEndDate(period));
  const overtimeEnabled = hrParamBool(hrParams, "overtime_payroll_enabled");
  const thrDrafts = await peekComponentDrafts(tx, { companyId, period, kind: "thr" });
  let hrConfig: Awaited<ReturnType<typeof loadHrPayrollConfig>> | null = null;

  const items: PayrollDraftItem[] = [];
  const advanceWarnings: string[] = [];
  for (const person of staff) {
    const joiningMidPeriod = Boolean(person.joinedAt && person.joinedAt > periodStart);
    const workDays = joiningMidPeriod
      ? await getEmployeeWorkDays(tx, companyId, person.id, periodStart)
      : [];
    const prorata = computeJoinProrata({
      joinedAt: person.joinedAt,
      periodStart,
      periodEnd,
      workDays,
    });
    const prorataFactor = prorata.factor;
    const workedDays = prorata.workedDays;
    const totalWorkdays = prorata.totalWorkdays;
    const fullBase = d(person.baseSalary);
    const fullAllowances = d(person.allowances);
    const fullGross = fullBase.plus(fullAllowances);
    const proratedBase = fullBase.mul(prorataFactor);
    const proratedAllowances = fullAllowances.mul(prorataFactor);
    const gross = proratedBase.plus(proratedAllowances);
    const regularDeductions = d(person.deductions);

    // SIM-2 S7B-1: pendapatan tambahan periode ini (lembur disahkan +
    // THR draf). Masuk snapshot tunjangan item agar bruto & jurnal tetap
    // satu jalur; rincian namanya hidup di payroll_item_lines.
    const extraLines: StatutoryLineDraft[] = [];
    let overtimeAmount = d(0);
    if (overtimeEnabled) {
      hrConfig ??= await loadHrPayrollConfig(tx, companyId, `${period}-01`);
      const overtime = await computeApprovedOvertimePay(tx, {
        companyId,
        employeeId: person.id,
        period,
        monthlyWage: fullGross,
        config: hrConfig,
      });
      if (overtime.amount.gt(0)) {
        overtimeAmount = overtime.amount;
        extraLines.push({
          code: "overtime",
          label: "Upah lembur",
          category: "earning",
          amount: overtime.amount,
          basisAmount: overtime.approved.totalHours,
          deductibleAnnual: false,
          basisSnapshot: {
            entries: overtime.approved.entries,
            requestIds: overtime.approved.requestIds,
            totalHours: overtime.approved.totalHours.toString(),
            hourlyWage: toDb(overtime.hourlyWage),
            monthlyWage: toDb(fullGross),
          },
        });
      }
    }
    const thrAmount = thrDrafts.get(person.id)?.amount ?? d(0);
    if (thrAmount.gt(0)) {
      extraLines.push({
        code: "thr",
        label: "THR",
        category: "earning",
        amount: thrAmount,
        basisAmount: null,
        deductibleAnnual: false,
        basisSnapshot: { draftIds: thrDrafts.get(person.id)?.draftIds ?? [] },
      });
    }
    const extraEarnings = overtimeAmount.plus(thrAmount);

    // SIM-2 S7B-1 Batch 4 (§6C): cuti tidak berbayar yang disahkan
    // menjadi potongan bernama — tarif harian = upah bulanan ÷ hari
    // kerja per bulan KONFIGURASI perusahaan.
    let unpaidLeaveAmount = d(0);
    if (hrParamBool(hrParams, "unpaid_leave_payroll_enabled")) {
      const unpaidDays = await getApprovedUnpaidLeaveDays(tx, companyId, person.id, period);
      if (unpaidDays.gt(0)) {
        const workingDays = hrParamNumber(hrParams, "working_days_per_month", 22);
        const dailyRate = workingDays > 0 ? fullGross.div(workingDays) : d(0);
        unpaidLeaveAmount = Decimal.min(
          dailyRate.mul(unpaidDays).toDecimalPlaces(0, Decimal.ROUND_HALF_UP),
          gross,
        );
        extraLines.push({
          code: "unpaid_leave",
          label: "Potongan cuti tidak berbayar",
          category: "deduction",
          amount: unpaidLeaveAmount,
          basisAmount: unpaidDays,
          deductibleAnnual: false,
          basisSnapshot: {
            days: unpaidDays.toString(),
            workingDaysPerMonth: workingDays,
            monthlyWage: toDb(fullGross),
            dailyRate: toDb(dailyRate),
          },
        });
      }
    }
    const allDeductions = regularDeductions.plus(unpaidLeaveAmount);
    if (prorataFactor.lt(1)) {
      extraLines.push({
        code: "regular_prorata",
        label: "Prorata gaji karyawan baru (hari kerja terpakai)",
        category: "info",
        amount: gross,
        basisAmount: prorataFactor,
        deductibleAnnual: false,
        basisSnapshot: {
          joinedAt: person.joinedAt,
          workedDays,
          totalWorkdays,
          factor: prorataFactor.toFixed(6),
          fullBaseSalary: toDb(fullBase),
          fullAllowances: toDb(fullAllowances),
        },
      });
    }

    // SIM-2 S2: komponen statutory dihitung SEBELUM kasbon agar batas
    // gaji bersih untuk potongan kasbon sudah memperhitungkan iuran
    // pekerja & PPh 21 (kasbon tidak pernah mengurangi bruto pajak).
    let statutory: EmployeeStatutoryResult | null = null;
    if (statutoryConfig) {
      const ytd = isFinalPeriod
        ? await getYearToDateFigures(tx, companyId, person.id, periodYear)
        : undefined;
      statutory = computeEmployeeStatutory({
        config: statutoryConfig,
        employee: {
          ...person,
          baseSalary: proratedBase,
          allowances: proratedAllowances,
        },
        enrollments: enrollmentsByEmployee.get(person.id),
        isFinalPeriod,
        ytd,
        taxableExtra: extraEarnings,
        unpaidLeave: unpaidLeaveAmount,
      });
      const violation = await minimumWageViolationFor(tx, companyId, person, periodYear);
      if (violation) minWageViolations.push(violation);
    }
    const statutoryDeductions = statutory
      ? statutory.employeeTotal.plus(statutory.pphAmount)
      : d(0);
    const netBeforeAdvance = gross
      .plus(extraEarnings)
      .minus(allDeductions)
      .minus(statutoryDeductions);
    // PAY-02: usulan kasbon dibatasi gaji bersih SETELAH PPh/BPJS.
    const proposal = await proposeAdvanceDeductions(
      tx,
      companyId,
      person,
      Decimal.max(netBeforeAdvance, 0),
    );
    let advanceDeduction = proposal.total;
    if (proposal.total.gt(0) && netBeforeAdvance.gt(0) && proposal.total.eq(netBeforeAdvance)) {
      const openTotal = await getOpenAdvanceTotal(tx, companyId, person.id);
      if (openTotal.gt(netBeforeAdvance)) {
        advanceWarnings.push(
          `Potongan kasbon ${person.name} dibatasi Rp${proposal.total.toFixed(0)} agar gaji bersih tidak negatif (sisa kasbon tetap terbawa ke periode berikutnya).`,
        );
      }
    }
    const override = input.advanceOverrides?.get(person.id);
    if (override !== undefined) {
      if (override.lt(0)) {
        throw new AppError("VALIDATION", `Potongan kasbon ${person.name} tidak boleh negatif.`);
      }
      const openTotal = await getOpenAdvanceTotal(tx, companyId, person.id);
      if (override.gt(openTotal)) {
        throw new AppError(
          "VALIDATION",
          `Potongan kasbon ${person.name} (${override.toFixed(2)}) melebihi sisa kasbon berjalannya (${openTotal.toFixed(2)}).`,
        );
      }
      if (override.gt(netBeforeAdvance)) {
        throw new AppError(
          "VALIDATION",
          `Potongan kasbon ${person.name} melebihi gaji bersihnya sebelum potongan kasbon, sehingga gaji bersihnya negatif.`,
        );
      }
      advanceDeduction = override;
    }
    // SIM-2 S7B-2 (§6F): cicilan PINJAMAN dipotong sesudah kasbon dari
    // sisa bersih yang sama, sebagai komponen bernama yang terpisah.
    const netBeforeLoan = netBeforeAdvance.minus(advanceDeduction);
    const loanProposal = await proposeLoanDeductions(tx, companyId, person.id, netBeforeLoan);
    const loanDeduction = loanProposal.total;
    if (loanDeduction.gt(0)) {
      extraLines.push({
        code: "loan_installment",
        label: "Cicilan pinjaman karyawan",
        category: "deduction",
        amount: loanDeduction,
        basisAmount: null,
        deductibleAnnual: false,
        basisSnapshot: {
          allocations: loanProposal.allocations.map((row) => ({
            loanId: row.loanId,
            amount: toDb(row.amount),
          })),
        },
      });
    }
    items.push({
      employee: person,
      baseSalary: proratedBase,
      fixedAllowances: proratedAllowances,
      // Snapshot tunjangan memuat pendapatan HR periode ini
      // (lembur/THR) — bruto item & jurnal mencakupnya.
      allowances: proratedAllowances.plus(extraEarnings),
      regularDeductions,
      unpaidLeave: unpaidLeaveAmount,
      deductions: allDeductions,
      advanceDeduction,
      loanDeduction,
      statutory,
      extraLines,
      thrDraftIds: thrDrafts.get(person.id)?.draftIds ?? [],
      net: netBeforeLoan.minus(loanDeduction),
    });
  }
  const totalNet = items.reduce((acc, item) => acc.plus(item.net), d(0));
  if (totalNet.lte(0)) throw new AppError("VALIDATION", "Total gaji bersih harus lebih dari nol.");
  const negativeItem = items.find((item) => item.net.lt(0));
  if (negativeItem) {
    throw new AppError(
      "VALIDATION",
      `Potongan ${negativeItem.employee.name} melebihi gaji brutonya sehingga gaji bersihnya negatif. Periksa data karyawan tersebut.`,
    );
  }

  return {
    period,
    periodStart,
    periodEnd,
    // REM-04 (H-1): dokumen & jurnal payroll bertanggal akhir bulan
    // periode yang sebenarnya, bukan tanggal 28 kaku.
    runDate: periodEnd,
    isFinalPeriod,
    statutoryEnabled: statutoryConfig !== null,
    items,
    totalGross: items.reduce((acc, i) => acc.plus(i.baseSalary).plus(i.allowances), d(0)),
    totalDeductions: items.reduce((acc, i) => acc.plus(i.deductions), d(0)),
    totalUnpaidLeave: items.reduce((acc, i) => acc.plus(i.unpaidLeave), d(0)),
    totalAdvanceDeductions: items.reduce((acc, i) => acc.plus(i.advanceDeduction), d(0)),
    totalLoanDeductions: items.reduce((acc, i) => acc.plus(i.loanDeduction), d(0)),
    totalPph21: items.reduce((acc, i) => acc.plus(i.statutory?.pphAmount ?? d(0)), d(0)),
    totalStatutoryEmployee: items.reduce(
      (acc, i) => acc.plus(i.statutory?.employeeTotal ?? d(0)),
      d(0),
    ),
    totalEmployerContributions: items.reduce(
      (acc, i) => acc.plus(i.statutory?.employerCostTotal ?? d(0)),
      d(0),
    ),
    totalNet,
    minWageViolations,
    warnings: [...statutoryWarnings, ...advanceWarnings],
    thrDrafts,
  };
}

/* ------------------------------------------------------------------ */
/* Bentuk pratinjau (dipakai wizard)                                   */
/* ------------------------------------------------------------------ */

export interface PayrollPreviewLine {
  code: string;
  label: string;
  amount: string;
}

export interface PayrollPreviewItem {
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  position: string | null;
  ptkpStatus: string | null;
  baseSalary: string;
  fixedAllowances: string;
  gross: string;
  earnings: PayrollPreviewLine[];
  regularDeductions: string;
  namedDeductions: PayrollPreviewLine[];
  statutoryEmployee: PayrollPreviewLine[];
  pph21: string;
  taxGross: string;
  advanceDeduction: string;
  loanDeduction: string;
  /** Seluruh potongan yang membentuk bruto − potongan = bersih. */
  totalDeductions: string;
  net: string;
}

export interface PayrollPreview {
  period: string;
  isFinalPeriod: boolean;
  statutoryEnabled: boolean;
  items: PayrollPreviewItem[];
  totalGross: string;
  totalDeductions: string;
  totalStatutoryEmployee: string;
  totalPph21: string;
  totalAdvanceDeductions: string;
  totalLoanDeductions: string;
  totalNet: string;
  warnings: string[];
  minWageViolations: string[];
}

function previewLines(lines: StatutoryLineDraft[]): PayrollPreviewLine[] {
  return lines.map((line) => ({
    code: line.code,
    label: line.label,
    amount: toDb(line.amount),
  }));
}

/**
 * Meratakan draf payroll menjadi bentuk tampilan. Semua angka berasal
 * dari engine hitung yang sama dengan posting — klien tidak menghitung
 * ulang bruto/potongan.
 */
export function buildPayrollPreview(draft: PayrollDraft): PayrollPreview {
  const items: PayrollPreviewItem[] = draft.items.map((item) => {
    const statutoryEmployee = (item.statutory?.lines ?? []).filter(
      (line) => line.category === "statutory_employee",
    );
    const taxGrossLine = (item.statutory?.lines ?? []).find((line) => line.code === "tax_gross");
    const namedDeductions = item.extraLines.filter(
      (line) => line.category === "deduction" && line.code !== "loan_installment",
    );
    const earnings = item.extraLines.filter((line) => line.category === "earning");
    const gross = item.baseSalary.plus(item.allowances);
    const pph21 = item.statutory?.pphAmount ?? d(0);
    const statutoryTotal = item.statutory?.employeeTotal ?? d(0);
    const namedTotal = namedDeductions.reduce((acc, line) => acc.plus(line.amount), d(0));
    const totalDeductions = item.regularDeductions
      .plus(namedTotal)
      .plus(statutoryTotal)
      .plus(pph21)
      .plus(item.advanceDeduction)
      .plus(item.loanDeduction);
    return {
      employeeId: item.employee.id,
      employeeCode: item.employee.code,
      employeeName: item.employee.name,
      position: item.employee.position,
      ptkpStatus: item.employee.ptkpStatus,
      baseSalary: toDb(item.baseSalary),
      fixedAllowances: toDb(item.fixedAllowances),
      gross: toDb(gross),
      earnings: previewLines(earnings),
      regularDeductions: toDb(item.regularDeductions),
      namedDeductions: previewLines(namedDeductions),
      statutoryEmployee: previewLines(statutoryEmployee),
      pph21: toDb(pph21),
      taxGross: toDb(taxGrossLine?.amount ?? 0),
      advanceDeduction: toDb(item.advanceDeduction),
      loanDeduction: toDb(item.loanDeduction),
      totalDeductions: toDb(totalDeductions),
      net: toDb(item.net),
    };
  });
  return {
    period: draft.period,
    isFinalPeriod: draft.isFinalPeriod,
    statutoryEnabled: draft.statutoryEnabled,
    items,
    totalGross: toDb(draft.totalGross),
    // Bruto − bersih = seluruh potongan; angka ini selalu cocok dengan
    // penjumlahan komponen baris di atas.
    totalDeductions: toDb(draft.totalGross.minus(draft.totalNet)),
    totalStatutoryEmployee: toDb(draft.totalStatutoryEmployee),
    totalPph21: toDb(draft.totalPph21),
    totalAdvanceDeductions: toDb(draft.totalAdvanceDeductions),
    totalLoanDeductions: toDb(draft.totalLoanDeductions),
    totalNet: toDb(draft.totalNet),
    warnings: draft.warnings,
    minWageViolations: draft.minWageViolations,
  };
}
