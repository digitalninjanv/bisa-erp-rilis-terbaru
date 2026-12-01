# Audit Modul Gudang — Peta Fitur, Alur, dan Kesiapan Operasional

**Tanggal:** 30 November 2026  
**Jenis:** audit baca-saja (read-only). Tidak ada kode, UI, atau data yang diubah; tidak ada e2e/integration/SQL yang dijalankan.  
**Cakupan:** `src/app/app/gudang/**`, `src/components/gudang/**`, domain `src/server/inventory/**`, pembelian, retur pemasok, persediaan, approval, impor, dan laporan Gudang. **POS tidak diaudit.**  
**Metode:** pembacaan source dan test kontrak, ditambah riset dokumentasi resmi Odoo dan Accurate Online lewat Exa MCP, skill `web-search`, dan verifikasi silang. Audit dibagi ke enam subagent: riset acuan, pengadaan/barang masuk, operasi stok/master data, retur/faktur/integrasi, UX input + OCR/AI, dan verifikasi klaim audit lama.

> **Batasan bukti:** temuan di bawah adalah **source-confirmed** dari file:line saat ini. Temuan yang membutuhkan pembuktian runtime ditandai **“perlu repro”**. Tidak ada klaim bahwa alur sudah lulus uji browser/database pada audit ini.

---

## 1. Ringkasan eksekutif

Modul Gudang **jauh lebih lengkap dari sekadar barang masuk**. Yang sudah ada dan terhubung ke domain: permintaan pembelian, PO, penerimaan langsung/tertaut PO, uang muka, retur pemasok dengan klaim kredit, transfer dua tahap, penyesuaian, opname buta/cycle count, batch/expiry/FEFO, serial, reservasi, mode operasi scan, impor master/stok awal, approval, audit trail, dan laporan valuasi/kartu stok.

**Tidak ditemukan P0** pada jalur normal. Namun ada **8 temuan P1** yang menyentuh integritas stok/uang atau kontrol finansial, dan **15 temuan P2** pada faktur, landed cost, approval, skala input, serta traceability.

Tiga kesimpulan utama:

1. **Alur inti pembelian–penerimaan–utang sudah benar untuk kasus sederhana**, tetapi belum menjadi rantai **PO–GRN–vendor bill–pajak** yang lengkap. Penerimaan masih menjadi dokumen utang sekaligus dokumen stok.
2. **Kontrol approval tidak merata.** PR, penyesuaian, opname, dan penerimaan transfer punya maker-checker; PO, retur pemasok, void penerimaan, dan settlement klaim tidak.
3. **Input masih manual-heavy.** Untuk faktur 50–200 baris, satu produk per pencarian/pindai, batch/ED/seri diketik, dan tidak ada tempel/impor baris. Di sinilah OCR/GS1/AI paling bernilai—bukan untuk menggantikan hitung fisik.

---

## 2. Peta fitur dan alur aktual

### 2.1 Inventaris fungsi

| Kelompok | Fungsi/halaman | Bukti utama |
|---|---|---|
| Ringkasan | KPI valuasi, stok menipis, expiry, antrean kerja, pergerakan terbaru | `src/app/app/gudang/page.tsx:137-310` |
| Pengadaan | Rekomendasi, PR, PO, riwayat/filter PO, cetak PO | `rekomendasi/page.tsx`, `purchase-request/page.tsx`, `pembelian/page.tsx`; `server/purchasing.ts:100-784` |
| Barang masuk | Penerimaan langsung/PO, sumber opening/bonus/customer return/other, PPN, diskon, uang muka, batch/expiry, serial, nomor faktur | `penerimaan/page.tsx:23-96`; `receipt-form.tsx:285-766`; `server/inventory/receipts.ts:144-286` |
| Retur pemasok | Retur dari GRN/manual, alasan, batch/seri, klaim kredit, refund, replacement, DP | `retur-pembelian/**`; `server/supplier-returns/**` |
| Uang muka | Buat/void, alokasi FIFO, konversi dari kredit retur | `uang-muka/page.tsx`; `server/purchase-advances.ts:41-622` |
| Operasi stok | Penyesuaian, transfer satu/dua tahap, opname full/cycle, tugas hitung, approval | `penyesuaian/page.tsx`, `transfer/page.tsx`, `opname/page.tsx`; `server/inventory/{adjustments,transfers,opname}.ts` |
| Persediaan | Pergerakan, reservasi, nilai persediaan, kartu stok per gudang, expiry, diagnostik | `pergerakan/page.tsx`, `reservasi/page.tsx`, `nilai/page.tsx`, `produk/[id]/page.tsx` |
| Master data | Produk, kemasan, kategori bertingkat, satuan, pemasok/pelanggan, merge duplikat, bulk edit | `produk/**`, `pemasok/**`, `kategori-satuan/**`, `server/master-data/**` |
| Impor | Wizard bertahap, edit baris, commit batch, stok awal + jurnal | `impor/page.tsx`; `components/gudang/import-wizard.tsx`; `server/actions/import/**` |
| Approval | Inbox PR, penyesuaian, opname; maker-checker | `persetujuan/page.tsx`; `server/inventory/approval-inbox.ts` |

### 2.2 Alur dokumen aktual

```mermaid
flowchart LR
  R[Stok minimum] --> PR[Permintaan pembelian]
  PR -->|approve| PO[PO draft]
  R -->|buat PO massal| PO
  PO -->|kirim| SENT[PO terkirim]
  SENT -->|terima sebagian/penuh| GRN[Penerimaan]
  GRN --> STOK[Stok + batch/seri + AVCO]
  GRN --> JRN[Jurnal: Persediaan / PPN Masukan]
  JRN -->|kredit| AP[Utang pemasok]
  JRN -->|tunai| KAS[Kas/Bank]
  GRN --> INV[No. faktur supplier — metadata]
  GRN --> RET[Retur pemasok]
  RET -->|potong utang / kredit| CLAIM[Klaim kredit]
  CLAIM --> RES[Refund / replacement / DP / potong pembelian]
  GRN --> VOID[Void + reversal]
  STOK --> TRF[Transfer]
  STOK --> ADJ[Penyesuaian]
  STOK --> OPN[Opname]
```

