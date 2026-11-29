import { NextRequest } from "next/server";
import { z } from "zod";
import { withApiError } from "@/lib/api-error";
import { AppError } from "@/lib/errors";
import { withCompany } from "@/db/tenant";
import { requireAuth } from "@/lib/session";
import { assertCan, moduleForPermission } from "@/lib/permissions";
import { assertModuleEnabled } from "@/lib/modules";
import { parseInput } from "@/lib/action-validation";
import { ATTACHMENT_ENTITY_TYPES, attachmentPermissionsFor } from "@/lib/attachments";
import { ATTACHMENT_MAX_BYTES, saveAttachment } from "@/server/attachments";

export const runtime = "nodejs";

async function POSTHandler(request: NextRequest) {
  // Autentikasi dan batas body diperiksa SEBELUM multipart diparse;
  // request anonim tidak boleh memaksa server membuffer body besar.
  const ctx = await requireAuth();
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(contentLength) && contentLength > ATTACHMENT_MAX_BYTES + 512 * 1024) {
    throw new AppError("VALIDATION", "Ukuran lampiran maksimal 5 MB.");
  }
  const form = await request.formData();
  const file = form.get("file");
  if (!(file instanceof File)) {
    throw new AppError("VALIDATION", "Pilih berkas lampiran terlebih dahulu.");
  }
  if (file.size > ATTACHMENT_MAX_BYTES) {
    throw new AppError("VALIDATION", "Ukuran lampiran maksimal 5 MB.");
  }
  const fields = parseInput(
    z.object({
      entityType: z.enum(ATTACHMENT_ENTITY_TYPES),
      entityId: z.string().uuid(),
    }),
    {
      entityType: String(form.get("entityType") ?? ""),
      entityId: String(form.get("entityId") ?? ""),
    },
  );
  // Dokumen gudang memakai izin gudang; jurnal/beban tetap akuntansi.
  const permissions = attachmentPermissionsFor(fields.entityType);
  assertCan(ctx, permissions.write);
  const moduleKey = moduleForPermission(permissions.write);
  if (moduleKey) assertModuleEnabled(ctx.enabledModules, moduleKey);
  const buffer = Buffer.from(await file.arrayBuffer());
  if (buffer.length === 0) throw new AppError("VALIDATION", "Lampiran kosong.");
  const data = await withCompany(ctx.company.id, (tx) =>
    saveAttachment(tx, {
      companyId: ctx.company.id,
      userId: ctx.user.id,
      entityType: fields.entityType,
      entityId: fields.entityId,
      fileName: file.name,
      mimeType: file.type,
      contentBase64: buffer.toString("base64"),
    }),
  );
  return Response.json({ ok: true, data });
}

export const POST = withApiError(POSTHandler);
