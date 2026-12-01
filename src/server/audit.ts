import { and, count, desc, eq, gte, lte, notInArray } from "drizzle-orm";
import { db, type Tx } from "@/db";
import { auditLog, member, user } from "@/db/schema";
import { withCompany } from "@/db/tenant";

/**
 * SEC-05: field biaya (HPP) dan angka gaji adalah data level-field.
 * `redact.cost=true` menyembunyikan nilai biaya dari snapshot audit;
 * `redact.salary=true` menyembunyikan angka gaji pada entitas payroll/HR.
 * Redaksi dilakukan di server sebelum baris meninggalkan modul ini —
 * bukan hanya di komponen tampilan.
 */
export type AuditRedaction = {
  cost?: boolean;
  salary?: boolean;
};

export const REDACTED_AUDIT_VALUE = "[disembunyikan]";

const COST_AUDIT_FIELD =
  /^(cost|cost_?price|hpp|unit_?cost|average_?cost|avg_?cost|total_?cost|inventory_?value|stock_?value|cogs)$/i;

/** Nama field yang jelas-jelas angka gaji, di entitas apa pun. */
const SALARY_AUDIT_FIELD =
  /^(salary|base_?salary|gross_?salary|net_?salary|total_?net|take_?home_?pay|net_?pay|wage|wages|hourly_?rate|daily_?rate|allowance|allowances|deduction|deductions|pph_?21|total_?pph_?21|bpjs|total_?statutory_?employee|total_?employer_?contributions|total_?advance_?deductions|total_?loan_?deductions|thr|bonus|overtime)$/i;

/** Entitas payroll/HR: field netral seperti `amount` juga angka gaji. */
const SALARY_AUDIT_ENTITY_TYPES = new Set([
  "employee",
  "employee_advance",
  "employee_loan",
  "payroll_component_draft",
  "payroll_run",
  "reimbursement_claim",
]);
const SALARY_ENTITY_AMOUNT_FIELD = /^(amount|total|paid_?amount|remaining_?amount)$/i;

function redactObject(value: Record<string, unknown>, redaction: AuditRedaction): Record<string, unknown> {
  const hidden: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (redaction.cost && COST_AUDIT_FIELD.test(key)) {
      hidden[key] = REDACTED_AUDIT_VALUE;
      continue;
    }
    if (redaction.salary && SALARY_AUDIT_FIELD.test(key)) {
      hidden[key] = REDACTED_AUDIT_VALUE;
      continue;
    }
    hidden[key] = redactAuditValue(child, redaction);
  }
  return hidden;
}

export function redactAuditValue(value: unknown, redaction: AuditRedaction): unknown {
  if (Array.isArray(value)) return value.map((item) => redactAuditValue(item, redaction));
  if (value && typeof value === "object") {
    return redactObject(value as Record<string, unknown>, redaction);
  }
  return value;
}

function redactAuditRow<T extends { entityType: string; before: unknown; after: unknown }>(
  row: T,
  redaction: AuditRedaction,
): T {
  const salaryEntity = SALARY_AUDIT_ENTITY_TYPES.has(row.entityType);
  const effective: AuditRedaction = {
    cost: redaction.cost,
    salary: redaction.salary,
  };
  // Field netral (`amount`, `total`) hanya dianggap gaji pada entitas
  // payroll/HR; pada entitas lain field itu tetap terlihat.
  const redactWithAmounts = (value: unknown): unknown => {
    if (!salaryEntity || !redaction.salary) return value;
    if (Array.isArray(value)) return value.map(redactWithAmounts);
    if (value && typeof value === "object") {
      const mapped: Record<string, unknown> = {};
      for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
        if (SALARY_ENTITY_AMOUNT_FIELD.test(key)) mapped[key] = REDACTED_AUDIT_VALUE;
        else mapped[key] = redactWithAmounts(child);
      }
      return mapped;
    }
    return value;
  };
  return {
    ...row,
    before: redactWithAmounts(redactAuditValue(row.before, effective)),
    after: redactWithAmounts(redactAuditValue(row.after, effective)),
  };
}

