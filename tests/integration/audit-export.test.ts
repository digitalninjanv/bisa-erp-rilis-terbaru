import { describe, expect, it } from "vitest";
import { and, desc, eq } from "drizzle-orm";
import { auditLog } from "@/db/schema";
import { auditDataExport } from "@/server/audit-export";
import { makeRollbackTransaction } from "../helpers/rollback-transaction";

const ORG_ID = "01900000-0000-7000-8000-000000000001";
const USER_ID = "01900000-0000-7000-8000-000000000010";

const rollbackTransaction = makeRollbackTransaction(ORG_ID);

describe("SEC-01 audit ekspor", () => {
  it("mencatat dataset, format, dan filter aman tanpa isi berkas", async () => {
    await rollbackTransaction(async (tx) => {
      await auditDataExport(
        {
          companyId: ORG_ID,
          userId: USER_ID,
          dataset: "export.journals",
          request: new Request(
            "http://localhost/api/export/journals?format=xlsx&from=2026-01-01&to=2026-01-31&token=jangan-disimpan",
          ),
        },
        tx,
      );

      const [row] = await tx
        .select()
        .from(auditLog)
        .where(
          and(
            eq(auditLog.companyId, ORG_ID),
            eq(auditLog.action, "export.download"),
            eq(auditLog.entityId, "export.journals"),
          ),
        )
        .orderBy(desc(auditLog.createdAt))
        .limit(1);
      expect(row).toBeDefined();
      expect(row?.userId).toBe(USER_ID);
      expect(row?.after).toMatchObject({
        dataset: "export.journals",
        format: "xlsx",
        filters: { format: "xlsx", from: "2026-01-01", to: "2026-01-31" },
      });
      expect(JSON.stringify(row?.after)).not.toContain("jangan-disimpan");
    });
  });
});
