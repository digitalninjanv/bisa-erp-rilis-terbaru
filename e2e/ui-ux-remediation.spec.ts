import { expect, test } from "@playwright/test";

/**
 * Remediasi UI/UX 2026-11-30 — bukti browser untuk temuan berdampak
 * tinggi: region tabel fokusabel (UX-03), target sentuh 44px (UX-07),
 * semantik combobox ProductPicker/PartyCombobox (UX-01/UX-09), dan
 * guard draf (UX-02).
 */
test.describe("UI/UX remediasi", () => {
  test("UX-03: region tabel dapat difokuskan keyboard", async ({ page }) => {
    await page.goto("/app/gudang/pemasok");
    const region = page.getByRole("region", { name: "Tabel pemasok" });
    await expect(region).toBeVisible();
    await region.focus();
    await expect(region).toBeFocused();
    expect(await region.getAttribute("tabindex")).toBe("0");
  });

  test("UX-09: ProductPicker mengumumkan combobox + hasil", async ({ page }) => {
    await page.goto("/app/gudang/penerimaan");
    const picker = page.getByRole("combobox", { name: "Tambah produk ke dokumen…" });
    await expect(picker).toBeVisible();
    await expect(picker).toHaveAttribute("aria-expanded", "false");
    await picker.fill("a");
    await expect(picker).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByRole("listbox", { name: "Hasil pencarian produk" })).toBeVisible();
  });

  test("UX-01: filter pemasok mencari lewat server combobox", async ({ page }) => {
    await page.goto("/app/gudang/pembelian");
    const filter = page.getByRole("combobox", { name: "Filter pemasok" });
    await filter.click();
    const list = page.getByRole("listbox", { name: "Daftar pemasok" });
    await expect(list).toBeVisible();
    await expect(list.getByRole("option").first()).toBeVisible();
    const count = await list.getByRole("option").count();
    expect(count).toBeGreaterThan(0);
    expect(count).toBeLessThanOrEqual(20);
    await list.getByRole("option").first().getByRole("button").click();
    await expect(page).toHaveURL(/supplierId=/);
  });

  test("UX-07: aksi posting penerimaan minimal 44px di ponsel", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/app/gudang/penerimaan");
    const submit = page.getByRole("button", { name: "Posting penerimaan" });
    await expect(submit).toBeVisible();
    const box = await submit.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  });

  test("UX-02: navigasi dengan draf kotor meminta konfirmasi", async ({ page }) => {
    await page.goto("/app/gudang/penerimaan");
    await page.getByLabel("Catatan").fill("Draf uji guard navigasi");
    await page.locator('a[href="/app"]').first().click();
    await expect(
      page.getByRole("dialog", { name: "Tinggalkan halaman dengan draf belum disimpan?" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Tetap di sini" }).click();
    await expect(page).toHaveURL(/\/app\/gudang\/penerimaan/);
  });

  test("UX-06: daftar pemasok menjadi kartu di ponsel", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/app/gudang/pemasok");
    await expect(page.locator("table.data-table").first()).toBeHidden();
    await expect(page.locator('a[href^="/app/gudang/pemasok/"]').first()).toBeVisible();
  });

  test("UX-15: modal biasa tidak mengambil fokus input pertama", async ({ page }) => {
    await page.goto("/app/gudang/pemasok");
    await page.getByRole("button", { name: "Pemasok baru" }).first().click();
    const dialog = page.getByRole("dialog", { name: "Pemasok baru" });
    await expect(dialog).toBeVisible();
    const panel = dialog.locator('[tabindex="-1"]').first();
    await expect(panel).toBeFocused();
    await expect(dialog.getByRole("textbox", { name: /^Kode/ })).not.toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });

  test("UX-18: filter PO tanpa hasil menawarkan atur ulang filter", async ({ page }) => {
    await page.goto("/app/gudang/pembelian?q=zz-tidak-ada-999");
    await expect(page.getByText("Tidak ada PO yang cocok")).toBeVisible();
    const reset = page.getByRole("link", { name: "Atur ulang filter" });
    await expect(reset).toBeVisible();
    await reset.click();
    await expect(page).toHaveURL(/\/app\/gudang\/pembelian$/);
  });

  test("UX-20: detail penerimaan memprioritaskan aksi kerja, bukan cetak", async ({ page }) => {
    await page.goto("/app/gudang/penerimaan/riwayat");
    const receiptLink = page
      .locator('main a[href^="/app/gudang/penerimaan/"]:not([href$="/cetak"])')
      .first();
    await expect(receiptLink).toBeVisible();
    await receiptLink.click();
    const primary = page.getByRole("link", { name: /Lihat jurnal|Buat penerimaan baru/ }).first();
    await expect(primary).toBeVisible();
    await expect(primary).toHaveClass(/bg-primary/);
    const print = page.getByRole("link", { name: "Cetak GRN" });
    await expect(print).toBeVisible();
    await expect(print).not.toHaveClass(/bg-primary/);
  });
});
