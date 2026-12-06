import { expect, test } from '@playwright/test';

const personal = '/MyOto/vehicle-catalogs/personalImport/';

test.use({ viewport: { width: 320, height: 800 } });

test('copies and restores the chosen model year without losing the anchor', async ({
  page,
  context,
}) => {
  await page.goto(personal + '?year=2021&keep=review#specialty-heading');
  const field = page.locator('#specialty-filter select[name=year]');
  const rows = page.locator('#specialty-rows tr td:nth-of-type(2)');
  await expect(rows.first()).toHaveText('2021');
  const historyLength = await page.evaluate(() => history.length);

  await field.selectOption('2022');
  await expect(rows.first()).toHaveText('2022');
  const copied = new URL(page.url());
  expect(copied.searchParams.get('year')).toBe('2022');
  expect(copied.searchParams.get('keep')).toBe('review');
  expect(copied.hash).toBe('#specialty-heading');
  expect(await page.evaluate(() => history.length)).toBe(historyLength);

  const reopened = await context.newPage();
  await reopened.goto(copied.href);
  await expect(
    reopened.locator('#specialty-filter select[name=year]'),
  ).toHaveValue('2022');
  await expect(
    reopened.locator('#specialty-rows tr td:nth-of-type(2)').first(),
  ).toHaveText('2022');
  await expect(reopened.locator('html')).toHaveAttribute('dir', 'rtl');
  expect(
    await reopened.evaluate(() => document.documentElement.scrollWidth),
  ).toBe(320);
  await reopened.close();

  await field.selectOption('');
  await expect(page.locator('#specialty-heading')).toHaveText(
    'תוצרים ודגמים בקבוצות הגדולות',
  );
  expect(new URL(page.url()).searchParams.has('year')).toBe(false);
  expect(new URL(page.url()).hash).toBe('#specialty-heading');
  await page.reload();
  await expect(field).toHaveValue('');
});

test('drops malformed and unavailable filter values without discarding unrelated link state', async ({
  page,
}) => {
  await page.goto(
    personal +
      '?year=not-a-year&category=bad-value&family=buses&query=%20%20&keep=1#specialty-heading',
  );
  await expect(page.locator('#specialty-filter')).toBeVisible();
  await expect(page.locator('#specialty-heading')).toHaveText(
    'תוצרים ודגמים בקבוצות הגדולות',
  );
  const clean = new URL(page.url());
  for (const key of ['year', 'category', 'family', 'query'])
    expect(clean.searchParams.has(key)).toBe(false);
  expect(clean.searchParams.get('keep')).toBe('1');
  expect(clean.hash).toBe('#specialty-heading');

  await page.goto(personal + '?year=2021&year=2022&keep=1#specialty-heading');
  await expect(page.locator('#specialty-filter select[name=year]')).toHaveValue(
    '2021',
  );
  expect(new URL(page.url()).searchParams.getAll('year')).toEqual(['2021']);
});

test('restores the source-specific family filter when navigating back', async ({
  page,
}) => {
  await page.goto('/MyOto/vehicle-catalogs/heavy/#specialty-heading');
  const family = page.locator('#specialty-filter select[name=family]');
  await family.selectOption('trucks');
  await expect(page.locator('#specialty-heading')).toHaveText('תוצאות הסינון');
  const shared = new URL(page.url());
  expect(shared.searchParams.get('family')).toBe('trucks');
  expect(shared.hash).toBe('#specialty-heading');
  await page.goto(personal);
  await page.goBack();
  await expect(page).toHaveURL(shared.href);
  await expect(family).toHaveValue('trucks');
  await page.goForward();
  await expect(page).toHaveURL(new URL(personal, shared).href);
  await expect(family).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(shared.href);
  await expect(family).toHaveValue('trucks');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
});

test('keeps a cleared share link and default rows after an older filter response arrives', async ({
  page,
}) => {
  const catalog = '**/vehicle-catalogs/personalImport.json';
  let unblock!: () => void;
  const release = new Promise<void>((resolve) => {
    unblock = resolve;
  });
  let pending!: () => void;
  const requested = new Promise<void>((resolve) => {
    pending = resolve;
  });

  await page.route(catalog, async (route) => {
    pending();
    await release;
    await route.continue();
  });
  try {
    await page.goto(
      personal + '?query=zzzz-no-model-zzzz&keep=scope#specialty-heading',
    );
    await requested;
    const form = page.locator('#specialty-filter');
    const table = page.locator('#specialty-rows tr');
    const status = page.locator('#specialty-status');
    await expect(status).toHaveText('טוען נתונים…');

    // A copied reset link must describe the default results immediately,
    // even if the previous filter's catalog fetch is still in flight.
    await form.locator('input[name=query]').fill('');
    await expect(page.locator('#specialty-heading')).toHaveText(
      'תוצרים ודגמים בקבוצות הגדולות',
    );
    const defaultRows = await table.count();
    expect(defaultRows).toBeGreaterThan(0);
    const reset = new URL(page.url());
    expect(reset.searchParams.has('query')).toBe(false);
    expect(reset.searchParams.get('keep')).toBe('scope');
    expect(reset.hash).toBe('#specialty-heading');

    const response = page.waitForResponse((item) =>
      item.url().endsWith('/vehicle-catalogs/personalImport.json'),
    );
    unblock();
    const completed = await response;
    expect(await completed.finished()).toBeNull();
    const rows = await completed.json();
    expect(Array.isArray(rows)).toBe(true);
    expect(rows.length).toBeGreaterThan(0);
    await page.evaluate(
      () =>
        new Promise<void>((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => done())),
        ),
    );
    await expect(table).toHaveCount(defaultRows);
    await expect(status).toBeEmpty();

    // A fresh input consumes that same response, proving it is ready. An old
    // response must not replace the cleared state with its empty results.
    await form.locator('select[name=year]').selectOption('2022');
    await expect(
      page.locator('#specialty-rows tr td:nth-of-type(2)').first(),
    ).toHaveText('2022');
    await form.locator('select[name=year]').selectOption('');
    await expect(table).toHaveCount(defaultRows);
    await expect(status).toBeEmpty();
    await page.reload();
    await expect(table).toHaveCount(defaultRows);

    // A real empty result is shareable; it is not confused with a reset.
    await form.locator('input[name=query]').fill('zzzz-no-model-zzzz');
    await expect(status).toHaveText('לא נמצאו רשומות מתאימות.');
    await expect(table).toHaveCount(0);
    await page.reload();
    await expect(status).toHaveText('לא נמצאו רשומות מתאימות.');
    await expect(table).toHaveCount(0);
  } finally {
    unblock();
  }
});
