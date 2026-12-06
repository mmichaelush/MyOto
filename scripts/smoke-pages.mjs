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
  await check(
    `320px ${isPreview ? 'preview' : 'cross-origin'} sandboxed embed and report`,
    async () => {
      // A synthetic host and lookup avoid sending a real plate through this test.
      const host = new URL('__myoto_embed_host__', base);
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
          const resource = new URL(route.request().url()).searchParams.get(
            'resource_id',
          );
          const records =
            resource === registry.private_cars_1.id
              ? [
                  {
                    mispar_rechev: 123456,
                    tozeret_nm: 'יצרן בדיקה',
                    shnat_yitzur: 2022,
                  },
                ]
              : [];
          await route.fulfill({
            headers: { 'access-control-allow-origin': '*' },
            json: { success: true, result: { records } },
          });
        },
      );
      await page.goto(host.href, { timeout: 20000 });
      const frame = page.frameLocator('iframe');
      await expect(frame.locator('html')).toHaveAttribute('dir', 'rtl');
      await frame.getByLabel('מספר רישוי או צמ״ה').fill('0123456');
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
    },
  );
} finally {
  await browser.close();
}
if (!checks.every(Boolean)) process.exitCode = 1;
