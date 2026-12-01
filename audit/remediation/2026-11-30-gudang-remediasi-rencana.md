# Rencana & Status Remediasi Modul Gudang

Tanggal: 30 November 2026
Sumber: `audit/remediation/2026-11-30-gudang-audit.md` (8 P1, 15 P2)
Prinsip: correctness dulu, perubahan kecil dan reversible, migrasi aditif, test DB terpisah, POS tidak disentuh.

## Aturan kerja

- Jangan mengubah POS.
- Jangan mengedit migrasi yang sudah terpasang; perubahan skema = migrasi baru.
- Uang dan qty memakai Decimal; jurnal hanya lewat `postJournal`.
- Setiap perbaikan P1 punya test regresi; P2 yang menyentuh data punya test integrasi.
- Migrasi diuji pada database `*_test`, bukan database kerja.

## Fase 0 — baseline

| Langkah | Status |
|---|---|
| Working tree diperiksa; laporan audit & rencana dicatat | selesai |
| DB uji `bisa_pos_native_test` dimigrasi & dipakai untuk integration | selesai |
| Test Gudang yang ada dijalankan sebagai baseline | selesai |

## Fase 1 — P1 correctness

| ID | Perbaikan | Status | Bukti / test |
|---|---|---|---|
| GUD-01 | Guard terpusat `applyStockMovement`: produk `trackStock=false` ditolak dengan pesan spesifik; stok/jurnal tidak dibuat | **selesai** | `inventory/movements.ts`; `goods-receipt.test.ts` (GUD-01) |
| GUD-02 | Snapshot hitung opname lengkap (termasuk selisih nol) + revalidasi stok saat approval | **selesai** | migrasi 0095 `count_snapshot`; `opname-approval.test.ts` (GUD-02) |
| GUD-03 | Void transfer yang sudah menutup `transfer_difference` ditolak; stok hantu dicegah | **selesai** | `inventory/documents.ts`; `fix-gdg-tahap2.test.ts` (GUD-03) |
| GUD-05 | Satu saldo klaim retur: pemakaian kredit lewat AP/pembayaran menyinkronkan `supplier_returns.resolved_amount`; pemulihan void ikut sinkron; migration data 0096 | **selesai** | `supplier-returns/claim-sync.ts`, `party-credits.ts`; `supplier-returns.test.ts` (GUD-05) |
| GUD-05b | Semantik `refund`/`replacement`: netting utang lebih dulu dipertahankan (sesuai alur akuntansi & test lama); hint UI diperjelas agar pengguna tidak mengira klaim penuh selalu tersedia | **selesai (dokumentasi perilaku)** | `supplier-return-lines.ts`; test lama tetap hijau |
| GUD-06 | Pemasok hanya untuk pembelian/bonus; provenance retur difilter `purchase`/`bonus`; UI mereset pemasok | **selesai** | `receipts.ts`, `provenance.ts`, `receipt-form.tsx`; `supplier-returns.test.ts` (GUD-06) |
| GUD-07 | Faktur pajak masukan (nomor, tanggal, masa pajak) disimpan & diedit; tampil di detail; AP mencari/menampilkan referensi | **selesai (level receipt)** | migrasi 0095; `receipt-invoice.ts`, `arap-page.ts`; `goods-receipt.test.ts` (GUD-07) |
| GUD-08 | Placeholder pemasok, wajib pilih, blokir ganti pemasok saat ada baris, konfirmasi ganti PO, reset field faktur | **selesai** | `receipt-form.tsx`, `purchase-order-form.tsx`, `purchase-advance-form.tsx` |
| GUD-04 | Approval PO opsional `poApprovalThreshold`; kirim diblokir sampai disetujui pengguna lain; approve/reject + inbox + audit; label kirim jujur | **selesai (opt-in)** | migrasi 0097/0098; `purchasing/approval.ts`, `approval-inbox.ts`; `purchase-order.test.ts` (GUD-04) |

## Fase 2 — P2 safety & finansial

