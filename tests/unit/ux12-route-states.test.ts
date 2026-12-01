import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import LaporanLoading from "@/app/app/akuntansi/(akuntansi)/laporan/loading";
import BukuBesarLoading from "@/app/app/akuntansi/(akuntansi)/buku-besar/loading";
import OpnameLoading from "@/app/app/gudang/opname/loading";
import PenerimaanLoading from "@/app/app/gudang/penerimaan/loading";

/**
 * UX-12 (audit 2026-11-30): perjalanan panjang POS/Gudang/Laporan punya
 * batas muat di level route, bukan hanya app-level boundary. Skeleton
 * harus benar-benar berisi (bukan berkas kosong) dan mengumumkan status
 * memuat ke pembaca layar.
 */
describe("UX-12 — loading route perjalanan panjang", () => {
  const cases = [
    ["laporan", LaporanLoading],
    ["buku besar", BukuBesarLoading],
    ["opname", OpnameLoading],
    ["penerimaan", PenerimaanLoading],
  ] as const;

  for (const [name, Loading] of cases) {
    it(`${name} merender skeleton dengan status memuat`, () => {
      const html = renderToStaticMarkup(createElement(Loading));
      expect(html).toContain('role="status"');
      expect(html).toContain("Memuat");
      expect(html.length).toBeGreaterThan(500);
    });
  }
});
