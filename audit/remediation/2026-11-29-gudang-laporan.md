# Laporan Perbaikan: Modul Gudang Bisa ERP

Tanggal: 29 November 2026

## Ringkasan hasil

- Selesai dan terverifikasi: **8 item / 11 temuan** Batch 1
- Gagal verifikasi: **0**
- Tidak terkonfirmasi: **0**
- Ditunda / di luar Batch 1: **27 temuan** (fitur besar dan keputusan produk)
- Butuh keputusan lanjutan: **6** (lihat bagian bawah)

## Perbaikan yang selesai

| ID temuan | Perubahan yang dilakukan | Bukti verifikasi | Catatan |
|---|---|---|---|
| F-29 | Fungsi `getStockIntegrity` + halaman `/app/gudang/diagnostik`, ekspor CSV, script cron `check:stock-integrity` | Test integrasi `gudang-batch1-integrity-dashboard`; script exit 0 pada data demo; unit/typecheck | Hanya deteksi, tidak ada repair otomatis |
| F-09 | Lampiran `stock_receipt`, `supplier_return`, `stock_document`; izin per entity; UI di detail penerimaan/retur/dokumen stok; auth sebelum parse multipart; GET metadata sebelum isi; tombol upload mengikuti izin | Test integrasi `attachments` (termasuk tenant lain); e2e tidak mengunggah file | Batas 5 MB, MIME PNG/JPEG/WebP/PDF |
| F-30 | Ekspor CSV pergerakan, PO, penerimaan, kartu stok, integritas; filter `returnStatus`; cursor timestamp presisi mikrodetik | Test `export-keyset` (5 movement satu `created_at`, halaman 2 baris); unit route; typecheck | Kartu stok kini urut tanggal bisnis seperti ekspor |
| F-02 | Setting `opnameApprovalThreshold` (default Rp1 jt), dokumen `pending` tanpa movement/jurnal, `approveOpname`/`rejectOpname`, maker ≠ checker, inbox | Test integrasi `opname-approval` 9 test | Pembuat dapat menarik dokumennya sendiri |
| F-03 | Alasan per baris selisih; UI wajib min. 3 karakter; action publik menolak baris selisih tanpa alasan | Test integrasi alasan tersimpan; review panel | Domain langsung tetap kompatibel |
| F-01 | Sesi hitung + snapshot, deteksi movement setelah mulai, acknowledge, `countStartedAt`/`countExceptions`; delta memakai stok terkini yang dikunci; guard satu opname pending per gudang | Test snapshot: stok 10 → jual 2 → hitung 8 → stok 8 tanpa jurnal palsu; test dua pending ditolak; `warehouse-race` | Cutoff lembut, bukan hard freeze |
| F-38 | Halaman `/app/gudang/persetujuan` menggabungkan penyesuaian pending, opname pending, PR submitted; umur, nilai, exception count; aksi domain | Test integrasi inbox; e2e tidak membuka inbox | Approve tetap satu klik; exception ditampilkan di ringkasan |
| F-36/F-37 | Filter gudang dashboard (KPI, movement, expiry), pemilih gudang; umur in-transit tertua; nilai in-transit diprorata sisa qty | Test integrasi filter dashboard + `oldestDays`; e2e `gudang-workflow` | Nilai in-transit memakai `qty sisa × unitCost` |
| F-13 | Prefill penyesuaian dari baris expiry: produk, gudang, qty, alasan, batch; batch eksplisit pada domain/DB/UI | Test `adjustment-batch` (batch diklik berkurang, batch FEFO lain tetap; qty melebihi batch ditolak); unit prefill | Batch disimpan di `stock_document_lines.batch_id` |
| F-18 | Kartu agregat Mode Operasi: stok menipis, expiry, persetujuan; query count ringan; tautan ke halaman sumber | Test integrasi `gudang-operation-queue`; unit agregat | Kartu nol tidak dirender |
| F-36 (parsial) | Tautan stok menipis membawa `active=1&hasStock=1&warehouse=...` agar cocok dengan scope KPI | Test integrasi dashboard | Mode “semua gudang” masih memakai daftar gudang default |

## Temuan yang belum selesai

