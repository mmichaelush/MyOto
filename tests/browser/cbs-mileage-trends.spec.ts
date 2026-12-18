import { expect, test } from '@playwright/test';

test.use({ javaScriptEnabled: false });

test('compares the annual mileage series from both official editions', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 760 });
  await page.goto('/MyOto/fleet/mileage/');
  await page
    .getByRole('link', { name: 'מגמות נסועה בישראל, 2017–2025' })
    .click();
  const national = page.getByRole('region', {
    name: 'מגמת נסועה, כלל כלי הרכב',
  });
  await expect(national.getByRole('row')).toHaveCount(10);
  await expect(
    national
      .getByRole('row')
      .filter({ has: page.getByRole('rowheader', { name: '2017' }) })
      .getByRole('cell'),
  ).toHaveText(['59,602', '17.7']);
  await expect(
    national
      .getByRole('row')
      .filter({ has: page.getByRole('rowheader', { name: '2025' }) })
      .getByRole('cell'),
  ).toHaveText(['69,314', '15.9']);
  const taxiDisclosure = page.locator('summary').filter({ hasText: /^מונית$/ });
  await taxiDisclosure.focus();
  await taxiDisclosure.press('Enter');
  await expect(
    page.getByRole('region', { name: 'מגמת נסועה, מונית' }).getByRole('row'),
  ).toHaveCount(10);
  await expect(
    page.getByRole('link', { name: /לוח 1, עמ׳ 21/ }),
  ).toHaveAttribute('href', /h_print\.pdf#page=21$/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
});
