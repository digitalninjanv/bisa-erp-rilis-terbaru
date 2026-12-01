import { expect, test } from "@playwright/test";

/**
 * Ergonomi harian: pintasan Ctrl+K menampilkan aksi yang paling sering
 * dipakai, dan form penerimaan mengingat gudang terakhir per pengguna.
 */
test.describe("Ergonomi harian", () => {
  test("Ctrl+K menampilkan aksi cepat dan membuka penerimaan", async ({ page }) => {
    await page.goto("/app");
    const trigger = page.getByRole("button", { name: /Cari apa saja/ });
    await expect(trigger).toBeVisible();
    const dialog = page.getByRole("dialog", { name: "Pencarian cepat" });
    // Klik pertama memastikan komponen sudah terhidrasi; sesudah itu
    // pintasan keyboard diuji tanpa bergantung pada waktu hidrasi.
    await trigger.click();
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await page.keyboard.press("Control+k");
    await expect(dialog).toBeVisible();
    await expect(page.getByText("Aksi cepat")).toBeVisible();
    await page.getByRole("button", { name: /Terima barang masuk/ }).click();
    await expect(page).toHaveURL(/\/app\/gudang\/penerimaan/);
  });

  test("gudang terakhir di form penerimaan dipulihkan setelah reload", async ({ page }) => {
    await page.goto("/app/gudang/penerimaan");
    const warehouse = page.getByRole("combobox", { name: /^Gudang tujuan/ });
    await expect(warehouse).toBeVisible();
    await warehouse.selectOption({ label: "Gudang Cadangan" });
    const selected = await warehouse.inputValue();
    await page.reload();
    await expect(page.getByRole("combobox", { name: /^Gudang tujuan/ })).toHaveValue(selected);
  });
});
