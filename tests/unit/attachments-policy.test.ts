import { describe, expect, it } from "vitest";
import {
  ATTACHMENT_ENTITY_TYPES,
  attachmentPermissionsFor,
  isAttachmentEntityType,
  isWarehouseAttachmentEntityType,
} from "@/lib/attachments";
import { can } from "@/lib/permissions";

describe("kebijakan lampiran dokumen", () => {
  it("mengenali seluruh jenis entitas yang didukung", () => {
    expect(ATTACHMENT_ENTITY_TYPES).toContain("stock_receipt");
    expect(ATTACHMENT_ENTITY_TYPES).toContain("supplier_return");
    expect(ATTACHMENT_ENTITY_TYPES).toContain("stock_document");
    expect(isAttachmentEntityType("stock_document")).toBe(true);
    expect(isAttachmentEntityType("sale")).toBe(false);
  });

  it("dokumen gudang memakai izin gudang, bukan akuntansi", () => {
    for (const entityType of ["stock_receipt", "supplier_return", "stock_document"]) {
      expect(isWarehouseAttachmentEntityType(entityType)).toBe(true);
      expect(attachmentPermissionsFor(entityType)).toEqual({
        view: "inventory.view",
        write: "inventory.manage",
        manage: "inventory.manage",
      });
    }
  });

  it("jurnal dan beban mempertahankan izin akuntansi lama", () => {
    for (const entityType of ["journal_entry", "expense"]) {
      expect(isWarehouseAttachmentEntityType(entityType)).toBe(false);
      expect(attachmentPermissionsFor(entityType)).toEqual({
        view: "accounting.view",
        write: "accounting.post",
        manage: "accounting.manage",
      });
    }
  });

  it("staf gudang tidak mendapat izin tulis lampiran akuntansi dan sebaliknya", () => {
    const warehouseWrite = attachmentPermissionsFor("stock_receipt").write;
    const accountingWrite = attachmentPermissionsFor("journal_entry").write;
    expect(can("warehouse", warehouseWrite)).toBe(true);
    expect(can("warehouse", accountingWrite)).toBe(false);
    expect(can("accountant", accountingWrite)).toBe(true);
    expect(can("accountant", warehouseWrite)).toBe(false);
  });
});
