import { expect, test } from '@playwright/test';
import { resources } from '../../src/data/sources';
import { installOfflineRegistry } from './fixtures/offline-registry';

test('finds a model with a Hebrew alias and opens a year', async ({ page }) => {
  await page.goto('/MyOto/models/');
  await page.getByRole('combobox', { name: 'חיפוש בקטלוג' }).fill('לנסר 2010');
  await expect(page.locator('[data-model]:visible')).toHaveCount(1, {
    timeout: 15_000,
  });
  await page.getByRole('link', { name: /LANCER 2010/ }).click();
  await expect(page).toHaveURL(/models\/mitsubishi\/lancer\/2010\/$/);
  await expect(
    page.getByRole('heading', { name: 'גרסאות וקודי דגם' }),
  ).toBeVisible();
});

test('filters a manufacturer by model name and a Hebrew alias', async ({
  page,
}) => {
  await page.goto('/MyOto/models/mitsubishi/');
  const photo = page.getByRole('img', { name: 'מיצובישי לנסר' });
  await expect(photo).toBeVisible();
  await expect
    .poll(() => photo.evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBe(330);
  await expect(
    page.getByRole('link', { name: 'CC BY-SA 3.0' }),
  ).toHaveAttribute('href', 'https://creativecommons.org/licenses/by-sa/3.0/');
  const models = page.locator('[data-model-names]');
  const unrelated = models.filter({ hasText: /^OUTLANDER\s/ }).first();
  await expect(unrelated).toBeVisible();
  await page
    .getByRole('searchbox', { name: 'חיפוש בין דגמי היצרן' })
    .fill('לנסר');
  await expect(models.filter({ hasText: /^LANCER\s/ }).first()).toBeVisible();
  await expect(unrelated).toBeHidden();
});

test('downloads facet data only for facet filters and opens a matching year', async ({
  page,
}) => {
  let requests = 0;
  await page.route('**/models/facets.json', async (route) => {
    requests++;
    await route.fulfill({
      json: {
        'toyota/corolla': { ownershipByTrim: [['style', 'פרטי', [2021]]] },
      },
    });
  });
  await page.goto('/MyOto/models/');
  await page.getByRole('combobox', { name: 'חיפוש בקטלוג' }).fill('קורולה');
  await expect(
    page.getByRole('link', { name: /^COROLLA טויוטה$/ }),
  ).toBeVisible();
  expect(requests).toBe(0);
  await page.getByText('סינון לפי גימור ובעלות', { exact: true }).click();
  await page.getByRole('textbox', { name: 'רמת גימור' }).fill('style');
  await page.getByLabel('בעלות במדגם').selectOption('פרטי');
  await expect(
    page.getByRole('link', { name: /COROLLA 2021/ }),
  ).toHaveAttribute('href', /toyota\/corolla\/2021\/$/);
  expect(requests).toBe(1);
});

test('model overview shows fleet statistics and samples ownership for the selected year', async ({
  browser,
  baseURL,
}) => {
  if (!baseURL) throw new Error('Expected a local preview URL');
  const context = await browser.newContext({
    baseURL,
    serviceWorkers: 'block',
  });
  const phases: string[] = [];
  let selectedCodes: string[] = [];
  const resource = resources.private_cars_1.id;
  const guard = await installOfflineRegistry(context, {
    appOrigin: new URL(baseURL).origin,
    registry: new Map([
      [
        resource,
        (params) => {
          expect(JSON.parse(params.get('filters')!)).toMatchObject({
            kinuy_mishari: 'LANCER',
            shnat_yitzur: 2010,
          });
          const isCount = params.get('limit') === '0';
          expect(params.get('include_total')).toBe(String(isCount));
          phases.push(isCount ? 'count' : 'rows');
          if (isCount)
            return { total: 40, records: [], total_was_estimated: false };
          expect(params.get('limit')).toBe('40');
          const [type, make, code, year] = selectedCodes;
          return {
            records: Array.from({ length: 40 }, (_, i) => ({
              mispar_rechev: String(i + 1).padStart(4, '0'),
              sug_degem: type,
              tozeret_cd: Number(make),
              degem_cd: Number(code),
              shnat_yitzur: Number(year),
              baalut: i < 30 ? 'פרטי' : 'השכרה',
            })),
          };
        },
      ],
    ]),
  });
  const page = await context.newPage();
  try {
    await page.goto('/MyOto/models/mitsubishi/lancer/');
    await expect(
      page.getByRole('heading', { name: 'התפלגות כלי הרכב הפעילים' }),
    ).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'סוגי בעלות במדגם' }),
    ).toBeVisible();
    const select = page.getByLabel('שנתון למדגם');
    await select.selectOption('2010');
    selectedCodes = JSON.parse(
      (await select
        .locator('option[value="2010"]')
        .getAttribute('data-codes'))!,
    )[0].split('/');
    await page.getByRole('button', { name: 'בדיקת מדגם עדכני' }).click();
    await expect(page.getByRole('status')).toHaveText(/מדגם של 40/);
    await expect(page.getByText(/פרטי.*75%/)).toBeVisible();
    await expect(page.getByText(/השכרה.*25%/)).toBeVisible();
    expect(phases).toEqual(['count', 'rows']);
  } finally {
    await context.close();
    guard.assertNoUnexpectedTraffic();
  }
});
test('filters models by powertrain from a shared URL', async ({ page }) => {
  const indexRequests: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (
      path.startsWith('/MyOto/models/') &&
      /\/(?:search(?:-index)?|powertrain)\.json$/.test(path)
    ) {
      indexRequests.push(path);
    }
  });
  await page.goto(
    '/MyOto/models/?make=toyota&year=2021&propulsion=' +
      encodeURIComponent('היברידי רגיל'),
  );
  await expect(page.getByLabel('טכנולוגיית הנעה')).toHaveValue('היברידי רגיל');
  const results = page.getByRole('region', { name: 'תוצאות חיפוש' });
  await expect(
    results.locator('a[href="/MyOto/models/toyota/corolla/2021/"]'),
  ).toBeVisible();
  expect(indexRequests.sort()).toEqual([
    '/MyOto/models/indexes/toyota/powertrain.json',
    '/MyOto/models/indexes/toyota/search.json',
  ]);
  await page.getByRole('button', { name: 'חזרה לרשימת יצרנים' }).click();
  await expect(page.getByLabel('טכנולוגיית הנעה')).toHaveValue('');
  await expect(results).toBeHidden();
});
test('combines country of origin, fee group and equipment level in the live catalog', async ({
  page,
}) => {
  const query = new URLSearchParams({
    make: 'toyota',
    q: 'corolla',
    year: '2021',
    country: 'טורקיה',
    feeGroup: '3',
    safety: '1',
  });
  await page.goto('/MyOto/models/?' + query);
  await expect(page.getByLabel('ארץ תוצר במפרט')).toHaveValue('טורקיה');
  await expect(page.getByLabel('קבוצת אגרת רישוי')).toHaveValue('3');
  await expect(page.getByLabel('רמת אבזור בטיחותי')).toHaveValue('1');
  await expect(
    page
      .getByRole('region', { name: 'תוצאות חיפוש' })
      .locator('a[href="/MyOto/models/toyota/corolla/2021/"]'),
  ).toBeVisible();
});

