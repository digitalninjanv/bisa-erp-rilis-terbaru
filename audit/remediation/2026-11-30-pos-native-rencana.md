# Rencana Perbaikan: POS Native Shell & Task Surfaces

Tanggal: 30 November 2026
Sumber temuan: Audit “native POS” 30 November 2026 (N-01…N-06 + P2)
Status: **selesai untuk seluruh temuan native POS**; PIN/terminal-drawer tetap keputusan produk/skema terpisah.

## Prinsip

- Terminal tetap mesin utama; domain checkout/stok/jurnal tidak diubah.
- Navigasi POS menjadi satu sumber, adaptif: bottom bar di ponsel, rail di tablet, sidebar di desktop.
- Halaman pendukung menjadi task surface, bukan halaman ERP penuh.
- Pertahankan tabel/form yang sudah rapi; perbaiki konteks dan kepadatan, bukan merombak buta.
- Semua perubahan diverifikasi dengan typecheck, unit POS, build, dan e2e kontrak.

## Phase A — POS shell native

| Item | Langkah | Verifikasi | Status |
|---|---|---|---|
| A1 | `PosShell` menggantikan `ModuleShell` untuk layout POS | Layout memakai PosShell; typecheck | selesai |
| A2 | Navigasi tunggal 5 tujuan: Kasir, Retur, Riwayat, Ditahan, Sesi; “Lainnya” untuk offline/piutang/promo/grup/terminal | E2E nav; item terlihat | selesai |
| A3 | Mobile: bottom navigation pada halaman non-terminal; terminal tetap memakai pay bar + menu | Screenshot 390; e2e | selesai |
| A4 | Tablet 1024: rail dengan label/active state, bukan ikon tanpa label | Screenshot 1024 | selesai |
| A5 | Desktop: sidebar POS 220px dengan identitas kasir/sesi; tanpa company switcher/command palette ERP | Screenshot 1440 | selesai |
| A6 | App bar back arrow + title pada halaman non-terminal; hilangkan `PosBackLink` ganda | E2E back | selesai |
| A7 | Token warna POS pada shell (canvas/panel/command/gold), bukan ungu ERP | Visual + axe | selesai |

## Phase B — Task surfaces

| Item | Langkah | Verifikasi | Status |
|---|---|---|---|
| B1 | Riwayat mobile: sembunyikan KPI, filter dalam disclosure, list di atas fold | Screenshot 390; e2e | selesai |
| B2 | Riwayat desktop: pertahankan tabel, perkecil chrome header | Screenshot 1440 | selesai |
| B3 | Sesi: wizard tutup 2 langkah, sticky action, input denominasi besar + keyboard numerik native | E2E sesi; screenshot; font ≥16px | selesai |
| B4 | Retur: page header native + list row; form tetap satu alur | E2E retur | selesai |
| B5 | Form/table: target 44px mobile/36px desktop, label ≥12px, angka tabular, tanpa overflow 360px | Axe/overflow/e2e | selesai |
| B6 | Terminal: status strip tidak wrap di 1024; command bar lebih ringkas | Screenshot 1024 | selesai |

## Phase C — Motion & state

| Item | Langkah | Verifikasi | Status |
|---|---|---|---|
| C1 | Transisi halaman ringan; fallback reduced-motion | E2E computed animation | selesai |
| C2 | Dialog/sheet masuk history; back perangkat menutup overlay | E2E sheet + dialog pembayaran | selesai |
| C3 | State halaman (keranjang, filter, posisi daftar) bertahan saat back | E2E keranjang + filter | selesai |

## Phase D — Verifikasi akhir

- Unit POS: 36 file / 215 test lulus.
- Unit penuh: 159 file / 1.325 test lulus.
- Integrasi POS: 16 file / 134 test lulus pada database uji terpisah (`bisa_pos_native_test`) dengan RLS aktif.
- E2E POS + regresi: 41/41 lulus; e2e destruktif `pos-audit-remediation` 9/9 lulus.
- Axe: 0 pelanggaran pada terminal + dialog pembayaran; 0 critical/serious pada Beranda, Terminal POS, Riwayat POS, Sesi kas POS, Gudang, Akuntansi, Pengaturan.
- Build + typecheck lulus; lint 0 error (warning lama di luar POS tetap).
- Screenshot 1440/1024/390 diperiksa.

## Perbaikan tambahan yang ditemukan saat verifikasi

- Tombol pembuka pembayaran tunai tidak lagi ikut mati saat nominal kosong; gerbang “Isi uang diterima” hanya berlaku pada tombol Bayar final di dialog. Sebelumnya mouse user tidak punya jalan masuk ke dialog.
- Overlay history tidak menarik history mundur saat tautan di dalam sheet memulai navigasi.
- Aksi “Ke kasir” ganda di Ditahan/Promo/Kelompok harga dihapus; app bar menjadi satu-satunya back.
- Kontras tombol amber “Lihat” pada sesi diperbaiki (amber-700).
- Input denominasi desktop dikembalikan ke 36px agar konsisten dengan standar form.

## Keputusan yang masih tertunda (bukan N-01…N-06)

1. **PIN/lock/quick switch/idle** — butuh tabel PIN, verifikasi, dan keputusan apakah mengganti sesi auth atau `effectiveCashierId`.
2. **Sesi per terminal/drawer** — butuh migrasi `terminalId`/`drawerId`, unique index, dan perubahan sale/hold/audit.
3. **Retur inline/modal** — terminal tetap mounted; saat ini retur adalah halaman task surface. Perubahan ini menyentuh routing/domain dan dijadwalkan terpisah.
4. **Exchange satu transaksi** — mengubah domain retur/penjualan; di luar remediasi shell.

## Risiko

- Layout POS berubah untuk semua halaman; e2e lama yang mencari shell ERP sudah diperbarui.
- Bottom nav tidak ditampilkan di terminal untuk menghindari tabrakan dengan pay bar.
- Halaman print tetap memakai layout POS; elemen shell memakai `no-print`.
- `PosOverlayHistory` memakai `pushState`; klik termodifikasi (tab baru) tidak dianggap navigasi.
- Dialog pemulihan pembayaran bersifat non-dismissible; back perangkat tidak memaksa menutupnya.
