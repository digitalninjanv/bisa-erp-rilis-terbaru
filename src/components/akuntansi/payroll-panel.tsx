"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Link2, Save, Sparkles, Trash2, UserPlus } from "lucide-react";
import { AiIntakeDialog } from "@/components/ai/ai-intake-dialog";
import { toast } from "sonner";
import { MoneyInput } from "@/components/money-input";
import { deleteEmployeeAction, saveEmployeeAction } from "@/server/actions/hr/karyawan";
import { voidPayrollRunAction } from "@/server/actions/hr/payroll";
import { fieldClass, labelClass } from "@/components/akuntansi/field-classes";
import { ConfirmDialog } from "@/components/blocks/confirm-dialog";
import { RowMenu } from "@/components/blocks/row-menu";
import { Modal } from "@/components/blocks/modal";
import { DateField } from "@/components/date-field";
import { NativeSelect } from "@/components/ui/native-select";

export type Employee = {
  id: string;
  code: string;
  name: string;
  position: string | null;
  baseSalary: string;
  allowances: string;
  deductions: string;
  joinedAt: string | null;
  isActive: boolean;
  nik?: string | null;
  npwp?: string | null;
  ptkpStatus?: string | null;
  contractType?: string | null;
  jkkRiskClass?: string | null;
  workRegionCode?: string | null;
  departmentId?: string | null;
  positionId?: string | null;
  managerEmployeeId?: string | null;
  branchId?: string | null;
  contractStart?: string | null;
  contractEnd?: string | null;
  userId?: string | null;
  statutoryEnrollments?: Record<string, boolean>;
};

export type LinkableUser = {
  id: string;
  name: string;
  email: string;
  role: string;
};

export type EmployeeOrgOptions = {
  departments: { id: string; name: string; isActive: boolean }[];
  positions: { id: string; name: string; isActive: boolean }[];
  branches: { id: string; name: string }[];
  managers: { id: string; name: string }[];
};

