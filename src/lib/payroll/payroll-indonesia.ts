/**
 * SIM-2 S2 — Engine Payroll Indonesia (logika murni, tanpa DB).
 *
 * Engine TIDAK mengandung satu pun angka regulasi: tarif TER, tarif
 * Pasal 17, PTKP, tarif/batas BPJS, biaya jabatan, pengali lembur, dan
 * aturan THR semuanya tiba sebagai `StatutoryConfig` yang dibaca dari
 * tabel konfigurasi per perusahaan (lihat
 * `src/server/payroll-indonesia.ts`). Mengubah konfigurasi mengubah
 * hasil — dibuktikan test "ganti tarif TER di konfigurasi".
 *
 * Seluruh uang memakai Decimal (`src/lib/money.ts`); hasil iuran &
 * pajak dibulatkan ke rupiah penuh (praktik pemotongan PPh 21/BPJS).
 */
import { AppError } from "@/lib/errors";
import { Decimal, d, type MoneyInput } from "@/lib/money";
import type {
  OvertimeDayType,
  StatutoryProgramCode,
  TerCategoryCode,
} from "@/lib/payroll-indonesia-defaults";

export type { OvertimeDayType, StatutoryProgramCode, TerCategoryCode };

export interface BracketRow {
  lower: MoneyInput;
  upper: MoneyInput | null;
  rate: MoneyInput; // persen
}

export interface PtkpRow {
  code: string;
  annualAmount: MoneyInput;
  terCategory: TerCategoryCode;
}

export interface ProgramRow {
  program: StatutoryProgramCode;
  riskClass: string | null;
  isEnabled: boolean;
  employerRate: MoneyInput; // persen
  employeeRate: MoneyInput; // persen
  wageCap: MoneyInput | null;
  wageFloor: MoneyInput | null;
  addsToTaxGross: boolean;
  employeeDeductibleAnnual: boolean;
  countsAsEmployerCost: boolean;
  fundingNote: string | null;
  /** Tanggal efektif baris konfigurasi — dipakai preflight batas tahunan. */
  effectiveFrom?: string;
  effectiveTo?: string | null;
}

export interface OvertimeRuleRow {
  dayType: OvertimeDayType;
  hourFrom: number;
  hourTo: number | null;
  multiplier: MoneyInput;
}

export interface StatutoryConfig {
  pph21Enabled: boolean;
  ptkp: PtkpRow[];
  terBrackets: Record<TerCategoryCode, BracketRow[]>;
  taxBrackets: BracketRow[];
  programs: ProgramRow[];
  parameters: Record<string, string>;
  overtimeRules: OvertimeRuleRow[];
}

export function param(config: StatutoryConfig, key: string, fallback = 0): Decimal {
  const raw = config.parameters[key];
  return raw === undefined ? d(fallback) : d(raw);
}

function roundRupiah(value: Decimal): Decimal {
  return value.toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
}

export function findPtkp(config: StatutoryConfig, code: string | null | undefined): PtkpRow | null {
  if (!code) return null;
  return config.ptkp.find((row) => row.code === code) ?? null;
}

/**
 * Tarif TER (persen) untuk kategori & bruto bulanan tertentu.
 *
 * PAY-10: batas atas tiap lapisan bersifat INKLUSIF dan batas bawah
 * efektif adalah batas atas lapisan sebelumnya — bukan `lowerBound`
 * tersimpan. Semai lama memakai `lower = upper + 1` sehingga bruto
 * pecahan (mis. 5.400.000,50) jatuh di celah 1 rupiah dan dulu
 * menghasilkan PPh 0%. Urutan berdasarkan `upper` membuat setiap
 * rupiah positif pasti masuk tepat satu lapisan, baik untuk data lama
 * maupun semai baru (`lower = upper`). Tabel yang tidak mencakup bruto
 * adalah konfigurasi rusak: error, bukan diam-diam 0%.
 */
