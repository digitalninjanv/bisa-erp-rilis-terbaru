import { expect, test } from "@playwright/test";

/**
 * Phase 0 POS navigation contract:
 * - terminal menu exposes Retur when the cashier may return;
 * - every POS sub-page has an explicit way back to the cashier;
 * - opening a session lands on the terminal, not on a dead-end page.
 */
test("menu terminal memuat Retur dan halaman retur punya jalan kembali", async ({ page }) => {
  await page.goto("/app/pos");
  await expect(page.getByLabel("Cari produk atau scan barcode")).toBeVisible();

  await page.getByRole("button", { name: "Menu POS lainnya" }).click();
  const retur = page.getByRole("link", { name: "Retur penjualan" });
  await expect(retur).toBeVisible();
  await retur.click();

  await expect(page.getByRole("heading", { name: "Retur penjualan" })).toBeVisible();
  await page.getByRole("button", { name: "Kembali ke kasir" }).click();
  await expect(page).toHaveURL(/\/app\/pos$/);
});

test("sesi kas dan peninjauan offline punya jalan kembali ke kasir", async ({ page }) => {
  await page.goto("/app/pos/sesi");
  await page.getByRole("button", { name: "Kembali ke kasir" }).click();
  await expect(page).toHaveURL(/\/app\/pos$/);

  await page.goto("/app/pos/offline");
  await page.getByRole("button", { name: "Kembali ke kasir" }).click();
  await expect(page).toHaveURL(/\/app\/pos$/);
});

test("membuka sesi mengarahkan kasir ke terminal", async ({ page }) => {
  await page.goto("/app/pos/sesi");
  const open = page.getByRole("button", { name: "Buka sesi", exact: true });
  if (await open.isVisible()) {
    await page.getByLabel("Modal awal").fill("0");
    await open.click();
    await expect(page).toHaveURL(/\/app\/pos$/);
  } else {
    await page.goto("/app/pos");
  }
  await expect(page.getByLabel("Cari produk atau scan barcode")).toBeVisible();
  await expect(page.getByText("Kasir", { exact: false }).first()).toBeVisible();
  await expect(page.getByText("Sesi", { exact: false }).first()).toBeVisible();
});

test("back perangkat menutup sheet tanpa meninggalkan halaman POS", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app/pos/riwayat");
  await page.getByRole("button", { name: "Lainnya", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Menu POS" });
  await expect(sheet).toBeVisible();

  await page.goBack();

  await expect(sheet).toBeHidden();
  await expect(page).toHaveURL(/\/app\/pos\/riwayat$/);
});

test("keranjang bertahan saat pindah ke sesi lalu kembali", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app/pos");
  const search = page.getByLabel("Cari produk atau scan barcode");
  await search.fill("Aqua Air Mineral 600ml");
  await page.getByRole("button", { name: /Aqua Air Mineral 600ml/ }).first().click();
  await expect(page.getByRole("button", { name: "Buka keranjang, 1 baris" })).toBeVisible();

  // Terminal tidak memakai bottom nav (pay bar menempati bawah layar);
  // menu terminal adalah jalan native ke sesi.
  await page.getByRole("button", { name: "Menu POS lainnya" }).click();
  await expect(page.getByText("Menu kasir", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: /^Sesi kas/ }).click();
  await expect(page).toHaveURL(/\/app\/pos\/sesi$/);
  await page.goBack();

  await expect(page).toHaveURL(/\/app\/pos$/);
  await expect(page.getByRole("button", { name: "Buka keranjang, 1 baris" })).toBeVisible();
});

test("filter riwayat bertahan saat kembali dari sesi", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app/pos/riwayat?status=completed");
  await expect(page).toHaveURL(/status=completed/);
  await expect(page.getByRole("link", { name: "Selesai", exact: true })).toHaveClass(
    /bg-foreground/,
  );

  await page.getByRole("link", { name: "Sesi", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/pos\/sesi$/);
  await page.goBack();

  await expect(page).toHaveURL(/\/app\/pos\/riwayat\?status=completed/);
  await expect(page.getByRole("link", { name: "Selesai", exact: true })).toHaveClass(
    /bg-foreground/,
  );
});

test("back perangkat menutup dialog pembayaran dan terminal tetap hidup", async ({ page }) => {
  await page.goto("/app/pos");
  const search = page.getByLabel("Cari produk atau scan barcode");
  await search.fill("Aqua Air Mineral 600ml");
  await page.getByRole("button", { name: /Aqua Air Mineral 600ml/ }).first().click();
  await page.getByRole("button", { name: /^Bayar Rp/ }).first().click();
  const dialog = page.getByRole("dialog", { name: "Pembayaran" });
  await expect(dialog).toBeVisible();

  await page.goBack();

  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\/app\/pos$/);
  await expect(search).toBeFocused();
});
