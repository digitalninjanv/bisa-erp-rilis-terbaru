import { beforeEach, describe, expect, it, vi } from "vitest";

// F-30 (Batch 1 Gudang): uji route ekspor tanpa DB. Pembacaan domain
// dimock per halaman keyset; yang diuji adalah parsing filter,
// pemetaan kolom, gerbang biaya, dan streaming CSV.

const mocks = vi.hoisted(() => ({
  session: { permissions: ["inventory.view"] as string[] },
  movementPage: vi.fn(),
  purchaseOrderPage: vi.fn(),
  receiptPage: vi.fn(),
  stockCardPage: vi.fn(),
  getProduct: vi.fn(),
  listWarehouses: vi.fn(),
  pickDefaultWarehouseId: vi.fn(),
}));

vi.mock("@/lib/session", () => ({
  requirePermissionInModule: async () => ({
    company: { id: "company-1", name: "Uji Batch 1" },
    user: { id: "user-1" },
    permissions: mocks.session.permissions,
  }),
}));

vi.mock("@/db/tenant", () => ({
  withCompanyReadOnly: async (
    _companyId: string,
    fn: (tx: unknown) => Promise<unknown>,
  ) => fn({}),
}));

vi.mock("@/server/reports", () => ({
  listMovementExportPage: mocks.movementPage,
  listPurchaseOrderExportPage: mocks.purchaseOrderPage,
  listReceiptExportPage: mocks.receiptPage,
  listStockCardExportPage: mocks.stockCardPage,
}));

vi.mock("@/server/catalog", () => ({
  getProduct: mocks.getProduct,
  listWarehouses: mocks.listWarehouses,
  pickDefaultWarehouseId: mocks.pickDefaultWarehouseId,
}));

vi.mock("@/server/purchasing", () => ({
  PURCHASE_ORDER_STATUS_LABELS: {
    draft: "Draft",
    sent: "Terkirim",
    partial: "Diterima sebagian",
    received: "Diterima penuh",
    cancelled: "Dibatalkan",
  },
}));

vi.mock("@/server/inventory", () => ({
  RECEIPT_SOURCE_LABELS: {
    purchase: "Pembelian",
    opening: "Stok awal",
    bonus: "Bonus",
    customer_return: "Retur pelanggan",
    other: "Lainnya",
  },
}));

// SEC-09: setiap ekspor menulis audit; unit test route tidak memakai DB.
vi.mock("@/server/audit-export", () => ({
  auditDataExport: async () => undefined,
}));

import { GET as movementsRoute } from "@/app/api/export/movements/route";
import { GET as purchaseOrdersRoute } from "@/app/api/export/purchase-orders/route";
import { GET as receiptsRoute } from "@/app/api/export/receipts/route";
import { GET as stockCardRoute } from "@/app/api/export/stock-card/route";

const movementRow = {
  id: "m1",
  createdAt: new Date("2026-01-02T10:00:00Z"),
  date: "2026-01-02",
  productName: "Beras Uji",
  sku: "BRS-1",
  warehouseName: "Gudang Uji",
  movementType: "purchase",
  qty: "10.0000",
  unitCost: "5000.0000",
  referenceNumber: "RCV-1",
  reason: null,
};

const purchaseOrderRow = {
  id: "po1",
  createdAt: new Date("2026-01-03T10:00:00Z"),
  number: "PO-1",
  date: "2026-01-03",
  expectedDate: "2026-01-10",
  status: "sent",
  total: "50000.0000",
  supplierName: "PT Pemasok Uji",
  orderedQty: "10.0000",
  receivedQty: "0.0000",
};

const receiptRow = {
  id: "r1",
  createdAt: new Date("2026-01-04T10:00:00Z"),
  number: "RCV-1",
  date: "2026-01-04",
  supplierInvoiceNumber: "INV-1",
  supplierName: "PT Pemasok Uji",
  warehouseName: "Gudang Uji",
  source: "purchase",
  status: "posted",
  total: "50000.0000",
  paidAmount: "0.0000",
  paymentStatus: "unpaid",
};

beforeEach(() => {
  mocks.session.permissions = ["inventory.view"];
  mocks.movementPage.mockReset();
  mocks.purchaseOrderPage.mockReset();
  mocks.receiptPage.mockReset();
  mocks.stockCardPage.mockReset();
  mocks.getProduct.mockReset();
  mocks.listWarehouses.mockReset();
  mocks.pickDefaultWarehouseId.mockReset();
});

