import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { adminDb, adminSql } from "@/db/admin";
import {
  auditLog,
  companySettings,
  member,
  organization,
  posTerminals,
  user,
  warehouses,
} from "@/db/schema";
import { auditTwoFactorLockout } from "@/server/audit";
import { resolvePosDevice } from "@/server/pos-device";
import { wipeCompanyFixture } from "../helpers/wipe-company";

const ORG = "01900000-0000-7000-8000-00000000f801";
const USER_ID = "01900000-0000-7000-8000-00000000f811";
const WAREHOUSE = "01900000-0000-7000-8000-00000000f821";
const TERMINAL = "01900000-0000-7000-8000-00000000f831";
const TOKEN = "token-uji-kebijakan-2fa-f801";
const digest = createHash("sha256").update(TOKEN).digest("hex");

function request(): Request {
  return new Request("http://localhost/api/pos/snapshot", {
    headers: { authorization: `Bearer ${TOKEN}` },
  });
}

beforeAll(async () => {
  await wipeCompanyFixture(adminSql, ORG, [USER_ID]);
  await adminDb.insert(user).values({
    id: USER_ID,
    name: "Kasir Kebijakan 2FA",
    email: "kasir-f801@bisa.id",
    emailVerified: true,
    twoFactorEnabled: false,
  });
  await adminDb.insert(organization).values({
    id: ORG,
    name: "PT Kebijakan 2FA",
    slug: "uji-kebijakan-2fa-f801",
  });
  await adminDb.insert(member).values({
    id: crypto.randomUUID(),
    organizationId: ORG,
    userId: USER_ID,
    role: "owner",
  });
  await adminDb.insert(companySettings).values({
    companyId: ORG,
    legalName: "PT Kebijakan 2FA",
    requireTwoFactor: true,
  });
  await adminDb.insert(warehouses).values({
    id: WAREHOUSE,
    companyId: ORG,
    code: "GD-F801",
    name: "Gudang F801",
  });
  await adminDb.insert(posTerminals).values({
    id: TERMINAL,
    companyId: ORG,
    warehouseId: WAREHOUSE,
    name: "Kasir F801",
    userId: USER_ID,
    tokenDigest: digest,
    status: "active",
  });
});

afterAll(async () => {
  await wipeCompanyFixture(adminSql, ORG, [USER_ID]);
});

/**
 * SEC-08: kebijakan 2FA per perusahaan tidak boleh hanya menahan login
 * baru — token terminal yang sudah terpasang juga harus berhenti bekerja
 * sampai akun pemiliknya mengaktifkan 2FA.
 */
describe("kebijakan 2FA per perusahaan pada token perangkat (SEC-08)", () => {
  it("menolak token terminal saat akun belum mengaktifkan 2FA", async () => {
    await expect(resolvePosDevice(request())).resolves.toBeNull();
  });

  it("mencatat lockout 2FA ke audit_log perusahaan", async () => {
    await auditTwoFactorLockout({
      userId: USER_ID,
      failedAttempts: 5,
      retryAfterSeconds: 900,
      lockedUntil: new Date(Date.now() + 900_000),
    });
    const [row] = await adminDb
      .select({ action: auditLog.action, entityType: auditLog.entityType, after: auditLog.after })
      .from(auditLog)
      .where(eq(auditLog.companyId, ORG))
      .limit(1);
    expect(row).toMatchObject({
      action: "auth.two_factor_locked",
      entityType: "user",
      after: { failedAttempts: 5, retryAfterSeconds: 900 },
    });
  });

  it("mengizinkan token terminal setelah 2FA aktif", async () => {
    await adminDb
      .update(user)
      .set({ twoFactorEnabled: true })
      .where(eq(user.id, USER_ID));
    const device = await resolvePosDevice(request());
    expect(device?.companyId).toBe(ORG);
    expect(device?.userId).toBe(USER_ID);
    await adminDb
      .update(user)
      .set({ twoFactorEnabled: false })
      .where(eq(user.id, USER_ID));
  });
});
