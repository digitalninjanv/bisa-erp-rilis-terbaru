import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TableScroll } from "@/components/blocks/table-scroll";
import {
  isFormDirty,
  snapshotFormValues,
} from "@/components/blocks/use-unsaved-changes-guard";
import {
  initialModalFocusTarget,
  Modal,
} from "@/components/blocks/modal";
import { FilteredEmptyState } from "@/components/blocks/empty-state";
import { StatusBadge } from "@/components/blocks/status-badge";
import { Field } from "@/components/blocks/field";
import { ReceiptPrimaryAction } from "@/components/gudang/receipt-primary-action";
import { MoneyInput } from "@/components/money-input";
import { QtyInput } from "@/components/qty-input";
import { PercentInput } from "@/components/percent-input";
import { DateField } from "@/components/date-field";

const SRC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "src");
const read = (rel: string) => readFileSync(path.join(SRC_DIR, rel), "utf8");

describe("UX-03 — TableScroll fokusabel", () => {
  it("merender region gulir dengan tabIndex, role, dan aria-label", () => {
    const html = renderToStaticMarkup(
      // eslint-disable-next-line react/no-children-prop
      createElement(TableScroll, {
        label: "Tabel pesanan pembelian",
        children: createElement("table", null, createElement("tbody")),
      }),
    );
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('role="region"');
    expect(html).toContain('aria-label="Tabel pesanan pembelian"');
    expect(html).toContain("overflow-x-auto");
  });
});

describe("UX-02 — baseline draf menyeluruh", () => {
  it("menganggap semua field berubah sebagai kotor", () => {
    const baseline = snapshotFormValues({ supplierId: "a", date: "2026-11-30", lines: [] });
    expect(isFormDirty(baseline, { supplierId: "b", date: "2026-11-30", lines: [] })).toBe(true);
    expect(isFormDirty(baseline, { supplierId: "a", date: "2026-11-30", lines: [] })).toBe(false);
  });

  it("form dokumen utama memakai guard", () => {
    for (const rel of [
      "components/gudang/receipt-form.tsx",
      "components/gudang/purchase-order-form.tsx",
      "components/gudang/transfer-form.tsx",
      "components/gudang/adjustment-form.tsx",
      "components/gudang/supplier-return-form.tsx",
    ]) {
      expect(read(rel), `${rel} harus memasang UnsavedChangesGuard`).toContain(
        "UnsavedChangesGuard",
      );
    }
  });
});

