"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { withCompany, withCompanyReadOnly } from "@/db/tenant";
import { cashSessions, companyRoles, employees, member, user } from "@/db/schema";
import { setMemberPosPinHash, switchAuthSessionUser } from "@/server/member-permissions";
import { parseInput } from "@/lib/action-validation";
import { AppError, guard } from "@/lib/errors";
import {
  builtinRole,
  can,
  permissionsFor,
  roleLabel,
  sanitizePermissions,
  type Permission,
} from "@/lib/permissions";
import { toDb } from "@/lib/money";
import {
  canSwitchWithoutPin,
  hashPosPin,
  isValidPosPinFormat,
  verifyPosPin,
} from "@/lib/pos/cashier-pin";
import { requirePermission, requirePermissionInModule } from "@/lib/session";
import { writeAudit } from "@/server/audit";
import {
  closeCashSession,
  getOpenCashSession,
  issueSessionCloseToken,
  openCashSession,
  previewCashSession,
  verifySessionCloseToken,
} from "@/server/pos";

export type PosShiftCashierOption = {
  userId: string;
  name: string;
  email: string;
  position: string | null;
  roleName: string;
  hasPin: boolean;
  requiresPin: boolean;
  hasOpenSession: boolean;
  openSessionId: string | null;
  isCurrent: boolean;
};

type ResolvedMember = {
  userId: string;
  name: string;
  email: string;
  role: string;
  roleName: string;
  permissions: Permission[];
  posPinHash: string | null;
  banned: boolean | null;
};

async function loadCompanyMembersWithRoles(companyId: string): Promise<ResolvedMember[]> {
  const [memberRows, customRoleRows] = await Promise.all([
    db
      .select({
        userId: member.userId,
        role: member.role,
        posPinHash: member.posPinHash,
        name: user.name,
        email: user.email,
        banned: user.banned,
      })
      .from(member)
      .innerJoin(user, eq(member.userId, user.id))
      .where(eq(member.organizationId, companyId)),
    withCompanyReadOnly(companyId, (tx) =>
      tx
        .select({
          key: companyRoles.key,
          name: companyRoles.name,
          permissions: companyRoles.permissions,
          isActive: companyRoles.isActive,
        })
        .from(companyRoles),
    ),
  ]);

  const customMap = new Map(customRoleRows.map((r) => [r.key, r]));

  return memberRows.map((row) => {
    let permissions = permissionsFor(row.role);
    let roleName = roleLabel(row.role);
    if (!builtinRole(row.role)) {
      const custom = customMap.get(row.role);
      if (custom?.isActive) {
        permissions = sanitizePermissions(custom.permissions);
        roleName = custom.name;
      } else {
        permissions = permissionsFor("viewer");
        roleName = row.role;
      }
    }
    return {
      userId: row.userId,
      name: row.name,
      email: row.email,
      role: row.role,
      roleName,
      permissions,
      posPinHash: row.posPinHash,
      banned: row.banned,
    };
  });
}

