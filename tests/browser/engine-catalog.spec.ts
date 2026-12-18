import { expect, test } from '@playwright/test';

test('follows both engine and model-year catalog links by keyboard', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/MyOto/engines/?code=G4LA');
  const code = page.getByRole('link', { name: /^G4LA / });
  await expect(code).toBeVisible();
  await code.focus();
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('heading', { name: 'קוד מנוע G4LA', exact: true }),
  ).toBeVisible();
  const region = page.getByRole('region', { name: 'דגמים המקושרים לקוד' });
  await expect(region).toBeVisible();
  const year = region.locator('a[href="/MyOto/models/kia/picanto/2017/"]');
  await year.focus();
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('heading', { name: 'קודי מנוע שנצפו' }),
  ).toBeVisible();
  const engine = page.getByRole('link', { name: 'G4LA', exact: true });
  await expect(engine).toHaveAttribute(
    'href',
    '/MyOto/engines/g4la/?model=kia%2Fpicanto&year=2017',
  );
  const modelCount = await engine
    .locator('..')
    .locator('data')
    .getAttribute('value');
  expect(Number(modelCount)).toBeGreaterThan(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await engine.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(
    /\/engines\/g4la\/\?model=kia%2Fpicanto&year=2017$/,
  );
  const filters = page.getByRole('form', { name: 'סינון דגמים ושנתונים' });
  await expect(filters.getByLabel('דגם רכב')).toHaveValue('kia/picanto');
  await expect(filters.getByLabel('שנת ייצור')).toHaveValue('2017');
  const visible = region.locator('tbody tr:visible');
  await expect(visible).toHaveCount(1);
  await expect(visible).toHaveAttribute('data-observed', modelCount!);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
});

test('includes unmatched model-year observations in the engine share denominator', async ({
  page,
}) => {
  await page.goto('/MyOto/engines/bky/');
  const region = page.getByRole('region', { name: 'דגמים המקושרים לקוד' });
  await expect(
    region.getByRole('columnheader', { name: 'חלק מכלל התצפיות לקוד' }),
  ).toBeVisible();

  const counts = await page
    .locator('.catalog-stats dd data')
    .evaluateAll((elements) =>
      elements.map((element) => Number(element.getAttribute('value'))),
    );
  expect(counts).toHaveLength(3);
  const [observed, matched, unlinked] = counts;
  const modelRows = await region.locator('tbody tr').evaluateAll((rows) =>
    rows.map((row) => {
      const cells = row.querySelectorAll('td');
      return {
        observations: Number(cells[1].textContent?.replace(/[^\d]/g, '')),
        share: cells[2].textContent?.trim(),
      };
    }),
  );
  expect(modelRows.length).toBeGreaterThan(0);
  expect(modelRows.reduce((total, row) => total + row.observations, 0)).toBe(
    matched,
  );
  expect(unlinked).toBeGreaterThan(0);
  expect(matched + unlinked).toBe(observed);
  const share = new Intl.NumberFormat('he-IL', {
    style: 'percent',
    maximumSignificantDigits: 3,
  });
  for (const row of modelRows) {
    expect(row.share).toBe(share.format(row.observations / observed));
  }
});

