# Rencana Perbaikan: Modul Gudang Bisa ERP

Tanggal: 29 November 2026
Sumber temuan: Audit Gudang (analisis 29 November 2026) + register `docs/worflow.md` §5
Status rencana: disetujui — Batch 1 selesai dan terverifikasi

## Ringkasan

- Total temuan: **38**
- Terkonfirmasi: **36** (33 penuh, 3 sebagian)
- Tidak terkonfirmasi: **0**
- Perlu info: **0**
- Tidak teruji: **2** (F-20 scanner fisik, F-35 load test)
- Direncanakan untuk Batch 1: **8 item** (11 temuan)
- Ditunda / butuh keputusan produk: **27 temuan**
- Peluang AI/agent: **8** (dicatat terpisah, bukan defek)

## Koreksi hasil validasi

Validasi ulang menemukan empat temuan yang perlu dikoreksi cakupannya. Ini mencegah perbaikan dikerjakan untuk masalah yang sebenarnya sudah ada.

| Temuan | Koreksi |
|---|---|
| F-05 | Penutupan selisih transfer **sudah ada** (`stock_documents.difference_reason`, `closeRemainder`, alasan wajib). Gap yang tersisa hanya **approval transfer**. |
| F-14 | Pengingat siklus opname per gudang/kategori **sudah ada** (`company_settings.opname_cycle`, `getOpnameReminders`). Gap yang tersisa: klasifikasi ABC/velocity dan pembuatan tugas otomatis. |
| F-16 | Kartu batch dan kartu serial per produk **sudah ada** (`produk/[id]`). Gap yang tersisa: genealogy batch/serial → penjualan/pelanggan untuk recall. |
| F-30 | Ekspor valuasi persediaan **sudah ada** (`/api/export/inventory`, CSV/XLSX). Gap yang tersisa: ekspor pergerakan, PO, GRN, dan kartu stok. |

## Item perbaikan Batch 1

Urutan mengikuti dampak tinggi × usaha kecil/menengah lebih dulu. Satu item diselesaikan dan diverifikasi sebelum item berikutnya.

