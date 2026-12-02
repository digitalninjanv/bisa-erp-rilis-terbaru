import type {
  AkuntansiBankExtraction,
  AkuntansiExpenseExtraction,
  AkuntansiJournalExtraction,
  GudangCatalogExtraction,
  GudangOpnameExtraction,
  GudangReceiptExtraction,
  HrEmployeeIdExtraction,
} from "./schemas";

function round2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

export function normalizeIsoDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    return isValidCalendarDate(y, m, d) ? trimmed : null;
  }
  const dmy = trimmed.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/);
  if (dmy) {
    const d = Number(dmy[1]);
    const m = Number(dmy[2]);
    let y = Number(dmy[3]);
    if (dmy[3].length === 2) {
      const currentTwoDigit = new Date().getUTCFullYear() % 100;
      y = y <= currentTwoDigit + 10 ? 2000 + y : 1900 + y;
    }
    if (!isValidCalendarDate(y, m, d)) return null;
    return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }
  return null;
}

export function verifyGudangReceiptMath(
  data: GudangReceiptExtraction,
): { normalized: GudangReceiptExtraction; warnings: string[] } {
  const warnings: string[] = [];
  let sumLines = 0;

  const lines = data.lines.map((line, index) => {
    const expectedLineTotal = round2(line.qty * line.unitPrice - (line.discountAmount ?? 0));
    sumLines += expectedLineTotal;
    if (
      typeof line.lineTotal === "number" &&
      Math.abs(line.lineTotal - expectedLineTotal) > 100
    ) {
      warnings.push(
        `Baris ${index + 1} (${line.rawName}): total tercetak ${line.lineTotal.toLocaleString("id-ID")} berbeda dengan hitungan ${expectedLineTotal.toLocaleString("id-ID")}.`,
      );
    }
    return {
      ...line,
      lineNumber: line.lineNumber ?? index + 1,
      lineTotal: line.lineTotal ?? expectedLineTotal,
    };
  });

  const discountTotal = data.discountTotal ?? 0;
  const taxAmount = data.taxAmount ?? 0;
  const computedGrand = round2(sumLines - discountTotal + taxAmount);

  if (
    typeof data.grandTotal === "number" &&
    Math.abs(data.grandTotal - computedGrand) > 500
  ) {
    warnings.push(
      `Grand total faktur (${data.grandTotal.toLocaleString("id-ID")}) berbeda dengan jumlah baris + pajak (${computedGrand.toLocaleString("id-ID")}). Harap periksa kembali.`,
    );
  }

  const documentDate = normalizeIsoDate(data.documentDate);
  if (data.documentDate && !documentDate) {
    warnings.push(`Format tanggal dokumen "${data.documentDate}" tidak dikenali.`);
  }

  const dueDate = normalizeIsoDate(data.dueDate);

  if ((data.confidence ?? 1) < 0.65) {
    warnings.push("Tingkat keyakinan OCR rendah — pastikan seluruh angka & nama barang dicek ulang.");
  }

  return {
    normalized: {
      ...data,
      documentDate,
      dueDate,
      subtotal: data.subtotal ?? round2(sumLines),
      grandTotal: data.grandTotal ?? computedGrand,
      lines,
    },
    warnings,
  };
}

export function verifyAkuntansiExpenseMath(
  data: AkuntansiExpenseExtraction,
): { normalized: AkuntansiExpenseExtraction; warnings: string[] } {
  const warnings: string[] = [];
  const documentDate = normalizeIsoDate(data.documentDate);
  if (data.documentDate && !documentDate) {
    warnings.push(`Format tanggal struk "${data.documentDate}" tidak dikenali.`);
  }

  if (typeof data.subtotal === "number" && typeof data.taxAmount === "number") {
    const computed = round2(data.subtotal + data.taxAmount);
    if (Math.abs(data.grandTotal - computed) > 500) {
      warnings.push(
        `Total struk (${data.grandTotal.toLocaleString("id-ID")}) berbeda dengan subtotal + pajak (${computed.toLocaleString("id-ID")}).`,
      );
    }
  }

  if ((data.confidence ?? 1) < 0.65) {
    warnings.push("Tingkat keyakinan OCR rendah — pastikan nominal & tanggal struk dicek ulang.");
  }

  return {
    normalized: {
      ...data,
      documentDate,
    },
    warnings,
  };
}