describe("UX-01/UX-09 — pencarian pihak & produk", () => {
  it("ProductPicker memakai semantik combobox + live region", () => {
    const source = read("components/gudang/product-picker.tsx");
    expect(source).toContain('role="combobox"');
    expect(source).toContain("aria-expanded");
    expect(source).toContain("aria-controls");
    expect(source).toContain("aria-activedescendant");
    expect(source).toContain('role="listbox"');
    expect(source).toContain('aria-live="polite"');
  });

  it("PR/reservasi tidak lagi memuat seluruh produk ke select", () => {
    for (const rel of [
      "components/gudang/purchase-request-panel.tsx",
      "components/gudang/reservation-panel.tsx",
    ]) {
      const source = read(rel);
      expect(source).toContain("ProductPicker");
      expect(source).not.toMatch(/products\.map\(\(product\)/);
    }
  });

  it("jurnal/penerimaan/PO/filter memakai PartyCombobox", () => {
    expect(read("components/akuntansi/journal-entry-form.tsx")).toContain("PartyCombobox");
    expect(read("components/gudang/receipt-form.tsx")).toContain("PartyCombobox");
    expect(read("components/gudang/purchase-order-form.tsx")).toContain("PartyCombobox");
    expect(read("app/app/gudang/pembelian/page.tsx")).toContain("PartyCombobox");
  });
});

describe("UX-07/UX-10 — target sentuh & gate prasyarat", () => {
  it("aksi modal & form utama memakai 44px di ponsel", () => {
    expect(read("components/blocks/modal.tsx")).toContain("h-11");
    expect(read("components/gudang/receipt-form.tsx")).toContain("lg:h-9");
    expect(read("components/gudang/purchase-order-form.tsx")).toContain("lg:h-9");
    expect(read("components/akuntansi/payment-form.tsx")).toContain("lg:h-9");
  });

  it("penerimaan menampilkan gate pemasok/akun sebelum submit", () => {
    const source = read("components/gudang/receipt-form.tsx");
    const parts = read("components/gudang/receipt-form-parts.tsx");
    expect(source).toContain("ReceiptPrerequisites");
    expect(source).toContain("prerequisiteMissing");
    expect(parts).toContain("Tambah pemasok");
    expect(parts).toContain("Atur akun pembayaran");
  });
});

describe("UX-04 — teks hint form minimal 11px", () => {
  it("hint penerimaan dan komponen lanjutannya tidak lagi 10px", () => {
    expect(read("components/gudang/receipt-form.tsx")).not.toContain("text-[10px]");
    expect(read("components/gudang/receipt-form-parts.tsx")).not.toContain(
      "text-[10px] leading-4",
    );
  });
});

describe("UX-15 — Modal tidak lagi autofocus default", () => {
  const focusTarget = {} as HTMLElement;
  const panel = {
    querySelectorAll: () => [focusTarget],
  } as unknown as Pick<HTMLElement, "querySelectorAll">;

  it("modal biasa tidak memilih input pertama; form pindai memilihnya", () => {
    expect(initialModalFocusTarget(panel, false)).toBeNull();
    expect(initialModalFocusTarget(panel, true)).toBe(focusTarget);
  });

  it("Modal memakai opt-in autoFocusFirst=false dan fokus ke panel", () => {
    const source = read("components/blocks/modal.tsx");
    expect(source).toContain("autoFocusFirst = false");
    expect(source).toContain("initialModalFocusTarget(panel, autoFocusFirst)");
    expect(source).toContain("(target ?? panel).focus()");
    expect(source).toContain("tabIndex={-1}");
  });

  it("ConfirmDialog tetap memfokuskan alasan/batal sesuai bahaya aksi", () => {
    const source = read("components/blocks/confirm-dialog.tsx");
    expect(source).toContain("if (reason) inputRef.current?.focus()");
    expect(source).toContain("else if (danger) cancelRef.current?.focus()");
    expect(source).not.toContain("initialModalFocusTarget");
  });

  it("Modal merender panel dialog tanpa memaksa fokus pada input anak", () => {
    const html = renderToStaticMarkup(
      // eslint-disable-next-line react/no-children-prop
      createElement(Modal, {
        title: "Form biasa",
        busy: false,
        onClose: () => undefined,
        children: createElement("input", { name: "nama" }),
      }),
    );
    expect(html).toContain('role="dialog"');
    expect(html).toContain('tabindex="-1"');
    expect(html).not.toContain("autofocus");
  });
});

describe("UX-18 — empty state membedakan data kosong dan filter", () => {
  it("tanpa filter memakai pesan belum ada data", () => {
    const html = renderToStaticMarkup(
      createElement(FilteredEmptyState, {
        hasFilters: false,
        resetHref: "/app/gudang/pembelian",
        emptyTitle: "Belum ada pesanan pembelian",
        emptyDescription: "PO yang dibuat akan tampil di sini.",
      }),
    );
    expect(html).toContain("Belum ada pesanan pembelian");
    expect(html).not.toContain("Atur ulang filter");
  });

  it("dengan filter menampilkan reset ke daftar penuh", () => {
    const html = renderToStaticMarkup(
      createElement(FilteredEmptyState, {
        hasFilters: true,
        resetHref: "/app/gudang/pembelian",
        emptyTitle: "Belum ada pesanan pembelian",
        filteredTitle: "Tidak ada PO yang cocok",
      }),
    );
    expect(html).toContain("Tidak ada PO yang cocok");
    expect(html).toContain("Atur ulang filter");
    expect(html).toContain('href="/app/gudang/pembelian"');
  });

  it("daftar PO, riwayat penerimaan, dan riwayat jurnal memakai komponen bersama", () => {
    for (const rel of [
      "app/app/gudang/pembelian/page.tsx",
      "app/app/gudang/penerimaan/riwayat/page.tsx",
      "app/app/akuntansi/(akuntansi)/jurnal/riwayat/page.tsx",
    ]) {
      expect(read(rel), `${rel} harus memakai FilteredEmptyState`).toContain(
        "FilteredEmptyState",
      );
    }
  });
});

describe("UX-20 — aksi primer detail penerimaan", () => {
  it("penerimaan terposting berjurnal: Lihat jurnal menjadi primer", () => {
    const html = renderToStaticMarkup(
      createElement(ReceiptPrimaryAction, { status: "posted", journalId: "j-1" }),
    );
    expect(html).toContain("Lihat jurnal");
    expect(html).toContain('href="/app/akuntansi/jurnal/j-1"');
    expect(html).toContain("bg-primary");
  });

  it("penerimaan batal mengarahkan ke penerimaan baru", () => {
    const html = renderToStaticMarkup(
      createElement(ReceiptPrimaryAction, { status: "void", journalId: null }),
    );
    expect(html).toContain("Buat penerimaan baru");
    expect(html).toContain('href="/app/gudang/penerimaan"');
  });

  it("Cetak GRN menjadi aksi sekunder di halaman detail", () => {
    const source = read("app/app/gudang/penerimaan/[id]/page.tsx");
    expect(source).toContain("<ReceiptPrimaryAction");
    const printStart = source.indexOf("/cetak`}");
    const printEnd = source.indexOf("Cetak GRN", printStart);
    const printBlock = source.slice(printStart, printEnd);
    expect(printBlock).toContain("border border-border");
    expect(printBlock).not.toContain("bg-primary");
  });
});

describe("UX-21 — StatusBadge menampung status lokal", () => {
  it("merender label dan nada resmi status retur penerimaan", () => {
    const cases = [
      ["return_full", "Diretur penuh", "bg-tone-red-soft"],
      ["return_partial", "Diretur sebagian", "bg-tone-amber-soft"],
      ["return_draft", "Draf retur", "bg-primary/10"],
    ] as const;
    for (const [status, label, tone] of cases) {
      const html = renderToStaticMarkup(createElement(StatusBadge, { status }));
      expect(html).toContain(label);
      expect(html).toContain(tone);
    }
  });

  it("merender status saldo awal dan jatuh tempo piutang POS", () => {
    const opening = renderToStaticMarkup(
      createElement(StatusBadge, { status: "opening_balance" }),
    );
    expect(opening).toContain("Saldo awal");
    expect(opening).toContain("bg-muted");

    const overdue = renderToStaticMarkup(
      createElement(StatusBadge, {
        status: "overdue",
        label: "31/12/2026 · 3 hari lewat",
        className: "num normal-case",
      }),
    );
    expect(overdue).toContain("3 hari lewat");
    expect(overdue).toContain("bg-tone-red-soft");
  });

  it("riwayat penerimaan dan piutang POS tidak lagi menggambar pil lokal", () => {
    const receipt = read("app/app/gudang/penerimaan/riwayat/page.tsx");
    expect(receipt).toContain('status="return_full"');
    expect(receipt).not.toContain("rounded bg-muted px-1.5 py-0.5 text-[10px]");

    const receivables = read("app/app/pos/piutang/page.tsx");
    expect(receivables).toContain('status="opening_balance"');
    expect(receivables).toContain('overdue ? "overdue" : "due_soon"');
    expect(receivables).not.toContain("saldo awal\n");
  });
});

describe("UX-22 — Field meneruskan atribut ARIA ke input internal", () => {
  const controls = [
    ["MoneyInput", createElement(MoneyInput, { value: "", onChange: () => undefined })],
    ["QtyInput", createElement(QtyInput, { value: "", onChange: () => undefined })],
    ["PercentInput", createElement(PercentInput, { value: "", onChange: () => undefined })],
    ["DateField", createElement(DateField, { value: "", onChange: () => undefined })],
  ] as const;

  for (const [name, control] of controls) {
    it(`${name} menerima aria-describedby, aria-invalid, dan aria-required dari Field`, () => {
      const html = renderToStaticMarkup(
        // eslint-disable-next-line react/no-children-prop
        createElement(Field, {
          label: `Kontrol ${name}`,
          hint: "Petunjuk field",
          error: "Nilai tidak valid",
          required: true,
          children: control,
        }),
      );
      expect(html).toContain('aria-invalid="true"');
      expect(html).toContain('aria-required="true"');
      const described = html.match(/aria-describedby="([^"]+)"/)?.[1];
      expect(described, `${name} harus punya aria-describedby`).toBeTruthy();
      for (const id of described!.split(" ")) {
        expect(html).toContain(`id="${id}"`);
      }
      expect(html).toContain("Petunjuk field");
      expect(html).toContain("Nilai tidak valid");
    });
  }
});

