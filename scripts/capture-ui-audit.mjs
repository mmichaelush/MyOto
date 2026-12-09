import { fetchStaticForQa, isKnownQaResource } from './qa-fetch-static.mjs';
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import sources from '../src/data/resources.json' with { type: 'json' };

const widths = [1440, 1366, 1024, 768, 430, 390, 360];
// Short selectors address only the intercepted local UI audit fixtures.
const cases = [
  ['home'],
  ['private', '0070', 'private_cars_1'],
  ['motorcycle', '0071', 'twoWheeled'],
  ['truck', '0072', 'heavy'],
  ['bus', '0073', 'publicTransport'],
  ['equipment', '0074', 'cme'],
  ['cancelled', '0075', 'offRoad_1'],
  ['partial', '0076', 'private_cars_1'],
  ['comparison'],
  ['catalog'],
  ['model-year'],
  ['missing', '0077'],
  ['commercial', '0078', 'private_cars_1'],
  ['import', '0079', 'personalImport'],
  ['frozen', '0080', 'frozen_with_model'],
  ['recall', '0081', 'private_cars_1'],
  ['permit', '0082', 'private_cars_1'],
  ['ownership', '0083', 'private_cars_1'],
  ['historic', '0084', 'offRoad_2'],
  ['collision', '0085', 'private_cars_1'],
  ['arrangement', '0086', 'private_cars_1'],
];
const names = {
  private: 'טויוטה',
  motorcycle: 'הונדה',
  truck: 'וולוו',
  bus: 'מרצדס',
  equipment: 'קטרפילר',
  cancelled: 'מיצובישי',
};
const baseline = execFileSync('git', [
  'show',
  '2fadf2ed47bfce2f0848407b361f6bbf1f355608:index.html',
]);
const server = createServer((_request, res) => {
  res
    .writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    .end(baseline);
});
await new Promise((resolve) => server.listen(4324, '127.0.0.1', resolve));
const mode = process.argv[2] ?? 'before';
const root = new URL('../.astro/ui-audit/', import.meta.url);
await mkdir(root, { recursive: true });
const browser = await chromium.launch();
const wanted = new Set(process.argv.slice(3));
const fieldAudit = mode === 'fields';
const editions = fieldAudit
  ? ['legacy', 'after']
  : mode === 'before'
    ? ['legacy', 'before']
    : ['after'];
const result = [];
const returned = new WeakMap();