test('filters and exports active engine observations at mobile width', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/MyOto/engines/bky/');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  const filters = page.getByRole('form', { name: 'סינון דגמים ושנתונים' });
  const make = filters.getByLabel('יצרן רכב');
  const year = filters.getByLabel('שנת ייצור');
  const reset = filters.getByRole('button', { name: 'איפוס סינון' });
  const exportCsv = filters.getByRole('button', { name: 'הורדת תוצאות CSV' });
  const section = page.locator('[data-engine-models]');
  const table = section.locator('table');
  const rows = table.locator('tbody tr');
  const all = await rows.evaluateAll((elements) =>
    elements.map(({ dataset }) => dataset),
  );
  const target = all[0];
  await make.focus();
  await page.keyboard.press('Tab');
  await expect(year).toBeFocused();
  await year.selectOption(target.year!);
  await make.selectOption(target.make!);
  const visible = rows.filter({ visible: true });
  const expected = all.filter(
    (row) => row.make === target.make && row.year === target.year,
  );
  await expect(visible).toHaveCount(expected.length);
  expect(
    await visible.evaluateAll((elements) =>
      elements.map(({ dataset }) => dataset),
    ),
  ).toEqual(expected);
  const meta = await section.evaluate(({ dataset }) => dataset);
  const unknown = Number(meta.observed) - Number(meta.matched);
  expect(unknown).toBeGreaterThan(0);
  const total = expected.reduce((sum, row) => sum + Number(row.observed), 0);
  await expect(section.getByRole('status')).toContainText(
    `${new Intl.NumberFormat('he-IL').format(total)} תצפיות`,
  );
  await year.focus();
  await page.keyboard.press('Tab');
  await expect(filters.getByLabel('דגם רכב')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(filters.getByLabel('נפח במפרט (סמ״ק)')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(reset).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(exportCsv).toBeFocused();
  const pending = page.waitForEvent('download');
  await page.keyboard.press('Enter');
  const file = await pending;
  expect(file.suggestedFilename()).toBe('myoto-engine-model-years.csv');
  const stream = await file.createReadStream();
  expect(stream).not.toBeNull();
  const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
  let csv = '';
  for await (const chunk of stream!) {
    csv += decoder.decode(chunk, { stream: true });
  }
  csv += decoder.decode();
  expect(csv.startsWith('\uFEFF')).toBe(true);
  const [header, ...lines] = csv.trim().split('\r\n');
  expect(header).toContain('"share_of_code_observations"');
  expect(lines).toHaveLength(expected.length);
  for (const [i, row] of expected.entries()) {
    expect(lines[i]).toContain(
      `,${row.year},${row.observed},${Number(row.observed) / Number(meta.observed)},${meta.observed},${meta.matched},${unknown},${meta.population},${meta.sampled},`,
    );
    expect(lines[i]).toContain(`,"${meta.snapshot}","${meta.source}"`);
  }
  await make.selectOption('סקודה');
  await year.selectOption('2012');
  await expect(section.getByRole('status')).toHaveText(
    'לא נמצאו דגמים ושנתונים התואמים לסינון.',
  );
  await expect(table).toBeHidden();
  await expect(exportCsv).toBeDisabled();

  await reset.focus();
  await page.keyboard.press('Enter');
  await expect(visible).toHaveCount(all.length);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
});

test('preserves the model-year table when JavaScript is disabled', async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({
    javaScriptEnabled: false,
    baseURL,
  });
  try {
    const page = await context.newPage();
    await page.goto('/MyOto/engines/bky/');
    await expect(
      page.getByRole('region', { name: 'דגמים המקושרים לקוד' }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'הורדת תוצאות CSV' }),
    ).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test('filters a real engine by exact model identity and linked displacement', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/MyOto/engines/g4la/');
  const filters = page.getByRole('form', { name: 'סינון דגמים ושנתונים' });
  await filters.getByLabel('דגם רכב').selectOption('kia/picanto');
  await filters.getByLabel('נפח במפרט (סמ״ק)').selectOption('1248');
  const rows = page.locator('[data-engine-models] tbody tr:visible');
  expect(await rows.count()).toBeGreaterThan(0);
  for (const row of await rows.all()) {
    await expect(row).toHaveAttribute('data-model-key', 'kia/picanto');
    await expect(row).toHaveAttribute('data-volumes', /(^|\|)1248(\||$)/);
  }
  const pending = page.waitForEvent('download');
  await filters.getByRole('button', { name: 'הורדת תוצאות CSV' }).click();
  const stream = await (await pending).createReadStream();
  const decoder = new TextDecoder();
  let csv = '';
  for await (const chunk of stream!)
    csv += decoder.decode(chunk, { stream: true });
  csv += decoder.decode();
  const [header, ...data] = csv.trim().split('\r\n');
  expect(header).toContain('"spec_displacement_cc"');
  expect(data).toHaveLength(await rows.count());
  expect(data.every((line) => line.includes(',"kia/picanto","1248",'))).toBe(
    true,
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
});
