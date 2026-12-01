# Audit Menyeluruh Bisa ERP — 30 November 2026

Status: **audit read-only + satu perbaikan correctness yang ditemukan saat audit**
Repo: `/home/najib/Downloads/bisa-erp-rilis-terbaru/bisa-erp`
Baseline commit: `29d2536` (working tree memiliki perubahan remediasi Gudang yang belum di-commit)
Metode: pembacaan kode, codegraph, suite unit/integration, build, lint, audit dependensi, E2E, dan riset referensi eksternal.

---

## 1. Ringkasan eksekutif

**Kesimpulan:** fondasi ERP ini **kuat untuk minimarket satu-toko**, tetapi **belum layak produksi penuh untuk payroll/POS berpiutang dan belum layak multi-user/audit tanpa perbaikan kontrol**. Ada **3 P0**: satu pada koreksi pembayaran payroll (status `paid` tanpa arus kas baru) dan dua pada void penjualan/penerimaan piutang (refund laci tidak tercatat, kredit terpakai di-void, double refund setelah retur). Ada pula P1 pada approval jurnal, rekonsiliasi bank, reversal periode tertutup, rekonsiliasi kontrol utang, perhitungan payroll Indonesia, dan 2FA native POS. Jalur inti yang diuji tetap hijau; P0 harus ditutup sebelum go-live.

Kekuatan utamanya adalah disiplin transaksi (satu gerbang jurnal, ledger stok append-only, RLS tenant, idempotensi, audit trail) dan suite test yang luas.

**Kesenjangan utama:**
1. **Payroll Indonesia** — P0 koreksi pembayaran + P1 kasbon, cuti tak berbayar, THR, final pay, JP 2026, TER, dan offboarding.
2. **Kontrol akuntansi** — approval jurnal bisa dilewati lewat draf; rekonsiliasi bank bisa menggandakan jurnal; reversal periode tertutup gagal; rekonsiliasi utang belum memasukkan beban terutang.
3. **Kesiapan operasional/observability** — belum ada metrics/tracing/alert, worker/queue, dan load test produksi.
4. **Efisiensi input & UI** — select native untuk data besar, form panjang tanpa draf/guard, tabel lebar tidak fokusabel, dan 364 pemakaian teks 10px.
5. **Kelengkapan fitur enterprise** — vendor bill/3-way, landed cost, RFQ, reorder per gudang, multi-currency, budget/cost center, PPh 23/4(2) recap, e-Faktur/SPT, bank feed, payment run.
6. **Input dokumen masih manual** — belum ada OCR/AI; ini peluang terbesar untuk mempercepat pekerjaan harian.

**Skor relatif (bukan sertifikasi):**

| Aspek | Nilai | Catatan |
|---|---:|---|
| Integritas stok & jurnal inti | 9/10 | invariant kuat, test luas, 0 mismatch pada DB yang diperiksa |
| Kontrol akuntansi/approval | 6/10 | approval jurnal bisa dilewati draf; bank unmatch/reversal/control gap |
| Keamanan & isolasi tenant | 8/10 | RLS, permission, CSP, rate limit; nomor rekening bocor (fixed), PII at rest, audit export |
| Arsitektur & kualitas kode | 8.5/10 | modular, strict TS, ratchet; beberapa dokumentasi drift |
| POS & kasir | 7/10 | checkout/idempotensi kuat; void piutang P0, offline enforcement & snapshot data |
| Gudang & pembelian | 8/10 | core kuat; vendor bill/landed cost/RFQ belum |
| Akuntansi & laporan | 7.5/10 | laporan kuat; kontrol/approval dan pajak lanjutan belum |
| HR & payroll | 5.5/10 | P0 koreksi pembayaran + P1 kepatuhan/perhitungan; **no-go** |
| UI/UX | 7/10 | standar desain ada; draf, tabel keyboard, target sentuh, select native |
| Kesiapan produksi/ops | 7/10 | CI/health/backup ada; metrics/queue/load test belum |
| AI/OCR input | 2/10 | belum ada; rencana tersedia |

---

## 1.1 Status remediasi (working tree, 30 November 2026)

**P0 tertutup:** PAY-01, POS-01, POS-02 — masing-masing dengan test regresi
(`payroll-reverse.test.ts`, `pos-audit-2026-11-30.test.ts`).

**Verifikasi akhir 30 Nov 2026:** typecheck/lint/build lulus; **1388 unit**,
**1245 integration**, E2E subset **17/17**, `pnpm audit` tanpa advisory.
Rincian: `audit/remediation/2026-11-30-full-system-remediation-status.md`.

| Kelompok | Selesai + test regresi | Sebagian / menunggu keputusan |
|---|---|---|
| Akuntansi | ACC-01…ACC-11, ACC-14 | ACC-12 (UI dibatasi), ACC-13 (PPN/SPT) |
| Payroll | PAY-01…PAY-10 | PAY-07 memilih preflight peringatan, bukan menyemai cap JP 2026 yang belum terverifikasi |
| Keamanan | SEC-01, SEC-04, SEC-05, SEC-06, SEC-08, SEC-09 | SEC-02 (kuota/AV/retensi lampiran), SEC-03 (enkripsi PII), SEC-07 (runtime DB role) |
| POS | POS-01…POS-08 | POS-09…POS-12 (snapshot, voucher, refund, multi-tab) |
| Impor/gudang | IMP-01…IMP-04, INV-01…INV-04, GUD-23 | — |
| HR | HR-11…HR-15 | backfill snapshot run lama, halaman rekap per program, arsip ekspor void |
| UI/UX | UX-01…UX-12, UX-15, UX-16, UX-18, UX-20…UX-22 | UX-13/14/17/19 (kosmetik/rute) |
| Operasional | OPS-01, OPS-05, DOC-01 | OPS-02/03/06/07 (worker, observability, build flag, retensi audit), PERF-01 |

Status terperinci dan perintah verifikasi: `audit/remediation/2026-11-30-full-system-remediation-status.md`.

---

## 2. Ruang lingkup & metode

### 2.1 Yang diaudit

- 109 halaman App Router (`src/app/app/**`), 64 berkas server action, 39 route API, 112 tabel, 99 migrasi, 220 index.
- Modul: POS, Gudang/Pembelian, Akuntansi/Keuangan, HR/Payroll, Pengaturan/Platform, Analisa, Auth/Keamanan, Import/Ekspor, PWA/Offline/Desktop.
- UI/UX: form, tabel, dialog, mobile, aksesibilitas, loading/error, workflow.
- Operasional: CI, health check, migrasi, backup/restore, deploy, observability, dependency.

### 2.2 Alat & bukti

| Alat | Hasil |
|---|---|
| `codegraph_explore` + `rg` + pembacaan kode | peta modul, alur, file:line |
| `pnpm typecheck` | lulus |
| `pnpm lint` | 0 error, 12 warning lama |
| `pnpm test` | **1325 test lulus** (159 file) |
| `pnpm test:integration` | **1179 test lulus** (151 file) |
| `pnpm build` | lulus |
| `pnpm audit --prod --audit-level=high` | **no known vulnerabilities** |
| Playwright E2E | 80 test: 69 lulus, 3 gagal, 8 skipped (tanpa reseed); 2 kegagalan penerimaan sudah diperbaiki di test, 1 kegagalan laporan karena baseline demo tidak kanonis. Subset UI/security/role/a11y: **25/25 lulus**. |
| Coverage tersimpan | lines 92.37%, statements 89.92%, functions 93.83%, branches 79.35% |
| Riset | dokumentasi Gemini API, praktik ERP/PSAK, dokumen internal |
| Workstream paralel | 8 subagent read-only: akuntansi, gudang, POS, HR/payroll, keamanan, UI/UX, import/performance, AI/OCR |

### 2.3 Batasan kejujuran

- Tidak ada akses database produksi; hanya DB demo/dev dan DB uji.
- Tidak ada load test produksi (transaksi/jam, jumlah terminal, volume jurnal).
- Tidak ada pengujian printer/scanner fisik, Electron/Tauri di perangkat nyata, atau bank/QRIS gateway.
- Tidak ada API key Gemini; rencana AI belum diuji dengan dokumen nyata.
- Full E2E resmi memerlukan `BISA_E2E_RESEED=1` (mengembalikan demo ke baseline) dan env yang benar; kami tidak melakukan reseed destruktif pada DB kerja.
- Working tree berisi perubahan remediasi Gudang yang belum di-commit; temuan mengacu pada kondisi kode saat audit, bukan commit bersih.
- Temuan P0/P1 dari workstream akuntansi/HR/POS/import sebagian adalah **analisis jalur kode**, belum semuanya direproduksi di DB. Temuan yang perlu repro ditandai di kolom bukti; jangan menganggapnya sebagai hasil test runtime.
- Full E2E resmi memerlukan reseed demo; kami tidak melakukan reseed destruktif pada DB kerja. Subset UI/security/role/a11y 25/25 lulus.

---

## 3. Peta sistem & metrik

| Item | Jumlah |
|---|---:|
| Halaman App Router | 109 |
| Route API | 39 |
| Berkas server action (`"use server"`) | 64 |
| Tabel database | 112 |
| Migrasi SQL | 99 |
| Index/unique index | 220 |
| Pemanggilan `writeAudit` | 219 |
| Komponen client (`"use client"`) | 214 |
| `<select>` native | 186 |
| Berkas dengan `ConfirmDialog` | 56 |
| Pemakaian `text-[10px]` | 364 |
| Route-level loading/error/not-found | 18 |
| Test file | 340 |
| E2E spec | 24 |

**Arsitektur:** monolit modular Next.js 16 + React 19 + PostgreSQL 18 + Drizzle. Semua mutasi uang/stok lewat domain; halaman membaca lewat fungsi baca atau query satu tabel; tenant lewat `withCompany`/`withCompanyReadOnly`; jurnal lewat `postJournal`; stok lewat `applyStockMovement`; audit lewat `writeAudit`.