| ID | Perbaikan | Status |
|---|---|---|
| GUD-12 | Nomor faktur tampil/dicari di AP; due date dibekukan saat posting dari tanggal faktur + termin | **selesai** |
| GUD-13 | HPP tidak dikirim ke client tanpa `inventory.cost` (rekomendasi, daftar produk, form produk) | **selesai** |
| GUD-18 | Kunci idempotensi penerimaan transfer (replay tidak menambah stok); advisory lock satu opname pending per gudang. **Urutan lock produk/on-hand/batch masih belum seragam — lihat audit penuh.** | **sebagian** |
| GUD-19 | Label “Tandai terkirim” + penjelasan tidak mengirim email; approval PO nyata | **selesai (label/approval)** |
| GUD-21 | Konfirmasi “Tandai 0” pada opname | **selesai (konfirmasi)** |
| GUD-22 | Gudang nonaktif ditolak untuk dokumen baru; gudang default/aktif terakhir tidak dapat dinonaktifkan | **selesai** |
| GUD-23 | Impor produk bisa mode `add` vs `set`; mode set menyetel on-hand dan mencegah penggandaan. **Residual:** guard batch/serial memakai flag file, sel kosong vs nol, dan updateExisting menimpa field kosong — lihat audit penuh. | **sebagian** |
| GUD-15 | Tautan “stok menipis” semua gudang memakai agregat `warehouse=all`; reorder point per gudang belum | **sebagian** |
| GUD-16 | Picker PR/reservasi masih `<select>`; belum searchable | **belum** |
| GUD-17 | Pemilihan seri eksplisit retur/transfer/penyesuaian belum | **belum** |
| GUD-20 | Draf persisten + guard navigasi + tempel baris belum | **belum** |
| GUD-21b | Parser GS1 batch/ED/seri, OCR/foto | **belum** |
| GUD-22b | Approval matrix void/retur/settlement + bulk approve berringkasan | **belum** |

## Fase 3 — fitur yang membutuhkan keputusan produk/skema

| ID | Pekerjaan | Dependensi |
|---|---|---|
| GUD-09 | Vendor bill/3-way match/GRNI | keputusan akuntansi: receipt = invoice atau bill terpisah |
| GUD-10 | Landed cost/alokasi ongkir | metode alokasi (nilai/qty/weight/volume) |
| GUD-11 | Multi-PO/consolidated receipt/one invoice many receipts | perubahan model invoice |
| GUD-14 | Supplier price list/RFQ | kebutuhan approval & harga pemasok |
| GUD-15b | Reorder point per produk×gudang + destination warehouse PO | perubahan master/PO |
| GUD-17b | Serial selection untuk transfer/adjustment | UI/domain serial |
| GUD-21c | OCR/photo count/forecast | vendor AI & privasi |

## Fase 4 — verifikasi

| Pemeriksaan | Hasil |
|---|---|
| `pnpm typecheck` | lulus |
| `pnpm lint` | lulus (0 error; warning lama) |
| `pnpm test` (unit, 159 file) | 1325 lulus |
| Integration penuh (`tests/integration`, 151 file) | 1177 lulus |
| `pnpm build` | lulus |
| Migrasi 0095–0098 di DB `*_test` | diterapkan |
| Test regresi baru | GUD-01/02/03/04/05/06/07/18/22/23, scope gudang semua |

## Catatan keputusan

- Approval PO bersifat **opt-in** (bawaan mati) agar perusahaan dengan satu pengguna tidak terkunci; aktifkan di Pengaturan → Gudang.
- `refund` dan `replacement` tetap memotong utang terbuka lebih dulu (netting) sesuai perilaku akuntansi yang sudah diuji; hint UI menjelaskan bahwa sisa klaim yang dapat direfund/diganti adalah setelah netting. Perubahan perilaku penuh membutuhkan keputusan produk terpisah.
- Migrasi 0096 merapikan data lama yang mungkin sudah divergen antara `party_credits.used_amount` dan `supplier_returns.resolved_amount`.
- Reorder point per gudang, vendor bill, landed cost, multi-PO/invoice, RFQ, dan OCR tetap membutuhkan keputusan produk/skema sebelum diimplementasikan.