### 2.3 Status dan kontrol yang sudah ada

| Dokumen | Status nyata | Kontrol positif |
|---|---|---|
| PR | `submitted → approved/rejected → converted` | Maker ≠ checker; reject wajib alasan; ambang nilai memaksa peran senior (`purchase-requests.ts:149-196`) |
| PO | `draft → sent → partial → received`; `cancelled` sebelum receipt | Over-receipt dicegah agregat per produk; supplier/PO mismatch ditolak; PO dikunci `FOR UPDATE` (`purchasing.ts:299-425`) |
| Penerimaan | langsung `posted → void` | Idempotency key + fingerprint; duplikat nomor faktur per supplier; periode dicek; void membalik jurnal/stok/seri/PO (`receipts.ts:144-286`, `receipt-void.ts:260-360`) |
| Retur pemasok | `draft → posted → partially_resolved/resolved`; `void` sebelum resolusi | Plafon qty per supplier/produk dan per baris receipt; batch asal dicek; maker-checker posting (`supplier-returns/provenance.ts`, `posting.ts:139-175`) |
| Penyesuaian | `pending/posted/rejected/void` | Arah qty dinormalisasi per tipe; quarantine pindah gudang; override HPP butuh izin + alasan; approval threshold (`adjustments.ts:108-133`) |
| Transfer | satu tahap `posted`; dua tahap `in_transit → posted` | Penerimaan parsial, selisih perjalanan beralasan, four-eyes penerimaan (`transfers-receive.ts:80-92`) |
| Opname | `pending/posted/rejected`; sesi hitung `open → used` | Hitung buta, snapshot, movement exception, alasan per baris, maker-checker (`opname.ts:104-714`) |

---

## 3. Yang sudah benar dan patut dipertahankan

- **Stok dan jurnal satu transaksi.** `applyStockMovement` mengunci baris stok, menulis ledger dan cache dalam transaksi yang sama; stok negatif ditolak untuk dokumen gudang (`movements.ts:23-120`).
- **Batch/expiry/FEFO dan serial sudah nyata.** Bukan hanya kolom: batch expired tidak bisa dijual, FEFO dipakai, transfer mempertahankan batch, serial punya kartu dan validasi keluar (`batches.ts:273-415`, `serials.ts:184-241`).
- **Penerimaan punya idempotency dan duplikat faktur.** Replay payload sama mengembalikan dokumen pertama; nomor faktur ganda per supplier ditolak dengan lock (`receipt-idempotency.ts`, `receipts.ts:326-357`).
- **PO–GRN locks dan price variance.** PO dikunci, supplier/produk/qty dicek, selisih harga wajib alasan, alasan masuk audit (`receipts.ts:156-199,279-283`).
- **Return provenance dan klaim.** Retur dari GRN mengurangi payable receipt asal lebih dulu; sisanya menjadi kredit; resolusi refund/replacement/DP/offset tersedia (`supplier-returns/posting.ts`).
- **Maker-checker di domain, bukan UI.** PR, penyesuaian, opname, dan penerimaan transfer menolak pembuat yang sama (`purchase-requests.ts:169-171`, `adjustments-post.ts:378-388`, `opname.ts:651-661`, `transfers-receive.ts:80-92`).
- **Kartu stok per gudang, valuasi terpaginasi, pencarian pergerakan, edit baris impor, kategori bertingkat, kemasan multi-satuan, atribut kustom.** Semua sudah ada; klaim audit lama bahwa fitur ini “belum dibangun” sudah usang.
- **Audit trail dan lampiran.** Dokumen gudang punya lampiran gambar/PDF; audit mencatat void, override HPP, dan keputusan approval (`attachments.ts`, `document-attachments.tsx`).
- **Mode Operasi scan.** Satu kotak pindai untuk nomor dokumen/barcode/SKU, antrean PO/transfer/opname (`operation-queue.tsx:34-143`).

---

## 4. Temuan terverifikasi

### P1 — integritas stok/uang dan kontrol finansial

