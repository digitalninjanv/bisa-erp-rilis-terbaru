# Status Remediasi Menyeluruh — 30 November 2026

Rencana: `2026-11-30-full-system-remediation-plan.md`
Sumber temuan: `audit/full-system/2026-11-30-audit-menyeluruh.md`
Sifat: working tree, **tanpa commit**. Migrasi 0095–0100 aditif.

## Status per fase

| Fase | Status | Catatan |
|---|---|---|
| 0 — baseline & dokumen | selesai | baseline dicatat; dokumen status dibuat |
| 1 — P0 uang/stok | selesai | PAY-01, POS-01, POS-02 + test regresi |
| 2 — P1 akuntansi/payroll | selesai | ACC-01…ACC-12, PAY-01…PAY-10 |
| 3 — P1 keamanan/import/gudang/POS | selesai | SEC-01/04/05/06/08/09, IMP-01…04, INV-01…04, POS-01…08 |
| 4 — P2/P3 UI/operasional | selesai sebagian besar | UX-01…12, 15, 16, 18, 20…22; ACC-06…09/14; HR-11…15 |
| 5 — fitur keputusan produk/infra | belum | vendor bill/landed/RFQ/multi-currency/OCR, worker, observability, retensi |

## Temuan yang sudah diperbaiki + test

### P0
- **PAY-01** — idempotensi pembayaran per attempt; retry/double-submit satu jurnal; pay→void→pay dan void run. `tests/integration/payroll-reverse.test.ts`.
- **POS-01** — kredit terpakai tidak bisa di-void; refund laci mencakup AR payment tunai; wajib sesi kas. `tests/integration/pos-audit-2026-11-30.test.ts`.
- **POS-02** — void penerimaan ditolak untuk sale berretur/non-completed; refund dibatasi sisa kewajiban; tombol disembunyikan lewat `hasPostedReturn`. Test yang sama.

### Akuntansi
- **ACC-01** — satu fungsi ambang approval dipakai posting langsung, simpan draf, dan posting draf; draf di atas ambang `pending`. `tests/integration/journal-approval.test.ts`.
- **ACC-02** — unmatch mutasi bank membalik jurnal sistem otomatis; jurnal kedua ditolak bila yang lama masih aktif. `tests/integration/bank-reconciliation.test.ts`.
- **ACC-03** — klaim idempotensi setelah cek periode; void di periode tertutup memakai tanggal hari ini. `tests/integration/audit-acc-03-period-closed-reversal.test.ts`.
- **ACC-04** — kontrol Utang memasukkan beban terutang + pembayarannya. `tests/integration/fix-r2-sisa-angka.test.ts`.
- **ACC-05** — reversal closing tahun `locked` wajib owner + alasan. `tests/integration/fix-p1-workflow.test.ts`.
- **ACC-06** — sign-off rekonsiliasi memverifikasi saldo buku vs saldo koran (toleransi 0,005); match/unmatch/create/auto-match terkunci setelah sign-off; owner reopen dengan alasan + audit. `bank-reconciliation.test.ts`.
- **ACC-07** — fingerprint transaksi identik memakai urutan `#2`, `#3`; impor ulang file yang sama tetap duplikat. `bank-reconciliation.test.ts`.
- **ACC-08** — mapping `retained_earnings` (300002) + fallback aman; tutup buku memakai Laba Ditahan. `tests/unit/chart-template.test.ts`, `tests/integration/a27-b6-chart-template.test.ts`.
- **ACC-09** — `createdBy` tetap maker; `postedBy`/`approvedBy` terpisah; histori menampilkan dan memfilter maker. Migrasi 0100. `journal-approval.test.ts`.
- **ACC-11** — akun kas/bank nonaktif tetap di arus kas, ringkasan, dashboard, dan daftar Kas & bank; pemilih/posting tetap aktif. `tests/integration/acc-11-inactive-cash-reports.test.ts`.
- **ACC-12** — sebagian: form akun baru hanya IDR + peringatan; API/akun lama non-IDR tetap didukung sampai keputusan multi-currency.
- **ACC-14** — constraint DB `journal_lines_debit_nonnegative`/`credit_nonnegative` (NOT VALID) + test insert negatif ditolak. Migrasi 0100.

