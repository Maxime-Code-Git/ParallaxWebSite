import { expect, test } from "@playwright/test";

test("mobile header separates languages and keeps client access fully visible", async ({ page }) => {
  for (const width of [320, 375, 390, 430, 768]) {
    await page.setViewportSize({ width, height: 844 });
    for (const lang of ["fr", "en"] as const) {
      await page.goto(`/${lang}`);
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      const header = page.getByRole("banner");
      const brand = header.getByRole("link", { name: /Parallax/ });
      const language = header.getByRole("link", { name: "Version française" });
      const access = header.getByRole("link", { name: /^(Espace client|Client area)$/i });
      const menu = header.getByRole("button", { name: "Ouvrir le menu" });
      await expect(access).toBeVisible();
      const [a, b, c, d, h] = await Promise.all([
        brand.boundingBox(), language.boundingBox(), access.boundingBox(), menu.boundingBox(), header.boundingBox(),
      ]);
      expect(a && b && c && d && h, `header bounds at ${width}px, ${lang}`).toBeTruthy();
      if (!a || !b || !c || !d || !h) throw new Error("Missing header controls");
      expect(b.x - (a.x + a.width)).toBeGreaterThanOrEqual(10);
      expect(c.y - h.y).toBeGreaterThanOrEqual(6);
      expect(h.y + h.height - (c.y + c.height)).toBeGreaterThanOrEqual(6);
      expect(d.x + d.width).toBeLessThanOrEqual(width);
      expect(await access.locator("span").evaluate(el => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return range.getClientRects().length;
      })).toBe(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await expect(page.getByText("Photo, Film & Content", { exact: true })).toBeVisible();
      const studio = page.getByText(lang === "fr" ? "Studio photo et vidéo à Bruxelles." : "Photo and video studio in Brussels.", { exact: true });
      await expect(studio).toBeVisible();
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/fr");
  await page.getByRole("button", { name: "Ouvrir le menu" }).click();
  await expect(page.getByRole("button", { name: "Fermer le menu" })).toHaveAttribute("aria-expanded", "true");
  await page.getByRole("button", { name: "Fermer le menu" }).click();
  await page.getByRole("banner").getByRole("link", { name: "Espace client" }).click();
  await expect(page).toHaveURL(/\/fr\/espace-client$/);
});
