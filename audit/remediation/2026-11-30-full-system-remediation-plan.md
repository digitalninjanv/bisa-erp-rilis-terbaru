# Rencana Remediasi Menyeluruh — 30 November 2026

Sumber temuan: `audit/full-system/2026-11-30-audit-menyeluruh.md`
Prinsip: uang/stok benar dulu, lalu kontrol & keamanan, lalu UI/operasional; migrasi aditif; TDD untuk cacat; POS terminal tidak diubah kecuali diperlukan untuk temuan server-side.

## Aturan kerja

- Baca dokumen aturan (`BUSINESS_RULES`, `MODULE_BOUNDARIES`, `DATABASE_DESIGN`, `DEVELOPMENT_GUIDE`, `DESIGN-STANDARD-TABLE-FORM`) sebelum mengubah area.
- Jangan mengedit migrasi yang sudah diterapkan; perubahan skema = migrasi baru.
- Setiap perbaikan P0/P1 wajib punya test regresi (unit/integration) dan dijalankan pada DB uji.
- Jangan melemahkan test lama; bila ekspektasi berubah, catat alasannya.
- Satu area = satu pemilik file untuk menghindari konflik subagent.
- Verifikasi akhir: typecheck, lint, unit, integration, build, E2E subset; full E2E hanya dengan reseed resmi.

## Fase 0 — baseline & pengamanan

- [x] Dokumen aturan & desain dibaca ulang.
- [x] Baseline test: 1325 unit, 1179 integration, typecheck/lint/build lulus.
- [x] DB uji `bisa_pos_native_test` tersedia; migrasi terakhir 0098.
- [ ] Buat checkpoint diff (tanpa commit) sebelum perubahan besar.

## Fase 1 — P0 uang/stok

| ID | Perbaikan | File utama | Test |
|---|---|---|---|
| PAY-01 | Idempotency pembayaran payroll per attempt; query pembayaran aktif mengecualikan reversal; void → bayar ulang | `server/hr/payroll-runs.ts`, `server/journal-idempotency.ts` | integration pay→void→pay dan void run |
| POS-01 | Void sale: guard kredit terpakai, refund laci dari AR payment tunai, atau tolak void | `server/pos/sales-void.ts`, `server/pos/receivables.ts` | integration sale kredit → bayar tunai → void |
| POS-02 | Void AR payment: tolak bila sale returned/punya retur posted; hitung refundable | `server/pos/receivables.ts`, UI payment history | integration lunas → retur → void ditolak |

## Fase 2 — P1 kontrol akuntansi & payroll

| ID | Perbaikan | File utama |
|---|---|---|
| ACC-01 | Approval jurnal dipusatkan; draf di atas ambang wajib approved | `actions/accounting/jurnal.ts`, `journal-drafts.ts` |
| ACC-02 | Bank unmatch tidak boleh meninggalkan jurnal yatim; cek jurnal bank_statement | `bank-reconciliation/matching.ts` |
| ACC-03 | Reversal periode tertutup: cek periode sebelum klaim idempotensi / savepoint | `accounting.ts`, `accounting-reversal.ts`, `journal-idempotency.ts` |
| ACC-04 | Kontrol utang memasukkan beban terutang | `reports/control.ts` |
| ACC-05 | Reversal closing tahun locked wajib owner + alasan | `actions/accounting/periode.ts`, `year-end-closing.ts` |
| PAY-02 | Clamp kasbon ke net setelah PPh/BPJS | `employee-advances.ts`, `actions/hr/payroll.ts` |
| PAY-03 | Cuti tak berbayar mengurangi dasar PPh/BPJS | `payroll-indonesia.ts`, `actions/hr/payroll.ts` |
| PAY-04 | Hanya draf THR yang dipakai yang ditandai consumed | `hr/drafts.ts`, `actions/hr/payroll.ts` |
| PAY-05 | Final pay setelah payroll: supplement/clawback atau guard yang jelas | `hr/final-pay.ts`, `actions/hr/payroll.ts` |
| PAY-06 | Prorata karyawan baru | `actions/hr/payroll.ts` |
| PAY-07 | Batas JP 2026/preflight statutory | `lib/payroll/payroll-indonesia-defaults.ts`, `server/payroll-indonesia.ts` |
| PAY-08 | Gate/komponen pesangon, UPMK, UPH, uang cuti | `hr/final-pay.ts` |
| PAY-09 | Revoke akses via relasi user, bukan nama; izin users.manage | schema HR, `member-permissions.ts`, `final-pay.ts` |
| PAY-10 | TER interval tanpa celah; error bila tabel tidak menutup | `lib/payroll/payroll-indonesia.ts`, `server/payroll-indonesia.ts` |

