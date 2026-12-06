import { expect, test, type Page } from '@playwright/test';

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
          data.known,
          data.unknown,
        ];
      }),
    );
  const total = await section.getAttribute('data-source-total');
  const source = await section.getAttribute('data-source-url');
  const revision = await section.getAttribute('data-source-revision');
  expect(expected.length).toBeGreaterThan(0);
  expect(expected.every((row) => Number(row[3]) >= 10)).toBe(true);
  const dimensions = [...new Set(expected.map(([dimension]) => dimension))];
  for (const dimension of dimensions) {
    const inDimension = expected.filter(([id]) => id === dimension);
    expect(inDimension.reduce((sum, row) => sum + Number(row[3]), 0)).toBe(
      Number(total),
    );
    expect(inDimension.map((row) => row[5] === undefined)).toEqual(
      inDimension.map((row) => row[6] === undefined),
    );
    expect(
      inDimension.every(
        (row) =>
          row[6] === undefined || Number(row[6]) === 0 || Number(row[6]) >= 10,
      ),
    ).toBe(true);
  }
  const csv = await downloadStatistics(page);
  await page
    .locator('#specialty-filter [name=year]')
    .selectOption({ index: 1 });
  await expect(page.locator('#specialty-heading')).toHaveText('תוצאות הסינון');
  expect(await downloadStatistics(page)).toBe(csv);
  const [header, ...exported] = csv.replace(/^\ufeff/, '').split(/\r?\n/);
  expect(header).not.toMatch(/license|plate|vin|engine.serial/i);
  expect(header).toContain(
    '"source_record_total","known_records_in_dimension","unknown_records_in_dimension","source_url","source_revision","population"',
  );
  expect(exported).toHaveLength(expected.length);
  for (const [
    index,
    [dimension, kind, label, count, share, known, unknown],
  ] of expected.entries()) {
    expect(exported[index]).toContain(
      `"${dimension}","${kind}","${label?.replaceAll('"', '""')}",${count},${share},${total},`,
    );
    expect(exported[index]).toContain(
      known === undefined
        ? `,"","","${source}","${revision}",`
        : `,${known},${unknown},"${source}","${revision}",`,
    );
  }
});

async function downloadStatistics(page: Page) {
  const downloadEvent = page.waitForEvent('download');
  await page
    .locator('#personal-import-statistics')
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
  return csv + decoder.decode();
}