export function terRateFor(
  config: StatutoryConfig,
  category: TerCategoryCode,
  monthlyTaxGross: MoneyInput,
): Decimal {
  const gross = d(monthlyTaxGross);
  if (gross.lte(0)) return d(0);
  const rows = [...(config.terBrackets[category] ?? [])].sort((a, b) => {
    const aUpper = a.upper === null || a.upper === undefined ? null : d(a.upper);
    const bUpper = b.upper === null || b.upper === undefined ? null : d(b.upper);
    if (aUpper === null && bUpper === null) return 0;
    if (aUpper === null) return 1;
    if (bUpper === null) return -1;
    return aUpper.comparedTo(bUpper);
  });
  if (rows.length === 0) {
    throw new AppError(
      "VALIDATION",
      `Tabel TER kategori ${category} belum diatur. Periksa Pengaturan → Payroll Indonesia sebelum memproses payroll.`,
    );
  }
  let floor = d(rows[0].lower);
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    const upper = row.upper === null || row.upper === undefined ? null : d(row.upper);
    const aboveFloor = index === 0 ? gross.gte(floor) : gross.gt(floor);
    if (aboveFloor && (upper === null || gross.lte(upper))) return d(row.rate);
    if (upper !== null) floor = upper;
  }
  throw new AppError(
    "VALIDATION",
    `Tabel TER kategori ${category} tidak memiliki lapisan untuk bruto ${gross.toFixed(2)}. Lengkapi tabel di Pengaturan → Payroll Indonesia.`,
  );
}

export interface StatutoryPreflightIssue {
  code: string;
  severity: "blocking" | "warning";
  message: string;
}

export interface StatutoryPreflightInput {
  year: number;
  /** Tanggal acuan (biasanya awal periode payroll), YYYY-MM-DD. */
  asOfDate: string;
}

function validateTerTable(config: StatutoryConfig, category: TerCategoryCode): StatutoryPreflightIssue[] {
  const issues: StatutoryPreflightIssue[] = [];
  const rows = [...(config.terBrackets[category] ?? [])].sort((a, b) => {
    const aUpper = a.upper === null || a.upper === undefined ? null : d(a.upper);
    const bUpper = b.upper === null || b.upper === undefined ? null : d(b.upper);
    if (aUpper === null && bUpper === null) return 0;
    if (aUpper === null) return 1;
    if (bUpper === null) return -1;
    return aUpper.comparedTo(bUpper);
  });
  if (rows.length === 0) {
    issues.push({
      code: `ter_${category}_empty`,
      severity: "blocking",
      message: `Tabel TER kategori ${category} kosong — PPh 21 tidak dapat dihitung.`,
    });
    return issues;
  }
  let previousUpper: Decimal | null = null;
  let sawUnbounded = false;
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    const upper = row.upper === null || row.upper === undefined ? null : d(row.upper);
    if (sawUnbounded) {
      issues.push({
        code: `ter_${category}_row_after_unbounded`,
        severity: "blocking",
        message: `Tabel TER kategori ${category} memiliki lapisan setelah lapisan tanpa batas atas.`,
      });
      break;
    }
    if (upper !== null && previousUpper !== null) {
      if (upper.lte(previousUpper)) {
        issues.push({
          code: `ter_${category}_not_ascending`,
          severity: "blocking",
          message: `Batas atas tabel TER kategori ${category} tidak menaik (${previousUpper.toFixed(0)} → ${upper.toFixed(0)}).`,
        });
        break;
      }
      const lower = d(row.lower);
      // Data semai lama memakai lower = upper sebelumnya + 1; data baru
      // memakai lower = upper sebelumnya. Celah lebih dari 1 rupiah
      // berarti tabel tidak bersambung.
      if (lower.gt(previousUpper.plus(1))) {
        issues.push({
          code: `ter_${category}_gap`,
          severity: "blocking",
          message: `Tabel TER kategori ${category} tidak bersambung pada batas ${previousUpper.toFixed(2)} (lapisan berikut mulai ${lower.toFixed(2)}).`,
        });
        break;
      }
    }
    if (upper === null) sawUnbounded = true;
    else previousUpper = upper;
  }
  if (!sawUnbounded) {
    issues.push({
      code: `ter_${category}_no_top_layer`,
      severity: "blocking",
      message: `Tabel TER kategori ${category} tidak memiliki lapisan tanpa batas atas.`,
    });
  }
  return issues;
}

