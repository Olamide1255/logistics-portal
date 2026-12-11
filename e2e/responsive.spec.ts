import { expect, test } from '@playwright/test';

const widths = [320, 360, 390, 430, 768, 1024, 1280, 1440, 1600];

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

const platformEmail = process.env.E2E_PLATFORM_ADMIN_EMAIL;
const platformPassword = process.env.E2E_PLATFORM_ADMIN_PASSWORD;
const tenantEmail = process.env.E2E_TENANT_EMAIL;
const tenantPassword = process.env.E2E_TENANT_PASSWORD;

async function signIn(page: import('@playwright/test').Page, email: string, password: string) {
  await page.goto('/login');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page).toHaveURL(/\/(?:platform|dashboard)(?:$|[/?#])/, { timeout: 15000 });
}

test('authenticated tenant workspace stays within mobile and tablet viewport widths', async ({ page }) => {
  test.skip(!tenantEmail || !tenantPassword, 'Dedicated staging tenant credentials are not configured.');
  await page.addInitScript(() => localStorage.setItem('logiflow-cookie-consent', 'rejected'));
  await signIn(page, tenantEmail!, tenantPassword!);
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/dashboard');
    await expect(page.locator('main')).toBeVisible();
    const dashboardDimensions = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      document: document.documentElement.scrollWidth,
      body: document.body.scrollWidth,
    }));
    expect(dashboardDimensions.document, `/dashboard overflows at ${width}px: ${JSON.stringify(dashboardDimensions)}`).toBeLessThanOrEqual(dashboardDimensions.viewport + 1);
    expect(dashboardDimensions.body).toBeLessThanOrEqual(dashboardDimensions.viewport + 1);
    await page.goto('/dashboard/shipments');
    await expect(page.getByRole('heading', { name: 'All Shipments' })).toBeVisible();
    const dimensions = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      document: document.documentElement.scrollWidth,
      body: document.body.scrollWidth,
    }));
    expect(dimensions.document, `/dashboard/shipments overflows at ${width}px: ${JSON.stringify(dimensions)}`).toBeLessThanOrEqual(dimensions.viewport + 1);
    expect(dimensions.body).toBeLessThanOrEqual(dimensions.viewport + 1);
    await page.goto('/dashboard/register');
    await expect(page.getByRole('heading', { name: 'Register New Shipment' })).toBeVisible();
    for (const field of ['#shipment-awb', '#shipment-client', '#shipment-origin', '#shipment-destination']) {
      const bounds = await page.locator(field).boundingBox();
      expect(bounds, `Shipment form field ${field} should be visible at ${width}px`).not.toBeNull();
      expect(bounds!.x).toBeGreaterThanOrEqual(0);
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width + 1);
    }
    await page.goto('/dashboard/shipments');
    const privacyTrigger = page.getByTestId('privacy-settings-trigger');
    if (await privacyTrigger.isVisible()) {
      const privacyBox = await privacyTrigger.boundingBox();
      const signOutBox = await page.getByRole('button', { name: /^sign out$/i }).boundingBox();
      expect(privacyBox).not.toBeNull();
      expect(signOutBox).not.toBeNull();
      const overlaps = privacyBox!.x < signOutBox!.x + signOutBox!.width
        && privacyBox!.x + privacyBox!.width > signOutBox!.x
        && privacyBox!.y < signOutBox!.y + signOutBox!.height
        && privacyBox!.y + privacyBox!.height > signOutBox!.y;
      expect(overlaps, 'Privacy settings must not cover the Sign out control').toBe(false);
    }
    if (width < 768) {
      const menu = page.getByRole('button', { name: 'Open navigation menu' });
      await expect(menu).toBeVisible();
      await menu.click();
      await expect(page.getByRole('navigation', { name: 'Workspace navigation' })).toBeVisible();
      await page.getByRole('button', { name: 'Close navigation menu' }).click();
    }
  }
});

test('authenticated platform console stays within mobile and tablet viewport widths', async ({ page }) => {
  test.skip(!platformEmail || !platformPassword, 'Dedicated staging Platform Admin credentials are not configured.');
  await signIn(page, platformEmail!, platformPassword!);
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/platform');
    await expect(page.getByRole('heading', { name: 'SaaS Dashboard' })).toBeVisible();
    await expect(page.locator('#onboard-company')).toBeVisible();
    await expect(page.locator('#tenant-companies')).toBeVisible();
    await expect(page.locator('#tenant-companies table')).toBeVisible();
    const onboardBounds = await page.locator('#onboard-company').boundingBox();
    expect(onboardBounds, 'Company onboarding form should be rendered').not.toBeNull();
    expect(onboardBounds!.width).toBeGreaterThan(0);
    const dimensions = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      document: document.documentElement.scrollWidth,
      body: document.body.scrollWidth,
    }));
    expect(dimensions.document, `/platform overflows at ${width}px: ${JSON.stringify(dimensions)}`).toBeLessThanOrEqual(dimensions.viewport + 1);
    expect(dimensions.body).toBeLessThanOrEqual(dimensions.viewport + 1);
    const companyTableViewport = page.locator('#tenant-companies .overflow-x-auto');
    await expect(companyTableViewport).toBeVisible();
    const tableMetrics = await companyTableViewport.evaluate((element) => ({ client: element.clientWidth, scroll: element.scrollWidth }));
    expect(tableMetrics.client).toBeGreaterThan(0);
    // Dense tenant data may scroll inside its own table viewport, never the page.
    expect(tableMetrics.scroll).toBeGreaterThanOrEqual(tableMetrics.client);
    for (const field of ['#company-name', '#admin-email']) {
      const bounds = await page.locator(field).boundingBox();
      expect(bounds, `Onboarding field ${field} should be visible at ${width}px`).not.toBeNull();
      expect(bounds!.x).toBeGreaterThanOrEqual(0);
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width + 1);
    }
    if (width < 1024) {
      const menu = page.getByRole('button', { name: 'Open navigation' });
      await expect(menu).toBeVisible();
      await menu.click();
      await expect(page.getByRole('navigation')).toBeVisible();
      await page.getByRole('button', { name: 'Close navigation' }).click();
    }
  }
});
