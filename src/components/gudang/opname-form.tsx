"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { newUuid } from "@/lib/uuid";
import { useRouter } from "next/navigation";
import { useOpnameSheetImport } from "./use-opname-sheet-import";
import { Info } from "lucide-react";
import { toast } from "sonner";
import {
  buildOpnamePostingLines,
  effectiveCountedQty,
  opnameDraftKey,
  parseCountedQty,
  parseOpnameDraft,
  serializeOpnameDraft,
  summarizeOpnameCount,
  type OpnameCountRow,
  type OpnameScope,
} from "@/lib/opname-count";
import { createOpnameAction, opnameCountPreviewAction, startOpnameCountAction } from "@/server/actions/inventory/opname";
import { loadOpnameProductsAction, productStockAction, productsStockAction } from "@/server/actions/inventory/produk";
import { OpnameCountWorkspace, type OpnameCountFilter } from "@/components/gudang/opname-count-workspace";
import {
  OpnameReviewPanel,
  type OpnameMovementException,
  type OpnameReviewFilter,
} from "@/components/gudang/opname-review-panel";
import { ConfirmDialog } from "@/components/blocks/confirm-dialog";
import { StatusSteps } from "@/components/blocks/document-page";
import { DateField } from "@/components/date-field";
import { fieldClass } from "@/components/blocks/field-classes";
import { Field } from "@/components/blocks/field";
import { OpnameAiScanButton } from "@/components/gudang/opname-ai-button";
import { NativeSelect } from "@/components/ui/native-select";
type Row = OpnameCountRow;
type CountFilter = OpnameCountFilter;
const COUNT_PAGE_SIZE = 50;
function byProductName(a: { name: string }, b: { name: string }) {
  return a.name.localeCompare(b.name, "id", { numeric: true, sensitivity: "base" });
}
/**
 * FIX-GDG Tahap 4 (GDG2-01) — opname dua langkah dengan HITUNG BUTA.
 *
 * Langkah HITUNG: kolom Fisik mulai kosong, angka sistem disembunyikan
 * (dapat dibuka sadar lewat saklar). Satu baris = satu produk; hitungan
 * kemasan dibuka dari popover agar tabel tetap rata dan tidak bertumpuk.
 * Langkah TINJAU: stok sistem diambil ulang, selisih difokuskan lebih
 * dulu, dan posting baru aktif setelah pemeriksaan dicentang.
 *
 * Draf disimpan di localStorage per perusahaan+gudang; posting tetap
 * lewat createOpnameAction yang sama.
 */
