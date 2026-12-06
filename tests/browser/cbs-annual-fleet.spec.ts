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
    await page
      .getByRole('link', { name: 'לתוספות וגריעות מהמצבה, 2023–2025' })
      .click();
    const flow = page.getByRole('region', { name: 'תנועות שנתיות במצבת הרכב' });
    await expect(flow.locator('tbody tr')).toHaveCount(3);
    await expect(flow.getByRole('row', { name: /^2025/ })).toContainText(
      '419,447',
    );
    await expect(
      page.getByRole('list', { name: 'השוואת תוספות וגריעות לפי שנה' }),
    ).toContainText('291,582');
    await expect(
      page.getByRole('button', { name: 'הורדת תוספות וגריעות כ־CSV' }),
    ).toHaveCount(0);
    await expect(
      page.getByRole('region', { name: 'גיל ממוצע לפי סוג רכב' }),
    ).toContainText('11.6');
    await expect(
      page.getByRole('region', { name: 'כלי רכב ששינו בעלות לפי סוג' }),
    ).toContainText('702,156');
    await expect(
      page.getByRole('button', { name: 'הורדת גיל ממוצע כ־CSV' }),
    ).toHaveCount(0);
    const colors = page.getByRole('region', { name: 'התפלגות צבעי רכב פרטי' });
    await expect(colors.getByRole('row', { name: /^לבן/ })).toHaveText(
      /39\.4%.*46\.9%/s,
    );
    await expect(
      page.getByRole('button', { name: 'הורדת צבעי רכב כ־CSV' }),
    ).toHaveCount(0);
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

test('national annual movements export matches table and cites each distinct annual release', async ({
  page,
}) => {
  await page.goto(route);
  const section = page.locator('#annual-flow');
  const rows = await section
    .locator('[data-cbs-flow-row]')
    .evaluateAll((nodes) =>
      nodes.map((node) => {
        const d = (node as HTMLElement).dataset;
        return [
          d.year,
          d.opening,
          d.added,
          d.removed,
          d.net,
          d.closing,
          d.growth,
          d.edition,
          d.sourceUrl,
        ];
      }),
    );
  const csv = await download(page, 'הורדת תוספות וגריעות כ־CSV');
  const [header, ...records] = csv.split(/\r?\n/);
  expect(header).toContain(
    '"opening_stock","additions","removals","net_change","closing_stock","growth_percent_of_opening_stock"',
  );
  expect(records).toHaveLength(3);
  for (const [i, row] of rows.entries()) {
    const [year, opening, added, removed, net, closing, growth, edition, url] =
      row;
    expect(records[i]).toContain(
      `${year},${opening},${added},${removed},${net},${closing},${Number((100 * Number(growth)).toFixed(1))},`,
    );
    expect(records[i]).toContain(`"${edition}"`);
    expect(records[i]).toContain(`"${url}"`);
    expect(records[i]).toContain(
      'https://www.cbs.gov.il/he/publications/DocLib/2026/1998/t01.xlsx',
    );
    expect(records[i]).toContain(
      'https://www.cbs.gov.il/en/Pages/Enduser-license.aspx',
    );
  }
});

test('average age and distinct ownership changes render and export separately', async ({
  page,
}) => {
  await page.goto(route);
  const age = page.getByRole('region', { name: 'גיל ממוצע לפי סוג רכב' });
  const ownership = page.getByRole('region', {
    name: 'כלי רכב ששינו בעלות לפי סוג',
  });
  await expect(age.getByRole('row', { name: /כל סוגי הרכב/ })).toHaveText(
    /7\.7.*7\.8/s,
  );
  await expect(ownership.getByRole('row', { name: /כל סוגי הרכב/ })).toHaveText(
    /702,156.*4,348,275.*16\.1%/s,
  );
  const ages = await download(page, 'הורדת גיל ממוצע כ־CSV');
  expect(ages.split(/\r?\n/)).toHaveLength(19);
  expect(ages).toContain('2024,"כל סוגי הרכב",4220410,"7.7",');
  expect(ages).toContain('2025,"כל סוגי הרכב",4348275,"7.8",');
  expect(ages).toContain('/1998/t03.xlsx');
  const transfers = await download(page, 'הורדת כלי רכב ששינו בעלות כ־CSV');
  expect(transfers.split(/\r?\n/)).toHaveLength(10);
  expect(transfers).toContain('2025,"כל סוגי הרכב",4348275,702156,"16.1",');
  expect(transfers).toContain('/1998/t14.xlsx');
  expect(transfers).toContain('pdf#page=16');
});

test('published color shares retain separate populations and rounded zero', async ({
  page,
}) => {
  await page.goto(route);
  const region = page.getByRole('region', { name: 'התפלגות צבעי רכב פרטי' });
  await expect(region.getByRole('row', { name: /^לבן/ })).toHaveText(
    /39\.4%.*46\.9%/s,
  );
  await expect(region.getByRole('row', { name: /^אחר/ })).toHaveText(
    /0\.1%.*0\.0%/s,
  );
  const csv = await download(page, 'הורדת צבעי רכב כ־CSV');
  expect(csv.split(/\r?\n/)).toHaveLength(19);
  expect(csv).toContain(
    '2025,"כל כלי הרכב הפרטיים במצבת סוף 2025","לבן","39.4",',
  );
  expect(csv).toContain(
    '2025,"כלי רכב פרטיים במצבה, שנת עלייה לכביש 2025","אחר","0.0",',
  );
  expect(csv).toContain('126/2026, תרשים 13');
  expect(csv).not.toContain('vehicle_count');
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
