"use client";

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeftRight,
  Check,
  KeyRound,
  Loader2,
  Search,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  listPosShiftCashiersAction,
  setCashierPosPinAction,
  switchPosShiftAction,
  type PosShiftCashierOption,
} from "@/server/actions/pos-shift";

/**
 * Dialog Ganti Shift / Kasir cepat di dalam terminal POS:
 * cukup klik karyawan yang aktif di perusahaan, masukkan PIN 4–6 digit
 * (jika diperlukan), atau langsung oper sesi kas dalam 1 layar.
 */
export function ShiftSwitchDialog({
  open,
  onOpenChange,
  themeStyle,
  onSwitched,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  themeStyle?: CSSProperties;
  onSwitched?: (result: { switchedTo: string; name: string; mode: "switch" | "handover" }) => void;
}) {
  const router = useRouter();
  const [loaded, setLoaded] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [cashiers, setCashiers] = useState<PosShiftCashierOption[]>([]);
  const [currentOpenSessionId, setCurrentOpenSessionId] = useState<string | null>(null);
  const [canManagePins, setCanManagePins] = useState(false);
  const [canSession, setCanSession] = useState(false);

  const [query, setQuery] = useState("");
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [mode, setMode] = useState<"switch" | "handover">("switch");
  const [pin, setPin] = useState("");
  const [closeCountedCash, setCloseCountedCash] = useState("");
  const [handoverOpeningCash, setHandoverOpeningCash] = useState("");
  const [differenceReason, setDifferenceReason] = useState("");

  // Inline PIN setup state (untuk manajer atau kasir mengatur PIN 4–6 digit)
  const [pinEditUserId, setPinEditUserId] = useState<string | null>(null);
  const [newPin, setNewPin] = useState("");
  const [savingPin, setSavingPin] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void listPosShiftCashiersAction()
      .then((res) => {
        if (cancelled) return;
        if (!res.ok) {
          toast.error(res.message);
          return;
        }
        setCashiers(res.data.cashiers);
        setCurrentOpenSessionId(res.data.currentOpenSessionId);
        setCanManagePins(res.data.canManagePins);
        setCanSession(res.data.canSession);
      })
      .catch(() => {
        if (!cancelled) toast.error("Gagal memuat daftar karyawan kasir.");
      })
      .finally(() => {
        if (!cancelled) setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [open, reloadNonce]);

  function resetForm() {
    setQuery("");
    setSelectedUserId(null);
    setMode("switch");
    setPin("");
    setCloseCountedCash("");
    setHandoverOpeningCash("");
    setDifferenceReason("");
    setPinEditUserId(null);
    setNewPin("");
  }

  const filteredCashiers = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return cashiers;
    return cashiers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.position ?? "").toLowerCase().includes(q) ||
        c.roleName.toLowerCase().includes(q),
    );
  }, [cashiers, query]);

  const selectedCashier = useMemo(
    () => cashiers.find((c) => c.userId === selectedUserId) ?? null,
    [cashiers, selectedUserId],
  );

  async function handleSavePin(targetUserId: string, clear = false) {
    setSavingPin(true);
    try {
      const res = await setCashierPosPinAction({
        targetUserId,
        pin: clear ? null : newPin.trim(),
      });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success(clear ? "PIN kasir dihapus." : "PIN kasir disimpan.");
      setPinEditUserId(null);
      setNewPin("");
      setReloadNonce((n) => n + 1);
    } catch {
      toast.error("Gagal menyimpan PIN kasir.");
    } finally {
      setSavingPin(false);
    }
  }

  async function handleSwitchSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedCashier || selectedCashier.isCurrent) return;
    if (selectedCashier.requiresPin && !/^\d{4,6}$/.test(pin.trim())) {
      toast.error("Masukkan PIN kasir 4 sampai 6 digit.");
      return;
    }
    if (mode === "handover" && currentOpenSessionId && !closeCountedCash.trim()) {
      toast.error("Masukkan jumlah uang fisik di laci untuk oper shift.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await switchPosShiftAction({
        targetUserId: selectedCashier.userId,
        pin: pin.trim() || undefined,
        mode,
        closeCountedCash: mode === "handover" && currentOpenSessionId ? closeCountedCash : undefined,
        handoverOpeningCash:
          mode === "handover"
            ? handoverOpeningCash.trim() || closeCountedCash.trim() || "0"
            : undefined,
        differenceReason: differenceReason.trim() || undefined,
      });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success(`Kasir aktif beralih ke ${res.data.name}.`);
      onOpenChange(false);
      resetForm();
      onSwitched?.(res.data);
      router.refresh();
    } catch {
      toast.error("Gagal memproses pergantian shift kasir.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) resetForm();
        onOpenChange(next);
      }}
    >
      <DialogContent
        style={themeStyle}
        className="pos-terminal-surface z-[80] flex max-h-[90dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg"
      >
        <DialogHeader className="border-b border-border px-5 py-4">
          <DialogTitle className="flex items-center gap-2 text-base font-bold">
            <ArrowLeftRight className="size-4 text-[var(--pos-action)]" aria-hidden="true" />
            Ganti Shift / Kasir
          </DialogTitle>
          <DialogDescription className="text-xs">
            Pilih karyawan kasir yang bertugas tanpa perlu logout atau mengetik ulang email.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSwitchSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Cari nama karyawan atau jabatan..."
                className="pl-9 text-sm"
              />
            </div>

            {!loaded ? (
              <div className="flex items-center justify-center py-8 text-xs text-muted-foreground">
                <Loader2 className="mr-2 size-4 animate-spin" />
                Memuat daftar karyawan kasir...
              </div>
            ) : filteredCashiers.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border p-5 text-center text-xs text-muted-foreground">
                Tidak ada karyawan aktif dengan akses kasir POS yang cocok.
              </p>
            ) : (
              <div className="space-y-2" role="radiogroup" aria-label="Pilih karyawan kasir">
                {filteredCashiers.map((c) => {
                  const selected = selectedUserId === c.userId;
                  const editingPin = pinEditUserId === c.userId;
                  return (
                    <div
                      key={c.userId}
                      className={cn(
                        "rounded-xl border transition-all",
                        c.isCurrent
                          ? "border-border bg-muted/40 opacity-80"
                          : selected
                            ? "border-[var(--pos-action)] bg-[var(--pos-action-soft)] ring-1 ring-[var(--pos-action)]"
                            : "border-border bg-card hover:bg-muted/40",
                      )}
                    >
                      <div className="flex items-center justify-between gap-2 p-3">
                        <button
                          type="button"
                          disabled={c.isCurrent}
                          onClick={() => {
                            setSelectedUserId(c.userId);
                            setPin("");
                          }}
                          className="flex min-w-0 flex-1 items-center gap-3 text-left disabled:cursor-default"
                        >
                          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--pos-action)] text-xs font-bold text-[var(--pos-action-fg)]">
                            {c.name.slice(0, 1).toUpperCase()}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-1.5">
                              <span className="truncate text-sm font-semibold text-foreground">
                                {c.name}
                              </span>
                              {c.isCurrent ? (
                                <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">
                                  Aktif sekarang
                                </span>
                              ) : null}
                            </span>
                            <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                              <span>{c.position || c.roleName}</span>
                              {c.hasOpenSession ? (
                                <span className="rounded bg-tone-green-soft px-1.5 py-0.5 text-[11px] font-medium text-tone-green">
                                  Sesi terbuka
                                </span>
                              ) : null}
                              {c.hasPin ? (
                                <span className="inline-flex items-center gap-0.5 rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-foreground">
                                  <KeyRound className="size-2.5" /> PIN
                                </span>
                              ) : null}
                            </span>
                          </span>
                          {selected && !c.isCurrent ? (
                            <Check className="size-4 shrink-0 text-[var(--pos-action)]" />
                          ) : null}
                        </button>

                        {canManagePins || c.isCurrent ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            onClick={() => {
                              setPinEditUserId(editingPin ? null : c.userId);
                              setNewPin("");
                            }}
                          >
                            {editingPin ? "Tutup" : c.hasPin ? "Ubah PIN" : "Atur PIN"}
                          </Button>
                        ) : null}
                      </div>

                      {editingPin ? (
                        <div className="flex flex-wrap items-center gap-2 border-t border-border bg-background/70 px-3 py-2.5">
                          <Input
                            type="password"
                            inputMode="numeric"
                            maxLength={6}
                            value={newPin}
                            onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ""))}
                            placeholder="PIN baru (4–6 digit)"
                            className="h-8 w-40 font-mono text-xs"
                          />
                          <Button
                            type="button"
                            size="xs"
                            disabled={savingPin || !/^\d{4,6}$/.test(newPin)}
                            onClick={() => void handleSavePin(c.userId, false)}
                          >
                            Simpan PIN
                          </Button>
                          {c.hasPin && canManagePins ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="xs"
                              disabled={savingPin}
                              onClick={() => void handleSavePin(c.userId, true)}
                            >
                              Hapus PIN
                            </Button>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}

            {selectedCashier && !selectedCashier.isCurrent ? (
              <div className="space-y-3 rounded-xl border border-border bg-muted/20 p-3.5">
                {canSession ? (
                  <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-muted p-1">
                    <button
                      type="button"
                      onClick={() => setMode("switch")}
                      className={cn(
                        "rounded-md px-2.5 py-1.5 text-xs font-semibold transition-all",
                        mode === "switch"
                          ? "bg-background text-foreground shadow-2xs"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      Ganti Kasir Cepat
                    </button>
                    <button
                      type="button"
                      onClick={() => setMode("handover")}
                      className={cn(
                        "rounded-md px-2.5 py-1.5 text-xs font-semibold transition-all",
                        mode === "handover"
                          ? "bg-background text-foreground shadow-2xs"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      Oper Shift (Tutup &amp; Buka Sesi)
                    </button>
                  </div>
                ) : null}

                {mode === "handover" ? (
                  <div className="space-y-2.5 text-xs">
                    {currentOpenSessionId ? (
                      <div>
                        <label className="mb-1 block font-medium text-foreground">
                          Hitungan uang fisik laci saat ini (Rp)
                        </label>
                        <Input
                          type="number"
                          min={0}
                          value={closeCountedCash}
                          onChange={(e) => {
                            setCloseCountedCash(e.target.value);
                            if (!handoverOpeningCash) setHandoverOpeningCash(e.target.value);
                          }}
                          placeholder="Contoh: 500000"
                          className="num text-sm"
                        />
                      </div>
                    ) : null}
                    <div>
                      <label className="mb-1 block font-medium text-foreground">
                        Modal awal kasir penerus (Rp)
                      </label>
                      <Input
                        type="number"
                        min={0}
                        value={handoverOpeningCash}
                        onChange={(e) => setHandoverOpeningCash(e.target.value)}
                        placeholder={closeCountedCash || "Contoh: 500000"}
                        className="num text-sm"
                      />
                    </div>
                    {currentOpenSessionId ? (
                      <div>
                        <label className="mb-1 block font-medium text-foreground">
                          Catatan / alasan selisih (opsional)
                        </label>
                        <Input
                          type="text"
                          maxLength={300}
                          value={differenceReason}
                          onChange={(e) => setDifferenceReason(e.target.value)}
                          placeholder="Jika ada selisih kas di luar toleransi"
                          className="text-xs"
                        />
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {selectedCashier.requiresPin ? (
                  <div>
                    <label className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-foreground">
                      <ShieldCheck className="size-3.5 text-[var(--pos-action)]" />
                      PIN Kasir {selectedCashier.name} (4–6 digit)
                    </label>
                    <Input
                      type="password"
                      inputMode="numeric"
                      maxLength={6}
                      autoFocus
                      value={pin}
                      onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
                      placeholder="Masukkan PIN kasir penerus"
                      className="num font-mono text-sm tracking-widest"
                    />
                  </div>
                ) : (
                  <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                    <UserRound className="size-3.5 shrink-0" />
                    Kasir ini belum memakai PIN — klik tombol di bawah untuk langsung beralih.
                  </p>
                )}
              </div>
            ) : null}
          </div>

          <div className="flex justify-end gap-2 border-t border-border bg-muted/20 px-5 py-3">
            <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
              Batal
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={!selectedCashier || selectedCashier.isCurrent || submitting}
              className="bg-[var(--pos-action)] text-[var(--pos-action-fg)] hover:bg-[var(--pos-action-deep)]"
            >
              {submitting ? (
                <>
                  <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                  Memproses...
                </>
              ) : mode === "handover" ? (
                "Oper Shift & Buka Sesi"
              ) : (
                "Ganti ke Kasir Ini"
              )}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
