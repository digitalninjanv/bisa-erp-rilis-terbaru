import { createHmac, timingSafeEqual } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { twoFactor } from "better-auth/plugins";
import { db } from "@/db";
import * as schema from "@/db/schema";
import { twoFactor as twoFactorTable, user, verification } from "@/db/schema";
import { env } from "@/lib/env";
import { SESSION_FRESH_AGE_SECONDS } from "@/lib/session-freshness";
import {
  TWO_FACTOR_LOCKOUT_SECONDS,
  TWO_FACTOR_MAX_FAILED_ATTEMPTS,
  TRUST_DEVICE_MAX_AGE_SECONDS,
  evaluateTwoFactorLock,
  isTwoFactorLockedError,
  twoFactorPolicyAllowsPos,
  type TwoFactorLockState,
} from "@/lib/two-factor-policy";

export {
  TWO_FACTOR_LOCKOUT_SECONDS,
  TWO_FACTOR_MAX_FAILED_ATTEMPTS,
  TRUST_DEVICE_MAX_AGE_SECONDS,
  evaluateTwoFactorLock,
  isTwoFactorLockedError,
  twoFactorPolicyAllowsPos,
};
export type { TwoFactorLockState };

/**
 * SIM-2 S6 (SEC-02): plugin `admin()` dan `organization()` DICABUT.
 * Keduanya terpasang tetapi tidak pernah dipakai: satu-satunya
 * pemakaian auth di aplikasi adalah signIn/signOut (klien) dan
 * getSession (server) — terbukti dari pemindaian seluruh `src/`.
 * Endpoint plugin organization melewati penjaga aplikasi (aturan owner
 * terakhir dsb.) dan plugin admin memberi kuasa lintas-tenant
 * (impersonasi) kepada `user.role = 'admin'`; membiarkannya terpasang
 * berarti satu perubahan data di masa depan mengaktifkan model
 * otorisasi kedua tanpa tinjauan. Perusahaan & keanggotaan dikelola
 * aplikasi lewat tabel `organization`/`member` secara langsung
 * (Drizzle), bukan lewat API plugin — pencabutan tidak mengubah
 * perilaku login/sesi (terkunci oleh tests/sim2/auth-hardening).
 *
 * SEC-08: pendaftaran publik dimatikan (`disableSignUp`). Tidak ada
 * halaman daftar; akun hanya dibuat admin lewat manajemen pengguna
 * (createCompanyUserAction menulis baris user/account secara
 * langsung, bukan lewat endpoint sign-up).
 */


export type TwoFactorLockInfo = TwoFactorLockState & { userId: string };

function lockInfo(userId: string, row: {
  failedVerificationCount?: number | null;
  lockedUntil?: Date | null;
}, now: Date): TwoFactorLockInfo {
  return { userId, ...evaluateTwoFactorLock(row, now) };
}

/** Lockout berdasarkan email — dipakai tepat setelah password benar. */
export async function readTwoFactorLockoutByEmail(
  email: string,
  now: Date = new Date(),
): Promise<TwoFactorLockInfo | null> {
  const [row] = await db
    .select({
      userId: user.id,
      failedVerificationCount: twoFactorTable.failedVerificationCount,
      lockedUntil: twoFactorTable.lockedUntil,
    })
    .from(user)
    .leftJoin(twoFactorTable, eq(twoFactorTable.userId, user.id))
    .where(sql`lower(${user.email}) = ${email.trim().toLowerCase()}`)
    .limit(1);
  if (!row) return null;
  return lockInfo(row.userId, row, now);
}

