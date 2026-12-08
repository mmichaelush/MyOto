import { expect, test } from '@playwright/test';
import { coverageHeader } from '../../src/domain/catalog-specification-coverage';

test.use({ javaScriptEnabled: false, viewport: { width: 320, height: 800 } });

test('presents accessible tuple coverage and matching aggregate CSV without JavaScript', async ({
  page,
  request,
}) => {
  const path = '/MyOto/fleet/specification-coverage/';
  await page.goto('/MyOto/statistics/');
  await page.getByRole('link', { name: 'כיסוי מפרטי רכב' }).click();
  await expect(page).toHaveURL(path);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    'כיסוי מפרטי רכב',
  );
  await expect(
    page.getByText('אלה אינם מספרי רכבים', { exact: false }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
  await page.getByText('הצגת ספירות לפי רמת אבזור בטיחותי').click();
  await expect(page.getByRole('columnheader', { name: 'רמה 0' })).toBeVisible();

  const href = await page
    .getByRole('link', { name: 'הורדת פילוח הכיסוי כ־CSV' })
    .getAttribute('href');
  expect(href).toBe(path + 'counts.csv');
  const csv = await request.get(href!);
  expect(csv.ok()).toBe(true);
  const [header, ...rows] = (await csv.text())
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/);
  expect(header).toEqual(
    coverageHeader.map((field) => JSON.stringify(field)).join(','),
  );
  const totals = rows.map((row) => row.split(',').slice(2, 23).map(Number));
  const total = totals.reduce((sum, row) => sum + row[0], 0);
  const safety = totals.reduce((sum, row) => sum + row[1], 0);
  const transmission = totals.reduce((sum, row) => sum + row[12] + row[13], 0);
  expect(total).toBeGreaterThan(0);
  const meters = page.getByRole('meter');
  await expect(meters.first()).toHaveAttribute('max', String(total));
  await expect(meters.first()).toHaveAttribute('value', String(safety));
  await expect(meters.nth(1)).toHaveAttribute('value', String(transmission));
  for (const [index, name] of [
    [15, 'כיסוי סוג דלק'],
    [17, 'כיסוי טכנולוגיית הנעה'],
    [19, 'כיסוי תצורת הנעה'],
  ] as const) {
    const known = totals.reduce((sum, row) => sum + row[index], 0);
    const unknown = totals.reduce((sum, row) => sum + row[index + 1], 0);
    expect(known + unknown).toBe(total);
    await expect(page.getByRole('meter', { name })).toHaveAttribute(
      'value',
      String(known),
    );
  }
  await page.getByText('פילוח כיסוי דלק והנעה').click();
  await expect(
    page.getByRole('columnheader', { name: 'תצורת הנעה ידועה' }),
  ).toBeVisible();
});