### Payroll
- **PAY-02** — kasbon di-clamp ke gaji bersih setelah PPh/BPJS + peringatan.
- **PAY-03** — cuti tak berbayar mengurangi dasar BPJS/PPh; snapshot `wage`/`fullWage`/`unpaidLeave`.
- **PAY-04** — hanya draf THR yang dipakai yang di-`consumed`; sisanya diaudit.
- **PAY-05** — final pay memakai bulan/tahun termination; mode pelengkap bila run reguler sudah dibayar.
- **PAY-06** — prorata karyawan baru berdasarkan hari kerja.
- **PAY-07** — preflight memperingatkan batas JP tahun berjalan yang belum dikonfirmasi (tidak menyemai angka 2026 yang belum terverifikasi).
- **PAY-08** — komponen terminasi manual + alasan wajib + audit; perlakuan pajak manual.
- **PAY-09** — relasi `employees.user_id`; revoke akses berbasis relasi + `users.manage`; migrasi 0099.
- **PAY-10** — batas TER inklusif menutup celah 1 rupiah; tabel kosong/tidak mencakup menghasilkan error, bukan 0%.
- Test: `payroll-reverse`, `payroll-remediation`, `payroll-indonesia`, `employee-advances`, `hr-audit-remediation`.

### Keamanan
- **SEC-01** — lockout 2FA per akun di DB (5 gagal / 15 menit) untuk web dan POS native; tidak reset saat password benar sebelum 2FA; audit + 429.
- **SEC-04** — nomor rekening bank dimasker di payload client.
- **SEC-05** — redaksi HPP/gaji di audit trail sesuai izin.
- **SEC-06** — pembaca body berbatas untuk login/pair/enroll/sync/lampiran; izin lampiran diperiksa sebelum buffer.
- **SEC-08** — trust device opt-in 7 hari; `company_settings.require_two_factor`; migrasi 0099.
- **SEC-09** — audit ekspor untuk 20 route + test.
- Test: `two-factor-policy`, `two-factor-lockout`, `pos-two-factor-policy`, `request-body`, `audit-redaction`, `pos-api-hardening`, `attachments-route-permission`, `audit-export`.

### POS
- **POS-03** — `expectedTotal` dibandingkan setelah lock; `price_conflict`.
- **POS-04** — metode duplikat/array berlebih ditolak; change hanya dari baris ber-nominal.
- **POS-05** — kelompok harga terikat pelanggan atau izin `pos.discount` + audit override.
- **POS-06** — promo divalidasi server dari `promotionId`+versi; redemption diaudit; tidak masuk ambang diskon manual.
- **POS-07** — gerbang offline: stok, ambang diskon, kelompok harga, utang tidak diantrekan, total wajib ada.
- **POS-08** — settle wajib snapshot harga lengkap dan selalu membandingkan total.
- Test: `pos-audit-2026-11-30`, `pos-offline-queue-gate`, `pos-offline-local-quote`, `pos-promotions`, `pos-quote-parity`.

### Impor & gudang
- **IMP-01** — guard batch/serial memakai flag produk tersimpan; delta batch/serial ditolak.
- **IMP-02** — mode set wajib stok terisi; penurunan memakai biaya buku.
- **IMP-03** — sel kosong tidak menimpa harga/status/catatan (presence flag).
- **IMP-04** — resume impor parsial + cancel dengan konfirmasi.
- **INV-01** — semantik opname `current` + teks UI selaras + test count→sale→submit.
- **INV-02/03** — recompute AVCO setelah opname dan selisih transfer.
- **INV-04** — idempotensi refund/apply-credit/replacement retur pemasok.
- **GUD-23** — penurunan stok impor dinilai biaya buku + `stockProvided`.
- Test: `gudang-import-inv-remediation`, `import-resume-partial`, `opname-approval`, `supplier-returns`, `inventory-void-import`.

