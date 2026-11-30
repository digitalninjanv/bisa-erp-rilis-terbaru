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
