# Laporan Perbaikan POS Native Shell

Tanggal: 30 November 2026

## Ringkasan

- **Native shell: selesai** — sidebar desktop, rail tablet, bottom nav mobile, app bar back, token warna POS.
- **Task surface: selesai sebagian** — riwayat mobile dipadatkan, filter dilipat, aksi tutup sesi sticky.
- **Motion/history state: belum** — dialog/fullscreen belum masuk history; transisi masih route penuh.
- **PIN/lock/switch/terminal-drawer model: belum** — menunggu keputusan skema/keamanan.

## Perubahan

| Area | Hasil |
|---|---|
| Shell POS | `PosShell` menggantikan `ModuleShell`; sidebar 220px desktop, rail 88px tablet dengan label, bottom nav 5 item mobile |
| Navigasi | 5 tujuan utama: Kasir, Retur, Riwayat, Ditahan, Sesi; “Lainnya” untuk offline/piutang/promo/grup/terminal |
| App bar | Back arrow selalu ke kasir, judul halaman, nama/role; halaman memakai `PageHeader compact` agar tidak ada h1 ganda |
| Tema | Token POS (canvas/panel/command/gold) diterapkan ke shell dan halaman; tombol primer hijau, bukan ungu ERP |
| Terminal | Tanpa topbar ERP; status strip tetap; sidebar/rail desktop; bottom nav tidak ditampilkan di terminal |
| Riwayat mobile | KPI disembunyikan; filter/tanggal dilipat di “Filter & tanggal”; daftar muncul jauh lebih awal |
| Sesi | Aksi “Kunci hitungan & tinjau” sticky di atas bottom nav; form tetap dua langkah |
| Tablet | Rail label terlihat; status strip satu baris; “Dashboard ERP” dipendekkan menjadi “ERP” |

## Bukti

- Screenshot 1440/1024/390 di `/tmp/opencode/pos-*.png`.
- Unit POS: **35 file / 214 test lulus**.
- Unit penuh: **1.324 test lulus**.
- E2E: `pos-navigation` + Gudang + table/form + UI neatness **13/13 lulus**.
- Build + typecheck lulus; lint 0 error.

## Yang belum selesai

| Item | Alasan | Lanjutan |
|---|---|---|
| Motion/predictive back | Web App Router belum memakai history state untuk dialog/fullscreen | Phase C |
| Session wizard penuh + numpad | Sticky action sudah; numpad/stepper per pecahan belum | Phase C |
| Tipografi 14px menyeluruh | Perlu audit per komponen; jangan ubah global | Phase C |
| PIN/lock/switch/idle | Butuh skema PIN dan keputusan auth | Keputusan pemilik |
| Register session vs cashier shift | Butuh migrasi `terminalId`/`drawerId` | Keputusan pemilik |
| E2E POS lama | Selector/teks masih UI pra-dialog | Perbarui bertahap |

## Risiko

- Bottom nav mobile tidak muncul di terminal karena bertabrakan dengan pay bar; terminal tetap memakai menu internal.
- Back arrow selalu ke kasir, bukan previous page; ini disengaja untuk kontrak POS.
- Halaman print memakai layout POS; sidebar/app bar/bottom nav diberi `no-print`.
- `PosShell` memakai inline CSS variables karena build CSS tidak mengeluarkan selector shell; jangan hapus sampai build pipeline diverifikasi.

## Commit

- `cf35d82` — native adaptive POS shell dan app bar
- Perbaikan lanjutan (filter riwayat, sticky sesi, status strip) ada di commit berikutnya.