| Urutan | Item | ID temuan | Dampak | Usaha | Akar masalah (dugaan) | Langkah perbaikan | Cara verifikasi | Dependensi | Status |
|---|---|---|---|---|---|---|---|---|---|
| 1 | Diagnostik integritas stok | F-29 | tinggi | kecil | `stock_on_hand` adalah cache yang ditulis aplikasi; tidak ada pemeriksaan global terhadap Σ `stock_movements` | Tambah fungsi baca yang membandingkan on-hand vs movement sum per produk/gudang, plus cek Σ batch untuk produk track-batch; tampilkan halaman diagnostik + ekspor | Test integrasi dengan fixture drift yang disuntik langsung; halaman merender selisih; tanpa drift = nol; typecheck/lint | - | selesai — terverifikasi |
| 2 | Lampiran bukti dokumen gudang | F-09 | tinggi | sedang | Infrastruktur lampiran ada, tetapi `AttachmentEntityType` hanya `journal_entry`/`expense` dan `assertEntity` belum mengenal dokumen stok | Perluas tipe entity ke `stock_receipt`, `supplier_return`, `stock_document`; tambah ownership check; pasang komponen `DocumentAttachments` di halaman detail penerimaan, retur, penyesuaian/opname, transfer | Test integrasi upload/list/delete untuk tiap entity + tolak entity tenant lain; e2e unggah satu bukti; audit tercatat | - | selesai — terverifikasi |
| 3 | Ekspor pergerakan, PO, GRN, kartu stok | F-30 | sedang | sedang | Ekspor valuasi sudah ada; halaman lain belum punya route ekspor | Tambah route CSV streaming dengan filter yang sama seperti halaman (gudang, tanggal, jenis, status); tautan ekspor di halaman | Test integrasi header/baris/filter; file terunduh; audit ekspor | - | selesai — terverifikasi |
| 4 | Approval opname + alasan selisih per baris | F-02, F-03 | tinggi | sedang-besar | `createOpname` langsung `posted`; `stockDocuments` sudah punya status `pending` + jejak approval, tetapi belum dipakai opname; `stock_document_lines.reason` masih diisi tetap `"Stok opname"` | Tambah setting `opnameApprovalThreshold`; bagi alur menjadi simpan pending (tanpa movement/jurnal) dan posting setelah checker; isi reason per baris dari UI; tolak self-approval; tampilkan di review | Test integrasi: di atas ambang → pending tanpa stok/jurnal; approve → posted; reject → rejected; di bawah ambang → langsung posted; reason tersimpan; self-approval ditolak | Keputusan D1, D2; migrasi setting | selesai — terverifikasi |
| 5 | Cutoff/freeze opname | F-01 | tinggi | sedang | Opname mengunci stok saat posting, bukan saat hitung; movement antara hitung dan posting masuk ke selisih | Rekam `countStartedAt` per tugas; saat posting, deteksi movement gudang setelah waktu itu; default: tampilkan exception + wajib acknowledge; opsi hard freeze per perusahaan bila dipilih | Test integrasi: movement setelah mulai muncul sebagai exception; posting tanpa acknowledge ditolak; tanpa movement bersih; hard freeze menolak movement | Keputusan D3; skema `opname_tasks` | selesai — terverifikasi |
| 6 | Filter gudang dashboard + umur in-transit | F-36, F-37 | sedang | kecil | `getWarehouseDashboardData` company-wide; `getInTransitSummary` hanya count/value | Tambah parameter gudang ke query dashboard + pemilih persisten; tambah tanggal kirim/umur hari ke ringkasan in-transit dan kartu | Test integrasi angka berubah per gudang; umur dihitung dari tanggal dokumen; e2e pemilih | - | selesai — terverifikasi |
| 7 | Inbox persetujuan gudang | F-38 | sedang | sedang | Approval tersebar: penyesuaian di daftar dokumen, PR di halaman PR, opname belum ada | Halaman `/app/gudang/persetujuan` yang mengagregasi penyesuaian pending, PR submitted, dan opname pending (setelah item 4); filter jenis/nilai/umur; aksi approve/reject memakai domain yang ada | Test integrasi hitungan dan izin; approve dari inbox memposting dokumen; e2e satu alur | Item 4 | selesai — terverifikasi |
| 8 | Aksi expiry + perluasan Mode Operasi | F-13, F-18 | sedang | kecil | Dashboard expiry hanya teks; Mode Operasi hanya PO, transfer, opname | Tambah tautan/aksi dari baris expiry ke penyesuaian terisi (produk/batch/qty/alasan); tambah kartu low-stock, expiry, dan approval ke antrean operasi | Test integrasi prefill; e2e baris expiry membuka form; kartu operasi muncul hanya bila ada data | Item 2/7 (tautan) | selesai — terverifikasi |

## Temuan ditunda atau di luar Batch 1

| ID | Ringkasan | Alasan ditunda | Keputusan pengguna |
|---|---|---|---|
| F-04 | PO belum bisa direvisi / belum ada approval | Perlu desain versi/revisi + ambang; Batch 2 | Setujui Batch 2? |
| F-05 | Transfer belum punya approval | Minta approval ambang; Batch 2 | Ambang transfer? |
| F-06 | Penerimaan langsung posting tanpa review | Bertentangan dengan fast path; butuh keputusan produk | Review hanya di atas ambang? |
| F-07 | Scoping gudang per user | Perubahan skema + model akses; security review | Per user atau per role? |
| F-08 | Stok negatif hanya efektif di POS | Butuh keputusan kebijakan | Izinkan override gudang? |
| F-10 | Bin/rak/lokasi | Perubahan model stok besar; proyek tersendiri | Prioritaskan? |
| F-11 | Picking/packing/dispatch | Fitur baru; butuh alur penjualan | Prioritaskan? |
| F-12 | Putaway/kapasitas | Bergantung F-10 | Ikut F-10 |
| F-14 | ABC/velocity cycle count | Pengingat waktu sudah ada; ABC butuh data + desain | Prioritaskan? |
| F-15 | QC hold saat receipt | Butuh status baris/karantina baru | Prioritaskan? |
| F-16 | Genealogy batch/serial → pelanggan | Laporan baru; butuh query lintas penjualan | Prioritaskan? |
| F-17 | Serial surplus opname | Butuh UI serial pada hitung | Prioritaskan? |
| F-19 | Offline gudang | Arsitektur outbox baru | Prioritaskan? |
| F-20 | Uji scanner fisik | Butuh perangkat | Kapan uji? |
| F-21 | Replenishment forecast | Butuh data 12 bulan; optimasi query bisa jadi quick win terpisah | Prioritaskan? |
| F-22 | RFQ/perbandingan harga | Fitur pengadaan baru | Prioritaskan? |
| F-23 | Vendor bill/3-way match | Entity + matching baru | Prioritaskan? |
| F-24 | Landed cost | Alokasi + AVCO; butuh keputusan metode | Metode alokasi? |
| F-25 | Konsinyasi | Model kepemilikan stok baru | Prioritaskan? |
| F-26 | Multi-currency | Model kurs + revaluasi | Prioritaskan? |
| F-27 | Supplier scorecard | Laporan baru | Prioritaskan? |
| F-28 | PR edit + budget check | Butuh desain budget | Prioritaskan? |
| F-31 | Aging stok + matriks produk × gudang | Laporan baru | Prioritaskan? |
| F-32 | Alert low stock/expiry/approval | Butuh kanal (in-app/email/WA) | Kanal mana? |
| F-33 | Search read-only via GET | Lintas POS; jadwalkan terpisah | Ikut POS? |
| F-34 | Background job queue | Infrastruktur baru | Prioritaskan? |
| F-35 | Load test | Butuh lingkungan + target volume | Target volume? |