---

## 4. Kekuatan yang terverifikasi (jangan dirusak)

1. **Satu gerbang jurnal** `postJournal` + trigger keseimbangan + larangan edit jurnal posted. Reversal, bukan edit/hapus.
2. **Ledger stok append-only**; `stock_on_hand` adalah cache yang diuji sama dengan Σ `stock_movements`.
3. **RLS FORCE + wrapper tenant**; query bisnis tidak langsung dari `db`.
4. **Idempotensi** pada penjualan, penerimaan, retur, dokumen stok, pembayaran, impor; key hidup dalam transaksi yang sama.
5. **Audit trail** 219 titik; guard hapus master; validasi Zod + pesan Indonesia.
6. **Uang Decimal** (`numeric(19,4)`, Decimal.js) dan konversi kemasan terpusat.
7. **Suite test luas** dan coverage tinggi; architecture test menjaga batas modul, ukuran file, dan penulis tabel.
8. **Keamanan dasar**: Better Auth, 2FA, rate limit database, CSP nonce, HSTS, cookie Secure, permission per modul, fresh session untuk operasi sensitif.
9. **Operasional**: health check migrasi, CI multi-job, backup terenkripsi, systemd/Docker, migration runner terpisah.
10. **POS**: keyboard, barcode, hold, offline queue, sesi kas, retur/tukar, piutang, PWA, Electron.

---

## 5. Temuan lintas sistem

Severity: **P0** = blocker total; **P1** = risiko tinggi/uang-stok salah atau gate kualitas tidak berjalan; **P2** = penting, ada workaround; **P3** = kosmetik/teknis.

### P0

| ID | Temuan | Bukti | Dampak | Rekomendasi |
|---|---|---|---|---|
| **PAY-01** | **Void pembayaran payroll lalu bayar ulang dapat menandai run `paid` tanpa jurnal kas baru.** `payPayrollRun` memakai idempotency key tetap `payroll_payment:${run.id}`; `voidPayrollPayment` hanya membuat jurnal pembalik dan tidak menutup/menghapus jurnal asal; `replayJournalIdempotency` mencari key lama tanpa filter status/reversal. Jika dibayar ulang dengan tanggal/akun sama, jurnal asal di-replay (tidak ada kas keluar); jika berbeda, `CONFLICT`. `voidPayrollRun` juga menolak karena jurnal asal masih `posted`. | `src/server/hr/payroll-runs.ts:73-105,107-166,208-225`; `src/server/journal-idempotency.ts:52-117`; `src/server/accounting.ts:529-585`; migrasi `0001_rls_and_guards.sql:71-84` | Status payroll `paid` tidak mencerminkan arus kas; koreksi pembayaran gagal; risiko salah bayar/gaji. | **Diperbaiki:** kunci per attempt `runId:attempt`, pembayaran aktif mengecualikan jurnal yang sudah dibalik, void run berhasil setelah void payment. Test `payroll-reverse.test.ts` (retry, double-submit, pay→void→pay, void run). |
| **POS-01** | **Void penjualan berpiutang tidak mencatat refund laci dari pembayaran piutang, dan dapat mem-void kredit yang sudah terpakai.** `reverseVoidedSaleReceivables` membalik jurnal AR dan memanggil `restorePartyCreditUsage`/`voidOriginPartyCredit` tanpa `assertOriginCreditVoidable`; `recordVoidCashRefund` hanya menghitung `sale_payments` tunai, bukan `party_payments` tunai. | `src/server/pos/sales-void.ts:240-321`; `src/server/pos/receivables.ts:326-339,495`; `src/server/party-credits.ts:214-246` | Kas laci tidak cocok (expectedCash memuat pembayaran yang sudah direfund) dan kredit pelanggan bisa di-void padahal sudah dipakai. | **Diperbaiki:** `assertOriginCreditVoidable` untuk setiap AR payment sebelum posting pembalik; refund laci memuat mutasi kas AR payment tunai; void tanpa sesi tetap ditolak. Test `pos-audit-2026-11-30.test.ts` POS-01. |
| **POS-02** | **Void penerimaan piutang setelah retur dapat menjadi double refund.** `voidReceivablePayment` tidak memeriksa `sales.status`/`sale_returns` posted; UI tetap menampilkan tombol void. | `src/server/pos/receivables.ts:497-550`; `src/server/pos/returns.ts:103-134`; `src/app/app/akuntansi/(akuntansi)/piutang-utang/page.tsx:450-475`; `src/components/akuntansi/payment-form.tsx:658` | Pelanggan menerima refund retur lalu refund lagi dari void payment; kerugian kas. | **Diperbaiki:** server menolak sale non-`completed`/berretur posted dan membatasi refund pada sisa kewajiban; read model menandai `hasPostedReturn` dan tombol void disembunyikan. Test `pos-audit-2026-11-30.test.ts` POS-02. |

P0 ini ditemukan dari analisis jalur kode, bukan dari suite test (test yang ada menguji pay→void dan void run secara terpisah, bukan pay→void→pay; test POS tidak mencakup void sale dengan AR payment + retur). Perlu repro DB sebelum diperbaiki, tetapi bukti kodenya kuat.

> **Status aktual:** lihat §1.1 dan `audit/remediation/2026-11-30-full-system-remediation-status.md`. Kolom “Rekomendasi” di tabel P1–P3 adalah rencana awal audit; sebagian besar sudah dieksekusi dan diverifikasi, sedangkan sisa yang membutuhkan keputusan produk/infra dicatat di status tersebut.

### P1