async function captureFields(page, legacy) {
  const rows = await page.evaluate((old) => {
    if (old) {
      // The baseline declares FIELD_LABELS in the top-level scope of its script.
      const metadata = window.eval('FIELD_LABELS');
      return [...document.querySelectorAll('#resultsArea li > strong')].map(
        (node) => {
          const label = node.textContent.trim();
          return {
            keys: Object.keys(metadata).filter(
              (key) => metadata[key].l === label,
            ),
            label,
            text: node.nextElementSibling?.textContent.trim(),
            section: node
              .closest('ul')
              ?.previousElementSibling?.textContent.trim(),
          };
        },
      );
    }
    return [
      ...document.querySelectorAll(':is(.data-row, .data-metric)[data-field]'),
    ].map((node) => ({
      keys: [node.dataset.field],
      label: node.querySelector('dt')?.textContent.trim(),
      text: node.querySelector('dd > bdi')?.textContent.trim(),
      section: node.closest('section')?.querySelector('h3')?.textContent.trim(),
      conflicting: Boolean(node.querySelector('.field-disclosure small')),
    }));
  }, legacy);
  let selected;
  const menu = page.locator('.report-more > summary');
  if (!legacy && (await menu.isVisible())) {
    await menu.click();
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'JSON', exact: true }).click(),
    ]);
    const report = JSON.parse(await readFile(await file.path(), 'utf8'));
    selected = report.fields;
  }
  return { rows, selected, returns: returned.get(page) ?? [] };
}
try {
  for (const edition of editions) {
    await mkdir(new URL(edition + '/', root), { recursive: true });
    const base =
      edition === 'legacy'
        ? 'http://127.0.0.1:4324/'
        : (process.env.MYOTO_PREVIEW_BASE ?? 'http://127.0.0.1:4322/MyOto/');
    const origin = new URL(base).origin;
    const context = await browser.newContext({
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
    });
    await context.routeWebSocket(/.*/, (socket) =>
      socket.close({ code: 1008 }),
    );
    await context.route('**/*', (route) => fetchStaticForQa(route, origin));
    await context.route(
      (url) =>
        url.origin === 'https://data.gov.il' &&
        url.pathname === '/api/3/action/datastore_search',
      async (route) => {
        if (route.request().method() !== 'GET') return route.abort();
        const params = new URL(route.request().url()).searchParams;
        if (!isKnownQaResource(params, sources)) return route.abort();
        const filter = JSON.parse(params.get('filters') ?? '{}');
        const values = Object.values(filter).flat().map(String);
        if (params.has('q')) values.push(params.get('q'));
        const fixture = cases.find(
          ([, plate]) =>
            plate && values.some((value) => Number(value) === Number(plate)),
        );
        const [kind, plate, key] = fixture ?? [];
        const resource = Object.entries(sources).find(
          ([, s]) => s.id === params.get('resource_id'),
        )?.[0];
        if (kind === 'partial' && resource === 'offRoad_2')
          return route.fulfill({
            status: 404,
            headers: { 'access-control-allow-origin': '*' },
          });
        const keyField = resource === 'cme' ? 'mispar_tzama' : 'mispar_rechev';
        const fixtureRow = {
          [keyField]: resource === 'offRoad_2' ? plate : Number(plate),
          tozeret_nm: names[kind] ?? 'טויוטה',
          kinuy_mishari:
            kind === 'motorcycle'
              ? 'CB500X'
              : kind === 'truck'
                ? 'FH 460'
                : kind === 'bus'
                  ? 'CITARO'
                  : kind === 'equipment'
                    ? '320 GC'
                    : 'COROLLA',
          degem_nm: 'E210',
          shnat_yitzur: 2021,
          ramat_gimur: 'STYLE',
          sug_delek_nm: 'בנזין',
          tozeret_cd: 500,
          degem_cd: 123,
          sug_degem: kind === 'commercial' ? 'M' : 'P',
          tokef_dt: '2027-09-26',
          mivchan_acharon_dt: '2026-09-15',
          baalut: 'פרטי',
          misgeret: 'synthetic-audit-chassis',
          mispar_manoa: 'synthetic-audit-engine-1',
          nefach_manoa: 1798,
          koah_sus: 122,
          tzeva_rechev: 'לבן',
          automatic_ind: 1,
          mishkal_kolel: kind === 'truck' ? 26000 : 1845,
          mispar_moshavim: kind === 'bus' ? 52 : 5,
          sug_rechev_nm:
            kind === 'bus'
              ? 'אוטובוס עירוני'
              : kind === 'truck'
                ? 'משאית'
                : kind === 'motorcycle'
                  ? 'אופנוע'
                  : kind === 'equipment'
                    ? 'מחפר זחלי'
                    : 'פרטי',
          ...(kind === 'cancelled' && { bitul_dt: '2025-02-07' }),
        };
        let rows =
          resource &&
          (resource === key || (kind === 'collision' && resource === 'cme'))
            ? [fixtureRow]
            : [];
        if (kind === 'collision' && resource === 'cme')
          rows = [
            {
              mispar_tzama: Number(plate),
              tozeret_nm: 'קטרפילר',
              sug_rechev_nm: 'מחפר זחלי',
            },
          ];
        if (key === 'private_cars_1' && resource === 'history_1')
          rows = [
            {
              mispar_rechev: Number(plate),
              mispar_manoa: 'synthetic-audit-engine-1',
              kilometer_test_aharon: 86541,
              rishum_rishon_dt: '2021-01-20',
            },
          ];
        if (key === 'private_cars_1' && resource === 'history_2')
          rows = Array.from(
            { length: kind === 'ownership' ? 30 : 3 },
            (_, i) => ({
              _id: i + 1,
              mispar_rechev: Number(plate),
              baalut: i === 1 ? 'ליסינג' : 'פרטי',
              baalut_dt: 202101 + i,
            }),
          );
        if (kind === 'recall' && resource === 'recall')
          rows = [
            {
              MISPAR_RECHEV: Number(plate),
              RECALL_ID: 501,
              TAARICH_PTICHA: '2026-10-03',
              SUG_TAKALA: 'מערכת בלימה',
              TEUR_TAKALA: 'עדכון תוכנה דרך היבואן',
            },
          ];
        if (resource === 'campaigns' && values.includes('501'))
          rows = [{ RECALL_ID: 501, OFEN_TIKUN: 'עדכון תוכנה' }];
        if (kind === 'permit' && resource === 'disabledPermit')
          rows = [
            {
              'MISPAR RECHEV': Number(plate),
              'SUG TAV': 1,
              'TAARICH HAFAKAT TAG': 20260104,
            },
          ];
        if (fieldAudit && rows.length && resource) {
          const page = route.request().frame().page();
          const replies = returned.get(page) ?? [];
          replies.push({ source: resource, rows });
          returned.set(page, replies);
        }
        const body = {
          success: true,
          result: {
            resource_id: params.get('resource_id'),
            limit: 50,
            records: rows,
          },
        };
        const callback = params.get('callback');
        if (callback && /^\w+$/.test(callback)) {
          return route.fulfill({
            contentType: 'application/javascript',
            body: callback + '(' + JSON.stringify(body) + ');',
          });
        }
        await route.fulfill({
          headers: { 'access-control-allow-origin': '*' },
          json: body,
        });
      },
    );
    const queue = (fieldAudit ? [390] : widths).flatMap((width) =>
      cases
        .filter(
          ([name, plate]) =>
            (name !== 'arrangement' || wanted.has(name)) &&
            (fieldAudit
              ? Boolean(plate)
              : edition !== 'legacy' || plate || name === 'home') &&
            (wanted.size
              ? wanted.has(name)
              : width === 1366 ||
                width === 390 ||
                [
                  'home',
                  'private',
                  'comparison',
                  'catalog',
                  'model-year',
                ].includes(name)),
        )
        .map((scenario) => [width, scenario]),
    );
    await Promise.all(
      Array.from({ length: 4 }, async () => {
        for (;;) {
          const item = queue.shift();
          if (!item) return;
          const [width, [name, plate]] = item;
          const page = await context.newPage();
          try {
            await page.addInitScript(() => {
              localStorage.clear();
            });
            await page.setViewportSize({
              width,
              height: width < 500 ? 844 : 900,
            });
            const suffix =
              name === 'comparison'
                ? 'compare/?a=0070&b=0071'
                : name === 'catalog'
                  ? 'models/'
                  : name === 'model-year'
                    ? 'models/mitsubishi/lancer/2010/'
                    : plate
                      ? '?search=' +
                        plate +
                        (name === 'equipment' ? '&type=equipment' : '')
                      : '';
            await page.goto(base + suffix, {
              waitUntil: 'domcontentloaded',
              timeout: 15000,
            });
            if (plate)
              await page
                .waitForFunction(
                  (selector) =>
                    document.querySelector(selector)?.textContent.trim()
                      .length > 3 &&
                    !document
                      .querySelector(selector)
                      ?.hasAttribute('aria-busy') &&
                    !document.querySelector(selector)?.querySelector('.loader'),
                  edition === 'legacy' ? '#resultsArea' : '#report',
                  { timeout: 8000 },
                )
                .catch(() => {});
            if (name === 'comparison')
              await page
                .locator('#comparison table')
                .waitFor({ timeout: 8000 })
                .catch(() => {});
            if (fieldAudit && edition === 'after' && name === 'collision')
              await page
                .getByRole('button', { name: /רכב ברישוי רגיל/ })
                .click();
            if (name === 'arrangement') {
              await page.getByRole('button', { name: 'סידור הדוח' }).click();
              await page.locator('.report-order-bar').evaluate((node) => {
                node.scrollIntoView({ block: 'start' });
              });
            }
            const metrics = await page.evaluate(
              (edition) => ({
                title: document.querySelector('h1')?.textContent?.trim(),
                sectionCount: document.querySelectorAll(
                  edition === 'legacy' ? '#resultsArea h4' : '#report h3',
                ).length,
                sourceLinks: [
                  ...document.querySelectorAll('#report a[href*="gov.il"]'),
                ].filter(
                  (link) =>
                    !link.closest('details:not([open])') &&
                    link.getClientRects().length,
                ).length,
                fold: Math.round(
                  document
                    .querySelector(
                      edition === 'legacy' ? '#resultsArea' : '#report',
                    )
                    ?.getBoundingClientRect().top ?? 0,
                ),
                documentWidth: document.documentElement.scrollWidth,
              }),
              edition,
            );
            if (fieldAudit) {
              result.push({
                edition,
                name,
                width,
                ...metrics,
                ...(await captureFields(page, edition === 'legacy')),
              });
            } else {
              await page.screenshot({
                path: fileURLToPath(
                  new URL(edition + '/' + name + '-' + width + '.png', root),
                ),
                fullPage: name !== 'arrangement',
                animations: 'disabled',
                timeout: 10000,
              });
              result.push({ edition, name, width, ...metrics });
            }
          } catch (error) {
            result.push({ edition, name, width, issue: error.name });
          }
          await page.close();
        }
      }),
    );
    await context.close();
  }
} finally {
  const output = fieldAudit
    ? result
        .filter((entry) => entry.edition === 'after')
        .map((after) => {
          const old = result.find(
            (entry) => entry.edition === 'legacy' && entry.name === after.name,
          );
          const changes = (old?.rows ?? []).map((before) => ({
            before,
            after: (after.rows ?? []).filter((row) =>
              before.keys.some((key) => row.keys.includes(key)),
            ),
          }));
          return {
            name: after.name,
            issues: [old?.issue, after.issue].filter(Boolean),
            changes,
            old,
            after,
          };
        })
    : result;
  await writeFile(
    new URL(
      mode + (wanted.size ? '-' + [...wanted].join('-') : '') + '.json',
      root,
    ),
    JSON.stringify(output, null, 2),
  );
  await browser.close();
  server.close();
}
console.log(
  JSON.stringify({
    mode,
    captures: result.length,
    errors: result.filter((x) => x.issue).length,
  }),
);
