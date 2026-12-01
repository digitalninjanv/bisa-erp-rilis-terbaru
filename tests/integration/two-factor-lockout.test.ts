import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { adminDb } from "@/db/admin";
import { twoFactor, user, verification } from "@/db/schema";
import { env } from "@/lib/env";
import {
  TWO_FACTOR_MAX_FAILED_ATTEMPTS,
  readTwoFactorLockoutByChallenge,
  readTwoFactorLockoutByEmail,
} from "@/lib/auth";

const USER_ID = "01900000-0000-7000-8000-00000000f701";
const EMAIL = "lockout-2fa-f701@bisa.id";
const CHALLENGE = "2fa-lockout-challenge-f701";

function signedChallengeCookie(identifier: string): string {
  const signature = createHmac("sha256", env.betterAuthSecret)
    .update(identifier)
    .digest("base64");
  return `better-auth.two_factor=${encodeURIComponent(`${identifier}.${signature}`)}`;
}

async function cleanup() {
  await adminDb.delete(verification).where(eq(verification.identifier, CHALLENGE));
  await adminDb.delete(user).where(eq(user.id, USER_ID));
}

beforeAll(async () => {
  await cleanup();
  await adminDb.insert(user).values({
    id: USER_ID,
    name: "Uji Lockout 2FA",
    email: EMAIL,
    emailVerified: true,
    twoFactorEnabled: true,
  });
  await adminDb.insert(twoFactor).values({
    id: "two-factor-f701",
    userId: USER_ID,
    secret: "secret-uji",
    backupCodes: "[]",
    verified: true,
    failedVerificationCount: TWO_FACTOR_MAX_FAILED_ATTEMPTS,
    lockedUntil: new Date(Date.now() + 15 * 60 * 1000),
  });
  await adminDb.insert(verification).values({
    id: "verification-f701",
    identifier: CHALLENGE,
    value: USER_ID,
    expiresAt: new Date(Date.now() + 10 * 60 * 1000),
  });
});

afterAll(cleanup);

/**
 * SEC-01: lockout 2FA dibaca dari baris `two_factor` (per akun), bukan
 * dari throttle in-memory per IP. Challenge 2FA yang ditandatangani
 * Better Auth dipetakan ke userId lewat tabel `verification`.
 */
describe("lockout 2FA per akun di database (SEC-01)", () => {
  it("mengunci berdasarkan email setelah batas kegagalan", async () => {
    const lock = await readTwoFactorLockoutByEmail(EMAIL);
    expect(lock?.userId).toBe(USER_ID);
    expect(lock?.locked).toBe(true);
    expect(lock?.failedAttempts).toBe(TWO_FACTOR_MAX_FAILED_ATTEMPTS);
    expect(lock?.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("mengunci berdasarkan challenge 2FA yang bertanda tangan", async () => {
    const lock = await readTwoFactorLockoutByChallenge(
      new Request("http://localhost/api/pos/desktop/login", {
        headers: { cookie: signedChallengeCookie(CHALLENGE) },
      }),
    );
    expect(lock?.userId).toBe(USER_ID);
    expect(lock?.locked).toBe(true);
  });

  it("menolak challenge dengan tanda tangan palsu", async () => {
    const forged = `better-auth.two_factor=${encodeURIComponent(`${CHALLENGE}.${"A".repeat(44)}`)}`;
    await expect(
      readTwoFactorLockoutByChallenge(
        new Request("http://localhost/api/pos/desktop/login", {
          headers: { cookie: forged },
        }),
      ),
    ).resolves.toBeNull();
  });
});
