/**
 * SEC-01 / SEC-08 — kebijakan 2FA murni (tanpa DB) agar dapat diuji
 * dan dipakai bersama oleh konfigurasi Better Auth, bridge login POS,
 * dan komponen login web.
 */

/**
 * SEC-01: lockout 2FA per AKUN, di database, bukan per IP.
 *
 * Better Auth menyimpan `failedVerificationCount`/`lockedUntil` pada
 * tabel `two_factor` dan menegakkannya di jalur `verifyTOTP` — termasuk
 * panggilan API langsung seperti bridge login POS native yang tidak
 * melewati rate limit HTTP. Nilai di bawah ini membuat kebijakan itu
 * eksplisit: 5 kegagalan berturut-turut (di seluruh challenge) mengunci
 * akun selama 15 menit. `verifyTOTP` yang berhasil mereset hitungan.
 */
export const TWO_FACTOR_MAX_FAILED_ATTEMPTS = 5;
export const TWO_FACTOR_LOCKOUT_SECONDS = 15 * 60;

/**
 * SEC-08: trust device harus OPT-IN dan berumur pendek. Better Auth
 * bawaan mempercayai perangkat 30 hari; 7 hari cukup untuk perangkat
 * pribadi tanpa membuat password curian melewati 2FA selama sebulan.
 */
export const TRUST_DEVICE_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

export type TwoFactorLockState = {
  failedAttempts: number;
  locked: boolean;
  lockedUntil: Date | null;
  retryAfterSeconds: number;
};

/**
 * Murni & dapat diuji: menilai apakah sebuah baris two_factor sedang
 * terkunci. Hitungan yang mencapai batas tetapi belum punya
 * `lockedUntil` (mis. baris lama) tetap diperlakukan terkunci agar
 * penegakan tidak bergantung pada satu kolom saja.
 */
export function evaluateTwoFactorLock(
  row: { failedVerificationCount?: number | null; lockedUntil?: Date | null },
  now: Date = new Date(),
): TwoFactorLockState {
  const failedAttempts = Math.max(0, Number(row.failedVerificationCount ?? 0));
  const lockedUntil = row.lockedUntil ?? null;
  const untilMs = lockedUntil ? lockedUntil.getTime() : null;
  const activeUntil = untilMs !== null && untilMs > now.getTime();
  const overBudget = failedAttempts >= TWO_FACTOR_MAX_FAILED_ATTEMPTS;
  const locked = activeUntil || (overBudget && lockedUntil === null);
  const targetMs = activeUntil
    ? untilMs!
    : locked
      ? now.getTime() + TWO_FACTOR_LOCKOUT_SECONDS * 1000
      : now.getTime();
  return {
    failedAttempts,
    locked,
    lockedUntil,
    retryAfterSeconds: locked ? Math.max(1, Math.ceil((targetMs - now.getTime()) / 1000)) : 0,
  };
}

/** Deteksi error lockout yang dilempar Better Auth (APIError). */
export function isTwoFactorLockedError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const body = (error as { body?: { code?: unknown; message?: unknown } }).body;
  const code = typeof body?.code === "string" ? body.code : "";
  const message = typeof body?.message === "string" ? body.message : "";
  return code === "ACCOUNT_TEMPORARILY_LOCKED" || /temporarily locked/i.test(message);
}

/**
 * SEC-08: kebijakan per perusahaan untuk akses POS native. Perusahaan
 * yang mewajibkan 2FA menahan akun tanpa 2FA; akun tetap dapat masuk
 * web untuk mengaktifkannya (jalur pemulihan).
 */
export function twoFactorPolicyAllowsPos(
  requireTwoFactor: boolean,
  twoFactorEnabled: boolean,
): boolean {
  return !requireTwoFactor || twoFactorEnabled;
}
