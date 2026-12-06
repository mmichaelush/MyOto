import { expect, test } from '@playwright/test';

const location = '/MyOto/vehicle-catalogs/personalImport/';

test('shows personal import source breakdowns with RTL and native no-JS disclosures', async ({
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
    await page.goto(location);
    const section = page.locator('#personal-import-statistics');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(
      section.getByRole('heading', { name: 'פילוח כלי רכב ביבוא אישי' }),
    ).toBeVisible();
    await expect(
      section.getByText('האחוזים הם מתוך כלל הרשומות בצילום זה', {
        exact: false,
      }),
    ).toBeVisible();
    await expect(
      section.getByText('סיווג הרכב אינו סוג היבוא', { exact: false }),
    ).toBeVisible();
    await expect(section.getByRole('button')).toHaveCount(0);
    await section.locator('summary').filter({ hasText: 'שנת ייצור' }).focus();
    await page.keyboard.press('Space');
    await expect(
      section.getByRole('region', { name: 'פילוח לפי שנת ייצור' }),
    ).toBeVisible();
    await expect(page.locator('#specialty-rows tr')).toHaveCount(60);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(320);
    await page.goto('/MyOto/vehicle-catalogs/publicTransport/');
    await expect(page.locator('#personal-import-statistics')).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test('exports only rendered aggregate rows with the matching source denominator and revision', async ({
  page,
}) => {
  await page.goto(location);
  const section = page.locator('#personal-import-statistics');
  const expected = await section
    .locator('[data-import-row]')
    .evaluateAll((rows) =>
      rows.map((row) => {
        const data = (row as HTMLElement).dataset;
        return [
          data.dimension,
          data.groupKind,
          row.querySelector('th')?.textContent?.trim(),
          data.count,
          data.share,
        ];
      }),
    );
  const total = await section.getAttribute('data-source-total');
  const source = await section.getAttribute('data-source-url');
  const revision = await section.getAttribute('data-source-revision');
  expect(expected.length).toBeGreaterThan(0);
  expect(
    expected
      .filter(([, kind]) => kind === 'named')
      .every((row) => Number(row[3]) >= 10),
  ).toBe(true);
  const downloadEvent = page.waitForEvent('download');
  await section
    .getByRole('button', { name: 'הורדת פילוח יבוא אישי כ־CSV' })
    .click();
  const download = await downloadEvent;
  expect(download.suggestedFilename()).toBe(
    'myoto-personal-import-statistics.csv',
  );
  const stream = await download.createReadStream();
  const decoder = new TextDecoder();
  let csv = '';
  for await (const chunk of stream)
    csv += decoder.decode(chunk, { stream: true });
  csv += decoder.decode();
  const [header, ...exported] = csv.replace(/^\ufeff/, '').split(/\r?\n/);
  expect(header).not.toMatch(/license|plate|vin|engine.serial/i);
  expect(header).toContain(
    '"source_record_total","known_records_in_dimension","unknown_records_in_dimension","source_url","source_revision","population"',
  );
  expect(exported).toHaveLength(expected.length);
  for (const [
    index,
    [dimension, kind, label, count, share],
  ] of expected.entries()) {
    expect(exported[index]).toContain(
      `"${dimension}","${kind}","${label?.replaceAll('"', '""')}",${count},${share},${total},`,
    );
    expect(exported[index]).toContain(`,"${source}","${revision}",`);
  }
});