function readCookie(header: string, name: string): string | null {
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key !== name || rest.length === 0) continue;
    try {
      return decodeURIComponent(rest.join("="));
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Ambil identifier challenge 2FA dari cookie Better Auth yang
 * ditandatangani server. Signature diverifikasi dengan secret yang sama
 * sehingga penyerang tidak bisa menunjuk challenge akun lain.
 */
function verifiedTwoFactorChallenge(cookieHeader: string): string | null {
  const names = ["better-auth.two_factor", "__Secure-better-auth.two_factor"];
  for (const name of names) {
    const cookie = readCookie(cookieHeader, name);
    if (!cookie) continue;
    const separator = cookie.lastIndexOf(".");
    if (separator < 1) continue;
    const identifier = cookie.slice(0, separator);
    const signature = cookie.slice(separator + 1);
    if (!/^2fa-[A-Za-z0-9_-]+$/.test(identifier) || identifier.startsWith("2fa-attempts-")) {
      continue;
    }
    const expected = createHmac("sha256", env.betterAuthSecret).update(identifier).digest("base64");
    const givenBuffer = Buffer.from(signature);
    const expectedBuffer = Buffer.from(expected);
    if (givenBuffer.length !== expectedBuffer.length) continue;
    if (!timingSafeEqual(givenBuffer, expectedBuffer)) continue;
    return identifier;
  }
  return null;
}

/**
 * Lockout berdasarkan challenge 2FA yang sedang berjalan — dipakai
 * sebelum `verifyTOTP` pada langkah kode, saat email tidak ikut dikirim
 * klien native. Challenge disimpan Better Auth di tabel `verification`
 * dengan value = userId.
 */
export async function readTwoFactorLockoutByChallenge(
  request: Request,
  now: Date = new Date(),
): Promise<TwoFactorLockInfo | null> {
  const identifier = verifiedTwoFactorChallenge(request.headers.get("cookie") ?? "");
  if (!identifier) return null;
  const [row] = await db
    .select({
      userId: verification.value,
      failedVerificationCount: twoFactorTable.failedVerificationCount,
      lockedUntil: twoFactorTable.lockedUntil,
    })
    .from(verification)
    .innerJoin(twoFactorTable, eq(twoFactorTable.userId, verification.value))
    .where(eq(verification.identifier, identifier))
    .limit(1);
  if (!row) return null;
  return lockInfo(row.userId, row, now);
}

/** Deteksi error lockout yang dilempar Better Auth (re-export policy). */

export const auth = betterAuth({
  // FIX-ARS Tahap 1 (ARS4-03): appName/baseURL/secret come from the
  // validated env module. The secret can no longer be silently
  // undefined, and in production BETTER_AUTH_URL is required and
  // non-localhost. Outside production an unset BETTER_AUTH_URL leaves
  // baseURL undefined so Better Auth infers the origin from the
  // incoming request (equivalent to the old localhost default in dev).
  appName: env.appName,
  baseURL: env.betterAuthUrl,
  secret: env.betterAuthSecret,
  // Dev-only: browser bisa membuka aplikasi lewat localhost, 127.0.0.1,
  // atau IP LAN (mis. dari perangkat lain). Better Auth menolak sign-in
  // dari origin yang tidak dikenal dengan 403 "Invalid origin", sehingga
  // di UI tampak seperti terlempar ke /login terus. Di produksi origin
  // sudah dikunci oleh BETTER_AUTH_URL, jadi daftar longgar ini tidak
  // dipakai.
  trustedOrigins: env.isProduction
    ? []
    : [
        "http://localhost:*",
        "http://127.0.0.1:*",
        "http://[::1]:*",
        "http://192.168.*.*:*",
        "http://10.*.*.*:*",
        "http://172.16.*.*:*",
      ],
  database: drizzleAdapter(db, {
    provider: "pg",
    schema,
  }),
  emailAndPassword: {
    enabled: true,
    autoSignIn: true,
    minPasswordLength: 8,
    disableSignUp: true,
  },
  session: {
    expiresIn: 60 * 60 * 24 * 7,
    updateAge: 60 * 60 * 24,
    // R3 K-5 (Program Rekayasa): jendela "sesi segar" untuk operasi
    // sensitif — dipakai endpoint sensitif bawaan Better Auth
    // (freshSessionMiddleware menilai now - session.createdAt >=
    // freshAge; refresh updateAge TIDAK menggeser createdAt) dan
    // pemeriksa DAL requireFreshSession di lib/session.ts; nilainya
    // satu sumber di lib/session-freshness.ts.
    freshAge: SESSION_FRESH_AGE_SECONDS,
  },
  // SEC-012: rate limit eksplisit dan TERPUSAT di database (bukan
  // in-memory per instance), sehingga batas login berlaku sama untuk
  // semua instance/proses. Tabel `rate_limit` dikelola Better Auth.
  rateLimit: {
    enabled: true,
    storage: "database",
    window: 10,
    max: 100,
    customRules: {
      "/sign-in/email": { window: 60, max: 10 },
    },
  },
  advanced: {
    database: { generateId: () => crypto.randomUUID() },
    // SEC-012: hanya percayai forwarded header dari proksi yang
    // dikonfigurasi operator; tanpa daftar ini Better Auth memakai
    // aturan satu-nilai (multi-hop tidak dipercaya).
    ipAddress:
      env.trustedProxies.length > 0
        ? { trustedProxies: env.trustedProxies }
        : undefined,
  },
  plugins: [
    twoFactor({
      // SEC-01: per-account lockout in the `two_factor` table — applies
      // to verifyTOTP called directly by the native POS login bridge.
      accountLockout: {
        enabled: true,
        maxFailedAttempts: TWO_FACTOR_MAX_FAILED_ATTEMPTS,
        durationSeconds: TWO_FACTOR_LOCKOUT_SECONDS,
      },
      // SEC-08: opt-in trust device, 7 days instead of Better Auth's 30.
      trustDeviceMaxAge: TRUST_DEVICE_MAX_AGE_SECONDS,
    }),
    nextCookies(),
  ],
});

export type Auth = typeof auth;
