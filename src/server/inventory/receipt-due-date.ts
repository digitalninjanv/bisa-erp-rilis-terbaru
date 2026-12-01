/**
 * GUD-12: jatuh tempo penerimaan dibekukan saat posting.
 *
 * Sebelumnya AP menghitung ulang tanggal terima + termin pemasok setiap
 * kali dibaca, sehingga perubahan termin menggeser aging historis. Helper
 * ini memakai tanggal faktur (bila ada) + termin pemasok/default
 * perusahaan dan menyimpannya di header penerimaan.
 */
import { and, eq } from "drizzle-orm";
import type { Tx } from "@/db";
import { suppliers } from "@/db/schema";
import { purchaseDueDate } from "@/lib/due-date";
import { getCompanySettingsRow } from "@/server/settings";

export async function resolveReceiptDueDate(
  tx: Tx,
  input: {
    companyId: string;
    source: string;
    supplierId: string | null;
    paymentAccountId: string | null;
    supplierInvoiceDate?: string | null;
    date: string;
    dueDate?: string | null;
  },
): Promise<string | null> {
  if (input.dueDate) return input.dueDate;
  if (input.source !== "purchase" || input.paymentAccountId || !input.supplierId) {
    return null;
  }
  const [supplierTerm] = await tx
    .select({ paymentTermDays: suppliers.paymentTermDays })
    .from(suppliers)
    .where(
      and(
        eq(suppliers.companyId, input.companyId),
        eq(suppliers.id, input.supplierId),
      ),
    )
    .limit(1);
  const settings = await getCompanySettingsRow(tx, input.companyId);
  const termDays =
    supplierTerm?.paymentTermDays ?? settings?.payableDefaultTermDays ?? 30;
  return purchaseDueDate({
    invoiceDate: input.supplierInvoiceDate,
    documentDate: input.date,
    termDays,
    hasPayable: true,
  });
}
