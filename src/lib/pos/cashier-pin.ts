import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { Permission } from "@/lib/permissions";

const PIN_RE = /^\d{4,6}$/;
const PIN_PREFIX = "v1";

const ELEVATED_PERMISSIONS: ReadonlySet<Permission> = new Set([
  "settings.manage",
  "users.manage",
  "accounting.post",
]);

export function isValidPosPinFormat(pin: string): boolean {
  return PIN_RE.test(pin.trim());
}

export function hashPosPin(pin: string): string {
  const clean = pin.trim();
  if (!isValidPosPinFormat(clean)) {
    throw new Error("PIN kasir harus 4 sampai 6 digit angka.");
  }
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(clean, salt, 32).toString("hex");
  return `${PIN_PREFIX}:${salt}:${derived}`;
}

export function verifyPosPin(pin: string, storedHash: string | null | undefined): boolean {
  if (!storedHash) return false;
  const clean = pin.trim();
  if (!isValidPosPinFormat(clean)) return false;
  const parts = storedHash.split(":");
  if (parts.length !== 3 || parts[0] !== PIN_PREFIX) return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const actual = scryptSync(clean, salt, 32);
    const expected = Buffer.from(expectedHex, "hex");
    if (actual.length !== expected.length) return false;
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

/**
 * Izinkan ganti kasir tanpa PIN hanya jika target belum punya PIN, bukan akun
 * dengan hak tinggi (owner/admin/pengaturan/akuntansi), dan pelaku punya hak sesi POS.
 */
export function canSwitchWithoutPin(params: {
  targetHasPin: boolean;
  targetPermissions: readonly Permission[];
  actorPermissions: readonly Permission[];
}): boolean {
  if (params.targetHasPin) return false;
  const targetIsElevated = params.targetPermissions.some((p) => ELEVATED_PERMISSIONS.has(p));
  if (targetIsElevated) return false;
  return (
    params.actorPermissions.includes("pos.session") ||
    params.actorPermissions.includes("settings.manage")
  );
}