/**
 * SIM-2 S7 (REM-03, menutup SEC-09 untuk permukaan per-record): riwayat
 * perubahan SATU record master dari audit_log — terfilter tepat per
 * (entityType, entityId), terbaru dulu, berpaginasi server. Dipakai
 * seksi "Riwayat perubahan" di detail produk & akun (penampil pihak
 * punya jalurnya sendiri di master-data.ts).
 */
export async function listEntityAuditTrail(
  tx: Tx,
  companyId: string,
  entityType: string,
  entityId: string,
  opts: { page?: number; pageSize?: number; redact?: AuditRedaction } = {},
) {
  const page = Math.max(1, opts.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, opts.pageSize ?? 20));
  const where = and(
    eq(auditLog.companyId, companyId),
    eq(auditLog.entityType, entityType),
    eq(auditLog.entityId, entityId),
  );
  const [totalRow] = await tx.select({ value: count() }).from(auditLog).where(where);
  const rows = await tx
    .select({
      id: auditLog.id,
      action: auditLog.action,
      entityType: auditLog.entityType,
      entityId: auditLog.entityId,
      userId: auditLog.userId,
      before: auditLog.before,
      after: auditLog.after,
      createdAt: auditLog.createdAt,
    })
    .from(auditLog)
    .where(where)
    .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  const visibleRows = opts.redact
    ? rows.map((row) => redactAuditRow(row, opts.redact!))
    : rows;
  return { rows: visibleRows, total: totalRow?.value ?? 0, page, pageSize };
}

export async function writeAudit(
  tx: Tx,
  input: {
    companyId: string;
    userId?: string | null;
    action: string;
    entityType: string;
    entityId?: string | null;
    before?: unknown;
    after?: unknown;
    requestId?: string;
    ip?: string;
  },
): Promise<void> {
  await tx.insert(auditLog).values({
    companyId: input.companyId,
    userId: input.userId ?? null,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId ?? null,
    before: input.before ?? null,
    after: input.after ?? null,
    requestId: input.requestId,
    ip: input.ip,
  });
}

/**
 * Entity audit milik domain HR/payroll. Feed audit perusahaan tidak boleh
 * menampilkannya kepada pembaca yang hanya punya izin akuntansi; HR-01
 * dan CORE-06 menunjukkan metadata/nominal karyawan dapat bocor lewat
 * feed lintas domain.
 */
export const HR_AUDIT_ENTITY_TYPES = [
  "attendance",
  "department",
  "employee",
  "employee_advance",
  "employee_loan",
  "job_position",
  "leave_request",
  "leave_type",
  "overtime_request",
  "payroll_component_draft",
  "payroll_minimum_wage",
  "payroll_ptkp_status",
  "payroll_run",
  "payroll_statutory_parameter",
  "payroll_statutory_program",
  "payroll_statutory_settings",
  "payroll_ter_bracket",
  "reimbursement_claim",
  "work_shift",
] as const;

export type CompanyAuditRow = {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  userId: string | null;
  userName: string | null;
  before: unknown;
  after: unknown;
  ip: string | null;
  createdAt: Date;
};

/**
 * Audit trail tingkat perusahaan (bukan per record). Sumbernya audit_log
 * yang sama dengan seksi riwayat per master — menampilkan aktor, aksi,
 * entitas, perubahan before/after, dan alamat IP. Filter tanggal
 * memakai waktu lokal perusahaan (WIB) agar konsisten dengan layar.
 */
