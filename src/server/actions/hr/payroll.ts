// A-26 Q4 (K-03): pecahan src/server/actions/hr.ts per sub-domain (A-26 Q4). Nama aksi, skema Zod, izin, & payload tidak berubah; pemanggil kini mengimpor dari berkas sub-domain ini langsung (re-export silang antar berkas "use server" tidak dipakai — pelajaran A-24 T2).

"use server";

import { and, eq, ne } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { withCompany } from "@/db/tenant";
import { payrollItemLines, payrollItems, payrollRuns } from "@/db/schema";
import {
  AppError,
  guard,
  isUniqueViolation,
} from "@/lib/errors";
import {
  isoDate,
  moneyString,
  parseInput,
} from "@/lib/action-validation";
import { requirePermissionInModule } from "@/lib/session";
import { d, toDb } from "@/lib/money";
import { writeAudit } from "@/server/audit";
import { nextDocumentNumber } from "@/server/sequences";
import {
  getAccountId,
  getAccountMap,
  postJournal,
} from "@/server/accounting";
import { applyPayrollAdvanceDeductions } from "@/server/employee-advances";
import {
  applyPayrollLoanDeductions,
  getLoanReceivableAccountId,
} from "@/server/employee-loans";
import { ensurePayrollIndonesiaAccounts } from "@/server/payroll-indonesia";
import {
  buildEmployeeIdentitySnapshot,
  buildPayrollPreview,
  computePayrollDraft,
  consumePayrollComponentDrafts,
  EMPLOYEE_IDENTITY_LINE_CODE,
  payPayrollRun,
  voidPayrollPayment,
  voidPayrollRun,
} from "@/server/hr";

