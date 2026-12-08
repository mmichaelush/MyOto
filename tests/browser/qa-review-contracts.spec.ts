import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { resources } from '../../src/data/sources';

const qaPlate = '70000007';

test.use({ viewport: { width: 320, height: 780 }, serviceWorkers: 'block' });

for (const path of ['/MyOto/', '/MyOto/embed/']) {
  test(
    'distinguishes invalid, partial and successful keyboard lookups at ' + path,
    async ({ page, baseURL }) => {
      if (!baseURL) throw new Error('A local QA preview is required.');
      const origin = new URL(baseURL).origin;
      let primaryRequests = 0;
      let recovered = false;
      await page.route('**/*', async (route) => {
        const url = new URL(route.request().url());
        if (url.origin === origin) return route.continue();
        if (
          url.origin !== 'https://data.gov.il' ||
          url.pathname !== '/api/3/action/datastore_search'
        )
          return route.abort();

        const resource = url.searchParams.get('resource_id');
        const primary = resource === resources.private_cars_1.id;
        if (primary) primaryRequests++;
        const records =
          primary && recovered
            ? [
                {
                  _id: 1,
                  mispar_rechev: Number(qaPlate),
                  shnat_yitzur: 2020,
                  tozeret_nm: 'יצרן סינתטי',
                  kinuy_mishari: 'רכב בדיקה סינתטי',
                },
              ]
            : [];
        return route.fulfill({
          headers: { 'access-control-allow-origin': '*' },
          json: {
            success: true,
            result: {
              resource_id: primary && !recovered ? resources.cme.id : resource,
              records,
              total: records.length,
              total_was_estimated: false,
            },
          },
        });
      });

      await page.goto(path);
      await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
      const plate = page.getByLabel('מספר רישוי או צמ״ה');
      await plate.fill('abc');
      await plate.press('Enter');
      await expect(plate).toHaveAttribute('aria-invalid', 'true');
      expect(primaryRequests).toBe(0);

      await plate.fill(qaPlate);
      await plate.press('Enter');
      await expect(
        page.getByRole('heading', { name: 'הבדיקה חלקית', exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole('heading', { name: 'לא נמצאה התאמה', exact: true }),
      ).toHaveCount(0);
      await expect(page.locator('#report')).not.toHaveAttribute(
        'aria-busy',
        'true',
      );

      recovered = true;
      const retry = page.getByRole('button', { name: 'נסה שוב', exact: true });
      await retry.press('Enter');
      await expect(
        page.getByRole('heading', { name: /רכב בדיקה סינתטי/ }),
      ).toBeVisible();
      await expect(plate).not.toHaveAttribute('aria-invalid', 'true');
      await expect(page.locator('#report')).not.toHaveAttribute(
        'aria-busy',
        'true',
      );
      const result = await new AxeBuilder({ page })
        .include('#report')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(
        result.violations.map(({ id, nodes }) => ({
          id,
          nodes: nodes.map(({ target }) => target),
        })),
      ).toEqual([]);
    },
  );
}

test('keeps the existing specification-coverage CSV header in exact order', async ({
  request,
}) => {
  const response = await request.get(
    '/MyOto/fleet/specification-coverage/counts.csv',
  );
  expect(response.ok()).toBe(true);
  const [header] = (await response.text())
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/);
  const columns = header
    .split(',')
    .map((column) => column.replace(/^"|"$/g, ''));
  expect(columns).toEqual([
    'production_year',
    'vehicle_type_code',
    'specification_tuples',
    'safety_known',
    'safety_missing',
    ...Array.from({ length: 9 }, (_, i) => 'safety_level_' + i),
    'transmission_automatic',
    'transmission_non_automatic_flag',
    'transmission_missing',
    'snapshot_fetched_at',
    'source_updated_at',
    'source_url',
    'catalog_counts_updated_at',
    'catalog_counts_source_url',
  ]);
});