export async function listCompanyAuditTrail(
  tx: Tx,
  companyId: string,
  opts: {
    from?: string;
    to?: string;
    action?: string;
    entityType?: string;
    userId?: string;
    /** Sembunyikan entity domain yang tidak boleh dilihat aktor. */
    excludeEntityTypes?: readonly string[];
    /** SEC-05: sembunyikan HPP/angka gaji dari snapshot before/after. */
    redact?: AuditRedaction;
    page?: number;
    pageSize?: number;
  } = {},
) {
  const page = Math.max(1, opts.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, opts.pageSize ?? 50));
  const visibility =
    opts.excludeEntityTypes && opts.excludeEntityTypes.length > 0
      ? notInArray(auditLog.entityType, [...opts.excludeEntityTypes])
      : undefined;
  const visibleWhere = visibility
    ? and(eq(auditLog.companyId, companyId), visibility)
    : eq(auditLog.companyId, companyId);
  const conditions = [visibleWhere];
  if (opts.from) {
    conditions.push(gte(auditLog.createdAt, new Date(`${opts.from}T00:00:00+07:00`)));
  }
  if (opts.to) {
    conditions.push(lte(auditLog.createdAt, new Date(`${opts.to}T23:59:59.999+07:00`)));
  }
  if (opts.action) conditions.push(eq(auditLog.action, opts.action));
  if (opts.entityType) conditions.push(eq(auditLog.entityType, opts.entityType));
  if (opts.userId) conditions.push(eq(auditLog.userId, opts.userId));
  const where = and(...conditions);

  const [totalRow] = await tx.select({ value: count() }).from(auditLog).where(where);
  const rows = await tx
    .select({
      id: auditLog.id,
      action: auditLog.action,
      entityType: auditLog.entityType,
      entityId: auditLog.entityId,
      userId: auditLog.userId,
      userName: user.name,
      before: auditLog.before,
      after: auditLog.after,
      ip: auditLog.ip,
      createdAt: auditLog.createdAt,
    })
    .from(auditLog)
    .leftJoin(user, eq(auditLog.userId, user.id))
    .where(where)
    .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  const [actions, entityTypes, actors] = await Promise.all([
    tx
      .selectDistinct({ value: auditLog.action })
      .from(auditLog)
      .where(visibleWhere)
      .orderBy(auditLog.action),
    tx
      .selectDistinct({ value: auditLog.entityType })
      .from(auditLog)
      .where(visibleWhere)
      .orderBy(auditLog.entityType),
    tx
      .selectDistinct({ id: auditLog.userId, name: user.name })
      .from(auditLog)
      .leftJoin(user, eq(auditLog.userId, user.id))
      .where(visibleWhere)
      .orderBy(user.name),
  ]);

  return {
    rows: (opts.redact
      ? (rows as CompanyAuditRow[]).map((row) => redactAuditRow(row, opts.redact!))
      : (rows as CompanyAuditRow[])),
    total: totalRow?.value ?? 0,
    page,
    pageSize,
    actions: actions.map((row) => row.value),
    entityTypes: entityTypes.map((row) => row.value),
    actors: actors.filter((row): row is { id: string; name: string } => Boolean(row.id && row.name)),
  };
}

/**
 * SEC-01: catat peristiwa lockout 2FA ke audit_log setiap perusahaan
 * tempat akun itu menjadi anggota. Dipanggil dari bridge login POS
 * native; kegagalan audit tidak boleh menggagalkan respons keamanan
 * (route membungkusnya dengan catch + log).
 */
export async function auditTwoFactorLockout(input: {
  userId: string;
  failedAttempts: number;
  retryAfterSeconds: number;
  lockedUntil?: Date | null;
}): Promise<void> {
  const memberships = await db
    .select({ companyId: member.organizationId })
    .from(member)
    .where(eq(member.userId, input.userId));
  await Promise.all(
    memberships.map(({ companyId }) =>
      withCompany(companyId, (tx) =>
        writeAudit(tx, {
          companyId,
          userId: input.userId,
          action: "auth.two_factor_locked",
          entityType: "user",
          entityId: input.userId,
          after: {
            failedAttempts: input.failedAttempts,
            retryAfterSeconds: input.retryAfterSeconds,
            lockedUntil: input.lockedUntil?.toISOString() ?? null,
          },
        }),
      ),
    ),
  );
}
