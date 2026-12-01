import { withApiError } from "@/lib/api-error";
import { NextRequest } from "next/server";
import { and, eq } from "drizzle-orm";
import { withCompany, withCompanyReadOnly } from "@/db/tenant";
import { payrollRuns } from "@/db/schema";
import { csvResponse, toCsv } from "@/lib/csv";
import { xlsxResponse, type XlsxCell } from "@/lib/xlsx";
import { d, toDb } from "@/lib/money";
import { getPayrollRecap } from "@/server/hr";
import { writeAudit } from "@/server/audit";
import { requirePermission } from "@/lib/session";
import { requireFreshSession } from "@/lib/session-freshness";
import { assertModuleEnabled } from "@/lib/modules";

export const runtime = "nodejs";

/**
 * SIM-2 S2 — Rekap payroll per run untuk setoran PPh 21 & BPJS.
 * Format: satu baris per karyawan; kolom iuran per program terpisah
 * pekerja/perusahaan. HR-12: kasbon & cicilan pinjaman serta bruto
 * pajak ikut tampil; iuran JKP dipisah karena bukan beban kas
 * perusahaan. "Total setoran" = iuran pekerja + iuran perusahaan
 * (beban kas, tanpa JKP) + PPh 21.
 * Parameter wajib: ?runId=<uuid>.
 */
const EMPLOYEE_COLUMNS: Array<{ code: string; header: string }> = [
  { code: "bpjs_kes_employee", header: "BPJS Kesehatan (pekerja)" },
  { code: "jht_employee", header: "JHT (pekerja)" },
  { code: "jp_employee", header: "JP (pekerja)" },
];
const EMPLOYER_COLUMNS: Array<{ code: string; header: string }> = [
  { code: "bpjs_kes_employer", header: "BPJS Kesehatan (perusahaan)" },
  { code: "jht_employer", header: "JHT (perusahaan)" },
  { code: "jkk_employer", header: "JKK (perusahaan)" },
  { code: "jkm_employer", header: "JKM (perusahaan)" },
  { code: "jp_employer", header: "JP (perusahaan)" },
  { code: "jkp_employer", header: "JKP (perusahaan)" },
];

function sumRecord(record: Record<string, string>): string {
  return toDb(Object.values(record).reduce((acc, value) => acc.plus(d(value)), d(0)));
}

async function GETHandler(request: NextRequest) {
  // A-28 Tahap 5 (H-HR-01): rekap ini adalah dokumen angka gaji yang
  // keluar dari layar — gerbangnya izin lihat angka gaji
  // `payroll.salary`, bukan payroll.view umum. Pemilik dapat memberi
  // izin ini sendiri ke peran kustom (mis. akuntan pemeriksa) tanpa
  // membuka seluruh halaman HR.
  const ctx = await requirePermission("payroll.salary");
  // CORE-03: modul HR yang dimatikan harus menutup ekspor gaji juga,
  // bukan hanya navigasi halaman. Izin field-level tetap dipertahankan.
  assertModuleEnabled(ctx.enabledModules, "hr");
  // R3 K-5: ekspor massal angka gaji adalah titik sensitif — lapis
  // kedua sesudah izin adalah kesegaran sesi (maks 1 jam sejak masuk).
  requireFreshSession(ctx);
  const format = request.nextUrl.searchParams.get("format") === "xlsx" ? "xlsx" : "csv";
  const runId = request.nextUrl.searchParams.get("runId");
  if (!runId) {
    return new Response("Parameter runId wajib diisi.", { status: 400 });
  }

  const data = await withCompanyReadOnly(ctx.company.id, async (tx) => {
    const [run] = await tx
      .select({ period: payrollRuns.period, number: payrollRuns.number, status: payrollRuns.status })
      .from(payrollRuns)
      .where(and(eq(payrollRuns.companyId, ctx.company.id), eq(payrollRuns.id, runId)))
      .limit(1);
    if (!run) return null;
    const rows = await getPayrollRecap(tx, ctx.company.id, runId);
    return { run, rows };
  });
  if (!data) {
    return new Response("Run payroll tidak ditemukan.", { status: 404 });
  }
  // HR-14: run batal tidak boleh keluar sebagai rekap setoran yang sah.
  // CSV/XLSX tidak punya kanal watermark yang aman untuk angka pajak,
  // jadi ekspor ditolak dengan pesan eksplisit.
  if (data.run.status === "void") {
    return new Response(
      `Payroll ${data.run.number} DIBATALKAN — rekap setoran run void tidak dapat diekspor sebagai dokumen sah.`,
      { status: 409 },
    );
  }

  const headers = [
    "Kode karyawan",
    "Nama",
    "Jabatan",
    "Status PTKP",
    "Bruto",
    "Potongan tetap",
    "Penghasilan bruto pajak",
    ...EMPLOYEE_COLUMNS.map((column) => column.header),
    "Total iuran pekerja",
    "PPh 21",
    "Potongan kasbon",
    "Pinjaman karyawan",
    "Gaji bersih",
    ...EMPLOYER_COLUMNS.map((column) => column.header),
    "Total iuran perusahaan (dilaporkan)",
    "Iuran JKP (bukan beban kas)",
    "Total iuran perusahaan (beban kas)",
    "Total setoran (iuran pekerja + perusahaan beban kas + PPh 21)",
  ];
  const rows = data.rows.map((row) => {
    const totalEmployee = sumRecord(row.statutoryEmployee);
    const totalEmployerReported = sumRecord(row.statutoryEmployer);
    const totalEmployerCost = sumRecord(row.statutoryEmployerCost);
    const jkpEmployer = toDb(d(totalEmployerReported).minus(d(totalEmployerCost)));
    const totalDeposit = toDb(
      d(totalEmployee).plus(d(totalEmployerCost)).plus(d(row.pph21)),
    );
    return [
      row.employeeCode,
      row.employeeName,
      row.position ?? "",
      row.ptkpStatus ?? "",
      row.gross,
      row.regularDeductions,
      row.taxGross,
      ...EMPLOYEE_COLUMNS.map((column) => row.statutoryEmployee[column.code] ?? "0"),
      totalEmployee,
      row.pph21,
      row.advanceDeduction,
      row.loanDeduction,
      row.net,
      ...EMPLOYER_COLUMNS.map((column) => row.statutoryEmployer[column.code] ?? "0"),
      totalEmployerReported,
      jkpEmployer,
      totalEmployerCost,
      totalDeposit,
    ];
  });
  // Ekspor gaji adalah peristiwa sensitif: catat siapa, run mana,
  // format apa, dan berapa baris yang keluar sebelum respons dikirim.
  await withCompany(ctx.company.id, (tx) =>
    writeAudit(tx, {
      companyId: ctx.company.id,
      userId: ctx.user.id,
      action: "payroll.export",
      entityType: "payroll_run",
      entityId: runId,
      after: { period: data.run.period, format, rows: rows.length },
    }),
  );
  const today = new Date().toISOString().slice(0, 10);
  const filename = `rekap-payroll-${data.run.period}-${today}`;
  if (format === "xlsx") {
    const cells: XlsxCell[][] = rows.map((row) =>
      row.map((value, index) => {
        if (index < 4) return value;
        const number = Number(value);
        return Number.isFinite(number) ? number : value;
      }),
    );
    return xlsxResponse(`${filename}.xlsx`, [
      { name: "Rekap Payroll", headers, rows: cells },
    ]);
  }
  return csvResponse(`${filename}.csv`, toCsv(headers, rows));
}

export const GET = withApiError(GETHandler);