| ID | Temuan | Bukti | Dampak | Rekomendasi |
|---|---|---|---|---|
| **GUD-01** | **Produk non-stok/jasa tetap membuat stok dan jurnal persediaan** pada penerimaan, penyesuaian, transfer, dan opname. Picker produk tidak memfilter `trackStock`, dan `applyStockMovement` tidak memeriksa flag itu. | `products.trackStock` di `schema/catalog.ts:166`; `searchInventoryProductsAction` tanpa filter `trackStock` di `actions/inventory/produk.ts:554-609`; `applyReceiptStock` tanpa cek di `inventory/receipt-stock.ts:10-67`; jurnal debit persediaan di `receipt-journal.ts:80-148`; `applyStockMovement` tidak cek flag di `movements.ts:23-120` | Jasa/non-stok menambah stok fiktif, mengubah AVCO/valuasi, memicu stok menipis, dan membuat retur/opname salah. Pembelian jasa tidak bisa dibebankan sebagai beban. | Tolak produk `trackStock=false` di seluruh dokumen stok, atau modelkan pembelian jasa sebagai beban/aset terpisah. Tambahkan guard terpusat + test receipt/adjustment/transfer/opname. |
| **GUD-02** | **Opname pending memakai delta basi saat approval.** Delta dihitung saat dokumen dibuat, lalu approval memposting delta tersimpan tanpa menghitung ulang stok terkini. | `inventory/opname.ts:342-349` (delta vs stok saat create), `:407-437` (delta disimpan), `:559-580` (posting memakai delta), `:651-667` (approval tanpa revalidasi) | Jika stok bergerak setelah pending dibuat, stok akhir ≠ hasil hitung fisik. Jika stok turun melewati delta, approval gagal; jika naik, selisih hilang diam-diam. | Saat approval, kunci ulang stok dan bandingkan qty hitung tersimpan dengan stok terkini + movement setelah hitung. Blokir/recount bila drift; tampilkan “stok saat hitung vs saat approval”. |
| **GUD-03** | **Void transfer yang sudah ditutup dengan selisih perjalanan menambah stok hantu.** Void membalik semua movement `referenceType="transfer"`, termasuk `transfer_difference`; jurnal selisih tidak dibalik karena transfer dianggap tanpa jurnal. | `transfers-receive.ts:300-388` menulis `transfer_in` + `transfer_difference`; `documents.ts:77-87,209-253` membalik semua movement; `documents.ts:134-141` journal transfer = null; jurnal selisih di `transfers-receive.ts:118-140` | Stok gudang tujuan bertambah sebesar barang yang sudah dinyatakan hilang; beban susut tetap di GL; batch/seri tidak konsisten. | Kecualikan `transfer_difference` dari reversal, balik jurnal selisih, atau larang void transfer yang sudah punya selisih dan arahkan ke dokumen koreksi. Uji stok + jurnal + batch/seri. |
| **GUD-04** | **Approval pengadaan bisa dilewati dan PO tidak punya gerbang persetujuan.** PR punya maker-checker, tetapi PO bisa dibuat/dikirim langsung oleh pemegang `inventory.manage`; tidak ada ambang/approver PO. Staf Gudang memegang `inventory.manage`. | `actions/purchasing.ts:39-74` (create/send hanya `inventory.manage`); `purchasing.ts:233-257` (send = status + audit); `schema/inventory.ts:162-190` (tidak ada field approval PO); `approval-inbox.ts:16,58-104` hanya PR/adjustment/opname; `permissions.ts:156-161` | Satu staf dapat membuat dan mengirim PO bernilai berapa pun tanpa persetujuan; kontrol PR formal bersifat opsional karena PO langsung juga bisa. | Matriks approval berdasarkan nilai/tipe/cabang; pisahkan create/send/approve; wajib PR atau exception beralasan di atas ambang; catat approver dan alasan. Acuan: Accurate approval per transaksi, Odoo Approvals. |
| **GUD-05** | **Klaim retur pemasok memakai dua ledger dan niat resolusi tidak ditegakkan.** `supplier_returns.resolved_amount` dan `party_credits.used_amount` dapat berbeda; `resolutionType` hanya dieksekusi untuk `purchase_advance`, sedangkan posting selalu memotong payable lebih dulu. Jika payable menutup seluruh nilai, kredit = 0 dan status `resolved`, sehingga refund/replacement tidak bisa dicatat. | `supplier-returns/posting.ts:278-306,355-398`; `resolutions.ts:44-59,266-317`; `party-credits.ts:305-317`; `payables.ts:171-183,326-333` | Kredit bisa dipakai dua kali (AP lalu refund/DP), GL `supplier_credit` bisa negatif, dan metode “refund/ganti barang” tidak sesuai pilihan pengguna. | Satu saldo klaim efektif untuk semua aksi; sinkronkan header saat AP memakai kredit; tegakkan atau ubah label `resolutionType`; idempotency + invariant rekonsiliasi. **Perlu repro DB.** |
| **GUD-06** | **Penerimaan non-pembelian dapat membawa pemasok default dan dihitung sebagai provenance retur.** Form memilih pemasok pertama; mengganti sumber ke stok awal/bonus/retur pelanggan tidak mengosongkan pemasok. Provenance retur menghitung semua receipt posted dengan supplier, tanpa filter sumber. | `receipt-form.tsx:70-72,295-297,431-438,517-531`; `receipts.ts:318-324`; `supplier-returns/provenance.ts:45-60` | Stok awal/bonus/retur pelanggan dapat “diretur ke pemasok” sebagai klaim fiktif, mengurangi utang/membuat kredit tanpa pembelian. | Reset pemasok saat sumber non-pembelian; tolak/abaikan supplier untuk sumber itu; filter provenance ke `purchase`/`bonus`; test stok awal dan retur pelanggan. |
| **GUD-07** | **Faktur pajak pemasok tidak dimodelkan; PPN Masukan diposting dari penerimaan, bukan dari faktur.** Hanya ada nomor faktur komersial opsional + tanggal + jatuh tempo. Tidak ada NSFP, tanggal faktur pajak, masa pajak, atau NPWP lawan pada receipt; `taxInvoiceNumber` hanya ada di uang muka. | `schema/inventory.ts:250-254`; `purchaseAdvances.taxInvoiceNumber` di `:372-376`; `receipt-invoice.ts:74-100` hanya update metadata; `receipt-journal.ts:80-148` posting PPN saat receipt; AP tidak menampilkan nomor faktur (`reports/arap-page.ts:369-397`) | Rekonsiliasi PPN Masukan/e-Faktur dan audit pajak lemah; faktur yang datang sebelum/sesudah barang tidak punya titik kontrol yang jelas. | Tambahkan referensi faktur pajak (NSFP, tanggal, masa, NPWP) dan validasi untuk PKP; tampilkan/search di AP; putuskan apakah vendor bill terpisah atau receipt=invoice dengan label eksplisit. **Perlu keputusan akuntansi/pajak.** |
| **GUD-08** | **Default finansial dan tautan PO dapat mencampur pemasok/baris.** Pemasok/akun default terisi otomatis; memilih PO menimpa seluruh baris tanpa konfirmasi; mengganti pemasok tidak membersihkan baris/nomor faktur. | `receipt-form.tsx:68-73,202-208,517-531`; `purchase-order-form.tsx:31`; `purchase-advance-form.tsx:30-31`; `line-editor.tsx:173-179` | Barang pemasok A tercatat atas B; utang/akun salah; baris hasil pindai hilang; koreksi harus void + posting ulang. | Placeholder “Pilih…”; picker pencarian; blokir ganti pemasok bila ada baris; diff/merge sebelum tautkan PO; reset nomor faktur; simpan draf. |

### P2 — proses, faktur, biaya, skala, dan traceability

