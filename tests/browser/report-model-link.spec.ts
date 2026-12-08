import { expect, test } from '@playwright/test';
import { resources } from '../../src/data/sources';

// Two tuples from the committed public model catalog. The report records,
// including their shared identity, are synthetic.
const auris = { tozeret_cd: '430', degem_cd: '38', shnat_yitzur: '2017' };
const corolla = { tozeret_cd: '839', degem_cd: '218', shnat_yitzur: '2021' };
const syntheticPlate = 10000000;
const common = {
  mispar_rechev: syntheticPlate,
  misgeret: 'SYNTHETICVIN00001',
  sug_degem: 'P',
  tozeret_nm: 'TOYOTA',
  kinuy_mishari: 'QA vehicle',
  baalut: 'פרטי',
};

test.use({ viewport: { width: 320, height: 780 } });

for (const [label, entries] of [
  ['exact model/year', [auris]],
  ['conflicting rows in source order', [auris, corolla]],
  ['conflicting rows in reverse order', [corolla, auris]],
] as const) {
  test(`vehicle report model link: ${label}`, async ({ page, baseURL }) => {
    if (!baseURL) throw new Error('Expected a local preview URL.');
    const origin = new URL(baseURL).origin;
    const shardPaths: string[] = [];
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.origin === origin) {
        if (url.pathname.startsWith('/MyOto/models/lookup/'))
          shardPaths.push(url.pathname);
        return route.continue();
      }
      if (
        url.origin !== 'https://data.gov.il' ||
        url.pathname !== '/api/3/action/datastore_search'
      )
        return route.abort();
      const records =
        url.searchParams.get('resource_id') === resources.private_cars_1.id
          ? entries.map((tuple) => ({ ...common, ...tuple }))
          : [];
      return route.fulfill({
        headers: { 'access-control-allow-origin': '*' },
        json: {
          success: true,
          result: {
            resource_id: new URL(route.request().url()).searchParams.get(
              'resource_id',
            ),
            records,
            total: records.length,
          },
        },
      });
    });
    await page.goto(`/MyOto/?search=${syntheticPlate}`);
    await expect(page.locator('.vehicle-report')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    const link = page.getByRole('link', {
      name: 'לדף דגם ושנתון',
      exact: true,
    });
    if (entries.length === 1) {
      await expect(link).toHaveAttribute(
        'href',
        '/MyOto/models/toyota/auris/2017/',
        { timeout: 15000 },
      );
      await link.click();
      await expect(page).toHaveURL(/\/MyOto\/models\/toyota\/auris\/2017\/$/);
      expect(shardPaths).toEqual(['/MyOto/models/lookup/4.json']);
    } else {
      // The optional link is resolved by a lazy module after report rendering.
      // Let that local work settle before asserting no catalog request was made.
      await page.waitForLoadState('networkidle');
      await expect(link).toHaveCount(0);
      expect(shardPaths).toEqual([]);
    }
  });
}
