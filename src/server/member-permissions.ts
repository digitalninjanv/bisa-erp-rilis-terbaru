import { and, asc, eq } from "drizzle-orm";
import { db, type Tx } from "@/db";
import { companyRoles, employees, member, session, user } from "@/db/schema";
import { withCompanyReadOnly } from "@/db/tenant";
import { writeAudit } from "@/server/audit";
import {
  builtinRole,
  permissionsFor,
  sanitizePermissions,
  type Permission,
} from "@/lib/permissions";

/**
 * FIX-POS Tahap 2 (POS3-02): izin seorang pengguna DI SEBUAH perusahaan
 * dinilai dari keanggotaannya — dipakai untuk menilai hak KASIR ASAL
 * penjualan offline (bukan hak penyinkron). Semantiknya meniru persis
 * `requireAuth`: peran bawaan dari peta peran; peran kustom dari
 * `company_roles` (nonaktif/tidak ditemukan → viewer); bukan anggota →
 * null.
 */
export async function resolveMemberPermissions(
  companyId: string,
  userId: string,
): Promise<Permission[] | null> {
  const [row] = await db
    .select({ role: member.role })
    .from(member)
    .where(and(eq(member.organizationId, companyId), eq(member.userId, userId)))
    .limit(1);
  if (!row) return null;
  if (builtinRole(row.role)) return permissionsFor(row.role);
  const custom = await withCompanyReadOnly(companyId, (tx) =>
    tx
      .select({ permissions: companyRoles.permissions, isActive: companyRoles.isActive })
      .from(companyRoles)
      .where(eq(companyRoles.key, row.role))
      .limit(1),
  );
  if (custom[0]?.isActive) return sanitizePermissions(custom[0].permissions);
  return permissionsFor("viewer");
}

/** Bentuk ringkas yang dipakai jalur sinkronisasi offline. */
export type OriginEntitlement = { canSell: boolean; canDiscount: boolean };

export async function resolveOriginEntitlement(
  companyId: string,
  userId: string,
): Promise<OriginEntitlement | null> {
  const permissions = await resolveMemberPermissions(companyId, userId);
  if (!permissions) return null;
  return {
    canSell: permissions.includes("pos.sell"),
    canDiscount: permissions.includes("pos.discount"),
  };
}

// ---------------------------------------------------------------------------
// Fungsi baca halaman (FIX-ARS Tahap 6, ARS1-01): daftar anggota & peran
// kustom untuk halaman Pengguna & peran — dulu kueri inline ber-join di
// halaman. Badan kueri dipindah apa adanya.
// ---------------------------------------------------------------------------

export async function listCompanyMembers(tx: Tx, companyId: string) {
  return tx
    .select({
      userId: user.id,
      name: user.name,
      email: user.email,
      role: member.role,
      createdAt: member.createdAt,
    })
    .from(member)
    .innerJoin(user, eq(member.userId, user.id))
    .where(eq(member.organizationId, companyId))
    .orderBy(asc(user.name));
}

export async function listCustomRoles(tx: Tx, companyId: string) {
  return tx
    .select()
    .from(companyRoles)
    .where(eq(companyRoles.companyId, companyId))
    .orderBy(asc(companyRoles.name));
}

/**
 * PAY-09: mencabut akses aplikasi karyawan saat terminasi (offboarding)
 * berdasarkan RELASI `employees.userId` — bukan nama tampilan. Nama
 * bukan identitas unik; mencocokkan nama bisa mencabut akun orang lain.
 * Menghapus keanggotaan organisasi dan menginvalasi sesi aktifnya
 * sesuai NIST SP 800-53 PS-4 / OWASP IAM.
 *
 * Kewenangan `users.manage`/owner ditegakkan pemanggil (aksi) sebelum
 * fungsi ini dipanggil; fungsi domain tetap menolak mencabut owner.
 */
export async function revokeEmployeeUserAccess(
  tx: Tx,
  companyId: string,
  employeeId: string,
  actorUserId?: string,
): Promise<{
  revoked: boolean;
  userId?: string;
  reason?: "not_found" | "not_linked" | "not_member" | "owner_only";
}> {
  const [employee] = await tx
    .select({ id: employees.id, userId: employees.userId })
    .from(employees)
    .where(and(eq(employees.companyId, companyId), eq(employees.id, employeeId)))
    .limit(1);
  if (!employee) return { revoked: false, reason: "not_found" };
  if (!employee.userId) return { revoked: false, reason: "not_linked" };

  const [matched] = await tx
    .select({
      id: user.id,
      memberId: member.id,
      role: member.role,
    })
    .from(member)
    .innerJoin(user, eq(member.userId, user.id))
    .where(and(eq(member.organizationId, companyId), eq(user.id, employee.userId)))
    .limit(1);
  if (!matched) {
    return { revoked: false, userId: employee.userId, reason: "not_member" };
  }
  if (matched.role === "owner") {
    return { revoked: false, userId: matched.id, reason: "owner_only" };
  }

  await tx
    .delete(member)
    .where(and(eq(member.organizationId, companyId), eq(member.userId, matched.id)));
  await tx.delete(session).where(eq(session.userId, matched.id));

  if (actorUserId) {
    await writeAudit(tx, {
      companyId,
      userId: actorUserId,
      action: "user.remove",
      entityType: "member",
      entityId: matched.memberId,
      before: {
        userId: matched.id,
        role: matched.role,
        employeeId: employee.id,
        reason: "employee_termination",
      },
    });
  }

  return { revoked: true, userId: matched.id };
}

export async function setMemberPosPinHash(memberId: string, posPinHash: string | null) {
  await db.update(member).set({ posPinHash }).where(eq(member.id, memberId));
}

export async function switchAuthSessionUser(sessionId: string, targetUserId: string) {
  await db
    .update(session)
    .set({ userId: targetUserId, updatedAt: new Date() })
    .where(eq(session.id, sessionId));
}