| ID | Temuan | Bukti | Dampak | Rekomendasi |
|---|---|---|---|---|
| **GUD-09** | **Tidak ada vendor bill/3-way matching; penerimaan = stok + utang + faktur.** Yang ada hanya 2-way qty/price variance. Faktur sebelum barang, beberapa invoice per GRN, dan GRNI tidak tertangani. | `schema/inventory.ts:235-306`; `receipts.ts:655-766`; `receipt-journal.ts:80-148`; `purchase-order-price-variance.ts` | Tidak bisa mencocokkan nilai/PPN faktur independen; utang diakui saat barang, bukan saat invoice; sulit menangani faktur menyusul. | Putuskan: (a) receipt = invoice dengan label/require nomor faktur, atau (b) vendor bill terpisah + 3-way match + exception queue + GRNI. Acuan Odoo vendor bills/3-way dan Accurate Faktur Pembelian. |
| **GUD-10** | **Landed cost/biaya tambahan tidak dialokasikan ke HPP.** Tidak ada field ongkir/asuransi/bea/forwarder atau tabel alokasi; nilai persediaan hanya dari harga baris. | `schema/inventory.ts:191-214,307-356`; `receipts.ts:201-227`; `receipt-journal.ts:80-148` | HPP dan valuasi understated; margin salah; ongkir dibebankan manual atau hilang. | Dokumen landed cost/alokasi proporsional (nilai/qty/weight/volume), preview, jurnal persediaan, tautan ke bill. Acuan Odoo Landed Costs dan Accurate alokasi biaya tambahan. |
| **GUD-11** | **Satu receipt hanya satu PO dan satu nomor faktur; satu invoice untuk beberapa receipt/PO ditolak.** | `schema/inventory.ts:242`; `receipt-invoice.ts:54-72`; `receipts.ts:331-357` | Split delivery/multi-PO invoice harus diakali dengan mengosongkan nomor faktur; matching dan kontrol duplikat melemah. | Duplikat di level faktur (supplier+nomor+nominal), alokasi invoice ke beberapa receipt/PO, dukung consolidated receipt/multi-PO. |
| **GUD-12** | **AP aging tidak menampilkan/mencari nomor faktur supplier; due date tidak dibekukan.** Receipt tanpa `dueDate` memakai tanggal terima + termin supplier saat dibaca, sehingga perubahan termin mengubah aging historis. | `reports/arap-page.ts:369-397,194-199`; `reports/arap.ts:262-269`; `receipts.ts:715`; `receipt-form-parts.tsx:193-195` | Staf utang tidak bisa mencari invoice; prioritas bayar bisa berubah retroaktif. | Tampilkan/search nomor+tanggal faktur; snapshot due date/termin saat posting; jika ada tanggal faktur, pakai tanggal faktur + termin. |
| **GUD-13** | **HPP bocor ke browser tanpa izin `inventory.cost`.** Halaman rekomendasi mengirim/menampilkan `costPrice` untuk semua `inventory.view`; daftar/detail produk mengirim `costPrice` ke komponen client walau kolom disembunyikan. | `purchasing.ts:500-513,585-595`; `actions/purchasing.ts:100-105`; `purchase-recommendations.tsx:145-180`; `produk/page.tsx:301-304`; `catalog/products.ts:151-165`; `produk/[id]/page.tsx:147-167` | Kebocoran harga beli/HPP ke peran tanpa izin; melanggar field-level access yang sudah dipakai di tempat lain. | Masking di server sebelum data menyeberang ke client; gate tombol/aksi; test RSC payload untuk peran tanpa cost. |
| **GUD-14** | **Tidak ada supplier price list/RFQ/quotation comparison.** Produk hanya punya satu `supplierId` dan `costPrice`; PO mengisi harga dari master/ manual. | `schema/catalog.ts:149-218`; `purchasing.ts:100-231`; `line-editor.tsx:173-179` | Tidak bisa membandingkan penawaran, harga terakhir per supplier, atau MOQ/lead time; risiko overpay. | Tambah harga pemasok bervaliditas, RFQ/quote comparison, tampilkan 3 harga terakhir, blokir deviasi di atas toleransi. Acuan Accurate Harga Pemasok dan Odoo RFQ. |
| **GUD-15** | **Reorder point global; PO tidak punya gudang tujuan; kartu “Stok menipis” bisa membuka scope berbeda.** `minStock` per produk, rekomendasi menjumlah semua gudang; PO tidak menyimpan destination warehouse. Saat filter “Semua gudang”, kartu dashboard menghitung semua gudang tetapi tautannya membuka daftar produk yang jatuh ke gudang default. | `schema/catalog.ts:165`; `purchasing.ts:520-595`; `schema/inventory.ts:162-190`; `gudang/page.tsx:107-115`; `produk/page.tsx:73-78` | Multi-cabang bisa overstock di satu gudang dan shortage di gudang lain; angka “stok menipis” dashboard ≠ daftar yang dibuka. | Reorder point per produk×gudang, lead time/MOQ/safety stock, destination warehouse di PO, tautan kartu membawa scope gudang yang sama. Acuan Odoo reordering rules dan Accurate Barang per Gudang/Stok Minimum. |
| **GUD-16** | **Picker PR/reservasi memuat semua produk (termasuk nonaktif) ke `<select>` native.** | `purchase-requests.ts:338-348`; `purchase-request-panel.tsx:140-149`; `catalog/products.ts:704-709`; `reservasi/page.tsx:51` | Tidak usable untuk ribuan SKU; produk nonaktif bisa dipilih; input lambat. | Gunakan ProductPicker server-search + scan, filter aktif, pagination; baris kosong + placeholder. |
| **GUD-17** | **Tidak ada pemilihan seri eksplisit untuk retur/transfer/penyesuaian; server memilih seri tertua.** Form penggantian retur juga tidak mengirim `serialNumbers`. | `supplier-returns/stock.ts:139-151`; `supplier-return-resolutions.tsx:31-40`; `resolutions.ts:499-518`; `line-editor.tsx:386-400` hanya receipt; `transfers.ts:361-381`; `adjustments-post.ts:187-199` | Unit serial yang salah keluar/masuk; recall/warranty tidak akurat; replacement serial selalu gagal. | Pemilih/scan seri untuk semua dokumen keluar/masuk; validasi seri milik sumber; catat movement seri eksplisit. |
| **GUD-18** | **Penerimaan transfer tidak punya idempotency; ada inversi urutan lock; opname pending bisa balapan.** `receivedQty` kumulatif dan submit ulang dapat menerima qty yang sama dua kali; jalur batch/opname mengunci dengan urutan berbeda; cek “satu opname pending per gudang” tidak punya lock/unique parsial. | `actions/reservations.ts:103-136`; `transfers-receive.ts:64-75,478-488`; `movements.ts:52-55` vs `:439-491`; `batches.ts:124-131,370-371`; `opname.ts:218-238`; `schema/inventory.ts:641-645` | Double receive saat retry; risiko deadlock opname vs receipt/sale batch; dua opname pending bisa dibuat bersamaan lalu delta diposting berurutan. | Idempotency key + expected `receivedQty`; samakan urutan lock produk→on-hand→batch; unique partial index/lock untuk satu opname pending per gudang; uji konkurensi. |
| **GUD-19** | **Dokumen PO menyesatkan: “Kirim PO” hanya mengubah status; cetak mencetak “Disetujui oleh” tanpa approval; PO immutable/tanpa short-close.** | `purchasing.ts:233-257`; `purchase-order-actions.tsx:39-61`; `pembelian/[id]/cetak/page.tsx:230-234`; `purchasing.ts:259-289` | Pengguna mengira PO terkirim/disetujui padahal hanya status; PO typo/negosiasi ulang harus cancel+recreate; PO parsial menggantung. | Ganti label “Tandai terkirim” atau kirim email/PDF/WhatsApp; hapus blok approval atau tambah approval nyata; change order/short-close beralasan. |
| **GUD-20** | **Form panjang tanpa draf/guard; input baris tanpa tempel/impor.** Hanya opname punya draf; penerimaan/PO/penyesuaian/transfer/PR kehilangan isian saat refresh/back. | `receipt-form.tsx:110-117,409-415`; `purchase-order-form.tsx:42-49`; `adjustment-form.tsx:235-241`; `transfer-form.tsx:30-33`; `line-editor.tsx:248`; `receipt-form.tsx` tidak punya `onPaste` | Faktur 50–200 baris harus dicari satu per satu; refresh menghapus puluhan baris; rework. | Draf persisten + guard navigasi; tempel/impor baris dengan staging; mobile row cards; simpan & tambah lagi. |
| **GUD-21** | **“Tandai 0” massal tanpa konfirmasi; batch/ED/seri masih manual.** Tombol menandai semua baris belum dihitung menjadi 0; batch/ED/seri berupa input teks/textarea. | `opname-form.tsx:388-396`; `line-editor.tsx:368-399`; `receipt-form.tsx:249-269` | Stok belum dihitung dianggap kosong; selisih palsu; salah batch/ED/seri; FEFO/recall salah. | Konfirmasi jumlah/sampel/per-zona; scan GS1 DataMatrix/QR untuk batch/ED/seri; validasi inline. |
| **GUD-22** | **Gudang nonaktif masih bisa dipakai dokumen baru; gudang default/terakhir bisa dinonaktifkan tanpa penjaga; approval belum merata.** `assertWarehouseOwned` hanya cek tenant, bukan `isActive`; `toggleWarehouseAction` tidak menolak default/terakhir; void receipt/retur/settlement tidak punya four-eyes; inbox bisa approve massal. | `movements.ts:383-395`; `receipts.ts:323`; `transfers.ts:61-62`; `adjustments.ts:93`; `actions/settings/lokasi.ts:130-149`; `actions/inventory/penerimaan.ts:228-247`; `actions/supplier-returns.ts:190-206`; `approval-inbox.tsx:134-174` | Posting ke gudang nonaktif; form/POS kehilangan gudang aktif; satu user bisa void/settle nilai besar; bulk approve write-off tanpa ringkasan. | Tolak gudang nonaktif untuk dokumen baru; larang menonaktifkan gudang default/terakhir; approval matrix untuk void/return/settlement; bulk approve dengan total nilai + konfirmasi per dokumen. |
| **GUD-23** | **Impor stok awal untuk produk yang sudah ada menambah stok, bukan menetapkan/mengganti.** `applyImportedStock` mengirim `delta: value.stock`; komentar mengandalkan status baris `imported`, tetapi file yang diubah dapat menambah stok lagi. | `actions/import/commit-phases.ts:441-456,603-625`; guard baris di `import/opening.ts:130-147`; test `inventory-void-import.test.ts:508` | Re-import dengan file berubah dapat menggandakan stok; pengguna mengira “stok awal” menetapkan saldo. | Bedakan mode “tambah” vs “set”, tampilkan delta/pratinjau, hash file/baris, dan minta konfirmasi untuk produk yang sudah punya stok. |