### HR
- **HR-11** — snapshot identitas/PTKP di baris `employee_identity` saat run; slip/rekap/detail membaca snapshot; run lama fallback live.
- **HR-12** — rekap setoran memuat pinjaman, bruto pajak, JKP terpisah; total setoran tanpa JKP; halaman detail dan ekspor memakai sumber yang sama.
- **HR-13** — preview dan posting memakai engine server yang sama; wizard menampilkan seluruh komponen.
- **HR-14** — ekspor run void ditolak 409; slip/cetak dan detail diberi tanda DIBATALKAN.
- **HR-15** — absensi harian memuat semua record; bulk-fill hanya saat record lengkap.
- Test: `tests/integration/hr-audit-remediation.test.ts`.

### UI/UX
- **UX-01** — PartyCombobox server-search (debounce, maks 20) menggantikan select master besar.
- **UX-02** — `useUnsavedChangesGuard` + baseline seluruh field + beforeunload + konfirmasi internal.
- **UX-03** — `TableScroll` fokusabel (tabIndex, role region, aria-label) di tabel lebar.
- **UX-04** — hint form 10px → 11px (bukan nota thermal).
- **UX-05** — konfirmasi bulk approval dengan jumlah/nominal/jenis.
- **UX-06** — kartu mobile untuk PO, pemasok, COA, nilai persediaan, payroll, cuti/lembur.
- **UX-07** — target sentuh 44px di aksi form/modal, 36px desktop.
- **UX-08** — `Field` + `ErrorSummary` pada penerimaan/transfer/opname/pembayaran.
- **UX-09** — ProductPicker ARIA combobox/listbox + live region.
- **UX-10** — gate prasyarat penerimaan.
- **UX-11** — AccountCombobox dipakai konsisten.
- **UX-12** — loading/error boundary pada POS, gudang, laporan, buku besar.
- **UX-15** — modal tidak autofocus input pertama; opt-in `autoFocusFirst`.
- **UX-16** — error page dengan `reset` + tombol Coba lagi/Kembali.
- **UX-18** — empty state membedakan belum ada data vs filter tidak cocok + reset.
- **UX-20** — aksi primer detail penerimaan sesuai status.
- **UX-21** — StatusBadge resmi untuk status lokal.
- **UX-22** — ARIA Field diteruskan ke Money/Qty/Percent/Date input.
- Test: `ui-ux-remediation`, `ux12-route-states`, `error-boundaries`, `form-field-standard`, `status-label`, E2E `ui-ux-remediation` 10/10.

### Dokumen & operasional
- **DOC-01** — banner snapshot bertanggal pada `docs/worflow.md`, `AUDIT_ERP.md`, `docs/ARCHITECTURE.md`.
- **OPS-01/OPS-05** — env E2E dimuat dari `.env.local`; flag localhost/insecure diset.
- **ACC-10** — ekspor jurnal berhenti dengan error eksplisit, bukan terpotong.
- **OPS-06** — `pnpm build` tetap menjalankan `tsc`; flag Next didokumentasikan.

## Sisa yang butuh keputusan produk/infra

| Area | Temuan | Alasan belum dikerjakan |
|---|---|---|
| Akuntansi | ACC-13 PPN/SPT, ACC-12 multi-currency penuh | butuh desain pajak/valas |
| POS | POS-09 snapshot perangkat, POS-10 voucher acak, POS-11 limit refund laci, POS-12 multi-tab | butuh keputusan produk/kontrak terminal |
| Keamanan | SEC-02 kuota/AV/retensi lampiran, SEC-03 enkripsi PII, SEC-07 runtime DB role | butuh infra (object storage/AV/KMS/role DB) |
| Operasional | OPS-02 worker/queue, OPS-03 metrics/tracing/alert, OPS-07 retensi audit | butuh infra + kebijakan retensi |
| Performa | PERF-01 load test 100k+ produk | butuh data/benchmark produksi |
| UI | UX-13/14/17/19 | kosmetik/rute, bukan risiko |
| HR | backfill snapshot run lama, halaman rekap per program, arsip ekspor void | butuh keputusan backfill/format arsip |
| Fitur | vendor bill/3-way, landed cost, RFQ, reorder per gudang, budget/cost center, e-Faktur | roadmap produk |
| AI/OCR | OCR MVP penerimaan | menunggu API key/tier, retensi, kebijakan PII |

