import { eq } from "drizzle-orm";
import {
  auth,
  isTwoFactorLockedError,
  readTwoFactorLockoutByChallenge,
  readTwoFactorLockoutByEmail,
  twoFactorPolicyAllowsPos,
  type TwoFactorLockInfo,
} from "@/lib/auth";
import { auditTwoFactorLockout } from "@/server/audit";
import { db } from "@/db";
import { member, organization, user } from "@/db/schema";
import { withCompanyReadOnly } from "@/db/tenant";
import { getCompanySettingsRow } from "@/server/settings";
import { log } from "@/lib/log";
import { readJsonWithLimit, RequestBodyTooLargeError } from "@/lib/request-body";
import { pairAttemptAllowed, pairAttemptSource, recordPairFailure, resetPairFailures } from "@/lib/pair-throttle";
import { resolveOriginEntitlement } from "@/server/member-permissions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** SEC-06: login payload hanya email/password/kode/perusahaan. */
const POS_LOGIN_MAX_BODY_BYTES = 8 * 1024;

type CompanyChoice = { id: string; name: string };

function mergeCookieHeader(current: string, updates: string[]): string {
  const values = new Map<string, string>();
  for (const part of current.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name && rest.length > 0) values.set(name, `${name}=${rest.join("=")}`);
  }
  for (const cookie of updates) {
    const pair = cookie.split(";", 1)[0]?.trim() ?? "";
    const [name, ...rest] = pair.split("=");
    if (!name || rest.length === 0) continue;
    const maxAgeZero = /(?:^|;)\s*max-age=0\s*(?:;|$)/i.test(cookie);
    if (maxAgeZero) values.delete(name);
    else values.set(name, pair);
  }
  return [...values.values()].join("; ");
}

function attachCookies(response: Response, cookies: string[]): Response {
  for (const cookie of cookies) response.headers.append("set-cookie", cookie);
  return response;
}

async function eligibleCompanies(userId: string): Promise<{
  companies: CompanyChoice[];
  blockedByTwoFactor: CompanyChoice[];
}> {
  const rows = await db
    .select({ id: organization.id, name: organization.name })
    .from(member)
    .innerJoin(organization, eq(organization.id, member.organizationId))
    .where(eq(member.userId, userId));
  const [accountRow] = await db
    .select({ twoFactorEnabled: user.twoFactorEnabled })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);
  const twoFactorEnabled = Boolean(accountRow?.twoFactorEnabled);
  const companies: CompanyChoice[] = [];
  const blockedByTwoFactor: CompanyChoice[] = [];
  for (const row of rows) {
    const entitlement = await resolveOriginEntitlement(row.id, userId);
    if (!entitlement?.canSell) continue;
    // SEC-08: kebijakan 2FA per perusahaan. Akun tanpa 2FA tetap bisa
    // masuk web untuk mengaktifkannya — POS native saja yang ditahan.
    const requiresTwoFactor = await withCompanyReadOnly(row.id, async (tx) => {
      const settings = await getCompanySettingsRow(tx, row.id);
      return Boolean(settings?.requireTwoFactor);
    });
    if (!twoFactorPolicyAllowsPos(requiresTwoFactor, twoFactorEnabled)) blockedByTwoFactor.push(row);
    else companies.push(row);
  }
  return { companies, blockedByTwoFactor };
}

function jsonError(
  message: string,
  status: number,
  extraHeaders: Record<string, string> = {},
) {
  return Response.json(
    { ok: false, message },
    { status, headers: { "Cache-Control": "no-store", ...extraHeaders } },
  );
}

/** SEC-01: alert terstruktur + jejak audit; jangan bocorkan status akun. */
async function twoFactorLockedResponse(lock: TwoFactorLockInfo): Promise<Response> {
  log.warn("pos_login.two_factor_locked", {
    userId: lock.userId,
    failedAttempts: lock.failedAttempts,
    retryAfterSeconds: lock.retryAfterSeconds,
    action: "auth.two_factor_locked",
  });
  try {
    await auditTwoFactorLockout({
      userId: lock.userId,
      failedAttempts: lock.failedAttempts,
      retryAfterSeconds: lock.retryAfterSeconds,
      lockedUntil: lock.lockedUntil,
    });
  } catch (error) {
    // Audit tidak boleh mengubah respons keamanan menjadi 500.
    log.error("pos_login.two_factor_lockout_audit_failed", { userId: lock.userId }, error);
  }
  return jsonError(
    "Terlalu banyak percobaan verifikasi. Coba lagi beberapa menit.",
    429,
    { "Retry-After": String(lock.retryAfterSeconds) },
  );
}

/**
 * Native login bridge. Better Auth cookies are kept by the Rust caller
 * in memory while it completes 2FA/company selection, never by WebView
 * storage. This endpoint does not enroll a terminal or issue its token.
 */
