import { test, expect } from "@playwright/test";
import { specialtyPaths } from "../app/lib/specialty-content";

test("specialty SEO pages, bilingual links and editable content", async ({ page }) => {
  const base = process.env.PUBLIC_SITE_URL!;
  const titles = new Set<string>();
  const descriptions = new Set<string>();
  for (const paths of Object.values(specialtyPaths)) {
    for (const lang of ["fr","en"] as const) {
      const response = await page.request.get(paths[lang]);
      expect(response.status()).toBe(200);
      const html = await response.text();
      expect(html).toContain(`href="${base}${paths[lang]}"`);
      expect(html).toContain(`hrefLang="fr"`);
      expect(html).toContain(`hrefLang="en"`);
      expect(html).toContain(`href="${base}${paths.fr}"`);
      expect(html).toContain(`href="${base}${paths.en}"`);
      expect(html).toContain("<h1");
      expect(html).not.toContain('content="noindex');
      const title = html.match(/<title>(.*?)<\/title>/)?.[1];
      const description = html.match(/<meta name="description" content="([^"]+)"/)?.[1];
      expect(title).toBeTruthy(); expect(description).toBeTruthy();
      titles.add(title!); descriptions.add(description!);
    }
  }
  expect(titles.size).toBe(16); expect(descriptions.size).toBe(16);
  for (const lang of ["fr","en"] as const) {
    const response = await page.request.get(`/${lang}`);
    expect(response.status()).toBe(200);
    const html = await response.text();
    expect(html).toContain("Photo, Film &amp; Content");
    expect(html).toContain(`<link rel="canonical" href="${base}/${lang}"`);
    expect(html).toMatch(new RegExp(`<a[^>]*href="${specialtyPaths.businesses[lang]}"`));
  }
  expect((await page.request.get("/fr/prestation-inexistante")).status()).toBe(404);
  await page.goto("/fr");
  await expect(page).toHaveTitle(/Photo, Film & Content/);
  await expect(page.getByText("Photo, Film & Content",{exact:true})).toBeVisible();
  await expect(page.getByRole("navigation",{name:"Prestations"}).getByRole("link")).toHaveCount(8);
  await page.locator('main a[href="/fr/entreprises"], section a[href="/fr/entreprises"]').first().click();
  await expect(page.getByRole("heading",{level:1})).toHaveText("Photo, vidéo et création de contenu pour entreprises");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole("link",{name:"English version"}).click();
  await expect(page).toHaveURL(/\/en\/businesses$/);
  await expect(page.getByRole("heading",{level:1})).toHaveText("Photography, film and content for businesses");
  await page.getByRole("link",{name:"Discuss your business project"}).first().click();
  await expect(page).toHaveURL(/\/en\/contact$/);
  await page.goto("/admin");
  await page.getByLabel("Mot de passe administrateur").fill(process.env.E2E_ADMIN_PASSWORD!);
  await page.getByRole("button",{name:"Se connecter"}).click();
  await page.getByRole("link",{name:/Services photo et vidéo/}).click();
  await page.getByRole("link",{name:/Photographie culinaire/}).click();
  const titleField=page.locator('input[name="title.fr"]');
  const old=await titleField.inputValue();
  const newTitle = "Photographie culinaire et création de contenu pour restaurants, artisans et marques de Belgique";
  await titleField.fill(newTitle);
  await page.getByRole("button",{name:"Enregistrer la prestation"}).click();
  await expect(page.getByText("Prestation enregistrée.")).toBeVisible();
  await page.goto("/fr/photographie-culinaire");
  await expect(page.getByRole("heading",{level:1})).toHaveText(newTitle);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.goto("/admin/services/food");
  await titleField.fill(old);
  await page.getByRole("button",{name:"Enregistrer la prestation"}).click();
  await expect(page.getByText("Prestation enregistrée.")).toBeVisible();
});