### Impor stok Accurate (1 Des 2026)

- Tab Produk menerima **Impor Barang & Jasa dengan Saldo Awal per
  Gudang**: `Gudang Saldo Awal`, `Satuan Saldo Awal`, `Nilai Satuan`,
  `Per Tanggal`, SKU berulang antar-gudang, konversi satuan kemasan.
- Jurnal saldo awal per tanggal; mode setel ditolak untuk multi-gudang;
  biaya 0 wajib konfirmasi; baris lanjutan lintas batch tetap diproses.
- Riset & rincian: `audit/full-system/2026-12-01-accurate-import-format.md`
  dan `audit/remediation/2026-12-01-accurate-import-stock.md`.
- Test: `accurate-stock-import`, `accurate-stock-multigudang`,
  regresi impor, unit 1405, integration 1258.

### Ergonomi harian (1 Des 2026)

- **Ctrl+K** kini menampilkan grup **Aksi cepat** (kasir, penerimaan, PO,
  jurnal, piutang) di atas daftar halaman; aksi hanya muncul bila
  halamannya terjangkau peran/modul.
- Pencarian palet juga menemukan **pelanggan** dan **pemasok** (nama,
  kode, telepon), dengan tautan langsung ke detail.
- **Pilihan terakhir** gudang tujuan dan akun pembayaran di form
  penerimaan, serta akun pembayaran di form piutang/utang, dipulihkan
  per pengguna/perusahaan. Nilai hanya dipakai bila id masih ada di
  daftar opsi; default server tetap menjadi fallback.
- **PartyCombobox** menampilkan tautan “Tambah pemasok/pelanggan baru”
  saat pencarian tidak menemukan hasil, mengurangi jalan buntu.
- Test: `palette`, `remembered-choice`, `palette-entities`, E2E
  `daily-usability` (Ctrl+K + pemulihan gudang).

## Verifikasi akhir (1 Des 2026)

| Gerbang | Hasil |
|---|---|
| `pnpm typecheck` | lulus |
| `pnpm lint` | 0 error, 9 warning lama |
| `pnpm test` | 168 file / **1405 test lulus** |
| `pnpm test:integration` | 166 file / **1258 test lulus** |
| `pnpm build` | lulus (`next build` + `tsc`) |
| E2E subset (harian/UI/security/penerimaan/offline/table-form/impor) | **19/19 + impor & harian 4/4** |
| `pnpm audit --prod --audit-level=high` | no known vulnerabilities |
| Migrasi | 0095–0100 diterapkan ke DB uji; 0099–0100 ke DB kerja lokal |

Catatan lingkungan: DB uji demo kehilangan mapping `other_income` (drift lama, bukan akibat perubahan); mapping templat 710005 dipulihkan secara non-destruktif sebelum verifikasi. Tidak ada reseed destruktif.

## Perintah verifikasi ulang

```bash
export BISA_TEST_DATABASE_URL='postgres://app_user:appdev@localhost:5433/bisa_pos_native_test'
export BISA_TEST_DIRECT_URL='postgres://erp:erpdev@localhost:5433/bisa_pos_native_test'
pnpm typecheck
pnpm lint
pnpm test
pnpm test:integration
pnpm build
pnpm test:e2e e2e/daily-usability.spec.ts e2e/ui-ux-remediation.spec.ts \
  e2e/table-form-guard.spec.ts e2e/security-headers.spec.ts \
  e2e/penerimaan-workflow.spec.ts e2e/pos-offline.spec.ts
```

Full E2E resmi tetap memerlukan `BISA_E2E_RESEED=1` pada DB demo yang disetujui.
