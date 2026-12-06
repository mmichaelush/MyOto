import { expect, test, type Page } from '@playwright/test';

const route = '/MyOto/fleet/annual/';

test('opens static year-end figures from fleet, with usable 320-pixel RTL disclosures without JS', async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({
    baseURL,
    javaScriptEnabled: false,
    viewport: { width: 320, height: 800 },
  });
  try {
    const page = await context.newPage();
    await page.goto('/MyOto/fleet/');
    await page
      .getByRole('link', { name: 'מצבת הלמ״ס לפי סוג רכב והנעה, סוף 2025' })
      .click();
    await expect(page).toHaveURL(new RegExp(route + '$'));
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'מצבת כלי הרכב לפי סוג והנעה',
    );
    await expect(
      page.getByRole('region', { name: 'סוגי הנעה: כל סוגי הרכב' }),
    ).toContainText('216,265');
    await expect(
      page.getByRole('button', { name: 'הורדת הפילוח הנבחר כ־CSV' }),
    ).toHaveCount(0);
    const summary = page.locator('[data-annual-type=bus] summary');
    await summary.focus();
    await page.keyboard.press('Space');
    await expect(
      page.getByRole('region', { name: 'סוגי הנעה: אוטובוס', exact: true }),
    ).toContainText('2,842');
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(320);
  } finally {
    await context.close();
  }
});

test('selected fleet count export matches visible columns and omits unpublished counts', async ({
  page,
}) => {
  await page.goto(route);
  const selector = page.getByRole('combobox', { name: 'סוג רכב' });
  await selector.selectOption('bus');
  const region = page.getByRole('region', {
    name: 'סוגי הנעה: אוטובוס',
    exact: true,
  });
  await expect(region).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'סוגי הנעה: כל סוגי הרכב' }),
  ).toHaveCount(0);
  await expect(region.getByRole('row', { name: /חשמלי/ })).toContainText(
    '2,842',
  );
  const stock = await download(page, 'הורדת הפילוח הנבחר כ־CSV');
  expect(stock.split(/\r?\n/)).toHaveLength(6);
  expect(stock).toContain('2025,"אוטובוס","חשמלי",2842,10.95,25962,25962,0');
  expect(stock).toContain('2025,"אוטובוס","בנזין","","",25962');
  expect(stock).toContain('"126/2026","2026-04-29","2026-12-06"');
  expect(stock).not.toContain('"כל סוגי הרכב"');
  const trend = await download(page, 'הורדת נתוני המגמה כ־CSV');
  expect(trend.split(/\r?\n/)).toHaveLength(16);
  expect(trend).toContain(
    '2025,"כל סוגי הרכב","היברידי נטען (פלאג־אין)",99857,2.3,4348275',
  );
  expect(trend).toContain('2021,"כל סוגי הרכב","חשמלי",16251,0.42,3840104');
  expect(trend).toContain(
    'https://www.cbs.gov.il/en/Pages/Enduser-license.aspx',
  );
});

async function download(page: Page, name: string) {
  const event = page.waitForEvent('download');
  await page.getByRole('button', { name }).click();
  const stream = await (await event).createReadStream();
  const decoder = new TextDecoder();
  let content = '';
  for await (const bytes of stream)
    content += decoder.decode(bytes, { stream: true });
  return content + decoder.decode();
}