export async function listPosShiftCashiersAction() {
  return guard(async () => {
    const ctx = await requirePermission("pos.sell");
    const [members, tenantData] = await Promise.all([
      loadCompanyMembersWithRoles(ctx.company.id),
      withCompanyReadOnly(ctx.company.id, async (tx) => {
        const [employeeRows, openSessions] = await Promise.all([
          tx
            .select({
              userId: employees.userId,
              name: employees.name,
              position: employees.position,
              employmentStatus: employees.employmentStatus,
            })
            .from(employees),
          tx
            .select({
              id: cashSessions.id,
              userId: cashSessions.userId,
            })
            .from(cashSessions)
            .where(
              and(
                eq(cashSessions.companyId, ctx.company.id),
                eq(cashSessions.status, "open"),
              ),
            ),
        ]);
        return { employeeRows, openSessions };
      }),
    ]);

    const employeeByUser = new Map(
      tenantData.employeeRows
        .filter((e): e is typeof e & { userId: string } => Boolean(e.userId))
        .map((e) => [e.userId, e]),
    );
    const openSessionByUser = new Map(
      tenantData.openSessions.map((s) => [s.userId, s.id]),
    );

    const cashiers: PosShiftCashierOption[] = members
      .filter((m) => {
        if (m.banned) return false;
        if (!m.permissions.includes("pos.sell")) return false;
        const emp = employeeByUser.get(m.userId);
        if (emp && emp.employmentStatus !== "active") return false;
        return true;
      })
      .map((m) => {
        const emp = employeeByUser.get(m.userId);
        const hasPin = Boolean(m.posPinHash);
        const canSkipPin = canSwitchWithoutPin({
          targetHasPin: hasPin,
          targetPermissions: m.permissions,
          actorPermissions: ctx.permissions,
        });
        const openSessionId = openSessionByUser.get(m.userId) ?? null;
        return {
          userId: m.userId,
          name: emp?.name || m.name,
          email: m.email,
          position: emp?.position ?? null,
          roleName: m.roleName,
          hasPin,
          requiresPin: !canSkipPin,
          hasOpenSession: Boolean(openSessionId),
          openSessionId,
          isCurrent: m.userId === ctx.user.id,
        };
      })
      .sort((a, b) => {
        if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1;
        return a.name.localeCompare(b.name, "id-ID");
      });

    return {
      cashiers,
      currentOpenSessionId: openSessionByUser.get(ctx.user.id) ?? null,
      canManagePins:
        can(ctx, "settings.manage") || can(ctx, "users.manage") || can(ctx, "payroll.manage"),
      canSession: can(ctx, "pos.session"),
    };
  });
}

const setPinSchema = z.object({
  targetUserId: z.string().min(1),
  pin: z.string().trim().max(12).nullable().optional(),
});

export async function setCashierPosPinAction(input: z.input<typeof setPinSchema>) {
  return guard(async () => {
    const ctx = await requirePermission("pos.sell");
    const data = parseInput(setPinSchema, input);

    const isManager =
      can(ctx, "settings.manage") || can(ctx, "users.manage") || can(ctx, "payroll.manage");
    if (!isManager && data.targetUserId !== ctx.user.id) {
      throw new AppError("FORBIDDEN", "Hanya manajer/admin yang dapat mengatur PIN kasir lain.");
    }

    const cleanPin = data.pin?.trim() || "";
    if (cleanPin && !isValidPosPinFormat(cleanPin)) {
      throw new AppError("VALIDATION", "PIN kasir harus terdiri dari 4 sampai 6 digit angka.");
    }

    const [targetMember] = await db
      .select({ id: member.id })
      .from(member)
      .where(
        and(
          eq(member.organizationId, ctx.company.id),
          eq(member.userId, data.targetUserId),
        ),
      )
      .limit(1);
    if (!targetMember) {
      throw new AppError("NOT_FOUND", "Karyawan/anggota tidak ditemukan di perusahaan ini.");
    }

    const nextHash = cleanPin ? hashPosPin(cleanPin) : null;
    await setMemberPosPinHash(targetMember.id, nextHash);

    await withCompany(ctx.company.id, (tx) =>
      writeAudit(tx, {
        companyId: ctx.company.id,
        userId: ctx.user.id,
        action: cleanPin ? "pos.cashier_pin.set" : "pos.cashier_pin.clear",
        entityType: "member",
        entityId: data.targetUserId,
        after: { targetUserId: data.targetUserId, hasPin: Boolean(cleanPin) },
      }),
    );

    revalidatePath("/app/pos");
    return { targetUserId: data.targetUserId, hasPin: Boolean(cleanPin) };
  });
}

const switchShiftSchema = z.object({
  targetUserId: z.string().min(1),
  pin: z.string().trim().max(12).optional(),
  mode: z.enum(["switch", "handover"]).default("switch"),
  closeCountedCash: z.union([z.string(), z.number()]).optional(),
  handoverOpeningCash: z.union([z.string(), z.number()]).optional(),
  differenceReason: z.string().max(300).optional(),
});

