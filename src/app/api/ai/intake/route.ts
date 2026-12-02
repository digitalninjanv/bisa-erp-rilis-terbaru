import { NextRequest } from "next/server";
import { z } from "zod";
import { withCompany } from "@/db/tenant";
import { parseInput } from "@/lib/action-validation";
import { AI_DOC_TYPES } from "@/lib/ai-config";
import { withApiError } from "@/lib/api-error";
import { AppError } from "@/lib/errors";
import { assertModuleEnabled } from "@/lib/modules";
import { assertCan } from "@/lib/permissions";
import { readFormDataWithLimit, RequestBodyTooLargeError } from "@/lib/request-body";
import { requireAuth } from "@/lib/session";
import { runAiDocumentIntakeWithDb } from "@/server/ai/intake";
import { ATTACHMENT_MAX_BYTES } from "@/server/attachments";

export const runtime = "nodejs";

const AI_BODY_MAX_BYTES = ATTACHMENT_MAX_BYTES + 512 * 1024;

const intakeFieldsSchema = z.object({
  docType: z.enum(AI_DOC_TYPES),
});

async function assertAiIntakePermission(
  ctx: Awaited<ReturnType<typeof requireAuth>>,
  docType: z.infer<typeof intakeFieldsSchema>["docType"],
): Promise<void> {
  if (docType.startsWith("gudang_")) {
    assertCan(ctx, "inventory.manage");
    assertModuleEnabled(ctx.enabledModules, "gudang");
    return;
  }
  if (docType.startsWith("hr_")) {
    assertCan(ctx, "payroll.manage");
    assertModuleEnabled(ctx.enabledModules, "hr");
    return;
  }
  assertCan(ctx, "accounting.post");
  assertModuleEnabled(ctx.enabledModules, "akuntansi");
}

async function POSTHandler(request: NextRequest) {
  const ctx = await requireAuth();

  const url = new URL(request.url);
  const queryDocType = url.searchParams.get("docType");
  if (queryDocType) {
    const parsedQuery = parseInput(intakeFieldsSchema, { docType: queryDocType });
    await assertAiIntakePermission(ctx, parsedQuery.docType);
  }

  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(contentLength) && contentLength > AI_BODY_MAX_BYTES) {
    throw new AppError("VALIDATION", "Ukuran dokumen maksimal 5 MB.");
  }

  let form: FormData;
  try {
    form = await readFormDataWithLimit(request, AI_BODY_MAX_BYTES);
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      throw new AppError("VALIDATION", "Ukuran dokumen maksimal 5 MB.");
    }
    throw error;
  }

  const fields = parseInput(intakeFieldsSchema, {
    docType: String(form.get("docType") ?? queryDocType ?? ""),
  });
  await assertAiIntakePermission(ctx, fields.docType);

  const file = form.get("file");
  if (!(file instanceof File)) {
    throw new AppError("VALIDATION", "Pilih foto atau PDF dokumen terlebih dahulu.");
  }
  if (file.size > ATTACHMENT_MAX_BYTES) {
    throw new AppError("VALIDATION", "Ukuran dokumen maksimal 5 MB.");
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  if (buffer.length === 0) {
    throw new AppError("VALIDATION", "Dokumen kosong.");
  }

  const data = await runAiDocumentIntakeWithDb(
    (fn) => withCompany(ctx.company.id, fn),
    {
      companyId: ctx.company.id,
      userId: ctx.user.id,
      docType: fields.docType,
      fileName: file.name || "dokumen",
      mimeType: file.type,
      buffer,
    },
  );

  return Response.json(
    { ok: true, data },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export const POST = withApiError(POSTHandler);
