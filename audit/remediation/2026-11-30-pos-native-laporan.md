# Laporan Perbaikan POS Native Shell

Tanggal: 30 November 2026

## Ringkasan

- **Native shell: selesai** — sidebar desktop, rail tablet berlabel, bottom nav mobile, app bar back, token warna POS.
- **Task surface: selesai** — riwayat mobile dipadatkan, filter terlipat, sesi dua langkah dengan input besar, retur/list native.
- **Motion & back: selesai** — transisi halaman menghormati reduced-motion; back perangkat menutup dialog/sheet; keranjang dan filter bertahan.
- **E2E lama: diperbarui dan lulus** — alur pembayaran dialog, label void, modal sukses, status sesi, dan menu terminal.
- **PIN/lock/switch/terminal-drawer: tetap keputusan terpisah** — menyentuh skema dan keamanan, bukan temuan N-01…N-06.

## Perubahan

| Area | Hasil |
|---|---|
| Shell POS | `PosShell` menggantikan `ModuleShell`; sidebar 220px desktop, rail 88px tablet berlabel, bottom nav mobile |
| Navigasi | 5 tujuan utama; “Lainnya” untuk offline/piutang/promo/grup/terminal; active state di rail, bottom nav, dan sheet |
| App bar | Back arrow + judul; back kembali ke layar POS sebelumnya atau terminal bila deep link; tanpa hamburger ganda |
| Tema | Token POS (canvas/panel/command/gold) di shell dan halaman; tombol primer hijau, bukan ungu ERP |
| Terminal | Tanpa topbar ERP; status strip satu baris di 1024; pay bar mobile; tanpa bottom nav di terminal |
| Overlay back | `PosOverlayHistory`: dialog/sheet mendorong history entry; back perangkat menutup overlay; klik tautan tidak membatalkan navigasi |
| Motion | Fade halaman 160ms hanya opacity; `prefers-reduced-motion` membuat animasi `none` |
| State | Keranjang bertahan saat pindah sesi lalu kembali; filter riwayat bertahan lewat URL dan disclosure terbuka |
| Riwayat mobile | KPI disembunyikan; filter/tanggal dilipat; baris pertama jauh di atas fold |
| Sesi | Banner tahanan dipadatkan; grid denominasi 2 kolom di ponsel; input 48px/16px mobile dan 36px desktop; aksi sticky di atas safe area |
| Retur | Label form 12px; chip alasan 12px; aksi “Ke kasir” ganda dihapus dari Ditahan/Promo/Grup |
| Pembayaran | Tombol keranjang hanya membuka dialog; gerbang tunai final ada di dalam dialog; fokus kembali ke pencarian setelah dialog tutup |
| Aksesibilitas | Kontras tombol amber diperbaiki; axe 0 critical/serious pada halaman POS yang diuji |

## Bukti

- Unit POS: **36 file / 215 test lulus**.
- Unit penuh: **159 file / 1.325 test lulus**.
- Integrasi POS: **16 file / 134 test lulus** pada database uji `bisa_pos_native_test` (migrasi + seed bersih, RLS aktif).
- E2E POS + regresi: **41/41 lulus** (aksesibilitas, keyboard, list native, native, navigation, offline, PWA, simulasi minimarket, table/form, UI neatness, Gudang).
- E2E destruktif `pos-audit-remediation`: **9/9 lulus** pada database uji.
- Axe terminal + dialog pembayaran: **0 pelanggaran**.
- Axe halaman: Beranda, Terminal POS, Riwayat POS, Sesi kas POS, Gudang, Akuntansi, Pengaturan = **0 critical/serious**.
- Build + typecheck lulus; lint **0 error** (11 warning lama di luar POS).
- Screenshot 1440/1024/390: `/tmp/opencode/pos-*.png`.

## Temuan yang ditutup

| Temuan | Bukti |
|---|---|
| N-01 shell ERP generik | `PosShell`; sidebar/rail/bottom nav; tanpa company switcher/command palette |
| N-02 mobile tanpa bottom nav + dua hamburger | bottom nav 5 item; hamburger app bar dihapus; terminal memakai menu sendiri |
| N-03 tablet 1024 rail ikon tanpa label | rail 88px dengan label 11px dan active state |
| N-04 back bukan app-bar | app bar back + fallback terminal; e2e back |
| N-05 halaman pendukung masih ERP penuh | semua halaman POS memakai shell POS + `PageHeader compact` |
| N-06 form tutup sesi padat | 2 kolom, banner ringkas, input 16px, sticky CTA, langkah 1/2 |

## Yang tidak dikerjakan (keputusan terpisah)

| Item | Alasan |
|---|---|
| PIN/lock/quick switch/idle | Butuh tabel PIN, verifikasi, dan keputusan auth |
| Sesi per terminal/drawer | Butuh migrasi `terminalId`/`drawerId` dan perubahan sale/hold/audit |
| Retur inline/modal | Perlu intercepting/parallel route; terminal tetap mounted |
| Exchange satu transaksi | Mengubah domain retur/penjualan |

## Risiko

- Back overlay memakai `pushState`; klik termodifikasi (Ctrl/Cmd/Shift) tidak dianggap navigasi.
- Dialog pemulihan pembayaran non-dismissible; back perangkat tidak memaksa menutupnya.
- Bottom nav tidak muncul di terminal karena pay bar menempati bawah layar.
- Halaman print memakai layout POS; sidebar/app bar/bottom nav memakai `no-print`.
- `PosShell` memakai inline CSS variables karena build CSS tidak mengeluarkan selector shell; jangan hapus sampai pipeline build diverifikasi.

## Commit

- `cf35d82` — native adaptive POS shell dan app bar
- `f3cdc58` — riwayat mobile dipadatkan, filter dilipat, sticky action sesi
- Commit remediasi lanjutan: overlay history, motion, state preservation, form sesi, dan pembaruan e2e.