function validateTaxBrackets(config: StatutoryConfig): StatutoryPreflightIssue[] {
  const issues: StatutoryPreflightIssue[] = [];
  const rows = [...config.taxBrackets].sort((a, b) => d(a.lower).comparedTo(d(b.lower)));
  if (rows.length === 0) {
    issues.push({
      code: "tax_brackets_empty",
      severity: "blocking",
      message: "Tarif Pasal 17 belum diatur — hitung ulang masa pajak terakhir tidak dapat dilakukan.",
    });
    return issues;
  }
  if (d(rows[0].lower).gt(0)) {
    issues.push({
      code: "tax_brackets_start",
      severity: "blocking",
      message: "Tarif Pasal 17 harus dimulai dari batas bawah 0.",
    });
  }
  let previousUpper: Decimal | null = null;
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    const lower = d(row.lower);
    const upper = row.upper === null || row.upper === undefined ? null : d(row.upper);
    if (index > 0) {
      if (previousUpper === null) {
        issues.push({
          code: "tax_brackets_after_unbounded",
          severity: "blocking",
          message: "Tarif Pasal 17 memiliki lapisan setelah lapisan tanpa batas atas.",
        });
        break;
      }
      if (lower.lt(previousUpper)) {
        issues.push({
          code: "tax_brackets_overlap",
          severity: "blocking",
          message: `Tarif Pasal 17 tumpang tindih pada batas ${lower.toFixed(2)}.`,
        });
        break;
      }
      if (lower.gt(previousUpper)) {
        issues.push({
          code: "tax_brackets_gap",
          severity: "blocking",
          message: `Tarif Pasal 17 memiliki celah antara ${previousUpper.toFixed(2)} dan ${lower.toFixed(2)}.`,
        });
        break;
      }
    }
    previousUpper = upper;
  }
  if (previousUpper !== null) {
    issues.push({
      code: "tax_brackets_no_top_layer",
      severity: "blocking",
      message: "Tarif Pasal 17 tidak memiliki lapisan tanpa batas atas.",
    });
  }
  return issues;
}

/**
 * PAY-07/PAY-10: preflight konfigurasi statutory sebelum payroll.
 * Kesalahan tabel (celah/lapisan hilang) memblokir; batas upah JP yang
 * belum diperbarui untuk tahun berjalan di-flag sebagai peringatan —
 * angka resmi tidak pernah dikarang, admin menambah baris bertanggal
 * efektif setelah verifikasi.
 */
export function preflightStatutoryConfig(
  config: StatutoryConfig,
  input: StatutoryPreflightInput,
): StatutoryPreflightIssue[] {
  const issues: StatutoryPreflightIssue[] = [];
  if (config.pph21Enabled) {
    if (config.ptkp.length === 0) {
      issues.push({
        code: "ptkp_empty",
        severity: "blocking",
        message: "Status PTKP belum diatur — PPh 21 tidak dapat dihitung.",
      });
    }
    issues.push(...validateTaxBrackets(config));
    for (const category of ["A", "B", "C"] as TerCategoryCode[]) {
      issues.push(...validateTerTable(config, category));
    }
  }

  const jpRows = config.programs.filter(
    (row) => row.program === "jp" && row.isEnabled && row.wageCap !== null && row.wageCap !== undefined,
  );
  if (jpRows.length > 0) {
    const reviewDate = `${input.year}-03-01`;
    const latest = [...jpRows].sort((a, b) =>
      (a.effectiveFrom ?? "0000-00-00") < (b.effectiveFrom ?? "0000-00-00") ? 1 : -1,
    )[0];
    const latestFrom = latest.effectiveFrom ?? "";
    if (input.asOfDate >= reviewDate && latestFrom < reviewDate) {
      issues.push({
        code: "jp_wage_cap_stale",
        severity: "warning",
        message: `Batas upah JP ${input.year} belum dikonfirmasi: konfigurasi terakhir efektif ${latestFrom || "tanpa tanggal"} (batas Rp${d(latest.wageCap as MoneyInput).toFixed(0)}). Tambahkan baris program JP resmi bertanggal efektif ${reviewDate} di Pengaturan → Payroll Indonesia; payroll tetap memakai batas lama sampai diverifikasi.`,
      });
    }
  }
  return issues;
}

export interface MonthlyPphResult {
  rate: Decimal;
  amount: Decimal;
  surchargeApplied: boolean;
}

/** PPh 21 masa berjalan (Jan–Nov): TER × bruto pajak sebulan. */
export function computeMonthlyPph21(input: {
  config: StatutoryConfig;
  category: TerCategoryCode;
  taxGross: MoneyInput;
  hasNpwp: boolean;
}): MonthlyPphResult {
  const rate = terRateFor(input.config, input.category, input.taxGross);
  let amount = d(input.taxGross).mul(rate).div(100);
  let surchargeApplied = false;
  if (!input.hasNpwp) {
    const surcharge = param(input.config, "non_npwp_surcharge_rate", 0);
    if (surcharge.gt(0)) {
      amount = amount.mul(d(100).plus(surcharge)).div(100);
      surchargeApplied = true;
    }
  }
  return { rate, amount: roundRupiah(amount), surchargeApplied };
}

