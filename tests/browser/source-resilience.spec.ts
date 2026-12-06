import { expect, test } from '@playwright/test';
import { resources } from '../../src/data/sources';

const syntheticRegistration = '70000007';
const ckan = (url: URL) =>
  url.origin === 'https://data.gov.il' &&
  url.pathname.endsWith('/datastore_search');

for (const problem of ['429', 'transport-timeout'] as const) {
  test(`does not label a failed registry lookup as no match (${problem})`, async ({
    page,
  }) => {
    let attempts = 0;
    await page.route(ckan, async (route) => {
      const source = new URL(route.request().url()).searchParams.get(
        'resource_id',
      );
      if (source === resources.private_cars_1.id) {
        attempts++;
        if (problem === 'transport-timeout') {
          await route.abort('timedout');
          return;
        }
        await route.fulfill({
          status: 429,
          headers: {
            'access-control-allow-origin': '*',
            'retry-after': '0',
          },
        });
        return;
      }
      await route.fulfill({
        headers: { 'access-control-allow-origin': '*' },
        json: { success: true, result: { records: [] } },
      });
    });

    await page.goto(`/MyOto/?search=${syntheticRegistration}`);
    await expect(
      page.getByRole('heading', { name: 'הבדיקה חלקית' }),
    ).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'לא נמצאה התאמה', exact: true }),
    ).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'נסה שוב' })).toBeVisible();
    expect(attempts).toBeGreaterThanOrEqual(1);
    expect(attempts).toBeLessThanOrEqual(2);
  });
}
