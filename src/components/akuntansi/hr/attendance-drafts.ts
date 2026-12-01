/**
 * Logika murni roster absensi harian — dipisah dari komponen agar
 * perilaku bulk-fill dapat diuji tanpa render.
 *
 * HR-15: status awal SELALU berasal dari record yang dimuat. Bulk-fill
 * hanya boleh menyentuh karyawan yang statusnya benar-benar kosong;
 * status cuti/alpa yang sudah ada tidak boleh berubah hanya karena
 * record-nya tidak ikut terambil.
 */
export type AttendanceDraftStatus = "" | "present" | "permit" | "sick" | "leave" | "absent";

export type AttendanceDraft = {
  status: AttendanceDraftStatus;
  checkIn: string;
  checkOut: string;
  note: string;
};

export type ExistingAttendance = {
  employeeId: string;
  status: AttendanceDraftStatus;
  checkIn: string | null;
  checkOut: string | null;
  note: string | null;
};

export function buildAttendanceDrafts(
  employees: Array<{ id: string }>,
  records: ExistingAttendance[],
): Record<string, AttendanceDraft> {
  const existingByEmployee = new Map(records.map((row) => [row.employeeId, row]));
  return Object.fromEntries(
    employees.map((employee) => {
      const existing = existingByEmployee.get(employee.id);
      return [
        employee.id,
        {
          status: existing?.status ?? "",
          checkIn: existing?.checkIn?.slice(0, 5) ?? "",
          checkOut: existing?.checkOut?.slice(0, 5) ?? "",
          note: existing?.note ?? "",
        },
      ];
    }),
  );
}

/** Isi "hadir" hanya untuk baris yang belum punya status. */
export function fillMissingAttendance(
  drafts: Record<string, AttendanceDraft>,
): Record<string, AttendanceDraft> {
  return Object.fromEntries(
    Object.entries(drafts).map(([employeeId, entry]) => [
      employeeId,
      entry.status ? entry : { ...entry, status: "present" as const },
    ]),
  );
}