export function verifyGudangCatalog(
  data: GudangCatalogExtraction,
): { normalized: GudangCatalogExtraction; warnings: string[] } {
  const warnings: string[] = [];
  const items = data.items.map((item) => ({
    ...item,
    name: item.name.trim(),
    sku: item.sku?.trim() || null,
    barcode: item.barcode?.trim() || null,
  }));
  if ((data.confidence ?? 1) < 0.65) {
    warnings.push("Tingkat keyakinan OCR rendah — periksa daftar harga sebelum diimpor.");
  }
  return { normalized: { ...data, items }, warnings };
}

export function verifyGudangOpname(
  data: GudangOpnameExtraction,
): { normalized: GudangOpnameExtraction; warnings: string[] } {
  const warnings: string[] = [];
  const countDate = normalizeIsoDate(data.countDate);
  if ((data.confidence ?? 1) < 0.65) {
    warnings.push("Tingkat keyakinan OCR rendah — pastikan angka qty fisik dicek ulang.");
  }
  return { normalized: { ...data, countDate }, warnings };
}

export function verifyAkuntansiBank(
  data: AkuntansiBankExtraction,
): { normalized: AkuntansiBankExtraction; warnings: string[]; csvText: string } {
  const warnings: string[] = [];
  const endingDate = normalizeIsoDate(data.endingDate);
  const lines = data.lines.map((line, i) => {
    const iso = normalizeIsoDate(line.date);
    if (!iso) {
      warnings.push(`Baris ${i + 1}: format tanggal "${line.date}" tidak dikenali.`);
    }
    return {
      ...line,
      date: iso ?? line.date,
    };
  });

  if ((data.confidence ?? 1) < 0.65) {
    warnings.push("Tingkat keyakinan OCR rendah — periksa nominal debit/kredit mutasi bank.");
  }

  // Build standard CSV compatible with ImportStatementForm (tanggal,keterangan,jumlah,referensi)
  const csvRows = ["tanggal,keterangan,jumlah,referensi"];
  for (const line of lines) {
    const netAmount = round2((line.credit ?? 0) - (line.debit ?? 0));
    const safeDesc = `"${line.description.replace(/"/g, '""')}"`;
    const safeRef = `"${(line.reference ?? "").replace(/"/g, '""')}"`;
    csvRows.push(`${line.date},${safeDesc},${netAmount},${safeRef}`);
  }

  return {
    normalized: { ...data, endingDate, lines },
    warnings,
    csvText: csvRows.join("\n"),
  };
}

export function verifyAkuntansiJournalMath(
  data: AkuntansiJournalExtraction,
): { normalized: AkuntansiJournalExtraction; warnings: string[] } {
  const warnings: string[] = [];
  const documentDate = normalizeIsoDate(data.documentDate);
  const totalDebit = round2(data.lines.reduce((s, l) => s + (l.debit ?? 0), 0));
  const totalCredit = round2(data.lines.reduce((s, l) => s + (l.credit ?? 0), 0));

  if (Math.abs(totalDebit - totalCredit) > 1) {
    warnings.push(
      `Jurnal belum seimbang: Total Debit (${totalDebit.toLocaleString("id-ID")}) ≠ Total Kredit (${totalCredit.toLocaleString("id-ID")}).`,
    );
  }
  if ((data.confidence ?? 1) < 0.65) {
    warnings.push("Tingkat keyakinan OCR rendah — periksa akun & nominal jurnal.");
  }

  return { normalized: { ...data, documentDate }, warnings };
}

export function verifyHrEmployeeId(
  data: HrEmployeeIdExtraction,
): { normalized: HrEmployeeIdExtraction; warnings: string[] } {
  const warnings: string[] = [];
  const nik = data.nik?.replace(/\D/g, "") || null;
  if (nik && nik.length !== 16) {
    warnings.push(`NIK terbaca ${nik.length} digit (standar KTP Indonesia 16 digit) — harap cek ulang.`);
  }
  if ((data.confidence ?? 1) < 0.65) {
    warnings.push("Tingkat keyakinan OCR rendah — periksa ejaan nama & NIK.");
  }
  return {
    normalized: {
      ...data,
      nik,
      birthDate: normalizeIsoDate(data.birthDate),
    },
    warnings,
  };
}
