import { expect, test } from '@playwright/test';

const widths = [320, 360, 390, 430, 768, 1024, 1280, 1440];

for (const path of ['/login', '/signup', '/forgot-password']) {
  test(`${path} fits common device widths without page-level horizontal scrolling`, async ({ page }) => {
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(path);
      await expect(page.locator('meta[name="viewport"]')).toHaveAttribute(
        'content',
        /width=device-width.*initial-scale=1/,
      );

      const dimensions = await page.evaluate(() => ({
        viewport: document.documentElement.clientWidth,
        document: document.documentElement.scrollWidth,
        body: document.body.scrollWidth,
      }));

      expect(
        dimensions.document,
        `${path} overflows at ${width}px: ${JSON.stringify(dimensions)}`,
      ).toBeLessThanOrEqual(dimensions.viewport + 1);
      expect(dimensions.body).toBeLessThanOrEqual(dimensions.viewport + 1);
    }
  });
}
