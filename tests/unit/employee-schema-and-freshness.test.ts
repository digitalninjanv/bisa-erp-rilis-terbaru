import { describe, expect, it, vi } from "vitest";
import {
  SESSION_FRESH_AGE_SECONDS,
  assertSessionFresh,
  requireFreshSession,
} from "@/lib/session-freshness";

const insertedEmployees: unknown[] = [];
const insertedEnrollments: unknown[] = [];

vi.mock("next/cache", () => ({
  revalidatePath: () => undefined,
}));

vi.mock("@/lib/session", () => ({
  requirePermissionInModule: async () => ({
    company: { id: "01900000-0000-7000-8000-000000000001" },
    user: { id: "01900000-0000-7000-8000-000000000002" },
    permissions: new Set(["payroll.manage"]),
  }),
}));

vi.mock("@/db/tenant", () => ({
  withCompany: async (_companyId: string, fn: (tx: unknown) => Promise<unknown>) => {
    const tx = {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [],
          }),
        }),
      }),
      insert: (table: unknown) => ({
        values: (vals: unknown) => {
          const tableName =
            typeof table === "object" && table !== null
              ? String((table as Record<symbol, unknown>)[Symbol.for("drizzle:Name")] ?? "")
              : "";
          if (tableName === "employee_statutory_enrollments") {
            insertedEnrollments.push(vals);
            return {
              onConflictDoUpdate: async () => undefined,
            };
          }
          insertedEmployees.push(vals);
          return {
            returning: async () => [{ id: "01900000-0000-7000-8000-000000000099" }],
          };
        },
      }),
    };
    return fn(tx);
  },
}));

vi.mock("@/server/audit", () => ({
  writeAudit: async () => undefined,
}));

import { saveEmployeeAction } from "@/server/actions/hr/karyawan";

describe("session-freshness (1-hour gate disabled)", () => {
  it("sets SESSION_FRESH_AGE_SECONDS to 0 and allows sessions older than 1 hour", () => {
    expect(SESSION_FRESH_AGE_SECONDS).toBe(0);
    const now = new Date("2026-12-02T12:00:00.000Z");
    expect(() => assertSessionFresh(new Date(now.getTime() - 3_600_000), now)).not.toThrow();
    expect(() => assertSessionFresh(new Date(now.getTime() - 86_400_000), now)).not.toThrow();
    expect(() =>
      requireFreshSession({ session: { createdAt: new Date(now.getTime() - 86_400_000) } }),
    ).not.toThrow();
  });
});

describe("saveEmployeeAction statutoryEnrollments validation (Zod v4)", () => {
  it("accepts empty statutoryEnrollments {} from EmployeeForm", async () => {
    insertedEmployees.length = 0;
    insertedEnrollments.length = 0;
    const res = await saveEmployeeAction({
      code: "EMP-001",
      name: "Budi Santoso",
      baseSalary: "5000000",
      allowances: "0",
      deductions: "0",
      isActive: true,
      statutoryEnrollments: {},
    });
    expect(res).toEqual({
      ok: true,
      data: { id: "01900000-0000-7000-8000-000000000099" },
    });
    expect(insertedEmployees).toHaveLength(1);
    expect(insertedEnrollments).toHaveLength(0);
  });

  it("accepts partial statutoryEnrollments when only some checkboxes are toggled", async () => {
    insertedEmployees.length = 0;
    insertedEnrollments.length = 0;
    const res = await saveEmployeeAction({
      code: "EMP-002",
      name: "Siti Aminah",
      baseSalary: "6000000",
      statutoryEnrollments: { bpjs_kes: true, jht: false },
    });
    expect(res.ok).toBe(true);
    expect(insertedEnrollments).toHaveLength(2);
  });
});