| ID | Temuan | Bukti | Dampak | Rekomendasi |
|---|---|---|---|---|
| **OPS-01** | **Gate E2E tidak berjalan dengan konfigurasi saat ini.** Playwright menjalankan `pnpm start` (NODE_ENV production) dengan `BETTER_AUTH_URL=http://localhost:3000`, tetapi hanya menyetel `BISA_ALLOW_LOCALHOST_AUTH_URL`; env validator juga menuntut `BISA_ALLOW_INSECURE_AUTH_URL=1`. Tanpa itu server gagal boot dan E2E timeout. CI job E2E juga tidak menyetel flag tersebut. | `playwright.config.ts:40-56`; `src/lib/env.ts:144-164`; `.github/workflows/ci.yml:125-172` | E2E tidak benar-benar memverifikasi build; regresi UI/offline bisa lolos. | **Diperbaiki saat audit:** config memuat `.env.local` dan menyetel kedua flag; `security-headers.spec.ts` lulus. CI tetap disarankan menyetel flag eksplisit. |
| **ACC-01** | **Approval jurnal di atas ambang bisa dilewati lewat draf.** `saveJournalDraftAction` tidak memeriksa ambang; `postJournalDraftAction` memposting draf yang tidak pending/rejected tanpa memeriksa ambang. Pengguna `accounting.post` dapat membuat draf bernilai berapa pun lalu mempostingnya sendiri. | `src/server/actions/accounting/jurnal.ts:248-261,294-320,421-455`; `src/server/journal-drafts.ts:119-135` | Maker-checker jurnal tidak efektif; audit tidak menunjukkan approval. | Pindahkan aturan approval ke satu fungsi domain yang dipakai posting langsung, simpan draf, dan posting draf; wajib approval untuk draf di atas ambang; test jalur draf. |
| **ACC-02** | **Unmatch mutasi bank tidak membalik jurnal yang dibuat dari mutasi itu.** `unmatchLine` hanya mengosongkan link; `createJournalFromLine` tidak memeriksa jurnal `bank_statement` yang sudah ada. Jurnal `bank_statement` juga tidak bisa dibalik dari halaman jurnal. | `src/server/bank-reconciliation/matching.ts:213-225,232-326`; `src/server/actions/accounting/jurnal.ts:118-124` | Operator dapat membuat jurnal kedua untuk mutasi yang sama; jurnal pertama yatim. | Tolak unmatch bila jurnal pasangan dibuat sistem, atau reversal otomatis; cek jurnal `bank_statement` sebelum membuat baru; test unmatch → create. |
| **ACC-03** | **Fallback reversal periode tertutup tidak pernah berhasil.** `reverseSourceJournalPreferringDate` mencoba tanggal asli, menangkap `PERIOD_CLOSED`, lalu memanggil ulang dengan tanggal hari ini; tetapi `postJournal` sudah mengklaim idempotency key sebelum `assertPeriodOpen`, sehingga percobaan kedua kena `CONFLICT`. | `src/server/accounting-reversal.ts:27-45`; `src/server/accounting.ts:320-332,411-415`; `src/server/journal-idempotency.ts:101-117` | Void dokumen setelah periode asal ditutup gagal; dokumen bisa `void` tanpa jurnal pembalik. | Cek periode sebelum klaim key, atau savepoint/lepas klaim saat `PERIOD_CLOSED`; test void di periode tertutup. |
| **ACC-04** | **Rekonsiliasi kontrol Utang tidak memasukkan beban terutang.** Subledger utang hanya penerimaan + saldo awal; `expenses` tidak dibaca, padahal `listPayables` memasukkannya. | `src/server/reports/control.ts:164-230,304-325`; `src/server/reports/arap.ts:189-210`; `src/server/expenses.ts:222-231` | Selisih GL vs subledger setiap bulan; checklist tutup periode menjadi noise. | Tambahkan leg beban terutang + pembayaran `expenseId`; test beban terutang tanpa pembayaran menghasilkan selisih 0. |
| **ACC-05** | **Reversal tutup buku pada tahun terkunci tidak mensyaratkan owner.** Aksi hanya `accounting.manage`; jurnal `year_end_closing_reversal` diizinkan masuk periode locked. | `src/server/actions/accounting/periode.ts:239-265`; `src/server/year-end-closing.ts:294-330`; `src/server/accounting.ts:291-297` | Non-owner dapat membalik closing tahun terkunci tanpa reopen/approval owner. | Wajibkan owner + alasan untuk reversal closing pada tahun locked, atau paksa reopen; audit alasan/aktor. |
| **PAY-02** | **Usulan kasbon tidak dibatasi gaji bersih setelah PPh/BPJS.** `computeAdvanceProposal` hanya memakai gaji − potongan tetap; payroll memakai `proposal.total` tanpa clamp terhadap `netBeforeAdvance`, lalu melempar error jika net negatif. | `src/server/employee-advances.ts:223-240`; `src/server/actions/hr/payroll.ts:288-315,384-390` | Satu kasbon besar menggagalkan seluruh run payroll. | Clamp `min(proposal.total, max(netBeforeAdvance,0), openTotal)`; test BPJS+PPh+kasbon penuh. |
| **PAY-03** | **Cuti tak berbayar tidak mengurangi dasar PPh 21/BPJS.** Statutory dihitung dari `baseSalary+allowances` penuh; cuti tak berbayar hanya menjadi potongan setelah statutory. | `src/server/payroll-indonesia.ts:450-513`; `src/server/actions/hr/payroll.ts:235-258,288-294` | PPh/BPJS dipotong dari upah yang tidak diterima; kelebihan potong terbawa rekonsiliasi. | Hitung `paidWage = max(wage - unpaidLeave, 0)` sebagai dasar kontribusi dan `taxGross`; simpan kedua basis. |
| **PAY-04** | **Draf THR dikonsumsi untuk karyawan yang tidak masuk run.** `markComponentDraftsConsumed` menandai semua draf `(kind,period,status=draft)`, bukan hanya yang dipakai. | `src/server/hr/drafts.ts:135-150`; `src/server/actions/hr/payroll.ts:127-137,438-445` | THR karyawan yang dinonaktifkan sebelum run hilang tanpa jejak. | Tandai hanya draftIds yang benar-benar dipakai; audit selisih; test nonaktifkan 1 karyawan. |
| **PAY-05** | **Final pay setelah payroll bulan berjalan tidak punya jalur benar.** Final pay menolak bila sudah tercakup run reguler; periode berikutnya menghitung 0 hari + potongan penuh; PPh memakai tahun periode final pay, bukan tahun termination. | `src/server/hr/final-pay.ts:133-152,178-190,191-302,269-287` | Resign setelah payroll tidak bisa diselesaikan; salah PPh/overpayment. | Tambah mode supplement/clawback; prorata run reguler berdasarkan terminationDate; gunakan tahun termination; test resign setelah payroll posted/paid. |
| **PAY-06** | **Karyawan baru dibayar sebulan penuh.** Filter hanya `joinedAt <= periodEnd`; gross penuh. | `src/server/actions/hr/payroll.ts:127-137,179-181` | Overpayment gaji/BPJS/PPh untuk karyawan masuk tengah bulan. | Prorata run reguler berdasarkan hari kerja/bergabung; test join tanggal 15. |
| **PAY-07** | **Batas upah JP 2026 belum disemai; batas 2025 masih berlaku.** Default JP `wageCap 10.547.400` effective 2025, `effectiveTo null`. | `src/lib/payroll/payroll-indonesia-defaults.ts:203-212`; `docs/sim2/LAPORAN-AKHIR.md:460` | Iuran JP 2026 terlalu rendah untuk gaji di atas cap. | Tambah baris 2026 resmi (dokumen menyebut Rp11.086.300), tutup baris 2025; test pergantian tahun. |
| **PAY-08** | **Final pay belum memuat pesangon/UPMK/UPH/kompensasi PKWT/uang cuti.** Baris hanya statutory, lembur, THR, prorata, pinjaman. | `src/server/hr/final-pay.ts:323-354`; `docs/sim2/S0-C-HR-PAYROLL.md:129` | Risiko kurang bayar/hukum untuk PHK/pensiun/kontrak selesai. | Tambah komponen terminasi + perlakuan pajak; bila belum, gate alasan tertentu dan wajib perhitungan manual tercatat. |
| **PAY-09** | **Pencabutan akses terminasi berbasis nama dan melampaui `users.manage`.** `revokeEmployeeUserAccess` mencocokkan `user.name`; aksi terminasi hanya butuh `payroll.manage`. | `src/server/member-permissions.ts:92-146`; `src/server/hr/final-pay.ts:558`; `src/server/actions/hr/karyawan.ts:52-73` | Payroll manager dapat mencabut admin lain bernama sama (bukan owner); atau gagal/ambigu. | Tambah relasi `employees.userId`; revoke berdasarkan relasi; wajib `users.manage`/owner; tampilkan hasil. |
| **PAY-10** | **Celah 1 rupiah pada tabel TER membuat PPh 0%.** Seed memakai `lower = upper + 1`; `terRateFor` mengembalikan 0 bila tidak ada lapisan. | `src/lib/payroll/payroll-indonesia.ts:80-97`; `src/server/payroll-indonesia.ts:116-129` | Bruto pecahan tepat di batas (mis. 5.400.000,50) tidak dipotong PPh. | Gunakan interval tunggal (`lower < gross <= upper`), validasi cakupan tabel, test pecahan di setiap batas. |
| **SEC-01** | **Brute force TOTP 2FA lewat native POS login.** Throttle per IP/in-memory, dan `resetPairFailures` dipanggil saat password benar sebelum 2FA selesai; `auth.api.verifyTOTP` tidak melewati rate limit HTTP Better Auth. | `src/app/api/pos/desktop/login/route.ts:62-67,83-89,113-114,153-156`; `src/lib/pair-throttle.ts:20-21,38-40,58-60` | Password valid + 2FA dapat ditebak tanpa lockout per akun. | Hitung percobaan 2FA per akun di DB, jangan reset saat password benar, lockout 5–10 gagal, audit/alert. |
| **POS-03** | **Cek harga offline tidak atomik.** Quote ulang di luar transaksi dibandingkan dengan `expectedTotal`, lalu `createSale` mengutip ulang lagi tanpa membandingkan total posted. | `src/server/pos/offline.ts:390-445`; `src/server/pos/sales-create.ts:382-395` | Sale dapat diposting pada total berbeda dari struk offline; kembalian/piutang selisih. | Teruskan `expectedTotal` ke `createSale`; assert setelah lock sebelum persist; `PRICE_CONFLICT` ke review. |
| **POS-04** | **Pembayaran tunai ganda menghasilkan `changeTotal` fiktif.** Pembayaran kedua setelah sisa 0 menjadi `amount=0`, tetapi change `tendered-0` tetap dihitung; baris payment tidak dibuat. | `src/server/pos/sales-payments.ts:190-202,263-281`; `src/server/actions/pos.ts:239-251` | Struk kembalian fiktif; kasir dapat mengambil uang laci; selisih saat tutup sesi. | Tolak method duplikat, batasi array, hitung change hanya dari `amount>0`, assert `Σ change`. |
| **POS-05** | **Kelompok harga bebas dipilih tanpa ikatan pelanggan/izin.** `groupId` hanya divalidasi ada & aktif; kasir dapat memilih harga grosir untuk walk-in. | `src/server/pos/quote.ts:341-369`; `src/components/pos/cart-panel.tsx:147-158`; `src/server/actions/pos.ts:50-58` | Diskon harga tanpa `pos.discount`/audit. | Wajibkan `groupId = customer.groupId` atau minta `pos.discount` + audit override. |
| **POS-06** | **Promo diperlakukan sebagai diskon manual; promo di atas ambang tidak bisa dipakai kasir dan tidak teraudit.** | `src/components/pos/terminal/use-terminal-promotions.ts:46-64`; `src/server/pos/quote.ts:708-727,781-786`; `src/lib/permissions.ts:150` | Promo 15% ditolak untuk kasir tanpa `pos.discount`; promo nonaktif tetap bisa dipakai; tidak ada jejak promo. | Kirim `promoId`/versi, validasi server, kecualikan dari ambang manual, simpan redemption. |
| **POS-07** | **Offline tidak menegakkan ambang diskon, stok, dan limit kredit sebelum barang keluar.** Quote lokal tidak punya ambang; stok cache tidak berkurang; kredit offline tidak dicek. | `src/lib/pos/pos-offline.ts:474,500-634`; `src/components/pos/terminal/use-terminal-checkout.ts:225-352`; `src/server/pos/offline.ts:336-422` | Barang/uang keluar sebelum server menolak; kebocoran stok/piutang. | Bawa ambang/stok/kredit ke terminal; tolak sebelum antre; nonaktifkan kredit offline atau beri plafon. |
| **POS-08** | **Settle offline dengan snapshot harga tidak lengkap melewati cek total.** `hasFrozenPrices` harus semua baris punya `unitPrice`; jika satu tidak, perbandingan total dilewati. | `src/server/pos/offline-review.ts:331,350-359` | Payload lama dapat diposting pada harga master berbeda tanpa peringatan. | Tolak settle tanpa snapshot lengkap; selalu bandingkan total. |
| **IMP-01** | **Guard batch/serial impor memakai flag file, bukan produk tersimpan.** `prepareProductBatch` tidak memuat `trackBatch/trackSerial`; guard memakai `value.trackBatch/Serial` yang default false bila kolom kosong. | `src/server/actions/import/commit-phases.ts:285-290,495-508`; `src/lib/import/import-accurate.ts:128-139,192-211`; `src/server/actions/import/apply-imported-stock.ts:36-52` | Stok produk batch/serial bertambah tanpa batch/seri; FEFO/serial rusak. | Muat flag produk lama; tolak delta untuk batch/serial; guard domain `applyStockMovement`; test. |
| **IMP-02** | **Mode set menilai penurunan dengan harga file dan bisa mengosongkan stok tanpa jurnal.** (Sebagian diperbaiki saat audit: `stockProvided` + biaya buku untuk delta negatif; guard serial masih terbuka.) | `src/server/actions/import/apply-imported-stock.ts`; `src/lib/import/import-products.ts:180-215`; `src/server/actions/import/commit-phases.ts:580-594,659-675,705-724` | AVCO/GL negatif atau mismatch bila harga file ≠ biaya buku; sel kosong dianggap 0. | Wajibkan kolom stok terisi untuk mode set; nilai keluar pakai biaya buku; test harga file ≠ buku. |
| **IMP-03** | **Sel kosong pada kolom terpetakan menimpa harga/status/catatan produk lama saat update.** `salePrice/minStock/notes/isActive` ditulis bila kolom dipetakan, tanpa cek sel kosong. | `src/server/actions/import/commit-phases.ts:544-554`; `src/lib/import/import-cells.ts:138-148`; `src/lib/import/import-products.ts:204-219` | Harga menjadi 0, catatan terhapus, produk nonaktif aktif lagi. | Bawa flag presence per field; tulis hanya bila benar-benar diisi; konfirmasi baris belum lengkap. |
| **IMP-04** | **Impor sebagian tidak bisa dilanjutkan; cancel ditolak bila sudah ada baris imported.** | `src/components/gudang/import/use-import-wizard.ts:239-268`; `src/server/actions/import/rows.ts:306-318`; `src/server/import/files.ts:48-59` | Job menggantung; operator mengubah file + add → stok ganda. | Aksi resume + progres; try/catch; kompensasi/cancel parsial; paksa set/conﬁrm. |
| **INV-01** | **Opname memakai stok terkini, bukan snapshot, sementara UI menyatakan snapshot.** Delta dihitung terhadap `lockedStock` terkini; movement setelah hitung fisik dapat dibalik diam-diam. | `src/server/inventory/opname.ts:348-356,565-587`; `src/components/gudang/opname-review-panel.tsx:147-150` | Count 10 → sell 2 → submit menghasilkan delta +2 dan stok akhir 10, padahal fisik 8. | Pilih satu semantik: snapshot + replay movement, atau current + ubah teks/wajib recount; test count→sale→submit. |
| **INV-02** | **Opname pending membekukan HPP tanpa recompute AVCO saat approval.** | `src/server/inventory/opname.ts:421-439,565-587,709-719`; bandingkan `adjustments-post.ts:83-85` | Jurnal/ledger memakai HPP lama; nilai persediaan vs GL drift setelah AVCO berubah. | Recompute AVCO setelah movement opname; tambah rekonsiliasi nilai vs GL. |
| **INV-03** | **Selisih perjalanan transfer memakai HPP beku tanpa recompute.** | `src/server/inventory/transfers.ts:280-283`; `transfers-receive.ts:459-469,500-512`; `movements.ts:141-214` | AVCO berubah selama in-transit → nilai persediaan vs GL selisih. | Recompute/nilai selisih pada AVCO saat terima; test perubahan AVCO in-transit. |
| **INV-04** | **Refund/apply-credit/replacement retur pemasok tidak idempoten; refund parsial bisa dobel.** | `src/server/actions/supplier-returns.ts:208-233,263-329`; `src/server/supplier-returns/resolutions.ts:330-383`; `src/components/gudang/supplier-return-resolutions.tsx:280-301` | Klik/retry kedua mencatat refund 40 lagi; klaim/jurnal dobel. | Idempotency key + fingerprint per resolusi; reset/disable form; test replay. |

