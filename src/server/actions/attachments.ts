"use server";

import { z } from "zod";
import { withCompany, withCompanyReadOnly } from "@/db/tenant";
import { requireAuth } from "@/lib/session";
import { assertCan, can, moduleForPermission } from "@/lib/permissions";
import { assertModuleEnabled } from "@/lib/modules";
import { guard } from "@/lib/errors";
import { parseInput } from "@/lib/action-validation";
import { attachmentPermissionsFor } from "@/lib/attachments";
import { deleteAttachment, getAttachmentEntityType } from "@/server/attachments";

export async function deleteAttachmentAction(input: { id: string }) {
  return guard(async () => {
    const ctx = await requireAuth();
    const data = parseInput(z.object({ id: z.string().uuid() }), input);
    // Jenis entitas menentukan izin: lampiran gudang tidak boleh dihapus
    // oleh pemegang izin akuntansi dan sebaliknya.
    const entityType = await withCompanyReadOnly(ctx.company.id, (tx) =>
      getAttachmentEntityType(tx, ctx.company.id, data.id),
    );
    const permissions = attachmentPermissionsFor(entityType);
    assertCan(ctx, permissions.write);
    const moduleKey = moduleForPermission(permissions.write);
    if (moduleKey) assertModuleEnabled(ctx.enabledModules, moduleKey);
    await withCompany(ctx.company.id, (tx) =>
      deleteAttachment(tx, {
        companyId: ctx.company.id,
        userId: ctx.user.id,
        id: data.id,
        canManage: can(ctx, permissions.manage),
      }),
    );
    return { id: data.id };
  });
}