export async function runPayrollAction(input: {
  period: string;
  advanceDeductions?: Array<{ employeeId: string; amount: string | number }>;
  finalPeriod?: boolean;
  acknowledgeMinWage?: boolean;
}) {
  return guard(async () => {
    const ctx = await requirePermissionInModule("payroll.manage", "hr");
    const data = parseInput(
      z.object({
        period: z.string().regex(/^\d{4}-\d{2}$/),
        // A-11 (D-22): potongan kasbon per karyawan boleh diubah manual
        // dari usulan rencana sebelum posting; karyawan yang tidak
        // disebut memakai usulan rencananya.
        advanceDeductions: z
          .array(z.object({ employeeId: z.string().uuid(), amount: moneyString("Potongan kasbon") }))
          .optional(),
        // SIM-2 S2: masa pajak terakhir (hitung ulang setahun Pasal 17).
        // Otomatis untuk periode Desember; flag ini untuk karyawan yang
        // berhenti di tengah tahun. Hanya berpengaruh bila perusahaan
        // mengaktifkan Payroll Indonesia.
        finalPeriod: z.boolean().optional(),
        // SIM-2 S2 (TC-12): pengakuan eksplisit bahwa ada karyawan di
        // bawah upah minimum wilayahnya — tanpa ini run ditolak.
        acknowledgeMinWage: z.boolean().optional(),
      }),
      input,
    );
    const overrides = new Map((data.advanceDeductions ?? []).map((row) => [row.employeeId, d(row.amount)]));

    // AK-P3-03: the existence check inside races — two concurrent runs can
    // both pass it. The partial unique index (migration 0019) is the real
    // guard; translate its violation into the same CONFLICT the check
    // produces instead of leaking a generic server error.
    const result = await withCompany(ctx.company.id, async (tx) => {
      const [existing] = await tx
        .select({ id: payrollRuns.id })
        .from(payrollRuns)
        .where(
          and(
            eq(payrollRuns.companyId, ctx.company.id),
            eq(payrollRuns.period, data.period),
            // SIM-2 S7B-1: pembayaran akhir (kind='final') satu karyawan
            // TIDAK menghalangi run reguler periode yang sama — karyawan
            // berhenti memang dibayar terpisah dari staf lainnya.
            eq(payrollRuns.kind, "regular"),
            // AK-P2-04: run yang sudah di-void tidak menghalangi pemrosesan
            // ulang periode yang sama — itulah alur koreksi payroll yang sah.
            ne(payrollRuns.status, "void"),
          ),
        )
        .limit(1);
      if (existing) throw new AppError("CONFLICT", `Payroll periode ${data.period} sudah pernah diproses.`);

      // HR-13: satu engine hitung untuk pratinjau dan posting — angka
      // yang dilihat pemroses di wizard adalah angka yang dijurnal.
      const draft = await computePayrollDraft(tx, {
        companyId: ctx.company.id,
        period: data.period,
        finalPeriod: data.finalPeriod,
        advanceOverrides: overrides,
      });
      // SIM-2 S2 (TC-12): upah di bawah minimum wilayah menghalangi
      // posting kecuali diakui eksplisit oleh pemroses.
      if (draft.minWageViolations.length > 0 && data.acknowledgeMinWage !== true) {
        throw new AppError(
          "VALIDATION",
          `Payroll ditahan: upah karyawan berikut di bawah upah minimum wilayah kerjanya — ${draft.minWageViolations.join("; ")}. Perbaiki upah atau jalankan ulang dengan pengakuan eksplisit.`,
        );
      }
      if (draft.statutoryEnabled) await ensurePayrollIndonesiaAccounts(tx, ctx.company.id);

      const number = await nextDocumentNumber(tx, ctx.company.id, "PAYROLL", draft.runDate);
      const [run] = await tx
        .insert(payrollRuns)
        .values({
          companyId: ctx.company.id,
          number,
          period: data.period,
          totalGross: toDb(draft.totalGross),
          totalDeductions: toDb(draft.totalDeductions),
          totalAdvanceDeductions: toDb(draft.totalAdvanceDeductions),
          totalLoanDeductions: toDb(draft.totalLoanDeductions),
          totalPph21: toDb(draft.totalPph21),
          totalStatutoryEmployee: toDb(draft.totalStatutoryEmployee),
          totalEmployerContributions: toDb(draft.totalEmployerContributions),
          totalNet: toDb(draft.totalNet),
          createdBy: ctx.user.id,
          postedAt: new Date(),
        })
        .returning({ id: payrollRuns.id, number: payrollRuns.number });

      const insertedItems = await tx
        .insert(payrollItems)
        .values(
          draft.items.map((item) => ({
            companyId: ctx.company.id,
            runId: run.id,
            employeeId: item.employee.id,
            baseSalary: toDb(item.baseSalary),
            allowances: toDb(item.allowances),
            deductions: toDb(item.deductions),
            advanceDeduction: toDb(item.advanceDeduction),
            loanDeduction: toDb(item.loanDeduction),
            net: toDb(item.net),
          })),
        )
        .returning({ id: payrollItems.id, employeeId: payrollItems.employeeId });

      // SIM-2 S7B-1 + PAY-04: hanya draf THR yang benar-benar masuk run
      // yang ditandai consumed. Draf karyawan yang tidak ikut run (mis.
      // dinonaktifkan sebelum proses) tetap draft dan dicatat selisihnya.
      await consumePayrollComponentDrafts(tx, {
        companyId: ctx.company.id,
        userId: ctx.user.id,
        runId: run.id,
        period: data.period,
        kind: "thr",
        usedDraftIds: draft.items.flatMap((item) => item.thrDraftIds),
        allDraftIds: [...draft.thrDrafts.values()].flatMap((entry) => entry.draftIds),
      });

      const itemIdByEmployee = new Map(insertedItems.map((row) => [row.employeeId, row.id]));
      const lineRows = draft.items.flatMap((item) => {
        const itemId = itemIdByEmployee.get(item.employee.id);
        if (!itemId) return [];
        // HR-11: snapshot identitas/PTKP saat run. Disimpan di kolom
        // JSON baris item yang sudah ada agar cetak ulang tidak
        // bergantung pada data karyawan live.
        const identityLine = {
          code: EMPLOYEE_IDENTITY_LINE_CODE,
          label: "Identitas karyawan (snapshot run)",
          category: "info" as const,
          amount: d(0),
          basisAmount: null,
          deductibleAnnual: false,
          basisSnapshot: buildEmployeeIdentitySnapshot(item.employee, draft.runDate),
        };
        const drafts = [identityLine, ...(item.statutory?.lines ?? []), ...item.extraLines];
        return drafts.map((line) => ({
          companyId: ctx.company.id,
          runId: run.id,
          itemId,
          employeeId: item.employee.id,
          code: line.code,
          label: line.label,
          category: line.category,
          amount: toDb(line.amount),
          basisAmount: line.basisAmount === null ? null : toDb(line.basisAmount),
          deductibleAnnual: line.deductibleAnnual,
          basisSnapshot: line.basisSnapshot,
        }));
      });
      if (lineRows.length > 0) await tx.insert(payrollItemLines).values(lineRows);

      const map = await getAccountMap(tx, ctx.company.id);
      // Potongan gaji (BPJS/PPh/dll.) adalah utang ke pihak ketiga, bukan
      // pengurang beban. Pemetaan belum menyediakan kunci akun khusus utang
      // potongan, jadi potongan dikreditkan sebagai baris tersendiri ke akun
      // Utang Gaji (salary_payable) — kecuali perusahaan sudah memetakan
      // kunci "salary_deductions_payable" sendiri di account_mappings.
      const deductionsAccountId = map.salary_deductions_payable ?? map.salary_payable;
      // A-11 (D-22): potongan kasbon mengkredit Piutang Karyawan (pemetaan
      // employee_receivable) — piutang ke karyawan berkurang sebesar yang
      // dipotong dari gaji, dan gaji bersih yang menjadi utang gaji ikut
      // berkurang. Tanpa potongan kasbon, baris ini tidak dibuat.
      const advanceAccountId = draft.totalAdvanceDeductions.gt(0)
        ? await getAccountId(tx, ctx.company.id, "employee_receivable")
        : null;
      // SIM-2 S7B-2 (§6F): cicilan pinjaman adalah baris kredit piutang
      // yang TERPISAH dari kasbon — akunnya boleh sama (1220) tetapi
      // baris jurnal & snapshotnya tidak pernah digabung.
      const loanAccountId = draft.totalLoanDeductions.gt(0)
        ? await getLoanReceivableAccountId(tx, ctx.company.id)
        : null;
      // FIX-P1 (AK4-05): cuti tidak berbayar adalah upah yang TIDAK
      // PERNAH earned — pengurang bruto, bukan kewajiban kepada siapa
      // pun. Jurnal membebankan Beban Gaji sebesar bruto EFEKTIF
      // (bruto − cuti tidak berbayar) dan mengkredit utang potongan
      // hanya sebesar potongan yang sungguh terutang.
      const journalLines: Array<{
        accountId: string;
        debit?: typeof draft.totalGross;
        credit?: typeof draft.totalGross;
        description: string;
      }> = [
        {
          accountId: map.salary_expense,
          debit: draft.totalGross.minus(draft.totalUnpaidLeave),
          description: draft.totalUnpaidLeave.gt(0)
            ? `Beban gaji bruto efektif (sesudah pengurang cuti tidak berbayar ${draft.totalUnpaidLeave.toFixed(0)})`
            : "Beban gaji bruto",
        },
        { accountId: map.salary_payable, credit: draft.totalNet, description: "Utang gaji bersih" },
        {
          accountId: deductionsAccountId,
          credit: draft.totalDeductions.minus(draft.totalUnpaidLeave),
          description: "Utang potongan gaji",
        },
        ...(advanceAccountId
          ? [{ accountId: advanceAccountId, credit: draft.totalAdvanceDeductions, description: "Potongan kasbon karyawan" }]
          : []),
        ...(loanAccountId
          ? [{ accountId: loanAccountId, credit: draft.totalLoanDeductions, description: "Potongan pinjaman karyawan" }]
          : []),
      ];
      // SIM-2 S2: baris statutory hanya muncul bila engine aktif dan
      // totalnya bukan nol. Iuran pekerja + iuran perusahaan yang
      // menjadi beban kas sama-sama terutang ke BPJS (satu baris kredit
      // gabungan); beban perusahaan didebit ke akun bebannya sendiri.
      // JKP tidak masuk jurnal (bukan beban kas perusahaan).
      if (draft.totalStatutoryEmployee.gt(0) || draft.totalEmployerContributions.gt(0)) {
        const bpjsPayableId = await getAccountId(tx, ctx.company.id, "bpjs_payable");
        if (draft.totalEmployerContributions.gt(0)) {
          const employerExpenseId = await getAccountId(tx, ctx.company.id, "payroll_employer_expense");
          journalLines.push({
            accountId: employerExpenseId,
            debit: draft.totalEmployerContributions,
            description: "Beban iuran BPJS perusahaan",
          });
        }
        journalLines.push({
          accountId: bpjsPayableId,
          credit: draft.totalStatutoryEmployee.plus(draft.totalEmployerContributions),
          description: "Utang iuran BPJS",
        });
      }
      if (!draft.totalPph21.isZero()) {
        const pphPayableId = await getAccountId(tx, ctx.company.id, "pph21_payable");
        if (draft.totalPph21.gt(0)) {
          journalLines.push({
            accountId: pphPayableId,
            credit: draft.totalPph21,
            description: "Utang PPh 21",
          });
        } else {
          // Masa pajak terakhir dengan kelebihan potongan setahun:
          // kelebihan dikembalikan ke karyawan (sudah tercermin pada
          // gaji bersih yang lebih besar) dan utang PPh 21 berkurang.
          journalLines.push({
            accountId: pphPayableId,
            debit: draft.totalPph21.abs(),
            description: "Kelebihan potongan PPh 21 dikembalikan",
          });
        }
      }
      const payrollEntry = await postJournal(tx, {
        companyId: ctx.company.id,
        date: draft.runDate,
        description: `Beban gaji ${data.period} (${number})`,
        sourceType: "payroll",
        sourceId: run.id,
        createdBy: ctx.user.id,
        idempotencyKey: `payroll:${run.id}`,
        lines: journalLines,
      });

      // Alokasi FIFO potongan ke kasbon tertua tiap karyawan, tertelusur
      // per entri ke jurnal & run ini.
      await applyPayrollAdvanceDeductions(tx, {
        companyId: ctx.company.id,
        userId: ctx.user.id,
        runId: run.id,
        journalId: payrollEntry.id,
        date: draft.runDate,
        deductions: new Map(
          draft.items
            .filter((item) => item.advanceDeduction.gt(0))
            .map((item) => [item.employee.id, item.advanceDeduction]),
        ),
      });
      // SIM-2 S7B-2: alokasi FIFO cicilan ke pinjaman tertua, entri
      // terpisah di employee_loan_entries dengan jurnal & run yang sama.
      await applyPayrollLoanDeductions(tx, {
        companyId: ctx.company.id,
        userId: ctx.user.id,
        runId: run.id,
        journalId: payrollEntry.id,
        date: draft.runDate,
        deductions: new Map(
          draft.items
            .filter((item) => item.loanDeduction.gt(0))
            .map((item) => [item.employee.id, item.loanDeduction]),
        ),
      });

      await writeAudit(tx, {
        companyId: ctx.company.id,
        userId: ctx.user.id,
        action: "payroll.run",
        entityType: "payroll_run",
        entityId: run.id,
        after: {
          number,
          period: data.period,
          totalNet: toDb(draft.totalNet),
          totalAdvanceDeductions: toDb(draft.totalAdvanceDeductions),
          totalLoanDeductions: toDb(draft.totalLoanDeductions),
          totalPph21: toDb(draft.totalPph21),
          totalStatutoryEmployee: toDb(draft.totalStatutoryEmployee),
          totalEmployerContributions: toDb(draft.totalEmployerContributions),
          warnings: draft.warnings,
        },
      });
      return {
        id: run.id,
        number,
        totalNet: draft.totalNet.toNumber(),
        employees: draft.items.length,
        warnings: draft.warnings,
      };
    }).catch((error: unknown) => {
      // AK-P3-03 + AUD-001 (A4): balapan dua proses konkuren kadang
      // tertangkap indeks nomor (payroll_runs_company_number_uq),
      // bukan indeks periode — nomor urut ditarik sebelum insert dan
      // jendela tabrakannya bergantung waktu. Keduanya berarti hal
      // yang sama bagi pengguna: periode ini sudah diproses proses
      // lain. Terjemahkan keduanya ke CONFLICT yang sama; pelanggaran
      // unik LAIN tetap diteruskan apa adanya.
      if (
        isUniqueViolation(error, "payroll_runs_company_period_uq") ||
        isUniqueViolation(error, "payroll_runs_company_number_uq")
      ) {
        throw new AppError("CONFLICT", `Payroll periode ${data.period} sudah pernah diproses.`);
      }
      throw error;
    });

    revalidatePath("/app/akuntansi/payroll");
    revalidatePath("/app/akuntansi");
    return result;
  });
}

