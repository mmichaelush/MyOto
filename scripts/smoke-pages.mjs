import { chromium } from '@playwright/test';
import registry from '../src/data/resources.json' with { type: 'json' };

const base = new URL('https://mmichaelush.github.io/MyOto/');
const browser = await chromium.launch();
const checks = [];
async function check(name, probe) {
  const pass = await Promise.resolve()
    .then(probe)
    .catch(() => false);
  checks.push(Boolean(pass));
  console.log(`${name}: ${pass ? 'passed' : 'failed'}`);
}
try {
  const page = await browser.newPage({ viewport: { width: 360, height: 800 } });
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
    return (
      asset &&
      link &&
      (await page.request.get(asset)).ok() &&
      (await page.request.get(new URL(link, base).href)).ok()
    );
  });
  await check('government API and actual vehicle report', async () => {
    const url = new URL('https://data.gov.il/api/3/action/datastore_search');
    url.search = new URLSearchParams({
      resource_id: registry.private_cars_1.id,
      limit: '1',
      include_total: 'false',
      fields: 'mispar_rechev',
    });
    const api = await fetch(url, {
      headers: { Origin: base.origin },
      signal: AbortSignal.timeout(12000),
    });
    if (
      !api.ok ||
      !['*', base.origin].includes(
        api.headers.get('access-control-allow-origin'),
      )
    )
      return false;
    const body = await api.json();
    const plate = String(body.result?.records?.[0]?.mispar_rechev ?? '');
    if (!/^\d{7,8}$/.test(plate)) return false;
    await page.goto(base.href, { timeout: 20000 });
    await page
      .locator('form input:not([type=hidden])')
      .first()
      .fill(plate, { timeout: 5000 });
    await page
      .locator('form button[type=submit]')
      .first()
      .click({ timeout: 5000 });
    await page.locator('.vehicle-report').waitFor({ timeout: 35000 });
    return true;
  });
  await check('sandboxed embed', async () => {
    await page.goto('about:blank');
    await page.setContent(
      `<iframe title="MyOto smoke" src="${new URL('embed/', base)}" sandbox="allow-scripts allow-same-origin allow-popups"></iframe>`,
    );
    await page
      .frameLocator('iframe')
      .locator('html[dir=rtl] form')
      .first()
      .waitFor({ timeout: 18000 });
    return true;
  });
} finally {
  await browser.close();
}
if (!checks.every(Boolean)) process.exitCode = 1;
