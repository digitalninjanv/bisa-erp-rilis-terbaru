# Format Impor Stok/Barang Accurate dan Kesiapan Impor ERP

Tanggal: 1 Desember 2026
Tujuan: menyelaraskan impor produk/stok baru ERP dengan file
**Impor Barang & Jasa dengan Saldo Awal per Gudang** Accurate Online.

## Sumber

Resmi (Accurate):
- https://help.accurate.id/product/accurate-online/fitur-aol/persediaan/barang-dan-jasa/impor-data-barang-jasa/
- https://help.accurate.id/product/accurate-online/fitur-aol/persediaan/barang-dan-jasa/import-barang-saldo-awal-per-gudang/
- Screenshot template & penjelasan kolom:
  - https://help.accurate.id/assets/images/cara-impor-data-barang-jasa-03-1b11fd4da64fc8cf02ee683a4fd6e83a.webp
  - https://help.accurate.id/assets/images/cara-impor-data-barang-jasa-04-bba44db1fd80d12f4c902ffbd661767c.webp
  - https://help.accurate.id/assets/images/cara-impor-data-barang-jasa-05-c008b9b83b2e9ca321be4e3d4e8d5a26.webp
  - https://help.accurate.id/assets/images/cara-impor-data-barang-jasa-06-887a09a8235087a91a2e6a1b1584bd97.webp
  - https://help.accurate.id/assets/images/cara-impor-data-barang-jasa-07-07b619a8ae02e5b8e89314686de2b3a8.webp
  - https://help.accurate.id/assets/images/cara-import-item-barang-dengan-saldo-awal-per-gudang-atau-sa-03-768ea5352fd4fd0f1ee804dff363c1b9.webp

Pendukung (template/penjelasan kolom versi Accurate):
- https://id.scribd.com/document/632649387/item-data-toko-import-id-tester
- https://id.scribd.com/document/545451507/item-import-id
- https://id.scribd.com/document/713511841/item-import-id-5
- https://ultimasolusindo.com/import-item-barang-dengan-saldo-awal-per-gudang-atau-saldo-awal-dengan-cost-berbeda/

Catatan: nama kolom di bawah dikutip dari template resmi/penjelasan kolom
Accurate. Beberapa label di sumber pendukung terpotong oleh OCR; yang
dipakai sebagai acuan adalah label yang juga muncul di template resmi.

## Aturan utama yang harus didukung

1. **Satu file = master barang + saldo awal.** File yang sama dapat
   membuat barang baru sekaligus mengisi stok awal per gudang.
2. **SKU boleh berulang antar-gudang.** Barang yang sama ditulis di
   beberapa baris, satu baris per gudang, dengan `Gudang Saldo Awal`,
   `Kuantitas Saldo Awal`, `Nilai Satuan`, dan `Per Tanggal` masing-masing.
   Contoh resmi 2026 menampilkan **2 SKU × 2 gudang** (100093: Utama 10
   @35.000 + Gudang Besar 15 @40.000; 100088: Utama 17 @45.000 + Gudang
   Besar 20 @47.000) — bukan satu SKU empat baris. Baris berulang untuk
   **gudang yang sama** tidak didokumentasikan; implementasi ERP
   menjumlahkannya secara toleran, tetapi format yang disarankan tetap
   satu baris per gudang.
3. **Gudang per baris.** `Gudang Saldo Awal` harus sudah ada. Bila
   kosong, gunakan gudang default wizard.
4. **Qty per satuan saldo awal.** `Kuantitas Saldo Awal` diisi dalam
   `Satuan Saldo Awal`. Bila satuan itu kemasan (mis. Renceng), qty
   harus dikonversi ke satuan dasar memakai `Rasio Satuan #n`.
5. **Nilai per satuan saldo awal.** `Nilai Satuan` adalah biaya per
   `Satuan Saldo Awal`. Bila satuannya kemasan, biaya per satuan dasar
   = `Nilai Satuan / Rasio`.
6. **Tanggal per baris.** `Per Tanggal` (dd/mm/yyyy) menjadi tanggal
   movement; bila kosong gunakan tanggal default wizard.
7. **Harga beli ambigu.** `Def. Hrg. Jual Satuan #n` jelas per satuan
   #n, tetapi dokumentasi resmi tidak menegaskan `Harga Beli` per
   `Satuan Beli` atau per satuan dasar. ERP memakai `Harga Beli` sebagai
   biaya per satuan dasar; samakan `Satuan Beli` dengan `Satuan` bila
   ingin menghindari salah tafsir. Biaya saldo awal tetap memakai
   `Nilai Satuan` per `Satuan Saldo Awal` yang tegas.
7. **Baris lanjutan boleh hanya berisi kolom stok** (toleransi ERP).
   Accurate sendiri mengulang kolom master di setiap baris; ERP
   mewariskan kolom master dari baris pertama SKU yang sama agar file
   yang hanya mengisi kolom stok tetap bisa diimpor.
8. **Barang yang sudah ada** diperbarui/ditambah stoknya sesuai opsi
   wizard (`Perbarui produk yang sudah ada` + `Impor stok awal`).