export async function previewPayrollAction(input: {
  period: string;
  advanceDeductions?: Array<{ employeeId: string; amount: string | number }>;
  finalPeriod?: boolean;
}) {
  return guard(async () => {
    const ctx = await requirePermissionInModule("payroll.manage", "hr");
    const data = parseInput(
      z.object({
        period: z.string().regex(/^\d{4}-\d{2}$/),
        advanceDeductions: z
          .array(z.object({ employeeId: z.string().uuid(), amount: moneyString("Potongan kasbon") }))
          .optional(),
        finalPeriod: z.boolean().optional(),
      }),
      input,
    );
    const overrides = new Map(
      (data.advanceDeductions ?? []).map((row) => [row.employeeId, d(row.amount)]),
    );
    return withCompany(ctx.company.id, async (tx) => {
      const draft = await computePayrollDraft(tx, {
        companyId: ctx.company.id,
        period: data.period,
        finalPeriod: data.finalPeriod,
        advanceOverrides: overrides,
      });
      return buildPayrollPreview(draft);
    });
  });
}

export async function payPayrollAction(input: { runId: string; accountId: string; date: string }) {
  return guard(async () => {
    const ctx = await requirePermissionInModule("payroll.manage", "hr");
    const data = parseInput(
      z.object({ runId: z.string().uuid(), accountId: z.string().uuid(), date: isoDate("Tanggal pembayaran") }),
      input,
    );

    // A-26 Q4 (K-03): logika pembayaran run hidup di domain hr/payroll-runs.
    const result = await withCompany(ctx.company.id, async (tx) => {
      const paid = await payPayrollRun(tx, {
        companyId: ctx.company.id,
        userId: ctx.user.id,
        userRole: ctx.role,
        runId: data.runId,
        accountId: data.accountId,
        date: data.date,
      });
      return { entry: paid.entry, amount: paid.amount.toNumber() };
    });

    revalidatePath("/app/akuntansi/payroll");
    revalidatePath(`/app/akuntansi/payroll/${data.runId}`);
    revalidatePath("/app/akuntansi");
    return result;
  });
}

