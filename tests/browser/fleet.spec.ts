import { expect, test } from '@playwright/test';

test('filters published fleet data, restores the URL, and exports CSV', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/MyOto/fleet/?make=toyota&year=2021&group=make');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  const source = page.getByRole('link', { name: 'מאגר כמויות לפי דגם ושנתון' });
  await expect(source).toBeVisible();
  const table = page.getByRole('table');
  await expect(table.getByRole('link', { name: 'טויוטה' })).toBeVisible();
  await expect(table.locator('tbody tr')).toHaveCount(1);
  await expect(table.getByRole('link', { name: 'טויוטה' })).toHaveAttribute(
    'href',
    '/MyOto/models/?make=toyota&year=2021',
  );
  await page.getByLabel('סוג דגם').selectOption('P');
  await page.getByRole('button', { name: 'הצגת נתונים' }).click();
  await expect(page).toHaveURL(/type=P/);
  const row = table.locator('tbody tr').first();
  await expect(row.getByRole('cell')).toHaveCount(4);
  const [active, inactive, , denominator] = await row
    .getByRole('cell')
    .allTextContents();
  const digits = (text: string) => Number(text.replace(/\D/g, ''));
  expect(digits(denominator)).toBe(digits(active) + digits(inactive));
  await expect(page.locator('#fleet-range')).toContainText(denominator);
  const exportLink = page.getByRole('link', { name: 'הורדת הטבלה כ־CSV' });
  const csv = await exportLink.evaluate(async (element: HTMLAnchorElement) => {
    const response = await fetch(element.href);
    return response.text();
  });
  const file = page.waitForEvent('download');
  await exportLink.click();
  expect((await file).suggestedFilename()).toBe('myoto-fleet.csv');
  const [header, csvRow] = csv.split('\r\n');
  expect(header).toContain(
    '"סך הכל במקור (מכנה)","מקור","גרסת מקור","צילום מצב"',
  );
  expect(csvRow).toContain(
    `,${digits(denominator)},"${await source.getAttribute('href')}",`,
  );
  expect(csvRow).toContain('היקף כלי הרכב מחוץ למקור אינו ידוע');
  const metrics = page.getByRole('region', {
    name: 'גיל הצי הפעיל ונתח היצרנים',
  });
  await expect(metrics.locator('#fleet-age-coverage')).toHaveText(
    `${active} מתוך ${active} פעילים`,
  );
  await expect(metrics.locator('#fleet-make-coverage')).toHaveText(
    `${active} מתוך ${active} פעילים עם יצרן ידוע`,
  );
  const make = metrics.locator('#fleet-make-shares li');
  await expect(make).toHaveCount(1);
  await expect(make).toContainText('טויוטה');
  await expect(make.locator('data').nth(0)).toHaveAttribute(
    'value',
    String(digits(active)),
  );
  await expect(make.locator('data').nth(1)).toHaveAttribute('value', '1');
  const snapshotYear = Number(
    await page.locator('#fleet-filters').getAttribute('data-snapshot-year'),
  );
  await expect(metrics.locator('#fleet-age-mean')).toHaveText(
    String(snapshotYear - 2021),
  );
  await expect(metrics.locator('#fleet-age-median')).toHaveText(
    String(snapshotYear - 2021),
  );

  const metricsCsv = await metrics
    .getByRole('link', { name: 'הורדת מדדי הצי הפעיל כ־CSV' })
    .evaluate(async (link: HTMLAnchorElement) =>
      (await fetch(link.href)).text(),
    );
  expect(metricsCsv).toContain(
    `"נתח יצרן","טויוטה",${digits(active)},100,${digits(active)},${digits(active)},0,"טויוטה","2021","P"`,
  );
  expect(metricsCsv).toContain(
    `"גיל ממוצע","",${snapshotYear - 2021},"",${digits(active)},${digits(active)},0`,
  );
  await page.goBack();
  await expect(page.getByLabel('סוג דגם')).toHaveValue('');
  await expect(table.getByRole('link', { name: 'טויוטה' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
});

test('serves the snapshot and denominator as static HTML without scripts', async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({
    javaScriptEnabled: false,
    baseURL,
  });
  try {
    const page = await context.newPage();
    await page.goto('/MyOto/fleet/');
    await expect(
      page.getByText('אוכלוסייה וכיסוי', { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('columnheader', { name: 'סך הכל במקור (מכנה)' }),
    ).toBeVisible();
    await expect(page.locator('.fleet-provenance time')).toHaveCount(2);
    await expect(
      page.getByRole('heading', { name: 'גיל הצי הפעיל ונתח היצרנים' }),
    ).toBeVisible();
    await expect(page.locator('#fleet-make-shares li')).toHaveCount(10);
    await expect(
      page.getByRole('link', { name: '2021', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'הצגת נתונים' }),
    ).toBeHidden();
  } finally {
    await context.close();
  }
});
