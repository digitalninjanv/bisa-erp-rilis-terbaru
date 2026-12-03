import { beforeEach, describe, expect, it, vi } from "vitest";

const GROUP_ID = "11111111-1111-4111-8111-111111111111";
const CAT_ID_1 = "22222222-2222-4222-8222-222222222222";
const CAT_ID_2 = "33333333-3333-4333-8333-333333333333";
const PROD_ID_1 = "44444444-4444-4444-8444-444444444444";
const PROD_ID_2 = "55555555-5555-4555-8555-555555555555";

const mockState = {
  selectQueue: [] as unknown[][],
  insertedBatches: [] as unknown[],
  deletedCalls: 0,
  updatedCalls: 0,
  auditCalls: [] as unknown[],
  revalidatedPaths: [] as string[],
};

function makeThenableQuery(rows: unknown[]) {
  const promise = Promise.resolve(rows);
  const chain = {
    from: () => chain,
    where: () => chain,
    limit: () => promise,
    then: promise.then.bind(promise),
    catch: promise.catch.bind(promise),
  };
  return chain;
}

const mockTx = {
  select: vi.fn(() => makeThenableQuery(mockState.selectQueue.shift() ?? [])),
  insert: vi.fn(() => ({
    values: vi.fn((vals: unknown) => {
      mockState.insertedBatches.push(vals);
      return {
        onConflictDoUpdate: vi.fn(async () => undefined),
      };
    }),
  })),
  delete: vi.fn(() => ({
    where: vi.fn(async () => {
      mockState.deletedCalls += 1;
      return undefined;
    }),
  })),
  update: vi.fn(() => ({
    set: vi.fn(() => ({
      where: vi.fn(async () => {
        mockState.updatedCalls += 1;
        return undefined;
      }),
    })),
  })),
};

const sessionCtx = {
  company: { id: "comp-1" },
  user: { id: "user-1" },
  role: "OWNER",
};

vi.mock("@/lib/session", () => ({
  requireSession: vi.fn(async () => sessionCtx),
  requirePermission: vi.fn(async () => sessionCtx),
}));

vi.mock("@/db/tenant", () => ({
  withCompany: vi.fn(async (_companyId: string, fn: (tx: typeof mockTx) => Promise<unknown>) =>
    fn(mockTx),
  ),
}));

vi.mock("@/server/audit", () => ({
  writeAudit: vi.fn(async (_tx: unknown, payload: unknown) => {
    mockState.auditCalls.push(payload);
  }),
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn((path: string) => {
    mockState.revalidatedPaths.push(path);
  }),
}));

import { bulkApplyGroupPricesAction } from "@/server/actions/settings/kelompok-harga";

describe("bulkApplyGroupPricesAction", () => {
  beforeEach(() => {
    mockState.selectQueue = [];
    mockState.insertedBatches = [];
    mockState.deletedCalls = 0;
    mockState.updatedCalls = 0;
    mockState.auditCalls = [];
    mockState.revalidatedPaths = [];
    vi.clearAllMocks();
  });

  it("menolak jika targetMode products tanpa productIds", async () => {
    const res = await bulkApplyGroupPricesAction({
      groupId: GROUP_ID,
      ruleType: "percent",
      value: "10",
      targetMode: "products",
      productIds: [],
    });
    expect(res.ok).toBe(false);
  });

  it("menolak jika targetMode categories tanpa categoryIds", async () => {
    const res = await bulkApplyGroupPricesAction({
      groupId: GROUP_ID,
      ruleType: "percent",
      value: "10",
      targetMode: "categories",
      categoryIds: [],
    });
    expect(res.ok).toBe(false);
  });

  it("menerapkan diskon persen ke semua produk aktif dalam kategori terpilih", async () => {
    mockState.selectQueue = [
      [{ id: GROUP_ID, name: "UNIT SEKOLAH YIF" }],
      [{ id: PROD_ID_1 }, { id: PROD_ID_2 }],
    ];

    const res = await bulkApplyGroupPricesAction({
      groupId: GROUP_ID,
      ruleType: "percent",
      value: "15",
      targetMode: "categories",
      categoryIds: [CAT_ID_1, CAT_ID_2],
    });

    expect(res).toEqual({ ok: true, data: { updated: 2 } });
    expect(mockState.insertedBatches).toHaveLength(1);
    expect(mockState.updatedCalls).toBe(1);
    expect(mockState.auditCalls).toHaveLength(1);
    expect(mockState.revalidatedPaths).toContain("/app/pengaturan");
  });

  it("menghapus aturan harga saat ruleType normal pada produk terpilih", async () => {
    mockState.selectQueue = [
      [{ id: GROUP_ID, name: "UNIT SEKOLAH YIF" }],
      [{ id: PROD_ID_1 }],
    ];

    const res = await bulkApplyGroupPricesAction({
      groupId: GROUP_ID,
      ruleType: "normal",
      targetMode: "products",
      productIds: [PROD_ID_1],
    });

    expect(res).toEqual({ ok: true, data: { updated: 1 } });
    expect(mockState.deletedCalls).toBe(1);
    expect(mockState.insertedBatches).toHaveLength(0);
    expect(mockState.updatedCalls).toBe(1);
  });
});