export function OpnameForm({
  companyId,
  warehouses,
  defaultWarehouseId,
  today,
}: {
  companyId: string;
  warehouses: { id: string; name: string }[];
  defaultWarehouseId?: string;
  today: string;
}) {
  const router = useRouter();
  const [warehouseId, setWarehouseId] = useState(defaultWarehouseId || warehouses[0]?.id || "");
  const [date, setDate] = useState(today);
  const [notes, setNotes] = useState("");
  const [scope, setScope] = useState<OpnameScope>("full");
  const [fullLoaded, setFullLoaded] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const [step, setStep] = useState<"hitung" | "tinjau">("hitung");
  const [showSystem, setShowSystem] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [draftNotice, setDraftNotice] = useState(false);
  const [confirmingClear, setConfirmingClear] = useState(false);
  const [confirmingZero, setConfirmingZero] = useState(false);
  const [countFilter, setCountFilter] = useState<OpnameCountFilter>("all");
  const [countPage, setCountPage] = useState(1);
  const [reviewFilter, setReviewFilter] = useState<OpnameReviewFilter>("diff");
  // GDG3-06: kunci idempotensi per pembukaan form (lihat receipt-form).
  const [idempotencyKey, setIdempotencyKey] = useState(() => newUuid());
  // Batch 1 Gudang (F-01/F-03): sesi snapshot hitung, exception movement,
  // dan validasi alasan selisih per baris.
  const [countSessionId, setCountSessionId] = useState<string | null>(null);
  const countSessionRef = useRef<{ warehouseId: string; sessionId: string } | null>(null);
  const startingSessionRef = useRef<Promise<string | null> | null>(null);
  const warehouseIdRef = useRef(warehouseId);
  warehouseIdRef.current = warehouseId;
  const [movementExceptions, setMovementExceptions] = useState<OpnameMovementException[]>([]);
  const [acknowledgedMovements, setAcknowledgedMovements] = useState(false);
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingAll, setLoadingAll] = useState(false);
  const loadedWarehouseRef = useRef("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { importing, importCountSheet } = useOpnameSheetImport(warehouseId, fileInputRef, (nextRows) => {
    void ensureCountSession();
    setRows(nextRows);
    setFullLoaded(true);
    setStep("hitung");
    setConfirmed(false);
  });

  /* ---- Draf: muat saat gudang terpilih berubah ---- */
  useEffect(() => {
    let cancelled = false;
    // Gudang berubah = sesi snapshot lama tidak berlaku. Sesi yang belum
    // dipakai dibiarkan `open` di server (tidak ada hard freeze); sesi
    // baru dibuat saat hitung berikutnya. State UI sesi dibersihkan di
    // handler gudang (bukan di badan effect — aturan react-hooks).
    countSessionRef.current = null;
    startingSessionRef.current = null;
    // localStorage adalah sistem eksternal; pemuatan draf berjalan
    // sebagai sinkronisasi async (IIFE) — bukan setState sinkron di
    // badan effect.
    void (async () => {
      const draft = parseOpnameDraft(
        window.localStorage.getItem(opnameDraftKey(companyId, warehouseId)),
      );
      if (draft && draft.warehouseId === warehouseId && draft.rows.length > 0) {
        // Angka sistem draf tidak disimpan (cepat basi) — ambil ulang
        // SEBELUM baris diterapkan agar tidak ada kedipan angka 0.
        const freshResult = await productsStockAction({
          warehouseId,
          productIds: draft.rows.map((row) => row.productId),
        }).catch(() => null);
        if (cancelled) return;
        const fresh = new Map(
          freshResult?.ok ? freshResult.data.map((row) => [row.productId, row.qty]) : [],
        );
        setDate(draft.date);
        setNotes(draft.notes);
        setStep(draft.step);
        setScope(draft.scope ?? "full");
        setFullLoaded(draft.fullLoaded === true);
        setConfirmed(false);
        setDraftNotice(true);
        setRows(
          draft.rows.map((row) => ({
            productId: row.productId,
            name: row.name,
            sku: row.sku,
            system: fresh.get(row.productId) ?? 0,
            counted: row.counted,
            // K-3: draf tanpa harga pokok (format lama / biaya tidak
            // terlihat) tetap "tidak terlihat" — bukan dianggap nol.
            unitCost: row.unitCost ?? null,
            unitName: row.unitName ?? null,
            packagings: row.packagings ?? [],
            components: row.components ?? {},
            reason: row.reason ?? "",
          })),
        );
      } else {
        setDate(today);
        setNotes("");
        setStep("hitung");
        setScope("full");
        setFullLoaded(false);
        setDraftNotice(false);
        setRows([]);
      }
      setCountFilter("all");
      setReviewFilter("diff");
      loadedWarehouseRef.current = warehouseId;
    })();
    return () => {
      cancelled = true;
    };
    // `today` sengaja tidak menjadi dependensi: tanggal bawaan hanya
    // dipakai saat draf gudang itu pertama kali dimuat.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [warehouseId, companyId]);

  /* ---- Draf: simpan setiap perubahan isian ---- */
  useEffect(() => {
    if (loadedWarehouseRef.current !== warehouseId) return;
    const key = opnameDraftKey(companyId, warehouseId);
    if (rows.length === 0) {
      window.localStorage.removeItem(key);
      return;
    }
    try {
      window.localStorage.setItem(
        key,
        serializeOpnameDraft({
          warehouseId,
          date,
          notes,
          step,
          scope,
          fullLoaded,
          rows: rows.map((row) => ({
            productId: row.productId,
            name: row.name,
            sku: row.sku,
            counted: row.counted,
            unitCost: row.unitCost,
            unitName: row.unitName ?? null,
            packagings: row.packagings ?? [],
            components: row.components ?? {},
            reason: row.reason ?? "",
          })),
        }),
      );
    } catch {
      // Tangani QuotaExceededError atau mode privat peramban agar form tidak crash
    }
  }, [rows, date, notes, step, scope, fullLoaded, warehouseId, companyId]);

  /**
   * Batch 1 Gudang (F-01): mulai sesi snapshot SEKALI per instance form,
   * saat hitung benar-benar dimulai (produk pertama dipindai/dimuat).
   * Snapshot system qty diambil server dengan satu insert…select; form
   * menyimpan sessionId untuk dikirim saat posting.
   */
  async function ensureCountSession(): Promise<string | null> {
    const targetWarehouse = warehouseIdRef.current;
    const existing = countSessionRef.current;
    if (existing && existing.warehouseId === targetWarehouse) return existing.sessionId;
    if (startingSessionRef.current) return startingSessionRef.current;
    if (!targetWarehouse) return null;

    const pending = (async () => {
      const result = await startOpnameCountAction({ warehouseId: targetWarehouse });
      if (!result.ok) {
        toast.error(result.message);
        return null;
      }
      // Gudang berubah selama permintaan: jangan pakai sesi gudang lama.
      if (warehouseIdRef.current !== targetWarehouse) return null;
      countSessionRef.current = {
        warehouseId: targetWarehouse,
        sessionId: result.data.id,
      };
      setCountSessionId(result.data.id);
      return result.data.id;
    })();
    startingSessionRef.current = pending;
    try {
      return await pending;
    } finally {
      if (startingSessionRef.current === pending) startingSessionRef.current = null;
    }
  }

  function resetCountSession() {
    countSessionRef.current = null;
    startingSessionRef.current = null;
    setCountSessionId(null);
    setMovementExceptions([]);
    setAcknowledgedMovements(false);
    setReasonError(null);
  }

  // GD-P3-9: mode hitung menyeluruh — muat semua produk aktif terlacak
  // di gudang terpilih (server membatasi 1.000). GDG2-01: baris baru
  // mulai dengan Fisik KOSONG — petugas menghitung dari rak, bukan
  // menyalin angka sistem.
  async function loadAll() {
    if (!warehouseId) return;
    await ensureCountSession();
    setLoadingAll(true);
    const result = await loadOpnameProductsAction({ warehouseId });
    setLoadingAll(false);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    setRows((current) => {
      const existing = new Set(current.map((row) => row.productId));
      const additions = result.data.rows
        .filter((row) => !existing.has(row.productId))
        .map((row) => ({
          productId: row.productId,
          name: row.name,
          sku: row.sku,
          system: row.system,
          counted: "",
          unitCost: row.costPrice,
          unitName: row.unitName,
          packagings: row.packagings,
          components: {},
        }));
      return [...current, ...additions];
    });
    setFullLoaded(true);
    if (result.data.truncated) {
      toast.warning("Produk terlacak melebihi batas 50.000 — 50.000 produk pertama yang dimuat.");
    } else {
      toast.success(`${result.data.rows.length} produk dimuat untuk dihitung.`);
    }
  }

  /** Pilih/pindai produk: baris baru mulai kosong; produk yang sudah
   *  terdaftar naik hitungannya +1 (pola hitung fisik pindai-berulang).
   *  S3: memindai barcode KEMASAN menaikkan komponen kemasan itu +1. */
  async function addOrIncrement(product: {
    id: string;
    name: string;
    sku: string;
    costPrice: string | null;
    unitName?: string | null;
    packagings?: { id: string; name: string; isi: string }[];
    scannedPackagingId?: string | null;
  }) {
    await ensureCountSession();
    const packagings = (product.packagings ?? []).map((pack) => ({
      id: pack.id,
      name: pack.name,
      isi: pack.isi,
    }));
    const scannedPack = product.scannedPackagingId
      ? packagings.find((pack) => pack.id === product.scannedPackagingId)
      : undefined;
    const existing = rows.find((row) => row.productId === product.id);
    if (existing) {
      setRows((current) =>
        current.map((row) => {
          if (row.productId !== product.id) return row;
          const rowPack = scannedPack
            ? (row.packagings ?? []).find((pack) => pack.id === scannedPack.id)
            : undefined;
          if (rowPack) {
            const components = { ...(row.components ?? {}) };
            components[rowPack.id] = String(
              (parseCountedQty(components[rowPack.id] ?? "") ?? 0) + 1,
            );
            return { ...row, components };
          }
          return { ...row, counted: String((parseCountedQty(row.counted) ?? 0) + 1) };
        }),
      );
      return;
    }
    const result = await productStockAction({ warehouseId, productId: product.id });
    const system = result.ok ? result.data.qty : 0;
    setRows((current) => [
      ...current,
      {
        productId: product.id,
        name: product.name,
        sku: product.sku,
        system,
        counted: "",
        unitCost: product.costPrice,
        unitName: product.unitName ?? null,
        packagings,
        components: scannedPack ? { [scannedPack.id]: "1" } : {},
      },
    ]);
  }

  function updateCounted(productId: string, value: string) {
    setRows((current) =>
      current.map((row) => (row.productId === productId ? { ...row, counted: value } : row)),
    );
  }

  function updateComponent(productId: string, packagingId: string, value: string) {
    setRows((current) =>
      current.map((row) =>
        row.productId === productId
          ? {
              ...row,
              components: { ...(row.components ?? {}), [packagingId]: value },
            }
          : row,
      ),
    );
  }

  function updateReason(productId: string, reason: string) {
    setRows((current) =>
      current.map((row) => (row.productId === productId ? { ...row, reason } : row)),
    );
    setReasonError(null);
  }

  function clearComponents(productId: string) {
    setRows((current) =>
      current.map((row) => (row.productId === productId ? { ...row, components: {} } : row)),
    );
  }

  function removeRow(productId: string) {
    setRows((current) => current.filter((row) => row.productId !== productId));
    if (scope === "full") setFullLoaded(false);
  }

  function markUncountedZero() {
    setConfirmingZero(true);
  }

  function applyUncountedZero() {
    const count = rows.filter((row) => effectiveCountedQty(row) === null).length;
    setRows((current) =>
      current.map((row) =>
        effectiveCountedQty(row) === null ? { ...row, counted: "0", components: {} } : row,
      ),
    );
    setConfirmingZero(false);
    if (count > 0) toast.success(`${count} baris belum dihitung ditandai 0.`);
  }

  /** Masuk langkah tinjau: stok sistem diambil ulang lebih dulu agar
   *  perbandingan yang diperiksa petugas adalah angka terbaru. */
  async function goReview() {
    if (rows.length === 0) {
      toast.error("Pilih minimal satu produk untuk dihitung.");
      return;
    }
    if (scope === "full" && !fullLoaded) {
      toast.error("Full opname: muat semua produk gudang ini terlebih dahulu.");
      return;
    }
    const uncounted = rows.filter((row) => effectiveCountedQty(row) === null).length;
    if (scope === "full" && uncounted > 0) {
      toast.error(
        `Full opname: ${uncounted} produk belum dihitung. Isi fisik atau tandai 0 untuk stok kosong.`,
      );
      return;
    }
    setRefreshing(true);
    const sessionId = await ensureCountSession();
    if (!sessionId) {
      setRefreshing(false);
      toast.error(
        "Sesi hitung tidak dapat dimulai. Muat ulang halaman dan mulai hitung lagi sebelum menyimpan opname.",
      );
      return;
    }
    const result = await productsStockAction({
      warehouseId,
      productIds: rows.map((row) => row.productId),
    });
    setRefreshing(false);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    const fresh = new Map(result.data.map((row) => [row.productId, row.qty]));
    setRows((current) =>
      current.map((row) => ({ ...row, system: fresh.get(row.productId) ?? 0 })),
    );
    // Batch 1 Gudang (F-01): tampilkan movement setelah snapshot sebelum
    // submit; operator harus mengonfirmasi sadar bila ada. Qty sistem
    // yang dibandingkan tetap stok TERKINI (dasar delta server), bukan
    // snapshot awal — hitungan fisik terjadi setelah sesi dimulai.
    const preview = await opnameCountPreviewAction({
      sessionId,
      productIds: rows.map((row) => row.productId),
    });
    if (preview.ok) {
      setMovementExceptions(preview.data.movements);
    } else {
      toast.error(preview.message);
      setMovementExceptions([]);
    }
    setAcknowledgedMovements(false);
    setReasonError(null);
    setConfirmed(false);
    setReviewFilter("diff");
    setStep("tinjau");
  }

  async function submit() {
    const lines = buildOpnamePostingLines(rows);
    if (lines.length === 0) {
      toast.error("Belum ada produk yang dihitung. Isi kolom Fisik lebih dulu.");
      return;
    }
    // Batch 1 Gudang (F-03): alasan wajib untuk SETIAP baris yang
    // selisihnya ≠ 0 (minimal 3 karakter) — bukan hanya baris di atas
    // ambang. Baris cocok tidak perlu alasan.
    const missingReasons = rows.filter((row) => {
      const counted = effectiveCountedQty(row);
      return (
        counted !== null &&
        counted !== row.system &&
        (row.reason?.trim().length ?? 0) < 3
      );
    });
    if (missingReasons.length > 0) {
      const names = missingReasons
        .slice(0, 3)
        .map((row) => row.name)
        .join(", ");
      const message = `Alasan selisih wajib diisi (minimal 3 karakter) untuk ${missingReasons.length} baris${
        names ? `: ${names}${missingReasons.length > 3 ? ", …" : ""}` : ""
      }.`;
      setReasonError(message);
      setReviewFilter("diff");
      toast.error(message);
      return;
    }
    setReasonError(null);
    if (scope === "full") {
      const uncounted = rows.filter((row) => effectiveCountedQty(row) === null).length;
      if (!fullLoaded) {
        toast.error("Full opname: muat semua produk gudang ini terlebih dahulu.");
        return;
      }
      if (uncounted > 0) {
        toast.error(
          `Full opname: ${uncounted} produk belum dihitung. Tandai 0 atau lengkapi hitungan.`,
        );
        return;
      }
    }
    // Pastikan sesi snapshot ada (draf lama/reload bisa belum punya).
    const sessionId = await ensureCountSession();
    if (!sessionId) {
      toast.error(
        "Sesi hitung tidak dapat dimulai. Muat ulang halaman dan mulai hitung lagi sebelum menyimpan opname.",
      );
      return;
    }
    setBusy(true);
    const result = await createOpnameAction({
      warehouseId,
      idempotencyKey,
      date,
      notes: notes || undefined,
      sessionId,
      acknowledgeMovements:
        movementExceptions.length > 0
          ? movementExceptions.map((movement) => movement.id)
          : undefined,
      lines,
    });
    setBusy(false);
    if (!result.ok) {
      // Race: movement baru masuk setelah pratinjau. Ambil ulang ringkasan
      // agar konfirmasi ditampilkan sebelum pengguna mencoba lagi.
      if (result.code === "CONFLICT" && sessionId) {
        const preview = await opnameCountPreviewAction({
          sessionId,
          productIds: rows.map((row) => row.productId),
        });
        if (preview.ok && preview.data.movements.length > 0) {
          setMovementExceptions(preview.data.movements);
          setAcknowledgedMovements(false);
          toast.error(
            "Ada pergerakan stok baru setelah hitung dimulai. Periksa ringkasannya, centang konfirmasi, lalu kirim lagi.",
          );
          return;
        }
      }
      toast.error(result.message);
      return;
    }
    if (result.data.status === "pending") {
      toast.success(
        "Opname tersimpan dan menunggu persetujuan pengguna lain. Stok belum berubah.",
      );
    } else if (result.data.status === "posted") {
      toast.success("Opname tersimpan dan stok disesuaikan.");
    } else {
      toast.info(
        "Dokumen opname ini sudah diputuskan sebelumnya; tidak ada stok yang diubah lagi.",
      );
    }
    window.localStorage.removeItem(opnameDraftKey(companyId, warehouseId));
    setIdempotencyKey(newUuid());
    setRows([]);
    setFullLoaded(false);
    setNotes("");
    setStep("hitung");
    setConfirmed(false);
    setDraftNotice(false);
    setCountFilter("all");
    setReviewFilter("diff");
    resetCountSession();
    router.refresh();
  }

  function clearDraft() {
    window.localStorage.removeItem(opnameDraftKey(companyId, warehouseId));
    setRows([]);
    setFullLoaded(false);
    setNotes("");
    setStep("hitung");
    setConfirmed(false);
    setDraftNotice(false);
    setCountFilter("all");
    setReviewFilter("diff");
    setConfirmingClear(false);
    resetCountSession();
  }

  const summary = useMemo(() => summarizeOpnameCount(rows), [rows]);
  const countedSoFar = summary.countedCount;
  // K-3: nilai selisih hanya tampil bila semua biaya terlihat
  // (pemegang inventory.cost); tanpa itu kolom & kartu total disembunyikan.
  const showValues = summary.totalAbsValue !== null;
  const progress = rows.length === 0 ? 0 : Math.round((countedSoFar / rows.length) * 100);

  const visibleRows = useMemo(() => {
    const filtered = rows.filter((row) => {
      const counted = effectiveCountedQty(row) !== null;
      if (countFilter === "counted") return counted;
      if (countFilter === "uncounted") return !counted;
      return true;
    });
    return filtered.toSorted(byProductName);
  }, [rows, countFilter]);

  const countPageCount = Math.max(1, Math.ceil(visibleRows.length / COUNT_PAGE_SIZE));
  const safeCountPage = Math.min(countPage, countPageCount);
  const pagedRows = visibleRows.slice(
    (safeCountPage - 1) * COUNT_PAGE_SIZE,
    safeCountPage * COUNT_PAGE_SIZE,
  );


  const countFilters: { key: CountFilter; label: string; count: number }[] = [
    { key: "all", label: "Semua", count: rows.length },
    { key: "uncounted", label: "Belum dihitung", count: rows.length - countedSoFar },
    { key: "counted", label: "Sudah dihitung", count: countedSoFar },
  ];
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <StatusSteps
          steps={[
            { key: "hitung", label: "Hitung fisik", state: step === "hitung" ? "current" : "done" },
            { key: "tinjau", label: "Tinjau selisih", state: step === "tinjau" ? "current" : "todo" },
          ]}
        />
        <p className="text-[11px] text-muted-foreground">
          {step === "hitung"
            ? "Hitung dari rak tanpa melihat stok sistem."
            : "Periksa selisih sebelum posting."}
        </p>
      </div>

      <div className="space-y-3 p-4">
        <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_150px_minmax(0,1fr)_minmax(0,1fr)]">
          <Field label="Gudang" required>
            <NativeSelect
              value={warehouseId}
              onChange={(event) => {
                resetCountSession();
                setWarehouseId(event.target.value);
                setCountPage(1);
              }}
              className={fieldClass}
            >
              {warehouses.map((row) => (
                <option key={row.id} value={row.id}>{row.name}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Tanggal" required>
            {/* A-25 U3: DateField bersama (dd/mm/yyyy selalu). */}
            <DateField value={date} onChange={setDate} aria-label="Tanggal opname" />
          </Field>
          <Field label="Cakupan" required>
            <NativeSelect
              value={scope}
              onChange={(event) => setScope(event.target.value as OpnameScope)}
              className={fieldClass}
            >
              <option value="full">Full opname</option>
              <option value="cycle">Cycle count</option>
            </NativeSelect>
          </Field>
          <Field label="Catatan">
            <input
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              maxLength={500}
              placeholder="Opsional — kondisi hitung"
              className={fieldClass}
            />
          </Field>
        </div>
        <div className="flex justify-end"><OpnameAiScanButton onApplyCounts={(counts) => { const m = new Map(counts.map((c) => [c.productId, String(c.qty)])); setRows((cur) => cur.map((r) => (m.has(r.productId) ? { ...r, counted: m.get(r.productId)! } : r))); }} /></div>

        <p className="text-[11px] text-muted-foreground">
          {scope === "full"
            ? "Full opname: seluruh produk aktif dihitung. Produk yang tidak dihitung harus ditandai 0 sebelum posting."
            : "Cycle count: hitung subset produk saja; baris kosong tidak ikut posting."}
        </p>

        {countSessionId ? (
          <p className="text-[11px] text-muted-foreground">
            Snapshot stok sistem diambil saat hitung dimulai — pergerakan setelahnya akan
            ditampilkan sebagai pengecualian untuk Anda periksa.
          </p>
        ) : null}

        {scope === "full" && !fullLoaded ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-tone-amber/40 bg-tone-amber-soft px-3 py-2 text-[11px] text-tone-amber">
            <p>
              Full opname membutuhkan daftar produk lengkap. Muat semua produk gudang ini agar
              jumlahnya sama dengan gudang lain.
            </p>
            <button
              type="button"
              onClick={() => void loadAll()}
              disabled={loadingAll || !warehouseId}
              className="h-8 rounded-md border border-tone-amber/40 bg-card px-2.5 text-[11px] font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-50"
            >
              {loadingAll ? "Memuat…" : "Muat semua produk"}
            </button>
          </div>
        ) : null}

        {draftNotice && rows.length > 0 ? (
          <div className="flex items-start gap-2 rounded-md border border-tone-amber/40 bg-tone-amber-soft px-3 py-2 text-[11px] leading-5 text-tone-amber">
            <Info className="mt-0.5 size-3.5 shrink-0" />
            <p>
              Draf hitung dipulihkan dari perangkat ini. Hitungan belum terposting — lanjutkan
              menghitung atau hapus draf untuk mulai dari awal.
            </p>
          </div>
        ) : null}
      </div>

      {step === "hitung" ? (
        <OpnameCountWorkspace
          warehouseId={warehouseId}
          rows={rows}
          visibleRows={visibleRows}
          pagedRows={pagedRows}
          showSystem={showSystem}
          onToggleSystem={() => setShowSystem((value) => !value)}
          loadingAll={loadingAll}
          onLoadAll={() => void loadAll()}
          importing={importing}
          fileInputRef={fileInputRef}
          onImportCountSheet={importCountSheet}
          countFilters={countFilters}
          countFilter={countFilter}
          onCountFilterChange={(filter) => {
            setCountFilter(filter);
            setCountPage(1);
          }}
          countedSoFar={countedSoFar}
          progress={progress}
          scope={scope}
          onMarkUncountedZero={markUncountedZero}
          onChangeCounted={updateCounted}
          onChangeComponent={updateComponent}
          onClearComponents={clearComponents}
          onDelete={removeRow}
          safeCountPage={safeCountPage}
          countPageCount={countPageCount}
          countPageSize={COUNT_PAGE_SIZE}
          onCountPageChange={setCountPage}
          onPick={addOrIncrement}
          refreshing={refreshing}
          onReview={() => void goReview()}
          onClearDraft={() => setConfirmingClear(true)}
        />
      ) : (
        <OpnameReviewPanel
          summary={summary}
          showValues={showValues}
          filter={reviewFilter}
          onFilterChange={setReviewFilter}
          confirmed={confirmed}
          onConfirmedChange={setConfirmed}
          busy={busy}
          onBack={() => setStep("hitung")}
          onSubmit={() => void submit()}
          onReasonChange={updateReason}
          reasonError={reasonError}
          movementExceptions={movementExceptions}
          acknowledged={acknowledgedMovements}
          onAcknowledgedChange={setAcknowledgedMovements}
        />
      )}
      <ConfirmDialog
        open={confirmingZero}
        title="Tandai semua baris belum dihitung sebagai 0?"
        description={`${rows.filter((row) => effectiveCountedQty(row) === null).length} baris yang belum punya angka hitung akan diisi 0. Pastikan area/zona itu memang sudah diperiksa kosong — angka 0 yang salah menciptakan selisih stok palsu.`}
        confirmLabel="Tandai 0"
        danger
        onConfirm={applyUncountedZero}
        onCancel={() => setConfirmingZero(false)}
      />
      <ConfirmDialog
        open={confirmingClear}
        title="Hapus draf hitung opname?"
        description="Seluruh isian hitung gudang ini di perangkat ini dibuang dan form mulai dari kosong. Stok tidak berubah — belum ada yang terposting."
        confirmLabel="Hapus draf"
        danger
        onConfirm={clearDraft}
        onCancel={() => setConfirmingClear(false)}
      />
    </div>
  );
}
