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
      page.getByRole('link', { name: '2021', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'הצגת נתונים' }),
    ).toBeHidden();
  } finally {
    await context.close();
  }
});
