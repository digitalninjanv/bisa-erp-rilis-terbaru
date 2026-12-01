import { describe, expect, it } from "vitest";
import {
  TWO_FACTOR_LOCKOUT_SECONDS,
  TWO_FACTOR_MAX_FAILED_ATTEMPTS,
  TRUST_DEVICE_MAX_AGE_SECONDS,
  evaluateTwoFactorLock,
  isTwoFactorLockedError,
  twoFactorPolicyAllowsPos,
} from "@/lib/two-factor-policy";

/**
 * SEC-01 / SEC-08: kebijakan lockout 2FA per akun harus eksplisit,
 * dihitung dari baris DB `two_factor`, dan trust device harus pendek.
 */
describe("kebijakan 2FA (SEC-01/SEC-08)", () => {
  it("mengunci setelah 5–10 kegagalan dan tidak mengunci di bawah batas", () => {
    expect(TWO_FACTOR_MAX_FAILED_ATTEMPTS).toBeGreaterThanOrEqual(5);
    expect(TWO_FACTOR_MAX_FAILED_ATTEMPTS).toBeLessThanOrEqual(10);
    const now = new Date("2026-11-30T10:00:00Z");
    expect(
      evaluateTwoFactorLock({ failedVerificationCount: 4, lockedUntil: null }, now),
    ).toMatchObject({ locked: false, retryAfterSeconds: 0 });
    expect(
      evaluateTwoFactorLock(
        {
          failedVerificationCount: TWO_FACTOR_MAX_FAILED_ATTEMPTS,
          lockedUntil: new Date(now.getTime() + TWO_FACTOR_LOCKOUT_SECONDS * 1000),
        },
        now,
      ),
    ).toMatchObject({
      locked: true,
      retryAfterSeconds: TWO_FACTOR_LOCKOUT_SECONDS,
    });
  });

  it("membuka kunci setelah lockedUntil lewat", () => {
    const now = new Date("2026-11-30T10:15:00Z");
    const result = evaluateTwoFactorLock(
      {
        failedVerificationCount: TWO_FACTOR_MAX_FAILED_ATTEMPTS,
        lockedUntil: new Date(now.getTime() - 1000),
      },
      now,
    );
    expect(result.locked).toBe(false);
  });

  it("memperlakukan hitungan penuh tanpa lockedUntil sebagai terkunci (baris lama)", () => {
    const result = evaluateTwoFactorLock(
      { failedVerificationCount: TWO_FACTOR_MAX_FAILED_ATTEMPTS, lockedUntil: null },
      new Date("2026-11-30T10:00:00Z"),
    );
    expect(result.locked).toBe(true);
    expect(result.retryAfterSeconds).toBe(TWO_FACTOR_LOCKOUT_SECONDS);
  });

  it("mengenali error lockout Better Auth tanpa membocorkan pesan lain", () => {
    expect(
      isTwoFactorLockedError({
        body: { code: "ACCOUNT_TEMPORARILY_LOCKED" },
      }),
    ).toBe(true);
    expect(
      isTwoFactorLockedError({
        body: { message: "Too many failed verification attempts. Your account is temporarily locked." },
      }),
    ).toBe(true);
    expect(isTwoFactorLockedError({ body: { code: "INVALID_CODE" } })).toBe(false);
    expect(isTwoFactorLockedError(new Error("network"))).toBe(false);
  });

  it("trust device dibatasi maksimal 7 hari", () => {
    expect(TRUST_DEVICE_MAX_AGE_SECONDS).toBeLessThanOrEqual(7 * 24 * 60 * 60);
    expect(TRUST_DEVICE_MAX_AGE_SECONDS).toBeGreaterThan(0);
  });

  it("kebijakan per perusahaan menahan POS tanpa 2FA, dengan jalur pemulihan web", () => {
    expect(twoFactorPolicyAllowsPos(false, false)).toBe(true);
    expect(twoFactorPolicyAllowsPos(true, false)).toBe(false);
    expect(twoFactorPolicyAllowsPos(true, true)).toBe(true);
  });
});
