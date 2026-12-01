-- GUD-05: satukan saldo klaim retur pemasok. Sebelum perbaikan, kredit
-- retur yang dipakai sebagai sumber dana pembayaran utang menaikkan
-- party_credits.used_amount tanpa menaikkan supplier_returns.resolved_amount.
-- Data lama karena itu dapat menampilkan klaim yang sudah terpakai sebagai
-- masih utuh. Naikkan header ke pemakaian kredit yang nyata (dibatasi nilai
-- klaim), lalu selaraskan sisi sebaliknya untuk resolusi yang tercatat di
-- header tetapi belum tercermin di dokumen kredit.
UPDATE supplier_returns AS sr
SET
  resolved_amount = LEAST(sr.credit_amount, pc.used_amount),
  status = CASE
    WHEN sr.status IN ('void', 'draft', 'resolved') THEN sr.status
    WHEN LEAST(sr.credit_amount, pc.used_amount) >= sr.credit_amount THEN 'resolved'
    WHEN pc.used_amount > 0 THEN 'partially_resolved'
    ELSE sr.status
  END
FROM party_credits AS pc
WHERE pc.company_id = sr.company_id
  AND pc.party_type = 'supplier'
  AND pc.party_id = sr.supplier_id
  AND pc.origin_label = 'Retur ' || sr.number
  AND pc.status <> 'void'
  AND sr.status <> 'void'
  AND pc.used_amount > sr.resolved_amount;--> statement-breakpoint
UPDATE party_credits AS pc
SET
  used_amount = LEAST(pc.amount, sr.resolved_amount),
  status = CASE
    WHEN LEAST(pc.amount, sr.resolved_amount) >= pc.amount THEN 'settled'
    ELSE 'open'
  END
FROM supplier_returns AS sr
WHERE pc.company_id = sr.company_id
  AND pc.party_type = 'supplier'
  AND pc.party_id = sr.supplier_id
  AND pc.origin_label = 'Retur ' || sr.number
  AND pc.status <> 'void'
  AND sr.status <> 'void'
  AND sr.resolved_amount > pc.used_amount;
