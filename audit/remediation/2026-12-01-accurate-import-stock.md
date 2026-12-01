# Remediasi Impor Stok/Barang Format Accurate — 1 Desember 2026

## Tujuan

Membuat tab **Produk** menerima file **Impor Barang & Jasa dengan Saldo
Awal per Gudang** Accurate Online: satu file berisi master barang +
stok awal per gudang, termasuk baris berulang untuk SKU yang sama.

Riset format dan sumber: `audit/full-system/2026-12-01-accurate-import-format.md`.

## Perubahan

### Pemetaan & validasi (`src/lib/import/*`)

- Field baru: `openingWarehouse` (`Gudang Saldo Awal`), `openingUnit`
  (`Satuan Saldo Awal`), `openingCost` (`Nilai Satuan`), `openingDate`
  (`Per Tanggal`).
- `MappedProduct` membawa gudang/satuan/biaya/tanggal saldo awal per baris.
- `Jenis Barang` menerima kode Accurate `INV`, `NON`, `SVC`; `PJC`/`PDC`/
  `GRP`/`VAR`/`JBF` ditolak dengan pesan "belum didukung".
- Warisan baris lanjutan lintas batch memakai data baris master job
  (termasuk Harga Beli/Nilai Satuan), bukan AVCO produk. Nama kosong
  pada kemunculan pertama tetap ditolak (hanya continuation yang boleh
  mewarisi). Satuan dasar diisi dari produk lama bila kolom opsional
  `Satuan` kosong.
- Classifier tidak lagi menghukum baris lanjutan valid karena satu
  duplikat biasa di grup yang sama.
- Guard biaya 0 hanya untuk penambahan; penurunan mode setel memakai
  biaya buku. `Nilai Satuan=0` jatuh ke Harga Beli kecuali biaya 0
  dikonfirmasi eksplisit.
- `normalizeImportDate` dipindah ke `import-cells.ts` agar tidak ada
  siklus impor; `import-parse.ts` tetap mengekspornya.
- Baris lanjutan yang hanya berisi kolom stok mewarisi kolom master
  (nama, barcode, satuan, harga, atribut) dari baris pertama SKU yang
  sama. Kolom stok/gudang/tanggal tidak pernah diwarisi.
- `resolveAccurateOpeningStock` mengonversi qty dan biaya ke satuan
  dasar memakai `Rasio Satuan #2..#5`:
  qty dasar = qty × rasio; biaya dasar = `Nilai Satuan` ÷ rasio.
- Gudang dicocokkan berdasarkan nama (header dinormalisasi); nama ganda
  dianggap ambigu. Gudang tidak ditemukan = baris error.

### Commit (`src/server/actions/import/*`)

- `commit-phases.ts` dipecah: logika batch/produk pindah ke
  `product-import.ts` (agar berkas orkestrasi tetap ≤800 baris).
- SKU berulang antar-gudang tidak lagi error. Baris pertama membuat/
  memperbarui master; baris berikutnya hanya menambah stok ke gudang
  baris tersebut.
- Stok memakai `Gudang Saldo Awal`, `Nilai Satuan`, `Satuan Saldo Awal`,
  dan `Per Tanggal` per baris; wizard hanya fallback.
- Produk yang dibuat job ini tetap dikenali pada batch berikutnya
  (`priorCreated`), termasuk saat `updateExisting=false`.
- Mode **setel** ditolak untuk file dengan `Gudang Saldo Awal` karena
  baris berulang harus dijumlahkan; UI menonaktifkan pilihan tersebut.
- Biaya 0 pada saldo non-nol ditolak kecuali pengguna mencentang
  **Izinkan biaya 0**; guard yang sama ditambahkan di domain stok.
- Jurnal saldo awal diposting **per tanggal** (`stockByDate`), bukan
  satu tanggal untuk seluruh batch. Kunci idempotensi tetap sama untuk
  satu tanggal dan diberi sufiks tanggal bila multi-tanggal.
