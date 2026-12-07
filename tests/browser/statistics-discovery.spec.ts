import { expect, test } from '@playwright/test';

test.use({ javaScriptEnabled: false, viewport: { width: 320, height: 800 } });

test('the statistics directory can be discovered and navigated at 320px without JS', async ({
  page,
}) => {
  await page.goto('/MyOto/source-coverage/');
  await page.getByRole('link', { name: 'מרכז סטטיסטיקות הרכב בישראל' }).click();
  await expect(page).toHaveURL(/\/MyOto\/statistics\/$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'מרכז סטטיסטיקות הרכב בישראל',
  );
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  const groups = page.getByRole('navigation', {
    name: 'נושאים במרכז הסטטיסטיקה',
  });
  await expect(groups.getByRole('link')).toHaveCount(3);
  await groups.getByRole('link', { name: 'רישומים ויבוא' }).press('Enter');
  await expect(page).toHaveURL(/#flows$/);
  const links = await page
    .locator('main a[href^="/MyOto/"]')
    .evaluateAll((anchors) =>
      anchors.map((link) => (link as HTMLAnchorElement).href),
    );
  expect(links.map((url) => new URL(url).pathname).sort()).toEqual(
    [
      '/MyOto/source-coverage/',
      '/MyOto/fleet/',
      '/MyOto/fleet/composition/',
      '/MyOto/fleet/mileage/',
      '/MyOto/models/',
      '/MyOto/fleet/specification-coverage/',
      '/MyOto/registrations/',
      '/MyOto/vehicle-catalogs/personalImport/',
      '/MyOto/electric/',
      '/MyOto/vehicle-catalogs/heavy/',
    ].sort(),
  );
  for (const url of links) {
    expect((await page.request.get(url)).status(), url).toBe(200);
  }
  await page.getByRole('link', { name: 'רישומים ומגמות' }).click();
  await expect(page).toHaveURL(/\/MyOto\/registrations\/$/);
});

test('opens the separate CBS private-fleet populations from the statistics hub without scripts', async ({
  page,
}) => {
  await page.goto('/MyOto/statistics/');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');

  const fleet = page.getByRole('region', { name: 'הצי בישראל', exact: true });
  await expect(fleet.getByText(/מצבת סוף שנה.*מוצגים בנפרד/)).toBeVisible();
  const composition = fleet.getByRole('link', {
    name: 'הרכב הצי לפי ארץ ייצור ובעלות',
    exact: true,
  });
  await composition.click();
  await expect(page).toHaveURL(/\/MyOto\/fleet\/composition\/$/);
  await expect(
    page.getByRole('heading', {
      level: 1,
      name: 'הרכב הצי לפי ארץ ייצור ובעלות',
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByText(/לכל אחת מכנה משלה/)).toBeVisible();
});
