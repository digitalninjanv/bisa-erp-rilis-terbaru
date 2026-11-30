# Rencana Perbaikan: POS UI/UX, Workflow, dan Shift

Tanggal: 30 November 2026
Sumber temuan: Audit POS 29–30 November 2026 (tiga subagent + Exa + kode/e2e)
Status rencana: disetujui untuk eksekusi bertahap

## Ringkasan

- Temuan P1: 8
- Temuan P2: 13 area
- Temuan P3: polish dan konsistensi
- Prinsip: pertahankan mesin transaksi; perbaiki shell, identitas kasir, navigasi, dan kontinuitas.
- Tidak ada perubahan pada domain checkout/stok/jurnal kecuali yang eksplisit di Phase 1 (refund tender preview, effective cashier, handover).

## Temuan yang dikonfirmasi

| ID | Ringkasan | Bukti utama | Dampak |
|---|---|---|---|
| P1-01 | Sesi kas = user, bukan drawer/terminal | `sales.ts:250-279`, `sessions.ts:81-118`, `pos_terminals` tidak terhubung | Rekonsiliasi laci dan atribusi kasir salah |
| P1-02 | Ganti kasir = logout/login; tidak ada PIN/lock/switch/idle | `user-menu.tsx`, `login-form.tsx`, `auth.ts:67-69` | Shift lambat, terminal tidak terkunci, approval supervisor memaksa login |
| P1-03 | Refund “Tunai” tidak menjamin kas keluar | `return-form.tsx`, `returns-settlement.ts:164-241` | Laci selisih, kredit pelanggan salah, voucher menyesatkan |
| P1-04 | Retur tidak ada di menu terminal; tidak ada jalan pulang | `pos-action-menu.tsx:118-137`, `retur/page.tsx`, `retur/[id]/cetak/page.tsx` | 4–5 langkah, dead-end, fullscreen tidak bisa retur |
| P1-05 | Identitas/status sesi tidak terlihat; scanner mati tanpa banner; Bayar aktif | `product-catalog.tsx:74-93`, `payment-panel.tsx:666-673` | Kasir tahu sesi tertutup setelah membayar |
| P1-06 | Buka/tutup sesi tanpa redirect/handover; default float Rp500.000 | `session-manager.tsx:62,116-198` | Ekstra navigasi, float salah, tidak ada serah terima |
| P1-07 | Mobile “Bayar Rp 0” aktif; tunai kosong tetap bisa Bayar | `mobile-pay-bar.tsx`, `use-terminal-pay-state.ts` | Dead-end alur tunai |
| P1-08 | Keyboard dialog pembayaran rusak | `pos-terminal.tsx:516-517`, `payment-dialog.tsx`, `money-input.tsx` | F9/F4/Enter tidak bekerja, fokus salah |

## Phase 0 — Quick wins (dikerjakan lebih dulu)

| Urutan | Item | ID | Langkah | Verifikasi | Status |
|---|---|---|---|---|---|
| 0.1 | Kontrak “kembali ke kasir” | P1-04, P2 | Buat `PosBackLink`; pasang di sesi, riwayat sesi, retur, voucher retur, offline, terminal | Unit render + e2e navigasi | selesai — terverifikasi |
| 0.2 | Menu terminal lengkap dan sadar izin | P1-04, P2 | Tambah Retur; filter item berdasarkan `pos.return`/`pos.session`; satu sumber dengan nav POS bila memungkinkan | Unit menu + e2e | selesai — terverifikasi |
| 0.3 | Status kasir/sesi di terminal | P1-05 | Status strip: nama kasir, status sesi, gudang, online; banner sesi tertutup | Unit render + e2e | selesai — terverifikasi |
| 0.4 | Redirect setelah buka sesi | P1-06 | `router.push("/app/pos")` setelah sukses; CTA “Mulai jualan” | E2E buka sesi → terminal | selesai — terverifikasi |
| 0.5 | Gate bayar mobile dan tunai | P1-07 | Satu kontrak `ready/busy/error/serial/session/tender`; label kontekstual; disable + fokus | Unit + e2e mobile | selesai — terverifikasi |
| 0.6 | Keyboard dialog pembayaran | P1-08 | Fokus awal nominal; F4/F9/Enter/Esc dalam dialog | Unit + e2e keyboard | selesai — terverifikasi |
| 0.7 | Retur: CTA balik dan reset | P1-04/P2 | CTA di form/voucher; `router.replace` + reset state setelah sukses | Unit + e2e retur | selesai — terverifikasi |
| 0.8 | E2E POS disinkronkan | P2 | Perbarui selector/teks; tambah matrix sesi/retur/back/mobile | E2E lulus | sebagian — spec kontrak baru 4/4; spec lama masih stale |

## Phase 1 — Identitas, shift, dan kontrol kas