## Fase 3 — P1 keamanan, import, gudang, POS

| ID | Perbaikan | File utama |
|---|---|---|
| SEC-01 | Lockout 2FA per akun di DB; jangan reset saat password benar | `pos/desktop/login/route.ts`, `pair-throttle.ts`, `lib/auth.ts` |
| SEC-05 | Redaksi HPP/gaji di audit trail | `server/audit.ts`, halaman audit |
| SEC-06 | Body limit JSON/multipart + permission sebelum buffer | `api/attachments`, POS login/pair/sync |
| IMP-01 | Guard batch/serial memakai flag produk, bukan file | `actions/import/commit-phases.ts` |
| IMP-02 | Mode set: wajib stok terisi, nilai keluar biaya buku | `apply-imported-stock.ts` (sebagian selesai) |
| IMP-03 | updateExisting tidak menimpa field dengan sel kosong | `import-products.ts`, `commit-phases.ts` |
| IMP-04 | Resume import parsial | `actions/import/rows.ts`, wizard |
| INV-01 | Opname: snapshot vs current diselaraskan; UI/test | `inventory/opname.ts`, review panel |
| INV-02 | Recompute AVCO setelah opname | `inventory/opname.ts` |
| INV-03 | Recompute AVCO setelah selisih transfer | `transfers-receive.ts` |
| INV-04 | Idempotency refund/apply/replacement retur | `supplier-returns/resolutions.ts`, actions |
| POS-03 | Assert expectedTotal di createSale offline | `pos/offline.ts`, `sales-create.ts` |
| POS-04 | Tolak payment method duplikat; change hanya dari applied | `pos/sales-payments.ts` |
| POS-05 | Group harga terikat pelanggan/izin | `pos/quote.ts`, actions |
| POS-06 | PromoId/validasi promo di server | `pos/quote.ts`, terminal promo hook |
| POS-07 | Offline enforcement diskon/stok/kredit | `lib/pos/pos-offline.ts`, terminal checkout |

## Fase 4 — P2/P3 UI & operasional

- TableScroll fokusabel untuk semua tabel lebar.
- Guard draf + baseline field untuk penerimaan/PO/penyesuaian/transfer/retur.
- Target sentuh 44px; `Field`/`ErrorSummary`; `ProductPicker`/`PartyCombobox` ARIA & server-search.
- Kartu mobile untuk PO/pemasok/COA/valuasi/payroll/HR.
- Audit semua route ekspor; attachment quota/AV/retensi; observability metrics/tracing; audit log partisi/arsip.
- Body limit & setup admin creds; MFA wajib role sensitif.
- Perbaiki dokumentasi drift.

## Fase 5 — fitur yang butuh keputusan produk

- Vendor bill/3-way/GRNI, landed cost, RFQ/price list, reorder per gudang + destination PO, multi-currency, budget/cost center, PPh 23/4(2) recap/e-Faktur/SPT, OCR/AI.
- Tidak dieksekusi tanpa keputusan eksplisit; rencana OCR ada di `audit/full-system/2026-11-30-rencana-input-ai-ocr.md`.

## Definition of done per fase

- P0/P1: test regresi merah→hijau, seluruh suite terkait lulus, typecheck/lint/build lulus.
- P2: test/evidence sesuai risiko; tidak ada regresi arsitektur.
- Setiap migrasi baru diterapkan ke DB uji dan dicatat di health test.
- Laporan status diperbarui di `audit/remediation/2026-11-30-full-system-remediation-status.md`.