export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return jsonError("Asal permintaan tidak diizinkan.", 403);

  const source = pairAttemptSource(request);
  if (!pairAttemptAllowed(source)) return jsonError("Terlalu banyak percobaan masuk. Coba lagi beberapa menit.", 429);

  let body: unknown;
  try {
    body = await readJsonWithLimit(request, POS_LOGIN_MAX_BODY_BYTES);
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return jsonError("Permintaan masuk terlalu besar.", 413);
    }
    return jsonError("Permintaan masuk tidak valid.", 400);
  }
  if (!body || typeof body !== "object") return jsonError("Permintaan masuk tidak valid.", 400);
  const input = body as Record<string, unknown>;
  const email = typeof input.email === "string" ? input.email.trim().slice(0, 320) : "";
  const password = typeof input.password === "string" ? input.password : "";
  const code = typeof input.twoFactorCode === "string" ? input.twoFactorCode.trim() : "";
  const requestedCompanyId = typeof input.companyId === "string" ? input.companyId.trim() : "";
  const existingCookies = request.headers.get("cookie") ?? "";

  try {
    let authCookies: string[] = [];
    let userId: string | null = null;

    if (code) {
      if (!existingCookies) return jsonError("Sesi verifikasi sudah berakhir. Masuk kembali.", 401);
      // SEC-01: hentikan sebelum verifikasi bila akun sudah terkunci —
      // panggilan verifyTOTP langsung tidak melewati rate limit HTTP.
      const locked = await readTwoFactorLockoutByChallenge(request);
      if (locked?.locked) return twoFactorLockedResponse(locked);

      const result = await auth.api.verifyTOTP({
        returnHeaders: true,
        body: { code, trustDevice: false },
        headers: request.headers,
      });
      authCookies = result.headers.getSetCookie();
      if ("twoFactorRedirect" in result.response && result.response.twoFactorRedirect) {
        recordPairFailure(source);
        return attachCookies(
          Response.json({ ok: true, data: { step: "twoFactor", methods: ["totp"] } }, { headers: { "Cache-Control": "no-store" } }),
          authCookies,
        );
      }
    } else if (existingCookies) {
      // The caller already completed password/2FA and is choosing a company.
      const session = await auth.api.getSession({ headers: request.headers });
      userId = session?.user.id ?? null;
      if (!userId) return jsonError("Sesi masuk sudah berakhir. Masuk kembali.", 401);
    } else {
      if (!email || password.length < 1 || password.length > 128) {
        return jsonError("Email dan kata sandi wajib diisi.", 400);
      }
      const result = await auth.api.signInEmail({
        returnHeaders: true,
        body: { email, password, rememberMe: false },
        headers: request.headers,
      });
      authCookies = result.headers.getSetCookie();
      if ("twoFactorRedirect" in result.response && result.response.twoFactorRedirect) {
        // SEC-01: password benar BUKAN alasan mereset anggaran 2FA.
        // Periksa lockout per akun sebelum memberi challenge baru.
        const locked = await readTwoFactorLockoutByEmail(email);
        if (locked?.locked) {
          authCookies = [];
          return twoFactorLockedResponse(locked);
        }
        return attachCookies(
          Response.json({ ok: true, data: { step: "twoFactor", methods: ["totp"] } }, { headers: { "Cache-Control": "no-store" } }),
          authCookies,
        );
      }
    }

    const cookie = mergeCookieHeader(existingCookies, authCookies);
    const sessionHeaders = new Headers(request.headers);
    if (cookie) sessionHeaders.set("cookie", cookie);
    const session = await auth.api.getSession({ headers: sessionHeaders });
    userId = session?.user.id ?? userId;
    if (!userId || !session) {
      recordPairFailure(source);
      return jsonError("Email, kata sandi, atau kode verifikasi tidak benar.", 401);
    }

    const access = await eligibleCompanies(userId);
    const companies = access.companies;
    if (companies.length === 0) {
      if (access.blockedByTwoFactor.length > 0) {
        return jsonError(
          "Perusahaan ini mewajibkan verifikasi dua langkah. Aktifkan 2FA di menu Keamanan akun pada aplikasi web, lalu masuk kembali.",
          403,
        );
      }
      return jsonError("Akun ini belum memiliki akses kasir POS.", 403);
    }
    if (requestedCompanyId && access.blockedByTwoFactor.some((company) => company.id === requestedCompanyId)) {
      return jsonError(
        "Perusahaan ini mewajibkan verifikasi dua langkah. Aktifkan 2FA di menu Keamanan akun pada aplikasi web, lalu masuk kembali.",
        403,
      );
    }
    if (requestedCompanyId && !companies.some((company) => company.id === requestedCompanyId)) {
      return jsonError("Perusahaan tidak tersedia untuk akun kasir ini.", 403);
    }
    // Hanya login lengkap (password + 2FA + akses kasir) yang mereset
    // throttle sumber; kegagalan 2FA tetap terhitung.
    resetPairFailures(source);
    return attachCookies(
      Response.json(
        {
          ok: true,
          data: {
            step: "authenticated",
            cashier: { id: session.user.id, name: session.user.name, email: session.user.email },
            companies,
            selectedCompanyId: requestedCompanyId || (companies.length === 1 ? companies[0].id : null),
          },
        },
        { headers: { "Cache-Control": "no-store" } },
      ),
      authCookies,
    );
  } catch (error) {
    if (isTwoFactorLockedError(error)) {
      const locked = await readTwoFactorLockoutByChallenge(request).catch(() => null);
      if (locked) return twoFactorLockedResponse(locked);
      return jsonError("Terlalu banyak percobaan verifikasi. Coba lagi beberapa menit.", 429);
    }
    recordPairFailure(source);
    // Do not leak whether an account, password, or 2FA code was wrong.
    return jsonError("Email, kata sandi, atau kode verifikasi tidak benar.", 401);
  }
}
