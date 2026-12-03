import { and, eq, ne } from "drizzle-orm";
import type { Tx } from "@/db";
import { normalizeUnitCode } from "@/lib/nomenclature";
import { accounts, products, stockReceipts, suppliers } from "@/db/schema";
import type {
  AkuntansiExpenseExtraction,
  AkuntansiJournalExtraction,
  GudangCatalogExtraction,
  GudangOpnameExtraction,
  GudangReceiptExtraction,
} from "./schemas";

function normalizeText(value: string | null | undefined): string {
  return (value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenSimilarity(a: string, b: string): number {
  const na = normalizeText(a);
  const nb = normalizeText(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.length >= 4 && nb.length >= 4 && (na.includes(nb) || nb.includes(na))) return 0.85;
  const setA = new Set(na.split(" ").filter((t) => t.length > 1));
  const setB = new Set(nb.split(" ").filter((t) => t.length > 1));
  if (setA.size === 0 || setB.size === 0) return 0;
  let overlap = 0;
  for (const token of setA) {
    if (setB.has(token)) overlap++;
  }
  return overlap / Math.max(setA.size, setB.size);
}

export type MatchedSupplier = {
  id: string;
  code: string;
  name: string;
  score: number;
};

export type MatchedGudangLine = {
  lineNumber: number;
  rawName: string;
  skuOrBarcode: string | null;
  qty: number;
  unit: string | null;
  unitPrice: number;
  discountAmount: number;
  lineTotal: number;
  matchedProduct: {
    id: string;
    sku: string;
    barcode: string | null;
    name: string;
    costPrice: string;
    score: number;
    matchedBy: "barcode" | "sku" | "name";
  } | null;
};

export type GudangReceiptMatchedResult = {
  extracted: GudangReceiptExtraction;
  matchedSupplier: MatchedSupplier | null;
  matchedLines: MatchedGudangLine[];
  duplicateWarning: string | null;
};

export async function matchGudangReceiptEntities(
  tx: Tx,
  companyId: string,
  extracted: GudangReceiptExtraction,
): Promise<GudangReceiptMatchedResult> {
  const activeSuppliers = await tx
    .select({
      id: suppliers.id,
      code: suppliers.code,
      name: suppliers.name,
      taxId: suppliers.taxId,
    })
    .from(suppliers)
    .where(and(eq(suppliers.companyId, companyId), eq(suppliers.isActive, true)));

  let matchedSupplier: MatchedSupplier | null = null;
  if (extracted.supplierTaxId) {
    const cleanTax = extracted.supplierTaxId.replace(/\D/g, "");
    const byTax = cleanTax
      ? activeSuppliers.find((s) => s.taxId && s.taxId.replace(/\D/g, "") === cleanTax)
      : undefined;
    if (byTax) {
      matchedSupplier = { id: byTax.id, code: byTax.code, name: byTax.name, score: 1 };
    }
  }
  if (!matchedSupplier && extracted.supplierName) {
    let best: MatchedSupplier | null = null;
    for (const sup of activeSuppliers) {
      const score = tokenSimilarity(extracted.supplierName, sup.name);
      if (score >= 0.5 && (!best || score > best.score)) {
        best = { id: sup.id, code: sup.code, name: sup.name, score };
      }
    }
    matchedSupplier = best;
  }

  let duplicateWarning: string | null = null;
  if (extracted.invoiceNumber?.trim()) {
    const invNo = extracted.invoiceNumber.trim();
    const existing = await tx
      .select({ id: stockReceipts.id, number: stockReceipts.number })
      .from(stockReceipts)
      .where(
        and(
          eq(stockReceipts.companyId, companyId),
          eq(stockReceipts.supplierInvoiceNumber, invNo),
          ne(stockReceipts.status, "void"),
          ...(matchedSupplier ? [eq(stockReceipts.supplierId, matchedSupplier.id)] : []),
        ),
      )
      .limit(1);
    if (existing.length > 0) {
      duplicateWarning = `Nomor faktur "${invNo}" sudah pernah dicatat pada penerimaan ${existing[0].number}.`;
    }
  }

  const activeProducts = await tx
    .select({
      id: products.id,
      sku: products.sku,
      barcode: products.barcode,
      name: products.name,
      costPrice: products.costPrice,
    })
    .from(products)
    .where(and(eq(products.companyId, companyId), eq(products.isActive, true)));

  const matchedLines: MatchedGudangLine[] = extracted.lines.map((line, idx) => {
    let matchedProduct: MatchedGudangLine["matchedProduct"] = null;
    const code = line.skuOrBarcode?.trim();

    if (code) {
      const byBarcode = activeProducts.find(
        (p) => p.barcode && p.barcode.toLowerCase() === code.toLowerCase(),
      );
      if (byBarcode) {
        matchedProduct = { ...byBarcode, score: 1, matchedBy: "barcode" };
      } else {
        const bySku = activeProducts.find(
          (p) => p.sku.toLowerCase() === code.toLowerCase(),
        );
        if (bySku) {
          matchedProduct = { ...bySku, score: 1, matchedBy: "sku" };
        }
      }
    }

    if (!matchedProduct) {
      let bestScore = 0;
      let bestProd: (typeof activeProducts)[number] | null = null;
      for (const prod of activeProducts) {
        const score = tokenSimilarity(line.rawName, prod.name);
        if (score >= 0.45 && score > bestScore) {
          bestScore = score;
          bestProd = prod;
        }
      }
      if (bestProd) {
        matchedProduct = { ...bestProd, score: bestScore, matchedBy: "name" };
      }
    }

    return {
      lineNumber: line.lineNumber ?? idx + 1,
      rawName: line.rawName,
      skuOrBarcode: line.skuOrBarcode ?? null,
      qty: line.qty,
      unit: line.unit ?? null,
      unitPrice: line.unitPrice,
      discountAmount: line.discountAmount ?? 0,
      lineTotal: line.lineTotal ?? line.qty * line.unitPrice - (line.discountAmount ?? 0),
      matchedProduct,
    };
  });

  return {
    extracted,
    matchedSupplier,
    matchedLines,
    duplicateWarning,
  };
}

const EXPENSE_CATEGORY_KEYWORDS: Record<string, string[]> = {
  listrik: ["listrik", "pln", "token", "utilitas"],
  air: ["air", "pdam", "utilitas"],
  internet_telepon: ["internet", "wifi", "telepon", "pulsa", "komunikasi"],
  plastik_kemasan: ["plastik", "kemasan", "packing", "perlengkapan", "toko"],
  bbm_transport: ["bbm", "bensin", "transport", "ongkir", "kurir", "kendaraan", "parkir"],
  atk_perlengkapan: ["atk", "alat tulis", "kertas", "perlengkapan", "kantor"],
  kebersihan: ["kebersihan", "sampah", "keamanan"],
  perawatan_perbaikan: ["perawatan", "perbaikan", "service", "pemeliharaan"],
  sewa: ["sewa", "kontrak"],
  lainnya: ["lain", "operasional", "umum"],
};

export type AkuntansiExpenseMatchedResult = {
  extracted: AkuntansiExpenseExtraction;
  suggestedAccount: {
    id: string;
    code: string;
    name: string;
  } | null;
};

export async function matchAkuntansiExpenseEntities(
  tx: Tx,
  companyId: string,
  extracted: AkuntansiExpenseExtraction,
): Promise<AkuntansiExpenseMatchedResult> {
  const expenseAccounts = await tx
    .select({
      id: accounts.id,
      code: accounts.code,
      name: accounts.name,
    })
    .from(accounts)
    .where(
      and(
        eq(accounts.companyId, companyId),
        eq(accounts.isActive, true),
        eq(accounts.isPostable, true),
        eq(accounts.type, "expense"),
      ),
    );

  const keywords = [
    ...(EXPENSE_CATEGORY_KEYWORDS[extracted.suggestedCategory] ?? []),
    ...normalizeText(extracted.description).split(" "),
    ...normalizeText(extracted.vendorName).split(" "),
  ].filter((w) => w.length > 2);

  let best: { id: string; code: string; name: string; score: number } | null = null;
  for (const acc of expenseAccounts) {
    const accNorm = normalizeText(acc.name);
    let score = 0;
    for (const kw of keywords) {
      if (accNorm.includes(kw)) score += 1;
    }
    if (score > 0 && (!best || score > best.score)) {
      best = { ...acc, score };
    }
  }

  return {
    extracted,
    suggestedAccount: best ? { id: best.id, code: best.code, name: best.name } : null,
  };
}

export type GudangCatalogMatchedResult = {
  extracted: GudangCatalogExtraction;
  csvText: string;
  matchedExistingCount: number;
};

export async function matchGudangCatalogEntities(
  tx: Tx,
  companyId: string,
  extracted: GudangCatalogExtraction,
): Promise<GudangCatalogMatchedResult> {
  const existingProducts = await tx
    .select({ sku: products.sku, barcode: products.barcode, name: products.name })
    .from(products)
    .where(eq(products.companyId, companyId));

  let matchedExistingCount = 0;
  const csvRows = ["sku,barcode,nama,kategori,satuan,harga_beli,harga_jual"];

  for (let i = 0; i < extracted.items.length; i++) {
    const item = extracted.items[i];
    const code = item.barcode || item.sku;
    const exists = existingProducts.some(
      (p) =>
        (code && (p.barcode === code || p.sku.toLowerCase() === code.toLowerCase())) ||
        tokenSimilarity(item.name, p.name) >= 0.85,
    );
    if (exists) matchedExistingCount++;

    const sku = item.sku || `AI-${String(i + 1).padStart(3, "0")}`;
    const safe = (v: string | null | undefined) => `"${(v ?? "").replace(/"/g, '""')}"`;
    csvRows.push(
      [
        safe(sku),
        safe(item.barcode),
        safe(item.name),
        safe(item.categoryName || "Umum"),
        safe(item.unitName ? normalizeUnitCode(item.unitName) : normalizeUnitCode(null)),
        String(item.costPrice ?? 0),
        String(item.salePrice ?? item.costPrice ?? 0),
      ].join(","),
    );
  }

  return {
    extracted,
    csvText: csvRows.join("\n"),
    matchedExistingCount,
  };
}

export type GudangOpnameMatchedResult = {
  extracted: GudangOpnameExtraction;
  matchedLines: {
    rawName: string;
    skuOrBarcode: string | null;
    physicalQty: number;
    matchedProduct: { id: string; sku: string; name: string } | null;
  }[];
};

export async function matchGudangOpnameEntities(
  tx: Tx,
  companyId: string,
  extracted: GudangOpnameExtraction,
): Promise<GudangOpnameMatchedResult> {
  const activeProducts = await tx
    .select({ id: products.id, sku: products.sku, barcode: products.barcode, name: products.name })
    .from(products)
    .where(and(eq(products.companyId, companyId), eq(products.isActive, true)));

  const matchedLines = extracted.lines.map((line) => {
    const code = line.skuOrBarcode?.trim();
    let found = code
      ? activeProducts.find(
          (p) =>
            (p.barcode && p.barcode.toLowerCase() === code.toLowerCase()) ||
            p.sku.toLowerCase() === code.toLowerCase(),
        )
      : undefined;

    if (!found) {
      let bestScore = 0;
      for (const prod of activeProducts) {
        const score = tokenSimilarity(line.rawName, prod.name);
        if (score >= 0.5 && score > bestScore) {
          bestScore = score;
          found = prod;
        }
      }
    }

    return {
      rawName: line.rawName,
      skuOrBarcode: line.skuOrBarcode ?? null,
      physicalQty: line.physicalQty,
      matchedProduct: found ? { id: found.id, sku: found.sku, name: found.name } : null,
    };
  });

  return { extracted, matchedLines };
}

export type AkuntansiJournalMatchedResult = {
  extracted: AkuntansiJournalExtraction;
  matchedLines: {
    accountHint: string;
    description: string | null;
    debit: number;
    credit: number;
    matchedAccount: { id: string; code: string; name: string } | null;
  }[];
};

export async function matchAkuntansiJournalEntities(
  tx: Tx,
  companyId: string,
  extracted: AkuntansiJournalExtraction,
): Promise<AkuntansiJournalMatchedResult> {
  const postableAccounts = await tx
    .select({ id: accounts.id, code: accounts.code, name: accounts.name })
    .from(accounts)
    .where(
      and(
        eq(accounts.companyId, companyId),
        eq(accounts.isActive, true),
        eq(accounts.isPostable, true),
      ),
    );

  const matchedLines = extracted.lines.map((line) => {
    let best: { id: string; code: string; name: string; score: number } | null = null;
    for (const acc of postableAccounts) {
      const score = Math.max(
        tokenSimilarity(line.accountHint, acc.name),
        line.accountHint.includes(acc.code) ? 1 : 0,
      );
      if (score >= 0.45 && (!best || score > best.score)) {
        best = { ...acc, score };
      }
    }
    return {
      accountHint: line.accountHint,
      description: line.description ?? null,
      debit: line.debit,
      credit: line.credit,
      matchedAccount: best ? { id: best.id, code: best.code, name: best.name } : null,
    };
  });

  return { extracted, matchedLines };
}