### P2

| ID | Temuan | Bukti | Dampak | Rekomendasi |
|---|---|---|---|---|
| **SEC-09** | **Ekspor data tidak diaudit merata.** Hanya ekspor payroll yang menulis audit; 20 route ekspor lain (produk, jurnal, ledger, laporan, aging, stok, PO, penerimaan, dll.) tidak. | `src/app/api/export/**/route.ts`; hanya `payroll/route.ts` memakai `writeAudit` | Ekspor data keuangan/master tidak dapat ditelusuri; risiko exfiltration internal. | **Diperbaiki saat audit:** helper `auditDataExport` + 20 route; test `audit-export.test.ts`. |
| **SEC-02** | **Lampiran tanpa kuota, scan malware, atau retensi.** File disimpan base64 di DB, maks 5 MB per file, tanpa batas total per perusahaan. | `src/server/attachments.ts:15-20,118-130`; `src/app/api/attachments/route.ts` | DB/backup membengkak; file berbahaya dapat disimpan; tidak ada retensi. | Object storage, antivirus/AV scan, kuota per perusahaan, retensi + prune, audit unduh. |
| **OPS-02** | **Tidak ada worker/queue.** Impor, ekspor besar, payroll, rekonsiliasi, dan (nanti) OCR berjalan request-time. | Pencarian worker/queue tidak menemukan proses; `docs/worflow.md` §11.4 juga mencatat ini | Timeout/retry sulit; beban panjang mengikat request dan pool DB. | Tabel job + worker/cron (mis. `after()` untuk tugas ringan, worker untuk batch); status/retry/idempotensi. |
| **OPS-03** | **Observability terbatas.** Hanya log JSON + `/api/health`; tidak ada metrics, tracing, alert, atau request ID yang konsisten. | `src/lib/log.ts`; `src/app/api/health/route.ts`; `docs/worflow.md` §11.4 | Insiden produksi sulit dideteksi/dilacak; tidak ada SLO. | OpenTelemetry/Sentry/metrics; alert error rate, latency checkout, pool DB, job backlog, migrasi. |
| **DATA-01** | **Dua pemilik `products.costPrice`.** Katalog/aksi produk menulis harga pokok; mesin AVCO juga menulis `costPrice` setiap pergerakan masuk. | `src/server/inventory/movements.ts:205-212`; `src/server/actions/inventory/produk.ts:75-76,154-181`; `docs/MODULE_BOUNDARIES.md` baris `products` | Edit manual harga pokok bisa tertimpa AVCO; laporan/margin bisa membingungkan. | Pisahkan `average_cost` (ledger) dari `purchase_price` (master), atau tampilkan read-only + jelaskan konvensi. |
| **UX-01** | **Select native untuk data besar.** PR/reservasi memuat semua produk ke `<select>`; jurnal/penerimaan/PO/filter memuat semua pemasok/pelanggan; tidak searchable/scan. | `src/components/gudang/purchase-request-panel.tsx:143`; `reservation-panel.tsx:98`; `src/components/akuntansi/journal-entry-form.tsx:563-578,671-685`; `src/server/catalog/parties.ts:18-32` | Tidak usable untuk ribuan SKU/pihak; salah pilih produk/pemasok. | `ProductPicker`/`PartyCombobox` server-search (debounce, limit 20); jangan kirim seluruh master ke client. |
| **SEC-04** | **Nomor rekening bank penuh dikirim ke client untuk semua `accounting.view`.** Tampilan daftar memasker, tetapi `AccountRowActions` menerima `bankAccountNumber` penuh. | `src/app/app/akuntansi/(akuntansi)/akun/page.tsx:285-287,308-332`; `src/components/akuntansi/account-row-actions.tsx:1,104` | Masking menyesatkan; nomor rekening bocor di payload. | **Diperbaiki saat audit:** kirim `null` bila `!canManage`; test payload per peran. |
| **UX-05** | **Bulk approval tanpa konfirmasi/ringkasan.** “Setujui terpilih” meloop semua item (termasuk PO) tanpa dialog; total nilai tidak ditampilkan. | `src/components/blocks/approval-inbox.tsx:150-174,226-234` | Satu klik dapat menyetujui banyak dokumen finansial. | ConfirmDialog berisi jumlah per jenis, total nominal, daftar nomor; konfirmasi kedua untuk PO/klaim besar. |
| **UX-06** | **Kartu mobile belum merata.** PO, pemasok, COA, nilai persediaan, payroll, cuti/lembur, kasbon/klaim/pinjaman masih tabel lebar tanpa kartu mobile. | `src/app/app/gudang/pembelian/page.tsx:161-214`; `gudang/pemasok/page.tsx:227-282`; `akuntansi/(akuntansi)/akun/page.tsx:251-354`; `akuntansi/(hr)/payroll/page.tsx:133-227` | Di 390px pengguna hanya melihat 2–3 kolom dan harus scroll horizontal. | Terapkan pola `hidden lg:block` + `divide-y lg:hidden`; prioritas 6 daftar. |
| **UX-07** | **Target sentuh 32px.** Modal, posting penerimaan, simpan PO, simpan produk memakai `h-8`; standar 44px di ponsel. | `src/components/blocks/modal.tsx:133-134`; `receipt-form.tsx:734-748`; `purchase-order-form.tsx:236-248`; `product-form.tsx:466-479` | Salah tekan pada aksi posting/approve. | `h-11 lg:h-9` untuk aksi form; test e2e tinggi tombol di 390px. |
| **UX-08** | **Validasi kompleks toast-only.** Penerimaan/transfer/opname/pembayaran/pengaturan memakai `toast.error` tanpa ringkasan/error per field; hanya 3 form memakai `ErrorSummary`. | `receipt-form.tsx:233-292`; `transfer-form.tsx:36-61`; `opname-form.tsx:408-512`; `payment-form.tsx:166-198` | Error hilang; pengguna tidak tahu field salah; a11y buruk. | `Field` + `ErrorSummary` + `aria-required`; fokus field pertama. |
| **UX-09** | **`ProductPicker` tanpa semantik combobox.** Tidak ada `role=combobox`, `aria-expanded`, `aria-controls`, `aria-activedescendant`, listbox/option. | `src/components/gudang/product-picker.tsx:225-260`; bandingkan `account-combobox.tsx` | AT tidak mengumumkan hasil/opsi aktif; WCAG 4.1.2. | Terapkan pola ARIA `AccountCombobox`; `aria-live` untuk status hasil. |
| **UX-10** | **Gate prasyarat penerimaan tidak lengkap.** Sumber bawaan pembelian kredit, tetapi jika tidak ada pemasok/akun bayar form tetap terbuka; error baru muncul saat submit. | `src/app/app/gudang/penerimaan/page.tsx:53-56`; `receipt-form.tsx:69,238-240` | Pengguna mengisi baris lalu buntu. | GateNotice + tautan “Tambah pemasok”/“Atur akun”; atau ubah sumber bawaan saat prasyarat kosong. |
| **UX-11** | **Pemilih akun tidak konsisten.** `AccountCombobox` dipakai di jurnal/transfer/pembayaran, tetapi beberapa panel masih select native. | `src/components/akuntansi/fixed-asset-panel.tsx:373-406`; `loan-panel.tsx:133,254`; `reimbursement-panel.tsx:296`; `advance-panel.tsx:132,257` | Perilaku berbeda untuk konsep yang sama; salah pilih akun. | Standarkan ke `AccountCombobox`; test arsitektur tidak ada select `accounts.map`. |
| **UX-02** | **Form panjang tanpa draf/guard; deteksi kotor tidak lengkap.** Penerimaan, PO, penyesuaian, transfer, retur tidak memakai `beforeunload`/draf; hanya opname, jurnal, dan pengaturan. `isDirty` Penerimaan/PO hanya melihat baris/catatan, bukan pemasok/tanggal/faktur. | `src/components/gudang/receipt-form.tsx:116`, `purchase-order-form.tsx:40-46`; `journal-entry-form.tsx:101-109`; `settings-layout.tsx:108-132` | Refresh/back menghapus puluhan baris; rework. | Hook `useUnsavedChangesGuard` + baseline seluruh field + draf localStorage; test e2e refresh/back/sidebar. |
| **UX-03** | **Tabel lebar tidak dapat digulir keyboard.** Dari 114 wrapper gulir horizontal, hanya 10 yang punya `tabIndex=0` + `role=region` + `aria-label`; 104 tidak. | `docs/DESIGN-STANDARD-TABLE-FORM.md:30`; `src/components/blocks/data-table/data-table.tsx:82-90`; contoh `src/app/app/gudang/pembelian/page.tsx:161`, `gudang/nilai/page.tsx:164`, `akuntansi/(akuntansi)/akun/page.tsx:251` | Pengguna keyboard/switch tidak dapat menjangkau kolom di luar layar; WCAG 2.1.1. | Komponen `TableScroll` fokusabel; ganti wrapper; test Tab + ArrowRight + `scrollLeft`. |
| **UX-04** | **Tipografi 10px masih masif.** 364 pemakaian `text-[10px]`; standar aplikasi menetapkan lantai 11px. | `src/components/analisa/indicator-card.tsx:31,36,42`; `product-form.tsx:311,328,369,380` | Keterbacaan rendah, terutama di layar kasir dan mobile. | Sapuan per permukaan ke 11px; kecuali nota thermal yang memang punya batas kertas. |
| **DOC-01** | **Dokumentasi drift.** `docs/worflow.md` masih mencantumkan gap yang sudah ditutup (approval PO, freeze opname, void piutang, exchange); `AUDIT_ERP.md` menyebut repo bukan git (sekarang ada `.git`); `docs/ARCHITECTURE.md` menyebut satu `schema.ts` ±2.915 baris (sudah dipecah). | `docs/worflow.md` §5.8/§6.7/§7.6/§8.6; `AUDIT_ERP.md` header; `docs/ARCHITECTURE.md` §1 | Auditor/pengembang dapat mengambil keputusan dari status lama. | **Diperbaiki:** ketiga dokumen diberi banner snapshot bertanggal + penunjuk ke `audit/remediation/2026-11-30-full-system-remediation-status.md`; klaim repo/schema lama dikoreksi. |
| **OPS-04** | **E2E bergantung pada baseline demo kanonis.** Tanpa `BISA_E2E_RESEED=1`, spec laporan laba rugi gagal karena demo sudah bermutasi. | `e2e/global-setup.ts`; `e2e/akuntansi.spec.ts:14` | Gate lokal tidak deterministik; hasil E2E menyesatkan. | Wajibkan reseed pada gate resmi, atau buat spec mandiri tanpa asumsi saldo kosong. |
| **OPS-07** | **Audit log tumbuh tanpa batas dan append-only.** Trigger melarang update/delete; tidak ada partisi/arsip/retensi. | `src/server/audit.ts:50-75`; migrasi `0001_rls_and_guards.sql:119-121`; `src/db/schema/platform.ts:294-313` | Tabel panas membesar; backup/query melambat; retensi kepatuhan tidak terkendali. | Partisi per bulan/tahun + arsip terkontrol; jangan hapus audit tanpa kebijakan retensi/legal. |
| **SEC-05** | **Audit trail membocorkan HPP ke pengguna tanpa `inventory.cost`.** Audit produk menyimpan `costPrice` before/after; viewer punya `inventory.view` + `accounting.view` dan dapat membaca audit. | `src/app/app/gudang/produk/[id]/page.tsx:46,103-106,493-496`; `src/server/actions/inventory/produk.ts:299-318`; `src/components/blocks/audit-history.tsx:69-82`; `src/app/app/akuntansi/(akuntansi)/riwayat/page.tsx:152-169` | Kebocoran biaya/margin historis ke peran viewer. | Redaksi field biaya di `listEntityAuditTrail`/`listCompanyAuditTrail` berdasarkan permission; test RBAC. |
| **SEC-06** | **Body API tidak dibatasi; attachment diparse sebelum izin.** `request.formData()`/`request.json()` tanpa limit; content-length hanya pre-check; proxy mengecualikan `/api`. | `src/app/api/attachments/route.ts:18-43`; `src/app/api/pos/desktop/login/route.ts:65-67`; `src/app/api/pos/pair/route.ts:32-35`; `src/app/api/pos/sync/route.ts:48-53`; `src/proxy.ts:116-125` | Body besar dapat menghabiskan memori/CPU; anonymous login/pair juga. | Pembaca body terbatas (`readFormDataWithLimit`), limit JSON KB, limit proxy, permission sebelum buffer, concurrency limit. |
| **SEC-07** | **Runtime web memegang `DIRECT_URL` owner/BYPASSRLS; `/setup` publik mengimpor `adminDb`.** Docker memakai `erp` sebagai superuser. | `src/db/admin.ts:9-13`; `src/app/setup/page.tsx:2,10`; `src/server/actions/setup.ts:7,49`; `src/lib/env.ts:75,240`; `docker-compose.prod.yml:21` | RLS dapat dilewati bila ada bug di jalur admin/setup; blast radius seluruh DB. | Bootstrap via CLI/one-shot; jangan kirim `DIRECT_URL` ke runtime; owner non-superuser; nonaktifkan `/setup` setelah bootstrap. |
| **SEC-08** | **2FA tidak wajib; trusted device 30 hari.** Login web mengirim `trustDevice: true`; tidak ada kebijakan MFA per role. | `src/lib/auth.ts:100`; `src/lib/session.ts:82-176`; `src/components/auth/two-factor-form.tsx:23-26`; Better Auth default `trustDeviceMaxAge` 30 hari | Password curian pada browser trusted melewati 2FA hingga 30 hari; owner/admin single-factor. | Wajibkan 2FA untuk owner/admin/finance; trust device opt-in/TTL pendek; revoke semua device; recovery diaudit. |
| **ACC-06** | **Sign-off rekonsiliasi bank bisa meski saldo beda dan masih bisa diubah setelah selesai.** | `src/server/bank-reconciliation/statements.ts:229-247`; `src/components/akuntansi/bank-reconciliation/import-actions.tsx:56-64`; `matching.ts` tidak cek `reconciledAt` | Sign-off palsu; edit setelah selesai. | Verifikasi saldo akhir/toleransi; kunci match/unmatch/create setelah sign-off kecuali owner reopen. |
| **ACC-07** | **Fingerprint impor mutasi bank membuang transaksi sah identik.** | `src/server/bank-reconciliation/statements.ts:21-26,92-95` | Dua fee/transfer nominal+tanggal+deskripsi sama dianggap duplikat. | Sertakan referensi/urutan baris; tampilkan konfirmasi baris identik. |
| **ACC-08** | **Default tutup buku memakai “Equitas Saldo Awal”, bukan “Laba Ditahan”.** | `src/server/year-end-closing.ts:131-134`; `src/lib/akuntansi/chart-template.ts:184,199` | Laba tahun berjalan masuk akun ekuitas awal; presentasi PSAK salah. | Tambah mapping `retained_earnings`; default 300002; validasi tipe. |
| **ACC-09** | **Jurnal hasil approval mencatat `created_by` sebagai approver, bukan maker.** | `src/server/journal-drafts.ts:119-135`; `src/server/actions/accounting/jurnal.ts:502-512`; `src/server/reports/journal.ts:220-225` | Filter “User” histori jurnal salah. | Pertahankan maker di `createdBy`; tambah `postedBy`/`approvedBy`. |
| **ACC-10** | **Ekspor daftar jurnal berhenti diam-diam di 10.000 baris.** | `src/app/api/export/journals/route.ts:19-20,50-59` | Ekspor audit tidak lengkap tetapi tampak sukses. | Keyset/streaming atau hentikan dengan pesan eksplisit. |
| **ACC-11** | **Akun kas/bank nonaktif hilang dari laporan kas, tetap di neraca.** | `src/server/accounting.ts:710-749`; `src/server/reports/statements.ts:321-329`; `src/server/reports/overview.ts:187-198` | Saldo/mutasi rekening lama hilang dari arus kas/dashboard. | **Diperbaiki:** `listCashBankReportAccounts` (postable, termasuk nonaktif) dipakai arus kas, ringkasan, dashboard, dan daftar Kas & bank; pemilih/posting tetap aktif. Test `acc-11-inactive-cash-reports.test.ts`. |
| **ACC-12** | **Pilihan mata uang akun non-IDR tanpa konversi/valuasi.** | `src/components/akuntansi/account-form.tsx:74,435-438`; `src/server/actions/accounting/akun-pemetaan.ts:92` | Saldo USD diperlakukan sebagai IDR; misstatement senyap. | **Sebagian:** formulir akun baru hanya menampilkan IDR + peringatan “multi-mata-uang belum didukung”; akun lama non-IDR tetap terbaca. Penghapusan penuh menunggu keputusan produk multi-currency. |
| **ACC-13** | **Laporan PPN belum lengkap untuk settlement/SPT.** DPP retur/quick sale tidak lengkap; tidak ada jurnal setoran PPN/PPh. | `src/server/reports/vat.ts:109-169,205-207` | Buku PPN belum menjadi laporan pajak lengkap. | Metadata DPP per source type, jurnal setoran, rekonsiliasi utang pajak. |
| **ACC-14** | **Guard DB jurnal sudah ada, tetapi belum lengkap untuk update status/baris.** Trigger `journal_entries_balanced` hanya `AFTER INSERT`; tidak ada check `debit >= 0`/`credit >= 0` per baris; status periode tanpa check. | `src/db/migrations/0001_rls_and_guards.sql:42-69,71-102`; `src/db/schema/accounting.ts:92-173` | Jalur tulis langsung/seed dapat melewati sebagian guard; bukan celah pada `postJournal` normal. | Tambah check/trigger untuk status posted dan nilai baris; audit scan tetap. |
| **POS-09** | **Snapshot perangkat terlalu luas.** Mengirim semua pelanggan aktif (hingga 5.000), kitchen ticket 24 jam lintas gudang, loyalitas 1 tahun, ke setiap terminal. | `src/server/pos/device-snapshot-refs.ts:140-150,196-214,228-243,333-336` | Token perangkat bocor membuka data pelanggan/penjualan; delta mahal. | Scope per gudang/terminal, pagination/lazy, hapus data tak dipakai, audit akses. |
| **POS-10** | **Voucher kredit retur adalah bearer instrument dengan nomor urut.** | `src/server/pos/returns-credit.ts:30-70`; `src/server/sequences.ts:32-63` | Nomor dapat ditebak/dibagikan; kredit ditebus pihak lain. | Kode acak berentropi tinggi/QR, ikat pelanggan opsional, rate-limit lookup, audit penukaran. |
| **POS-11** | **Refund tunai tidak dibatasi saldo laci/ambang approval.** | `src/server/pos/returns-settlement.ts:316-340`; `src/server/pos/receivables.ts:552-584` | `expectedCash` negatif; refund besar tanpa supervisor. | Batasi refund ke saldo laci atau approval; wajib sesi untuk refund POS. |
| **POS-12** | **Dua tab kasir memakai keranjang yang sama dan bisa checkout ganda.** Key cart `company+user`; idempotency per mount. | `src/components/pos/use-cart-persistence.ts:19`; `src/components/pos/pos-terminal.tsx:116` | Dua sale untuk satu niat. | Key per tab/lock `navigator.locks`/BroadcastChannel. |
| **HR-11** | **Slip/rekap memakai identitas/PTKP live, bukan snapshot.** | `src/server/hr/reads.ts:433-450,655-661`; `cetak/page.tsx:157` | Cetak ulang slip lama bisa berbeda dari run. | Snapshot nama/jabatan/PTKP di payroll item. |
| **HR-12** | **Rekap setoran tidak rekonsiliasi penuh.** Tidak ada pinjaman/tax gross; JKP masuk total setoran perusahaan. | `src/server/payroll-indonesia.ts:635-704`; `/api/export/payroll/route.ts:30-35,91-93` | Finance bisa menyetor angka salah. | Tambah kolom pinjaman/tax gross; pisahkan JKP. |
| **HR-13** | **Preview/daftar run tidak menampilkan seluruh potongan.** | `src/components/akuntansi/payroll-wizard.tsx:101-113`; `payroll/page.tsx:39-46`; `reads.ts:401-412` | “Bruto − potongan ≠ bersih” di layar. | Satu engine preview server; tampilkan semua komponen. |
| **HR-14** | **Run `void` masih bisa dicetak/diekspor sebagai valid.** | `/api/export/payroll/route.ts:61-70`; `cetak/page.tsx:35-48` | Slip/rekap pajak dari run batal bisa dipakai. | Tolak/watermark “DIBATALKAN”. |
| **HR-15** | **Absensi >100 karyawan/hari bisa menimpa record.** | `src/server/hr/reads.ts:104`; `attendance.tsx:57-95` | Karyawan ke-101 “belum dicatat”; bulk-fill menimpa leave/absent. | Ambil semua/paginate; nonaktifkan bulk-fill untuk record belum dimuat. |