### P3 / optimasi

| Area | Kondisi | Peluang |
|---|---|---|
| Stock aging/turnover/dead stock | Tidak ada laporan bucket umur/perputaran | Tambah aging 30/60/90, slow-moving, days of supply, recall forward/backward |
| Bin/lokasi/putaway | Hanya gudang; tidak ada rak/bin | Tambah lokasi opsional + putaway rules untuk gudang besar |
| Supplier scorecard | Retur/klaim ada, tetapi tidak ada OTIF/lead time/quality score | Dashboard supplier: ketepatan kirim, reject rate, claim recovery |
| GS1/scan-to-receive | Scan produk/kemasan ada; batch/ED/seri manual | GS1 DataMatrix → GTIN+batch+expiry+serial; scan loop qty + validate |
| OCR/AI | Tidak ada OCR/AI; lampiran hanya disimpan | OCR header invoice/DO + PO matching; line OCR bertahap; anomaly rules; forecast |
| PR/PO admin | PR tanpa cari/filter; PO kirim satu-satu | Filter PR, salin PO, kirim/cetak massal, panel sukses dengan cetak GRN |
| Operation queue | Kartu PO tidak menampilkan `expectedDate` | Tampilkan target tiba/overdue dan prioritas |
| Draft/attachments | Draf hanya opname; lampiran hanya di detail | Draf semua form; unggah/OCR faktur saat entry |

