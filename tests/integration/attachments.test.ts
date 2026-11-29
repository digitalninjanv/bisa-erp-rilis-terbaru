import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminDb, adminSql } from "@/db/admin";
import {
  journalEntries,
  stockDocuments,
  stockReceipts,
  supplierReturns,
  suppliers,
  warehouses,
} from "@/db/schema";
import { withCompany } from "@/db/tenant";
import {
  deleteAttachment,
  getAttachment,
  listAttachments,
  saveAttachment,
} from "@/server/attachments";
import { wipeCompanyFixture } from "../helpers/wipe-company";

const ORG = "01900000-0000-7000-8000-00000000d601";
const OTHER_ORG = "01900000-0000-7000-8000-00000000d602";
const USER = "01900000-0000-7000-8000-00000000d611";
const OTHER = "01900000-0000-7000-8000-00000000d612";
const ENTRY = "01900000-0000-7000-8000-00000000d621";
const WAREHOUSE = "01900000-0000-7000-8000-00000000d631";
const SUPPLIER = "01900000-0000-7000-8000-00000000d632";
const RECEIPT = "01900000-0000-7000-8000-00000000d633";
const RETURN = "01900000-0000-7000-8000-00000000d634";
const DOCUMENT = "01900000-0000-7000-8000-00000000d635";
const OTHER_WAREHOUSE = "01900000-0000-7000-8000-00000000d641";
const OTHER_SUPPLIER = "01900000-0000-7000-8000-00000000d642";
const OTHER_RECEIPT = "01900000-0000-7000-8000-00000000d643";
const OTHER_RETURN = "01900000-0000-7000-8000-00000000d644";
const OTHER_DOCUMENT = "01900000-0000-7000-8000-00000000d645";
const BASE64 = Buffer.from("bukti transfer uji").toString("base64");

const WAREHOUSE_ENTITIES = [
  { entityType: "stock_receipt", entityId: RECEIPT, label: "penerimaan" },
  { entityType: "supplier_return", entityId: RETURN, label: "retur pembelian" },
  { entityType: "stock_document", entityId: DOCUMENT, label: "dokumen stok" },
] as const;

beforeAll(async () => {
  await wipeCompanyFixture(adminSql, ORG, [USER, OTHER]);
  await wipeCompanyFixture(adminSql, OTHER_ORG);

  await adminDb.insert(warehouses).values([
    { id: WAREHOUSE, companyId: ORG, code: "GD-ATT", name: "Gudang Lampiran" },
    { id: OTHER_WAREHOUSE, companyId: OTHER_ORG, code: "GD-ATT", name: "Gudang Lain" },
  ]);
  await adminDb.insert(suppliers).values([
    { id: SUPPLIER, companyId: ORG, code: "SUP-ATT", name: "Pemasok Lampiran" },
    { id: OTHER_SUPPLIER, companyId: OTHER_ORG, code: "SUP-ATT", name: "Pemasok Lain" },
  ]);
  await adminDb.insert(journalEntries).values({
    id: ENTRY,
    companyId: ORG,
    number: "JE-ATTACH-1",
    date: "2026-11-01",
    description: "Jurnal lampiran uji",
    sourceType: "manual",
    status: "draft",
    createdBy: USER,
  });
  await adminDb.insert(stockReceipts).values([
    {
      id: RECEIPT,
      companyId: ORG,
      warehouseId: WAREHOUSE,
      supplierId: SUPPLIER,
      number: "RCV-ATTACH-1",
      date: "2026-11-01",
      status: "posted",
      total: "100000",
    },
    {
      id: OTHER_RECEIPT,
      companyId: OTHER_ORG,
      warehouseId: OTHER_WAREHOUSE,
      supplierId: OTHER_SUPPLIER,
      number: "RCV-ATTACH-OTHER",
      date: "2026-11-01",
      status: "posted",
      total: "100000",
    },
  ]);
  await adminDb.insert(supplierReturns).values([
    {
      id: RETURN,
      companyId: ORG,
      number: "SRT-ATTACH-1",
      supplierId: SUPPLIER,
      warehouseId: WAREHOUSE,
      date: "2026-11-01",
      reasonCategory: "damaged",
      reasonDetail: "Kemasan penyok",
      resolutionType: "next_purchase_credit",
      status: "draft",
    },
    {
      id: OTHER_RETURN,
      companyId: OTHER_ORG,
      number: "SRT-ATTACH-OTHER",
      supplierId: OTHER_SUPPLIER,
      warehouseId: OTHER_WAREHOUSE,
      date: "2026-11-01",
      reasonCategory: "damaged",
      reasonDetail: "Kemasan penyok",
      resolutionType: "next_purchase_credit",
      status: "draft",
    },
  ]);
  await adminDb.insert(stockDocuments).values([
    {
      id: DOCUMENT,
      companyId: ORG,
      type: "adjustment",
      number: "ADJ-ATTACH-1",
      date: "2026-11-01",
      warehouseId: WAREHOUSE,
      status: "posted",
    },
    {
      id: OTHER_DOCUMENT,
      companyId: OTHER_ORG,
      type: "adjustment",
      number: "ADJ-ATTACH-OTHER",
      date: "2026-11-01",
      warehouseId: OTHER_WAREHOUSE,
      status: "posted",
    },
  ]);
});

afterAll(async () => {
  await wipeCompanyFixture(adminSql, ORG, [USER, OTHER]);
  await wipeCompanyFixture(adminSql, OTHER_ORG);
});