9. **Mode setel tidak cocok untuk baris berulang.** Mode `set` hanya
   masuk akal untuk satu baris per SKU/gudang; baris stok berulang
   harus memakai mode tambah (delta).
10. **Jenis barang**: INV = persediaan, NON = non-persediaan,
    SVC = jasa, GRP = grup (belum didukung impor), PDC = biaya
    produksi (belum didukung impor).

## Kolom template yang relevan

| Kolom | Wajib | Catatan |
|---|---|---|
| Kategori Barang | ya* | *Template 2026 menandai wajib; ERP membuat otomatis bila belum ada |
| Kode Barang | tidak | Kosong = dibuat otomatis; untuk baris lanjutan harus sama |
| Nama Barang | ya | Boleh kosong pada baris lanjutan (warisi baris pertama) |
| Jenis Barang | ya | INV/NON/SVC/PJC/PDC/GRP/VAR/JBF; ERP mendukung INV/NON/SVC, kode lain ditolak dengan pesan |
| Tipe Persediaan | tidak | MATERIAL/PRODUCT |
| UPC/Barcode | tidak | Satu barcode satu produk |
| Satuan | tidak | Satuan dasar |
| Satuan #2..#5 | tidak | Menjadi kemasan ERP |
| Rasio Satuan #2..#5 | wajib bila Satuan #n diisi | Isi kemasan terhadap satuan dasar |
| Def. Hrg. Jual Satuan #1..#5 | tidak | Harga jual per satuan |
| Satuan Beli | tidak | Menandai kemasan pembelian bawaan |
| Harga Beli | tidak | Harga beli master |
| Harga Beli | tidak | **Ambiguitas resmi:** dokumentasi Accurate tidak menegaskan apakah per `Satuan Beli` atau per satuan dasar. ERP memakai nilainya apa adanya sebagai biaya per satuan dasar. Untuk hasil yang pasti, samakan `Satuan Beli` dengan `Satuan` atau verifikasi satu item sebelum impor massal. |
| Pemasok Utama | tidak | Harus sudah terdaftar |
| PPN/PPNBM/PPh | tidak | Nama pajak; tidak diimpor sebagai tarif |
| Cabang Saldo | tidak | Cabang harus ada; ERP mencocokkan gudang |
| **Gudang Saldo Awal** | tidak* | *Wajib bila mengisi saldo awal per gudang |
| **Kuantitas Saldo Awal** | tidak* | *Wajib bila baris saldo awal diisi |
| **Satuan Saldo Awal** | tidak | Kosong = satuan dasar |
| **Nilai Satuan** | tidak* | *Wajib bila qty saldo awal ≠ 0 |
| **Per Tanggal** | tidak | dd/mm/yyyy; kosong = tanggal wizard |
| Batas Minimum Stok | tidak | Stok minimum |
| Non Aktif | tidak | YA = nonaktif |
| Menggunakan No. Seri | tidak | Batch/serial belum bisa lewat impor stok |
| Pakai tanggal kadaluarsa | tidak | Idem |
| Catatan | tidak | Keterangan |

Kolom atribut tambahan (`Karakter #1..#10`, `Angka 1..10`,
`Tanggal 1..2`) dan akun per barang belum menjadi bagian impor ini.

## Gap di implementasi saat ini

- `processProductBatch` menolak SKU duplikat di dalam batch
  (`seenInBatch`), sehingga file multi-gudang Accurate gagal.
- Stok selalu diterapkan ke `warehouseId` wizard; `Gudang Saldo Awal`
  per baris tidak dibaca.
- `Satuan Saldo Awal` tidak dikonversi ke satuan dasar.
- `Nilai Satuan` tidak dipakai sebagai biaya movement; yang dipakai
  `Harga Beli`.
- `Per Tanggal` per baris tidak dipakai.
- Analyzer/classifier juga menandai SKU duplikat sebagai error,
  sehingga baris lanjutan tidak bisa dipilih di "Siap impor".
- Baris lanjutan yang hanya berisi kolom stok dianggap "Nama barang
  kosong" karena belum ada pewarisan kolom master.

## Rencana perbaikan

1. Tambah field pemetaan: `openingWarehouse`, `openingUnit`,
   `openingCost`, `openingDate`.
2. Normalisasi baris: warisi kolom master dari baris pertama SKU yang
   sama; jangan warisi kolom stok/gudang/tanggal.
3. Resolusi per baris: gudang, qty satuan dasar, biaya satuan dasar,
   tanggal.
4. Commit: izinkan SKU berulang sebagai baris stok; baris pertama
   membuat/memperbarui master, baris berikutnya hanya menambah stok.
   Tolak baris berulang tanpa qty atau saat mode `set`.
5. Analyzer/classifier: baris lanjutan dihitung valid/lengkap, bukan
   duplikat error.
6. UI: jelaskan format multi-gudang dan bahwa gudang/tanggal wizard
   hanya default.
7. Test: 4 baris contoh resmi (SKU sama; Utama 10@35.000; Gudang Besar
   15@40.000; Utama 17@45.000; Gudang Besar 20@47.000), konversi
   satuan kemasan, gudang tidak dikenal, dan regresi impor biasa.