---

## 5. Alur yang semestinya

Perbandingan ini memakai Odoo dan Accurate sebagai acuan praktik, bukan sebagai kewajiban mutlak.

| Proses | Kondisi Bisa ERP saat ini | Alur yang semestinya | Gap utama |
|---|---|---|---|
| **Procure-to-pay** | PR opsional → PO → GRN → AP; tidak ada PO approval/vendor bill | Demand/reorder → PR → RFQ opsional → PO approval → PO terkirim → GRN parsial → vendor bill/3-way match → payment → return/credit note | PO approval, RFQ, vendor bill, 3-way, multi-PO |
| **Penerimaan** | Form panjang langsung posting; qty default seluruh sisa PO; batch/ED/seri manual | ASN/PO → scan produk/kemasan → qty aktual → batch/ED/seri (GS1) → QC/quarantine/putaway → posting → lampiran/OCR | Draf/guard, scan batch/ED, putaway, QC hold |
| **Faktur/AP** | Receipt = AP; nomor faktur opsional; PPN saat receipt | Invoice header + lines; PO–GRN–invoice matching; tax invoice reference; due date snapshot; exception queue; payment | Vendor bill, tax invoice, 3-way, AP invoice visibility |
| **Retur pemasok** | Retur source-linked; klaim kredit; resolusi | Return ceiling per line/batch/serial; resolution method enforced; credit note/debit note reference; one claim ledger; reversal path | Resolution semantics, dual ledger, serial selection, credit note document |
| **Operasi stok** | Transfer dua tahap, adjustment approval, opname buta, FEFO, reservasi | Transfer dengan pilihan batch/seri + idempotency; adjustment reason/approval; cycle count revalidated at approval; bin/putaway; reorder per gudang | Opname drift, transfer void difference, serial selection, per-warehouse reorder |
| **Master/import** | Produk/kemasan/kategori hierarki/atribut; impor edit baris | Picker server-search + scan; supplier price list; barcode/GS1; draft/import baris faktur | Picker scale, supplier price, paste/import lines |
| **Reporting** | Kartu stok per gudang, valuasi, expiry, low stock, diagnostik | Aging/turnover, recall, supplier OTIF, GRNI, landed cost variance | Aging/turnover/recall/scorecard |

**Perbedaan Odoo vs Accurate yang penting:**

- Odoo mengontrol lewat **policy + status**: RFQ, bill control `Ordered/Received`, 3-way matching, landed cost, reordering rules, putaway, barcode/GS1, document digitization.
- Accurate mengontrol lewat **dokumen + approval native**: Permintaan Barang, PO, Penerimaan, Faktur Pembelian (bisa sebelum barang), Retur, Uang Muka, Harga Pemasok, Stok Minimum, approval per jenis transaksi.
- Untuk Bisa ERP, pola yang paling aman adalah **hybrid**: dokumen lokal sederhana ala Accurate, tetapi dengan policy/exception queue dan scan-first ala Odoo.

---

## 6. Fitur yang kurang dibanding acuan

| Kapabilitas | Status | Dampak |
|---|---|---|
| PO approval/approval matrix | Tidak ada | PO besar bisa dibuat/dikirim satu staf |
| RFQ/quotation comparison/award | Tidak ada | Tidak ada pembandingan pemasok |
| Supplier price list/last price | Tidak ada | Harga PO manual, risiko overpay |
| PO revision/change order/short-close | Tidak ada | PO typo/negosiasi ulang harus cancel+recreate |
| Vendor bill + tax invoice + 3-way match | Tidak ada | AP berbasis GRN, PPN tanpa referensi faktur pajak |
| Landed cost/additional charges | Tidak ada | HPP/valuasi understated |
| Multi-PO/consolidated receipt | Tidak ada | Split delivery/invoice sulit |
| Per-warehouse reorder + PO destination | Tidak ada | Replenishment lintas cabang tidak akurat |
| Bin/lokasi/putaway | Tidak ada | Gudang besar tanpa lokasi rak |
| GS1/batch-expiry-serial scan | Tidak ada | Input manual, risiko salah lot/ED |
| Stock aging/turnover/dead stock/recall | Tidak ada | Tidak bisa prioritas likuidasi/expiry |
| Supplier scorecard/OTIF | Tidak ada | Evaluasi pemasok terbatas |
| Draft receipt/QC hold | Tidak ada | Penerimaan langsung posting, tidak ada tahap QC |
| AP invoice number search/display | Tidak ada | Rekonsiliasi invoice manual |
| OCR/AI document capture | Tidak ada | Input faktur/DO manual |
| Photo count/forecast/anomaly | Tidak ada | Peluang optimasi, bukan blocker |

---

## 7. Peluang OCR/AI dan guardrail

