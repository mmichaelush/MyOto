import { expect, test } from '@playwright/test';
import { resources } from '../../src/data/sources';

const syntheticPlate = 70000008;
const syntheticChassis = 'ZZZ00000000000001';
const base = {
  mispar_rechev: syntheticPlate,
  misgeret: syntheticChassis,
  sug_degem: 'P',
  tozeret_cd: 9,
  degem_cd: 8,
  shnat_yitzur: 2018,
  mispar_manoa: 'TEST1234',
};
const first = { ...base, kinuy_mishari: 'QA model A' };
const other = {
  ...base,
  kinuy_mishari: 'QA model B',
  degem_cd: 11,
  shnat_yitzur: 2020,
};

test.use({ viewport: { width: 320, height: 760 } });

for (const [scenario, rows] of [
  ['contradictory aliases', [{ ...base, mispar_shilda: 'ZZZ00000000000002' }]],
  ['different specs in source order', [first, other]],
  ['different specs in reverse order', [other, first]],
] as const) {
  test(`vehicle report shows uncertainty without requesting specs: ${scenario}`, async ({
    page,
  }) => {
    const requestedSpecs: string[] = [];
    await page.route(
      'https://data.gov.il/api/3/action/datastore_search?*',
      async (route) => {
        const id = new URL(route.request().url()).searchParams.get(
          'resource_id',
        );
        if (
          id &&
          [
            resources.modelDetails.id,
            resources.modelCounts.id,
            resources.importers.id,
          ].some((spec) => spec === id)
        )
          requestedSpecs.push(id);
        const records =
          id === resources.private_cars_1.id
            ? rows.map((row, i) => ({ ...row, _id: i + 1 }))
            : [];
        return route.fulfill({
          headers: { 'access-control-allow-origin': '*' },
          json: {
            success: true,
            result: { resource_id: id, records, total: records.length },
          },
        });
      },
    );

    await page.goto(`/MyOto/?search=${syntheticPlate}`);
    await expect(page.locator('#report-sources')).toBeAttached();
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
  });
}
