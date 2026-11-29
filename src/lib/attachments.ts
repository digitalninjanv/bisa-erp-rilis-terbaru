import type { Permission } from "@/lib/permissions";

/**
 * Jenis dokumen yang boleh memiliki lampiran bukti. Daftar ini adalah
 * sumber tunggal untuk validasi API, tipe komponen klien, dan pemetaan
 * izin — dokumen gudang tidak boleh memakai izin tulis akuntansi dan
 * sebaliknya (least privilege).
 */
export const ATTACHMENT_ENTITY_TYPES = [
  "journal_entry",
  "expense",
  "stock_receipt",
  "supplier_return",
  "stock_document",
] as const;

export type AttachmentEntityType = (typeof ATTACHMENT_ENTITY_TYPES)[number];

export const WAREHOUSE_ATTACHMENT_ENTITY_TYPES = [
  "stock_receipt",
  "supplier_return",
  "stock_document",
] as const satisfies readonly AttachmentEntityType[];

export function isAttachmentEntityType(value: string): value is AttachmentEntityType {
  return (ATTACHMENT_ENTITY_TYPES as readonly string[]).includes(value);
}

export function isWarehouseAttachmentEntityType(value: string): boolean {
  return (WAREHOUSE_ATTACHMENT_ENTITY_TYPES as readonly string[]).includes(value);
}

export type AttachmentPermissions = {
  view: Permission;
  /** Izin minimum untuk mengunggah lampiran. */
  write: Permission;
  /** Izin untuk menghapus lampiran milik pengguna lain. */
  manage: Permission;
};

/**
 * Izin per jenis entitas. Jurnal & beban mempertahankan perilaku lama
 * (lihat akuntansi.view / accounting.post / accounting.manage); dokumen
 * gudang memakai izin gudang sehingga staf gudang tidak memerlukan izin
 * akuntansi dan pemegang izin akuntansi tidak bisa menulis lampiran stok.
 */
export function attachmentPermissionsFor(entityType: string): AttachmentPermissions {
  if (isWarehouseAttachmentEntityType(entityType)) {
    return {
      view: "inventory.view",
      write: "inventory.manage",
      manage: "inventory.manage",
    };
  }
  return {
    view: "accounting.view",
    write: "accounting.post",
    manage: "accounting.manage",
  };
}
