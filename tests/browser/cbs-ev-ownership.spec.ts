import { expect, test } from '@playwright/test';
const route = '/MyOto/fleet/ownership/';
test('shows the ownership table on a 320px RTL page without JavaScript', async ({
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
      .getByRole('link', { name: 'סוגי בעלות ברכב פרטי חדש וחשמלי, 2025' })
      .click();
    await expect(page).toHaveURL(route);
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    const table = page.getByRole('region', {
      name: 'סוגי בעלות בכלי רכב פרטיים חדשים',
    });
    await expect(table.getByRole('row', { name: /^בעלות פרטית/ })).toHaveText(
      /56\.0%.*72\.8%/s,
    );
    await expect(
      table.getByRole('columnheader', { name: /חשמליים/ }),
    ).toContainText('50,904');
    await expect(
      page.getByRole('button', { name: 'הורדת פילוח בעלות כ־CSV' }),
    ).toHaveCount(0);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(320);
  } finally {
    await context.close();
  }
});
test('exports the same rounded shares, with the correct separate denominators', async ({
  page,
}) => {
  await page.goto(route);
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'הורדת פילוח בעלות כ־CSV' }).click();
  const stream = await (await pending).createReadStream();
  const decoder = new TextDecoder();
  let csv = '';
  for await (const bytes of stream)
    csv += decoder.decode(bytes, { stream: true });
  csv += decoder.decode();
  expect(csv.split(/\r?\n/)).toHaveLength(9);
  expect(csv).toContain('276404,"בעלות פרטית","56.0",154667,');
  expect(csv).toContain('50904,"בעלות פרטית","72.8",37044,');
  expect(csv).toContain('126/2026, עמוד 9, תרשימים 6–7');
  expect(csv).toContain('/1998/t20.xlsx');
  expect(csv).toContain('t20!B19');
  expect(csv).toContain('t20!B28');
});
