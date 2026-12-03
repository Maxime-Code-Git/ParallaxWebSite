import { test, expect } from "@playwright/test";
import fs from "node:fs";
import type { PortfolioContent } from "@parallax/shared";

test("monthly packages, bilingual navigation, editable prices and project contact reference", async ({ page }) => {
  await page.goto("/fr");
  await page.getByRole("link", { name: "Découvrir nos offres mensuelles" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Création de contenu mensuelle" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 3, name: "Essentiel" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 3, name: "Pilotage" })).toBeVisible();
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /\/fr\/creation-contenu-mensuelle$/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole("link", { name: "English version" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Monthly content creation" })).toBeVisible();
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /\/en\/monthly-content-creation$/);
  await page.getByRole("link", { name: "Let's discuss your project" }).first().click();
  await expect(page).toHaveURL(/\/en\/contact$/);

  await page.goto("/fr/projets");
  const file = process.env.PORTFOLIO_CONTENT_PATH!;
  const original = fs.readFileSync(file, "utf8");
  try {
    const portfolio = JSON.parse(original) as PortfolioContent;
    const project = portfolio.projects[0];
    const coverId = "12345678-abcd-4321-abcd-123456789012";
    project.title = { fr: "Portrait test", en: "Test portrait" };
    project.status = "published";
    project.coverImageId = coverId;
    portfolio.media[coverId] = { imageId: coverId, ownerType: "project", ownerId: project.id, mediaSlot: "cover", originalWidth: 1200, originalHeight: 800, originalFormat: "webp", variants: [{ name: "640p", width: 640, height: 427, webpSize: 1000, avifSize: 800 }], createdAt: 1000 };
    fs.writeFileSync(file, JSON.stringify(portfolio));
    const category = portfolio.categories.find(item => item.id === project.category)!;
    await page.goto(`/fr/projets/${category.slugFr}/${project.slugFr}`);
    await page.getByRole("link", { name: "Parlons de votre projet" }).click();
    await expect(page).toHaveURL(`/fr/contact?project=${project.id}`);
    const message = page.locator('textarea[name="message"]');
    await expect(message).toHaveValue(/Portrait test/);
    await page.getByRole("link", { name: "English version" }).click();
    await expect(message).toHaveValue(/Test portrait/);
    await message.fill("My own project description");
    await expect(message).toHaveValue("My own project description");
  } finally { fs.writeFileSync(file, original); }

  await page.goto("/admin");
  await page.getByLabel("Mot de passe administrateur").fill(process.env.E2E_ADMIN_PASSWORD!);
  await page.getByRole("button", { name: "Se connecter" }).click();
  await page.getByRole("link", { name: /Offres mensuelles/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Offres mensuelles" })).toBeVisible();
  await page.locator("summary").filter({ hasText: /^Essentiel/ }).click();
  const price = page.locator('input[name="production.0.price"]');
  const oldPrice = await price.inputValue();
  await price.fill("525");
  await page.getByRole("button", { name: "Enregistrer les offres" }).click();
  await expect(page.getByText("Offres enregistrées.", { exact: true })).toBeVisible();
  await page.goto("/fr/creation-contenu-mensuelle");
  await expect(page.getByRole("article").filter({ has: page.getByRole("heading", { name: "Essentiel" }) })).toContainText("525");
  await page.goto("/admin/monthly-content");
  await page.locator("summary").filter({ hasText: /^Essentiel/ }).click();
  await price.fill(oldPrice);
  await page.getByRole("button", { name: "Enregistrer les offres" }).click();
  await expect(page.getByText("Offres enregistrées.", { exact: true })).toBeVisible();
});
