"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/blocks/confirm-dialog";
import { MoneyInput } from "@/components/money-input";
import { d, formatIDR } from "@/lib/money";
import { formatMonth } from "@/lib/format";
import { showPostingWarnings } from "@/lib/notify-warnings";
import { previewPayrollAction, runPayrollAction } from "@/server/actions/hr/payroll";
import { fieldClass, labelClass } from "@/components/akuntansi/field-classes";
import type { AdvanceProposalRow } from "@/components/akuntansi/payroll-panel";

export type PayrollProcessedRun = {
  id: string;
  number: string;
  period: string;
};

export type PayrollWizardStaff = {
  id: string;
  code: string;
  name: string;
  position: string | null;
  baseSalary: string;
  allowances: string;
  deductions: string;
  isActive: boolean;
  /** Legacy fields accepted for old callers; the simplified payroll does not use them. */
  nik?: string | null;
  npwp?: string | null;
  ptkpStatus?: string | null;
};

type PayrollPreviewData = Extract<
  Awaited<ReturnType<typeof previewPayrollAction>>,
  { ok: true }
>["data"];
type PayrollPreviewItem = PayrollPreviewData["items"][number];

export function PayrollPostedPanel({
  posted,
  onReset,
}: {
  posted: { id: string; number: string; totalNet: number; employees: number };
  onReset: () => void;
}) {
  return (
    <div className="rounded-lg border border-border bg-card p-5">
      <div className="flex flex-wrap items-start gap-3">
        <CheckCircle2 className="mt-0.5 size-6 text-tone-green" />
        <div className="min-w-0 flex-1">
          <h2 className="text-[14px] font-semibold">Gaji {posted.number} selesai diproses</h2>
          <p className="mt-0.5 text-[12px] text-muted-foreground">
            {posted.employees} karyawan · total gaji bersih {formatIDR(posted.totalNet)}. Siap dibayarkan dan cetak slip gaji.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Link
              href={`/app/akuntansi/payroll/${posted.id}`}
              className="inline-flex h-9 items-center rounded-md bg-primary px-4 text-[13px] font-medium text-primary-foreground transition-colors hover:bg-primary/90"
            >
              Lihat payroll {posted.number}
            </Link>
            <button
              type="button"
              onClick={onReset}
              className="inline-flex h-9 items-center rounded-md border border-border px-3 text-[13px] transition-colors hover:bg-muted"
            >
              Proses periode lain
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function sumLines(lines: Array<{ amount: string }>): ReturnType<typeof d> {
  return lines.reduce((acc, line) => acc.plus(d(line.amount)), d(0));
}

function previewItemFor(
  items: PayrollPreviewItem[] | undefined,
  employeeId: string,
): PayrollPreviewItem | undefined {
  return items?.find((item) => item.employeeId === employeeId);
}

export function PayrollWizard({
  defaultPeriod,
  staff,
  advanceProposals = [],
  processedRuns = [],
}: {
  defaultPeriod: string;
  staff: PayrollWizardStaff[];
  /** Planned installments from employee advances. */
  advanceProposals?: AdvanceProposalRow[];
  processedRuns?: PayrollProcessedRun[];
}) {
  const router = useRouter();
  const [period, setPeriod] = useState(defaultPeriod);
  const [finalPeriod, setFinalPeriod] = useState(false);
  const [acknowledgeMinWage, setAcknowledgeMinWage] = useState(false);
  const [advanceDraft, setAdvanceDraft] = useState<Record<string, string>>(() =>
    Object.fromEntries((advanceProposals ?? []).map((row) => [row.employeeId, row.proposed])),
  );
  // HR-13: angka pratinjau SELALU dari server (engine yang sama dengan
  // posting). Komponen klien tidak menghitung bruto/potongan sendiri.
  const [preview, setPreview] = useState<PayrollPreviewData | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const previewRequest = useRef(0);
  const [busy, setBusy] = useState(false);
  const [confirmPosting, setConfirmPosting] = useState(false);
  const [posted, setPosted] = useState<{ id: string; number: string; totalNet: number; employees: number } | null>(null);
  const active = staff.filter((person) => person.isActive);
  const proposalByEmployee = new Map(advanceProposals?.map((row) => [row.employeeId, row]) ?? []);
  const advanceFor = (employeeId: string) =>
    d(advanceDraft[employeeId] ?? proposalByEmployee.get(employeeId)?.proposed ?? 0);
  const processedRun = processedRuns.find((run) => run.period === period) ?? null;

  useEffect(() => {
    const request = ++previewRequest.current;
    const timer = setTimeout(async () => {
      setPreviewBusy(true);
      try {
        const result = await previewPayrollAction({
          period,
          finalPeriod,
          advanceDeductions: staff
            .filter((person) => person.isActive)
            .map((person) => ({
              employeeId: person.id,
              amount: advanceFor(person.id).toFixed(2),
            })),
        });
        if (previewRequest.current !== request) return;
        setPreviewBusy(false);
        if (result.ok) {
          setPreview(result.data);
          setPreviewError(null);
        } else {
          setPreviewError(result.message);
        }
      } catch (error) {
        if (previewRequest.current !== request) return;
        setPreviewBusy(false);
        setPreviewError(
          error instanceof Error ? error.message : "Pratinjau payroll gagal dihitung.",
        );
      }
    }, 400);
    return () => clearTimeout(timer);
    // advanceFor bergantung pada advanceDraft & advanceProposals; keduanya
    // ada di daftar agar pratinjau ikut berubah saat kasbon diedit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period, finalPeriod, advanceDraft, staff, advanceProposals]);

  async function submit() {
    setBusy(true);
    const result = await runPayrollAction({
      period,
      finalPeriod,
      acknowledgeMinWage,
      advanceDeductions: active.map((person) => ({
        employeeId: person.id,
        amount: advanceFor(person.id).toFixed(2),
      })),
    });
    setBusy(false);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    toast.success(`Payroll ${result.data.number} diposting untuk ${result.data.employees} karyawan.`);
    showPostingWarnings(result.data.warnings);
    setPosted(result.data);
    router.refresh();
  }

  if (posted) return <PayrollPostedPanel posted={posted} onReset={() => setPosted(null)} />;

  const totalDeductions = preview ? d(preview.totalDeductions) : d(0);
  const totalNet = preview ? d(preview.totalNet) : d(0);
  const namedDeductionTotal = preview
    ? preview.items.reduce(
        (acc, item) => acc.plus(item.namedDeductions.reduce((sum, line) => sum.plus(d(line.amount)), d(0))),
        d(0),
      )
    : d(0);

  return (
    <section className="rounded-lg border border-border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[13px] font-semibold">Proses gaji bulanan</h2>
          <p className="mt-0.5 text-[12px] text-muted-foreground">
            Perhitungan otomatis dari gaji pokok, tunjangan, potongan, BPJS, PPh 21, kasbon, dan pinjaman.
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <label className="space-y-1">
            <span className={labelClass}>Bulan gaji</span>
            <input type="month" value={period} onChange={(event) => setPeriod(event.target.value)} className={fieldClass} />
          </label>
          <details className="rounded-md border border-border px-2.5 py-1.5 text-[11px]">
            <summary className="cursor-pointer font-medium text-muted-foreground">Opsi lanjutan</summary>
            <div className="mt-2 flex flex-col gap-1.5">
              <label className="flex items-center gap-2 text-[11px]">
                <input
                  type="checkbox"
                  checked={finalPeriod}
                  onChange={(event) => setFinalPeriod(event.target.checked)}
                />
                Masa pajak terakhir (Pasal 17)
              </label>
              <label className="flex items-center gap-2 text-[11px]">
                <input
                  type="checkbox"
                  checked={acknowledgeMinWage}
                  onChange={(event) => setAcknowledgeMinWage(event.target.checked)}
                />
                Abaikan peringatan upah minimum
              </label>
            </div>
          </details>
        </div>
      </div>

      {processedRun ? (
        <div className="mt-4 flex flex-wrap items-center gap-2 rounded-lg border border-amber-300/60 bg-amber-50 px-4 py-3 text-[12px] dark:bg-amber-950/30">
          <AlertTriangle className="size-4 shrink-0" />
          <p className="flex-1">
            Payroll {formatMonth(period)} sudah diproses dengan nomor {processedRun.number}.
          </p>
          <Link href={`/app/akuntansi/payroll/${processedRun.id}`} className="font-medium text-primary hover:underline">
            Lihat payroll
          </Link>
        </div>
      ) : (
        <>
          {previewError ? (
            <p className="mt-4 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-[12px] text-destructive">
              Pratinjau gagal: {previewError}
            </p>
          ) : null}
          {preview && preview.warnings.length > 0 ? (
            <ul className="mt-3 list-disc space-y-0.5 rounded-lg border border-amber-300/60 bg-amber-50 px-6 py-2 text-[11px] dark:bg-amber-950/30">
              {preview.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          ) : null}
          {preview && preview.minWageViolations.length > 0 ? (
            <ul className="mt-3 list-disc space-y-0.5 rounded-lg border border-destructive/40 bg-destructive/10 px-6 py-2 text-[11px] text-destructive">
              {preview.minWageViolations.map((violation) => (
                <li key={violation}>{violation}</li>
              ))}
            </ul>
          ) : null}
          <dl className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <Summary label="Karyawan aktif" value={String(active.length)} />
            <Summary
              label="Total gaji kotor"
              value={preview ? formatIDR(preview.totalGross) : previewBusy ? "Menghitung…" : "—"}
            />
            <Summary
              label="Total potongan"
              value={preview ? formatIDR(totalDeductions) : previewBusy ? "Menghitung…" : "—"}
            />
            <Summary
              label="Total gaji bersih"
              value={preview ? formatIDR(totalNet) : previewBusy ? "Menghitung…" : "—"}
            />
          </dl>
          {preview ? (
            <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-muted-foreground sm:grid-cols-3 lg:grid-cols-6">
              <span className="num">BPJS pekerja {formatIDR(preview.totalStatutoryEmployee)}</span>
              <span className="num">PPh 21 {formatIDR(preview.totalPph21)}</span>
              <span className="num">Kasbon {formatIDR(preview.totalAdvanceDeductions)}</span>
              <span className="num">Pinjaman {formatIDR(preview.totalLoanDeductions)}</span>
              <span className="num">Potongan lain {formatIDR(namedDeductionTotal)}</span>
              <span className="num">
                Potongan tetap{" "}
                {formatIDR(sumLines(preview.items.map((item) => ({ amount: item.regularDeductions }))))}
              </span>
            </div>
          ) : null}
          <div
            className="mt-4 overflow-x-auto rounded-lg border border-border"
            tabIndex={0}
            role="region"
            aria-label="Tabel pratinjau payroll"
          >
            <table className="data-table">
              <thead>
                <tr>
                  <th>Karyawan</th>
                  <th className="text-right">Bruto</th>
                  <th className="text-right">Potongan tetap</th>
                  <th className="text-right">BPJS</th>
                  <th className="text-right">PPh 21</th>
                  <th className="text-right">Potongan lain</th>
                  <th className="text-right">Kasbon</th>
                  <th className="text-right">Pinjaman</th>
                  <th className="text-right">Gaji bersih</th>
                </tr>
              </thead>
              <tbody>
                {active.map((person) => {
                  const row = previewItemFor(preview?.items, person.id);
                  const namedDeductions = row ? sumLines(row.namedDeductions) : d(0);
                  return (
                    <tr key={person.id}>
                      <td className="text-[12px] font-medium">
                        {person.name}<span className="num ml-1.5 text-[11px] font-normal text-muted-foreground">{person.code}</span>
                      </td>
                      <td className="num text-right text-[12px]">{row ? formatIDR(row.gross) : "—"}</td>
                      <td className="num text-right text-[12px]">{row ? formatIDR(row.regularDeductions) : "—"}</td>
                      <td className="num text-right text-[12px]">
                        {row ? formatIDR(sumLines(row.statutoryEmployee)) : "—"}
                      </td>
                      <td className="num text-right text-[12px]">{row ? formatIDR(row.pph21) : "—"}</td>
                      <td className="num text-right text-[12px]">{row ? formatIDR(namedDeductions) : "—"}</td>
                      <td className="text-right">
                        <MoneyInput
                          value={advanceDraft[person.id] ?? advanceFor(person.id).toFixed(2)}
                          onChange={(value) =>
                            setAdvanceDraft((current) => ({ ...current, [person.id]: value }))
                          }
                          aria-label={`Cicilan kasbon ${person.name}`}
                          className="h-8 w-28 px-2 text-right text-[11px]"
                        />
                        {row ? (
                          <span className="block text-xs text-muted-foreground">
                            Dipotong {formatIDR(row.advanceDeduction)}
                          </span>
                        ) : null}
                      </td>
                      <td className="num text-right text-[12px]">{row ? formatIDR(row.loanDeduction) : "—"}</td>
                      <td className="num text-right text-[12px] font-medium">{row ? formatIDR(row.net) : "—"}</td>
                    </tr>
                  );
                })}
                {active.length === 0 ? (
                  <tr><td colSpan={9} className="py-6 text-center text-[12px] text-muted-foreground">Belum ada karyawan aktif.</td></tr>
                ) : null}
              </tbody>
            </table>
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <p className="text-[11px] text-muted-foreground">
              Cicilan kasbon mengikuti rencana pada menu Kasbon dan dibatasi agar gaji bersih tidak negatif.
              {previewBusy ? " Menghitung ulang pratinjau…" : ""}
            </p>
            <button
              type="button"
              disabled={active.length === 0 || !/^\d{4}-\d{2}$/.test(period) || busy}
              onClick={() => setConfirmPosting(true)}
              className="inline-flex h-9 items-center rounded-md bg-primary px-4 text-[12px] font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? "Memproses…" : "Proses gaji"}
            </button>
          </div>
        </>
      )}

      <ConfirmDialog
        open={confirmPosting}
        title={`Proses gaji ${formatMonth(period)}?`}
        description={
          <p>
            Sistem akan membuat payroll untuk {active.length} karyawan aktif dengan estimasi bersih{" "}
            <strong>{formatIDR(totalNet)}</strong>, setelah seluruh potongan{" "}
            <strong>{formatIDR(totalDeductions)}</strong> (termasuk kasbon & pinjaman), beserta jurnal otomatis.
          </p>
        }
        confirmLabel="Ya, proses gaji"
        cancelLabel="Batal"
        busy={busy}
        onConfirm={() => {
          setConfirmPosting(false);
          void submit();
        }}
        onCancel={() => setConfirmPosting(false)}
      />
    </section>
  );
}

function Summary({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border bg-card px-3 py-2.5">
      <dt className="text-[11px] font-medium text-muted-foreground">{label}</dt>
      <dd className="num mt-0.5 text-[15px] font-semibold">{value}</dd>
    </div>
  );
}
