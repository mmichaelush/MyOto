import { expect, test } from '@playwright/test';
import { resources } from '../../src/data/sources';
import { expectReportMileage } from '../../scripts/smoke-report-mileage.mjs';

const plate = String(86).padStart(7, '0');
const engine = 'QA-MOCK-ENGINE-1';
const readings = [
  { kind: 'matched', serial: engine, value: '87654' },
  { kind: 'plate only', serial: null, value: '87654' },
] as const;

for (const { kind, serial, value } of readings)
  test(`renders current odometer from CKAN schema with ${kind} evidence`, async ({
    page,
  }) => {
    const requests: URL[] = [];
    await page.route(
      (url) =>
        url.origin === 'https://data.gov.il' &&
        url.pathname.endsWith('/datastore_search'),
      async (route) => {
        const url = new URL(route.request().url());
        requests.push(url);
        const resource = url.searchParams.get('resource_id');
        const common = { mispar_rechev: Number(plate) };
        const records =
          resource === resources.private_cars_1.id
            ? [
                {
                  ...common,
                  mispar_manoa: engine,
                  mivchan_acharon_dt: '2026-06-04',
                },
              ]
            : resource === resources.history_1.id
              ? [
                  {
                    ...common,
                    mispar_manoa: serial,
                    kilometer_test_aharon: value,
                  },
                ]
              : [];
        await route.fulfill({
          headers: { 'access-control-allow-origin': '*' },
          json: {
            success: true,
            result: {
              resource_id: new URL(route.request().url()).searchParams.get(
                'resource_id',
              ),
              limit: 50,
              records,
            },
          },
        });
      },
    );
    await page.goto('/MyOto/?search=' + plate);
    const metrics = page.locator('.report-metrics');
    const verified = metrics.locator('[data-field="kilometer_test_aharon"]');
    const plateOnly = metrics.locator('[data-field="odometer-by-plate"]');
    await expect(plateOnly).toHaveCount(0);
    if (serial)
      await expect(verified.locator('dd > bdi')).toHaveText('87,654 ק״מ');
    else await expect(verified).toHaveCount(0);
    await expectReportMileage(page.locator('.vehicle-report'), {
      identity: serial ? 'matched' : 'plate-only',
      reading: Number(value),
    });
    const table = page.locator('[data-section-id="odometer-history"]');
    await expect(table).toContainText('87,654');
    await expect(table).not.toContainText('04/06/2026');
    const odometer = requests.filter(
      (url) => url.searchParams.get('resource_id') === resources.history_1.id,
    );
    expect(odometer).toHaveLength(1);
    expect(JSON.parse(odometer[0].searchParams.get('filters') ?? '')).toEqual({
      mispar_rechev: Number(plate),
    });
    expect(odometer[0].searchParams.get('include_total')).toBe('false');
    expect(requests.length).toBeLessThanOrEqual(28);
  });
