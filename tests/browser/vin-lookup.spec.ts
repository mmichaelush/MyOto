import { expect, test } from '@playwright/test';
import { resources } from '../../src/data/sources';

const syntheticVin = 'ZZZ00000000000001';
const plate = 70000007;

test('default-off VIN pilot preserves numeric lookup on home and embed', async ({
  page,
}) => {
  test.skip(
    process.env.PUBLIC_ENABLE_VIN_LOOKUP === 'true',
    'VIN pilot is enabled',
  );
  let ckanCalls = 0;
  await page.route(
    'https://data.gov.il/api/3/action/datastore_search?*',
    (route) => {
      ckanCalls++;
      return route.abort();
    },
  );
  for (const path of ['/MyOto/', '/MyOto/embed/']) {
    await page.goto(path);
    const input = page.locator('#plate');
    await expect(input).toHaveAttribute('inputmode', 'numeric');
    await expect(page.locator('label[for=plate]')).toHaveText(
      'מספר רישוי או צמ״ה',
    );
    await expect(page.locator('#plate-help')).not.toContainText('שלדה');
    await input.fill(syntheticVin);
    await page.locator('#vehicle-form button[type=submit]').click();
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(page.url()).not.toContain(syntheticVin);
  }
  expect(ckanCalls).toBe(0);
});

test('VIN pilot uses exact scoped lookup and does not put chassis in page URL or recents', async ({
  page,
}) => {
  test.skip(
    process.env.PUBLIC_ENABLE_VIN_LOOKUP !== 'true',
    'VIN pilot is disabled',
  );
  const requests: string[] = [];
  await page.route(
    'https://data.gov.il/api/3/action/datastore_search?*',
    async (route) => {
      const params = new URL(route.request().url()).searchParams;
      requests.push(params.get('filters') ?? '');
      const source = params.get('resource_id');
      const filters = JSON.parse(params.get('filters') ?? '{}');
      await route.fulfill({
        headers: { 'access-control-allow-origin': '*' },
        json: {
          success: true,
          result: {
            records:
              source === resources.private_cars_1.id &&
              (filters.misgeret === syntheticVin ||
                filters.mispar_rechev === plate)
                ? [
                    {
                      _id: 1,
                      misgeret: syntheticVin,
                      mispar_rechev: plate,
                      tozeret_nm: 'יצרן לדוגמה',
                      kinuy_mishari: 'דגם לדוגמה',
                      shnat_yitzur: 2020,
                    },
                  ]
                : [],
          },
        },
      });
    },
  );
  await page.goto('/MyOto/');
  await expect(page.locator('meta[name=referrer]')).toHaveAttribute(
    'content',
    'no-referrer',
  );
  await expect(page.locator('#plate-help')).toContainText(
    'מספר השלדה נשלח למשרד התחבורה בעת החיפוש.',
  );
  await page.locator('#plate').fill(syntheticVin.toLowerCase());
  await page.locator('#vehicle-form button[type=submit]').click();
  await expect(
    page.getByRole('heading', { name: 'נמצאה התאמה במרשם הרכב הפעיל' }),
  ).toBeVisible();
  expect(requests).toEqual([JSON.stringify({ misgeret: syntheticVin })]);
  expect(page.url()).not.toContain(syntheticVin);
  expect(
    await page.evaluate(() => localStorage.getItem('myoto-recent')),
  ).toBeNull();
  await page.getByRole('button', { name: /פתיחת דוח רישוי/ }).click();
  await expect(page.getByRole('heading', { name: /דגם לדוגמה/ })).toBeVisible();
  expect(page.url()).toContain('70000007');
  expect(page.url()).not.toContain(syntheticVin);
});