export async function switchPosShiftAction(input: z.input<typeof switchShiftSchema>) {
  return guard(async () => {
    const ctx = await requirePermissionInModule("pos.sell", "pos");
    const data = parseInput(switchShiftSchema, input);

    if (data.targetUserId === ctx.user.id) {
      return { switchedTo: ctx.user.id, name: ctx.user.name, mode: data.mode };
    }

    const members = await loadCompanyMembersWithRoles(ctx.company.id);
    const target = members.find((m) => m.userId === data.targetUserId);
    if (!target || target.banned || !target.permissions.includes("pos.sell")) {
      throw new AppError("VALIDATION", "Karyawan yang dipilih tidak memiliki akses kasir POS.");
    }

    const hasPin = Boolean(target.posPinHash);
    if (hasPin) {
      if (!data.pin || !verifyPosPin(data.pin, target.posPinHash)) {
        throw new AppError("VALIDATION", "PIN kasir salah. Periksa kembali PIN 4–6 digit.");
      }
    } else if (
      !canSwitchWithoutPin({
        targetHasPin: false,
        targetPermissions: target.permissions,
        actorPermissions: ctx.permissions,
      })
    ) {
      throw new AppError(
        "FORBIDDEN",
        "Akun ini memerlukan PIN kasir untuk pergantian shift. Atur PIN terlebih dahulu.",
      );
    }

    if (data.mode === "handover" && !can(ctx, "pos.session")) {
      throw new AppError("FORBIDDEN", "Anda tidak memiliki izin tutup/buka sesi kas untuk oper shift.");
    }

    const targetEmployeeName = await withCompany(ctx.company.id, async (tx) => {
      const [emp] = await tx
        .select({ name: employees.name, employmentStatus: employees.employmentStatus })
        .from(employees)
        .where(
          and(
            eq(employees.companyId, ctx.company.id),
            eq(employees.userId, target.userId),
          ),
        )
        .limit(1);
      if (emp && emp.employmentStatus !== "active") {
        throw new AppError("VALIDATION", "Karyawan tidak berstatus aktif.");
      }

      if (data.mode === "handover") {
        const currentSession = await getOpenCashSession(tx, ctx.company.id, ctx.user.id);
        let closedId: string | null = null;
        if (currentSession) {
          const countedValue = data.closeCountedCash ?? 0;
          const preview = await previewCashSession(tx, {
            companyId: ctx.company.id,
            userId: ctx.user.id,
            sessionId: currentSession.id,
          });
          const locked = await issueSessionCloseToken(tx, {
            companyId: ctx.company.id,
            userId: ctx.user.id,
            sessionId: currentSession.id,
            counted: countedValue,
            expected: toDb(preview.expected),
          });
          const verified = await verifySessionCloseToken(tx, {
            companyId: ctx.company.id,
            userId: ctx.user.id,
            sessionId: currentSession.id,
            counted: countedValue,
            token: locked.token,
          });
          await closeCashSession(tx, {
            companyId: ctx.company.id,
            userId: ctx.user.id,
            sessionId: currentSession.id,
            countedCash: countedValue,
            expectedGuard: verified.expected,
            notes: `Oper shift ke ${emp?.name || target.name}`,
            differenceReason: data.differenceReason,
          });
          closedId = currentSession.id;
        }

        const targetOpenSession = await getOpenCashSession(tx, ctx.company.id, target.userId);
        if (!targetOpenSession) {
          await openCashSession(tx, {
            companyId: ctx.company.id,
            userId: target.userId,
            branchId: currentSession?.branchId ?? null,
            openingCash: data.handoverOpeningCash ?? data.closeCountedCash ?? 0,
          });
        }

        await writeAudit(tx, {
          companyId: ctx.company.id,
          userId: ctx.user.id,
          action: "pos.shift.handover",
          entityType: "cash_session",
          entityId: closedId ?? ctx.session.id,
          after: {
            fromUserId: ctx.user.id,
            toUserId: target.userId,
            closedSessionId: closedId,
          },
        });
      } else {
        await writeAudit(tx, {
          companyId: ctx.company.id,
          userId: ctx.user.id,
          action: "pos.shift.switch",
          entityType: "session",
          entityId: ctx.session.id,
          after: { fromUserId: ctx.user.id, toUserId: target.userId },
        });
      }

      return emp?.name || target.name;
    });

    // Pindahkan sesi Better Auth aktif ke user kasir penerus lewat domain Platform.
    await switchAuthSessionUser(ctx.session.id, target.userId);

    revalidatePath("/app/pos");
    revalidatePath("/app/pos/sesi");

    return {
      switchedTo: target.userId,
      name: targetEmployeeName,
      mode: data.mode,
    };
  });
}
