import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ErpDataTable } from "@/components/blocks/data-table";
import { ErpFieldWrapper } from "@/components/blocks/form/erp-form";
import { fieldClass, labelClass } from "@/components/blocks/field-classes";
import { NativeSelect } from "@/components/ui/native-select";

describe("UI Design System & Framework Primitives (Anti-AI-Slop)", () => {
  it("enforces readable typography floor in shared field-classes", () => {
    expect(labelClass).not.toMatch(/text-\[(?:9|10)px\]/);
    expect(fieldClass).toContain("text-[13px]");
  });

  it("renders NativeSelect and ErpFieldWrapper with inline Zod error", () => {
    const html = renderToStaticMarkup(
      createElement(
        ErpFieldWrapper,
        { label: "Model Gemini", required: true, errors: ["Wajib diisi"] },
        createElement(
          NativeSelect,
          { defaultValue: "gemini-2.5-flash" },
          createElement("option", { value: "gemini-2.5-flash" }, "Gemini 2.5 Flash"),
        ),
      ),
    );
    expect(html).toContain("Model Gemini");
    expect(html).toContain("Wajib diisi");
    expect(html).toContain('role="alert"');
    expect(html).toContain("data-slot=\"native-select\"");
  });

  it("renders ErpDataTable backed by TanStack Table", () => {
    const html = renderToStaticMarkup(
      createElement(ErpDataTable<{ id: string; name: string }>, {
        data: [{ id: "1", name: "Indomie Goreng" }],
        columns: [{ accessorKey: "name", header: "Nama Produk" }],
        searchPlaceholder: "Cari produk...",
      }),
    );
    expect(html).toContain("Indomie Goreng");
    expect(html).toContain("Cari produk...");
  });

  it("ensures new centralized UI/AI components avoid 9px/10px micro-slop", () => {
    const files = [
      "src/components/blocks/data-table/erp-data-table.tsx",
      "src/components/blocks/form/erp-form.tsx",
      "src/components/ui/native-select.tsx",
      "src/components/pengaturan/forms/ai-settings.tsx",
      "src/components/analisa/analisa-ai-panel.tsx",
      "src/components/ai/ai-intake-dialog.tsx",
      "src/components/ai/ai-intake-preview.tsx",
    ];
    for (const rel of files) {
      const src = readFileSync(resolve(process.cwd(), rel), "utf8");
      expect(src).not.toMatch(/text-\[(?:9|10)px\]/);
    }
  });

  it("enforces anti-AI-slop & native primitive ratchets across src/", () => {
    function walkTsx(dir: string): string[] {
      const out: string[] = [];
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) out.push(...walkTsx(full));
        else if (entry.name.endsWith(".tsx")) out.push(full);
      }
      return out;
    }

    const blockFiles = walkTsx(resolve(process.cwd(), "src/components/blocks"));
    for (const file of blockFiles) {
      const src = readFileSync(file, "utf8");
      expect(src, `Found 9/10px micro-slop in ${file}`).not.toMatch(/text-\[(?:9|10)px\]/);
    }

    const allFiles = walkTsx(resolve(process.cwd(), "src"));
    let rawTables = 0;
    let rawSelects = 0;
    let screenMicroText = 0;
    for (const file of allFiles) {
      const src = readFileSync(file, "utf8");
      rawTables += (src.match(/<table\b/g) ?? []).length;
      if (!file.includes("/ui/")) {
        rawSelects += (src.match(/<select\b/g) ?? []).length;
      }
      if (
        !file.includes("cetak") &&
        !file.includes("print") &&
        !file.includes("receipt-print") &&
        !file.includes("report-document") &&
        !file.includes("/ui/")
      ) {
        screenMicroText += (src.match(/text-\[(?:9|10)px\]/g) ?? []).length;
      }
    }

    expect(rawTables).toBeLessThanOrEqual(143);
    expect(rawSelects).toBe(0);
    expect(screenMicroText).toBe(0);
  });
});
