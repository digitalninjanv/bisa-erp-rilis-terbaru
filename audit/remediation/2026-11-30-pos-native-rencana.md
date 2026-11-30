# Rencana Perbaikan: POS Native Shell & Task Surfaces

Tanggal: 30 November 2026
Sumber temuan: Audit “native POS” 30 November 2026 (N-01…N-06 + P2)
Status: disetujui untuk eksekusi

## Prinsip

- Terminal tetap mesin utama; jangan mengubah domain checkout/stok/jurnal.
- Navigasi POS menjadi satu sumber, adaptif: bottom bar di ponsel, rail di tablet, sidebar di desktop.
- Halaman pendukung menjadi task surface, bukan halaman ERP penuh.
- Pertahankan tabel/form yang sudah rapi; perbaiki konteks dan kepadatan, bukan merombak buta.
- Semua perubahan diverifikasi dengan typecheck, unit POS, build, e2e kontrak.

## Phase A — POS shell native

| Item | Langkah | Verifikasi |
|---|---|---|
| A1 | Buat `PosShell` menggantikan `ModuleShell` untuk layout POS | Layout memakai PosShell; typecheck selesai |
| A2 | Navigasi tunggal 5 tujuan: Kasir, Retur, Riwayat, Ditahan, Sesi; “Lainnya” untuk offline/piutang/promo/grup/terminal | E2E nav; 5 item terlihat selesai |
| A3 | Mobile: bottom navigation pada halaman non-terminal; terminal tetap memakai pay bar + menu | Screenshot 390; e2e selesai |
| A4 | Tablet 1024: rail dengan label/active state, bukan ikon tanpa label | Screenshot 1024 selesai |
| A5 | Desktop: sidebar POS 220px dengan identitas kasir/sesi; tanpa company switcher/command palette ERP | Screenshot 1440 selesai |
| A6 | App bar back arrow + title pada halaman non-terminal; hilangkan `PosBackLink` ganda | E2E back selesai |
| A7 | Token warna POS pada shell (canvas/panel/command/gold), bukan ungu ERP | Visual + axe selesai |

## Phase B — Task surfaces

| Item | Langkah | Verifikasi |
|---|---|---|
| B1 | Riwayat mobile: sembunyikan KPI, filter dalam disclosure/sheet, list dimulai di atas fold | Screenshot 390; e2e  selesai — KPI disembunyikan, filter dilipat; daftar di atas fold |
| B2 | Riwayat desktop: pertahankan tabel, perkecil chrome header | Screenshot 1440 selesai |
| B3 | Sesi: wizard tutup 2 langkah dengan sticky action dan input denominasi lebih besar | E2E sesi; screenshot  sebagian — sticky action + 2 langkah; numpad penuh belum |
| B4 | Retur: page header native + list row; form tetap satu alur | E2E retur selesai |
| B5 | Form/table: target 44px, label ≥12px, angka tabular; tidak ada overflow | Axe/overflow  sebagian — target 44px dan label; audit tipografi menyeluruh belum |
| B6 | Terminal: status strip tidak wrap di 1024; command bar lebih ringkas | Screenshot 1024 selesai |

## Phase C — Motion & state

| Item | Langkah | Verifikasi |
|---|---|---|
| C1 | Top-level transition ringan; reduced-motion fallback | Manual/e2e |
| C2 | Dialog/sheet memakai history state; back menutup overlay | E2E |
| C3 | State halaman (scroll/filter) dipertahankan saat back | E2E/manual |

## Phase D — Verifikasi

- Unit POS + unit penuh.
- Typecheck/lint/build.
- E2E navigasi POS + Gudang (regression).
- Screenshot 1440/1024/390.
- Axe halaman POS.

## Risiko

- Layout POS berubah untuk semua halaman; e2e lama yang mencari shell ERP bisa gagal.
- Bottom nav tidak ditampilkan di terminal untuk menghindari tabrakan dengan pay bar.
- Halaman print tetap memakai layout POS; elemen shell harus `no-print`.

## Log

- 30 November 2026: PosShell native (sidebar/rail/bottom nav), app bar back, compact page headers, theme POS, mobile history KPI disembunyikan. Unit POS 214, unit penuh 1.324, build+typecheck, e2e navigasi 4/4, e2e Gudang/table/UI 10/10.

- 30 November 2026: PosShell adaptif (sidebar 220px/rail 88px/bottom nav 5 item), app bar back, compact header, filter riwayat dilipat, sticky aksi tutup sesi, status strip mobile dipadatkan. Unit POS 214, unit penuh 1.324, e2e 13/13, build+typecheck.
