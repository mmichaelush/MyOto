import { fetchStaticForQa, isKnownQaResource } from './qa-fetch-static.mjs';
import { strict as assert } from 'node:assert';
import { chromium, expect } from '@playwright/test';
import registry from '../src/data/resources.json' with { type: 'json' };
import { selectLiveMileageFixture } from './pages-mileage-fixture.mjs';

const base = new URL(
  process.env.MYOTO_SMOKE_BASE ?? 'https://mmichaelush.github.io/MyOto/',
);
const staticOnly = process.argv.includes('--static-only');
const expected = process.env.MYOTO_EXPECTED_REVISION;
const candidate = staticOnly || Boolean(expected);
const isPreview = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
if (!base.pathname.endsWith('/') || base.search || base.hash)
  throw new Error('Use a site base URL ending in a slash.');
if (staticOnly && !isPreview)
  throw new Error('Static-only verification is restricted to a local preview.');
const browser = await chromium.launch({
  executablePath: process.env.MYOTO_CHROMIUM_EXECUTABLE,
});
const checks = [];
async function check(name, probe, { privateInput = false } = {}) {
  try {
    assert.notEqual(await probe(), false, 'The probe returned false.');
    checks.push(true);
    console.log(`${name}: passed`);
  } catch (error) {
    checks.push(false);
    console.error(`${name}: failed`);
    // The real lookup may include its plate in browser diagnostics.
    if (!privateInput) console.error(error.message);
  }
}

async function checkCandidate(name, probe) {
  if (candidate) await check(name, probe);
}

async function go(page, path) {
  const response = await page.goto(new URL(path, base).href, {
    timeout: 20000,
  });
  assert(response?.ok(), `Failed to open ${path || '/'}`);
}

async function withSyntheticPage(probe, options = {}) {
  const context = await browser.newContext({
    viewport: { width: 320, height: 800 },
    serviceWorkers: 'block',
    ...options,
  });
  try {
    await context.routeWebSocket(/.*/, (socket) =>
      socket.close({ code: 1008 }),
    );
    const page = await context.newPage();
    await page.route('**/*', (route) => fetchStaticForQa(route, base.origin));
    await probe(page);
  } finally {
    await context.close();
  }
}