- Analyzer/classifier memperlakukan baris stok lanjutan sebagai baris
  valid, bukan duplikat; filter “Siap impor” tidak lagi membuangnya.
- Duplikat SKU biasa (tanpa `Gudang Saldo Awal`) tetap error.

### UI

- Hint tab Produk menjelaskan dukungan `Gudang Saldo Awal`,
  `Satuan Saldo Awal`, `Nilai Satuan`, `Per Tanggal`, dan SKU berulang.
- Label gudang menjadi “Gudang bawaan untuk baris tanpa Gudang Saldo
  Awal”; pilihan mode setel dinonaktifkan bila kolom gudang terpetakan.
- Checkbox “Izinkan biaya 0” ditambahkan ke wizard produk.
- Tab Stok Awal tetap untuk qty satuan dasar; hint mengarahkan file
  Accurate bersatuan kemasan ke tab Produk.

## Verifikasi

- `tests/unit/accurate-stock-import.test.ts` — pemetaan, merge baris,
  konversi satuan, gudang/satuan tidak dikenal, `NON`/`SVC`, tanggal.
- `tests/unit/import-classify.test.ts` — SKU berulang multi-gudang
  bukan duplikat; regresi duplikat biasa.
- `tests/integration/accurate-stock-multigudang.test.ts` —
  2 SKU × 2 gudang (contoh resmi), stok/AVCO, konversi kemasan,
  gudang hilang, SKU terbelah batch, jurnal multi-tanggal, biaya 0.
- Regresi impor: `accurate-import`, `a28-import-staging`,
  `import-hardening`, `import-review`, `import-row-edit`,
  `gudang-import-inv-remediation`, `inventory-void-import`,
  `opening-stock-import-guards`.
- `pnpm typecheck`, `pnpm lint` (0 error), `pnpm build`.
- Unit **1405/1405**, integration **1258/1258**, E2E impor/harian 4/4.

## Batasan yang disengaja

- **Harga Beli** dipakai apa adanya sebagai biaya per satuan dasar.
  Dokumentasi Accurate tidak menegaskan apakah `Harga Beli` per
  `Satuan Beli` atau per satuan dasar; `Def. Hrg. Jual Satuan #n`
  memang per satuan #n, sedangkan `Nilai Satuan` saldo awal per
  `Satuan Saldo Awal`. Samakan `Satuan Beli` dengan `Satuan` untuk
  menghindari ambiguitas.
- **AVCO global per produk.** `stock_movements.unit_cost` menyimpan
  biaya per baris/gudang, tetapi laporan nilai persediaan per gudang
  memakai AVCO global (`products.costPrice`). Accurate dapat menyimpan
  cost per gudang; itu perubahan model biaya domain, bukan sekadar
  impor.
- **Baris berulang gudang yang sama** tidak didokumentasikan Accurate;
  ERP menjumlahkannya secara toleran (mode tambah), tetapi format yang
  disarankan adalah satu baris per gudang.
- **Accurate Desktop** memakai template/wizard berbeda (`Total Cost`,
  header dihapus manual); yang didukung saat ini adalah format
  **Accurate Online** (template resmi 2026).
- **Dua jalur stok** (Produk dan Stok Awal) belum memiliki guard silang;
  UI memperingatkan agar file yang sama tidak diimpor lewat kedua tab.
- Preview/analyzer belum mensimulasikan seluruh guard domain (batch/serial,
  non-persediaan, zero cost); commit tetap otoritatif dan akan menolak.
- Baris stok lanjutan harus memiliki `Gudang Saldo Awal`; fallback gudang
  wizard hanya untuk baris pertama/tanpa kolom gudang. Nama/kode gudang
  ganda ditolak sebagai ambigu.
- Kolom akun per barang, atribut kustom Accurate (`Karakter/Angka/
  Tanggal`), `Cabang Saldo`, dan `Tipe Persediaan` belum dipetakan.