### P3

| ID | Temuan | Bukti | Rekomendasi |
|---|---|---|---|
| **UX-12** | Route-level loading/error/not-found hanya 18 untuk 109 halaman; banyak transisi mengandalkan app-level boundary. | `find src/app -name loading.tsx/error.tsx` | Tambah `loading.tsx`/`error.tsx` pada modul/perjalanan panjang (POS, gudang, laporan). |
| **UX-13** | Dua bahasa komponen KPI (`StatCard` vs `SummaryStrip`); migrasi kosmetik belum tuntas. | `docs/UI_UX_AUDIT_2026-11-10.md` item 11 | Standarkan pola per jenis halaman. |
| **UX-14** | HR masih di bawah URL `/app/akuntansi/...` meski modul terpisah. | `docs/UI_UX_AUDIT_2026-11-10.md` item 14 | Migrasi rute + redirect 308 bila diputuskan. |
| **UX-15** | `Modal` selalu memfokuskan input pertama; standar hanya mengizinkan autofocus pada permukaan pindai. | `src/components/blocks/modal.tsx:56-68`; bandingkan `confirm-dialog.tsx:66-78` | Hapus autofocus default; prop opt-in untuk form pindai. |
| **UX-16** | Halaman error menyuruh “Coba lagi” tanpa tombol retry. | `src/app/app/error.tsx:6-28` | Gunakan `reset` dari Next; tombol “Coba lagi” + “Kembali”. |
| **UX-17** | Strip tab laporan menyembunyikan scrollbar tanpa isyarat. | `src/app/app/akuntansi/(akuntansi)/laporan/page.tsx:229` | Edge fade/panah atau select di mobile. |
| **UX-18** | Empty state tidak membedakan “belum ada data” vs “filter tidak cocok”. | `src/app/app/gudang/pembelian/page.tsx:141-144`; `penerimaan/riwayat/page.tsx:245-250`; `jurnal/riwayat/page.tsx:184-190` | Pesan + tombol “Atur ulang filter” bila filter aktif. |
| **UX-19** | Dua halaman “Data Master” dengan nama nyaris sama. | `src/app/app/data-master/page.tsx:76-79`; `src/app/app/gudang/master-data/page.tsx:51-55` | Rename salah satu. |
| **UX-20** | Di detail penerimaan, “Cetak GRN” adalah satu-satunya aksi primer. | `src/app/app/gudang/penerimaan/[id]/page.tsx:209-218` | Cetak jadi sekunder; primer untuk aksi kerja sesuai status. |
| **UX-21** | Pil status lokal menyimpang dari `StatusBadge`. | `src/app/app/gudang/penerimaan/riwayat/page.tsx:370-410`; `src/app/app/pos/piutang/page.tsx` | Perluas `StatusBadge` atau dokumentasikan komponen turunan resmi. |
| **UX-22** | `Field` tidak meneruskan `aria-describedby`/`aria-invalid`/`aria-required` ke `MoneyInput`/`QtyInput`/`PercentInput`/`DateField`. | `src/components/blocks/field.tsx:52-60`; `money-input.tsx:20-44`; `date-field.tsx:32-54` | Teruskan prop ARIA ke input internal; test a11y. |
| **PERF-01** | Rekomendasi/analisa memuat baris produk ke Node untuk ABC/low-stock; belum ada load test 100k+ produk. | `src/server/analytics.ts`; `src/server/purchasing/recommendations.ts` | Ukur dengan data bulk; pertimbangkan SQL window/limit. |
| **OPS-05** | `pnpm start` tidak memuat `.env.local`; E2E lokal butuh env diekspor manual. | `package.json` script `start`; `playwright.config.ts` | **Diperbaiki saat audit:** `playwright.config.ts` memuat `.env.local` via dotenv; `pnpm test:e2e` tidak perlu ekspor manual. |
| **OPS-06** | `typescript.ignoreBuildErrors: true` di Next config; typecheck tetap dijalankan oleh `pnpm build`, tetapi `next build` saja bisa lolos. | `next.config.ts` | Dokumentasikan bahwa gate wajib `pnpm build`/`pnpm typecheck`, atau matikan flag. |
| **SEC-03** | PII sensitif (NPWP, rekening bank, gaji) disimpan plaintext di kolom DB; perlindungan bergantung pada akses DB/backup. | schema `employees`, `suppliers`, payroll; tidak ada column encryption | Untuk produksi dengan risiko tinggi, pertimbangkan enkripsi kolom/kunci terkelola atau minimal kebijakan akses DB/backup yang ketat. |

