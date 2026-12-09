import { expect, test } from '@playwright/test';
import type { SourceId } from '../../src/data/sources';
import { identityReportFixtures } from './fixtures/identity-report';
import { installOfflineRegistry } from './fixtures/offline-registry';

// Local synthetic selector and explicitly historical test-only chassis.
const selector = '0063';
const base = {
  misgeret: 'synthetic-qa-spec-a',
  sug_degem: 'P',
  tozeret_cd: 9,
  degem_cd: 8,
  shnat_yitzur: 2018,
  mispar_manoa: 'synthetic-e1',
};
const first = { ...base, kinuy_mishari: 'QA model A' };
const other = {
  ...base,
  kinuy_mishari: 'QA model B',
  degem_cd: 11,
  shnat_yitzur: 2020,
};

for (const [scenario, rows] of [
  [
    'contradictory aliases',
    [{ ...base, mispar_shilda: 'synthetic-qa-spec-b' }],
  ],
  ['different specs in source order', [first, other]],
  ['different specs in reverse order', [other, first]],
] as const) {
  test(`vehicle report shows uncertainty without requesting specs: ${scenario}`, async ({
    browser,
    baseURL,
  }) => {
    if (!baseURL) throw new Error('Expected a local preview URL.');
    const context = await browser.newContext({
      baseURL,
      serviceWorkers: 'block',
      viewport: { width: 320, height: 760 },
    });
    const requestedSpecs: SourceId[] = [];
    const guard = await installOfflineRegistry(context, {
      appOrigin: new URL(baseURL).origin,
      registry: identityReportFixtures({
        selector,
        registration: [...rows],
        onSpecification: (source) => requestedSpecs.push(source),
      }),
    });
    const page = await context.newPage();
    try {
      await page.goto(`/MyOto/?search=${selector}`);
      await expect(page.locator('#report-sources')).toBeAttached();
      await expect(page.locator('#report')).not.toHaveAttribute(
        'aria-busy',
        'true',
      );
      await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
      await expect(
        page.getByRole('link', { name: 'לדף דגם ושנתון', exact: true }),
      ).toHaveCount(0);
      if (rows.length === 1) {
        await expect(page.locator('.report-sections')).toHaveCount(0);
        await expect(page.locator('.report-alerts')).toContainText(
          'לא ניתן לקבוע זהות אחת מהמרשם',
        );
      } else {
        await expect(
          page.locator('[data-field="shnat_yitzur"] dd > bdi'),
        ).toHaveText('דווחו ערכים סותרים');
        await expect(page.locator('.report-summary h2')).not.toContainText(
          /QA model [AB]|20(?:18|20)/,
        );
      }
      expect(requestedSpecs).toEqual([]);
      guard.assertNoUnexpectedTraffic();
    } finally {
      await context.close();
    }
  });
}
