"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, ChevronDown, Filter, Layers, Plus, Search, Tags, X } from "lucide-react";
import { toast } from "sonner";
import { formatIDR, type RoundDirection } from "@/lib/money";
import { computeGroupUnitPrice, type GroupPriceRuleType } from "@/lib/pricing/group-price";
import { Pagination } from "@/components/blocks/pagination";
import { Field } from "@/components/blocks/field";
import { ConfirmDialog } from "@/components/blocks/confirm-dialog";
import { RowMenu } from "@/components/blocks/row-menu";
import { Modal } from "@/components/blocks/modal";
import { SearchForm } from "@/components/blocks/search-form";
import { fieldClass } from "@/components/blocks/field-classes";
import { MoneyInput } from "@/components/money-input";
import { PercentInput } from "@/components/percent-input";
import { useSettingsSection } from "@/components/blocks/settings-layout";
import { requireFilled, runActionResult, useActionRunner } from "@/components/use-action-runner";
import {
  bulkApplyGroupPricesAction,
  clearGroupProductPricesAction,
  deleteCustomerGroupAction,
  saveCustomerGroupAction,
  saveGroupProductPriceAction,
} from "@/server/actions/settings/kelompok-harga";
import { NativeSelect } from "@/components/ui/native-select";
import { DEPRECATED_DUPLICATE_ACCOUNT_CODES } from "@/lib/nomenclature";

export type GroupRecord = {
  id: string;
  name: string;
  roundingStep: number;
  roundingDirection: string;
  roundCashTotal: boolean;
  discountAccountId: string | null;
  isActive: boolean;
  productCount: number;
};

export type GroupPriceRowView = {
  id: string;
  sku: string;
  name: string;
  categoryName: string | null;
  costPrice: string | null;
  salePrice: string;
  ruleType: GroupPriceRuleType;
  ruleValue: string;
  groupPrice: number;
};

const STEPS = [0, 100, 500, 1000];
const DIRECTIONS: { value: RoundDirection; label: string }[] = [
  { value: "down", label: "Ke bawah" },
  { value: "up", label: "Ke atas" },
  { value: "nearest", label: "Terdekat" },
];