---

## 6. Audit per modul

### 6.1 POS & penjualan

**Kuat:** keyboard/F2/F9, barcode, harga grup, diskon, split payment, hold, retur/tukar, sesi kas, piutang, offline queue/PWA, Electron shell, device API, idempotensi checkout, audit void/retur, test offline & axe.

**Risiko/gap:**
- Offline quote harga grup: dokumen workflow menyebut quote offline memakai harga normal; verifikasi ulang sebelum go-live offline.
- QRIS masih statis + konfirmasi manual; belum ada webhook PSP/MPAN/NMID.
- Printer fisik/Windows/Electron signing/auto-update belum diuji perangkat nyata.
- PWA offline di LAN HTTP tidak bekerja (butuh HTTPS/localhost).
- Promo masih diskon baris; belum ada redemption/prioritas/stacking.
- Hold lintas kasir; belum ada kepemilikan.
- `pos-receipt`/read actions memakai `requirePermission` biasa; modul POS dimatikan tetap bisa dipanggil dari klien lama (read-only). Bukan integritas, tetapi kill switch tidak seragam.

**Kesiapan:** tinggi untuk POS web/PWA di toko dengan HTTPS; desktop perlu uji perangkat dan distribusi.

### 6.2 Gudang & pembelian

**Kuat:** AVCO global, batch/serial/FEFO, transfer dua tahap, opname hitung buta + approval + snapshot, penyesuaian, retur pemasok dual ledger, PO + approval opt-in, receipt PO matching, price variance, lands in AP, audit, idempotensi.

