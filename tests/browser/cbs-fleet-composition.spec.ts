import { expect, test, type Page } from '@playwright/test';

test('serves a keyboard-friendly RTL composition view without JS', async ({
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
      .getByRole('link', { name: 'הרכב הצי לפי ארץ ייצור ובעלות' })
      .click();
    await expect(page).toHaveURL(/fleet\/composition\/$/);
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(
      page.getByRole('region', { name: 'ארץ ייצור במצבת כלי הרכב: 2025' }),
    ).toContainText('20.5%');
    const comparison = page.getByRole('region', {
      name: 'השוואת שיעורי הבעלות ב־2025',
    });
    await expect(comparison.getByRole('row', { name: /פרטית/ })).toContainText(
      '-32.7',
    );
    await expect(comparison.getByRole('row', { name: /החכר/ })).toContainText(
      '+22.3',
    );
    const country = page.locator('[data-composition-panel="country"]');
    await country.locator('summary', { hasText: '2021' }).focus();
    await page.keyboard.press('Space');
    await expect(
      page.getByRole('region', { name: 'ארץ ייצור במצבת כלי הרכב: 2021' }),
    ).toContainText('23.4%');
    await expect(country.getByRole('button')).toHaveCount(0);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(320);
  } finally {
    await context.close();
  }
});

test('exports each published percentage with its own original denominator and no inferred count', async ({
  page,
}) => {
  await page.goto('/MyOto/fleet/composition/');
  const country = await csv(page, 'country');
  const ownership = await csv(page, 'ownership');
  expect(country.split(/\r?\n/)).toHaveLength(56);
  expect(ownership.split(/\r?\n/)).toHaveLength(9);
  expect(country).toContain('"סין",6.2,1,4348275');
  expect(country).toContain('"סין",0.8,1,3840104');
  expect(country).toContain('"אחר ולא ידוע",20,1,4348275');
  expect(ownership).toContain('"פרטית",88.7,1,3789429');
  expect(ownership).toContain('"פרטית",56,1,276404');
  expect(ownership).toContain('27_26_126b.pdf#page=9');
  expect(ownership).toContain('Enduser-license.aspx');
  expect(ownership.split(/\r?\n/, 1)[0]).not.toMatch(
    /vehicle_count|estimated_count/,
  );
});

async function csv(page: Page, panel: string) {
  const event = page.waitForEvent('download');
  await page.locator(`[data-composition-panel="${panel}"] button`).click();
  const stream = await (await event).createReadStream();
  const decoder = new TextDecoder();
  let body = '';
  for await (const chunk of stream)
    body += decoder.decode(chunk, { stream: true });
  return body + decoder.decode();
}