test('fails over to manufacturer navigation and retries a failed scoped index', async ({
  page,
}) => {
  let searchRequests = 0;
  let powertrainRequests = 0;
  let failFirstRequest!: () => void;
  const releaseFailure = new Promise<void>((resolve) => {
    failFirstRequest = resolve;
  });
  await page.route('**/models/indexes/toyota/search.json', async (route) => {
    searchRequests++;
    await route.continue();
  });
  await page.route(
    '**/models/indexes/toyota/powertrain.json',
    async (route) => {
      powertrainRequests++;
      if (powertrainRequests === 1) {
        await releaseFailure;
        await route.abort('failed');
      } else {
        await route.continue();
      }
    },
  );

  const searchResponse = page.waitForResponse(
    '**/models/indexes/toyota/search.json',
  );
  const powertrainRequest = page.waitForRequest(
    '**/models/indexes/toyota/powertrain.json',
  );
  await page.goto(
    '/MyOto/models/?make=toyota&year=2021&propulsion=' +
      encodeURIComponent('היברידי רגיל'),
    { waitUntil: 'domcontentloaded' },
  );
  // The first powertrain response is still held while the loading UI renders.
  await powertrainRequest;
  await expect(page.getByRole('status')).toHaveText('טוען תוצאות…');
  await expect(
    page.getByRole('heading', { name: 'רשימת יצרנים' }),
  ).toBeVisible();
  // Finish the scoped search request so the retry can reuse its successful result.
  await (await searchResponse).finished();
  failFirstRequest();

  await expect(page.getByRole('status')).toContainText('החיפוש לא נטען');
  await expect(page.getByRole('region', { name: 'תוצאות חיפוש' })).toBeHidden();
  const retry = page.getByRole('button', { name: 'ניסיון חוזר' });
  await expect(retry).toBeVisible();
  await retry.click();
  await expect(
    page.locator('a[data-model][href="/MyOto/models/toyota/corolla/2021/"]'),
  ).toBeVisible();
  await expect(retry).toBeHidden();
  expect(powertrainRequests).toBe(2);
  expect(searchRequests).toBe(1);
});

test('keeps newer catalog results when a previous filter download arrives late', async ({
  page,
}) => {
  let completePreviousRequest!: () => void;
  const previousRequest = new Promise<void>((resolve) => {
    completePreviousRequest = resolve;
  });
  await page.route(
    '**/models/indexes/toyota/powertrain.json',
    async (route) => {
      await previousRequest;
      await route.fulfill({ json: {} });
    },
  );
  const powertrainRequest = page.waitForRequest(
    '**/models/indexes/toyota/powertrain.json',
  );
  await page.goto(
    '/MyOto/models/?make=toyota&q=corolla&year=2021&propulsion=' +
      encodeURIComponent('היברידי רגיל'),
  );
  await powertrainRequest;
  const status = page.getByRole('status');
  await expect(status).toHaveText('טוען תוצאות…');
  await page.getByLabel('טכנולוגיית הנעה').selectOption('');
  const result = page.locator(
    'a[data-model][href="/MyOto/models/toyota/corolla/2021/"]',
  );
  await expect(result).toBeVisible();
  const lateResponse = page.waitForResponse(
    '**/models/indexes/toyota/powertrain.json',
  );
  completePreviousRequest();
  await (await lateResponse).finished();
  await expect(result).toBeVisible();
  await expect(status).toContainText('דגמים בקטלוג');
});