export async function voidPayrollPaymentAction(input: { runId: string; reason: string }) {
  return guard(async () => {
    const ctx = await requirePermissionInModule("payroll.manage", "hr");
    const data = parseInput(
      z.object({
        runId: z.string().uuid(),
        reason: z.string().trim().min(3, "Alasan pembatalan minimal 3 karakter.").max(200),
      }),
      input,
    );
    const result = await withCompany(ctx.company.id, (tx) =>
      voidPayrollPayment(tx, {
        companyId: ctx.company.id,
        userId: ctx.user.id,
        runId: data.runId,
        reason: data.reason,
      }),
    );
    revalidatePath("/app/akuntansi/payroll");
    revalidatePath(`/app/akuntansi/payroll/${data.runId}`);
    revalidatePath("/app/akuntansi");
    return result;
  });
}

export async function voidPayrollRunAction(input: { id: string; reason: string }) {
  return guard(async () => {
    const ctx = await requirePermissionInModule("payroll.manage", "hr");
    const data = parseInput(z.object({ id: z.string().uuid(), reason: z.string().trim().min(3).max(200) }), input);

    // A-26 Q4 (K-03): rantai pembatalan run hidup di domain hr/payroll-runs.
    await withCompany(ctx.company.id, async (tx) =>
      voidPayrollRun(tx, {
        companyId: ctx.company.id,
        userId: ctx.user.id,
        userRole: ctx.role,
        id: data.id,
        reason: data.reason,
      }),
    );

    revalidatePath("/app/akuntansi/payroll");
    revalidatePath(`/app/akuntansi/payroll/${data.id}`);
    revalidatePath("/app/akuntansi");
    return { id: data.id };
  });
}
