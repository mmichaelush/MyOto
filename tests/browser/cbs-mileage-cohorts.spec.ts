import { expect, test } from '@playwright/test';

test.use({ javaScriptEnabled: false });

test('compares identical mileage cohorts and keeps different cohorts separate', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto('/MyOto/fleet/mileage/');
  await page
    .getByRole('link', { name: 'נסועה שנתית לפי שנת עלייה לכביש, 2023–2024' })
    .click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'נסועה שנתית לפי שנת עלייה לכביש',
  );

  const cars = page.getByRole('region', {
    name: 'נסועה לפי קבוצת שנים, רכב פרטי',
    exact: true,
  });
  const older = cars.getByRole('row').filter({
    has: page.getByRole('rowheader', { name: '2016', exact: true }),
  });
  await expect(older.getByRole('cell')).toHaveText([
    'עלייה לכביש',
    '14.2',
    '13.7',
  ]);
  const new2023 = cars.getByRole('row').filter({
    has: page.getByRole('rowheader', { name: '2020–2023', exact: true }),
  });
  await expect(new2023.getByRole('cell')).toHaveText([
    'עלייה לכביש',
    '19.0',
    'הקבוצה אינה בלוח',
  ]);
  const new2024 = cars.getByRole('row').filter({
    has: page.getByRole('rowheader', { name: '2021–2024', exact: true }),
  });
  await expect(new2024.getByRole('cell').nth(1)).toHaveText('הקבוצה אינה בלוח');

  const taxi = page.locator('summary').filter({ hasText: /^מונית$/ });
  await taxi.focus();
  await taxi.press('Enter');
  const taxis = page.getByRole('region', {
    name: 'נסועה לפי קבוצת שנים, מונית',
    exact: true,
  });
  const missing = taxis.getByRole('row').filter({
    has: page.getByRole('rowheader', { name: '2011', exact: true }),
  });
  await expect(missing.getByRole('cell').last()).toHaveText(
    'לא ידוע או לא לפרסום',
  );
  await expect(
    page.getByRole('link', { name: /נסועה בשנת 2024, לוח 5/ }),
  ).toHaveAttribute('href', /h_print\.pdf#page=26$/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
});
