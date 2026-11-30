# Laporan Perbaikan POS — Phase 0 & Phase 1a

Tanggal: 30 November 2026

## Ringkasan

- **Phase 0 (quick wins): selesai** — navigasi, status sesi, gate bayar, keyboard dialog, retur reset, e2e kontrak baru.
- **Phase 1a (tanpa skema): selesai sebagian** — ringkasan tutup shift + prefill float, preview tender retur, kepemilikan hold, draft pembayaran, login kembali ke POS.
- **Phase 1b (PIN/lock/switch + model terminal/drawer): ditahan** menunggu keputusan skema/keamanan.
- Unit POS: **35 file / 210 test** lulus.
- Unit penuh: **1.324 test** lulus.
- Integrasi POS terarah: **4 file / 36 test** lulus.
- Build + typecheck lulus; lint 0 error.
- E2E kontrak navigasi baru: **4/4** lulus.

## Yang selesai

| Area | Perubahan | Bukti |
|---|---|---|
| Kembali ke kasir | Komponen `PosBackLink` dipasang di sesi, riwayat sesi, retur, voucher retur, offline, terminal, piutang | E2E `pos-navigation` 4/4 |
| Menu terminal | Retur ditambahkan; item sesi/retur difilter izin; prefetch mencakup retur | E2E menu + link |
| Status kasir/sesi | Strip `Kasir · Sesi · Gudang` di terminal; banner sesi tertutup; tombol “Buka sesi” | E2E status; unit |
| Buka sesi | Setelah sukses langsung `router.push("/app/pos")` | E2E buka sesi |
| Gate bayar | `payDisabled/payLabel` dipakai desktop + mobile; “Bayar Rp 0” hilang; tunai kosong → “Isi uang diterima”; sesi tertutup → “Buka sesi” | Unit `pos-deep-hardening` 210 |
| Keyboard dialog | Fokus awal nominal; F4 fokus; F9/Enter submit; Esc tetap | Typecheck + e2e keyboard lama perlu diperbarui |
| Retur | Tender asal terlihat; opsi Tunai dinonaktifkan bila tidak ada porsi tunai; form di-`replace` dan di-reset setelah sukses | Typecheck + UI |
| Tutup shift | Ringkasan uang dihitung/seharusnya/selisih; float shift berikutnya diisi dari hitungan; CTA kembali ke kasir | UI + typecheck |
| Hold | Pemilik hold terlihat; non-pemilik tanpa `pos.void` tidak mendapat tombol Lanjutkan | Typecheck |
| Draft pembayaran | Mode/metode/entries/konfirmasi non-tunai bertahan saat pindah halaman; dibersihkan saat cart kosong/logout | Unit + build |
| Login | `?next=/app/pos`; menu “Keluar & ganti kasir” mengarah kembali ke POS | Typecheck + e2e auth |

## Yang belum selesai / ditahan

| Item | Alasan | Langkah |
|---|---|---|
| PIN/lock/switch/idle | Butuh tabel PIN, verifikasi, dan keputusan apakah mengganti sesi auth atau hanya `effectiveCashierId` | Keputusan pemilik |
| Sesi per terminal/drawer | Butuh migrasi `terminalId`/`drawerId`, unique index baru, perubahan sale/hold/audit | Keputusan pemilik |
| Handover wizard penuh | Butuh model kasir berikutnya + PIN; saat ini baru ringkasan + prefill | Setelah model disetujui |
| Retur inline/modal | Perlu intercepting route/parallel route; terminal tetap mounted | Phase 1b |
| Exchange satu transaksi | Mengubah domain retur/penjualan | Phase 2 |
| X report/no-sale/reason code | Butuh keputusan izin dan blind count | Phase 2 |
| Offline review nama/alasan | Perlu join nama + validasi reason wajib | Phase 2 |
| E2E POS lama | Selector/teks masih UI pra-dialog; belum diperbarui | Phase 0 lanjutan |
| Payment leave guard | Draft sudah bertahan, tetapi belum ada konfirmasi keluar/cek cart saat tutup sesi | Phase 1b |

## Keputusan yang dibutuhkan

1. **Model shift:** (a) register session per terminal/drawer + cashier shift (paling benar, migrasi), atau (b) PIN switch dengan `effectiveCashierId` pada login bersama (lebih cepat, tetapi izin tetap milik login).
2. **PIN supervisor:** apakah PIN disetujui untuk void/diskon/force-close? Saat ini ditahan by design.
3. **X report:** boleh kasir mencetak X, atau tetap supervisor karena blind count?
4. **Exchange:** satu dokumen atau dua dokumen dengan prefill pelanggan/grup/gudang?

## Risiko

- Ganti kasir **masih memerlukan login penuh**. Menu sekarang mengarahkan kembali ke POS, tetapi bukan PIN switch.
- Bila login dipakai bersama, atribusi penjualan tetap atas satu user sampai `effectiveCashierId`/PIN disetujui.
- E2E POS lama masih menunjuk panel pembayaran pra-dialog; jangan jadikan gate sampai diperbarui.
- Draft pembayaran disimpan di sessionStorage tab; logout membersihkannya, tetapi tab yang tidak logout tetap menyimpan sampai cart kosong.
- Preview tender retur adalah informasi UI; server tetap otoritatif dan dapat menolak kombinasi yang tidak sesuai.

## Commit

- `3a3a86c` — navigasi, status sesi, pay gate, keyboard dialog, reset retur
- `b1b92db` — tender retur, hold ownership, ringkasan tutup shift
- `e5cb4d5` — login `?next` + ganti kasir
- `5131d3d` — draft pembayaran + ekstraksi surface mobile
- `54f0e66` — e2e navigasi POS
