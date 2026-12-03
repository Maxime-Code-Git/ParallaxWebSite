import { test, expect } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";

function totalViews() {
  try {
    const db = new DatabaseSync(process.env.GALLERY_DB_PATH!, { readOnly: true });
    try {
      return (db.prepare("SELECT COALESCE(SUM(views), 0) AS total FROM public_page_views").get() as { total: number }).total;
    } finally { db.close(); }
  } catch { return 0; }
}

test("counts visible navigation once and honors the independent browser exclusion", async ({ page }) => {
  const start = totalViews();
  await page.request.get("/fr", { headers: { Purpose: "prefetch" } });
  expect(totalViews()).toBe(start);
  await page.goto("/fr");
  await expect.poll(totalViews).toBe(start + 1);
  const menu = page.getByRole("button", { name: "Ouvrir le menu" });
  if (await menu.isVisible()) await menu.click();
  await page.locator('a[href="/fr/projets"]:visible').first().click();
  await expect(page).toHaveURL(/\/fr\/projets\/?$/);
  await expect.poll(totalViews).toBe(start + 2);

  await page.goto("/admin");
  await page.getByLabel("Mot de passe administrateur").fill(process.env.E2E_ADMIN_PASSWORD!);
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page).toHaveURL(/\/admin\/dashboard$/);
  await page.getByRole("button", { name: /Exclure ce navigateur/ }).click();
  await expect(page.getByText("Exclusion active", { exact: true })).toBeVisible();

  await page.getByRole("link", { name: /Statistiques du site/ }).click();
  await expect(page.getByRole("heading", { name: "Statistiques du site" })).toBeVisible();
  await page.getByRole("link", { name: "7 jours" }).click();
  await expect(page.getByRole("link", { name: "7 jours" })).toHaveAttribute("aria-current", "page");
  await page.getByRole("link", { name: /Tableau de bord/ }).click();
  await expect(page).toHaveURL(/\/admin\/dashboard$/);
  await expect(page.getByText("Exclusion active", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Se deconnecter" }).click();
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByLabel("Mot de passe administrateur")).toBeVisible();

  const recorded = page.waitForResponse(response => response.url().endsWith("/api/statistics/view"));
  await page.goto("/fr");
  expect((await recorded).status()).toBe(204);
  expect(totalViews()).toBe(start + 2);
});
