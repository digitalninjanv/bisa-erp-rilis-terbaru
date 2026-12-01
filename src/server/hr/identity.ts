/**
 * Snapshot identitas karyawan pada saat run payroll.
 *
 * Skema payroll belum punya kolom khusus nama/jabatan/PTKP per item.
 * Sampai kolom itu diputuskan, snapshot disimpan sebagai baris
 * `payroll_item_lines` berkode `employee_identity` di kolom JSON
 * `basis_snapshot` yang sudah ada — tanpa migrasi. Slip, rekap, dan
 * ekspor membacanya lebih dulu sehingga cetak ulang run lama tidak
 * berubah ketika data karyawan diubah.
 */
export const EMPLOYEE_IDENTITY_LINE_CODE = "employee_identity";

export interface EmployeeIdentitySnapshot extends Record<string, unknown> {
  employeeId: string;
  name: string;
  code: string;
  position: string | null;
  ptkpStatus: string | null;
  npwp: string | null;
  nik: string | null;
  capturedAt: string;
}

export function buildEmployeeIdentitySnapshot(
  employee: {
    id: string;
    name: string;
    code: string;
    position: string | null;
    ptkpStatus?: string | null;
    npwp?: string | null;
    nik?: string | null;
  },
  capturedAt: string,
): EmployeeIdentitySnapshot {
  return {
    employeeId: employee.id,
    name: employee.name,
    code: employee.code,
    position: employee.position,
    ptkpStatus: employee.ptkpStatus ?? null,
    npwp: employee.npwp ?? null,
    nik: employee.nik ?? null,
    capturedAt,
  };
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** Membaca snapshot dengan aman; nilai rusak/kosong berarti fallback data live. */
export function parseEmployeeIdentitySnapshot(
  value: unknown,
): Partial<EmployeeIdentitySnapshot> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const name = asString(record.name);
  const code = asString(record.code);
  if (!name && !code) return null;
  return {
    employeeId: asString(record.employeeId) ?? undefined,
    name: name ?? undefined,
    code: code ?? undefined,
    // Kunci yang tidak ada pada snapshot lama tidak boleh menutupi
    // data live; nilai null yang tersimpan tetap berarti "kosong".
    position: "position" in record ? asString(record.position) : undefined,
    ptkpStatus: "ptkpStatus" in record ? asString(record.ptkpStatus) : undefined,
    npwp: "npwp" in record ? asString(record.npwp) : undefined,
    nik: "nik" in record ? asString(record.nik) : undefined,
    capturedAt: asString(record.capturedAt) ?? undefined,
  };
}
