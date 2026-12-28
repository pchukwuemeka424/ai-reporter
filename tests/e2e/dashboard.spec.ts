import { expect, test } from "@playwright/test";

test("dashboard opens without a login screen", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page.locator('[data-slot="sidebar-header"] a[href="/dashboard"]')).toBeVisible();
  await expect(page.getByRole("link", { name: "Content Studio" })).toBeVisible();
  await expect(page.getByRole("heading", { name: /Good (morning|afternoon|evening)|Welcome/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "Clients" })).toHaveCount(0);
});

