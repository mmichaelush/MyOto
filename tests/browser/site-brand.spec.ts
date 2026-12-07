import { expect, test } from '@playwright/test';

test.use({ javaScriptEnabled: false, viewport: { width: 320, height: 800 } });

test('keeps the brand name and exact decorative asset on the RTL no-JS page', async ({
  page,
}) => {
  const assets = new Set<string>();
  page.on('response', (response) => {
    if (response.ok()) assets.add(response.url());
  });
  const base = '/MyOto/';
  await page.goto(base);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  let logoURL: URL | undefined;
  for (const region of ['banner', 'contentinfo'] as const) {
    const brand = page
      .getByRole(region)
      .getByRole('link', { name: 'MyOto', exact: true });
    await expect(brand).toBeVisible();
    await expect(brand).toHaveAttribute('href', base);
    await expect(brand.locator('img')).toHaveCount(0);
    const mark = await brand.evaluate((element) => {
      const mark = getComputedStyle(element, '::before');
      return {
        url: mark.backgroundImage,
        length: mark.inlineSize,
        height: mark.blockSize,
      };
    });
    logoURL = new URL(mark.url.match(/^url\("(.+)"\)$/)?.[1] ?? '');
    expect(logoURL.origin).toBe(new URL(page.url()).origin);
    expect(logoURL.pathname).toMatch(/\/myoto(?:\.[a-z\d_-]+)?\.svg$/i);
    expect(assets.has(logoURL.href)).toBe(true);
    expect(parseFloat(mark.length)).toBeCloseTo(33.6, 1);
    expect(parseFloat(mark.height)).toBeCloseTo(33.6, 1);
  }
  const logo = await page.request.get(logoURL!.href);
  const favicon = await page.request.get(base + 'myoto.svg');
  expect(logo.ok()).toBe(true);
  expect(favicon.ok()).toBe(true);
  expect(await logo.body()).toEqual(await favicon.body());
  await page.keyboard.press('Tab');
  await expect(page.locator('a.skip')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(
    page.getByRole('banner').getByRole('link', { name: 'MyOto' }),
  ).toBeFocused();
  expect(await page.locator('html').evaluate((node) => node.scrollWidth)).toBe(
    320,
  );
  await page.emulateMedia({ forcedColors: 'active' });
  await expect(page.getByRole('link', { name: 'MyOto' }).first()).toBeVisible();
  await page.emulateMedia({ media: 'print', forcedColors: 'none' });
  await expect(page.getByRole('banner', { includeHidden: true })).toBeHidden();
  await expect(
    page.getByRole('contentinfo', { includeHidden: true }),
  ).toBeHidden();
});

test('does not add decorative brand chrome to the narrow embed', async ({
  page,
}) => {
  await page.goto('/MyOto/embed/');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('.site-header, .site-footer, .brand')).toHaveCount(
    0,
  );
  await expect(page.locator('main#main')).toBeVisible();
  expect(await page.locator('html').evaluate((node) => node.scrollWidth)).toBe(
    320,
  );
});
