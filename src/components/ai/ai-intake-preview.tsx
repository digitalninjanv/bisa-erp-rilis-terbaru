"use client";

import type { AiIntakeResponse } from "@/server/ai/intake";

export function AiIntakePreview({ response }: { response: AiIntakeResponse }) {
  if (response.docType === "gudang_receipt") {
    return (
      <div className="space-y-2 text-[12px]">
        <div className="grid grid-cols-2 gap-2 rounded-md border border-border p-2 text-[11px]">
          <div>
            <span className="text-muted-foreground">Pemasok (OCR):</span>{" "}
            <span className="font-medium">{response.result.extracted.supplierName || "—"}</span>
            {response.result.matchedSupplier ? (
              <div className="text-[10px] text-tone-green">Cocok: {response.result.matchedSupplier.name}</div>
            ) : (
              <div className="text-[10px] text-amber-600">Belum cocok — pilih manual</div>
            )}
          </div>
          <div>
            <span className="text-muted-foreground">No. Faktur:</span>{" "}
            <span className="font-medium">{response.result.extracted.invoiceNumber || "—"}</span>
            <div className="text-muted-foreground">Tanggal: {response.result.extracted.documentDate || "—"}</div>
          </div>
        </div>
        <div className="rounded-md border border-border">
          <div className="border-b border-border bg-muted/40 px-2.5 py-1.5 text-[11px] font-semibold">
            Baris Barang ({response.result.matchedLines.length})
          </div>
          <div className="divide-y divide-border">
            {response.result.matchedLines.map((line) => (
              <div key={line.lineNumber} className="px-2.5 py-1.5 text-[11px]">
                <div className="flex justify-between gap-2 font-medium">
                  <span className="truncate">{line.rawName}</span>
                  <span className="num shrink-0">
                    {line.qty} × Rp{line.unitPrice.toLocaleString("id-ID")}
                  </span>
                </div>
                {line.matchedProduct ? (
                  <div className="text-[10px] text-tone-green">
                    Cocok ({line.matchedProduct.matchedBy}): {line.matchedProduct.sku} — {line.matchedProduct.name}
                  </div>
                ) : (
                  <div className="text-[10px] text-amber-600">Belum cocok di katalog</div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (response.docType === "gudang_catalog") {
    return (
      <div className="space-y-2 text-[11px]">
        <div className="rounded-md border border-border p-2">
          <span className="text-muted-foreground">Total produk terbaca:</span>{" "}
          <span className="font-semibold">{response.result.extracted.items.length} item</span>
          {response.result.matchedExistingCount > 0 ? (
            <span className="ml-2 text-amber-600">
              ({response.result.matchedExistingCount} mirip produk sudah ada)
            </span>
          ) : null}
        </div>
        <div className="divide-y divide-border rounded-md border border-border">
          {response.result.extracted.items.slice(0, 12).map((item, idx) => (
            <div key={idx} className="flex justify-between gap-2 px-2.5 py-1.5">
              <span className="truncate font-medium">{item.name}</span>
              <span className="num shrink-0 text-muted-foreground">
                Beli Rp{(item.costPrice ?? 0).toLocaleString("id-ID")}
              </span>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (response.docType === "gudang_opname") {
    const matchedCount = response.result.matchedLines.filter((l) => l.matchedProduct).length;
    return (
      <div className="space-y-2 text-[11px]">
        <div className="rounded-md border border-border p-2">
          <span className="font-semibold">{matchedCount}</span> dari{" "}
          <span className="font-semibold">{response.result.matchedLines.length}</span> baris cocok dengan katalog produk.
        </div>
        <div className="divide-y divide-border rounded-md border border-border">
          {response.result.matchedLines.map((line, idx) => (
            <div key={idx} className="flex justify-between gap-2 px-2.5 py-1.5">
              <span className="truncate">
                {line.matchedProduct ? `${line.matchedProduct.sku} — ${line.matchedProduct.name}` : line.rawName}
              </span>
              <span className="num shrink-0 font-semibold">Qty: {line.physicalQty}</span>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (response.docType === "akuntansi_bank") {
    return (
      <div className="space-y-2 text-[11px]">
        <div className="rounded-md border border-border p-2">
          <div>
            <span className="text-muted-foreground">Bank:</span>{" "}
            <span className="font-medium">{response.result.extracted.bankName || "—"}</span>
            {" • "}
            <span className="font-semibold">{response.result.extracted.lines.length} baris mutasi</span>
          </div>
        </div>
        <div className="divide-y divide-border rounded-md border border-border">
          {response.result.extracted.lines.slice(0, 12).map((line, idx) => (
            <div key={idx} className="flex justify-between gap-2 px-2.5 py-1.5">
              <div className="min-w-0">
                <div className="truncate font-medium">{line.description}</div>
                <div className="text-[10px] text-muted-foreground">{line.date}</div>
              </div>
              <div className="num shrink-0 text-right font-semibold">
                {line.credit > 0 ? `+Rp${line.credit.toLocaleString("id-ID")}` : `-Rp${line.debit.toLocaleString("id-ID")}`}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (response.docType === "akuntansi_journal") {
    return (
      <div className="space-y-2 text-[11px]">
        <div className="rounded-md border border-border p-2">
          <div className="font-medium">{response.result.extracted.description}</div>
          <div className="text-muted-foreground">Tanggal: {response.result.extracted.documentDate || "—"}</div>
        </div>
        <div className="divide-y divide-border rounded-md border border-border">
          {response.result.matchedLines.map((line, idx) => (
            <div key={idx} className="flex justify-between gap-2 px-2.5 py-1.5">
              <div className="min-w-0">
                <div className="truncate font-medium">
                  {line.matchedAccount ? `${line.matchedAccount.code} — ${line.matchedAccount.name}` : line.accountHint}
                </div>
                {!line.matchedAccount ? (
                  <div className="text-[10px] text-amber-600">Pilih akun manual di form</div>
                ) : null}
              </div>
              <div className="num shrink-0">
                {line.debit > 0 ? `D Rp${line.debit.toLocaleString("id-ID")}` : `K Rp${line.credit.toLocaleString("id-ID")}`}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (response.docType === "hr_employee_id") {
    const ext = response.result.extracted;
    return (
      <div className="space-y-2 rounded-md border border-border p-2.5 text-[12px]">
        <div className="flex justify-between">
          <span className="text-muted-foreground">Nama Lengkap:</span>
          <span className="font-semibold">{ext.fullName}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">NIK:</span>
          <span className="num font-medium">{ext.nik || "—"}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">Tgl Lahir:</span>
          <span>{ext.birthDate || "—"}</span>
        </div>
        {ext.address ? (
          <div>
            <span className="text-muted-foreground">Alamat:</span> {ext.address}
          </div>
        ) : null}
      </div>
    );
  }

  // akuntansi_expense & hr_claim
  const ext = response.result.extracted;
  return (
    <div className="space-y-2 rounded-md border border-border p-2.5 text-[12px]">
      <div className="flex justify-between">
        <span className="text-muted-foreground">Vendor / Toko:</span>
        <span className="font-medium">{ext.vendorName || "—"}</span>
      </div>
      <div className="flex justify-between">
        <span className="text-muted-foreground">Tanggal:</span>
        <span className="font-medium">{ext.documentDate || "—"}</span>
      </div>
      <div className="flex justify-between">
        <span className="text-muted-foreground">Total:</span>
        <span className="num font-semibold">Rp{ext.grandTotal.toLocaleString("id-ID")}</span>
      </div>
      <div>
        <span className="text-muted-foreground">Keperluan:</span> <span>{ext.description}</span>
      </div>
      <div>
        <span className="text-muted-foreground">Saran Akun Beban:</span>{" "}
        {response.result.suggestedAccount ? (
          <span className="font-medium text-tone-green">
            {response.result.suggestedAccount.code} — {response.result.suggestedAccount.name}
          </span>
        ) : (
          <span className="text-amber-600">Pilih manual di form</span>
        )}
      </div>
    </div>
  );
}