| Ide | Nilai | Kompleksitas | Risiko | Guardrail |
|---|---|---|---|---|
| **OCR header faktur/DO/surat jalan** → nomor invoice, tanggal, jatuh tempo, DPP/PPN/total, nomor PO | Tinggi | Sedang | Sedang | Review manusia; confidence per field; simpan dokumen asli; cek duplikat; tidak auto-post |
| **OCR baris item + PO/GRN matching** | Tinggi | Tinggi | Tinggi | Diff qty/harga/PPN; toleransi; alasan varians; approval; audit koreksi |
| **Scan GS1 DataMatrix/QR** → GTIN, batch, expiry, serial | Tinggi | Rendah–sedang | Rendah–sedang | Validasi GTIN/produk; sanity expiry; fallback manual; simpan kode mentah |
| **OCR bukti DP/transfer** | Sedang | Sedang | Sedang | Cocokkan rekening/nominal; approval; bukti asli; tidak auto-post |
| **Anomaly rules** (harga vs PO, over-receipt, duplikat invoice, perubahan bank, adjustment malam) | Tinggi | Rendah–sedang | Sedang | Rule explainable; review queue; tidak auto-block pembayaran; feedback |
| **Forecast/reorder** (musim, lead time, open PO) | Tinggi | Sedang–tinggi | Sedang | Saran, bukan auto-PO; backtest; tampilkan driver; approval planner |
| **Photo stock count/shelf recognition** | Sedang–tinggi | Sangat tinggi | Tinggi | Saran hitung; manusia konfirmasi semua qty; foto bukti; pilot per kategori; recount |
| **Voice count** | Sedang | Sedang | Sedang | Readback; check digit; undo; approval; offline queue |
| **OCR label/kemasan tanpa barcode** | Sedang | Tinggi | Tinggi | Confidence + konfirmasi; cocokkan produk; fallback manual |
| **Supplier price list OCR/quote extraction** | Sedang | Sedang | Sedang | Tanggal berlaku; versioning; approval; tidak auto-update PO |

**Urutan yang disarankan:** perbaiki safety rails dan input velocity dulu → scan GS1 → OCR header faktur/DO + PO matching → OCR baris/3-way → forecast/anomaly → photo/voice.

**Sumber acuan OCR:** Odoo Document Digitization membaca vendor, bill reference, bill date, due date, currency, line qty/price/tax, dan mencocokkan PO; hasilnya harus direview, bukan auto-post. [O7] Accurate yang terdokumentasi resmi adalah barcode scan dan impor Excel; OCR faktur tidak ditemukan di Help Center yang diperiksa. [A8]

---

## 8. Roadmap prioritas

### Sekarang — 0–2 minggu (perbaikan kecil, dampak besar)

1. **GUD-01**: guard `trackStock` terpusat untuk semua dokumen stok + test.
2. **GUD-03**: perbaiki reversal `transfer_difference`; larang void bila perlu.
3. **GUD-02**: revalidasi opname saat approval.
4. **GUD-08**: placeholder/picker pemasok, blokir ganti pemasok dengan baris, diff/merge PO.
5. **GUD-13**: masking HPP di server untuk rekomendasi/produk.
6. **GUD-12**: tampilkan/search nomor faktur di AP; snapshot due date.
7. **GUD-21**: konfirmasi “Tandai 0”.
8. **GUD-19**: hapus/benahi blok “Disetujui oleh” dan label “Kirim PO”.
9. **GUD-22**: guard gudang default/terakhir dan gudang nonaktif.
10. **GUD-23**: semantik impor stok awal “tambah vs set” + konfirmasi.

### Berikutnya — 1–2 bulan (perlu keputusan produk/skema)

1. **GUD-04**: approval matrix PO/retur/void/settlement.
2. **GUD-07/GUD-09**: putuskan vendor bill + faktur pajak; 3-way match/exception queue.
3. **GUD-10**: landed cost.
4. **GUD-14**: supplier price list + RFQ.
5. **GUD-15**: reorder per gudang + PO destination.
6. **GUD-17/GUD-18**: serial selection + idempotent transfer.
7. **GUD-11**: multi-PO/consolidated receipt.
8. **GUD-16/GUD-20**: searchable pickers, draft/guard, paste/import lines.
9. **GUD-21**: GS1 scan untuk batch/ED/seri.

### Nanti — proyek besar

1. OCR header faktur/DO + PO matching (fase 1), lalu line OCR/3-way (fase 2).
2. Anomaly rules dan forecast/reorder.
3. Photo stock count/shelf recognition (pilot, bukan auto-post).
4. Bin/lokasi/putaway, stock aging/turnover/recall, supplier scorecard.
5. Voice count/OCR label sebagai eksperimen.

---

## 9. Verifikasi dan batasan

| Pemeriksaan | Hasil |
|---|---|
| Perubahan kode/UI/data | **Tidak ada.** Audit read-only; laporan ini satu-satunya file baru. |
| E2E/integration/SQL | **Tidak dijalankan**; tidak ada transaksi DB yang dibuat. |
| Bukti source | File:line saat ini; test kontrak dibaca, bukan dieksekusi. |
| Riset referensi | Exa MCP + skill `web-search` + dokumentasi resmi Odoo/Accurate; URL di bawah. |
| Temuan P1 | 8; beberapa di antaranya perlu repro DB (GUD-01, GUD-02, GUD-03, GUD-05, GUD-06, GUD-07). |
| Temuan P2 | 15; sebagian adalah design/feature gap, bukan bug. |
| Test coverage | Banyak test integrasi Gudang ada (PO, receipt, return, batch, opname, adjustment, transfer), tetapi tidak dijalankan pada audit ini. Regression test untuk price variance PO–receipt, picker retur, filter PO, retur multi-batch, dan dashboard low-stock masih tipis/belum ada. |
| Known open | Tidak ada CHECK constraint DB untuk stok/batch non-negatif; guard hanya aplikasi (`schema/inventory.ts:31-54`; `movements.ts:83`). Impor hanya sheet pertama; edit baris impor hanya produk; tidak ada undo impor yang sudah commit. |
| Audit lama | `docs/audit/GUDANG.md` 3 November 2026 sudah usang untuk beberapa klaim: batch/serial, multi-satuan, kategori bertingkat, atribut kustom, kartu stok per gudang, pagination valuasi, pencarian pergerakan, edit baris impor, void, idempotensi, dan approval sudah ada. |

### Koreksi audit lama (agar tidak dikutip sebagai status saat ini)

