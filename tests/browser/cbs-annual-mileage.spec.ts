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

test('hub and mileage link both ways and publish source rates in a no-JS CSV', async ({
  page,
}) => {
  await page.goto('/MyOto/statistics/');
  await page
    .getByRole('link', { name: 'נסועה שנתית בישראל לפי סוג רכב' })
    .click();
  await expect(page).toHaveURL(/\/MyOto\/fleet\/mileage\/$/);
  const csv = page.getByRole('link', { name: 'הורדת נתוני הנסועה כ־CSV' });
  await expect(csv).toHaveAttribute('download', '');
  const href = await csv.getAttribute('href');
  if (!href) throw new Error('Missing CSV link');
  const response = await page.request.get(href);
  expect(response.ok()).toBe(true);
  const lines = (await response.text()).trim().split(/\r?\n/);
  expect(lines).toHaveLength(25);
  expect(lines[0]).toContain('average_thousand_km_per_vehicle_rounded');
  expect(lines[0]).toContain('published_average_change_percent_2025_vs_2024');
  expect(lines[0]).toContain('total_million_km_rounded');
  expect(lines.find((line) => line.includes('"רכב פרטי",2024,'))).toContain(
    '"רכב פרטי",2024,54216,14.7,"","",',
  );
  expect(lines.find((line) => line.includes('"רכב פרטי",2025,'))).toContain(
    '"רכב פרטי",2025,55776,14.7,2.9,-0.6,',
  );
  expect(lines[1]).toContain('27_26_330b.pdf#page=5');
  expect(lines[1]).toContain('27_26_330b.pdf#page=1');
  await page.getByRole('link', { name: 'מרכז סטטיסטיקות הרכב בישראל' }).click();
  await expect(page).toHaveURL(/\/MyOto\/statistics\/$/);
});

test('annual mileage shares use the published annual national denominator', async ({
  page,
}) => {
  await page.goto('/MyOto/fleet/mileage/');
  const shares = page.getByRole('table', {
    name: 'נתח מסך הנסועה בישראל לפי סוג רכב',
  });
  await expect(shares.locator('tbody tr')).toHaveCount(7);
  await expect(page.getByText(/ולא סכום הקטגוריות/)).toContainText(
    'סכומם לא בהכרח שווה ל־100%',
  );
  const csv = await page.request.get('/MyOto/fleet/mileage/annual-mileage.csv');
  expect(csv.ok()).toBe(true);
  const rows = (await csv.text())
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.match(/^"([^"]+)",(\d{4}),(\d+),/));
  const totals = rows.filter((row) => row?.[1] === 'כלל כלי הרכב');
  expect(totals.map((row) => Number(row?.[3]))).toEqual([65945, 67538, 69314]);

  for (const total of totals) {
    if (!total) throw new Error('Missing national total');
    const year = total[2];
    const column = Number(year) - 2023;
    for (const row of rows) {
      if (!row || row[1] === 'כלל כלי הרכב' || row[2] !== year) continue;
      const type = shares.getByRole('row').filter({
        has: page.getByRole('rowheader', { name: row[1], exact: true }),
      });
      const percentage = ((Number(row[3]) / Number(total[3])) * 100).toFixed(1);
      await expect(type.getByRole('cell').nth(column)).toHaveText(
        percentage + '%',
      );
    }
  }
  await expect(
    shares
      .getByRole('row', { name: /רכב פרטי/ })
      .getByRole('cell')
      .nth(2),
  ).toHaveText('80.5%');
  await expect(
    shares.getByRole('row', { name: /משאית/ }).getByRole('cell').nth(2),
  ).toHaveText('12.3%');
});
