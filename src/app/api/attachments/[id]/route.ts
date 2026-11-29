import { withApiError } from "@/lib/api-error";
import { withCompanyReadOnly } from "@/db/tenant";
import { requireAuth } from "@/lib/session";
import { assertCan, moduleForPermission } from "@/lib/permissions";
import { assertModuleEnabled } from "@/lib/modules";
import { attachmentPermissionsFor } from "@/lib/attachments";
import { getAttachment, getAttachmentEntityType } from "@/server/attachments";

export const runtime = "nodejs";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function GETHandler(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!UUID_PATTERN.test(id)) {
    return new Response("Lampiran tidak ditemukan.", { status: 404 });
  }
  const ctx = await requireAuth();
  // Baca metadata dulu, gerbang izin, baru muat isi base64 — jangan
  // membaca hingga 5 MB untuk pengguna yang tidak berhak.
  const entityType = await withCompanyReadOnly(ctx.company.id, (tx) =>
    getAttachmentEntityType(tx, ctx.company.id, id),
  );
  // Lampiran gudang dibaca dengan izin lihat gudang; lampiran akuntansi
  // tetap memerlukan izin lihat akuntansi.
  const permissions = attachmentPermissionsFor(entityType);
  assertCan(ctx, permissions.view);
  const moduleKey = moduleForPermission(permissions.view);
  if (moduleKey) assertModuleEnabled(ctx.enabledModules, moduleKey);
  const row = await withCompanyReadOnly(ctx.company.id, (tx) =>
    getAttachment(tx, ctx.company.id, id),
  );
  const bytes = Buffer.from(row.contentBase64, "base64");
  const encoded = encodeURIComponent(row.fileName);
  return new Response(bytes, {
    headers: {
      "Content-Type": row.mimeType,
      "Content-Length": String(bytes.length),
      "Content-Disposition": `attachment; filename*=UTF-8''${encoded}`,
      "Cache-Control": "private, no-store",
    },
  });
}

export const GET = withApiError(GETHandler);