export function EmployeeForm({
  employee,
  orgOptions,
  userOptions = [],
  canManageUsers = false,
  suggestedCode,
  linkedUserByUserId = {},
}: {
  employee?: Employee;
  orgOptions?: EmployeeOrgOptions;
  userOptions?: LinkableUser[];
  canManageUsers?: boolean;
  suggestedCode?: string;
  linkedUserByUserId?: Record<string, { employeeId: string; employeeName: string }>;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState(employee?.code ?? suggestedCode ?? "");
  const [name, setName] = useState(employee?.name ?? "");
  const [position, setPosition] = useState(employee?.position ?? "");
  const [baseSalary, setBaseSalary] = useState(employee?.baseSalary ?? "0");
  const [allowances, setAllowances] = useState(employee?.allowances ?? "0");
  const [deductions, setDeductions] = useState(employee?.deductions ?? "0");
  const [joinedAt, setJoinedAt] = useState(employee?.joinedAt ?? "");
  const [isActive, setIsActive] = useState(employee?.isActive ?? true);
  const [nik, setNik] = useState(employee?.nik ?? "");
  const [npwp, setNpwp] = useState(employee?.npwp ?? "");
  const [ptkpStatus, setPtkpStatus] = useState(employee?.ptkpStatus ?? "");
  const [contractType, setContractType] = useState(employee?.contractType ?? "");
  const [jkkRiskClass, setJkkRiskClass] = useState(employee?.jkkRiskClass ?? "");
  const [workRegionCode, setWorkRegionCode] = useState(employee?.workRegionCode ?? "");
  const [departmentId, setDepartmentId] = useState(employee?.departmentId ?? "");
  const [positionId, setPositionId] = useState(employee?.positionId ?? "");
  const [managerEmployeeId, setManagerEmployeeId] = useState(employee?.managerEmployeeId ?? "");
  const [branchId, setBranchId] = useState(employee?.branchId ?? "");
  const [contractStart, setContractStart] = useState(employee?.contractStart ?? "");
  const [contractEnd, setContractEnd] = useState(employee?.contractEnd ?? "");
  const [userId, setUserId] = useState(employee?.userId ?? "");
  const [enrollments, setEnrollments] = useState<Record<string, boolean>>(
    employee?.statutoryEnrollments ?? {},
  );
  const [busy, setBusy] = useState(false);
  const [aiScanOpen, setAiScanOpen] = useState(false);
  // A-28 Tahap 4 (H-PGT-01): komponen gaji memakai MoneyInput
  // bersama; ketikan yang belum terbaca menahan kirim.
  const [invalidMoney, setInvalidMoney] = useState<Record<string, boolean>>({});
  const markMoney =
    (key: string) =>
    (valid: boolean) =>
      setInvalidMoney((prev) => ({ ...prev, [key]: !valid }));

  async function submit() {
    if (!code.trim() || name.trim().length < 2) {
      toast.error("Kode dan nama karyawan wajib diisi.");
      return;
    }
    if (Object.values(invalidMoney).some(Boolean)) {
      toast.error("Komponen gaji belum terbaca — periksa kembali nominal gaji.");
      return;
    }
    setBusy(true);
    const result = await saveEmployeeAction({
      id: employee?.id,
      code,
      name,
      position: position || undefined,
      baseSalary,
      allowances: allowances || "0",
      deductions: deductions || "0",
      joinedAt: joinedAt || undefined,
      isActive,
      nik: nik || undefined,
      npwp: npwp || undefined,
      ptkpStatus: ptkpStatus || undefined,
      contractType: contractType
        ? (contractType as "pkwtt" | "pkwt" | "harian" | "magang")
        : undefined,
      jkkRiskClass: jkkRiskClass
        ? (jkkRiskClass as "very_low" | "low" | "medium" | "high" | "very_high")
        : undefined,
      workRegionCode: workRegionCode || undefined,
      departmentId: departmentId || undefined,
      positionId: positionId || undefined,
      managerEmployeeId: managerEmployeeId || undefined,
      branchId: branchId || undefined,
      contractStart: contractStart || undefined,
      contractEnd: contractEnd || undefined,
      ...(canManageUsers ? { userId: userId || null } : {}),
      statutoryEnrollments: enrollments,
    });
    setBusy(false);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    toast.success("Data karyawan disimpan.");
    setOpen(false);
    router.refresh();
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={
          employee
            ? "inline-flex h-8 items-center gap-1 rounded border border-border bg-card px-2 text-[11px] hover:bg-muted"
            : "inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-[12px] font-medium transition-colors hover:bg-muted"
        }
      >
        {employee ? <Save className="size-3" /> : <UserPlus className="size-3.5" />}
        {employee ? "Ubah" : "Karyawan baru"}
      </button>

      {open ? (
        <Modal
          title={employee ? "Ubah karyawan" : "Karyawan baru"}
          onClose={() => setOpen(false)}
          onSubmit={() => void submit()}
          busy={busy}
        >
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] text-muted-foreground">Isi data dasar dan nominal bulanan. Perkiraan gaji bersih = pokok + tunjangan − potongan tetap; cicilan kasbon dihitung saat proses gaji.</p>
              <button
                type="button"
                onClick={() => setAiScanOpen(true)}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-[11px] font-medium hover:bg-muted"
              >
                <Sparkles className="size-3.5 text-primary" /> Scan KTP (AI)
              </button>
            </div>
            <AiIntakeDialog
              open={aiScanOpen}
              onOpenChange={setAiScanOpen}
              docType="hr_employee_id"
              onApplyResult={(res) => {
                if (res.docType !== "hr_employee_id") return;
                setName(res.result.extracted.fullName);
                if (res.result.extracted.nik) setNik(res.result.extracted.nik);
                toast.success("Biodata KTP diisi dari AI.");
              }}
            />
            <div className="grid gap-2 sm:grid-cols-2">
              {canManageUsers ? (
                <div className="space-y-1 sm:col-span-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className={labelClass}>Akun login (dari Pengaturan → Pengguna)</span>
                    <Link
                      href="/app/pengaturan/pengguna"
                      className="text-[11px] font-medium text-primary hover:underline"
                    >
                      Kelola / buat akun baru →
                    </Link>
                  </div>
                  <NativeSelect
                    value={userId}
                    onChange={(event) => {
                      const nextId = event.target.value;
                      setUserId(nextId);
                      if (!employee && nextId) {
                        const account = userOptions.find((item) => item.id === nextId);
                        if (account && (!name.trim() || userOptions.some((u) => u.name === name))) {
                          setName(account.name);
                        }
                      }
                    }}
                    className={fieldClass}
                  >
                    <option value="">— Tanpa akun login (pekerja lapangan / non-aplikasi) —</option>
                    {userOptions.map((account) => {
                      const linked = linkedUserByUserId[account.id];
                      const usedByOther = Boolean(linked && linked.employeeId !== employee?.id);
                      return (
                        <option key={account.id} value={account.id} disabled={usedByOther}>
                          {account.name} · {account.email} ({account.role})
                          {usedByOther ? ` — sudah tertaut ke ${linked.employeeName}` : ""}
                        </option>
                      );
                    })}
                  </NativeSelect>
                </div>
              ) : null}
              <label className="space-y-1">
                <span className={labelClass}>Kode karyawan <span className="text-destructive">*</span></span>
                <input value={code} onChange={(event) => setCode(event.target.value)} className={fieldClass} placeholder="EMP-001" />
              </label>
              <label className="space-y-1">
                <span className={labelClass}>Nama lengkap <span className="text-destructive">*</span></span>
                <input value={name} onChange={(event) => setName(event.target.value)} className={fieldClass} />
              </label>
              <div className="space-y-1 sm:col-span-2">
                <span className={labelClass}>Jabatan</span>
                {orgOptions && orgOptions.positions.some((row) => row.isActive) ? (
                  <div className="grid gap-2 sm:grid-cols-2">
                    <NativeSelect
                      value={positionId}
                      onChange={(event) => {
                        const nextId = event.target.value;
                        setPositionId(nextId);
                        const match = orgOptions.positions.find((row) => row.id === nextId);
                        if (match) setPosition(match.name);
                      }}
                      className={fieldClass}
                    >
                      <option value="">— Pilih dari master jabatan —</option>
                      {orgOptions.positions
                        .filter((row) => row.isActive)
                        .map((row) => (
                          <option key={row.id} value={row.id}>
                            {row.name}
                          </option>
                        ))}
                    </NativeSelect>
                    <input
                      value={position}
                      onChange={(event) => setPosition(event.target.value)}
                      className={fieldClass}
                      placeholder="Atau ketik jabatan (mis. Kasir)"
                    />
                  </div>
                ) : (
                  <input value={position} onChange={(event) => setPosition(event.target.value)} className={fieldClass} placeholder="Kasir, staf gudang…" />
                )}
              </div>
              <label className="space-y-1">
                <span className={labelClass}>Tanggal masuk</span>
                <DateField value={joinedAt} onChange={setJoinedAt} aria-label="Tanggal masuk" />
              </label>
              <label className="space-y-1">
                <span className={labelClass}>Gaji pokok / bulan</span>
                <MoneyInput value={baseSalary} onChange={setBaseSalary} onValidityChange={markMoney("base")} aria-label="Gaji pokok" className="h-9 px-2.5 text-[12px]" />
              </label>
              <label className="space-y-1">
                <span className={labelClass}>Tunjangan tetap / bulan</span>
                <MoneyInput value={allowances} onChange={setAllowances} onValidityChange={markMoney("allow")} aria-label="Tunjangan" className="h-9 px-2.5 text-[12px]" />
              </label>
              <label className="space-y-1">
                <span className={labelClass}>Potongan tetap / bulan</span>
                <MoneyInput value={deductions} onChange={setDeductions} onValidityChange={markMoney("deduct")} aria-label="Potongan" className="h-9 px-2.5 text-[12px]" />
              </label>
              <label className="flex items-center gap-2 self-end pb-1 text-[12px]">
                <input type="checkbox" checked={isActive} onChange={(event) => setIsActive(event.target.checked)} />
                Karyawan aktif
              </label>
            </div>

            <details className="mt-3 rounded-md border border-border px-3 py-2">
              <summary className="cursor-pointer text-[12px] font-semibold">
                Data statutori, kontrak & struktur organisasi
              </summary>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className={labelClass}>NIK</span>
                  <input value={nik} onChange={(event) => setNik(event.target.value)} className={fieldClass} />
                </label>
                <label className="space-y-1">
                  <span className={labelClass}>NPWP</span>
                  <input value={npwp} onChange={(event) => setNpwp(event.target.value)} className={fieldClass} />
                </label>
                <label className="space-y-1">
                  <span className={labelClass}>Status PTKP</span>
                  <NativeSelect value={ptkpStatus} onChange={(event) => setPtkpStatus(event.target.value)} className={fieldClass}>
                    <option value="">—</option>
                    {["TK/0", "TK/1", "TK/2", "TK/3", "K/0", "K/1", "K/2", "K/3"].map((code) => (
                      <option key={code} value={code}>{code}</option>
                    ))}
                  </NativeSelect>
                </label>
                <label className="space-y-1">
                  <span className={labelClass}>Jenis kontrak</span>
                  <NativeSelect value={contractType} onChange={(event) => setContractType(event.target.value)} className={fieldClass}>
                    <option value="">—</option>
                    <option value="pkwtt">PKWTT</option>
                    <option value="pkwt">PKWT</option>
                    <option value="harian">Harian</option>
                    <option value="magang">Magang</option>
                  </NativeSelect>
                </label>
                <label className="space-y-1">
                  <span className={labelClass}>Kelas risiko JKK</span>
                  <NativeSelect value={jkkRiskClass} onChange={(event) => setJkkRiskClass(event.target.value)} className={fieldClass}>
                    <option value="">—</option>
                    <option value="very_low">Sangat rendah</option>
                    <option value="low">Rendah</option>
                    <option value="medium">Sedang</option>
                    <option value="high">Tinggi</option>
                    <option value="very_high">Sangat tinggi</option>
                  </NativeSelect>
                </label>
                <label className="space-y-1">
                  <span className={labelClass}>Kode wilayah upah</span>
                  <input value={workRegionCode} onChange={(event) => setWorkRegionCode(event.target.value)} className={fieldClass} placeholder="mis. 3171" />
                </label>
                {orgOptions ? (
                  <>
                    <label className="space-y-1">
                      <span className={labelClass}>Departemen</span>
                      <NativeSelect value={departmentId} onChange={(event) => setDepartmentId(event.target.value)} className={fieldClass}>
                        <option value="">—</option>
                        {orgOptions.departments.filter((row) => row.isActive).map((row) => (
                          <option key={row.id} value={row.id}>{row.name}</option>
                        ))}
                      </NativeSelect>
                    </label>
                    <label className="space-y-1">
                      <span className={labelClass}>Jabatan master</span>
                      <NativeSelect value={positionId} onChange={(event) => setPositionId(event.target.value)} className={fieldClass}>
                        <option value="">—</option>
                        {orgOptions.positions.filter((row) => row.isActive).map((row) => (
                          <option key={row.id} value={row.id}>{row.name}</option>
                        ))}
                      </NativeSelect>
                    </label>
                    <label className="space-y-1">
                      <span className={labelClass}>Atasan</span>
                      <NativeSelect value={managerEmployeeId} onChange={(event) => setManagerEmployeeId(event.target.value)} className={fieldClass}>
                        <option value="">—</option>
                        {orgOptions.managers.filter((row) => row.id !== employee?.id).map((row) => (
                          <option key={row.id} value={row.id}>{row.name}</option>
                        ))}
                      </NativeSelect>
                    </label>
                    <label className="space-y-1">
                      <span className={labelClass}>Cabang</span>
                      <NativeSelect value={branchId} onChange={(event) => setBranchId(event.target.value)} className={fieldClass}>
                        <option value="">—</option>
                        {orgOptions.branches.map((row) => (
                          <option key={row.id} value={row.id}>{row.name}</option>
                        ))}
                      </NativeSelect>
                    </label>
                  </>
                ) : null}
                <label className="space-y-1">
                  <span className={labelClass}>Mulai kontrak</span>
                  <DateField value={contractStart} onChange={setContractStart} aria-label="Mulai kontrak" />
                </label>
                <label className="space-y-1">
                  <span className={labelClass}>Akhir kontrak</span>
                  <DateField value={contractEnd} onChange={setContractEnd} aria-label="Akhir kontrak" />
                </label>
              </div>
              <div className="mt-3 border-t border-border pt-2">
                <p className="text-[11px] font-semibold">Kepesertaan program statutory</p>
                <p className="text-[11px] text-muted-foreground">
                  Tidak dicentang = mengikuti bawaan perusahaan. Centang untuk memaksa ikut, kosongkan untuk mengecualikan.
                </p>
                <div className="mt-1.5 grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                  {[
                    ["bpjs_kes", "BPJS Kesehatan"],
                    ["jht", "JHT"],
                    ["jkk", "JKK"],
                    ["jkm", "JKM"],
                    ["jp", "JP"],
                    ["jkp", "JKP"],
                  ].map(([code, label]) => (
                    <label key={code} className="flex items-center gap-1.5 text-[11px]">
                      <input
                        type="checkbox"
                        checked={enrollments[code] ?? false}
                        onChange={(event) =>
                          setEnrollments((current) => ({ ...current, [code]: event.target.checked }))
                        }
                      />
                      {label}
                    </label>
                  ))}
                </div>
              </div>
            </details>
        </Modal>
      ) : null}
    </>
  );
}

