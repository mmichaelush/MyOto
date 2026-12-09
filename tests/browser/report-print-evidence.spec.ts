import { expect, test } from '@playwright/test';
import { resources } from '../../src/data/sources';

test('keeps field conflicts in print without dumping opened raw responses', async ({
  page,
}, testInfo) => {
  const ownership = Array.from({ length: 80 }, (_, index) => ({
    baalut_dt: (2000 + Math.floor(index / 4)) * 100 + 1 + (index % 4) * 3,
    baalut: `QAPRINTROW${String(index).padStart(2, '0')}`,
  }));
  await page.route(
    'https://data.gov.il/api/3/action/datastore_search?**',
    async (route) => {
      const params = new URL(route.request().url()).searchParams;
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
            : source === resources.history_2.id
              ? ownership.map((row) => ({ ...filters, ...row }))
              : [];
      await route.fulfill({
        headers: { 'access-control-allow-origin': '*' },
        json: {
          success: true,
          result: {
            resource_id: new URL(route.request().url()).searchParams.get(
              'resource_id',
            ),
            records: records.slice(offset, offset + limit),
            total: records.length,
          },
        },
      });
    },
  );

  await page.goto('/MyOto/?search=' + String(87).padStart(7, '0'));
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

  const history = page.getByRole('region', { name: 'היסטוריית בעלויות' });
  await expect(history.locator('tbody tr')).toHaveCount(80);
  await page.emulateMedia({ media: 'print' });
  await expect(field.locator('dd > bdi')).toHaveText('לבן');
  await expect(conflictDetails).not.toHaveAttribute('open');
  await expect(warning).toBeVisible();
  await expect(raw).toBeHidden();
  await expect(
    page.getByText('הדוח המודפס כולל שדות מזהים', { exact: false }),
  ).toBeVisible();

  await expect(page.locator('.report-source-note')).toHaveText(
    /מאגרי משרד התחבורה.*(?:נשלף|עודכן)/,
  );
  await expect(history).toHaveCSS('overflow-x', 'visible');
  await expect(history.locator('thead')).toHaveCSS(
    'display',
    'table-header-group',
  );
  await expect(history.locator('tbody tr').first()).toHaveCSS(
    'break-inside',
    'avoid',
  );
  await expect(page.locator('.vehicle-report button:visible')).toHaveCount(0);
  await page.pdf({
    preferCSSPageSize: true,
    path: testInfo.outputPath('synthetic-a4-vehicle-report.pdf'),
  });

  await page.emulateMedia({ media: 'screen' });
  await expect(raw).toBeVisible();
  await expect(warning).toBeHidden();
});