/** Pajak progresif Pasal 17 atas PKP (dipakai masa pajak terakhir). */
export function computeProgressiveTax(brackets: BracketRow[], pkp: MoneyInput): Decimal {
  const income = d(pkp);
  if (income.lte(0)) return d(0);
  const rows = [...brackets].sort((a, b) => d(a.lower).comparedTo(d(b.lower)));
  let tax = d(0);
  for (const row of rows) {
    const lower = d(row.lower);
    const upper = row.upper === null || row.upper === undefined ? null : d(row.upper);
    if (income.lte(lower)) continue;
    const taxableTop = upper === null ? income : Decimal.min(income, upper);
    const slice = taxableTop.minus(lower);
    if (slice.gt(0)) tax = tax.plus(slice.mul(d(row.rate)).div(100));
  }
  return roundRupiah(tax);
}

export interface AnnualPphResult {
  biayaJabatan: Decimal;
  netIncome: Decimal;
  pkp: Decimal;
  annualTax: Decimal;
  surchargeApplied: boolean;
}

/**
 * Hitungan setahun masa pajak terakhir (PMK 168/2023): bruto setahun −
 * biaya jabatan (5%, terbatas per bulan & per tahun berjalan) − iuran
 * pekerja yang dapat dikurangkan (JHT/JP) − PTKP → PKP dibulatkan ke
 * bawah ke ribuan → tarif Pasal 17.
 */
export function computeAnnualPph21(input: {
  config: StatutoryConfig;
  annualTaxGross: MoneyInput;
  annualDeductibleContributions: MoneyInput;
  ptkpAmount: MoneyInput;
  monthsWorked: number;
  hasNpwp: boolean;
}): AnnualPphResult {
  const gross = d(input.annualTaxGross);
  const rateBiaya = param(input.config, "biaya_jabatan_rate", 0);
  const capYear = param(input.config, "biaya_jabatan_cap_year", 0);
  const capMonth = param(input.config, "biaya_jabatan_cap_month", 0);
  let biayaJabatan = gross.mul(rateBiaya).div(100);
  if (capYear.gt(0)) biayaJabatan = Decimal.min(biayaJabatan, capYear);
  if (capMonth.gt(0) && input.monthsWorked > 0) {
    biayaJabatan = Decimal.min(biayaJabatan, capMonth.mul(input.monthsWorked));
  }
  const netIncome = gross.minus(biayaJabatan).minus(d(input.annualDeductibleContributions));
  let pkp = netIncome.minus(d(input.ptkpAmount));
  if (pkp.lt(0)) pkp = d(0);
  pkp = pkp.div(1000).floor().mul(1000);
  let tax = computeProgressiveTax(input.config.taxBrackets, pkp);
  let surchargeApplied = false;
  if (!input.hasNpwp) {
    const surcharge = param(input.config, "non_npwp_surcharge_rate", 0);
    if (surcharge.gt(0)) {
      tax = roundRupiah(tax.mul(d(100).plus(surcharge)).div(100));
      surchargeApplied = true;
    }
  }
  return { biayaJabatan, netIncome, pkp, annualTax: tax, surchargeApplied };
}

export interface ContributionResult {
  program: StatutoryProgramCode;
  riskClass: string | null;
  basis: Decimal;
  employee: Decimal;
  employer: Decimal;
  employerRate: Decimal;
  employeeRate: Decimal;
  addsToTaxGross: boolean;
  employeeDeductibleAnnual: boolean;
  countsAsEmployerCost: boolean;
  fundingNote: string | null;
}

export function contributionBasis(program: ProgramRow, wage: MoneyInput): Decimal {
  let basis = d(wage);
  if (program.wageFloor !== null && program.wageFloor !== undefined) {
    basis = Decimal.max(basis, d(program.wageFloor));
  }
  if (program.wageCap !== null && program.wageCap !== undefined) {
    basis = Decimal.min(basis, d(program.wageCap));
  }
  return basis;
}

export function computeContribution(program: ProgramRow, wage: MoneyInput): ContributionResult {
  const basis = contributionBasis(program, wage);
  return {
    program: program.program,
    riskClass: program.riskClass,
    basis,
    employee: roundRupiah(basis.mul(d(program.employeeRate)).div(100)),
    employer: roundRupiah(basis.mul(d(program.employerRate)).div(100)),
    employerRate: d(program.employerRate),
    employeeRate: d(program.employeeRate),
    addsToTaxGross: program.addsToTaxGross,
    employeeDeductibleAnnual: program.employeeDeductibleAnnual,
    countsAsEmployerCost: program.countsAsEmployerCost,
    fundingNote: program.fundingNote,
  };
}

