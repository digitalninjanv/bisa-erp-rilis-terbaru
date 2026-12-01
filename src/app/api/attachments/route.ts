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
import { readFormDataWithLimit, RequestBodyTooLargeError } from "@/lib/request-body";
import { ATTACHMENT_MAX_BYTES, saveAttachment } from "@/server/attachments";

export const runtime = "nodejs";

/** Batas multipart = isi berkas + overhead field/boundary. */
const ATTACHMENT_BODY_MAX_BYTES = ATTACHMENT_MAX_BYTES + 512 * 1024;

const attachmentFieldsSchema = z.object({
  entityType: z.enum(ATTACHMENT_ENTITY_TYPES),
  entityId: z.string().uuid(),
});

function fieldsFrom(value: { entityType?: string | null; entityId?: string | null }) {
  return parseInput(attachmentFieldsSchema, {
    entityType: String(value.entityType ?? ""),
    entityId: String(value.entityId ?? ""),
  });
}

async function assertAttachmentWrite(
  ctx: Awaited<ReturnType<typeof requireAuth>>,
  fields: z.infer<typeof attachmentFieldsSchema>,
): Promise<void> {
  // Dokumen gudang memakai izin gudang; jurnal/beban tetap akuntansi.
  const permissions = attachmentPermissionsFor(fields.entityType);
  assertCan(ctx, permissions.write);
  const moduleKey = moduleForPermission(permissions.write);
  if (moduleKey) assertModuleEnabled(ctx.enabledModules, moduleKey);
}

async function POSTHandler(request: NextRequest) {
  // Autentikasi diperiksa SEBELUM multipart diparse; request anonim
  // tidak boleh memaksa server membuffer body besar.
  const ctx = await requireAuth();

  // SEC-06: klien mengirim entityType/entityId di query agar izin dapat
  // diperiksa SEBELUM body multipart dibuffer. Body form tetap divalidasi
  // dan harus cocok dengan query.
  const url = new URL(request.url);
  const queryFields =
    url.searchParams.has("entityType") || url.searchParams.has("entityId")
      ? fieldsFrom({
          entityType: url.searchParams.get("entityType"),
          entityId: url.searchParams.get("entityId"),
        })
      : null;
  if (queryFields) await assertAttachmentWrite(ctx, queryFields);

  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (
    Number.isFinite(contentLength) &&
    contentLength > ATTACHMENT_BODY_MAX_BYTES
  ) {
    throw new AppError("VALIDATION", "Ukuran lampiran maksimal 5 MB.");
  }

  let form: FormData;
  try {
    form = await readFormDataWithLimit(request, ATTACHMENT_BODY_MAX_BYTES);
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      throw new AppError("VALIDATION", "Ukuran lampiran maksimal 5 MB.");
    }
    throw error;
  }
  const file = form.get("file");
  if (!(file instanceof File)) {
    throw new AppError("VALIDATION", "Pilih berkas lampiran terlebih dahulu.");
  }
  if (file.size > ATTACHMENT_MAX_BYTES) {
    throw new AppError("VALIDATION", "Ukuran lampiran maksimal 5 MB.");
  }

  const formFields = fieldsFrom({
    entityType: form.get("entityType") as string | null,
    entityId: form.get("entityId") as string | null,
  });
  if (
    queryFields &&
    (formFields.entityType !== queryFields.entityType ||
      formFields.entityId !== queryFields.entityId)
  ) {
    throw new AppError("VALIDATION", "Data lampiran tidak konsisten dengan permintaan.");
  }
  const fields = queryFields ?? formFields;
  // Fallback untuk klien lama tanpa query: izin tetap diperiksa sebelum
  // isi berkas dibaca menjadi buffer.
  if (!queryFields) await assertAttachmentWrite(ctx, fields);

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
  return Response.json({ ok: true, data }, { headers: { "Cache-Control": "no-store" } });
}

export const POST = withApiError(POSTHandler);
