import { expect, test } from '@playwright/test';
import { resources } from '../../src/data/sources';

test('keeps field conflicts in print without dumping opened raw responses', async ({
  page,
}) => {
  await page.route(
    'https://data.gov.il/api/3/action/datastore_search?**',
    async (route) => {
      const params = new URL(route.request().url()).searchParams;
      const source = params.get('resource_id');
      const filters = JSON.parse(params.get('filters') ?? '{}');
      const identity = {
        ...filters,
        tozeret_cd: 722,
        degem_cd: 171,
        sug_degem: 'P',
        tozeret_nm: 'יצרן בדיקה',
      };
      const records =
        source === resources.private_cars_1.id
          ? [
              {
                ...identity,
                tzeva_rechev: 'לבן',
                upstream_debug_marker: 'synthetic-raw-print-marker',
              },
            ]
          : source === resources.private_cars_2.id
            ? [{ ...identity, tzeva_rechev: 'אפור' }]
            : [];
      await route.fulfill({
        headers: { 'access-control-allow-origin': '*' },
        json: { success: true, result: { records } },
      });
    },
  );

  await page.goto('/MyOto/?search=0123456');
  await page
    .getByRole('navigation', { name: 'ניווט בתוך הדוח' })
    .getByRole('link', { name: 'מקורות המידע' })
    .click();
  const sources = page.locator('#report-sources');
  await sources
    .locator('.raw-source > summary')
    .filter({ hasText: resources.private_cars_1.label })
    .click();
  const raw = sources.locator('pre');
  await expect(raw).toContainText('synthetic-raw-print-marker');
  await expect(raw).toBeVisible();

  const field = page.locator('[data-field=tzeva_rechev]');
  const conflictDetails = field.locator('.field-disclosure');
  const warning = field.getByText('ערכים שונים דווחו במקורות.');
  await expect(conflictDetails).not.toHaveAttribute('open');
  await expect(warning).toBeHidden();

  await page.emulateMedia({ media: 'print' });
  await expect(field.locator('dd > bdi')).toHaveText('לבן');
  await expect(conflictDetails).not.toHaveAttribute('open');
  await expect(warning).toBeVisible();
  await expect(raw).toBeHidden();
  await expect(
    page.getByText('הדוח המודפס כולל שדות מזהים', { exact: false }),
  ).toBeVisible();

  await page.emulateMedia({ media: 'screen' });
  await expect(raw).toBeVisible();
  await expect(warning).toBeHidden();
});