/**
 * Seluruh iuran seorang karyawan untuk satu periode. Hanya program
 * yang aktif di konfigurasi perusahaan DAN diikuti karyawan
 * (enrollments; ketiadaan baris enrollment = ikut) yang dihitung.
 * JKK memilih baris sesuai kelas risiko karyawan.
 */
export function computeContributions(input: {
  config: StatutoryConfig;
  wage: MoneyInput;
  enrollments?: Partial<Record<StatutoryProgramCode, boolean>>;
  jkkRiskClass?: string | null;
}): ContributionResult[] {
  const results: ContributionResult[] = [];
  const byProgram = new Map<StatutoryProgramCode, ProgramRow[]>();
  for (const row of input.config.programs) {
    if (!row.isEnabled) continue;
    const list = byProgram.get(row.program) ?? [];
    list.push(row);
    byProgram.set(row.program, list);
  }
  for (const [program, rows] of byProgram) {
    if (input.enrollments && input.enrollments[program] === false) continue;
    let row: ProgramRow | undefined;
    if (program === "jkk") {
      // Tanpa kelas risiko pada karyawan, bawaan yang deterministik
      // adalah kelas sangat rendah (tarif terkecil) — bukan baris acak.
      row =
        rows.find((candidate) => candidate.riskClass === (input.jkkRiskClass ?? null)) ??
        rows.find((candidate) => candidate.riskClass === null) ??
        rows.find((candidate) => candidate.riskClass === "very_low") ??
        [...rows].sort((a, b) => d(a.employerRate).comparedTo(d(b.employerRate)))[0];
    } else {
      row = rows.find((candidate) => candidate.riskClass === null) ?? rows[0];
    }
    if (!row) continue;
    results.push(computeContribution(row, input.wage));
  }
  const order: StatutoryProgramCode[] = ["bpjs_kes", "jht", "jkk", "jkm", "jp", "jkp"];
  return results.sort((a, b) => order.indexOf(a.program) - order.indexOf(b.program));
}

/**
 * THR (Permenaker 6/2016): masa kerja ≥ ambang penuh → 1 bulan upah;
 * di antara ambang minimum & penuh → prorata masa kerja ÷ ambang
 * penuh; di bawah minimum → tidak berhak.
 */
export function computeThr(input: {
  config: StatutoryConfig;
  monthlyWage: MoneyInput;
  monthsOfService: number;
}): Decimal {
  const minMonths = param(input.config, "thr_min_months", 1).toNumber();
  const fullMonths = param(input.config, "thr_full_months", 12).toNumber();
  if (input.monthsOfService < minMonths) return d(0);
  if (input.monthsOfService >= fullMonths) return d(input.monthlyWage);
  return roundRupiah(d(input.monthlyWage).mul(input.monthsOfService).div(fullMonths));
}

export interface OvertimeEntry {
  dayType: OvertimeDayType;
  hours: number;
}

/**
 * Upah lembur (PP 35/2021 Pasal 31–32): upah sejam = upah sebulan ÷
 * pembagi konfigurasi; tiap jam dikenai pengali baris aturan menurut
 * jenis hari & urutan jam.
 */
export function computeOvertimePay(input: {
  config: StatutoryConfig;
  monthlyWage: MoneyInput;
  entries: OvertimeEntry[];
}): { hourlyWage: Decimal; total: Decimal } {
  const divisor = param(input.config, "overtime_hourly_divisor", 173);
  const hourlyWage = divisor.gt(0) ? d(input.monthlyWage).div(divisor) : d(0);
  let total = d(0);
  for (const entry of input.entries) {
    const totalHours = d(entry.hours);
    if (totalHours.lte(0)) continue;

    const rules = input.config.overtimeRules
      .filter((rule) => rule.dayType === entry.dayType)
      .sort((a, b) => a.hourFrom - b.hourFrom);

    for (const rule of rules) {
      const tierStart = d(Math.max(0, rule.hourFrom - 1));
      if (totalHours.lte(tierStart)) continue;
      const tierEnd = rule.hourTo === null ? null : d(rule.hourTo);
      const effectiveEnd = tierEnd === null ? totalHours : Decimal.min(totalHours, tierEnd);
      const hoursInTier = effectiveEnd.minus(tierStart);
      if (hoursInTier.gt(0)) {
        total = total.plus(hourlyWage.mul(d(rule.multiplier)).mul(hoursInTier));
      }
    }
  }
  return { hourlyWage, total: roundRupiah(total) };
}

/** Pemeriksaan upah minimum (TC-12): murni perbandingan terhadap konfigurasi wilayah. */
export function isBelowMinimumWage(wage: MoneyInput, minimum: MoneyInput): boolean {
  return d(wage).lt(d(minimum));
}