| Urutan | Item | ID | Langkah | Verifikasi | Status |
|---|---|---|---|---|---|
| 1.1 | Model register session vs cashier shift | P1-01 | Tambah `terminalId`/`drawerId` pada sesi; unique per terminal; `effectiveCashierId` pada sale/hold/audit | Migrasi + integration attribution | belum |
| 1.2 | PIN/lock/switch/idle | P1-02 | Tabel PIN hash, lock screen, switch user, idle 5 menit, approval PIN | Unit + e2e | belum |
| 1.3 | Handover wizard | P1-06 | Tutup → hitung → tinjau → Z → serah terima → buka shift baru; float dari hitungan | Integration + e2e | sebagian — ringkasan + prefill float; wizard PIN belum |
| 1.4 | Refund tender preview | P1-03 | Preview per tender; nonaktifkan Tunai tanpa porsi tunai; label jelas | Integration + UI | selesai — tender asal terlihat; Tunai tanpa porsi tunai diblokir |
| 1.5 | Draft pembayaran + guard navigasi | P2 | Persist mode/metode/entries; konfirmasi keluar; cek cart saat tutup | Unit + e2e | sebagian — draft mode/metode/entries bertahan; guard keluar/sesi belum |
| 1.6 | Retur inline/modal | P1-04 | Intercepting route/sheet di atas terminal; terminal tetap mounted | E2E | belum |
| 1.7 | Hold ownership di UI | P2 | Tampilkan pemilik/umur; disable non-owner; ambil alih eksplisit | Unit + e2e | selesai — pemilik/usia hold terlihat; non-owner tidak bisa resume |
| 1.8 | Offline review jelas | P2 | Nama kasir/produk; alasan buang wajib; settle legacy aman; outbox server saat tutup | Integration + UI | belum |
| 1.9 | Login kembali ke POS + ganti kasir terlihat | P1-02 | `?next=/app/pos`; menu terminal “Keluar & ganti kasir” | Unit + manual | selesai — masih login penuh, tetapi kembali ke POS |

## Phase 2 — Kontrol kas, exchange, dan skala

| Urutan | Item | ID | Langkah | Verifikasi | Status |
|---|---|---|---|---|---|
| 2.1 | Exchange satu transaksi | P2 | Retur + barang pengganti + selisih dalam satu layar/dokumen | Integration + e2e | belum |
| 2.2 | X report, no-sale, reason code | P2 | Izin X report kasir; no-sale/open drawer dengan alasan; audit | Integration | belum |
| 2.3 | Void jujur | P2 | Sembunyikan void bila ada retur; syarat sesi; approval tanpa logout | UI + integration | belum |
| 2.4 | Role-based POS nav | P2 | Cashier hanya tujuan inti; admin melihat lebih | E2E | belum |
| 2.5 | Mobile polish & a11y | P2/P3 | Footer sheet, close 44px, live region, combobox, numpad | Axe + e2e | belum |
| 2.6 | E2E/axe gate | P2 | Matrix desktop/mobile/tablet, dialog, shift, retur, fullscreen | CI | belum |

## Phase 3 — AI/agent

| Item | Guardrail |
|---|---|
| Ringkasan handover otomatis | Faktual, read-only, dapat diaudit |
| Anomaly detection void/retur/diskon/selisih | Queue review, bukan auto-aksi |
| Return fraud & duplicate refund | Butuh identitas kasir efektif |
| Schedule assistant (HR shift + traffic) | Saran, bukan penjadwalan otomatis |

## Keputusan yang dibutuhkan

- Apakah sesi kas akan dipisah menjadi **register session** (terminal/drawer) + **cashier shift**, atau cukup `effectiveCashierId` + PIN?
- Apakah PIN supervisor dan X report untuk kasir disetujui? Saat ini PIN supervisor ditahan by design.
- Apakah exchange harus satu dokumen (mengubah domain) atau dua dokumen dengan prefill konteks?
- Kebijakan blind count vs X report: jika kasir boleh X report, apakah expected cash boleh terlihat?

## Log

- 30 November 2026: rencana dibuat dari audit.
- 30 November 2026: Phase 0.1–0.7 selesai — back link, menu Retur, status kasir/sesi, redirect buka sesi, gate bayar mobile/tunai, keyboard dialog, reset retur. Unit POS 210 test lulus.
- 30 November 2026: Phase 1.3/1.4/1.7 sebagian — ringkasan tutup shift + prefill float, preview tender retur, kepemilikan hold di UI. PIN/lock/switch dan model terminal/drawer masih butuh keputusan skema.
- 30 November 2026: login `?next` + menu “Keluar & ganti kasir” ditambahkan; shift masih memerlukan login penuh sampai model PIN disetujui.
- 30 November 2026: Phase 1.5 sebagian — draft pembayaran (mode/metode/entries/konfirmasi non-tunai) bertahan di sessionStorage, dibersihkan saat keranjang kosong/logout; guard navigasi dan cek keranjang saat tutup sesi belum.
- 30 November 2026: verifikasi Phase 0/1a — unit POS 210, unit penuh 1.324, integrasi POS 36, build+typecheck, lint 0 error, e2e navigasi POS 4/4. Laporan: `2026-11-30-pos-laporan.md`.
