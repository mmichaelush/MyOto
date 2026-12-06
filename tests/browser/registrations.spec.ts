import { expect, test } from '@playwright/test';

test('browses registration years and downloads the published monthly totals', async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/MyOto/registrations/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    /20\d{2}/,
  );
  const latest = await page
    .locator('a[aria-current=page]')
    .getAttribute('href');
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    'https://mmichaelush.github.io' + latest,
  );
  const past = page.getByRole('link', { name: '2025', exact: true });
  await past.click();
  await expect(page).toHaveURL('/MyOto/registrations/2025/');
  await expect(
    page
      .getByRole('region', { name: 'כלי רכב חדשים לפי חודש' })
      .locator('tbody tr'),
  ).toHaveCount(12);
  const csv = await request.get('/MyOto/registrations/2025.csv');
  expect(csv.ok()).toBeTruthy();
  const lines = (await csv.text()).split('\r\n');
  expect(lines[0]).toBe('month,with_model_code,without_model_code,total');
  expect(lines[1]).toMatch(/^202501,\d+,\d+,\d+$/);
  const trend = page.getByRole('region', {
    name: 'רישומים חדשים בחודשים תואמים',
  });
  const trendLink = trend.getByRole('link', {
    name: 'הורדת השוואת החודשים כ־CSV',
  });
  await expect(trendLink).toHaveAttribute(
    'href',
    '/MyOto/registrations/2025-trend.csv',
  );
  const january = trend.locator('li').first();
  const displayed = await january
    .locator('data')
    .evaluateAll((values) =>
      values.map((value) => Number(value.getAttribute('value'))),
    );
  expect(displayed).toHaveLength(2);
  const trendCsv = await request.get('/MyOto/registrations/2025-trend.csv');
  expect(trendCsv.ok()).toBeTruthy();
  const trendLines = (await trendCsv.text()).split('\r\n');
  expect(trendLines[0]).toContain(
    '"month","previous_month","current_total","previous_total"',
  );
  expect(trendLines[1]).toContain(
    `202501,202401,${displayed[0]},${displayed[1]},`,
  );

  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
});

test('shows model registrations on the model overview without attributing them to a production year', async ({
  page,
}) => {
  await page.goto('/MyOto/models/toyota/corolla/');
  await page.getByText('הצגת החודשים הזמינים', { exact: true }).click();
  await expect(
    page.getByRole('region', { name: 'רישומים חודשיים לדגם' }),
  ).toContainText('2026');
  await page.goto('/MyOto/models/toyota/corolla/2021/');
  await expect(page.locator('#model-registrations')).toHaveCount(0);
});

test('opens electric fleet district details and serves the published CSV', async ({
  browser,
  baseURL,
  request,
}) => {
  const context = await browser.newContext({
    baseURL,
    javaScriptEnabled: false,
    viewport: { width: 320, height: 800 },
  });
  try {
    const page = await context.newPage();
    await page.goto('/MyOto/electric/');
    await expect(
      page.getByRole('heading', { name: 'כלי רכב חשמליים פעילים' }),
    ).toBeVisible();
    await page.locator('summary').filter({ hasText: 'המרכז' }).click();
    await expect(
      page.getByRole('region', { name: 'המרכז', exact: true }),
    ).toContainText('רחובות');
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(320);
    const csv = await request.get('/MyOto/electric/counts.csv');
    expect(csv.ok()).toBeTruthy();
    expect(await csv.text()).toContain('"מחוז","נפה","בעלות","כמות"');
  } finally {
    await context.close();
  }
});

test('ranks exact catalog-linked manufacturers without treating the matched subset as the coded market', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/MyOto/registrations/');
  const ranking = page.getByRole('region', { name: 'רישומים חדשים לפי יצרן' });
  await expect(ranking).toContainText('אלה רישומים, לא מכירות');
  const first = ranking.locator('tbody tr').first();
  const row = await first.evaluate((node) => (node as HTMLElement).dataset);
  const coverage = await ranking.evaluate(
    (node) => (node as HTMLElement).dataset,
  );
  expect(Number(coverage.coded)).toBeGreaterThan(Number(coverage.matched));
  expect(Number(row.share)).toBe(Number(row.current) / Number(coverage.coded));
  expect(coverage.months?.split(', ').map((month) => month.slice(5))).toEqual(
    coverage.candidateMonths?.split(', ').map((month) => month.slice(5)),
  );
  await expect(first.getByRole('link')).toHaveAttribute(
    'href',
    '/MyOto/models/' + row.make + '/',
  );
  const waiting = page.waitForEvent('download');
  await ranking
    .getByRole('button', { name: 'הורדת דירוג היצרנים כ־CSV' })
    .click();
  const download = await waiting;
  expect(download.suggestedFilename()).toBe(
    'myoto-registration-manufacturers.csv',
  );
  const stream = await download.createReadStream();
  const decode = new TextDecoder();
  let csv = '';
  for await (const chunk of stream!)
    csv += decode.decode(chunk, { stream: true });
  csv += decode.decode();
  const [header, firstLine] = csv.split('\r\n');
  expect(header).toContain('"share_of_current_coded"');
  expect(firstLine).toContain('"' + row.make + '"');
  expect(firstLine).toContain(',' + row.current + ',');
  expect(firstLine).toContain(
    ',' + coverage.coded + ',' + coverage.matched + ',',
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
});