**Gap:** vendor bill/3-way/GRNI, landed cost, RFQ/price list, reorder per gudang, destination warehouse PO, consignment, multi-currency, stock aging, picker PR/reservasi, serial selection eksplisit, draf form.

**Residual P2/P3 Gudang:**

| ID | Temuan | Bukti | Dampak |
|---|---|---|---|
| INV-05 | Guard gudang bisa dilewati lewat form edit (`saveWarehouseAction` menerima `isActive:false` tanpa cek default/terakhir); retur pemasok tidak cek gudang aktif. | `actions/settings/lokasi.ts:79-86,146-165`; `supplier-returns/returns.ts:92-97` | Gudang default/terakhir nonaktif; retur dari gudang tutup. |
| INV-06 | Scope opname tidak ditegakkan server; kategori/sesi tidak dibandingkan dengan baris. | `inventory/opname.ts:57-88,185-191`; `actions/inventory/opname.ts:38-70` | Full/category opname bisa memuat produk luar scope. |
| INV-07 | Full opname >1.000 produk gagal review; body action default 1 MB. | `components/gudang/opname-form.tsx:262`; `actions/inventory/produk.ts:689`; Next action body limit | Opname besar tidak bisa diselesaikan. |
| INV-08 | KPI “stok menipis” dashboard/operasi tidak selalu memakai scope yang sama dengan daftar. | `app/app/gudang/page.tsx:112-114`; `catalog/stock-documents.ts:587-599`; `catalog/products.ts:119-133` | Replenishment salah sasaran. |
| INV-09 | Penerimaan transfer serial tidak memvalidasi jumlah seri = qty; qty pecahan bisa lolos. | `transfers-receive.ts:440-457,534-545`; `serials.ts:476-513` | Stok +5 tetapi hanya 3 seri berpindah. |
| INV-10 | Approval PO peer-level; belum ada matriks role/nilai/cabang. | `purchasing/approval.ts:49-71`; `actions/purchasing.ts:81-95` | Staf Gudang bisa menyetujui PO besar staf lain. |
| INV-11 | PO parsial tidak bisa short-close/change order. | `purchasing.ts:293-300` | PO menggantung di picker/rekomendasi. |
| INV-12 | Metadata faktur tidak bisa dikosongkan; due date tidak dihitung ulang saat tanggal faktur diubah; NSFP tidak dicek duplikat. | `receipt-invoice.ts:60-90`; `receipt-due-date.ts:27-44`; `arap-page.ts:378` | Faktur pajak salah, aging/PPN lemah. |
| INV-13 | Pembelian jasa/non-stok jalan buntu: PO menerima produk, penerimaan menolak movement. | `purchasing.ts:167-173`; `receipt-stock.ts:23-55`; `movements.ts:67-73` | Jasa tidak bisa diterima → tidak ada utang/beban. |
| INV-14 | Retur pemasok default pemasok pertama; tombol “Simpan & Posting” selalu gagal untuk pembuat non-owner. | `supplier-return-form.tsx:71,451-457`; `posting.ts:145-160` | Salah pemasok; alur maker-checker tidak tercermin UI. |
| INV-15 | `trackStock`/`trackSerial` bisa dimatikan saat masih ada stok. | `actions/inventory/produk.ts:256-258`; `movements.ts:67-73` | Stok yatim; seri tidak lengkap. |
| INV-16 | Impor `opening_stock` positif tetap menambah stok produk yang sudah berjalan. | `import/opening.ts:131,145,277-279` | Stok/modal ganda saat migrasi ulang. |

### 6.3 Akuntansi & laporan

**Kuat:** satu gerbang jurnal, periode buka/tutup/kunci, reversal, COA hierarkis, pemetaan akun, AR/AP + aging, bank reconciliation, fixed assets, year-end closing, laporan komparatif, ekspor CSV/XLSX, PPN dasar, withholding/fee/write-off, audit.

**Gap:** vendor bill/3-way, PPh 23/4(2) recap, e-Faktur/SPT, budget/cost center, multi-currency/konsolidasi, recurring journal, payment run/bank file, bank feed/auto-match fuzzy, observability/load test.
**Catatan:** ekspor selain payroll belum diaudit; lampiran tersedia untuk jurnal/beban/dokumen gudang, tetapi belum semua permukaan.

### 6.4 HR & payroll

**Kuat:** karyawan/departemen/shift, absensi, cuti/lembur, kasbon/pinjaman/klaim, payroll Indonesia (PTKP/TER/PPh21/BPJS), payslip, jurnal payroll, final pay, pengaturan statutori bertanggal efektif, gate `payroll.salary`.

**Gap:** absensi belum memengaruhi payroll selain cuti, karyawan masuk tengah bulan, final pay pesangon/UPMK/UPH/sisa cuti, ESS, TER harian/DTP 2026, payroll mingguan, shift optimizer. (`joinedAt`, field statutori, acknowledge/final period/override sudah ada — jangan menganggapnya gap.)
**Catatan:** PII gaji dilindungi izin terpisah; jangan kirim ke AI/OCR tanpa persetujuan.

### 6.5 Pengaturan & platform

**Kuat:** bootstrap CLI/`/setup`, multi-company, role/module, 2FA, security headers/CSP, rate limit DB, audit, backup/restore, migration runner, health check, print settings, QRIS upload, user management.

**Gap:** observability, background jobs, desktop signing/updater, printer fisik, PWA LAN HTTP, load test, data retention/attachment quota, docs drift.
**Catatan:** `BISA_ALLOW_INSECURE_AUTH_URL` adalah escape hatch yang benar untuk harness; jangan sampai aktif di produksi.

### 6.6 Analisa & dashboard

**Kuat:** KPI, tren, ABC/FSN, margin, inventory turnover/GMROI, risiko, shortcut per peran, mobile.
**Gap:** forecasting, cohort/loyalty, ekspor semua indikator, benchmark/custom period, query produk-level pada volume besar.

### 6.7 Auth, keamanan, tenant

**Kuat:** Better Auth, disable sign-up, rate limit database, 2FA, session freshness, RLS FORCE, permission + module gate, CSP nonce, HSTS, cookie Secure, CORS/device token untuk POS, attachment authorization, audit.
**Risiko:** export audit, attachment AV/quota, observability, runtime 2FA E2E belum diuji browser, desktop token storage, HR/PII retention, dan audit dependensi hanya CI (bukan runtime).
**Tidak ditemukan:** cross-tenant IDOR pada jalur yang dibaca; SQL injection pada query terparameter; secret di client.

### 6.8 Import/export & data

**Kuat:** staging `import_jobs/import_rows`, hash file, duplicate detection, magic bytes, 25k baris, batch 250, product/opening/customer/supplier/account/attendance imports, template, export keyset/streaming, CSV/XLSX, audit payroll export.
**Gap:** export audit merata, job worker, retensi staging, import add/set (baru diperbaiki untuk produk), preview delta produk existing, antivirus untuk lampiran.

---

## 7. Konflik kepemilikan data

| Entitas | Penulis sah | Risiko | Status |
|---|---|---|---|
| `products.costPrice` | Katalog + AVCO | dua pemilik; edit manual bisa tertimpa | **terbuka (P2)** |
| `stockOnHand` | Hanya `inventory/movements.ts` untuk qty | insertion baris kosong oleh batch/reservasi | terjaga test |
| `sales.paidTotal` | POS + pembayaran akuntansi | dua jalur update | terjaga test |
| `partyCredits.usedAmount` | POS/pembayaran + retur | sinkronisasi retur baru diperbaiki | terjaga test |
| `supplierReturns.resolvedAmount` | Retur + claim-sync | dual ledger | diperbaiki GUD-05 |
| `fiscalPeriods.status` | Akuntansi | buka kunci butuh alasan/owner | perlu audit runtime |
| `journal_entries/lines` | Semua lewat `postJournal` | append-only | kuat |
| `purchaseOrders` | Purchasing + approval | approval opt-in, tanpa matrix role | perlu keputusan |

**Kesimpulan:** kontrak `MODULE_BOUNDARIES.md` + `architecture-table-writers.test.ts` sudah mencegah penulis liar baru. Sisa risiko adalah **field yang sengaja dimiliki bersama** (terutama `products.costPrice`), bukan pelanggaran batas modul.

---

## 8. UI/UX & workflow

### 8.1 Yang sudah baik

- Standar tabel/form terdokumentasi (`docs/DESIGN-STANDARD-TABLE-FORM.md`); `DataTable`, `EmptyState`, `ConfirmDialog`, `ErrorSummary`, `Pagination`, `ProductPicker`.
- POS keyboard/barcode/mobile; axe 0 critical/serious pada 7 rute utama; 0 overflow 360/390px pada halaman kunci.
- `DataTable` memiliki region fokus, sticky header, numerik rata kanan, aksi baris dalam menu — tetapi adopsinya belum merata (banyak tabel masih `<div className="overflow-x-auto">` tanpa `tabIndex`/`role=region`; lihat UX-03/UX-06).
- Cetak nota/laporan dengan kop, QR, footer, dan mode print.

### 8.2 Friksi utama