try {
  const page = await browser.newPage({ viewport: { width: 360, height: 800 } });
  // Only strict, non-local release checks may query a real vehicle source.
  // Later synthetic routes below take precedence over this catch-all.
  if (!candidate || isPreview)
    await page.route('**/*', (route) =>
      new URL(route.request().url()).origin === base.origin
        ? route.continue()
        : route.abort(),
    );
  if (expected) {
    assert.match(expected, /^[a-f0-9]{40}$/);
    await check('deployed release revision', async () => {
      await expect
        .poll(
          async () => {
            try {
              const marker = new URL('release.json', base);
              marker.searchParams.set('verify', expected + '-' + Date.now());
              const response = await page.request.get(marker.href, {
                timeout: 5000,
              });
              return response.ok() ? (await response.json()).revision : null;
            } catch {
              return null;
            }
          },
          { timeout: 90000, intervals: [1000, 2000, 5000] },
        )
        .toBe(expected);
    });
  }
  for (const path of [
    '',
    'fleet/',
    'registrations/2025/',
    'models/',
    'engines/',
    'embed/',
  ]) {
    await check(`mobile RTL ${path || '/'}`, async () => {
      const response = await page.goto(new URL(path, base).href, {
        timeout: 20000,
      });
      return (
        response?.ok() &&
        (await page.locator('html').getAttribute('dir')) === 'rtl' &&
        (await page.evaluate(() => document.documentElement.scrollWidth <= 360))
      );
    });
  }
  await check('static asset and internal navigation', async () => {
    await page.goto(base.href, { timeout: 20000 });
    const asset = await page
      .locator('script[src], link[rel=stylesheet]')
      .evaluateAll((elements) =>
        elements
          .map((element) => element.src || element.href)
          .find((url) => url.includes('/MyOto/_astro/')),
      );
    const link = await page
      .locator('a[href^="/MyOto/"]:not([href="/MyOto/"])')
      .first()
      .getAttribute('href');
    assert(asset && link, 'Expected a bundled asset and an internal route.');
    const options = { timeout: 12000 };
    return (
      (await page.request.get(asset, options)).ok() &&
      (await page.request.get(new URL(link, base).href, options)).ok()
    );
  });
  // The candidate must expose this feature. Routine verification does not
  // presume the live site is already running an unreleased revision.
  if (candidate) {
    await check(
      'source navigation and personal-import source totals',
      async () => {
        const context = await browser.newContext({
          javaScriptEnabled: false,
          viewport: { width: 320, height: 800 },
        });
        try {
          const publicPage = await context.newPage();
          await go(publicPage, 'local-data/');
          await publicPage
            .getByRole('link', { name: 'מקורות מידע ועדכניות', exact: true })
            .click();
          await expect(publicPage).toHaveURL(
            new URL('source-coverage/', base).href,
          );
          await expect(publicPage.locator('html')).toHaveAttribute(
            'dir',
            'rtl',
          );
          const snapshots = publicPage.getByRole('region', {
            name: 'נתונים שמורים',
          });
          await snapshots
            .getByRole('heading', {
              level: 3,
              name: registry.personalImport.label,
              exact: true,
            })
            .getByRole('link', {
              name: registry.personalImport.label,
              exact: true,
            })
            .click();
          await expect(publicPage).toHaveURL(
            new URL('vehicle-catalogs/personalImport/', base).href,
          );
          const breakdown = publicPage.locator('#personal-import-statistics');
          const metadata = await breakdown.evaluate(({ dataset }) => ({
            ...dataset,
          }));
          assert.equal(metadata.sourceUrl, registry.personalImport.url);
          assert.match(metadata.sourceRevision, /^\d{4}-\d{2}-\d{2}(?:T|$)/);
          const total = Number(metadata.sourceTotal);
          assert(
            Number.isSafeInteger(total) && total >= 10,
            'Missing safe source total.',
          );
          const sums = new Map([
            ['make', 0],
            ['year', 0],
            ['vehicle-class', 0],
          ]);
          const rows = await breakdown
            .locator('[data-import-row]')
            .evaluateAll((elements) =>
              elements.map(({ dataset }) => ({ ...dataset })),
            );
          for (const { dimension, count, share } of rows) {
            const n = Number(count);
            assert(
              sums.has(dimension) && Number.isSafeInteger(n) && n >= 10,
              'Invalid or unsuppressed import cell.',
            );
            assert.equal(Number(share), n / total);
            sums.set(dimension, sums.get(dimension) + n);
          }
          for (const [dimension, sum] of sums)
            assert.equal(
              sum,
              total,
              `Incomplete personal-import ${dimension} totals.`,
            );
        } finally {
          await context.close();
        }
      },
    );
  }

  if (candidate && !staticOnly && !isPreview) {
    let fixture;
    await check(
      'government CKAN and independent odometer fixture',
      async () => {
        fixture = await selectLiveMileageFixture(base.origin);
      },
      { privateInput: true },
    );
    if (fixture)
      await check(
        'actual vehicle report, odometer value and identity label',
        async () => {
          await go(page, '');
          await page
            .getByLabel('מספר רישוי או צמ״ה')
            .fill(fixture.plate, { timeout: 5000 });
          await page
            .getByRole('button', { name: 'חיפוש רכב' })
            .click({ timeout: 5000 });
          const report = page.locator('.vehicle-report');
          const displayedPlate = report.locator('.report-plate > bdi');
          await expect(displayedPlate).toBeVisible({ timeout: 35000 });
          assert.equal(
            (await displayedPlate.innerText()).replace(/\D/g, ''),
            fixture.plate,
          );
          const metrics = report.locator('.report-metrics');
          const verified = metrics.locator(
            '[data-field="kilometer_test_aharon"]',
          );
          const byPlate = metrics.locator('[data-field="odometer-by-plate"]');
          const unverified = fixture.identity === 'plate-only';
          const metric = unverified ? byPlate : verified;
          const value = new Intl.NumberFormat('he-IL').format(fixture.reading);
          await expect(metric.locator('dd > bdi')).toHaveText(`${value} ק״מ`, {
            timeout: 35000,
          });
          await expect(metric.locator('dt')).toHaveText(
            unverified ? 'קריאת נסועה לפי לוחית' : 'קריאת נסועה אחרונה',
          );
          if (unverified)
            await expect(metric.locator('.field-warning')).toContainText(
              /לא אומת/,
            );
          await expect(unverified ? verified : byPlate).toHaveCount(0);
        },
        { privateInput: true },
      );
  }
  await check('model catalog search and model year', async () => {
    await go(page, 'models/');
    await page
      .getByRole('combobox', { name: 'חיפוש בקטלוג' })
      .fill('לנסר 2010');
    const model = page.getByRole('link', { name: /LANCER 2010/ });
    await expect(model).toBeVisible({ timeout: 15000 });
    await model.click();
    await expect(page).toHaveURL(/models\/mitsubishi\/lancer\/2010\/$/);
    await expect(
      page.getByRole('heading', { name: 'גרסאות וקודי דגם' }),
    ).toBeVisible();
  });
  await checkCandidate(
    'fleet filters, age, manufacturer share and CSV',
    async () => {
      await go(page, 'fleet/?make=toyota&year=2021&group=make');
      await page.getByLabel('סוג דגם').selectOption('P');
      await page.getByRole('button', { name: 'הצגת נתונים' }).click();
      await expect(page).toHaveURL(/type=P/);
      const row = page.getByRole('table').locator('tbody tr');
      await expect(row).toHaveCount(1);
      await expect(row).toContainText('טויוטה');
      const digits = (value) => Number(value.replace(/\D/g, ''));
      const [active, inactive, , denominator] = await row
        .getByRole('cell')
        .allTextContents();
      assert(digits(active) > 0);
      assert.equal(digits(denominator), digits(active) + digits(inactive));
      const year = Number(
        await page.locator('#fleet-filters').getAttribute('data-snapshot-year'),
      );
      await expect(page.locator('#fleet-age-mean')).toHaveText(
        String(year - 2021),
      );
      await expect(
        page.locator('#fleet-make-shares li data').nth(1),
      ).toHaveAttribute('value', '1');
      const link = page.getByRole('link', {
        name: 'הורדת מדדי הצי הפעיל כ־CSV',
      });
      const csv = await link.evaluate(async (element) =>
        (await fetch(element.href)).text(),
      );
      assert(csv.includes(`"נתח יצרן","טויוטה",${digits(active)},100,`));
    },
  );
  await checkCandidate(
    'registration trend and chart/CSV agreement',
    async () => {
      await go(page, 'registrations/2025/');
      await expect(
        page
          .getByRole('region', { name: 'כלי רכב חדשים לפי חודש' })
          .getByRole('table')
          .locator('tbody tr'),
      ).toHaveCount(12);
      const trend = page.getByRole('region', {
        name: 'רישומים חדשים בחודשים תואמים',
      });
      const values = await trend
        .locator('li')
        .first()
        .locator('data')
        .evaluateAll((elements) =>
          elements.map((element) => Number(element.getAttribute('value'))),
        );
      assert.equal(values.length, 2);
      const link = trend.getByRole('link', {
        name: 'הורדת השוואת החודשים כ־CSV',
      });
      const href = await link.getAttribute('href');
      const csv = await page.request.get(new URL(href, base).href, {
        timeout: 12000,
      });
      assert(csv.ok());
      assert(
        (await csv.text())
          .split(/\r?\n/)[1]
          ?.startsWith(`202501,202401,${values[0]},${values[1]},`),
      );
    },
  );
  await checkCandidate('engine detail filter and CSV download', async () => {
    await go(page, 'engines/?code=G4LA');
    await page.getByRole('link', { name: /^G4LA / }).click();
    await expect(page).toHaveURL(/engines\/g4la\/$/);
    const filters = page.getByRole('form', { name: 'סינון דגמים ושנתונים' });
    const rows = page.locator('[data-engine-models] tbody tr');
    const { make, year } = await rows
      .first()
      .evaluate(({ dataset }) => dataset);
    const matches = await rows.evaluateAll(
      (elements, criteria) =>
        elements.filter(
          ({ dataset }) =>
            dataset.make === criteria.make && dataset.year === criteria.year,
        ).length,
      { make, year },
    );
    assert(matches > 0);
    await filters.getByLabel('יצרן רכב').selectOption(make);
    await filters.getByLabel('שנת ייצור').selectOption(year);
    await expect(rows.filter({ visible: true })).toHaveCount(matches);
    const [file] = await Promise.all([
      page.waitForEvent('download', { timeout: 12000 }),
      filters.getByRole('button', { name: 'הורדת תוצאות CSV' }).click(),
    ]);
    assert.equal(file.suggestedFilename(), 'myoto-engine-model-years.csv');
    const stream = await file.createReadStream();
    let content = '';
    stream.setEncoding('utf8');
    for await (const chunk of stream) content += chunk;
    assert(content.split(/\r?\n/)[0].includes('"share_of_code_observations"'));
    assert.equal(content.trimEnd().split(/\r?\n/).length, matches + 1);
  });
  await checkCandidate(
    'history fixture is conspicuously synthetic and not indexed',
    async () => {
      await go(page, 'lab/history/');
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
        'content',
        'noindex,follow',
      );
      await expect(
        page.getByText('כל הרשומות בעמוד סינתטיות.', { exact: false }),
      ).toBeVisible();
      await expect(page.getByText('לא אומת', { exact: true })).toBeVisible();
      await page.getByRole('radio', { name: 'מד־אוץ', exact: true }).check();
      await expect(page.getByRole('status')).toHaveText('2 רשומות מוצגות');
    },
  );
  await checkCandidate(
    'statistics hub, sourced annual mileage and CSV without JavaScript',
    async () => {
      await withSyntheticPage(
        async (page) => {
          await go(page, 'statistics/');
          await page
            .getByRole('link', { name: 'נסועה שנתית בישראל לפי סוג רכב' })
            .click();
          await expect(page).toHaveURL(new URL('fleet/mileage/', base).href);
          await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
          assert(
            (await page.evaluate(() => document.documentElement.scrollWidth)) <=
              320,
          );
          const overall = page
            .getByRole('table', { name: 'סך הנסועה (מיליוני ק״מ)' })
            .getByRole('row')
            .filter({ hasText: 'כלל כלי הרכב' });
          await expect(overall.getByRole('cell').nth(2)).toHaveText('69,314');
          const exportLink = page.getByRole('link', {
            name: 'הורדת נתוני הנסועה כ־CSV',
          });
          await expect(exportLink).toHaveAttribute('download', '');
          const href = await exportLink.getAttribute('href');
          assert(href, 'Expected a public annual mileage CSV link.');
          assert.equal(
            new URL(href, base).href,
            new URL('fleet/mileage/annual-mileage.csv', base).href,
          );
          const response = await page.request.get(new URL(href, base).href, {
            timeout: 5000,
          });
          assert(response.ok());
          const rows = (await response.text()).trim().split(/\r?\n/);
          assert.equal(rows.length, 25);
          assert(rows[0].includes('total_million_km_rounded'));
          assert(
            rows[0].includes('published_average_change_percent_2025_vs_2024'),
          );
          assert(
            rows.some((row) =>
              row.startsWith('"רכב פרטי",2025,55776,14.7,2.9,-0.6,'),
            ),
          );
          assert(rows[1].includes('27_26_330b.pdf#page=5'));
          await page
            .getByRole('link', { name: 'מרכז סטטיסטיקות הרכב בישראל' })
            .click();
          await expect(page).toHaveURL(new URL('statistics/', base).href);
        },
        { javaScriptEnabled: false },
      );
    },
  );
  await checkCandidate('buyer tools hub without JavaScript', async () => {
    await withSyntheticPage(
      async (page) => {
        await go(page, 'buying-guide/');
        await page
          .getByRole('link', { name: 'מרכז הכלים לרכב', exact: true })
          .click();
        await expect(page).toHaveURL(new URL('tools/', base).href);
        await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
        const paths = await page
          .getByRole('main')
          .getByRole('link')
          .evaluateAll((links) => links.map((link) => link.href));
        assert.deepEqual(
          paths,
          [
            'compare-models/',
            'buying-guide/',
            'purchase-budget/',
            'vehicle-cost/',
            'licensing-fees/',
          ].map((path) => new URL(path, base).href),
        );
        assert(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= 320,
          ),
        );
      },
      { javaScriptEnabled: false },
    );
  });
  await checkCandidate(
    'purchase and annual-cost calculators keep synthetic inputs local',
    async () => {
      await withSyntheticPage(async (page) => {
        await go(page, 'purchase-budget/');
        const budget = page.getByLabel('תקציב כולל לקנייה בש״ח');
        await budget.fill('.5');
        await budget.press('Enter');
        await expect(page.getByRole('status')).toContainText('0.50');

        await go(page, 'vehicle-cost/');
        await page.getByLabel('נסועה שנתית בק״מ').fill('12000');
        for (const name of ['רכב א׳', 'רכב ב׳']) {
          const car = page.getByRole('group', { name });
          await car.getByLabel('צריכת דלק בליטרים ל־100 ק״מ').fill('7.5');
          await car.getByLabel('מחיר לליטר בש״ח').fill('7.5');
        }
        await page
          .getByText('השוואה כולל מחיר רכישה ושווי מכירה', { exact: true })
          .click();
        for (const [key, value] of Object.entries({
          years: '2',
          'a-purchase': '54000',
          'a-resale': '30000',
          'b-purchase': '30000',
          'b-resale': '30000',
        })) {
          await page.locator(`[data-value-key=${key}]`).fill(value);
        }
        await page.getByRole('button', { name: 'חישוב והשוואה' }).click();
        const result = page.locator('#vehicle-cost-result');
        const ownershipRate = 'עלות החזקה לק״מ לאורך 2 שנים';
        await expect(
          result
            .getByRole('row', { name: new RegExp(ownershipRate) })
            .getByRole('cell'),
        ).toHaveText([/1\.56/, /0\.56/]);
        const exportButton = page.getByRole('button', {
          name: 'הורדת השוואת עלויות כ־CSV',
        });
        await expect(result).toContainText('6,750');
        const [download] = await Promise.all([
          page.waitForEvent('download', { timeout: 5000 }),
          exportButton.click(),
        ]);
        assert.equal(download.suggestedFilename(), 'myoto-vehicle-cost.csv');
        const stream = await download.createReadStream();
        stream.setEncoding('utf8');
        let csv = '';
        for await (const chunk of stream) csv += chunk;
        assert(csv.startsWith('\ufeff'));
        assert(csv.includes('"סה״כ לשנה","ש״ח",6750,6750'));
        assert(csv.includes(`"${ownershipRate}","ש״ח לק״מ",1.56,0.56`));
        await page
          .getByRole('group', { name: 'רכב א׳' })
          .getByLabel('יחידת צריכה')
          .selectOption('electric');
        await expect(result).toBeHidden();
        await expect(exportButton).toBeHidden();
      });
      await withSyntheticPage(
        async (page) => {
          for (const [path, selector] of [
            ['purchase-budget/', '#purchase-budget'],
            ['vehicle-cost/', '#vehicle-cost-form'],
          ]) {
            await go(page, path);
            const form = page.locator(selector);
            await expect(form).toBeHidden();
            const request = page.waitForRequest(
              (request) =>
                request.isNavigationRequest() &&
                new URL(request.url()).pathname ===
                  new URL(path, base).pathname,
              { timeout: 5000 },
            );
            await form.evaluate((node) => {
              for (const field of node.querySelectorAll('input'))
                field.value = '51341';
              HTMLFormElement.prototype.submit.call(node);
            });
            const submission = await request;
            assert.equal(new URL(submission.url()).search, '');
            assert.equal(submission.postData(), null);
            await page.waitForLoadState('domcontentloaded');
          }
        },
        { javaScriptEnabled: false },
      );
    },
  );
  await checkCandidate(
    'synthetic vehicle print keeps conflicts, not raw disclosures, on A4',
    async () => {
      await withSyntheticPage(async (page) => {
        const ownership = Array.from({ length: 80 }, (_, index) => ({
          baalut_dt: (2000 + Math.floor(index / 4)) * 100 + 1 + (index % 4) * 3,
          baalut: 'SMOKEPRINT' + index,
        }));
        const canary = 'synthetic-smoke-print-raw-canary';
        // Local fixture selector; never a road-registration lookup.
        const printSelector = '0067';
        await page.route(
          'https://data.gov.il/api/3/action/datastore_search?**',
          async (route) => {
            if (route.request().method() !== 'GET') return route.abort();
            const params = new URL(route.request().url()).searchParams;
            if (!isKnownQaResource(params, registry)) return route.abort();
            const source = params.get('resource_id');
            const limit = Number(params.get('limit') ?? 100);
            const offset = Number(params.get('offset') ?? 0);
            const filters = JSON.parse(params.get('filters') ?? '{}');
            const identity = {
              ...filters,
              tozeret_cd: 722,
              degem_cd: 171,
              sug_degem: 'P',
              tozeret_nm: 'יצרן בדיקה',
            };
            const records =
              source === registry.private_cars_1.id
                ? [
                    {
                      ...identity,
                      tzeva_rechev: 'לבן',
                      upstream_debug_marker: canary,
                    },
                  ]
                : source === registry.private_cars_2.id
                  ? [{ ...identity, tzeva_rechev: 'אפור' }]
                  : source === registry.history_2.id
                    ? ownership.map((row) => ({ ...filters, ...row }))
                    : [];
            await route.fulfill({
              headers: { 'access-control-allow-origin': '*' },
              json: {
                success: true,
                result: {
                  resource_id: source,
                  records: records.slice(offset, offset + limit),
                  total: records.length,
                },
              },
            });
          },
        );
        await go(page, '');
        await page.getByLabel('מספר רישוי או צמ״ה').fill(printSelector);
        await page.getByRole('button', { name: 'חיפוש רכב' }).click();
        await page
          .getByRole('navigation', { name: 'ניווט בתוך הדוח' })
          .getByRole('link', { name: 'מקורות המידע' })
          .click();
        const sources = page.locator('#report-sources');
        await sources
          .locator('.raw-source > summary')
          .filter({ hasText: registry.private_cars_1.label })
          .click();
        const raw = sources.locator('pre');
        await expect(raw).toBeVisible();
        await expect(raw).toContainText(canary);
        const warning = page
          .locator('[data-field=tzeva_rechev]')
          .getByText('ערכים שונים דווחו במקורות.');
        await expect(warning).toBeHidden();
        const history = page.getByRole('region', { name: 'היסטוריית בעלויות' });
        await expect(history.locator('tbody tr')).toHaveCount(80);
        await page.emulateMedia({ media: 'print' });
        await expect(warning).toBeVisible();
        await expect(raw).toBeHidden();
        await expect(history.locator('thead')).toHaveCSS(
          'display',
          'table-header-group',
        );
        await expect(page.locator('.report-source-note')).toHaveText(
          /מאגרי משרד התחבורה.*(?:נשלף|עודכן)/,
        );
        await expect(
          page.locator('.vehicle-report button:visible'),
        ).toHaveCount(0);
        const pdf = (await page.pdf({ preferCSSPageSize: true })).toString(
          'latin1',
        );
        const paper = /\/MediaBox\s*\[0\s+0\s+([\d.]+)\s+([\d.]+)/.exec(pdf);
        assert(
          paper &&
            Math.abs(Number(paper[1]) - 595) < 2 &&
            Math.abs(Number(paper[2]) - 842) < 2,
          'Expected an A4 PDF page.',
        );
        assert(
          (pdf.match(/\/Type\s*\/Page\b/g)?.length ?? 0) > 1,
          'Expected a multipage report.',
        );
      });
    },
  );
  await check(
    `320px ${isPreview ? 'preview' : 'cross-origin'} sandboxed embed and report`,
    async () => {
      await withSyntheticPage(async (page) => {
        // A synthetic host and lookup avoid sending a real plate through this test.
        const host = new URL('__myoto_embed_host__', base);
        const embedSelector = '0068';
        // A public host cannot frame a loopback preview in current Chromium.
        // Verify the actual cross-origin deployment only on the public URL.
        if (!isPreview) host.hostname = 'example.invalid';
        await page.route(host.href, (route) =>
          route.fulfill({
            contentType: 'text/html',
            body: `<iframe title="MyOto smoke" width="320" height="720"
          src="${new URL('embed/', base)}" sandbox="allow-scripts allow-same-origin allow-forms"></iframe>`,
          }),
        );
        await page.route(
          'https://data.gov.il/api/3/action/datastore_search?**',
          async (route) => {
            if (route.request().method() !== 'GET') return route.abort();
            const params = new URL(route.request().url()).searchParams;
            if (!isKnownQaResource(params, registry)) return route.abort();
            const resource = params.get('resource_id');
            const lookup = JSON.parse(params.get('filters') ?? '{}');
            const records =
              resource === registry.private_cars_1.id &&
              lookup?.mispar_rechev === Number(embedSelector)
                ? [
                    {
                      mispar_rechev: lookup.mispar_rechev,
                      tozeret_nm: 'יצרן בדיקה',
                      shnat_yitzur: 2022,
                    },
                  ]
                : [];
            await route.fulfill({
              headers: { 'access-control-allow-origin': '*' },
              json: {
                success: true,
                result: { resource_id: resource, records },
              },
            });
          },
        );
        await page.goto(host.href, { timeout: 20000 });
        const frame = page.frameLocator('iframe');
        await expect(frame.locator('html')).toHaveAttribute('dir', 'rtl');
        await frame.getByLabel('מספר רישוי או צמ״ה').fill(embedSelector);
        await frame.getByRole('button', { name: 'חיפוש רכב' }).click();
        await expect(frame.locator('.vehicle-report')).toContainText(
          'יצרן בדיקה',
          {
            timeout: 15000,
          },
        );
        assert(
          await frame
            .locator('html')
            .evaluate((element) => element.scrollWidth <= 320),
        );
      });
    },
  );
} finally {
  await browser.close();
}
if (!checks.every(Boolean)) process.exitCode = 1;