| ID temuan | Status | Alasan | Langkah berikutnya |
|---|---|---|---|
| A-P2-2 | Terbuka | `acknowledgeMovements` masih boolean; movement baru setelah pratinjau bisa lolos | Kirim daftar ID/hash movement yang dilihat; bandingkan saat posting |
| A-P2-4 | Sebagian | Exception count dan waktu snapshot tampil, tetapi approve inbox belum memaksa buka detail/dialog | Tambah dialog konfirmasi berisi nilai, gudang, exception; tombol di detail |
| A-P2-6 | Terbuka | FK snapshot dapat memblokir hapus produk/gudang dengan error mentah; belum ada TTL sesi | Tambah guard delete ramah + cleanup sesi `open` |
| A-P2-7 | Terbuka | Deteksi memakai `created_at` (waktu mulai transaksi), bukan watermark statement | Gunakan `clock_timestamp()`/sequence movement |
| B-P2-1 | Sebagian | Paritas KPI vs daftar untuk mode “semua gudang” belum identik | Dukung mode semua gudang di daftar produk atau ubah tautan |
| B-P2-2 | Terverifikasi kode | Filter `returnStatus` sudah diteruskan; belum ada test integrasi khusus | Tambah test filter “Diretur penuh” |
| G-18/G-19/G-21/G-22/G-24 | Ditunda | Vendor bill, revisi/approval PO, scoping gudang, konsistensi stok negatif, serial opname | Batch berikutnya |
| G-11/G-14/G-20 | Ditunda | RFQ, landed cost, konsinyasi, multi-currency, forecasting, ABC | Proyek produk terpisah |
| AI-1…AI-8 | Ditunda | Butuh keputusan provider, data, dan guardrail | Mulai dari OCR + anomaly detection read-only |

## Risiko dan hal yang perlu dipantau

- Migrasi **0093** (opname control) dan **0094** (batch penyesuaian) sudah diterapkan ke database dev dan database uji `bisa_erp_batch1_test`; deployment lain wajib `pnpm db:migrate`.
- Migrasi 0093 memberi default ambang approval Rp1.000.000 pada baris lama; opname besar di perusahaan lama kini masuk approval.
- Cutoff opname bersifat **lembut**: transaksi tidak diblokir; movement setelah hitung hanya dilaporkan. Hard freeze belum tersedia.
- Sesi hitung yang ditinggalkan (reload/ganti gudang) belum dibersihkan otomatis; snapshot dapat menumpuk.
- Approve inbox masih satu klik; exception terlihat di ringkasan, tetapi checker belum dipaksa membuka detail.
- E2E baru mencakup alur lama (filter, tabel, kerapian UI); form approval/exception/upload belum diuji browser.
- Deteksi drift memakai agregasi ledger penuh per halaman; pada volume besar perlu indeks/ukur query.

## Temuan baru yang muncul selama perbaikan

| ID baru | Ringkasan | Status |
|---|---|---|
| X-01 | Cursor ekspor kehilangan presisi mikrodetik → baris hilang/duplikat di batas halaman | **FIXED** — cursor `to_char` + test 5 movement satu timestamp |
| X-02 | Body multipart diparse sebelum autentikasi | **FIXED** — `requireAuth` + content-length sebelum `formData` |
| X-03 | Prefill batch hanya masuk catatan, tidak mengikat batch stok | **FIXED** — `batch_id` line + validasi qty batch |
| X-04 | Delta opname snapshot mengurangi movement yang sudah tercermin di hitungan fisik | **FIXED** — delta memakai stok terkini terkunci; snapshot hanya exception |
| X-05 | Dua opname pending dapat menerapkan delta dua kali | **FIXED** — satu pending per gudang |
| X-06 | Dashboard menampilkan total dokumen tanpa `inventory.cost` | **FIXED** — nilai disamarkan |

## Verifikasi akhir

| Perintah | Hasil |
|---|---|
| `pnpm typecheck` | lulus, 0 error |
| `pnpm lint` | 0 error, 11 warning lama |
| `pnpm test` | 159 file / 1.323 test lulus |
| `pnpm exec vitest run <26 file integrasi gudang>` | 26 file / 205 test lulus |
| `pnpm build` | lulus (Next build + tsc) |
| `pnpm exec playwright test e2e/gudang-workflow.spec.ts e2e/table-form-guard.spec.ts e2e/ui-neatness-guard.spec.ts` | 10/10 lulus |
| `pnpm check:stock-integrity` pada data demo | drift 0, exit 0 |

## Commit

- `a2d9189` — reporting/visibility stream
- `4376707` — evidence/floor UX stream
- `b60953e` — opname control stream
- `4c79f28` — penutupan temuan review (P1/P2)
- Merge: `f159e94`, `be8b12f`, `4f9f644`