1. **Input data masih manual** — produk/pemasok/akun memakai select native di beberapa form; faktur diketik baris per baris.
2. **Form panjang tanpa draf/guard** — risiko kehilangan isian; deteksi kotor Penerimaan/PO belum mencakup header.
3. **Tabel lebar tidak fokusabel** — 104 dari 114 wrapper gulir tidak punya `tabIndex`/`role=region`; pengguna keyboard tidak bisa menjangkau kolom luar layar.
4. **Nomor rekening bank bocor ke payload** — tampilan dimasker, tetapi data penuh dikirim ke client untuk semua `accounting.view` (sudah diperbaiki saat audit).
5. **Bulk approval tanpa konfirmasi** — bisa menyetujui banyak PO/klaim tanpa ringkasan nilai.
6. **Tipografi 10px** — 364 pemakaian; sulit dibaca di layar kasir/mobile.
7. **Target sentuh 32px** — modal/posting/simpan memakai `h-8`, bukan 44px di ponsel.
8. **Validasi toast-only** — form kompleks tidak memakai `ErrorSummary`/error per field.
9. **Error/loading state tidak merata** — 18 boundary untuk 109 halaman.
10. **Supplier default dihapus** (GUD-08) — aman, tetapi memperlambat input berulang; perlu “pemasok terakhir” yang eksplisit, bukan default alfabetis.
11. **Approval PO** — inbox menampilkan PO buatan sendiri; aksi approve kemudian ditolak. Sebaiknya sembunyikan/tandai “tidak bisa menyetujui milik sendiri”.

### 8.3 Workflow readiness

| Workflow | Status | Catatan |
|---|---|---|
| POS harian (buka sesi → jual → bayar → tutup) | **Siap** | termasuk offline/PWA; uji perangkat fisik belum |
| Retur/tukar POS | **Siap** | voucher exchange/store credit; uji kasus kompleks |
| Procure-to-pay dasar (PR → PO → terima → AP → bayar) | **Siap** | vendor bill/3-way belum |
| Retur pemasok | **Siap** | dual ledger diperbaiki |
| Transfer/opname/penyesuaian | **Siap** | approval opname/PO ada; freeze opname diperbaiki |
| Jurnal manual → posting → laporan | **Siap** | approval jurnal manual ada bila ambang diisi |
| Tutup periode/tahun | **Siap** | perlu uji runtime periode terkunci |
| Payroll dasar | **Siap dengan catatan** | gap preview/absensi/final pay |
| Rekonsiliasi bank | **Siap sebagian** | manual/CSV; belum bank feed |
| Impor migrasi Accurate | **Siap** | staging + hash + add/set |
| Multi-cabang/grup | **Belum** | belum ada scoping gudang per user, multi-currency, konsolidasi |
| Pajak Indonesia lengkap | **Belum** | PPN dasar; PPh 23/4(2), e-Faktur/SPT belum |

---

## 9. Kesiapan produksi

**Sudah ada:** build standalone, Docker/systemd, migration runner terpisah, health check migrasi, backup terenkripsi + restore runbook, CI typecheck/lint/test/build/security, CSP/HSTS, rate limit DB, audit, RLS.
**Belum memadai:** metrics/tracing/alert, worker/queue, load test, restore drill terjadwal, attachment AV/quota, export audit, E2E gate yang benar-benar jalan, uji perangkat kasir.
**Rekomendasi go-live:** **no-go untuk payroll penuh dan POS berpiutang** sampai P0/P1 terkait ditutup. Untuk POS tunai/Gudang/Akuntansi single-user, pilot satu toko dapat dimulai dengan HTTPS, backup terjadwal + restore drill, role minimum, pemantauan error/latency manual, dan E2E resmi dengan reseed di staging. Jangan mengaktifkan approval jurnal/PO tanpa minimal dua pengguna aktif.

---

## 10. Rencana fitur input AI/OCR

Rencana lengkap ada di `audit/full-system/2026-11-30-rencana-input-ai-ocr.md`.

Ringkas:
- **MVP:** scan faktur/nota/surat jalan → review → prefill penerimaan; commit lewat `createReceipt` (bukan AI langsung).
- **Model:** default `gemini-3.8-flash` (Des 2026), fallback `gemini-3.5-flash-lite` setelah eval; structured output + Zod + validasi total/PPN/duplikat.
- **Keamanan:** API key server-only, paid tier, inline ≤10 MB (tanpa Files API), retensi, audit, kuota, feature flag.
- **Biaya:** estimasi Rp 60–300/dokumen (1–3 halaman); 1.000 dokumen/bulan Rp 60k–300k.
- **Roadmap:** Fase 0 eval (1–2 minggu) → MVP penerimaan (2–3 minggu) → perluasan (3–4 minggu) → dokumen berisiko tinggi (4–6 minggu).
- **Gate:** header ≥95%, line F1 ≥90%, waktu input turun ≥50%, 0 auto-post, 0 kebocoran tenant.

---

## 11. Roadmap prioritas (gabungan audit + fitur)

### 0–2 minggu (blocker & quick wins)
1. **P0 PAY-01**: idempotency pembayaran payroll per attempt; test pay→void→pay.
2. **P0 POS-01/POS-02**: guard void sale/AR payment, refund laci, kredit terpakai; test retur + void.
3. **P1 ACC-01/ACC-02/ACC-03/ACC-04**: approval jurnal via draf, bank unmatch, reversal periode tertutup, kontrol utang beban.
4. **P1 PAY-02..PAY-10**: kasbon clamp, cuti tak berbayar, THR, final pay, new joiner, JP/TER, offboarding.
5. **P1 SEC-01**: lockout 2FA native.
6. Audit route ekspor + redaksi audit HPP + body limit API.
7. Perbaiki env E2E/CI + smoke server; tambah draf/guard form.

### 2–6 minggu (hardening)
1. Observability: metrics/tracing/alert + request ID.
2. Worker/queue untuk ekspor/impor/payroll/OCR batch.
3. Attachment quota + AV + retensi; audit log partisi/arsip.
4. Load test 10k/100k produk, 20+ terminal, jurnal besar.
5. Tabel keyboard/`TableScroll`, target sentuh 44px, `ProductPicker`/`PartyCombobox`, kartu mobile.
6. Tambah scoping gudang per user/cabang bila multi-cabang; MFA wajib role sensitif.

### 6–12 minggu (fitur)
1. OCR MVP penerimaan (lihat rencana AI).
2. Vendor bill/3-way match + GRNI.
3. Landed cost.
4. RFQ/supplier price list.
5. Reorder per gudang + destination warehouse PO.
6. PPh 23/4(2) recap, e-Faktur/SPT.
7. Multi-currency/consolidasi bila dibutuhkan.

---

## 12. Verifikasi dan status temuan baru

| Item | Status |
|---|---|
| GUD-23 set mode menurunkan stok tanpa jurnal | **ditemukan & diperbaiki** saat audit; `postImportStockJournal` kini Dr Modal/Cr Persediaan untuk nilai negatif; `stockProvided` mencegah sel kosong dianggap 0; penurunan dinilai pada biaya buku; test integrasi ditambahkan |
| Nomor rekening bank penuh di payload client | **ditemukan & diperbaiki** saat audit; `bankAccountNumber` hanya dikirim bila `canManage` |
| E2E env/CI | **diperbaiki** di `playwright.config.ts` (dotenv + insecure/localhost flags); subset 25/25 |
| SEC-09 ekspor tanpa audit | **diperbaiki** saat audit: `audit-export.ts` + 20 route ekspor; test `audit-export.test.ts` |
| ACC-10 ekspor jurnal terpotong diam-diam | **diperbaiki** saat audit: route melempar error bila melebihi 10.000 baris |
| ACC-11 akun kas/bank nonaktif hilang dari laporan | **diperbaiki**: himpunan laporan mencakup akun nonaktif; pemilih/posting tetap aktif; test `acc-11-inactive-cash-reports.test.ts` |
| E2E penerimaan tidak memilih pemasok setelah GUD-08 | **test diperbarui**; 4/4 test file terkait lulus |
| E2E env `BISA_ALLOW_INSECURE_AUTH_URL` | **diperbaiki** di `playwright.config.ts`; `security-headers.spec.ts` lulus tanpa ekspor manual |
| E2E baseline demo | **belum diperbaiki**; rekomendasi OPS-04 |
| Unit/integration/typecheck/lint/build | lulus |
| E2E penuh tanpa reseed | 69 lulus, 3 gagal, 8 skipped; 2 kegagalan penerimaan sudah diperbaiki di test, 1 kegagalan laporan karena baseline demo |
| E2E subset UI/security/role/a11y | 25/25 lulus |
| RLS coverage (query DB) | 0 tabel ber-`company_id` tanpa RLS; 0 tabel RLS tanpa policy |
| Role DB | `app_user` bukan superuser/bypass RLS; `erp` owner untuk migrasi |
| Invariant DB | 0 mismatch stok vs movement; 0 jurnal posted tidak seimbang; 0 jurnal posted tanpa baris |

---

## 13. Lampiran bukti

- `docs/BUSINESS_RULES.md` — aturan jurnal/stok/approval.
- `docs/MODULE_BOUNDARIES.md` — kepemilikan tabel & modul.
- `docs/DESIGN-STANDARD-TABLE-FORM.md` — standar UI.
- `docs/worflow.md` — peta workflow (snapshot 29 Nov 2026; sebagian sudah usang).
- `docs/UI_UX_AUDIT_2026-11-10.md` — temuan UX & status.
- `audit/ARCHITECTURE_MAP.md` — peta arsitektur (sebagian angka sudah usang).
- `audit/remediation/2026-11-30-gudang-*.md` — remediasi Gudang.
- `src/db/migrations/0095-0098` — perubahan skema terbaru.
- `.github/workflows/ci.yml` — gate CI.
- `playwright.config.ts`, `e2e/global-setup.ts` — gate E2E.
