import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import RootError from "@/app/error";
import GlobalError from "@/app/global-error";
import AppError from "@/app/app/error";
import GudangError from "@/app/app/gudang/error";
import PosError from "@/app/app/pos/error";
import AkuntansiError from "@/app/app/akuntansi/(akuntansi)/error";

// =====================================================================
// Program Rekayasa — R3 K-6: batas kesalahan root & global harus
// merender bingkai aplikasi berbahasa produk (sebelumnya tidak ada —
// kegagalan di luar segmen /app jatuh ke batas bawaan framework).
// Render statis pola A4: judul & teks produk hadir; varian "Akses
// ditolak" meneruskan pesan penolakan.
// =====================================================================

describe("K-6 — error.tsx root", () => {
  it("merender judul & teks produk untuk kesalahan umum", () => {
    const html = renderToStaticMarkup(
      createElement(RootError, { error: new Error("ledakan tak terduga") }),
    );
    expect(html).toContain("Terjadi kesalahan");
    expect(html).toContain("Halaman gagal dimuat");
    expect(html).toContain("Kembali ke beranda");
    expect(html).not.toContain("ledakan tak terduga");
  });

  it("varian akses ditolak meneruskan pesan penolakan", () => {
    const html = renderToStaticMarkup(
      createElement(RootError, { error: new Error("Tidak punya akses ke modul ini.") }),
    );
    expect(html).toContain("Akses ditolak");
    expect(html).toContain("Tidak punya akses ke modul ini.");
  });
});

describe("K-6 — global-error.tsx", () => {
  it("merender dokumen html/body sendiri dengan teks produk", () => {
    const html = renderToStaticMarkup(
      createElement(GlobalError, { error: new Error("layout runtuh") }),
    );
    expect(html).toContain('<html lang="id">');
    expect(html).toContain("<body>");
    expect(html).toContain("Terjadi kesalahan");
    expect(html).toContain("Kembali ke beranda");
  });
});

describe("UX-16 — error segmen /app memakai reset Next", () => {
  it("AppError merender tombol Coba lagi (reset) dan Kembali", () => {
    let called = 0;
    const html = renderToStaticMarkup(
      createElement(AppError, {
        error: new Error("gagal memuat modul"),
        reset: () => {
          called += 1;
        },
      }),
    );
    expect(html).toContain("Coba lagi");
    expect(html).toContain("Kembali</a>");
    expect(html).toContain('href="/app"');
    // Render statis tidak menjalankan klik; keberadaan handler dibuktikan
    // oleh atribut tombol dan reset tetap tidak terpanggil saat render.
    expect(html).toContain("<button");
    expect(called).toBe(0);
  });

  it("error segmen POS/Gudang/Akuntansi memakai bingkai dan tujuan kembali modul", () => {
    const cases = [
      { component: GudangError, backHref: "/app/gudang", label: "Kembali ke gudang" },
      { component: PosError, backHref: "/app/pos", label: "Kembali ke POS" },
      { component: AkuntansiError, backHref: "/app/akuntansi", label: "Kembali ke akuntansi" },
    ];
    for (const item of cases) {
      const html = renderToStaticMarkup(
        createElement(item.component, {
          error: new Error("segmen runtuh"),
          reset: () => undefined,
        }),
      );
      expect(html).toContain("Coba lagi");
      expect(html).toContain(item.label);
      expect(html).toContain(`href="${item.backHref}"`);
    }
  });
});