| Klaim lama | Status sekarang |
|---|---|
| Batch/lot/expiry/FEFO belum ada | Sudah ada; batch wajib untuk produk terlacak, FEFO, expiry guard, serial card (`batches.ts`, `serials.ts`) |
| Konversi multi-satuan belum ada | Kemasan faktor tetap (`product_packagings.isi`) sudah ada; UOM arbitrer tetap tidak dibangun dan merupakan keputusan |
| Kategori bertingkat/atribut kustom belum ada | Kategori hierarki + anti-siklus dan custom fields sudah ada; bukan mesin varian SKU-per-ukuran/warna |
| Kartu stok mencampur gudang; valuasi tanpa pagination | Kartu stok per gudang, saldo berjalan per gudang, valuasi terpaginasi + Decimal |
| Pergerakan search mati; edit baris impor/void/idempotensi belum ada | Semua sudah ada; edit baris impor hanya untuk produk, bukan semua entitas |
| Tidak ada test alur gudang | Banyak integration test inti; justru regression test untuk price variance, picker retur, filter PO, retur multi-batch, dan low-stock dashboard masih tipis |
| Stok minimum per gudang | **Masih belum ada**; `minStock` global per produk, dan scope dashboard/daftar/valuasi belum seragam |

**Temuan yang perlu repro runtime sebelum dijadikan gate rilis:**

1. GUD-02: buat opname pending, gerakkan stok, approve; bandingkan stok akhir vs hitung fisik.
2. GUD-03: transfer dengan selisih perjalanan, lalu void; periksa stok tujuan, jurnal selisih, batch/seri.
3. GUD-05: retur kredit, pakai kredit di AP, lalu refund/convert; periksa `resolved_amount` vs `party_credits.used_amount`.
4. GUD-06: stok awal dengan pemasok default, lalu retur manual; periksa provenance.
5. GUD-01: terima produk `trackStock=false`; periksa stock_on_hand, movement, jurnal, valuasi.
6. GUD-18: double-submit penerimaan transfer parsial; periksa qty.
7. GUD-22: posting ke gudang nonaktif lewat request langsung.

---

## 10. Sumber resmi

### Odoo

- [O1] Requests for quotation — https://www.odoo.com/documentation/20.0/applications/inventory_and_mrp/purchase/manage_deals/rfq.html
- [O2] Manage vendor bills / 3-way matching — https://www.odoo.com/documentation/20.0/applications/inventory_and_mrp/purchase/manage_deals/manage.html
- [O3] Landed costs — https://www.odoo.com/documentation/20.0/applications/inventory_and_mrp/inventory/inventory_valuation/landed_costs.html
- [O4] Reordering rules — https://www.odoo.com/documentation/20.0/applications/inventory_and_mrp/inventory/warehouses_storage/replenishment/reordering_rules.html
- [O5] Putaway rules — https://www.odoo.com/documentation/20.0/applications/inventory_and_mrp/inventory/shipping_receiving/daily_operations/putaway.html
- [O6] Process receipts/deliveries with barcodes — https://www.odoo.com/documentation/20.0/applications/inventory_and_mrp/barcode/operations/receipts_deliveries.html
- [O7] Document digitization (OCR/AI) — https://www.odoo.com/documentation/19.0/applications/finance/accounting/vendor_bills/invoice_digitization.html
- [O8] Inventory adjustments/count — https://www.odoo.com/documentation/20.0/applications/inventory_and_mrp/inventory/warehouses_storage/inventory_management/count_products.html
- [O9] Removal strategies/FEFO — https://www.odoo.com/documentation/20.0/applications/inventory_and_mrp/inventory/shipping_receiving/removal_strategies.html
- [O10] Approvals — https://www.odoo.com/documentation/18.0/applications/hr/approvals.html

### Accurate Online

- [A1] Fitur Pembelian — https://accurate.id/online/fitur/pembelian/
- [A2] Membuat Faktur Pembelian — https://help.accurate.id/product/accurate-online/fitur-aol/pembelian/faktur-pembelian/membuat-faktur-pembelian/
- [A3] Alokasi biaya tambahan ke HPP — https://help.accurate.id/product/accurate-online/fitur-aol/pembelian/alokasi-biaya-tambahan-harga-pokok-barang/
- [A4] Barang per Gudang — https://help.accurate.id/product/accurate-online/fitur-aol/persediaan/barang-per-gudang/fitur-barang-per-gudang/
- [A5] Stok Minimum — https://help.accurate.id/product/tags/barang-stok-minimum/
- [A6] Perintah Stok Opname — https://help.accurate.id/product/accurate-online/fitur-aol/persediaan/perintah-stok-opname/mengenal-fitur-perintah-stok-opname/
- [A7] Approval transaksi — https://help.accurate.id/product/accurate-online/fitur-aol/pengaturan/penyetuju-transaksi/atur-penyetuju-transaksi/
- [A8] Barcode scanner — https://help.accurate.id/product/accurate-online/accurate-insight/cara-menggunakan-barcode-scanner
- [A9] Harga Pemasok — https://help.accurate.id/product/tags/harga-pemasok/
- [A10] Retur Pembelian — https://help.accurate.id/product/retur-pembelian/
- [A11] Pemindahan Barang — https://help.accurate.id/product/accurate-online/fitur-aol/persediaan/pemindahan-barang/mencatat-pemindahan-barang-antar-gudang/

---

## 11. Penutup

Gudang Bisa ERP sudah punya **mesin operasional yang serius**: stok ledger, batch/seri/FEFO, PO–receipt, retur dengan klaim, opname buta, approval, dan audit. Masalahnya bukan “tidak ada fitur”, melainkan **konsistensi kontrol dan titik batas dokumen**:

- batas stok vs jasa/non-stok belum ditegakkan;
- batas penerimaan vs faktur/PPN masih kabur;
- batas klaim retur punya dua ledger;
- batas approval belum merata;
- batas input manual vs scan/OCR masih terlalu lebar.

Jika delapan P1 ditutup lebih dulu, modul Gudang akan jauh lebih aman untuk operasi harian. Vendor bill/faktur pajak, landed cost, RFQ/harga pemasok, dan reorder per gudang adalah keputusan produk/skema berikutnya—bukan sesuatu yang bisa ditambal hanya di UI.
