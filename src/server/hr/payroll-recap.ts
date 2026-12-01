/**
 * Rekap payroll per run untuk slip, halaman detail, dan ekspor setoran.
 *
 * Dipisah dari `payroll-indonesia` (engine konfigurasi/statutory) agar
 * berkas domain konfigurasi tetap di bawah plafon ukuran arsitektur.
 */
import { and, asc, eq } from "drizzle-orm";
import type { Db, Tx } from "@/db";
import { employees, payrollItemLines, payrollItems } from "@/db/schema";
import { d, toDb } from "@/lib/money";
import {
  EMPLOYEE_IDENTITY_LINE_CODE,
  parseEmployeeIdentitySnapshot,
} from "./identity";

type Executor = Tx | Db;

export interface PayrollRecapRow {
  itemId: string;
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  position: string | null;
  ptkpStatus: string | null;
  gross: string;
  regularDeductions: string;
  statutoryEmployee: Record<string, string>;
  statutoryEmployer: Record<string, string>;
  /** Iuran perusahaan yang benar-benar menjadi beban kas (JKP tidak masuk). */
  statutoryEmployerCost: Record<string, string>;
  pph21: string;
  /** Penghasilan bruto pajak dari snapshot tax_gross (bukan setoran). */
  taxGross: string;
  advanceDeduction: string;
  loanDeduction: string;
  net: string;
}

export interface PayrollRecapTotals {
  gross: string;
  regularDeductions: string;
  statutoryEmployee: string;
  statutoryEmployerReported: string;
  employerCost: string;
  jkpEmployer: string;
  pph21: string;
  taxGross: string;
  advanceDeduction: string;
  loanDeduction: string;
  net: string;
}

function sumMoney(values: Iterable<string>): string {
  let total = d(0);
  for (const value of values) total = total.plus(d(value));
  return toDb(total);
}

/**
 * Rekap per karyawan satu run. HR-11: identitas/PTKP dibaca dari
 * snapshot `employee_identity`; run lama tanpa snapshot memakai data
 * live sebagai fallback. HR-12: membawa pinjaman & bruto pajak serta
 * memisahkan iuran perusahaan beban kas dari JKP.
 */
export async function getPayrollRecap(
  tx: Executor,
  companyId: string,
  runId: string,
): Promise<PayrollRecapRow[]> {
  const items = await tx
    .select({
      itemId: payrollItems.id,
      employeeId: payrollItems.employeeId,
      employeeCode: employees.code,
      employeeName: employees.name,
      position: employees.position,
      ptkpStatus: employees.ptkpStatus,
      baseSalary: payrollItems.baseSalary,
      allowances: payrollItems.allowances,
      deductions: payrollItems.deductions,
      advanceDeduction: payrollItems.advanceDeduction,
      loanDeduction: payrollItems.loanDeduction,
      net: payrollItems.net,
    })
    .from(payrollItems)
    .leftJoin(employees, eq(payrollItems.employeeId, employees.id))
    .where(and(eq(payrollItems.companyId, companyId), eq(payrollItems.runId, runId)))
    .orderBy(asc(employees.name));
  const lines = await tx
    .select()
    .from(payrollItemLines)
    .where(and(eq(payrollItemLines.companyId, companyId), eq(payrollItemLines.runId, runId)));
  const linesByItem = new Map<string, typeof lines>();
  for (const line of lines) {
    const list = linesByItem.get(line.itemId) ?? [];
    list.push(line);
    linesByItem.set(line.itemId, list);
  }
  return items.map((item) => {
    const itemLines = linesByItem.get(item.itemId) ?? [];
    const statutoryEmployee: Record<string, string> = {};
    const statutoryEmployer: Record<string, string> = {};
    const statutoryEmployerCost: Record<string, string> = {};
    let pph21 = "0";
    let taxGross = "0";
    let identity: ReturnType<typeof parseEmployeeIdentitySnapshot> = null;
    for (const line of itemLines) {
      if (line.code === EMPLOYEE_IDENTITY_LINE_CODE) {
        identity = parseEmployeeIdentitySnapshot(line.basisSnapshot);
      }
      if (line.category === "statutory_employee") statutoryEmployee[line.code] = line.amount;
      if (line.category === "statutory_employer") {
        statutoryEmployer[line.code] = line.amount;
        // basisSnapshot lama dari engine selalu menulis flag ini;
        // ketiadaannya (data pra-flag) diperlakukan sebagai beban kas
        // agar tidak ada iuran yang hilang dari laporan.
        if (line.basisSnapshot?.countsAsEmployerCost !== false) {
          statutoryEmployerCost[line.code] = line.amount;
        }
      }
      if (line.code === "pph21") pph21 = line.amount;
      if (line.code === "tax_gross") taxGross = line.amount;
    }
    return {
      itemId: item.itemId,
      employeeId: item.employeeId,
      employeeCode: identity?.code ?? item.employeeCode ?? "—",
      employeeName: identity?.name ?? item.employeeName ?? "—",
      position: identity?.position !== undefined ? identity.position : item.position,
      ptkpStatus: identity?.ptkpStatus !== undefined ? identity.ptkpStatus : (item.ptkpStatus ?? null),
      gross: toDb(d(item.baseSalary).plus(d(item.allowances))),
      regularDeductions: item.deductions,
      statutoryEmployee,
      statutoryEmployer,
      statutoryEmployerCost,
      pph21,
      taxGross,
      advanceDeduction: item.advanceDeduction,
      loanDeduction: item.loanDeduction,
      net: item.net,
    };
  }).sort((a, b) => a.employeeName.localeCompare(b.employeeName));
}

/** Total rekap — dipakai halaman rekap & ekspor agar angkanya identik. */
export function summarizePayrollRecap(rows: PayrollRecapRow[]): PayrollRecapTotals {
  const statutoryEmployee = sumMoney(
    rows.flatMap((row) => Object.values(row.statutoryEmployee)),
  );
  const statutoryEmployerReported = sumMoney(
    rows.flatMap((row) => Object.values(row.statutoryEmployer)),
  );
  const employerCost = sumMoney(
    rows.flatMap((row) => Object.values(row.statutoryEmployerCost)),
  );
  return {
    gross: sumMoney(rows.map((row) => row.gross)),
    regularDeductions: sumMoney(rows.map((row) => row.regularDeductions)),
    statutoryEmployee,
    statutoryEmployerReported,
    employerCost,
    jkpEmployer: toDb(d(statutoryEmployerReported).minus(d(employerCost))),
    pph21: sumMoney(rows.map((row) => row.pph21)),
    taxGross: sumMoney(rows.map((row) => row.taxGross)),
    advanceDeduction: sumMoney(rows.map((row) => row.advanceDeduction)),
    loanDeduction: sumMoney(rows.map((row) => row.loanDeduction)),
    net: sumMoney(rows.map((row) => row.net)),
  };
}