describe("lampiran bukti dokumen", () => {
  it("menyimpan, membaca, dan menghapus lampiran jurnal", async () => {
    const saved = await withCompany(ORG, (tx) =>
      saveAttachment(tx, {
        companyId: ORG,
        userId: USER,
        entityType: "journal_entry",
        entityId: ENTRY,
        fileName: "transfer.pdf",
        mimeType: "application/pdf",
        contentBase64: BASE64,
      }),
    );
    expect(saved.fileName).toBe("transfer.pdf");

    const list = await withCompany(ORG, (tx) =>
      listAttachments(tx, ORG, "journal_entry", ENTRY),
    );
    expect(list.map((row) => row.id)).toContain(saved.id);

    const row = await withCompany(ORG, (tx) => getAttachment(tx, ORG, saved.id));
    expect(Buffer.from(row.contentBase64, "base64").toString()).toBe("bukti transfer uji");

    await withCompany(ORG, (tx) =>
      deleteAttachment(tx, {
        companyId: ORG,
        userId: USER,
        id: saved.id,
        canManage: false,
      }),
    );
    expect(await withCompany(ORG, (tx) => listAttachments(tx, ORG, "journal_entry", ENTRY))).toEqual([]);
  });

  for (const entity of WAREHOUSE_ENTITIES) {
    it(`menyimpan, membaca, dan menghapus lampiran ${entity.label}`, async () => {
      const saved = await withCompany(ORG, (tx) =>
        saveAttachment(tx, {
          companyId: ORG,
          userId: USER,
          entityType: entity.entityType,
          entityId: entity.entityId,
          fileName: `${entity.entityType}.pdf`,
          mimeType: "application/pdf",
          contentBase64: BASE64,
        }),
      );
      expect(saved.entityType).toBe(entity.entityType);

      const list = await withCompany(ORG, (tx) =>
        listAttachments(tx, ORG, entity.entityType, entity.entityId),
      );
      expect(list.map((row) => row.id)).toEqual([saved.id]);

      await withCompany(ORG, (tx) =>
        deleteAttachment(tx, {
          companyId: ORG,
          userId: USER,
          id: saved.id,
          canManage: true,
        }),
      );
      expect(
        await withCompany(ORG, (tx) =>
          listAttachments(tx, ORG, entity.entityType, entity.entityId),
        ),
      ).toEqual([]);
    });
  }

  it("menolak jenis berkas yang tidak diizinkan", async () => {
    await expect(
      withCompany(ORG, (tx) =>
        saveAttachment(tx, {
          companyId: ORG,
          userId: USER,
          entityType: "journal_entry",
          entityId: ENTRY,
          fileName: "script.js",
          mimeType: "text/javascript",
          contentBase64: BASE64,
        }),
      ),
    ).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("pengguna lain tanpa izin kelola tidak dapat menghapus lampiran orang lain", async () => {
    const saved = await withCompany(ORG, (tx) =>
      saveAttachment(tx, {
        companyId: ORG,
        userId: USER,
        entityType: "journal_entry",
        entityId: ENTRY,
        fileName: "foto.png",
        mimeType: "image/png",
        contentBase64: BASE64,
      }),
    );
    await expect(
      withCompany(ORG, (tx) =>
        deleteAttachment(tx, {
          companyId: ORG,
          userId: OTHER,
          id: saved.id,
          canManage: false,
        }),
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("pengguna lain tanpa izin kelola tidak dapat menghapus lampiran gudang", async () => {
    const saved = await withCompany(ORG, (tx) =>
      saveAttachment(tx, {
        companyId: ORG,
        userId: USER,
        entityType: "stock_receipt",
        entityId: RECEIPT,
        fileName: "grn.png",
        mimeType: "image/png",
        contentBase64: BASE64,
      }),
    );
    await expect(
      withCompany(ORG, (tx) =>
        deleteAttachment(tx, {
          companyId: ORG,
          userId: OTHER,
          id: saved.id,
          canManage: false,
        }),
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await withCompany(ORG, (tx) =>
      deleteAttachment(tx, {
        companyId: ORG,
        userId: USER,
        id: saved.id,
        canManage: true,
      }),
    );
  });

  it("menolak lampiran untuk jurnal perusahaan lain", async () => {
    await expect(
      withCompany(ORG, (tx) =>
        saveAttachment(tx, {
          companyId: ORG,
          userId: USER,
          entityType: "journal_entry",
          entityId: "01900000-0000-7000-8000-00000000ffff",
          fileName: "x.pdf",
          mimeType: "application/pdf",
          contentBase64: BASE64,
        }),
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  for (const entity of [
    { entityType: "stock_receipt", entityId: OTHER_RECEIPT, label: "penerimaan" },
    { entityType: "supplier_return", entityId: OTHER_RETURN, label: "retur pembelian" },
    { entityType: "stock_document", entityId: OTHER_DOCUMENT, label: "dokumen stok" },
  ] as const) {
    it(`menolak lampiran ${entity.label} milik perusahaan lain`, async () => {
      await expect(
        withCompany(ORG, (tx) =>
          saveAttachment(tx, {
            companyId: ORG,
            userId: USER,
            entityType: entity.entityType,
            entityId: entity.entityId,
            fileName: "asing.pdf",
            mimeType: "application/pdf",
            contentBase64: BASE64,
          }),
        ),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
    });
  }
});
