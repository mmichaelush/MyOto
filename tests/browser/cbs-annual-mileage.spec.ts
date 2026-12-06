import { expect, test } from '@playwright/test';

test.use({ javaScriptEnabled: false, viewport: { width: 320, height: 760 } });

test('shows sourced annual mileage tables in RTL at 320px without JavaScript', async ({
  page,
}) => {
  await page.goto('/MyOto/fleet/');
  await expect(page.locator('a[href="/MyOto/fleet/annual/"]')).toHaveCount(1);
  await expect(page.locator('a[href="/MyOto/fleet/composition/"]')).toHaveCount(
    1,
  );
  const link = page.getByRole('link', {
    name: 'נסועה שנתית בישראל לפי סוג רכב',
  });
  await expect(link).toHaveAttribute('href', '/MyOto/fleet/mileage/');
  await link.click();

  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'נסועה שנתית בישראל לפי סוג רכב',
  );
  await expect(
    page.getByText('מספר כלי הרכב לחישוב הממוצע', { exact: false }),
  ).toContainText('ימי הרישיון בתוקף');
  await expect(
    page.getByRole('link', { name: /לוחות ב׳ וג׳/ }),
  ).toHaveAttribute('href', /27_26_330b\.pdf#page=5$/);

  const totals = page.getByRole('table', { name: 'סך הנסועה (מיליוני ק״מ)' });
  const averages = page.getByRole('table', {
    name: 'נסועה ממוצעת לרכב (אלפי ק״מ)',
  });
  await expect(totals.locator('tbody tr')).toHaveCount(8);
  await expect(
    averages.getByRole('columnheader', { name: '2025', exact: true }),
  ).toBeVisible();
  const overall = totals.getByRole('row').filter({ hasText: 'כלל כלי הרכב' });
  await expect(overall.getByRole('cell').nth(2)).toHaveText('69,314');
  await expect(overall.getByRole('cell').nth(3)).toHaveText('+2.6%');
  const privateCars = averages.getByRole('row').filter({ hasText: 'רכב פרטי' });
  await expect(privateCars.getByRole('cell').nth(1)).toHaveText('14.7');
  await expect(privateCars.getByRole('cell').nth(2)).toHaveText('14.7');
  await expect(privateCars.getByRole('cell').nth(3)).toHaveText('-0.6%');
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
});