## Peluang AI/agent (dicatat, belum dikerjakan)

| ID | Use case | Fase | Guardrail |
|---|---|---|---|
| AI-1 | OCR faktur/DO → draft penerimaan | 1 | Konfirmasi manusia, confidence, duplicate invoice |
| AI-2 | Anomaly detection adjustment/void/transfer/drift | 1 | Read-only + queue review |
| AI-3 | Replenishment agent | 2 | Draft PR/PO, budget + approval |
| AI-4 | Warehouse copilot Q&A | 2 | Permission-aware, sitasi dokumen |
| AI-5 | Count assistant | 2 | Konfirmasi per baris, tidak auto-post |
| AI-6 | Putaway/slotting optimizer | 3 | Saran + approve |
| AI-7 | Expiry/markdown agent | 3 | Batas diskon + approval |
| AI-8 | Supplier negotiation assistant | 3 | Manusia yang mengirim |

## Keputusan yang dibutuhkan

- **D1 — Approval opname:** ambang nilai default? Rekomendasi: Rp1.000.000 (sama dengan penyesuaian), dapat diubah di Pengaturan.
- **D2 — Alasan selisih:** wajib untuk semua baris selisih, atau hanya di atas ambang? Rekomendasi: wajib untuk semua selisih non-nol.
- **D3 — Freeze opname:** hard freeze (blokir transaksi gudang) atau cutoff + exception report? Rekomendasi: cutoff + exception sebagai default, hard freeze opsional.
- **D4 — Batch 1:** setujui 8 item di atas untuk dikerjakan sekarang?
- **D5 — Lampiran:** batas 5 MB dan tipe PNG/JPEG/WebP/PDF seperti jurnal? Rekomendasi: ya, dengan retensi mengikuti kebijakan perusahaan.
- **D6 — Ekspor:** CSV saja atau CSV + XLSX? Rekomendasi: CSV untuk semua, XLSX untuk kartu stok/valuasi.
- **D7 — Scoping gudang:** per user atau per role? Rekomendasi: per user dengan default gudang, karena satu user bisa berpindah cabang.

## Log perubahan status

- 29 November 2026: rencana dibuat; 38 temuan diinventarisasi, 36 terkonfirmasi, 2 tidak teruji. Belum ada perubahan kode.
- 29 November 2026: Batch 1 disetujui. Delapan item dikerjakan paralel di tiga worktree (opname, reporting, evidence); migrasi 0093 hanya di stream opname, migrasi 0094 untuk batch penyesuaian.
- 29 November 2026: ketiga stream merge (`a2d9189`, `4376707`, `b60953e`), konflik `stock-documents.ts`/`batches.ts` diselesaikan, temuan reviewer P1/P2 ditutup di commit `4c79f28`.
- 29 November 2026: verifikasi akhir — unit 159 file/1.323 test, integrasi gudang 26 file/205 test, build+typecheck, lint 0 error, e2e 10/10. Laporan: `2026-11-29-gudang-laporan.md`.
- 29 November 2026: tindak lanjut review — ack opname memakai daftar ID movement, guard hapus produk, kartu stok urut tanggal bisnis, total diagnostik halaman luar rentang, filter daftar produk `active+hasStock`; commit `01c202f`.