export function CustomerGroupManager({
  groups,
  accounts,
  selectedGroupId,
}: {
  groups: GroupRecord[];
  accounts: { id: string; code: string; name: string }[];
  selectedGroupId: string | null;
}) {
  const router = useRouter();
  const [form, setForm] = useState<{
    id?: string;
    name: string;
    roundingStep: number;
    roundingDirection: RoundDirection;
    roundCashTotal: boolean;
    discountAccountId: string;
  } | null>(null);
  // G2 (FRM-05): busy + pemeriksaan hasil kini helper submit bersama.
  const { busy, run } = useActionRunner();
  const [removing, setRemoving] = useState<GroupRecord | null>(null);

  function openCreate() {
    setForm({
      name: "",
      roundingStep: 0,
      roundingDirection: "down",
      roundCashTotal: false,
      discountAccountId: accounts[0]?.id ?? "",
    });
  }

  function openEdit(group: GroupRecord) {
    setForm({
      id: group.id,
      name: group.name,
      roundingStep: group.roundingStep,
      roundingDirection: (group.roundingDirection as RoundDirection) ?? "down",
      roundCashTotal: group.roundCashTotal,
      discountAccountId: group.discountAccountId ?? "",
    });
  }

  async function submit() {
    if (!form) {
      toast.error("Nama kelompok wajib diisi.");
      return;
    }
    if (!requireFilled(form.name, "Nama kelompok wajib diisi.")) return;
    const data = await run(saveCustomerGroupAction({
      id: form.id,
      name: form.name,
      roundingStep: form.roundingStep,
      roundingDirection: form.roundingDirection,
      roundCashTotal: form.roundCashTotal,
      discountAccountId: form.discountAccountId || null,
    }));
    if (data === null) return;
    toast.success("Kelompok disimpan.");
    setForm(null);
    router.refresh();
  }

  async function remove(group: GroupRecord) {
    const data = await run(deleteCustomerGroupAction(group.id));
    setRemoving(null);
    if (data === null) return;
    toast.success("Kelompok dihapus.");
    if (selectedGroupId === group.id) router.push("/app/pengaturan?tab=grup");
    router.refresh();
  }

  return (
    <div className="rounded-lg border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div>
          <h2 className="flex items-center gap-1.5 text-[13px] font-semibold">
            <Tags className="size-3.5 text-muted-foreground" /> Kelompok harga
          </h2>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            Harga khusus hanya berlaku saat kelompok dipilih di kasir. Tanpa kelompok = harga normal.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-[12px] font-medium transition-colors hover:bg-muted"
        >
          <Plus className="size-3.5" /> Kelompok baru
        </button>
      </div>

      {groups.length === 0 ? (
        <p className="px-4 py-6 text-center text-[11px] text-muted-foreground">Belum ada kelompok harga.</p>
      ) : (
        <ul className="divide-y divide-border/70">
          {groups.map((group) => (
            <li
              key={group.id}
              className={`flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 ${
                selectedGroupId === group.id ? "bg-muted/40" : ""
              }`}
            >
              <div className="min-w-0">
                <p className="text-[12px] font-medium">
                  {group.name}
                  {!group.isActive ? (
                    <span className="ml-1.5 rounded-full bg-muted px-1.5 py-0.5 text-[11px] font-semibold text-muted-foreground">Nonaktif</span>
                  ) : null}
                </p>
                <p className="text-xs text-muted-foreground">
                  {group.productCount} produk beraturan · pembulatan {group.roundingStep === 0 ? "tanpa" : group.roundingStep.toLocaleString("id-ID")}
                  {group.roundingStep > 0
                    ? ` ${group.roundingDirection === "down" ? "ke bawah" : group.roundingDirection === "up" ? "ke atas" : "terdekat"}`
                    : ""}
                  {group.roundCashTotal ? " · total transaksi dibulatkan" : ""}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <Link
                  href={`/app/pengaturan?tab=grup&group=${group.id}`}
                  className={`inline-flex h-8 items-center gap-1 rounded border px-2 text-[11px] font-medium ${
                    selectedGroupId === group.id
                      ? "border-primary/50 bg-primary-soft font-medium text-primary"
                      : "border-border bg-card hover:bg-muted"
                  }`}
                >
                  <Tags className="size-3" /> Atur harga
                </Link>
                {/* G3 (UX4-01): Ubah + Hapus masuk menu ⋯; "Atur
                    harga" tetap tautan terlihat karena ia navigasi
                    utama baris ini, bukan aksi atas barisnya. */}
                <RowMenu
                  label={`Aksi untuk kelompok ${group.name}`}
                  items={[
                    { key: "edit", label: "Ubah" },
                    { key: "delete", label: "Hapus kelompok", danger: true, disabled: busy },
                  ]}
                  onAction={(key) => {
                    if (key === "edit") openEdit(group);
                    if (key === "delete") setRemoving(group);
                  }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={removing !== null}
        title={removing ? `Hapus kelompok "${removing.name}" beserta aturan harganya?` : ""}
        description="Kelompok dan seluruh aturan harga di dalamnya akan dihapus."
        confirmLabel="Hapus kelompok"
        danger
        busy={busy}
        onConfirm={() => {
          if (removing) void remove(removing);
        }}
        onCancel={() => setRemoving(null)}
      />

      {form ? (
        <Modal
          title={form.id ? "Ubah kelompok" : "Kelompok baru"}
          onClose={() => setForm(null)}
          onSubmit={() => void submit()}
          busy={busy}
        >
            <div className="grid gap-2 sm:grid-cols-2">
              <Field label="Nama kelompok" className="sm:col-span-2">
                <input
                  autoFocus
                  value={form.name}
                  onChange={(event) => setForm({ ...form, name: event.target.value })}
                  className={fieldClass}
                  placeholder="Kampus, Sekolah, Mahasiswa…"
                />
              </Field>
              <Field label="Kelipatan harga">
                <NativeSelect
                  value={form.roundingStep}
                  onChange={(event) => setForm({ ...form, roundingStep: Number(event.target.value) })}
                  className={fieldClass}
                >
                  {STEPS.map((step) => (
                    <option key={step} value={step}>
                      {step === 0 ? "Tanpa pembulatan" : `Rp ${step.toLocaleString("id-ID")}`}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field label="Arah pembulatan">
                <NativeSelect
                  value={form.roundingDirection}
                  onChange={(event) => setForm({ ...form, roundingDirection: event.target.value as RoundDirection })}
                  className={fieldClass}
                >
                  {DIRECTIONS.map((row) => (
                    <option key={row.value} value={row.value}>{row.label}</option>
                  ))}
                </NativeSelect>
              </Field>
              <Field label="Akun diskon penjualan">
                <NativeSelect
                  value={form.discountAccountId}
                  onChange={(event) => setForm({ ...form, discountAccountId: event.target.value })}
                  className={fieldClass}
                >
                  <option value="">Ikuti pemetaan akun</option>
                  {accounts
                    .filter((row) => !DEPRECATED_DUPLICATE_ACCOUNT_CODES.has(row.code) || row.id === form.discountAccountId)
                    .map((row) => (
                      <option key={row.id} value={row.id}>
                        {row.code} · {row.name}
                      </option>
                    ))}
                </NativeSelect>
              </Field>
              <label className="flex items-end gap-2 pb-1 text-[12px]">
                <input
                  type="checkbox"
                  checked={form.roundCashTotal}
                  onChange={(event) => setForm({ ...form, roundCashTotal: event.target.checked })}
                />
                Bulatkan total transaksi
              </label>
            </div>
        </Modal>
      ) : null}
    </div>
  );
}

export function GroupPriceTable({
  group,
  rows,
  total,
  page,
  pageSize,
  q,
  categories = [],
  selectedCategoryIds = [],
}: {
  group: GroupRecord;
  rows: GroupPriceRowView[];
  total: number;
  page: number;
  pageSize: number;
  q?: string;
  categories?: Array<{ id: string; name: string }>;
  selectedCategoryIds?: string[];
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<Record<string, { ruleType: GroupPriceRuleType; value: string }>>({});
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkRuleType, setBulkRuleType] = useState<GroupPriceRuleType>("percent");
  const [bulkValue, setBulkValue] = useState("10");
  const [confirmingBulkCategory, setConfirmingBulkCategory] = useState(false);
  const [categoryMenuOpen, setCategoryMenuOpen] = useState(false);
  const [categoryQuery, setCategoryQuery] = useState("");
  const [draftCategoryIds, setDraftCategoryIds] = useState<string[]>(selectedCategoryIds);
  const categoryMenuRef = useRef<HTMLDivElement>(null);
  // G2 (FRM-05): status sibuk clearAll & bulkApply kini runner bersama.
  const { busy: clearing, run: runClear } = useActionRunner();
  const { busy: bulkBusy, run: runBulk } = useActionRunner();
  const [confirmingClear, setConfirmingClear] = useState(false);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedCatSet = useMemo(() => new Set(selectedCategoryIds), [selectedCategoryIds]);
  const draftCatSet = useMemo(() => new Set(draftCategoryIds), [draftCategoryIds]);
  const allOnPageSelected = rows.length > 0 && rows.every((row) => selectedSet.has(row.id));

  const categoryNameById = useMemo(
    () => new Map(categories.map((c) => [c.id, c.name])),
    [categories],
  );

  const filteredCategories = useMemo(() => {
    const term = categoryQuery.trim().toLowerCase();
    if (!term) return categories;
    return categories.filter((c) => c.name.toLowerCase().includes(term));
  }, [categories, categoryQuery]);

  useEffect(() => {
    setDraftCategoryIds(selectedCategoryIds);
  }, [selectedCategoryIds]);

  useEffect(() => {
    if (!categoryMenuOpen) return;
    function onMouseDown(event: MouseEvent) {
      if (categoryMenuRef.current && !categoryMenuRef.current.contains(event.target as Node)) {
        setCategoryMenuOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setCategoryMenuOpen(false);
    }
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [categoryMenuOpen]);

  function navigateCategories(nextIds: string[]) {
    const sp = new URLSearchParams();
    sp.set("tab", "grup");
    sp.set("group", group.id);
    if (q?.trim()) sp.set("q", q.trim());
    if (nextIds.length > 0) sp.set("category", nextIds.join(","));
    setSelectedIds([]);
    setCategoryMenuOpen(false);
    router.push(`/app/pengaturan?${sp.toString()}`);
  }

  function toggleDraftCategory(catId: string) {
    setDraftCategoryIds((prev) =>
      prev.includes(catId) ? prev.filter((id) => id !== catId) : [...prev, catId],
    );
  }

  function removeActiveCategory(catId: string) {
    navigateCategories(selectedCategoryIds.filter((id) => id !== catId));
  }

  function toggleAllOnPage() {
    if (allOnPageSelected) {
      const pageIds = new Set(rows.map((r) => r.id));
      setSelectedIds((prev) => prev.filter((id) => !pageIds.has(id)));
    } else {
      const next = new Set(selectedIds);
      for (const r of rows) next.add(r.id);
      setSelectedIds([...next]);
    }
  }

  function toggleRow(id: string) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  }

  async function applyBulk(targetMode: "products" | "categories") {
    const res = await runBulk(
      bulkApplyGroupPricesAction({
        groupId: group.id,
        ruleType: bulkRuleType,
        value: bulkRuleType === "normal" ? "0" : bulkValue || "0",
        targetMode,
        productIds: targetMode === "products" ? selectedIds : undefined,
        categoryIds: targetMode === "categories" ? selectedCategoryIds : undefined,
      }),
    );
    setConfirmingBulkCategory(false);
    if (!res) return;
    toast.success(`Aturan harga diterapkan ke ${res.updated.toLocaleString("id-ID")} produk.`);
    setSelectedIds([]);
    setEditing({});
    router.refresh();
  }

  const direction = (group.roundingDirection as RoundDirection) ?? "down";

  const preview = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of rows) {
      const edit = editing[row.id];
      const ruleType = edit?.ruleType ?? row.ruleType;
      const ruleValue = edit?.value ?? row.ruleValue;
      map.set(
        row.id,
        computeGroupUnitPrice({
          ruleType,
          ruleValue,
          salePrice: row.salePrice,
          costPrice: row.costPrice,
          roundingStep: group.roundingStep,
          roundingDirection: direction,
        }).toNumber(),
      );
    }
    return map;
  }, [rows, editing, group.roundingStep, direction]);

  function setRow(id: string, ruleType: GroupPriceRuleType, value?: string) {
    setEditing((current) => ({
      ...current,
      [id]: { ruleType, value: value ?? current[id]?.value ?? "0" },
    }));
  }

  // A-25 U6 (POLA-05): tombol Simpan per baris produk dibuang —
  // tabel ini saver seksi SettingsLayout yang menyimpan semua
  // baris berubah lewat saveGroupProductPriceAction yang sama.
  async function saveAll() {
    const changed = rows.filter((row) => {
      const edit = editing[row.id];
      return edit && (edit.ruleType !== row.ruleType || edit.value !== row.ruleValue);
    });
    const failures: string[] = [];
    for (const row of changed) {
      const edit = editing[row.id]!;
      // G2 (FRM-05): pemeriksaan hasil per baris kini inti bersama
      // (toast error per kegagalan, sama seperti pola tangan lama).
      const data = await runActionResult(saveGroupProductPriceAction({
        groupId: group.id,
        productId: row.id,
        ruleType: edit.ruleType,
        value: edit.value || "0",
      }));
      if (data === null) {
        failures.push(row.id);
      } else {
        setEditing((current) => {
          const next = { ...current };
          delete next[row.id];
          return next;
        });
      }
    }
    if (failures.length > 0) {
      throw new Error(`Harga gagal disimpan untuk ${failures.length} produk.`);
    }
    if (changed.length > 0) router.refresh();
  }

  const { setDirty } = useSettingsSection("grup-harga", saveAll);

  useEffect(() => {
    setDirty(
      rows.some((row) => {
        const edit = editing[row.id];
        return edit && (edit.ruleType !== row.ruleType || edit.value !== row.ruleValue);
      }),
    );
  }, [editing, rows, setDirty]);

  async function clearAll() {
    const data = await runClear(clearGroupProductPricesAction(group.id));
    setConfirmingClear(false);
    if (data === null) return;
    toast.success("Semua aturan harga dihapus.");
    router.refresh();
  }

  return (
    <div className="rounded-lg border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div>
          <h2 className="text-[13px] font-semibold">Atur harga · {group.name}</h2>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            Harga normal, aturan per produk, dan harga kelompok setelah pembulatan Rp{" "}
            {group.roundingStep.toLocaleString("id-ID")}{" "}
            {direction === "down" ? "ke bawah" : direction === "up" ? "ke atas" : "terdekat"}.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setConfirmingClear(true)}
          disabled={clearing || group.productCount === 0}
          className="h-8 rounded border border-border px-2 text-[11px] text-muted-foreground hover:bg-muted disabled:opacity-50"
        >
          {clearing ? "Menghapus…" : "Kosongkan aturan"}
        </button>
        <ConfirmDialog
          open={confirmingClear}
          title={`Hapus semua aturan harga pada kelompok "${group.name}"?`}
          description="Produk kembali memakai harga normal. Aturan yang sudah dipakai transaksi lama tidak berubah."
          confirmLabel="Kosongkan aturan"
          danger
          busy={clearing}
          onConfirm={() => void clearAll()}
          onCancel={() => setConfirmingClear(false)}
        />
      </div>

      <div className="space-y-2.5 border-b border-border px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <SearchForm
              action="/app/pengaturan"
              q={q}
              placeholder="Cari nama, SKU, atau barcode…"
              hidden={{
                tab: "grup",
                group: group.id,
                ...(selectedCategoryIds.length > 0 ? { category: selectedCategoryIds.join(",") } : {}),
              }}
            >
              <span className="rounded-md bg-muted px-2 py-1 text-[11px] font-medium text-muted-foreground">
                {total.toLocaleString("id-ID")} produk
              </span>
            </SearchForm>
          </div>

          {categories.length > 0 ? (
            <div ref={categoryMenuRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setDraftCategoryIds(selectedCategoryIds);
                  setCategoryQuery("");
                  setCategoryMenuOpen((open) => !open);
                }}
                aria-expanded={categoryMenuOpen}
                className={`inline-flex h-9 items-center gap-1.5 rounded-md border px-3 text-[12px] font-medium transition-colors ${
                  selectedCategoryIds.length > 0
                    ? "border-primary bg-primary/10 text-primary hover:bg-primary/15"
                    : "border-input bg-background text-foreground hover:bg-muted"
                }`}
              >
                <Filter className="size-3.5" />
                <span>
                  Kategori{selectedCategoryIds.length > 0 ? ` (${selectedCategoryIds.length})` : ""}
                </span>
                <ChevronDown className="size-3.5 opacity-70" />
              </button>

              {categoryMenuOpen ? (
                <div className="absolute right-0 top-full z-30 mt-1.5 w-72 rounded-lg border border-border bg-popover p-2.5 shadow-lg sm:w-80">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-2.5 size-3.5 text-muted-foreground" />
                    <input
                      type="text"
                      value={categoryQuery}
                      onChange={(event) => setCategoryQuery(event.target.value)}
                      placeholder="Cari kategori…"
                      autoFocus
                      className="h-8 w-full rounded-md border border-input bg-background pl-8 pr-7 text-[12px] outline-none focus:border-primary"
                    />
                    {categoryQuery ? (
                      <button
                        type="button"
                        onClick={() => setCategoryQuery("")}
                        aria-label="Hapus pencarian kategori"
                        className="absolute right-2 top-2 text-muted-foreground hover:text-foreground"
                      >
                        <X className="size-3.5" />
                      </button>
                    ) : null}
                  </div>

                  <div className="mt-2 flex items-center justify-between border-b border-border pb-1.5 text-[11px]">
                    <span className="text-muted-foreground">
                      {draftCategoryIds.length} dari {categories.length} dipilih
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const next = new Set(draftCategoryIds);
                          for (const c of filteredCategories) next.add(c.id);
                          setDraftCategoryIds([...next]);
                        }}
                        className="font-medium text-primary hover:underline"
                      >
                        Pilih semua
                      </button>
                      {draftCategoryIds.length > 0 ? (
                        <button
                          type="button"
                          onClick={() => setDraftCategoryIds([])}
                          className="text-muted-foreground hover:text-foreground hover:underline"
                        >
                          Reset
                        </button>
                      ) : null}
                    </div>
                  </div>

                  <div className="mt-1.5 max-h-60 space-y-0.5 overflow-y-auto pr-1">
                    {filteredCategories.map((cat) => {
                      const checked = draftCatSet.has(cat.id);
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => toggleDraftCategory(cat.id)}
                          className={`flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-[12px] transition-colors ${
                            checked
                              ? "bg-primary/10 font-medium text-primary"
                              : "text-foreground hover:bg-muted"
                          }`}
                        >
                          <span className="truncate pr-2">{cat.name}</span>
                          <span
                            className={`flex size-4 shrink-0 items-center justify-center rounded border ${
                              checked
                                ? "border-primary bg-primary text-primary-foreground"
                                : "border-input bg-background"
                            }`}
                          >
                            {checked ? <Check className="size-3" /> : null}
                          </span>
                        </button>
                      );
                    })}
                    {filteredCategories.length === 0 ? (
                      <p className="py-4 text-center text-[11px] text-muted-foreground">
                        Kategori tidak ditemukan.
                      </p>
                    ) : null}
                  </div>

                  <div className="mt-2.5 flex items-center justify-end gap-2 border-t border-border pt-2">
                    <button
                      type="button"
                      onClick={() => setCategoryMenuOpen(false)}
                      className="h-8 rounded-md border border-border px-2.5 text-[11px] font-medium hover:bg-muted"
                    >
                      Batal
                    </button>
                    <button
                      type="button"
                      onClick={() => navigateCategories(draftCategoryIds)}
                      className="h-8 rounded-md bg-primary px-3 text-[11px] font-medium text-primary-foreground hover:bg-primary/90"
                    >
                      Terapkan filter
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        {selectedCategoryIds.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-muted-foreground">Filter kategori:</span>
            {selectedCategoryIds.map((catId) => (
              <span
                key={catId}
                className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-0.5 text-[11px] font-medium text-primary"
              >
                <span>{categoryNameById.get(catId) ?? "Kategori"}</span>
                <button
                  type="button"
                  onClick={() => removeActiveCategory(catId)}
                  aria-label={`Hapus filter ${categoryNameById.get(catId) ?? "kategori"}`}
                  className="rounded-full p-0.5 hover:bg-primary/20"
                >
                  <X className="size-3" />
                </button>
              </span>
            ))}
            <button
              type="button"
              onClick={() => navigateCategories([])}
              className="ml-1 text-[11px] font-medium text-muted-foreground hover:text-foreground hover:underline"
            >
              Hapus semua
            </button>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-md border border-border bg-muted/40 px-3 py-2">
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
              <Layers className="size-3.5 text-primary" />
              Atur massal
            </span>
            <span className="text-muted-foreground">·</span>
            <span className="text-muted-foreground">
              {selectedIds.length > 0
                ? `${selectedIds.length} produk dicentang`
                : selectedCategoryIds.length > 0
                  ? `${selectedCategoryIds.length} kategori aktif`
                  : "Centang produk atau pilih kategori"}
            </span>
            {selectedIds.length > 0 ? (
              <button
                type="button"
                onClick={() => setSelectedIds([])}
                className="font-medium text-primary hover:underline"
              >
                Batal pilih
              </button>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <NativeSelect
              value={bulkRuleType}
              onChange={(event) => setBulkRuleType(event.target.value as GroupPriceRuleType)}
              aria-label="Aturan harga massal"
              className="h-8 rounded-md border border-input bg-background px-2 text-[11px]"
            >
              <option value="percent">Diskon % (dari harga jual)</option>
              <option value="fixed">Harga tetap (Rp)</option>
              <option value="cost_markup_percent">Naik % (dari harga beli)</option>
              <option value="cost_markup_fixed">Naik Rp (dari harga beli)</option>
              <option value="normal">Normal (hapus aturan)</option>
            </NativeSelect>
            {bulkRuleType === "percent" || bulkRuleType === "cost_markup_percent" ? (
              <PercentInput
                value={bulkValue}
                onChange={setBulkValue}
                aria-label="Nilai persen massal"
                className="h-8 w-24 text-[11px]"
              />
            ) : bulkRuleType !== "normal" ? (
              <MoneyInput
                value={bulkValue}
                onChange={setBulkValue}
                aria-label="Nilai nominal massal"
                className="h-8 w-28 text-[11px]"
              />
            ) : null}
            <button
              type="button"
              disabled={bulkBusy || selectedIds.length === 0}
              onClick={() => void applyBulk("products")}
              className="inline-flex h-8 items-center rounded-md border border-border bg-background px-2.5 text-[11px] font-medium hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
            >
              {bulkBusy ? "Menerapkan…" : `Terapkan ke ${selectedIds.length} dicentang`}
            </button>
            {selectedCategoryIds.length > 0 ? (
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => setConfirmingBulkCategory(true)}
                className="inline-flex h-8 items-center rounded-md bg-primary px-3 text-[11px] font-medium text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Terapkan ke semua di {selectedCategoryIds.length} kategori
              </button>
            ) : null}
          </div>
        </div>

        <ConfirmDialog
          open={confirmingBulkCategory}
          title={`Terapkan ke semua produk di ${selectedCategoryIds.length} kategori terpilih?`}
          description={
            bulkRuleType === "normal"
              ? `Semua produk aktif pada kategori yang dipilih akan dikembalikan ke harga normal di kelompok "${group.name}".`
              : bulkRuleType === "percent"
                ? `Semua produk aktif pada kategori yang dipilih akan diberi diskon ${bulkValue || "0"}% di kelompok "${group.name}".`
                : bulkRuleType === "cost_markup_percent"
                  ? `Semua produk aktif pada kategori yang dipilih akan dinaikkan ${bulkValue || "0"}% dari harga beli di kelompok "${group.name}".`
                  : bulkRuleType === "cost_markup_fixed"
                    ? `Semua produk aktif pada kategori yang dipilih akan dinaikkan Rp ${Number(bulkValue || 0).toLocaleString("id-ID")} dari harga beli di kelompok "${group.name}".`
                    : `Semua produk aktif pada kategori yang dipilih akan disetel ke harga tetap Rp ${Number(bulkValue || 0).toLocaleString("id-ID")} di kelompok "${group.name}".`
          }
          confirmLabel="Ya, terapkan ke semua"
          busy={bulkBusy}
          onConfirm={() => void applyBulk("categories")}
          onCancel={() => setConfirmingBulkCategory(false)}
        />
      </div>

      <div className="overflow-x-auto">
        <table className="data-table">
          <thead>
            <tr>
              <th className="w-10 text-center">
                <input
                  type="checkbox"
                  checked={allOnPageSelected}
                  onChange={toggleAllOnPage}
                  aria-label="Pilih semua produk di halaman ini"
                  className="size-3.5 rounded border-input accent-primary align-middle"
                />
              </th>
              <th>Produk</th>
              <th className="text-right">Harga normal</th>
              <th>Aturan</th>
              <th className="text-right">Nilai</th>
              <th className="text-right">Harga grup</th>
              <th className="w-16" />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const edit = editing[row.id];
              const ruleType = edit?.ruleType ?? row.ruleType;
              const value = edit?.value ?? row.ruleValue;
              const groupPrice = preview.get(row.id) ?? row.groupPrice;
              const dirty = Boolean(edit) && (edit.ruleType !== row.ruleType || edit.value !== row.ruleValue);
              const isChecked = selectedSet.has(row.id);
              return (
                <tr key={row.id} className={isChecked ? "bg-primary/[0.04]" : undefined}>
                  <td className="text-center">
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() => toggleRow(row.id)}
                      aria-label={`Pilih ${row.name}`}
                      className="size-3.5 rounded border-input accent-primary align-middle"
                    />
                  </td>
                  <td>
                    <p className="text-[12px] font-medium">{row.name}</p>
                    <p className="num text-xs text-muted-foreground">
                      {row.sku}
                      {row.categoryName ? ` · ${row.categoryName}` : ""}
                      {row.costPrice != null ? ` · Beli ${formatIDR(row.costPrice)}` : ""}
                    </p>
                  </td>
                  <td className="num text-right text-[12px]">{formatIDR(row.salePrice)}</td>
                  <td>
                    <NativeSelect
                      value={ruleType}
                      onChange={(event) =>
                        setRow(row.id, event.target.value as GroupPriceRuleType, value)
                      }
                      className="h-8 rounded border border-input bg-background px-1.5 text-[11px]"
                      aria-label={`Aturan harga ${row.name}`}
                    >
                      <option value="normal">Normal</option>
                      <option value="percent">Diskon %</option>
                      <option value="fixed">Harga tetap</option>
                      <option value="cost_markup_percent">Naik % dr beli</option>
                      <option value="cost_markup_fixed">Naik Rp dr beli</option>
                    </NativeSelect>
                  </td>
                  <td className="text-right">
                    {ruleType === "normal" ? (
                      <span className="num text-[11px] text-muted-foreground">—</span>
                    ) : ruleType === "percent" || ruleType === "cost_markup_percent" ? (
                      /* Validasi 3 (F-02): nilai aturan sadar-mode —
                         persen memakai PercentInput, harga tetap/markup Rp
                         MoneyInput (pola feeValue A-28 T4). Preview &
                         simpan mem-parse string kanonis yang sama. */
                      <PercentInput
                        value={value}
                        onChange={(next) => setRow(row.id, ruleType, next)}
                        className="h-8 w-24 text-[11px]"
                        aria-label={`Nilai ${row.name}`}
                      />
                    ) : (
                      <MoneyInput
                        value={value}
                        onChange={(next) => setRow(row.id, ruleType, next)}
                        className="h-8 w-24 text-[11px]"
                        aria-label={`Nilai ${row.name}`}
                      />
                    )}
                  </td>
                  <td className="num text-right text-[12px] font-semibold">
                    {ruleType === "normal" ? formatIDR(row.salePrice) : formatIDR(groupPrice)}
                  </td>
                  <td className="text-right">
                    {dirty ? (
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                        <span aria-hidden className="size-1.5 rounded-full bg-tone-amber" />
                        Berubah
                      </span>
                    ) : null}
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-6 text-center text-[11px] text-muted-foreground">
                  Tidak ada produk ditemukan.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      <Pagination
        page={page}
        pageSize={pageSize}
        total={total}
        basePath="/app/pengaturan"
        params={{
          tab: "grup",
          group: group.id,
          q,
          ...(selectedCategoryIds.length > 0 ? { category: selectedCategoryIds.join(",") } : {}),
        }}
      />
    </div>
  );
}