describe("route ekspor gudang", () => {
  it("movements: filter halaman diteruskan, kolom HPP mengikuti inventory.cost", async () => {
    mocks.movementPage.mockResolvedValue({ rows: [movementRow], nextCursor: null });

    const response = await movementsRoute(
      new Request(
        "http://localhost/api/export/movements?warehouse=w1&type=purchase&q=beras&from=2026-01-01&to=2026-01-31",
      ),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/csv");
    const withoutCost = await response.text();
    expect(withoutCost).toContain("Tanggal,Waktu,Produk,SKU,Gudang,Jenis,Qty,Referensi,Alasan");
    expect(withoutCost).not.toContain("HPP");
    expect(withoutCost).toContain("Beras Uji");
    expect(withoutCost).toContain(",10,RCV-1");
    expect(mocks.movementPage).toHaveBeenCalledWith(
      {},
      {
        companyId: "company-1",
        warehouseId: "w1",
        type: "purchase",
        q: "beras",
        from: "2026-01-01",
        to: "2026-01-31",
      },
      null,
      500,
    );

    mocks.session.permissions = ["inventory.view", "inventory.cost"];
    const withCost = await (
      await movementsRoute(new Request("http://localhost/api/export/movements"))
    ).text();
    expect(withCost).toContain("HPP");
    expect(withCost).toContain("5000.00");
  });

  it("purchase-orders: status, supplier, tanggal, dan q diteruskan; total hanya untuk inventory.cost", async () => {
    mocks.purchaseOrderPage.mockResolvedValue({ rows: [purchaseOrderRow], nextCursor: null });
    const response = await purchaseOrdersRoute(
      new Request(
        "http://localhost/api/export/purchase-orders?q=po&status=sent&supplier=s1&from=bukan-tanggal&to=2026-01-31",
      ),
    );
    const csv = await response.text();
    expect(csv).toContain("Tanggal,Nomor,Pemasok,Status,Perkiraan tiba,Qty dipesan,Qty diterima");
    expect(csv).not.toContain("Total");
    expect(csv).toContain("Terkirim");
    expect(mocks.purchaseOrderPage).toHaveBeenCalledWith(
      {},
      {
        companyId: "company-1",
        q: "po",
        status: "sent",
        supplierId: "s1",
        from: undefined,
        to: "2026-01-31",
      },
      null,
      500,
    );

    mocks.session.permissions = ["inventory.view", "inventory.cost"];
    const withCost = await (
      await purchaseOrdersRoute(new Request("http://localhost/api/export/purchase-orders"))
    ).text();
    expect(withCost).toContain("Total");
    expect(withCost).toContain("50000.00");
  });

  it("receipts: supplier/status/sumber diteruskan dan total mengikuti izin biaya", async () => {
    mocks.receiptPage.mockResolvedValue({ rows: [receiptRow], nextCursor: null });
    const response = await receiptsRoute(
      new Request(
        "http://localhost/api/export/receipts?q=rcv&supplier=s1&status=posted&source=purchase&from=2026-01-01&to=2026-01-31",
      ),
    );
    const csv = await response.text();
    expect(csv).toContain("Pembelian");
    expect(csv).toContain("Terposting");
    expect(csv).not.toContain("Total,Dibayar");
    expect(mocks.receiptPage).toHaveBeenCalledWith(
      {},
      {
        companyId: "company-1",
        q: "rcv",
        supplierId: "s1",
        warehouseId: undefined,
        status: "posted",
        source: "purchase",
        from: "2026-01-01",
        to: "2026-01-31",
      },
      null,
      500,
    );

    mocks.session.permissions = ["inventory.view", "inventory.cost"];
    const withCost = await (
      await receiptsRoute(new Request("http://localhost/api/export/receipts"))
    ).text();
    expect(withCost).toContain("Total,Dibayar");
    expect(withCost).toContain("50000.00");
  });

  it("stock-card: produk wajib, saldo berjalan dihitung, dan biaya disembunyikan", async () => {
    const missing = await stockCardRoute(
      new Request("http://localhost/api/export/stock-card"),
    );
    expect(missing.status).toBe(400);

    mocks.getProduct.mockResolvedValue({
      id: "01900000-0000-7000-8000-0000000000aa",
      sku: "SKU-1",
      name: "Produk Uji",
    });
    mocks.listWarehouses.mockResolvedValue([
      { id: "w1", code: "WH1", name: "Gudang Uji", isDefault: true },
    ]);
    mocks.pickDefaultWarehouseId.mockReturnValue("w1");
    mocks.stockCardPage.mockResolvedValue({
      rows: [
        {
          id: "sm1",
          date: "2026-01-02",
          createdAt: new Date("2026-01-02T10:00:00Z"),
          movementType: "purchase",
          qty: "5.0000",
          unitCost: "1000.0000",
          referenceNumber: "RCV-1",
          reason: null,
        },
        {
          id: "sm2",
          date: "2026-01-03",
          createdAt: new Date("2026-01-03T10:00:00Z"),
          movementType: "sale",
          qty: "-2.0000",
          unitCost: "1000.0000",
          referenceNumber: "INV-1",
          reason: null,
        },
      ],
      openingBalance: "3.0000",
      nextCursor: null,
    });

    const response = await stockCardRoute(
      new Request(
        "http://localhost/api/export/stock-card?product=01900000-0000-7000-8000-0000000000aa&warehouse=w1&from=2026-01-01&to=2026-01-31",
      ),
    );
    const csv = await response.text();
    expect(csv).toContain("Saldo awal,,,,,,,3");
    expect(csv).toContain(",5,,8");
    expect(csv).toContain(",2,6");
    expect(csv).not.toContain("HPP");
    expect(mocks.stockCardPage).toHaveBeenCalledWith(
      {},
      "company-1",
      "01900000-0000-7000-8000-0000000000aa",
      { warehouseId: "w1", from: "2026-01-01", to: "2026-01-31" },
      null,
      500,
    );

    mocks.session.permissions = ["inventory.view", "inventory.cost"];
    const withCost = await (
      await stockCardRoute(
        new Request("http://localhost/api/export/stock-card?product=01900000-0000-7000-8000-0000000000aa&warehouse=w1"),
      )
    ).text();
    expect(withCost).toContain("HPP");
    expect(withCost).toContain("1000.00");
  });
});
