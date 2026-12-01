import type { Tx } from "@/db";
import { d, type MoneyInput } from "@/lib/money";
import { isBelowMinimumWage } from "@/lib/payroll-indonesia";
import { getMinimumWage } from "@/server/payroll-indonesia";

/**
 * PAY-06/TC-12: satu pesan pelanggaran upah minimum untuk pemroses
 * payroll (null = lolos). Dipisah dari payroll-indonesia agar berkas
 * domain konfigurasi tetap di bawah plafon ukuran arsitektur.
 */
export async function minimumWageViolationFor(
  tx: Tx,
  companyId: string,
  person: {
    name: string;
    workRegionCode: string | null;
    baseSalary: MoneyInput;
    allowances: MoneyInput;
  },
  year: number,
): Promise<string | null> {
  if (!person.workRegionCode) return null;
  const minimum = await getMinimumWage(tx, companyId, person.workRegionCode, year);
  if (!minimum) return null;
  const wage = d(person.baseSalary).plus(d(person.allowances));
  if (!isBelowMinimumWage(wage, minimum.amount)) return null;
  return `${person.name} (${minimum.regionName}: upah ${wage.toFixed(0)} < minimum ${d(minimum.amount).toFixed(0)})`;
}