export type AdvanceProposalRow = {
  employeeId: string;
  employeeName: string;
  openTotal: string;
  proposed: string;
};

export function PayrollVoidButton({
  id,
  number,
  asMenu = false,
}: {
  id: string;
  number: string;
  /** G3 (UX4-01): menu ⋯ satu item destruktif — lihat BankTransferVoidButton. */
  asMenu?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  async function remove(reason: string) {
    setBusy(true);
    const result = await voidPayrollRunAction({ id, reason });
    setBusy(false);
    setOpen(false);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    toast.success("Payroll dibatalkan dan jurnal pembalik dibuat.");
    router.refresh();
  }

  return (
    <>
      {asMenu ? (
        <RowMenu
          label={`Aksi untuk payroll ${number}`}
          items={[{ key: "void", label: "Batalkan payroll", danger: true, disabled: busy }]}
          onAction={(key) => {
            if (key === "void") setOpen(true);
          }}
        />
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          disabled={busy}
          className="inline-flex h-8 items-center rounded border border-border px-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
        >
          {busy ? "…" : "Batalkan"}
        </button>
      )}
      <ConfirmDialog
        open={open}
        title={`Batalkan payroll ${number}?`}
        description="Jurnal pembalik akan dibuat. Dokumen tetap tersimpan berstatus Dibatalkan."
        confirmLabel="Batalkan payroll"
        danger
        busy={busy}
        reason={{ label: "Alasan pembatalan", initialValue: "Salah input", minLength: 3 }}
        onConfirm={(reason) => void remove(reason)}
        onCancel={() => setOpen(false)}
      />
    </>
  );
}

export function DeleteEmployeeButton({
  id,
  name,
}: {
  id: string;
  name: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  async function remove() {
    setBusy(true);
    const result = await deleteEmployeeAction({ id });
    setBusy(false);
    setOpen(false);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    toast.success(`Karyawan ${name} dihapus.`);
    router.refresh();
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        disabled={busy}
        title={`Hapus ${name}`}
        className="inline-flex h-8 items-center gap-1 rounded border border-border px-2 text-[11px] text-muted-foreground transition-colors hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
      >
        <Trash2 className="size-3" />
        <span className="hidden sm:inline">Hapus</span>
      </button>
      <ConfirmDialog
        open={open}
        title={`Hapus karyawan ${name}?`}
        description="Karyawan hanya dapat dihapus permanen bila belum memiliki catatan gaji, kasbon, pinjaman, atau daftar hadir. Jika sudah ada riwayat, ubah status menjadi nonaktif."
        confirmLabel="Ya, hapus"
        danger
        busy={busy}
        onConfirm={() => void remove()}
        onCancel={() => setOpen(false)}
      />
    </>
  );
}

type SyncDraftRow = {
  selected: boolean;
  userId: string;
  name: string;
  email: string;
  role: string;
  code: string;
  position: string;
  baseSalary: string;
};

export function SyncUsersModal({
  unlinkedUsers,
  nextCodeStart,
}: {
  unlinkedUsers: LinkableUser[];
  nextCodeStart: number;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<SyncDraftRow[]>([]);

  function openModal() {
    setRows(
      unlinkedUsers.map((account, idx) => ({
        selected: true,
        userId: account.id,
        name: account.name,
        email: account.email,
        role: account.role,
        code: `EMP-${String(nextCodeStart + idx).padStart(3, "0")}`,
        position: account.role,
        baseSalary: "0",
      })),
    );
    setOpen(true);
  }

  async function submit() {
    const chosen = rows.filter((row) => row.selected);
    if (chosen.length === 0) {
      toast.error("Pilih minimal satu akun pengguna untuk disambungkan ke HR.");
      return;
    }
    setBusy(true);
    let savedCount = 0;
    for (const row of chosen) {
      const res = await saveEmployeeAction({
        code: row.code.trim() || `EMP-${Date.now().toString().slice(-4)}`,
        name: row.name.trim() || row.email,
        position: row.position.trim() || undefined,
        baseSalary: row.baseSalary || "0",
        allowances: "0",
        deductions: "0",
        isActive: true,
        userId: row.userId,
        statutoryEnrollments: {},
      });
      if (!res.ok) {
        setBusy(false);
        toast.error(`${row.name}: ${res.message}`);
        return;
      }
      savedCount += 1;
    }
    setBusy(false);
    toast.success(`${savedCount} akun pengguna berhasil disambungkan ke data karyawan HR.`);
    setOpen(false);
    router.refresh();
  }

  return (
    <>
      <button
        type="button"
        onClick={openModal}
        className="inline-flex h-8 items-center gap-1.5 rounded-md border border-primary/40 bg-primary/5 px-3 text-[12px] font-medium text-primary transition-colors hover:bg-primary/10"
      >
        <Link2 className="size-3.5" /> Ambil dari Pengguna ({unlinkedUsers.length})
      </button>

      {open ? (
        <Modal
          title="Sambungkan akun dari Pengaturan → Pengguna"
          wide
          busy={busy}
          submitLabel="Tambahkan ke HR"
          onClose={() => setOpen(false)}
          onSubmit={() => void submit()}
        >
          <p className="mb-3 text-[12px] text-muted-foreground">
            Akun di bawah diambil langsung dari{" "}
            <Link href="/app/pengaturan/pengguna" className="font-medium text-primary hover:underline">
              Pengaturan → Pengguna
            </Link>{" "}
            dan belum memiliki profil karyawan di HR. Pilih akun yang ingin dimasukkan ke daftar karyawan:
          </p>
          <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
            {rows.map((row, idx) => (
              <div
                key={row.userId}
                className="grid gap-2 rounded-md border border-border bg-muted/20 p-2.5 sm:grid-cols-[auto_1.2fr_100px_1fr_130px] sm:items-center"
              >
                <input
                  type="checkbox"
                  checked={row.selected}
                  aria-label={`Pilih ${row.name}`}
                  onChange={(event) =>
                    setRows((prev) =>
                      prev.map((item, i) => (i === idx ? { ...item, selected: event.target.checked } : item)),
                    )
                  }
                />
                <div className="min-w-0">
                  <p className="truncate text-[12px] font-semibold">{row.name}</p>
                  <p className="truncate text-[11px] text-muted-foreground">
                    {row.email} · {row.role}
                  </p>
                </div>
                <input
                  value={row.code}
                  aria-label={`Kode ${row.name}`}
                  onChange={(event) =>
                    setRows((prev) =>
                      prev.map((item, i) => (i === idx ? { ...item, code: event.target.value } : item)),
                    )
                  }
                  className={fieldClass}
                  placeholder="EMP-001"
                />
                <input
                  value={row.position}
                  aria-label={`Jabatan ${row.name}`}
                  onChange={(event) =>
                    setRows((prev) =>
                      prev.map((item, i) => (i === idx ? { ...item, position: event.target.value } : item)),
                    )
                  }
                  className={fieldClass}
                  placeholder="Jabatan"
                />
                <MoneyInput
                  value={row.baseSalary}
                  aria-label={`Gaji pokok ${row.name}`}
                  onChange={(value) =>
                    setRows((prev) =>
                      prev.map((item, i) => (i === idx ? { ...item, baseSalary: value } : item)),
                    )
                  }
                  className="h-9 px-2 text-[12px]"
                />
              </div>
            ))}
          </div>
        </Modal>
      ) : null}
    </>
  );
}

